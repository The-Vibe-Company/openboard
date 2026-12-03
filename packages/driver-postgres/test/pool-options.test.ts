import { expect, test } from "bun:test";
import { openPool } from "../src/pool.ts";

test("the request pool applies connection limits and converts configured milliseconds for Bun", async () => {
  const url = "postgres://board@db.example/openboard";
  await using defaults = openPool(url);
  expect(defaults.options).toMatchObject({ max: 10, idleTimeout: 0, maxLifetime: 0 });
  await using tuned = openPool(url, { max: 4, idleTimeoutMs: 1_250, maxLifetimeMs: 60_000 });
  // Bun exposes its normalized timeouts in milliseconds.
  expect(tuned.options).toMatchObject({ max: 4, idleTimeout: 1_250, maxLifetime: 60_000 });
});
