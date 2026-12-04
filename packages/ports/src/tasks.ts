import type { countTasks, Message, OutputOf, ThreadSummary } from "@openboard/contract";

/** What a task list asks for: the store matches, the server resolves `me` and parses cursors first. */
export interface TaskListQuery {
  /** A channel, or with `under` (a `LIKE` operand from core's `channelFilter`) every channel below it too; absent, every channel. */
  readonly channel?: string;
  readonly under?: string;
  /** The states to list (core's `taskStates`). */
  readonly states: readonly string[];
  /** Root labels, as core's `labelFilters` reads them: each key set, and with values one of them. */
  readonly labels?: readonly (readonly [key: string, values?: readonly string[]])[];
  /** Whose root: an actor ID, or a handle (a person's covers its agents' messages). */
  readonly by?: string;
  /** A principal ID, or the handle of a principal's own actor. */
  readonly owner?: string;
  /** An actor ID or handle the task is assigned to. */
  readonly for?: string;
  /** The root position of a direct prerequisite. */
  readonly needs?: number;
  /** Tasks made after this position. */
  readonly after?: number;
  /** Select the last active matches and return the latest active last. */
  readonly latest?: boolean;
  readonly limit: number;
}

export type TaskCountQuery = Pick<TaskListQuery, "channel" | "under" | "labels" | "owner" | "for">;

export interface BoardTaskReads {
  /** The board head and oldest claimable root from the same snapshot, with actor assignments first. */
  nextReadyTask(query: ReadyTaskQuery): Promise<{ head: number; task: Message | null }>;
  /** The root of a task on this board, or null when this board has no such task. */
  taskRoot(id: number): Promise<Message | null>;
  taskBatch(principal: string, id: string): Promise<{ digest: string; roots: Message[] } | null>;
  /** Exact counts of the visible tasks by effective state. */
  countTasks(query: TaskCountQuery): Promise<OutputOf<typeof countTasks>["counts"]>;
  /** A page of matching tasks as thread summaries, with the snapshot's head. */
  listTasks(query: TaskListQuery): Promise<{ tasks: ThreadSummary[]; head: number }>;
}

export interface ReadyTaskQuery {
  readonly labels?: TaskListQuery["labels"];
  readonly channel: string;
  readonly under?: string;
  readonly actor: string;
  readonly principal: string;
  readonly from?: readonly string[];
  readonly now: number;
}

/** An exact channel, a subtree (root and prefix), or the default rule (both null). */
type TaskNeedReadRule = readonly [channel: string | null, prefix: string | null, read: 0 | 1];

/** What a write reads of tasks under the board's lock. */
export interface BoardTaskWriter extends Pick<BoardTaskReads, "taskRoot" | "taskBatch" | "nextReadyTask"> {
  /** Walk added prerequisites up to the first excess task, stopping at the target or a readable completed task. */
  walkTaskNeeds(ids: readonly number[], target: number, read: "all" | readonly TaskNeedReadRule[]): Promise<number[]>;
  taskNeeds(ids: readonly number[]): Promise<Message[]>;
  taskDependants(id: number): Promise<{ any: boolean; ready: Message[] }>;
  /** The private token hash for the current claim, read under the board lock. */
  taskClaimProof(id: number): Promise<{ hash: Uint8Array; until: number } | null>;
}
