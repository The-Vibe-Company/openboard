ALTER TABLE tasks ADD COLUMN active BIGINT NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN root_deleted SMALLINT NOT NULL DEFAULT 0;

-- Keep the projection current even while older instances still serve writes during a rollout.
CREATE FUNCTION insert_task_root_projection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE tasks SET active = m.active, root_deleted = m.deleted
  FROM messages AS m
  WHERE tasks.org_id = NEW.org_id AND tasks.board_id = NEW.board_id AND tasks.id = NEW.id
    AND m.org_id = NEW.org_id AND m.board_id = NEW.board_id AND m.id = NEW.id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER insert_task_root_projection AFTER INSERT ON tasks
  FOR EACH ROW EXECUTE FUNCTION insert_task_root_projection();
