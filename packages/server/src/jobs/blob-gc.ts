import type { ExternalBoardJobHandler } from "./registry.ts";

export function objectGcJob(): ExternalBoardJobHandler {
  return { runBoard: (board, job, lease) => board.collectObject(job.id, lease) };
}

export function blobGcJob(protectUnshipped: boolean): ExternalBoardJobHandler {
  return { runBoard: (board, job, lease) => board.collectAttachment(job.id, lease, protectUnshipped) };
}
