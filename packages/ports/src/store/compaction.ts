import type { BoardKeys } from "../tenant-scope.ts";

export interface CompactionCursor {
  readonly at: number;
  readonly id: number;
}

type CompactWindow = (
  keys: BoardKeys,
  cutoff: number,
  requiresShipping: boolean,
  after?: CompactionCursor,
) => Promise<{ deleted: number; next?: CompactionCursor }>;

export interface Compaction {
  /** Discover live board routing keys in ascending order for maintenance. */
  compactionBoards(after: number, limit: number): Promise<readonly BoardKeys[]>;
  /** Scan and compact one bounded window of old sightings without the board lock. */
  compactActorSightings: CompactWindow;
  /** Scan and compact one bounded window of old, superseded task renewals. */
  compactTaskRenewals: CompactWindow;
}
