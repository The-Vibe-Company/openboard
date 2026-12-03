import type { Instance } from "../drivers";

/** The board the workloads run on, and a token that may write there. */
export interface Board {
  readonly url: string;
  readonly token: string;
}

/** Request latency and database counters. Round trips are measured only for Postgres. */
export interface Cost {
  readonly ms: number;
  readonly statements: number;
  readonly roundTrips: number;
}

/**
 * Sends one request to `instance` on `board` with its token and measures it, body read included. A status other than
 * `expected` throws: a failing workload measures nothing.
 */
export async function send(
  instance: Instance,
  board: Board,
  request: { readonly method: string; readonly path: string; readonly body?: unknown; readonly expected: number },
): Promise<{ readonly cost: Cost; readonly body: unknown }> {
  const headers: Record<string, string> = { authorization: `Bearer ${board.token}` };
  if (request.body !== undefined) headers["content-type"] = "application/json";
  const init: RequestInit = { method: request.method, headers };
  if (request.body !== undefined) init.body = JSON.stringify(request.body);
  const { counters } = instance;
  const statementsBefore = counters.statements;
  const roundTripsBefore = counters.roundTrips;
  if (request.method !== "GET") instance.advanceWriteClock();
  const started = performance.now();
  const response = await instance.app.fetch(new Request(`${board.url}${request.path}`, init));
  const body: unknown = await response.json();
  const ms = performance.now() - started;
  if (response.status !== request.expected) {
    throw new Error(`${request.method} ${request.path} answered ${response.status}, not ${request.expected}`);
  }
  return {
    cost: {
      ms,
      statements: counters.statements - statementsBefore,
      roundTrips: counters.roundTrips - roundTripsBefore,
    },
    body,
  };
}

export async function time<T>(instances: readonly Instance[], work: () => Promise<T>) {
  const before = instances.map(({ counters }) => ({
    statements: counters.statements,
    roundTrips: counters.roundTrips,
  }));
  const started = performance.now();
  const result = await work();
  const ms = performance.now() - started;
  let statements = 0;
  let roundTrips = 0;
  for (const [i, previous] of before.entries()) {
    const counters = instances[i]?.counters ?? previous;
    statements += counters.statements - previous.statements;
    roundTrips += counters.roundTrips - previous.roundTrips;
  }
  return { cost: { ms, statements, roundTrips }, result };
}

/** The nearest-rank percentile `p` (0 to 100) of `values`, which must not be empty. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) throw new RangeError("no values to take a percentile of");
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] as number;
}

export type WorkloadName = "post" | "reply" | "channelRead" | "taskCreate" | "taskClaim" | "taskComplete";

/** One workload's result: counters are the most any single run took (exact), times are in milliseconds. */
export interface WorkloadResult<Name extends string = WorkloadName> {
  readonly workload: Name;
  readonly operation: string;
  readonly runs: number;
  readonly statements: number;
  readonly roundTrips: number;
  readonly p50: number;
  readonly p99: number;
}

export function summarize<Name extends string>(
  workload: Name,
  operation: string,
  costs: readonly Cost[],
): WorkloadResult<Name> {
  const times = costs.map(({ ms }) => ms);
  return {
    workload,
    operation,
    runs: costs.length,
    statements: Math.max(...costs.map(({ statements }) => statements)),
    roundTrips: Math.max(...costs.map(({ roundTrips }) => roundTrips)),
    p50: percentile(times, 50),
    p99: percentile(times, 99),
  };
}
