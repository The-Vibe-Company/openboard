import { expect, test } from "bun:test";
import { decideDelete, decideDeleteChannel, formatId, messages } from "@openboard/core";
import { type OpenStore, testScope } from "../index.ts";

export function channelsSuite(driver: string, open: OpenStore): void {
  test(`${driver}: lists channel counts and the board head in path order`, async () => {
    const store = await open();
    try {
      const keys = await store.platform().findBoard("local", "main");
      if (!keys) throw new Error("the implicit board local/main is missing");
      const board = store.board(testScope(keys));
      expect(await board.listChannels({ limit: 10 })).toEqual({ channels: [], head: 0 });

      const by = { actor: "ob:user:local-dev", principal: "ob:user:local-dev", profile: null };
      for (const channel of ["dev/web", "dev", "dev"]) {
        await board.write(async (writer) => {
          const { events } = messages.decidePost(
            { head: writer.head },
            { channel, text: "hello" },
            { by, now: 1_700_000_000_000 },
          );
          await writer.append(events);
        });
      }

      expect(await board.listChannels({ limit: 10 })).toEqual({
        channels: [
          { path: "dev", lastIndex: 3, messages: 2, threads: 2 },
          { path: "dev/web", lastIndex: 1, messages: 1, threads: 1 },
        ],
        head: 3,
      });
      await board.write(async (writer) => {
        expect(await writer.channel("dev")).toEqual({ path: "dev", lastIndex: 3, messages: 2, threads: 2 });
        expect(await writer.channel("de")).toBeNull();
      });
      const otherOrg = store.board(testScope({ ...keys, orgId: keys.orgId + 1 }));
      expect(await otherOrg.listChannels({ limit: 10 })).toEqual({ channels: [], head: 0 });
    } finally {
      await store.close();
    }
  });

  test(`${driver}: pages channels by path after a cursor, under a prefix, keeping the head`, async () => {
    const store = await open();
    try {
      const keys = await store.platform().findBoard("local", "main");
      if (!keys) throw new Error("the implicit board local/main is missing");
      const board = store.board(testScope(keys));
      const by = { actor: "ob:user:local-dev", principal: "ob:user:local-dev", profile: null };
      for (const channel of ["dev/web", "ops", "dev", "devops"]) {
        await board.write(async (writer) => {
          const { events } = messages.decidePost({ head: writer.head }, { channel, text: "hi" }, { by, now: 1 });
          await writer.append(events);
        });
      }
      const paths = async (query: Parameters<typeof board.listChannels>[0]) => {
        const { channels, head } = await board.listChannels(query);
        return { paths: channels.map((channel) => channel.path), head };
      };
      expect(await paths({ limit: 2 })).toEqual({ paths: ["dev", "dev/web"], head: 4 });
      expect(await paths({ after: "dev/web", limit: 2 })).toEqual({ paths: ["devops", "ops"], head: 4 });
      expect(await paths({ prefix: "dev/", limit: 10 })).toEqual({ paths: ["dev/web"], head: 4 });
      expect(await paths({ prefix: "dev", after: "dev", limit: 10 })).toEqual({
        paths: ["dev/web", "devops"],
        head: 4,
      });
      expect(await paths({ prefix: "zz", limit: 10 })).toEqual({ paths: [], head: 4 });
    } finally {
      await store.close();
    }
  });
  channelDeletionSuite(driver, open);
}

function channelDeletionSuite(driver: string, open: OpenStore): void {
  test(`${driver}: deletes an empty channel but keeps its tombstones; children and live messages keep one`, async () => {
    const store = await open();
    try {
      const keys = await store.platform().findBoard("local", "main");
      if (!keys) throw new Error("the implicit board local/main is missing");
      const board = store.board(testScope(keys));
      const by = { actor: "ob:user:local-dev", principal: "ob:user:local-dev", profile: null };
      for (const channel of ["dev", "dev/web", "devops", "28159"]) {
        await board.write(async (writer) => {
          const { events } = messages.decidePost({ head: writer.head }, { channel, text: "hi" }, { by, now: 1 });
          await writer.append(events);
        });
      }
      await board.write(async (writer) => {
        const target = await writer.message(4);
        await writer.append(decideDelete({ head: writer.head, target }, { id: formatId(4) }, { by, now: 2 }));
      });
      await board.write(async (writer) => {
        expect(await writer.channelContents("dev")).toEqual({ live: 1, children: true });
        expect(await writer.channelContents("devops")).toEqual({ live: 1, children: false });
        const contents = await writer.channelContents("28159");
        expect(contents).toEqual({ live: 0, children: false });
        const existing = await writer.channel("28159");
        await writer.append([decideDeleteChannel({ head: writer.head, existing, contents }, "28159", { by, now: 3 })]);
      });
      const { channels } = await board.listChannels({ limit: 10 });
      expect(channels.map(({ path }) => path)).toEqual(["dev", "dev/web", "devops"]);
      await board.write(async (writer) => {
        expect(await writer.channel("28159")).toBeNull();
        expect(await writer.message(4)).toMatchObject({ id: formatId(4), channel: "28159", deleted: true });
      });
    } finally {
      await store.close();
    }
  });
}
