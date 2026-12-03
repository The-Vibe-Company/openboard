import { countTasks, type InputOf, listActors, listTasks, listThreads, readEvents } from "@openboard/contract";
import { boot, type Mode, type Server } from "../drivers";
import { countArmedTimers } from "../timers";
import { type Cost, send, summarize, time, type WorkloadResult } from "../workloads/request";
import { runSseWorkload } from "../workloads/sse";
import { runBacklog } from "./backlog";
import { CHANNEL, DEFAULT_ROWS, fixtureSizes, RARE, SUBTREE, seed } from "./seed";

const SAMPLES = 100;

export function scaleRows(value: string | undefined): number {
  const rows = value === undefined ? DEFAULT_ROWS : Number(value);
  if ((value !== undefined && !/^\d+$/.test(value)) || !Number.isSafeInteger(rows) || rows < 1 || rows > 1_000_000) {
    throw new Error("--rows must be an integer from 1 to 1000000");
  }
  return rows;
}

function readCases(after: number) {
  const call = <
    const Op extends typeof listThreads | typeof listTasks | typeof countTasks | typeof readEvents | typeof listActors,
  >(
    op: Op,
    workload: string,
    query?: InputOf<Op>,
  ) => ({
    operation: op.name,
    workload,
    path: `${op.route.path}?${new URLSearchParams(
      Object.entries(query ?? {}).flatMap(([key, value]) =>
        (Array.isArray(value) ? value : [value]).map((item): [string, string] => [key, String(item)]),
      ),
    )}`,
  });
  return [
    call(listThreads, "plain", { channel: CHANNEL }),
    call(listThreads, "rare text", { channel: "bench/", text: RARE }),
    call(listThreads, "rare label", { channel: "bench/", label: ["cohort=rare"] }),
    call(listThreads, "sparse subtree", { channel: SUBTREE }),
    call(listTasks, "open", { state: "open" }),
    call(listTasks, "completed latest", { state: "completed", latest: true }),
    call(listTasks, "all states", { state: "all" }),
    call(countTasks, "board-wide"),
    call(countTasks, "per channel", { channel: CHANNEL }),
    call(readEvents, "last 80 all", { last: 80, all: "true" }),
    call(readEvents, "catch-up", { after: String(after) }),
    call(readEvents, "channel filter", { last: 80, channel: CHANNEL }),
    call(listActors, "board-wide"),
  ];
}

async function measureReads(
  server: Server,
  fixture: Awaited<ReturnType<typeof seed>>,
  sizes: ReturnType<typeof fixtureSizes>,
) {
  const workloads: WorkloadResult<string>[] = [];
  for (const { workload, operation, path } of readCases(fixture.catchup)) {
    const run = () => send(fixture.instance, server.board, { method: "GET", path, expected: 200 });
    const { body } = await run();
    if (operation === countTasks.name && workload === "board-wide") {
      const { counts } = body as (typeof countTasks.output)["static"];
      if (
        counts.all !== sizes.tasks ||
        counts.open !== sizes.openTasks ||
        counts.completed !== sizes.tasks - sizes.openTasks
      ) {
        throw new Error("scale task fixture counts did not match");
      }
    }
    const costs: Cost[] = [];
    for (let i = 0; i < SAMPLES; i++) costs.push((await run()).cost);
    workloads.push(summarize(workload, operation, costs));
  }
  return workloads;
}

export async function measureScale(mode: Mode, rows: number) {
  let server: Server | undefined;
  try {
    const idleTimers = await countArmedTimers(async () => {
      server = await boot(mode, true);
    });
    if (!server) throw new Error("scale server did not boot");
    if (idleTimers !== 0) throw new Error(`${mode} scale timers armed when idle: ${idleTimers}`);
    const sizes = fixtureSizes(rows);
    const started = performance.now();
    const fixture = await seed(server, sizes);
    const seedMs = performance.now() - started;
    const workloads = await measureReads(server, fixture, sizes);
    workloads.push(...(await runBacklog(fixture.instance, fixture)));
    const instances = server.instances;
    const costs: Cost[] = [];
    const sse = await runSseWorkload(server, {
      events: SAMPLES,
      async measure(deliver) {
        const { cost, result } = await time(instances, deliver);
        costs.push({ ...cost, ms: result });
        return result;
      },
    });
    workloads.push(summarize(`${sse.tails} tails`, "SSE fan-out", costs));
    return { mode, sizes: { ...sizes, events: fixture.head }, seedMs, idleTimers, workloads, sse };
  } finally {
    await server?.close();
  }
}

export function formatScale({ mode, sizes, seedMs, idleTimers, workloads }: Awaited<ReturnType<typeof measureScale>>) {
  return [
    `### Scale benchmark (${mode})`,
    "",
    `${sizes.posts} posts + ${sizes.tasks} task roots, ${sizes.openTasks} open tasks, ${sizes.channels} channels, ${sizes.actors} actors, ${sizes.events} events, ${sizes.deliveries} deliveries and jobs. Seed ${(seedMs / 1000).toFixed(2)} s. Idle timers ${idleTimers}.`,
    "",
    "| Operation | Workload | Runs | Max statements | Max round trips | p50 ms | p99 ms |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: |",
    ...workloads.map(
      ({ operation, workload, runs, statements, roundTrips, p50, p99 }) =>
        `| ${operation} | ${workload} | ${runs} | ${statements} | ${roundTrips} | ${p50.toFixed(3)} | ${p99.toFixed(3)} |`,
    ),
  ].join("\n");
}
