import { expect, spyOn, test } from "bun:test";
import type { Row } from "@openboard/driver-sql";
import type { Store } from "@openboard/ports";
import { SQL } from "bun";
import { createTestDatabases, postgresDriver } from "../src/index.ts";
import { postgresJobs } from "../src/jobs.ts";
import { postgresTestUrl } from "./support/env.ts";

const kinds = ["board", "webhook", "export", "shipping"];

test("four job watchers share a listener, and close waits for an in-progress unlisten", async () => {
  const connected = Promise.withResolvers<void>();
  const unlistening = Promise.withResolvers<void>();
  const unlistened = Promise.withResolvers<void>();
  const webhookArmed = Promise.withResolvers<void>();
  let notify: ((payload: string) => void) | undefined;
  let listens = 0;
  let unlistens = 0;
  let reads = 0;
  const jobs = postgresJobs(
    {
      async listen(channel, onNotification, onListen) {
        expect(channel).toBe("ob_jobs");
        listens++;
        notify = onNotification;
        await connected.promise;
        onListen?.();
        const unlisten = () => {
          unlistens++;
          unlistening.resolve();
          return unlistened.promise;
        };
        return { channel, unlisten, [Symbol.asyncDispose]: unlisten };
      },
    },
    {
      async query(): Promise<Row[]> {
        reads++;
        return [{ due: null }];
      },
      async transaction() {
        throw new Error("unexpected transaction");
      },
    },
    () => 0,
  );

  const due = new Map<string, number>();
  const stops = kinds.map((kind) =>
    jobs.watch(
      [kind],
      (delay) => {
        due.set(kind, delay);
        if (kind === "webhook") webhookArmed.resolve();
        return () => {
          due.delete(kind);
        };
      },
      async () => null,
    ),
  );
  expect(listens).toBe(1);
  connected.resolve();
  await connected.promise;
  expect(reads).toBe(4);
  notify?.(JSON.stringify(["webhook", 123]));
  await webhookArmed.promise;
  expect(due).toEqual(new Map([["webhook", 123]]));
  for (const stop of stops) stop();

  let closed = false;
  const closing = jobs.close();
  void closing.then(() => {
    closed = true;
  });
  await unlistening.promise;
  expect(jobs.close()).toBe(closing);
  expect(closed).toBe(false);
  unlistened.resolve();
  await closing;
  expect(unlistens).toBe(1);
});

test.each(["reconnect", "legacy notification"])("%s refreshes other job watchers when one throws", async (event) => {
  let notify: ((payload: string) => void) | undefined;
  let onListen: (() => void) | undefined;
  let reads = 0;
  const armed = Promise.withResolvers<void>();
  const jobs = postgresJobs(
    {
      async listen(channel, notification, listening) {
        notify = notification;
        onListen = listening;
        const unlisten = async () => {};
        return { channel, unlisten, [Symbol.asyncDispose]: unlisten };
      },
    },
    {
      async query(): Promise<Row[]> {
        reads++;
        return [{ due: 100 }];
      },
      async transaction() {
        throw new Error("unexpected transaction");
      },
    },
    () => 0,
  );

  let throwing = true;
  jobs.watch(
    ["board"],
    () => {
      return () => {
        if (!throwing) return;
        throwing = false;
        throw new Error("watcher cancellation failed");
      };
    },
    async () => null,
  );
  jobs.watch(
    ["webhook"],
    () => {
      armed.resolve();
      return () => {};
    },
    async () => null,
  );

  try {
    onListen?.();
    await armed.promise;
    expect(reads).toBe(2);
    if (event === "reconnect") onListen?.();
    else notify?.("");
    expect(throwing).toBe(false);
    expect(reads).toBe(3);
  } finally {
    throwing = false;
    await jobs.close();
  }
});

async function sessions(admin: SQL): Promise<{ pid: number; query: string }[]> {
  return admin`
    SELECT pid, query FROM pg_stat_activity
    WHERE datname = current_database() AND pid <> pg_backend_pid() AND backend_type = 'client backend'
  `;
}

async function checkCloseOrder(admin: SQL, store: Store, stalled: boolean) {
  const probe = await admin.listen("shutdown_probe", () => {});
  await probe.unlisten();
  const prototype: typeof probe = Object.getPrototypeOf(probe);
  const unlisten = prototype.unlisten;
  const entered = Promise.withResolvers<void>();
  const proceed = Promise.withResolvers<void>();
  const channels: string[] = [];
  const spy = spyOn(prototype, "unlisten").mockImplementation(async function (this: typeof probe) {
    channels.push(this.channel);
    if (this.channel === "ob_jobs") {
      entered.resolve();
      await proceed.promise;
    }
    await unlisten.call(this);
  });
  try {
    const { closing, expire } = startClosing(store);
    await Promise.race([entered.promise, closing]);
    expect(channels).toEqual(["ob_jobs"]);
    expect(await store.schemaReady()).toBe(true);
    if (stalled) {
      expire();
      await closing;
      await expect(store.schemaReady()).rejects.toMatchObject({ code: "unavailable" });
    }
  } finally {
    proceed.resolve();
    try {
      await store.close();
    } finally {
      spy.mockRestore();
    }
  }
  if (!stalled) expect(channels).toEqual(["ob_jobs", "ob_events"]);
}

function startClosing(store: Store) {
  const timeout = globalThis.setTimeout;
  let expire: (() => void) | undefined;
  const spy = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, delay?: number) => {
    expect(delay).toBe(1_500);
    expire = run;
    return timeout(run, delay);
  }) as typeof setTimeout);
  try {
    const closing = store.close();
    if (!expire) throw new Error("missing listener deadline");
    return { closing, expire };
  } finally {
    spy.mockRestore();
  }
}

const url = postgresTestUrl();
if (url) {
  test.each(["acknowledges", "stalls"])(
    "live driver closes the request pool when the job listener %s",
    async (outcome) => {
      const databases = await createTestDatabases(url);
      try {
        const database = await databases.create();
        try {
          await using admin = new SQL(database.url, { max: 1 });
          const store = await postgresDriver({ url: database.url });
          try {
            const armed = Promise.withResolvers<void>();
            for (const kind of kinds) {
              await admin`
              INSERT INTO jobs (org_id, board_id, kind, available_at, payload)
              SELECT org_id, id, ${kind}, 0, '{}' FROM boards WHERE slug = 'main'
            `;
              store.jobs.watch(
                [kind],
                () => {
                  if (kind === "shipping") armed.resolve();
                  return () => {};
                },
                async () => null,
              );
            }
            await armed.promise;
            const listeners = (await sessions(admin))
              .map(({ query }) => query)
              .filter((query) => /^LISTEN/i.test(query));
            // Bun uses one dedicated backend for the pool's LISTEN channels; pg_stat_activity shows its last command.
            expect(listeners).toEqual(['LISTEN "ob_jobs"']);
            await checkCloseOrder(admin, store, outcome === "stalls");
          } finally {
            await store.close();
          }
          // The server can remove backend records shortly after the client has sent Terminate.
          let remaining = await sessions(admin);
          for (let attempt = 0; remaining.length > 0 && attempt < 25; attempt++) {
            remaining = await sessions(admin);
          }
          expect(remaining).toEqual([]);
        } finally {
          await database.drop();
        }
      } finally {
        await databases.close();
      }
    },
  );
}
