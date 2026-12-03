import type { SQL } from "bun";

type Board = { readonly id: string; readonly org_id: string; readonly head: string };
type Source = "messages" | "tasks";
const pageSize = 512;

/** Triggers already maintain new writes. Backfill up to each board's captured head, releasing its lock per batch. */
export async function backfillBoardProjection(sql: SQL, ddl: string, source: Source): Promise<void> {
  const boards = await sql<Board[]>`SELECT id, org_id, head FROM boards WHERE head > 0 ORDER BY id`;
  for (const board of boards) {
    let after = "0";
    for (;;) {
      const end = await backfillBatch(sql, ddl, source, board, after);
      if (end == null) break;
      after = end;
    }
  }
}

async function backfillBatch(
  sql: SQL,
  ddl: string,
  source: Source,
  board: Board,
  after: string,
): Promise<string | null> {
  return sql.begin(async (tx) => {
    const [locked] = await tx`SELECT id FROM boards WHERE id = ${board.id} AND org_id = ${board.org_id} FOR UPDATE`;
    if (!locked) return null;
    const [page] = await tx<{ last: string | null }[]>`
      SELECT MAX(id) AS last FROM (
        SELECT id FROM ${tx(source)} WHERE board_id = ${board.id} AND org_id = ${board.org_id}
          AND id > ${after} AND id <= ${board.head}
        ORDER BY id LIMIT ${pageSize}
      ) AS page
    `;
    if (page?.last == null) return null;
    await tx.unsafe(ddl, [board.id, board.org_id, after, page.last]);
    return page.last;
  });
}
