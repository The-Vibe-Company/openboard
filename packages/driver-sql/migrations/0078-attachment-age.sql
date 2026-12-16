CREATE INDEX CONCURRENTLY attachments_by_age ON attachments (org_id, at, board_id, id) WHERE attached = 1;
