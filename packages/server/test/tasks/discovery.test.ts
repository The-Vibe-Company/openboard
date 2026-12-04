import { expect, mock, test } from "bun:test";
import type { Can, Channel } from "@openboard/contract";
import type { ChannelsQuery } from "@openboard/ports";
import { callerCan, type Principal } from "../../src/deps.ts";
import { readableChannels } from "../../src/operations/channels.ts";
import { readableTaskCounts, readableTasks } from "../../src/operations/tasks/discovery.ts";

const reader = (can: Can): Principal => ({
  actor: "ob:user:reader",
  principal: "ob:user:reader",
  profile: null,
  [callerCan]: can,
});

const channel = (path: string): Channel => ({ path, lastIndex: 0, messages: 0, threads: 0 });
const readyCounts = Object.freeze({
  open: 1,
  ready: 1,
  waiting: 0,
  claimed: 0,
  blocked: 0,
  completed: 0,
  failed: 0,
  canceled: 0,
  all: 1,
});

function context(by: Principal) {
  const request = new AbortController();
  const shutdown = new AbortController();
  return {
    request,
    drain: shutdown,
    ctx: { by, reauthorize: mock(async () => by), signal: request.signal, shutdown: shutdown.signal },
  };
}

test("channel discovery batches restricted reads and uses the original size for unrestricted reads", async () => {
  const publicChannel = channel("public");
  const privateChannel = channel("members");
  const listChannels = mock(async (_query: ChannelsQuery) => ({ channels: [privateChannel, publicChannel], head: 50 }));
  const board = { listChannels };
  const restricted = context(reader({ "*": ["read"], members: [] }));
  expect(await readableChannels({ ...restricted.ctx, board }, { limit: 2 })).toEqual({
    channels: [publicChannel],
    head: 50,
  });
  expect(listChannels.mock.calls).toEqual([[{ after: undefined, limit: 100 }]]);

  listChannels.mockClear();
  const unrestricted = context(reader({ "*": ["read"] }));
  expect(await readableChannels({ ...unrestricted.ctx, board }, { limit: 2 })).toEqual({
    channels: [privateChannel, publicChannel],
    head: 50,
  });
  expect(listChannels.mock.calls).toEqual([[{ after: undefined, limit: 2 }]]);
});

test("discovery checks cancellation before starting any further I/O", async () => {
  const { ctx, request } = context(reader({ public: ["read"] }));
  const reason = new Error("request cancelled");
  const listChannels = mock(async () => {
    request.abort(reason);
    return { channels: [channel("public")], head: 1 };
  });
  await expect(readableChannels({ ...ctx, board: { listChannels } }, { limit: 2 })).rejects.toBe(reason);
  expect(ctx.reauthorize).not.toHaveBeenCalled();
  expect(listChannels).toHaveBeenCalledTimes(1);
});

test("task discovery refuses work during shutdown", async () => {
  const { ctx, drain } = context(reader({ "*": ["read"] }));
  drain.abort();
  const listTasks = mock(async () => ({ tasks: [], head: 1 }));
  const unexpected = async (): Promise<never> => {
    throw new Error("Unexpected board read");
  };
  await expect(
    readableTasks(
      { ...ctx, board: { listTasks, countTasks: unexpected, listChannels: unexpected } },
      {
        states: ["ready"],
        limit: 10,
      },
    ),
  ).rejects.toMatchObject({ code: "unavailable" });
  expect(listTasks).not.toHaveBeenCalled();
});

test("task counts report a retryable error when authorization never stabilizes", async () => {
  const { ctx } = context(reader({ "*": ["read"] }));
  let rechecks = 0;
  ctx.reauthorize.mockImplementation(async () => reader({ "*": rechecks++ % 2 ? ["read"] : ["read", "post"] }));
  const countTasks = mock(async () => readyCounts);
  const unexpected = async (): Promise<never> => {
    throw new Error("Unexpected board read");
  };
  await expect(
    readableTaskCounts({ ...ctx, board: { countTasks, listChannels: unexpected, listTasks: unexpected } }),
  ).rejects.toMatchObject({ code: "unavailable" });
  expect(ctx.reauthorize).toHaveBeenCalledTimes(5);
  expect(countTasks).toHaveBeenCalledTimes(5);
});

test.each(["board write", "claim expiry"] as const)(
  "narrow task counts retry after a %s during the scan",
  async (change) => {
    const { ctx } = context(reader({ public: ["read"] }));
    let head = 1;
    const listChannels = async () => ({ channels: [channel("public")], head });
    let first = true;
    const countTasks = mock(async () => {
      if (!first) return readyCounts;
      first = false;
      if (change === "board write") {
        head += 1;
        return { ...readyCounts, ready: 2, open: 2, all: 2 };
      }
      return { ...readyCounts, ready: 0, claimed: 1 };
    });
    const listTasks = async (): Promise<never> => {
      throw new Error("Unexpected task page");
    };
    await expect(readableTaskCounts({ ...ctx, board: { listChannels, countTasks, listTasks } })).resolves.toEqual(
      readyCounts,
    );
    expect(ctx.reauthorize).toHaveBeenCalledTimes(2);
  },
);
