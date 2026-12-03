CREATE INDEX CONCURRENTLY jobs_instance ON jobs (instance_id, available_at) WHERE instance_id IS NOT NULL;
CREATE INDEX CONCURRENTLY deliveries_lane_active ON webhook_deliveries (webhook, thread, event)
  WHERE state IN ('pending', 'sending');
CREATE INDEX CONCURRENTLY watcher_matches_ready ON watcher_matches (board_id, owner, event, id) WHERE state = 'pending';
CREATE INDEX CONCURRENTLY schedules_board_state ON schedules (board_id, state, id);
CREATE INDEX CONCURRENTLY connection_agents_active ON connection_agents (board_id, connection, profile_key, token_expires DESC)
  WHERE revoked_at IS NULL;
CREATE INDEX CONCURRENTLY channels_board_path_ucs ON channels (board_id, path COLLATE ucs_basic);
CREATE INDEX CONCURRENTLY actors_lower_handle ON actors (board_id, lower(handle), id);
CREATE INDEX CONCURRENTLY actors_handle_ucs ON actors (board_id, handle COLLATE ucs_basic, id COLLATE ucs_basic);
