-- Install separately from the tasks DDL. Live writers may already hold a lock on either table.
CREATE FUNCTION update_task_root_projection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE tasks SET active = NEW.active, root_deleted = NEW.deleted
  WHERE org_id = NEW.org_id AND board_id = NEW.board_id AND id = NEW.id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER update_task_root_projection AFTER UPDATE OF active, deleted ON messages
  FOR EACH ROW WHEN (NEW.re IS NULL AND (OLD.active <> NEW.active OR OLD.deleted <> NEW.deleted))
  EXECUTE FUNCTION update_task_root_projection();
