CREATE INDEX CONCURRENTLY messages_text_trgm ON messages USING gin (text_lower gin_trgm_ops) WHERE deleted = 0;
CREATE INDEX CONCURRENTLY threads_channel_pattern ON messages (board_id, channel text_pattern_ops, active DESC, id DESC)
  WHERE re IS NULL AND deleted = 0;
-- Subtree pages also include deleted roots.
CREATE INDEX CONCURRENTLY threads_deleted_channel_pattern ON messages (board_id, channel text_pattern_ops, active DESC, id DESC)
  WHERE re IS NULL AND deleted <> 0;
