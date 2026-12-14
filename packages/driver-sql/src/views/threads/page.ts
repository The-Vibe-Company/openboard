import { BoardError } from "@openboard/contract";
import type { BoardScope, BoardView } from "@openboard/ports";
import type { Db, Dialect } from "../../db.ts";
import { type Fragment, query, sql } from "../../sql.ts";
import { parseMessage } from "../messages/view.ts";

function threadPage(order: "ASC" | "DESC") {
  const direction: Fragment = { fragment: () => order };
  return sql`WITH root AS (
      SELECT root.board_id, root.id, root.view,
        (SELECT head FROM boards WHERE org_id = ${"orgId"} AND id = ${"boardId"}) AS head,
        (CAST(${"after"} AS BIGINT) IS NULL OR EXISTS (
          SELECT 1 FROM messages AS anchor WHERE anchor.board_id = ${"boardId"} AND anchor.id = ${"after"}
            AND COALESCE(anchor.re, anchor.id) = root.id
        )) AS valid_after
      FROM messages AS target JOIN messages AS root ON root.board_id = target.board_id
        AND root.id = COALESCE(target.re, target.id)
      WHERE target.board_id = ${"boardId"} AND target.id = ${"id"}
    ), page AS (
      SELECT board_id, id, view FROM messages WHERE board_id = ${"boardId"}
        AND re = (SELECT id FROM root WHERE board_id = ${"boardId"} AND valid_after)
        AND id > COALESCE(CAST(${"after"} AS BIGINT), 0)
      ORDER BY id ${direction} LIMIT COALESCE(CAST(${"limit"} AS BIGINT), 9223372036854775807)
    )
    SELECT id, view, valid_after, head FROM root WHERE board_id = ${"boardId"}
    UNION ALL SELECT id, view, NULL, NULL FROM page WHERE board_id = ${"boardId"}
    ORDER BY id`;
}

export const threadPageStatements = {
  thread: threadPage("DESC"),
  threadAfter: threadPage("ASC"),
};

export async function readThread(
  db: Db,
  dialect: Dialect,
  scope: BoardScope,
  ...[id, { after, limit } = {}]: Parameters<BoardView["thread"]>
) {
  const statement = after === undefined ? threadPageStatements.thread : threadPageStatements.threadAfter;
  const [root, ...replies] = await query(db, dialect, statement, {
    boardId: scope.boardId,
    orgId: scope.orgId,
    id,
    after: after ?? null,
    limit: limit ?? null,
  });
  if (!root) return null;
  if (!root.valid_after) {
    throw new BoardError("invalid_request", "after: that ID isn't a message of this thread", {
      hint: "Pass the thread root ID or a reply ID from this thread (not the board-wide cursor).",
    });
  }
  return {
    cursor: String(root.head),
    message: parseMessage(root.view),
    replies: replies.map(({ view }) => parseMessage(view)),
  };
}
