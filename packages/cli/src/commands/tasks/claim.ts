import { BoardError } from "@openboard/contract";
import type { Client } from "@the-vibe-company/openboard";
import { withClaimStorage } from "../../claims.ts";
import { durationPart } from "../../duration.ts";
import { type CommandContext, Misuse } from "../index.ts";

type TaskAnswer = Awaited<ReturnType<Client["createTask"]>>;
type QueueAnswer = Awaited<ReturnType<Client["claimNextTask"]>>;
type ReadClaim = Parameters<Parameters<typeof withClaimStorage>[1]>[0];

export async function saveTaskClaim<T extends TaskAnswer | QueueAnswer>(
  ctx: CommandContext,
  invoke: (read: ReadClaim) => Promise<T>,
  unlockDuringWrite = false,
) {
  return withClaimStorage(
    ctx.home,
    async (read) => {
      const result = await invoke(read);
      if (!result.task || !("claim" in result) || !result.claim) return { result };
      const { task, claim } = result;
      const actor = task.task.claim?.actor;
      if (actor === undefined) throw new Error("task claim is missing its actor");
      return { result, entry: { key: { boardUrl: ctx.boardUrl, actor, id: task.id }, claim } };
    },
    unlockDuringWrite,
  );
}

export async function runClaimTask(
  ctx: CommandContext,
  input: Pick<Parameters<Client["claimTask"]>[0], "id" | "lease">,
) {
  return runTaskCommand(ctx, true, async (read) => {
    const { actor } = await ctx.client.getMe({});
    const saved = read({ boardUrl: ctx.boardUrl, actor, id: input.id });
    const token = saved && Date.parse(saved.until) > ctx.now() ? saved.token : undefined;
    return ctx.client.claimTask({ ...input, token });
  });
}

export async function runClaimNext(ctx: CommandContext, input: Readonly<Record<string, unknown>>) {
  if (typeof input.channel !== "string" || !input.channel)
    throw new Misuse("use --ready <channel> or --channel <channel> to claim the next task");
  const query = {
    channel: input.channel,
    label: input.label as string[] | undefined,
    from: input.from as string[] | undefined,
    lease: input.lease as number | undefined,
  };
  const wait = input.wait === undefined ? undefined : durationPart(String(input.wait), 1);
  if (wait !== undefined && (!Number.isFinite(wait) || wait < 0 || wait > 86_400)) {
    throw new BoardError("invalid_request", "--wait takes a duration from 0 seconds to 24 hours");
  }
  const result = await saveTaskClaim(
    ctx,
    async () => {
      if (!wait) return ctx.client.claimNextTask(query);
      const deadline = ctx.now() + wait * 1000;
      while (true) {
        const asked = ctx.now();
        const hold = Math.max(0, Math.min(120, (deadline - asked) / 1000));
        // Leave a short transport grace period for the answer to a server-side wait.
        const signal = ctx.timeoutSignal(Math.ceil(hold * 1000) + 1000);
        const result = await ctx.client.claimNextTask({ ...query, wait: hold }, { signal });
        if (result.task || ctx.now() >= deadline) return result;
        // Throttle retries if a draining server or proxy returns an empty response early.
        const pause = Math.min(250 - (ctx.now() - asked), deadline - ctx.now());
        if (pause > 0) await ctx.wait(pause);
        if (ctx.now() >= deadline) return result;
      }
    },
    Boolean(wait),
  );
  if (result.task && "claim" in result) return printClaim(ctx, result.task, result.claim);
  ctx.output.out(ctx.json ? JSON.stringify({ task: null }) : `no ready task in ${query.channel}`);
  return 0;
}

export async function runTaskCommand(
  ctx: CommandContext,
  saveClaim: boolean,
  invoke: (read: ReadClaim) => Promise<TaskAnswer>,
) {
  const { task, claim } = saveClaim ? await saveTaskClaim(ctx, invoke) : await invoke(() => undefined);

  if (claim) {
    if (!saveClaim) throw new Error("task claim storage was not prepared");
    return printClaim(ctx, task, claim);
  }
  ctx.output.out(ctx.json ? JSON.stringify({ task }, null, 2) : task.id);
  return 0;
}

export function printClaim(
  ctx: CommandContext,
  task: TaskAnswer["task"],
  { epoch, until }: { epoch: number; until: string },
) {
  const remaining = Math.max(0, Math.ceil((Date.parse(until) - ctx.now()) / 60_000));
  ctx.output.out(
    ctx.json
      ? JSON.stringify({ task, claim: { epoch, until } }, null, 2)
      : `#${task.id}  yours for ${remaining}m  ${task.text}`,
  );
  return 0;
}

export const claimOptions = {
  next: "Claim the next ready task in --channel.",
  ready: "Pick the next ready task in this channel.",
  wait: "Wait in seconds or use a duration like 10m.",
};
