CREATE INDEX CONCURRENTLY tasks_board_state_active ON tasks (board_id, state, active DESC, id DESC)
  WHERE root_deleted = 0;
CREATE INDEX CONCURRENTLY tasks_board_channel_state_active ON tasks (board_id, channel text_pattern_ops, state, active DESC, id DESC)
  WHERE root_deleted = 0;
-- Completed and canceled tasks stay visible after the root is deleted.
CREATE INDEX CONCURRENTLY tasks_deleted_terminal ON tasks (board_id, state, active DESC, id DESC)
  WHERE root_deleted <> 0 AND state IN ('completed', 'canceled');
-- Keep board-wide counts on a narrow index. Only claims need their heap rows.
CREATE INDEX CONCURRENTLY tasks_live_counts ON tasks (board_id, state)
  WHERE root_deleted = 0 AND state <> 'claimed';
