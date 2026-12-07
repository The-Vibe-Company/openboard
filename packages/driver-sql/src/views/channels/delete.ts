import { type ChannelDeleted, formatId } from "@openboard/core";
import { BLOB_GC_JOB, type BoardKeys, type BoardWriter } from "@openboard/ports";
import type { Db, Dialect, Row } from "../../db.ts";
import { type Fragment, query, sql } from "../../sql.ts";
import { attachmentIds, attachmentLifetime } from "../attachments/index.ts";
import { messageBytes, scheduleBytes } from "../boards.ts";
import { channelView, findChannel } from "../channels.ts";
import { type JobWrites, jobWriter } from "../jobs/index.ts";

const batchRoots: Fragment = {
  fragment: ({ name }) =>
    name === "postgres" ? "jsonb_array_elements_text(batch.tasks::jsonb)" : "json_each(batch.tasks)",
};

export const channelDeleteStatements = {
  channelWasDeleted: sql`SELECT 1 FROM events WHERE org_id = ${"orgId"} AND board_id = ${"boardId"}
    AND channel = ${"path"} AND type = 'ob.channel.deleted' LIMIT 1`,
  channelContents: sql`SELECT
    (SELECT COUNT(*) FROM messages WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND channel = ${"path"} AND deleted = 0) AS messages,
    (SELECT COUNT(*) FROM tasks WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND channel = ${"path"}) AS tasks,
    (SELECT COUNT(*) FROM schedules WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND channel = ${"path"} AND state = 'pending') AS schedules`,
  channelDependents: sql`SELECT DISTINCT t.id, t.channel FROM tasks t JOIN task_needs n ON n.board_id = t.board_id
    AND (n.org_id = t.org_id OR n.org_id IS NULL) AND n.task = t.id
    WHERE t.org_id = ${"orgId"} AND t.board_id = ${"boardId"} AND t.channel <> ${"path"}
      AND n.needs IN (SELECT id FROM tasks WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND channel = ${"path"}) ORDER BY t.id`,
  channelBytes: sql`SELECT
    (SELECT COALESCE(SUM(${messageBytes}), 0) FROM messages m
      WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND channel = ${"path"} AND deleted = 0)
    + (SELECT COALESCE(SUM(${scheduleBytes}), 0) FROM schedules s
      WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND channel = ${"path"}) AS bytes`,
  channelAttachmentIds: sql`SELECT DISTINCT value FROM terms
    WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND term = '^' AND message IN (SELECT id FROM messages WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND channel = ${"path"})`,
  deleteChannelTerms: sql`DELETE FROM terms WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND message IN (SELECT id FROM messages WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND channel = ${"path"})`,
  deleteChannelNeeds: sql`WITH targets AS (SELECT id, board_id FROM tasks WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND channel = ${"path"})
    DELETE FROM task_needs WHERE board_id = ${"boardId"}
    AND (org_id = ${"orgId"} OR org_id IS NULL) AND (task IN (SELECT id FROM targets WHERE board_id = ${"boardId"})
      OR needs IN (SELECT id FROM targets WHERE board_id = ${"boardId"}))`,
  deleteChannelTaskJobs: sql`DELETE FROM jobs WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND kind = 'task-expiry'
    AND job_key IN (SELECT CAST(id AS TEXT) FROM tasks WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND channel = ${"path"})`,
  deleteChannelTaskBatches: sql`DELETE FROM task_batches AS batch
    WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND EXISTS (
      SELECT 1 FROM ${batchRoots} AS root
      JOIN tasks t ON t.id = CAST(root.value AS BIGINT)
      WHERE t.org_id = ${"orgId"} AND t.board_id = ${"boardId"} AND t.channel = ${"path"})`,
  deleteChannelTasks: sql`DELETE FROM tasks WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND channel = ${"path"}`,
  deleteChannelScheduleJobs: sql`DELETE FROM jobs WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND kind = 'schedule-send'
    AND job_key IN (SELECT CAST(id AS TEXT) FROM schedules WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND channel = ${"path"})`,
  deleteChannelSchedules: sql`DELETE FROM schedules WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND channel = ${"path"}`,
  deleteChannelWatcherMatches: sql`DELETE FROM watcher_matches
    WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND thread IN (
      SELECT id FROM messages WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND channel = ${"path"})`,
  deleteChannelDeliveryJobs: sql`DELETE FROM jobs WHERE org_id = ${"orgId"} AND board_id = ${"boardId"}
    AND kind IN ('webhook-delivery', 'webhook-resend') AND payload IN (
      SELECT '{"id":"' || d.id || '"}' FROM webhook_deliveries d JOIN events e
        ON e.org_id = d.org_id AND e.board_id = d.board_id AND e.id = d.event
      WHERE d.org_id = ${"orgId"} AND d.board_id = ${"boardId"} AND e.channel = ${"path"}
        AND d.state IN ('pending', 'sending'))`,
  skipChannelDeliveries: sql`UPDATE webhook_deliveries SET state = 'skipped', done_at = ${"at"}, instance = NULL
    WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND state IN ('pending', 'sending') AND event IN (
      SELECT id FROM events WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND channel = ${"path"})`,
  deleteChannelMessages: sql`DELETE FROM messages WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND channel = ${"path"}`,
  deleteChannelRow: sql`DELETE FROM channels WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND path = ${"path"}`,
  unmarkChannelAttachments: sql`UPDATE attachments AS a SET attached = 0, channel_orphaned = 1
    FROM (SELECT CAST(${"ids"} AS TEXT) AS data) input JOIN ${attachmentIds} wanted ON TRUE
    WHERE a.org_id = ${"orgId"} AND a.board_id = ${"boardId"} AND a.id = wanted.value
    AND NOT EXISTS (SELECT 1 FROM terms t JOIN messages m ON m.org_id = t.org_id AND m.board_id = t.board_id
      AND m.id = t.message AND m.deleted = 0
      WHERE t.org_id = ${"orgId"} AND t.board_id = ${"boardId"} AND t.term = '^' AND t.value = a.id)
    RETURNING id, at`,
};

const s = channelDeleteStatements;

export function channelWriter(
  tx: Db,
  dialect: Dialect,
  keys: BoardKeys,
  preloaded: () => Row | undefined,
  target: number | string | null,
): Pick<BoardWriter, "channel" | "channelContents" | "channelDependents" | "channelWasDeleted"> {
  return {
    async channel(path) {
      const row = preloaded();
      const loadedPath = typeof target === "string" ? target : row?.path;
      return row && path === loadedPath ? channelView(row) : findChannel(tx, dialect, keys, path);
    },
    async channelWasDeleted(path) {
      const row = preloaded();
      if (row && path === target) return Boolean(row.channel_was_deleted);
      return (await query(tx, dialect, s.channelWasDeleted, { ...keys, path })).length > 0;
    },
    async channelContents(path) {
      const [row] = await query(tx, dialect, s.channelContents, { ...keys, path });
      if (!row) throw new Error("channel counts are missing");
      return { messages: Number(row.messages), tasks: Number(row.tasks), schedules: Number(row.schedules) };
    },
    async channelDependents(path) {
      const rows = await query(tx, dialect, s.channelDependents, { ...keys, path });
      return rows.map(({ id, channel }) => ({ id: formatId(Number(id)), channel: String(channel) }));
    },
  };
}

export async function foldChannelDeleted(
  tx: Db,
  dialect: Dialect,
  keys: BoardKeys,
  event: ChannelDeleted,
  reproject: boolean,
  enqueued: JobWrites["committed"],
) {
  const params = { ...keys, path: event.payload.path, at: event.at };
  // Fence queued transports before revocation makes a path eligible under broader grants.
  if (!reproject) {
    await query(tx, dialect, s.deleteChannelWatcherMatches, params);
    await query(tx, dialect, s.deleteChannelDeliveryJobs, params);
    await query(tx, dialect, s.skipChannelDeliveries, params);
  }
  const attachments = await query(tx, dialect, s.channelAttachmentIds, params);
  for (const statement of [
    s.deleteChannelTerms,
    s.deleteChannelNeeds,
    s.deleteChannelTaskJobs,
    s.deleteChannelTaskBatches,
    s.deleteChannelTasks,
    s.deleteChannelScheduleJobs,
    s.deleteChannelSchedules,
    s.deleteChannelMessages,
    s.deleteChannelRow,
  ]) {
    await query(tx, dialect, statement, params);
  }
  if (attachments.length === 0) return;
  const orphans = await query(tx, dialect, s.unmarkChannelAttachments, {
    ...keys,
    ids: JSON.stringify(attachments.map(({ value }) => value)),
  });
  if (reproject) return;
  const jobs = jobWriter(tx, dialect, keys, enqueued);
  for (const { id, at } of orphans) {
    await jobs.enqueue(BLOB_GC_JOB, Math.max(event.at, Number(at) + attachmentLifetime), { id: String(id) });
  }
}
