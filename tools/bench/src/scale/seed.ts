import type { Author, Message } from "@openboard/contract";
import type { Server } from "../drivers";
import { seedBacklog } from "./backlog";

export type Store = Server["instances"][number]["store"];
export type Scope = Parameters<Store["board"]>[0];
export type Writer = Parameters<Parameters<ReturnType<Store["board"]>["write"]>[0]>[0];
export type Event = Parameters<Writer["append"]>[0][number];

export const DEFAULT_ROWS = 50_000;
export const CHANNEL = "bench/0";
export const SUBTREE = "sparse/";
export const RARE = "rare-bench-marker";
const BATCH = 1_000;

export function fixtureSizes(rows: number) {
  const tasks = Math.max(2, Math.round(rows * 0.4));
  return {
    posts: rows,
    channels: Math.min(50, rows + 1),
    tasks,
    openTasks: Math.max(1, Math.round(tasks * 0.05)),
    actors: Math.max(2, Math.round(rows * 0.1)),
    deliveries: Math.max(2, Math.round(rows * 0.4)),
  };
}

export type FixtureSizes = ReturnType<typeof fixtureSizes>;

export async function seed(server: Server, sizes: FixtureSizes) {
  const [instance] = server.instances;
  if (!instance) throw new Error("scale benchmark needs a writer instance");
  const { store } = instance;
  const [, , org, slug] = new URL(server.board.url).pathname.split("/");
  const keys = org && slug && (await store.platform().findBoard(org, slug));
  if (!keys) throw new Error("scale fixture board is missing");
  // This fixture writes only to the fresh database owned by boot().
  const scope = keys as Scope;
  const board = store.board(scope);
  const fixtureEvents = sizes.posts + sizes.tasks * 4 + sizes.actors;
  await store.platform().setOrgQuotas(scope.orgId, { eventsPerBoardPerDay: fixtureEvents + 1_000 });
  const at = Date.now();
  const createdAt = new Date(at).toISOString();
  const author = (i: number): Author => {
    const id = `ob:user:bench-${i % sizes.actors}`;
    return { actor: id, principal: id, profile: null };
  };
  for (let start = 0; start < sizes.actors; start += BATCH) {
    await board.write((writer) =>
      writer.append(
        Array.from({ length: Math.min(BATCH, sizes.actors - start) }, (_, i): Event => {
          const { actor, principal } = author(start + i);
          return {
            id: writer.head + i + 1,
            type: "actor.seen",
            at,
            actor,
            principal,
            channel: null,
            thread: null,
            message: null,
            visibility: 1,
            payload: { actor, kind: "person", handle: `bench-${start + i}`, name: `Bench ${start + i}`, avatar: null },
          };
        }),
      ),
    );
  }
  const catchup = await seedMessages(board, sizes, at, createdAt, author);
  const backlog = await seedBacklog(store, scope, sizes.deliveries, at, author(0));
  return { instance, catchup, ...backlog };
}

async function seedMessages(
  board: ReturnType<Store["board"]>,
  sizes: FixtureSizes,
  at: number,
  createdAt: string,
  author: (i: number) => Author,
) {
  let catchup = 0;
  const total = sizes.posts + sizes.tasks;
  for (let start = 0; start < total; start += BATCH) {
    await board.write(async (writer) => {
      const events: Event[] = [];
      for (let i = start; i < Math.min(start + BATCH, total); i++) {
        const id = writer.head + events.length + 1;
        if (i === total - Math.min(100, sizes.tasks)) catchup = id - 1;
        const isTask = i >= sizes.posts;
        const sparse = !isTask && i % 997 === 0;
        // Keep 49 dense channels and one sparse subtree at the default size.
        const dense = (isTask ? i - sizes.posts : i - 1) % (sizes.channels - 1);
        const channel = sparse ? `${SUBTREE}leaf` : `bench/${dense}`;
        const rare = i % 997 === 1;
        const text = rare ? `${RARE} ${i}` : `Scale message ${i}`;
        const labels: Message["labels"] = rare ? { cohort: "rare" } : {};
        const by = author(i);
        const fields = {
          id,
          at,
          actor: by.actor,
          principal: by.principal,
          channel,
          thread: id,
          message: id,
          visibility: 0,
        } as const;
        const payload = {
          channel,
          text,
          labels,
          by,
          thread: String(id),
          re: null,
          replyTo: null,
          noSync: false,
          origin: null,
          from: null,
          attachments: [],
          links: [],
        } as const;
        events.push({ ...fields, type: "message.posted", payload });
        if (isTask) events.push(...taskEvents(fields, payload, createdAt, i < total - sizes.openTasks));
      }
      await writer.append(events);
    });
  }
  return catchup;
}

function taskEvents(
  fields: Pick<
    Extract<Event, { type: "message.posted" }>,
    "id" | "at" | "actor" | "principal" | "channel" | "thread" | "message" | "visibility"
  >,
  payload: Pick<
    Message,
    "channel" | "text" | "labels" | "by" | "thread" | "re" | "replyTo" | "noSync" | "origin" | "from"
  >,
  createdAt: string,
  completed: boolean,
): Event[] {
  const { id, at, actor, principal } = fields;
  const { by, thread } = payload;
  const task = {
    state: "ready",
    owner: principal,
    by: actor,
    for: null,
    assignedBy: null,
    needs: [],
    needsBy: null,
    epoch: 0,
    claim: null,
    blocked: null,
    result: null,
    reason: null,
  } as const;
  const view: Message = {
    ...payload,
    id: thread,
    createdAt,
    task: { ...task, needs: [] },
    version: id + 1,
    revision: 1,
    editedAt: null,
    deleted: false,
    reactions: {},
    undelivered: {},
    author: null,
    blocks: [],
    attachments: [],
    links: [],
  };
  const common = { id, thread, by };
  const events: Event[] = [
    { ...fields, id: id + 1, type: "task.created", payload: { ...common, for: null, needs: [], view } },
  ];
  if (!completed) return events;
  const untilMs = at + 3_600_000;
  const until = new Date(untilMs).toISOString();
  const claimed = { ...task, needs: [] as string[], epoch: 1 };
  events.push(
    {
      ...fields,
      id: id + 2,
      type: "task.claimed",
      payload: {
        ...common,
        epoch: 1,
        untilMs,
        until,
        tokenHash: "00".repeat(32),
        view: { ...view, version: id + 2, task: { ...claimed, state: "claimed", claim: { actor, until } } },
      },
    },
    {
      ...fields,
      id: id + 3,
      type: "task.completed",
      payload: {
        ...common,
        epoch: 1,
        result: "Done",
        view: { ...view, version: id + 3, task: { ...claimed, state: "completed", result: "Done" } },
      },
    },
  );
  return events;
}
