-- Keep keys bounded even for literal references in imported or malformed text.
-- Readers recheck these buckets against the stored reference or reaction JSON.
CREATE FUNCTION message_search_terms(row_org BIGINT, row_board BIGINT, row_id BIGINT,
  row_text TEXT, row_labels TEXT, row_view TEXT)
RETURNS TABLE (org_id BIGINT, board_id BIGINT, message BIGINT, term TEXT, value TEXT)
LANGUAGE SQL IMMUTABLE AS $$
  WITH source_rows(org_id, board_id, message, body, labels, view) AS (
    SELECT row_org, row_board, row_id, row_text, row_labels, row_view
  ), candidates AS (
    SELECT org_id, board_id, message, 'mention' AS term, replace(substr(ref.value, 1, 128), '+', ']') AS token
    FROM source_rows CROSS JOIN string_to_table(body, '@[') WITH ORDINALITY AS ref(value, n) WHERE ref.n > 1
    UNION ALL
    SELECT org_id, board_id, message, 'reaction', substr(ref.value, 1, 128)
    FROM source_rows CROSS JOIN string_to_table(view::jsonb ->> 'reactions', '"') WITH ORDINALITY AS ref(value, n)
    WHERE ref.n > 1
  ), unresolved AS (
    SELECT org_id, board_id, message, substr(lower(entry.value ->> 'written'), 1, 128) AS name
    FROM source_rows CROSS JOIN jsonb_array_elements(view::jsonb -> 'mentions') AS entry
    WHERE entry.value ->> 'actor' IS NULL
  )
  SELECT org_id, board_id, message, term, substr(token, 1, strpos(token || ']', ']') - 1) FROM candidates
  UNION ALL
  SELECT org_id, board_id, message, 'mention_handle', substr(name, 1, strpos(name || '/', '/') - 1)
    FROM unresolved WHERE name IS NOT NULL
  UNION ALL
  SELECT org_id, board_id, message, 'label:' || entry.key, entry.value
    FROM source_rows CROSS JOIN jsonb_each_text(labels::jsonb) AS entry
$$;

CREATE FUNCTION insert_message_search_terms() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO terms (org_id, board_id, message, term, value)
    SELECT * FROM message_search_terms(NEW.org_id, NEW.board_id, NEW.id, NEW.text, NEW.labels, NEW.view)
    WHERE true ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE FUNCTION update_message_search_terms() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM terms WHERE board_id = NEW.board_id AND org_id = NEW.org_id AND message = NEW.id
    AND term IN ('mention', 'reaction', 'mention_handle');
  INSERT INTO terms (org_id, board_id, message, term, value)
    SELECT * FROM message_search_terms(NEW.org_id, NEW.board_id, NEW.id, NEW.text, '{}', NEW.view)
    WHERE true ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE FUNCTION update_message_label_terms() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM terms WHERE board_id = NEW.board_id AND org_id = NEW.org_id AND message = NEW.id
    AND term LIKE 'label:%';
  INSERT INTO terms (org_id, board_id, message, term, value)
    SELECT NEW.org_id, NEW.board_id, NEW.id, 'label:' || entry.key, entry.value
    FROM jsonb_each_text(NEW.labels::jsonb) AS entry WHERE true ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;

-- The normally empty views of plain posts and replies do not need term writes.
CREATE TRIGGER insert_message_search_terms AFTER INSERT ON messages
  FOR EACH ROW WHEN (NEW.labels <> '{}' OR strpos(NEW.text, '@[') > 0
    OR NEW.view::jsonb -> 'mentions' IS NOT NULL OR NEW.view::jsonb -> 'reactions' <> '{}')
  EXECUTE FUNCTION insert_message_search_terms();

-- Compare the two view members only when the stored view itself has changed.
-- Plain text edits affect the index only if the old or new text contains a reference.
CREATE TRIGGER update_message_search_terms AFTER UPDATE OF text, view ON messages
  FOR EACH ROW WHEN (
    (OLD.text <> NEW.text AND (strpos(OLD.text, '@[') > 0 OR strpos(NEW.text, '@[') > 0))
    OR CASE WHEN OLD.view <> NEW.view THEN
      OLD.view::jsonb -> 'mentions' IS DISTINCT FROM NEW.view::jsonb -> 'mentions'
      OR OLD.view::jsonb -> 'reactions' IS DISTINCT FROM NEW.view::jsonb -> 'reactions'
    ELSE false END)
  EXECUTE FUNCTION update_message_search_terms();

-- Task state changes update the board.task label without rebuilding mention or reaction terms.
CREATE TRIGGER update_message_label_terms AFTER UPDATE OF labels ON messages
  FOR EACH ROW WHEN (OLD.labels <> NEW.labels)
  EXECUTE FUNCTION update_message_label_terms();
