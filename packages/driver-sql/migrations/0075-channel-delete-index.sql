-- Public reads seek the next deletion of the exact channel beyond each candidate event.
CREATE INDEX CONCURRENTLY events_channel_deleted ON events (org_id, board_id, channel, id)
  WHERE type = 'ob.channel.deleted';
