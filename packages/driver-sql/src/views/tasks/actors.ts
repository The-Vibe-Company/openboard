import { type Fragment, sql } from "../../sql.ts";

// An array initplan keeps Postgres from planning a join over every candidate task.
const actorSet: Fragment = { fragment: ({ name }) => (name === "postgres" ? "= ANY(ARRAY(" : "IN (") };
const endActorSet: Fragment = { fragment: ({ name }) => (name === "postgres" ? "))" : ")") };

// Include a literal ID even when the same input is also somebody else's handle.
export const taskOwner = sql`AND t.owner ${actorSet}
  SELECT CAST(${"owner"} AS TEXT)
  UNION
  SELECT id FROM actors WHERE board_id = ${"boardId"} AND lower(handle) = ${"ownerHandle"} AND id = principal
${endActorSet}`;

export const taskAssignee = sql`AND t.for_actor ${actorSet}
  SELECT CAST(${"assignee"} AS TEXT)
  UNION
  SELECT id FROM actors WHERE board_id = ${"boardId"} AND lower(handle) = ${"assigneeHandle"}
${endActorSet}`;

// A task made from an existing thread can have a different owner and root author.
export const taskAuthorJoin = sql`JOIN messages AS root ON root.board_id = t.board_id AND root.id = t.id`;
export const taskAuthor = sql`AND (root.actor IN (
  SELECT CAST(${"author"} AS TEXT)
  UNION
  SELECT id FROM actors WHERE board_id = ${"boardId"} AND lower(handle) = ${"authorHandle"}
) OR root.principal IN (
  SELECT id FROM actors WHERE board_id = ${"boardId"} AND lower(handle) = ${"authorHandle"} AND kind = 'person'
))`;
