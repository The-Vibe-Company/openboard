import { type Fragment, type Statement, sql } from "../../sql.ts";
import { splice } from "../threads.ts";

export const everyChannel = sql`t.board_id = ${"boardId"}`;
export const oneChannel = sql`t.channel = ${"channel"}`;
export const subtreeChannels = sql`(t.channel = ${"channel"} OR t.channel LIKE ${"under"} ESCAPE '\\')`;
export type TaskChannels = Statement<"boardId" | "channel" | "under">;

export const ACTIVE_CHANNEL: Fragment = { fragment: () => "" };
export const activeTaskChannel = sql`t.channel NOT IN (
  SELECT path FROM channels WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND archived_at IS NOT NULL
)`;

export const liveTaskRoot = sql`t.root_deleted = 0`;
export const deletedTerminalRoot = sql`t.root_deleted <> 0 AND t.state IN ('canceled', 'completed')`;
export const expiredTaskClaim = sql`t.claim_until <= CAST(${"now"} AS BIGINT)`;

export function taskChannelScope(channel?: string, under?: string) {
  return channel === undefined ? "board" : under === undefined ? "channel" : "subtree";
}

const filterRows: Fragment = {
  fragment: ({ name }) => (name === "sqlite" ? "json_each(filters.data)" : "jsonb_array_elements(filters.data::jsonb)"),
};
const filterValues: Fragment = {
  fragment: ({ name }) =>
    name === "sqlite" ? "json_each(filter.value -> 1)" : "jsonb_array_elements_text(filter.value -> 1)",
};

export const matchesTaskLabels = sql`AND NOT EXISTS (
  SELECT 1 FROM (SELECT CAST(${"labels"} AS TEXT) AS data) AS filters CROSS JOIN ${filterRows} AS filter
  WHERE t.board_id = ${"boardId"} AND NOT EXISTS (
    SELECT 1 FROM terms AS term WHERE term.board_id = ${"boardId"} AND term.message = t.id
      AND term.term = 'label:' || (filter.value ->> 0)
      AND (filter.value -> 1 IS NULL OR term.value IN (
        SELECT allowed.value FROM ${filterValues} AS allowed WHERE t.board_id = ${"boardId"}
      ))
  )
)`;

const LEFT: Fragment = { fragment: () => "" };
const RIGHT: Fragment = { fragment: () => "" };

export function unionTaskProbes<K extends string>(left: Statement<K>, right: Statement<K>): Statement<K> {
  return splice(splice(sql<K>`${LEFT} UNION ALL ${RIGHT}`, LEFT, left), RIGHT, right);
}
