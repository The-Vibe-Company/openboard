import { createHash } from "node:crypto";
import { createTaskBatch, getTaskBatch, BoardError as LocalError } from "@openboard/contract";
import { reportMentions } from "../../format-mentions.ts";
import { shellWord, terminalLine } from "../../output.ts";
import { type CommandContext, Misuse } from "../index.ts";
import { readText } from "../input/write.ts";
import { closest } from "../utility/suggest.ts";
import { isQualified, profileActor } from "./assign.ts";

type Client = CommandContext["client"];
type Draft = Parameters<Client["createTaskBatch"]>[0]["tasks"][number];
type Answer = Awaited<ReturnType<Client["createTaskBatch"]>>;
const planSchema = createTaskBatch.input.body.properties.tasks;
const chunkLimit = planSchema.maxItems ?? 100;
const batchIdLimit = getTaskBatch.input.params.properties.id.maxLength ?? 200;
const maxReadChunks = 10_000;
const planMaxBytes = 10 * 1024 * 1024;

function parsePlan(source: string): Draft[] {
  let plan: unknown;
  try {
    plan = JSON.parse(source);
  } catch {
    throw new Misuse("the task plan must be a plain JSON array. Remove Markdown fences or use --single for text");
  }
  if (!Array.isArray(plan) || !plan.length) throw new Misuse("the task plan must be a non-empty JSON array");
  const schema = planSchema.items.properties;
  const fields = Object.keys(schema);
  return plan.map((item, index) => {
    const where = `task ${index + 1}`;
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Misuse(`${where} must be an object`);
    for (const field of Object.keys(item)) {
      if (fields.includes(field)) continue;
      const match = closest(field, fields);
      throw new Misuse(`${where} has unknown field ${field}.${match ? ` Did you mean ${match}?` : ""}`);
    }
    if (typeof item.text !== "string" || [...item.text].length > (schema.text.maxLength ?? Infinity))
      throw new Misuse(`${where} requires text within the message size limit`);
    if (!item.text.trim() && !item.attachments?.length) throw new Misuse(`${where} needs text or an attachment`);
    if (
      item.key !== undefined &&
      (typeof item.key !== "string" || !item.key || [...item.key].length > (schema.key.maxLength ?? 200))
    ) {
      throw new Misuse(`${where} needs a key of 1 to 200 characters`);
    }
    const needs: unknown = typeof item.needs === "string" ? [item.needs] : item.needs;
    if (needs === undefined) return item;
    if (
      !Array.isArray(needs) ||
      needs.length > (schema.needs.maxItems ?? 20) ||
      needs.some(
        (need) =>
          typeof need !== "string" &&
          (!need || typeof need.key !== "string" || !need.key || Object.keys(need).length !== 1),
      )
    )
      throw new Misuse(`${where} needs at most 20 task IDs or keys`);
    return { ...item, needs };
  });
}

function orderPlan(drafts: Draft[]): Draft[] {
  const keys = new Map<string, number>();
  for (const [index, { key }] of drafts.entries()) {
    if (key === undefined) continue;
    if (keys.has(key)) throw new Misuse(`duplicate task key ${key}`);
    keys.set(key, index);
  }
  const followers = drafts.map(() => [] as number[]);
  const ready: number[] = [];
  const counts = drafts.map((draft, index) => {
    const local = new Set<number>();
    if (draft.needs)
      draft.needs = draft.needs.map((need) => {
        if (typeof need === "string" && /^\d+$/.test(need)) {
          if (!/^(?:0|[1-9]\d{0,14})$/.test(need)) throw new Misuse(`invalid task ID ${need}`);
          return need;
        }
        const key = typeof need === "string" ? need : need.key;
        const parent = keys.get(key);
        if (parent === undefined) throw new Misuse(`unknown task key ${key}`);
        local.add(parent);
        return { key };
      });
    for (const parent of local) followers[parent]?.push(index);
    if (!local.size) ready.push(index);
    return local.size;
  });
  for (const index of ready) {
    for (const follower of followers[index] ?? []) {
      counts[follower] = (counts[follower] ?? 0) - 1;
      if (counts[follower] === 0) ready.push(follower);
    }
  }
  if (ready.length !== drafts.length) throw new Misuse("the task plan contains a dependency cycle");
  return ready.map((index) => drafts[index] as Draft);
}

async function savedChunk(ctx: CommandContext, id: string, request?: string) {
  try {
    return await ctx.client.getTaskBatch({ id, request });
  } catch (error) {
    const { BoardError } = await import("@the-vibe-company/openboard");
    if (!(error instanceof BoardError) || error.code !== "batch_not_found") throw error;
  }
}

function chunkTasks(chunk: Awaited<ReturnType<Client["getTaskBatch"]>>) {
  const tasks = chunk?.tasks;
  if (!Array.isArray(tasks) || tasks.some((task) => typeof task?.id !== "string")) {
    throw new LocalError("remote_error", "the board returned an invalid batch result");
  }
  return tasks;
}

export async function readBatch(ctx: CommandContext, id: string) {
  const atomic = await savedChunk(ctx, id);
  if (atomic) return atomic;
  if (id.length + "/0".length > batchIdLimit) return ctx.client.getTaskBatch({ id });

  const first = await ctx.client.getTaskBatch({ id: `${id}/0` });
  const tasks = [...chunkTasks(first)];
  for (let chunks = 1; tasks.length > 0; chunks++) {
    const suffix = `/${tasks.length}`;
    if (id.length + suffix.length > batchIdLimit) break;
    const next = await savedChunk(ctx, id + suffix);
    if (next === undefined) break;
    const nextTasks = chunkTasks(next);
    if (!nextTasks.length) break;
    if (chunks >= maxReadChunks) throw new LocalError("remote_error", "the batch has too many chunks to read");
    for (const task of nextTasks) tasks.push(task);
  }
  return { tasks };
}

async function submitPlan(
  ctx: CommandContext,
  channel: string,
  key: string,
  drafts: Draft[],
  resume: boolean,
  legacy?: Draft[],
) {
  const ids = new Map<string, string>();
  const result: Answer = { tasks: [] };
  const { BoardError } = await import("@the-vibe-company/openboard");
  const plan = JSON.stringify([channel, drafts]);
  const request = createHash("sha256").update(plan).digest("hex");
  let limit = chunkLimit;
  for (let from = 0; from < drafts.length; ) {
    const id = `${key}/${from}`;
    let count = Math.min(drafts.length - from, limit);
    try {
      // A retry can recover a committed chunk even when the board's accepted size changed.
      const saved = resume && !legacy ? await savedChunk(ctx, id, request) : undefined;
      if (saved) count = saved.tasks.length;
      const chunk = legacy ?? drafts.slice(from, from + count);
      const tasks = chunk.map((task) => ({
        ...task,
        ...(task.needs && {
          needs: task.needs.map((need) => (typeof need === "string" ? need : (ids.get(need.key) ?? need))),
        }),
      }));
      const answer: Answer =
        saved ??
        (await ctx.client.createTaskBatch(legacy ? { channel, id: key, tasks } : { channel, id, request, tasks }));
      if (
        !Array.isArray(answer?.tasks) ||
        !chunk.length ||
        answer.tasks.length !== chunk.length ||
        answer.tasks.some((task) => typeof task?.id !== "string")
      ) {
        throw new BoardError("remote_error", "the board returned an invalid batch result");
      }
      for (const [i, task] of answer.tasks.entries()) {
        const name = chunk[i]?.key;
        if (name !== undefined) ids.set(name, task.id);
      }
      result.tasks.push(...answer.tasks);
      if (answer.mentions) {
        result.mentions ??= [];
        result.mentions.push(...answer.mentions);
      }
      from += chunk.length;
    } catch (failure) {
      const error =
        failure instanceof BoardError ? failure : new BoardError("remote_error", "could not read the batch result");
      if (error.code === "batch_too_large" && count > 1) {
        if (legacy) throw new Misuse("an atomic batch already exists. Use ob tasks batch to inspect it");
        limit = Math.floor(count / 2);
        continue;
      }
      if (error.code === "duplicate_id") throw error;
      const retry = `Rerun the original command with --idempotency-key ${shellWord(key)} and the same plan.`;
      throw Object.assign(error, {
        hint: [error.hint, `Confirmed ${from} of ${drafts.length} tasks. ${retry}`].filter(Boolean).join(" "),
      });
    }
  }
  return result;
}

export async function runTaskBatch(ctx: CommandContext, input: Record<string, unknown>) {
  const { channel, id, file, noSync, ...extra } = input;
  if (typeof channel !== "string" || typeof file !== "string" || Object.keys(extra).length) {
    throw new Misuse(
      "a batch takes a channel, --file, optional --idempotency-key and --no-sync. Use --single for one task",
    );
  }
  const inputOrder = parsePlan(readText(file, ctx.readStdin, planMaxBytes));
  if (noSync === true) {
    for (const task of inputOrder) {
      if (task.noSync === undefined) task.noSync = true;
    }
  }
  const drafts = orderPlan(inputOrder);
  const key = typeof id === "string" ? id : ctx.randomId();
  const length = [...key].length;
  if (!key || length > 200) throw new Misuse("the idempotency key must be 1 to 200 characters");
  const atomic = typeof id === "string" && (await savedChunk(ctx, key));
  // New plans always share the offset namespace, even if they fit in one request.
  if (!atomic && length + `/${drafts.length - 1}`.length > 200)
    throw new Misuse("use a shorter idempotency key to fit the chunk suffix");
  if (atomic && drafts.length > chunkLimit)
    throw new LocalError("duplicate_id", "That key already names an atomic batch.");
  if (drafts.some((task) => typeof task.for === "string" && !isQualified(task.for))) {
    const { principal } = await ctx.client.getMe({});
    for (const task of drafts)
      if (typeof task.for === "string" && !isQualified(task.for)) {
        task.for = profileActor(principal, task.for);
      }
  }
  const answer = await submitPlan(ctx, channel, key, drafts, typeof id === "string", atomic ? inputOrder : undefined);
  ctx.output.out(
    ctx.json
      ? JSON.stringify(answer, null, 2)
      : answer.tasks
          .map(({ id, text, task }) => {
            const needs = task.needs.length ? ` (needs ${task.needs.map((need) => `#${need}`).join(", ")})` : "";
            return terminalLine(`${id} ${task.state}${needs} ${text.split("\n")[0]}`);
          })
          .join("\n"),
  );
  reportMentions(ctx, answer);
  return 0;
}
