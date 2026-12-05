import type { BackupAttachment, Blobs, Bucket, LogSegment, PlatformView } from "@openboard/ports";
import type { Deps } from "../deps.ts";
import type { Tenants } from "../http/scope.ts";
import { errorMessage } from "../log.ts";
import type { OrgJobHandler } from "./registry.ts";

export const SHIP_LOG_JOB = "ship-log";
const interval = 10_000;
const maxInterval = 60_000;
const pageSize = 100;
const concurrency = 8;

export const orgPrefix = (orgId: number) => `org/${orgId}/`;

function upload(
  bucket: Bucket,
  orgId: number,
  { boardId, first, last, events, deadline }: LogSegment,
  hosted: boolean,
) {
  const stream = boardId === null ? "log" : `board/${boardId}`;
  const key = `${orgPrefix(orgId)}${stream}/${first}-${last}.ndjson.gz`;
  const ndjson = events
    .map((event) => {
      const record = hosted ? { ...event, org_id: orgId, board_id: boardId ?? 0 } : event;
      return `${JSON.stringify(record)}\n`;
    })
    .join("");
  return bucket.put(key, Bun.gzipSync(new TextEncoder().encode(ndjson)), deadline);
}

async function uploadAttachment(bucket: Bucket, blobs: Blobs, attachment: BackupAttachment, deadline: number) {
  const { orgId, boardId, id, sha256, uploader, at, gcEnqueued, shippedAt } = attachment;
  const prefix = orgPrefix(orgId);
  const path = `${prefix}blobs/sha256/${sha256}`;
  if (!(await bucket.exists(path, deadline))) {
    const stream = await blobs.get({ orgId, sha256 });
    if (!stream) throw new Error("Attachment blob missing during backup");
    await bucket.put(path, await new Response(stream).bytes(), deadline, "application/octet-stream");
  }

  const mapping = `${prefix}attachments/${boardId}/${id}.json`;
  const metadata = new TextEncoder().encode(JSON.stringify({ sha256, uploader, at, gcEnqueued, shippedAt }));
  // A retry may follow a successful PUT whose response was lost; publish the metadata for this attempt.
  await bucket.put(mapping, metadata, deadline, "application/json");
}

export function logShippingJobs(
  bucket: Bucket,
  blobs: Blobs,
  platform: PlatformView,
  tenants: Tenants,
  deps: Deps,
  signal: AbortSignal,
  hosted: boolean,
) {
  async function shipOrg(orgId: number, stopped: () => boolean) {
    let shipped = false;
    async function record(write: Promise<void>) {
      await write;
      shipped = true;
    }
    if (stopped()) return false;
    const started = deps.now();
    try {
      await tenants.jobOrg({ orgId }).shipLogs(
        (segment) => record(upload(bucket, orgId, segment, hosted)),
        stopped,
        deps.now,
        (attachment, deadline) => record(uploadAttachment(bucket, blobs, attachment, deadline)),
        (revision, manifest, deadline) =>
          record(
            bucket.put(
              `${orgPrefix(orgId)}boards/${revision}.json`,
              new TextEncoder().encode(JSON.stringify(manifest)),
              deadline,
              "application/json",
            ),
          ),
      );
    } catch (error) {
      deps.log.error("log shipping failed", { orgId, ms: deps.now() - started, error: errorMessage(error) });
    }
    return shipped;
  }

  async function scan(after: number, stopped: () => boolean) {
    let shipped = 0;
    while (!stopped()) {
      const orgs = await platform.shippingOrgs(after, pageSize);
      for (let i = 0; i < orgs.length; i += concurrency) {
        if (stopped()) return { next: after, shipped };
        const batch = orgs.slice(i, i + concurrency);
        const results = await Promise.all(batch.map((orgId) => shipOrg(orgId, stopped)));
        shipped += results.filter(Boolean).length;
        after = batch.at(-1) ?? after;
      }
      if (orgs.length < pageSize) return { next: 0, shipped };
    }
    return { next: after, shipped };
  }

  const shipment: OrgJobHandler = {
    async run(_org, job, lease) {
      const board = tenants.jobBoard(job);
      const payload = await board.write((writer) => writer.readJob(job.id, lease, deps.now()));
      if (!payload) return false;
      const after = Number(payload.after ?? 0);
      const stopped = () => signal.aborted || deps.now() >= lease.claimedAt + interval;
      const { next, shipped } = await scan(after, stopped);
      const previous = typeof payload.idleDelay === "number" ? payload.idleDelay : 0;
      const idleDelay =
        shipped || next !== 0 || stopped() ? 0 : Math.min(Math.max(previous * 2, interval), maxInterval);
      const dueAt = lease.claimedAt + (idleDelay || interval);
      const rescheduled = await board.write((writer) =>
        writer.rescheduleJob(job.id, lease, deps.now(), dueAt, { after: next, idleDelay }),
      );
      return { worked: rescheduled && shipped > 0, orgs: shipped };
    },
  };
  return { [SHIP_LOG_JOB]: shipment };
}
