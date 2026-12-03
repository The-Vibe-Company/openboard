-- The Postgres migrator runs this in bounded ranges with the board write lock held.
UPDATE tasks SET active = m.active, root_deleted = m.deleted
FROM messages AS m
WHERE m.org_id = tasks.org_id AND m.board_id = tasks.board_id AND m.id = tasks.id
  AND tasks.board_id = $1 AND tasks.org_id = $2 AND tasks.id > $3 AND tasks.id <= $4
  AND (tasks.active <> m.active OR tasks.root_deleted <> m.deleted);
