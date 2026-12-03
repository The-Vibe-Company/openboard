-- The Postgres migrator runs this in bounded ranges with the board write lock held.
INSERT INTO terms (org_id, board_id, message, term, value)
  SELECT indexed.* FROM messages AS m
  CROSS JOIN LATERAL message_search_terms(m.org_id, m.board_id, m.id, m.text, m.labels, m.view) AS indexed
  WHERE m.board_id = $1 AND m.org_id = $2 AND m.id > $3 AND m.id <= $4
  ON CONFLICT DO NOTHING;
