-- Find a task's later renewal without scanning its other events.
CREATE INDEX CONCURRENTLY events_task_renewals ON events (board_id, thread, id)
  WHERE type = 'task.renewed' AND visibility = 0;

-- Bound the chronological scan to renewal events.
CREATE INDEX CONCURRENTLY events_task_renewals_age ON events (board_id, at, id)
  WHERE type = 'task.renewed' AND visibility = 0;

-- Find activity that still represents the agent on the candidate's UTC day.
CREATE INDEX CONCURRENTLY events_usage_agent_activity ON events (board_id, actor, at, id)
  WHERE type <> 'actor.seen' AND actor LIKE 'ob:conn:%+%';

-- A match or delivery can still need a renewal's event body.
CREATE INDEX CONCURRENTLY matches_pending_event ON watcher_matches (board_id, event) WHERE state = 'pending';
CREATE INDEX CONCURRENTLY deliveries_event ON webhook_deliveries (board_id, event) WHERE event IS NOT NULL;
