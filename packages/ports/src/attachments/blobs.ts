import type { Attachment } from "@openboard/contract";
import type { JobLease } from "../jobs.ts";
import type { BoardKeys } from "../tenant-scope.ts";

export interface BlobKey {
  readonly orgId: number;
  readonly sha256: string;
}

export interface Blobs {
  /** Private, immutable live objects. The driver owns the organization prefix. */
  readonly objects?: {
    stage(key: BlobKey & BoardKeys, data: Uint8Array, size: number, compressed: boolean): Promise<StagedObject>;
    remove(orgId: number, object: string): Promise<void>;
    migrate(orgId: number): Promise<{ moved: number; bytes: number }>;
  };
  /** When supplied, zstd is the smaller representation admitted by the quota check. */
  put(key: BlobKey, bytes: Uint8Array, at: number, zstd?: Uint8Array, object?: string): Promise<void>;
  /** Returns a detached generation for the caller to enqueue for deletion before committing. */
  delete(key: BlobKey): Promise<string | void>;
  get(key: BlobKey): Promise<ReadableStream<Uint8Array> | null>;
}

export interface StagedObject {
  readonly object: string;
  readonly jobId: string;
  readonly until: number;
}

export interface AttachmentRecord {
  readonly attachment: Attachment;
  readonly key: BlobKey;
  readonly uploader: string;
  readonly channels: readonly string[];
}

export interface AttachmentReads {
  attachments(ids: readonly string[]): Promise<AttachmentRecord[]>;
}

export interface AttachmentWrites {
  /** Consume a GC or retention lease without crossing the board boundary. */
  collectAttachment(jobId: string, lease: JobLease, protectUnshipped?: boolean): Promise<boolean>;
  collectObject(jobId: string, lease: JobLease): Promise<boolean>;
  uploadAttachment(
    attachment: Attachment,
    sha256: string,
    uploader: string,
    bytes: Uint8Array,
    at: number,
    protectUnshipped?: boolean,
  ): Promise<void>;
}
