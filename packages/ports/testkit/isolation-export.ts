import { expect } from "bun:test";
import { EXPORT_ORG_JOB, EXPORT_RUN_MS, type Store } from "../src/index.ts";
import { at, storeTenant } from "./isolation-seed.ts";

export async function checkExportFailure(store: Store) {
  const a = await storeTenant(store, "alpha", "a", 2);
  await a.org.requestExport("export", a.personId, at, () => {});
  const lease = { instanceId: "first-export-runner", claimedAt: at };
  const { job } = await store.jobs.claim([EXPORT_ORG_JOB], lease);
  if (!job) throw new Error("missing queued export");
  let now = at;
  const upload = Promise.withResolvers<void>();
  const publishing = Promise.withResolvers<void>();
  const cleanup = async () => {
    throw new Error("export cleanup ran early");
  };
  const running = a.org.runExport(
    job,
    lease,
    () => now,
    async () => {
      publishing.resolve();
      await upload.promise;
    },
    cleanup,
  );
  try {
    await Promise.race([publishing.promise, running]);
    now += EXPORT_RUN_MS + 61_000;
    const contender = { instanceId: "other-export-runner", claimedAt: now };
    const { job: competing } = await store.jobs.claim([EXPORT_ORG_JOB], contender);
    if (!competing) throw new Error("expired lease was not reclaimable");
    const unexpected = async () => {
      throw new Error("a second upload would overwrite the first");
    };
    let republished = false;
    await a.org.runExport(
      competing,
      contender,
      () => now,
      async () => {
        republished = true;
        await unexpected();
      },
      cleanup,
    );
    expect(republished).toBe(false);
    expect(await a.org.readExport("export", a.personId, now)).toMatchObject({ status: "failed" });
    expect(await a.org.requestExport("another", a.personId, now, () => {})).toMatchObject({ status: "pending" });
  } finally {
    upload.resolve();
    expect(await running).toBe(false);
  }
}
