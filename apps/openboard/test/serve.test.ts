import { expect, mock, test } from "bun:test";
import { shutdown } from "../src/serve.ts";

test("shutdown waits for drain and close before exiting 1 when HTTP stop rejects", async () => {
  const drained = Promise.withResolvers<void>();
  const closing = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const server = {
    stop: mock(() => Promise.reject(new Error("HTTP stop failed"))),
  };
  const app = {
    drain: mock(() => drained.promise),
    close: mock(() => {
      closing.resolve();
      return closed.promise;
    }),
  };
  const exit = mock((_code: number) => {});
  const stopped = shutdown(server, app, 0, exit);
  try {
    // Let the HTTP rejection propagate while drain remains pending.
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(app.drain).toHaveBeenCalledTimes(1);
    expect(app.close).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();

    drained.resolve();
    await Promise.race([closing.promise, stopped]);
    expect(app.close).toHaveBeenCalledTimes(1);
    expect(exit).not.toHaveBeenCalled();

    closed.resolve();
    await stopped;
    expect(exit.mock.calls).toEqual([[1]]);
  } finally {
    drained.resolve();
    closed.resolve();
    await stopped;
  }
});
