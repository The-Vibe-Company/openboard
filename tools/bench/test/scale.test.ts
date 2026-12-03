import { expect, test } from "bun:test";
import { boot } from "../src/drivers";
import { runBacklog } from "../src/scale/backlog";
import { scaleRows } from "../src/scale/run";
import { fixtureSizes, seed } from "../src/scale/seed";
import { send } from "../src/workloads/request";

test("scale sizes keep a small open task population and reject invalid overrides", () => {
  expect(fixtureSizes(scaleRows(undefined))).toEqual({
    posts: 50_000,
    channels: 50,
    tasks: 20_000,
    openTasks: 1_000,
    actors: 5_000,
    deliveries: 20_000,
  });
  expect(scaleRows("10")).toBe(10);
  for (const invalid of ["0", "-1", "1.5", "1e3", "1000001", ""]) {
    expect(() => scaleRows(invalid)).toThrow("--rows");
  }
});

test("the scale fixture exposes sparse threads and mixed tasks and sweeps expired deliveries", async () => {
  const server = await boot("local", true);
  try {
    const fixture = await seed(server, fixtureSizes(100));
    const read = (path: string) => send(fixture.instance, server.board, { method: "GET", path, expected: 200 });
    expect((await read("/tasks/counts")).body).toMatchObject({ counts: { all: 40, open: 2, completed: 38 } });
    expect((await read("/threads?channel=sparse/")).body).toMatchObject({
      threads: [{ message: { channel: "sparse/leaf" } }],
    });
    for (const filter of ["text=rare-bench-marker", "label=cohort%3Drare"]) {
      expect((await read(`/threads?channel=bench/&${filter}`)).body).toMatchObject({
        threads: [{ message: { labels: { cohort: "rare" } } }],
      });
    }
    // A boot on the previous UTC day can leave an older usage job ahead of the delivery day's job.
    const day = 86_400_000;
    const today = fixture.at - (fixture.at % day);
    await fixture.instance.store
      .board(fixture.scope)
      .write((writer) => writer.enqueue("usage-rollup", today, { day: today - day }));
    const rows = await runBacklog(fixture.instance, fixture);
    expect(rows.map(({ operation, runs }) => [operation, runs])).toEqual([
      ["claimJob", 20],
      ["sweepExpired", 10],
    ]);
  } finally {
    await server.close();
  }
});
