import { expect, test } from "bun:test";
import type { PlatformView } from "@openboard/ports";
import { compactOnActivity } from "../src/jobs/compact.ts";
import { NOW } from "./support/app.ts";

test("the activity job resumes renewals after exhausting its window budget", async () => {
  let now = NOW;
  const keys = { orgId: 2, boardId: 3 };
  const calls: Parameters<PlatformView["compactTaskRenewals"]>[] = [];
  let sightings = 0;
  const compactor = compactOnActivity(
    {
      compactionBoards: async (after) => (after === 0 ? [keys] : []),
      compactActorSightings: async () => {
        sightings++;
        return { deleted: 0 };
      },
      compactTaskRenewals: async (...args) => {
        calls.push(args);
        // Retained windows still have a continuation position.
        return { deleted: 0, next: { at: 0, id: calls.length } };
      },
    },
    {
      now: () => now,
      log: {
        info() {},
        warn() {},
        error: (message) => {
          throw new Error(message);
        },
      },
    },
    true,
    new AbortController().signal,
  );
  const cutoff = NOW + 60_000 - 30 * 86_400_000;
  await compactor.run();
  expect(calls).toHaveLength(0);
  now += 60_000;
  await compactor.run();
  expect(sightings).toBe(1);
  expect(calls).toHaveLength(31);
  expect(calls[0]).toEqual([keys, cutoff, true, undefined]);
  now += 60_000;
  await compactor.run();
  expect(calls).toHaveLength(63);
  expect(calls[31]).toEqual([keys, cutoff, true, { at: 0, id: 31 }]);
});
