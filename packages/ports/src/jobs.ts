import type { BoardKeys } from "./store.ts";

export const JOB_LEASE_MS = 30_000;

export const USAGE_ROLLUP_JOB = "usage-rollup";
export const BLOB_GC_JOB = "blob-gc";
export const OBJECT_GC_JOB = "object-gc";
export const ATTACHMENT_RETENTION_JOB = "attachment-retention";
export const SCHEDULE_SEND_JOB = "schedule-send";
export const TASK_EXPIRY_JOB = "task-expiry";
export const BACKFILL_BOARD_ORG_JOB = "backfill-board-org";
export const PURGE_ORG_JOB = "purge-org";

export interface Job extends BoardKeys {
  readonly id: string;
  readonly kind: string;
}

export interface JobLease {
  readonly instanceId: string;
  readonly claimedAt: number;
}

export type JobSchedule = (delayMs: number, run: () => void | Promise<void>) => () => void;

export type JobClaim = { readonly job: Job } | { readonly job: null; readonly nextDue: number | null };

/** Cross-board dispatch exposes routing metadata only. Effects re-enter the scoped board writer. */
export interface Jobs {
  /** Dispatchable queue depth and earliest available time per requested kind. */
  dueMetrics(kinds: readonly string[], now: number): Promise<readonly JobDueMetrics[]>;
  claim(kinds: readonly string[], lease: JobLease): Promise<JobClaim>;
  /** Make this runner’s outstanding leases due immediately, optionally protecting its current job. */
  release(instanceId: string, now: number, exceptId?: string): Promise<void>;
  watch(kinds: readonly string[], schedule: JobSchedule, wake: () => Promise<number | null>): () => void;
}

export interface JobDueMetrics {
  readonly kind: string;
  readonly count: number;
  readonly oldest: number | null;
}

export type JobPayload = Readonly<Record<string, unknown>>;

export interface BoardJobWriter {
  enqueue(kind: string, dueAt: number, payload: JobPayload): Promise<void>;
  /** Read the payload of the live lease without consuming it. */
  readJob(id: string, lease: JobLease, now: number): Promise<JobPayload | null>;
  /** Return a live lease to the queue with a new due time and payload. */
  rescheduleJob(id: string, lease: JobLease, now: number, dueAt: number, payload: JobPayload): Promise<boolean>;
  /** Consume the live lease in this transaction. An effect that throws rolls consumption back as well. */
  takeJob(id: string, lease: JobLease, now: number): Promise<JobPayload | null>;
}
