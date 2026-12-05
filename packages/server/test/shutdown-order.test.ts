import { expect, test } from "bun:test";
import type { BoardView, Store } from "@openboard/ports";
import { createApp } from "../src/index.ts";
import { call, LOCAL_OWNER, NOW, OWNER, PUBLIC_URL } from "./support/app.ts";
import { openStore } from "./support/drivers.ts";

function pauseWrite(store: Store, pause: () => Promise<void>): Store["board"] {
  return (scope) => {
    const board = store.board(scope);
    const write: BoardView["write"] = (fn) =>
      board.write(async (writer) => {
        await pause();
        return fn(writer);
      });
    return { ...board, write };
  };
}

test.each(["drain", "close"] as const)("%s waits for an active write before storage can close", async (method) => {
  const store = openStore(() => NOW);
  const entered = Promise.withResolvers<void>();
  const proceed = Promise.withResolvers<void>();
  let closes = 0;
  const app = createApp(
    { mode: "local", localOwner: LOCAL_OWNER, localOwnerTokenHash: OWNER.hash, publicUrl: PUBLIC_URL },
    {
      jobs: store.jobs,
      blobs: store.blobs,
      store: {
        ...store,
        board: pauseWrite(store, () => {
          entered.resolve();
          return proceed.promise;
        }),
        async close() {
          closes++;
          await store.close();
        },
      },
    },
    {
      now: () => NOW,
      log: { info() {}, warn() {}, error() {} },
      schedule: () => () => {},
      requestId: () => "shutdown-order",
      randomBytes: (size) => new Uint8Array(size),
    },
  );
  try {
    const request = call(app, "POST", "/messages", { channel: "shutdown", text: "Finish this write" });
    await entered.promise;
    const stopping = app[method]();
    expect(app[method]()).toBe(stopping);
    expect((await call(app, "GET", "/events")).status).toBe(503);
    expect(closes).toBe(0);
    proceed.resolve();
    expect((await request).status).toBe(201);
    await stopping;
    expect(closes).toBe(method === "close" ? 1 : 0);
    if (method === "drain") {
      expect(await store.schemaReady()).toBe(true);
    }
    await app.close();
    expect(closes).toBe(1);
  } finally {
    proceed.resolve();
    await app.close();
  }
});
