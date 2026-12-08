import type { Message } from "@openboard/contract";
import type { BoardScope, BoardView } from "@openboard/ports";
import type { Db, Dialect } from "../db.ts";
import { type Fragment, query, type Statement, sql } from "../sql.ts";
import { mentionedActorBucket, position, searchBucket } from "./messages/search-terms.ts";
import { readThread, threadPageStatements } from "./threads/page.ts";

const filterRows: Fragment = {
  fragment: ({ name }) => (name === "sqlite" ? "json_each(filters.data)" : "jsonb_array_elements(filters.data::jsonb)"),
};
const mentionBucket = mentionedActorBucket("mention.id");
const handleBucket = searchBucket("'@' || mention.handle", "/");
/** The mentions the board settled when the message was written, as its view stores them (none: no rows). */
const hitMentions: Fragment = {
  fragment: ({ name }) =>
    name === "sqlite" ? "json_each(hit.view, '$.mentions')" : "jsonb_array_elements(hit.view::jsonb -> 'mentions')",
};
const filterValues: Fragment = {
  fragment: ({ name }) =>
    name === "sqlite" ? "json_each(filter.value -> 1)" : "jsonb_array_elements_text(filter.value -> 1)",
};

/** Where a thread list names its channels; `splice` puts one of the predicates below in its place. */
const CHANNELS: Fragment = { fragment: () => "" };
const oneChannel = sql`AND root.channel = ${"channel"}`;
const readablePaths: Fragment = {
  fragment: ({ name }) =>
    name === "sqlite" ? "json_each(allowed.data)" : "jsonb_array_elements_text(allowed.data::jsonb)",
};
const readableChannels = sql`AND root.channel IN (
  SELECT c.path FROM (SELECT CAST(${"readableChannels"} AS TEXT) AS data) AS allowed
    CROSS JOIN ${readablePaths} AS paths JOIN channels AS c ON c.path = paths.value
    WHERE c.board_id = ${"boardId"} AND c.org_id = ${"orgId"}
)`;
const ROOTS: Fragment = { fragment: () => "" };
const allRoots = sql`messages`;
const ROOT_INDEX: Fragment = { fragment: () => "" };
// For a narrowed reader, seek the readable channels instead of walking hidden activity.
const readableChannelIndex: Fragment = {
  fragment: ({ name }) => (name === "sqlite" ? "INDEXED BY threads_channel_active" : ""),
};
const indexedReadableRoots = sql`${readableChannelIndex}`;
const subtreeRoots = sql`(
  SELECT * FROM messages WHERE board_id = ${"boardId"} AND re IS NULL AND deleted = 0
    AND (channel = ${"channel"} OR channel LIKE ${"under"} ESCAPE '\\')
  UNION ALL
  SELECT * FROM messages WHERE board_id = ${"boardId"} AND re IS NULL AND deleted <> 0
    AND (channel = ${"channel"} OR channel LIKE ${"under"} ESCAPE '\\')
)`;

/** `outer` with `inner`'s text and parameters in place of the `marker` slot. */
export function splice<K extends string>(outer: Statement<K>, marker: Fragment, inner: Statement<K>): Statement<K> {
  const at = outer.slots.indexOf(marker);
  const [first = "", ...rest] = inner.strings;
  const middle = [`${outer.strings[at]}${first}`, ...rest];
  middle.push(`${middle.pop()}${outer.strings[at + 1]}`);
  return Object.freeze({
    strings: [...outer.strings.slice(0, at), ...middle, ...outer.strings.slice(at + 2)],
    slots: [...outer.slots.slice(0, at), ...inner.slots, ...outer.slots.slice(at + 1)],
  });
}

const FILTER_CTES: Fragment = { fragment: () => "" };
const FILTER_MATCH: Fragment = { fragment: () => "" };
const HIT_MATCH: Fragment = { fragment: () => "" };
const empty = sql``;

// Common terms fall back to the per-message checks without collecting a board-wide posting list.
const searchProbeLimit = 513;
const searchProbeBound: Fragment = { fragment: () => String(searchProbeLimit) };

const filterCtes = sql`filters AS (SELECT CAST(${"labels"} AS TEXT) AS data),
  exact_author AS (
    SELECT board_id, id, kind FROM actors WHERE board_id = ${"boardId"} AND id = CAST(${"authorQuery"} AS TEXT)
  ), authors AS (
    SELECT board_id, id, kind FROM exact_author WHERE board_id = ${"boardId"}
    UNION ALL
    SELECT board_id, id, kind FROM actors WHERE board_id = ${"boardId"} AND lower(handle) = CAST(${"authorHandle"} AS TEXT)
      AND NOT EXISTS (SELECT 1 FROM exact_author WHERE board_id = ${"boardId"})
  ), mentioned AS (
    SELECT CAST(${"boardId"} AS BIGINT) AS board_id, CAST(${"mentionId"} AS TEXT) AS id,
      CAST(${"mentionHandle"} AS TEXT) AS handle
    WHERE CAST(${"mentionId"} AS TEXT) IS NOT NULL
    UNION
    SELECT board_id, id, lower(handle) FROM actors WHERE board_id = ${"boardId"} AND CAST(${"mentionResolve"} AS BIGINT) = 1
      AND (id = CAST(${"mentionId"} AS TEXT) OR lower(handle) = CAST(${"mentionHandle"} AS TEXT))
  ), mention_postings AS MATERIALIZED (
    SELECT board_id, message FROM (
      SELECT t.board_id, t.message FROM mentioned AS mention JOIN terms AS t
        ON t.term = 'mention' AND t.value = ${mentionBucket}
        WHERE t.board_id = ${"boardId"} AND mention.board_id = ${"boardId"}
      UNION ALL
      SELECT t.board_id, t.message FROM mentioned AS mention JOIN terms AS t
        ON t.term = 'mention_handle' AND t.value = ${handleBucket}
        WHERE t.board_id = ${"boardId"} AND mention.board_id = ${"boardId"}
    ) AS postings WHERE board_id = ${"boardId"} LIMIT ${searchProbeBound}
  ), label_postings AS MATERIALIZED (
    SELECT t.board_id, t.message FROM terms AS t
    WHERE t.board_id = ${"boardId"} AND t.term = 'label:' || CAST(${"labelKey"} AS TEXT)
      AND (CAST(${"labelValue"} AS TEXT) IS NULL OR t.value = ${"labelValue"})
    LIMIT ${searchProbeBound}
  ),`;

const hitSource: Fragment = {
  fragment: ({ name }) => (name === "sqlite" ? "hit.view ->> 'from'" : "hit.view::jsonb ->> 'from'"),
};

const hitMatch = sql`
  AND (CAST(${"from"} AS TEXT) IS NULL OR COALESCE(${hitSource}, 'board') = ${"from"})
  AND (CAST(${"authorActor"} AS TEXT) IS NULL OR hit.actor = ${"authorActor"})
  AND (CAST(${"authorQuery"} AS TEXT) IS NULL OR EXISTS (
    SELECT 1 FROM authors WHERE authors.board_id = ${"boardId"}
      AND (authors.id = hit.actor OR (authors.kind = 'person' AND authors.id = hit.principal))
  ))
  AND (CAST(${"mentionId"} AS TEXT) IS NULL OR EXISTS (
    SELECT 1 FROM mentioned AS mention WHERE mention.board_id = ${"boardId"} AND (
      EXISTS (
        SELECT 1 FROM terms AS t WHERE t.board_id = ${"boardId"} AND t.message = hit.id
          AND t.term = 'mention' AND t.value = ${mentionBucket}
      ) AND (${position}(hit.text, '@[' || mention.id || ']') > 0 OR ${position}(hit.text, '@[' || mention.id || '+') > 0)
      OR (mention.handle IS NOT NULL AND EXISTS (
        SELECT 1 FROM terms AS t WHERE t.board_id = ${"boardId"} AND t.message = hit.id
          AND t.term = 'mention_handle' AND t.value = ${handleBucket}
      ) AND EXISTS (
        SELECT 1 FROM ${hitMentions} AS settled WHERE hit.board_id = ${"boardId"} AND settled.value ->> 'actor' IS NULL
          AND (lower(settled.value ->> 'written') = '@' || mention.handle
            OR substr(lower(settled.value ->> 'written'), 1, length(mention.handle) + 2) = '@' || mention.handle || '/')
      ))
    )
  ))
  AND (CAST(${"text"} AS TEXT) IS NULL OR hit.text_lower LIKE CAST(${"text"} AS TEXT) ESCAPE '\\')
  AND NOT EXISTS (
    SELECT 1 FROM filters CROSS JOIN ${filterRows} AS filter
    WHERE hit.board_id = ${"boardId"} AND NOT EXISTS (
      SELECT 1 FROM terms AS t WHERE t.board_id = ${"boardId"} AND t.message IN (root.id, hit.id)
        AND t.term = 'label:' || (filter.value ->> 0)
        AND (filter.value -> 1 IS NULL OR EXISTS (
          SELECT 1 FROM ${filterValues} AS allowed WHERE t.board_id = ${"boardId"} AND t.value = allowed.value
        ))
    )
  )`;

// SQLite can favor a board-only primary-key scan here without statistics.
const replyIndex: Fragment = { fragment: ({ name }) => (name === "sqlite" ? "INDEXED BY messages_re" : "") };

function termRootProbe(name: "mention_postings" | "label_postings") {
  const postings: Fragment = { fragment: () => name };
  return sql`(SELECT COUNT(*) FROM ${postings} WHERE board_id = ${"boardId"}) = ${searchProbeBound} OR root.id IN (
    SELECT COALESCE(m.re, m.id) FROM ${postings} AS t JOIN messages AS m
      ON m.board_id = t.board_id AND m.id = t.message
    WHERE m.board_id = ${"boardId"}
  )`;
}
const MENTION_ROOTS: Fragment = { fragment: () => "" };
const LABEL_ROOTS: Fragment = { fragment: () => "" };

const ROOT_HIT: Fragment = { fragment: () => "" };
const REPLY_HIT: Fragment = { fragment: () => "" };
const LIVE_OR_AUTHORED: Fragment = { fragment: () => "" };
const ANY_HIT: Fragment = { fragment: () => "" };

// The root and reply branches can seek independently into their respective indexes.
const messageHits = sql`AND EXISTS (
  SELECT 1 FROM messages AS hit WHERE hit.board_id = ${"boardId"} AND hit.id = root.id ${ROOT_HIT} ${HIT_MATCH}
  UNION ALL
  SELECT 1 FROM messages AS hit ${replyIndex} WHERE hit.board_id = ${"boardId"} AND hit.re = root.id
    ${REPLY_HIT} ${HIT_MATCH}
)`;
const sameHit = splice(splice(messageHits, HIT_MATCH, hitMatch), HIT_MATCH, hitMatch);
const liveOrAuthored = sql`hit.deleted = 0 OR CAST(${"authorQuery"} AS TEXT) IS NOT NULL OR CAST(${"authorActor"} AS TEXT) IS NOT NULL`;
const anyHit = splice(
  splice(sameHit, ROOT_HIT, empty),
  REPLY_HIT,
  splice(sql`AND (${LIVE_OR_AUTHORED})`, LIVE_OR_AUTHORED, liveOrAuthored),
);
const referenceHit = splice(
  splice(sameHit, ROOT_HIT, sql`AND CAST(${"reply"} AS BIGINT) IS NULL`),
  REPLY_HIT,
  splice(
    sql`AND hit.id BETWEEN COALESCE(CAST(${"reply"} AS BIGINT), 0)
      AND COALESCE(CAST(${"reply"} AS BIGINT), 9223372036854775807)
      AND (CAST(${"reply"} AS BIGINT) IS NOT NULL OR ${LIVE_OR_AUTHORED})`,
    LIVE_OR_AUTHORED,
    liveOrAuthored,
  ),
);
const probes = splice(
  sql`AND (CAST(${"mentionId"} AS TEXT) IS NULL OR ${MENTION_ROOTS})
    AND (CAST(${"labelKey"} AS TEXT) IS NULL OR ${LABEL_ROOTS}) ${ANY_HIT}`,
  ANY_HIT,
  anyHit,
);
const withMentionRoots = splice(probes, MENTION_ROOTS, termRootProbe("mention_postings"));
const filterMatch = splice(withMentionRoots, LABEL_ROOTS, termRootProbe("label_postings"));

// Search live text with the partial trigram index before checking the other predicates on each hit.
const textCtes = sql`matching_text AS MATERIALIZED (
  SELECT m.board_id, COALESCE(m.re, m.id) AS id FROM messages AS m
  WHERE m.board_id = ${"boardId"} AND m.deleted = 0 AND m.text_lower LIKE CAST(${"text"} AS TEXT) ESCAPE '\\'
  LIMIT ${searchProbeBound}
),`;
const liveTextRoots = sql`AND (
  (SELECT COUNT(*) FROM matching_text WHERE board_id = ${"boardId"}) = ${searchProbeBound}
  OR root.id IN (SELECT id FROM matching_text WHERE board_id = ${"boardId"})
)`;
const TEXT_CTES: Fragment = { fragment: () => "" };
const TEXT_ROOTS: Fragment = { fragment: () => "" };
const referencedRoot = sql`AND root.id = ${"root"}
  AND (CAST(${"channel"} AS TEXT) IS NULL OR root.channel = ${"channel"} OR root.channel LIKE ${"under"} ESCAPE '\\')`;

/**
 * A channel's threads by activity between two bounds: the latest of them (`DESC`), or the first (`ASC`). A subtree's
 * adds every channel `under` matches.
 */
function threadList(
  order: "ASC" | "DESC",
  channels: "one" | "subtree" | "board" | "readable" | "reference",
  filtered = false,
  searchText = false,
) {
  const direction: Fragment = { fragment: () => order };

  const list = sql`WITH ${FILTER_CTES} ${TEXT_CTES}
    recent AS (
      SELECT root.board_id, root.id, root.active, root.view, root.replies, root.last_reply
      FROM ${ROOTS} AS root ${ROOT_INDEX}
      WHERE root.board_id = ${"boardId"} AND root.re IS NULL ${CHANNELS}
        AND (root.active, root.id) < (CAST(${"beforeActive"} AS BIGINT), CAST(${"beforeRoot"} AS BIGINT))
        AND root.active > CAST(${"after"} AS BIGINT)
        ${TEXT_ROOTS} ${FILTER_MATCH}
      ORDER BY root.active ${direction}, root.id ${direction} LIMIT CAST(${"limit"} AS BIGINT)
    )
    SELECT boards.head, recent.active, recent.id, recent.view, recent.replies, reply.view AS last_view
    FROM boards LEFT JOIN recent ON recent.board_id = boards.id
    LEFT JOIN messages AS reply ON reply.board_id = boards.id AND reply.id = recent.last_reply
    WHERE boards.id = ${"boardId"} AND boards.org_id = ${"orgId"}
    ORDER BY recent.active, recent.id`;
  const roots = splice(list, ROOTS, channels === "subtree" ? subtreeRoots : allRoots);
  const channelMatch = {
    one: oneChannel,
    reference: referencedRoot,
    board: empty,
    readable: readableChannels,
    subtree: empty,
  }[channels];
  const indexed = splice(roots, ROOT_INDEX, channels === "readable" ? indexedReadableRoots : empty);
  const byChannel = splice(indexed, CHANNELS, channelMatch);
  const withCtes = splice(byChannel, FILTER_CTES, filtered ? filterCtes : empty);
  const withTextCtes = splice(withCtes, TEXT_CTES, searchText ? textCtes : empty);
  const withText = splice(withTextCtes, TEXT_ROOTS, searchText ? liveTextRoots : empty);
  const hits = channels === "reference" ? referenceHit : filterMatch;
  return splice(withText, FILTER_MATCH, filtered ? hits : empty);
}

export const threadStatements = {
  listThreads: threadList("DESC", "one"),
  listThreadsAfter: threadList("ASC", "one"),
  listSubtreeThreads: threadList("DESC", "subtree"),
  listSubtreeThreadsAfter: threadList("ASC", "subtree"),
  listFilteredThreads: threadList("DESC", "one", true),
  listFilteredThreadsAfter: threadList("ASC", "one", true),
  listFilteredSubtreeThreads: threadList("DESC", "subtree", true),
  listFilteredSubtreeThreadsAfter: threadList("ASC", "subtree", true),
  listTextThreads: threadList("DESC", "one", true, true),
  listTextThreadsAfter: threadList("ASC", "one", true, true),
  listTextSubtreeThreads: threadList("DESC", "subtree", true, true),
  listTextSubtreeThreadsAfter: threadList("ASC", "subtree", true, true),
  listBoardThreads: threadList("DESC", "board"),
  listBoardThreadsAfter: threadList("ASC", "board"),
  listFilteredBoardThreads: threadList("DESC", "board", true),
  listFilteredBoardThreadsAfter: threadList("ASC", "board", true),
  listTextBoardThreads: threadList("DESC", "board", true, true),
  listTextBoardThreadsAfter: threadList("ASC", "board", true, true),
  listReadableThreads: threadList("DESC", "readable"),
  listReadableThreadsAfter: threadList("ASC", "readable"),
  listFilteredReadableThreads: threadList("DESC", "readable", true),
  listFilteredReadableThreadsAfter: threadList("ASC", "readable", true),
  listTextReadableThreads: threadList("DESC", "readable", true, true),
  listTextReadableThreadsAfter: threadList("ASC", "readable", true, true),
  // A reference can return at most one thread, so the same statement serves both directions.
  listReferencedThread: threadList("ASC", "reference", true),
  ...threadPageStatements,
};

/** The latest threads, then those after a cursor: of one channel, and of a subtree. */
const oneChannelLists = [threadStatements.listThreads, threadStatements.listThreadsAfter] as const;
const subtreeLists = [threadStatements.listSubtreeThreads, threadStatements.listSubtreeThreadsAfter] as const;

const filteredChannelLists = [threadStatements.listFilteredThreads, threadStatements.listFilteredThreadsAfter] as const;
const filteredSubtreeLists = [
  threadStatements.listFilteredSubtreeThreads,
  threadStatements.listFilteredSubtreeThreadsAfter,
] as const;

const textChannelLists = [threadStatements.listTextThreads, threadStatements.listTextThreadsAfter] as const;
const textSubtreeLists = [
  threadStatements.listTextSubtreeThreads,
  threadStatements.listTextSubtreeThreadsAfter,
] as const;

const boardLists = {
  plain: [threadStatements.listBoardThreads, threadStatements.listBoardThreadsAfter],
  filtered: [threadStatements.listFilteredBoardThreads, threadStatements.listFilteredBoardThreadsAfter],
  text: [threadStatements.listTextBoardThreads, threadStatements.listTextBoardThreadsAfter],
} as const;

const readableLists = {
  plain: [threadStatements.listReadableThreads, threadStatements.listReadableThreadsAfter],
  filtered: [threadStatements.listFilteredReadableThreads, threadStatements.listFilteredReadableThreadsAfter],
  text: [threadStatements.listTextReadableThreads, threadStatements.listTextReadableThreadsAfter],
} as const;

async function listThreads(
  db: Db,
  dialect: Dialect,
  scope: BoardScope,
  ...[
    channel,
    labels = [],
    { author, before, after, limit = 50, mentions, text, under, from, re, readableChannels } = {},
  ]: Parameters<BoardView["listThreads"]>
) {
  const filtered =
    labels.length > 0 || text !== undefined || author !== undefined || mentions !== undefined || from !== undefined;
  // Only add a trigram probe for patterns with an interior trigram. The other path also handles tombstones.
  const searchText = dialect.name === "postgres" && text !== undefined && /[\p{L}\p{N}]{3}/u.test(text);
  const channelLists = searchText ? textChannelLists : filtered ? filteredChannelLists : oneChannelLists;
  const subtreeChannelLists = searchText ? textSubtreeLists : filtered ? filteredSubtreeLists : subtreeLists;
  const lists =
    channel === undefined
      ? (readableChannels === undefined ? boardLists : readableLists)[
          searchText ? "text" : filtered ? "filtered" : "plain"
        ]
      : under === undefined
        ? channelLists
        : subtreeChannelLists;
  const statement = re ? threadStatements.listReferencedThread : lists[after === undefined ? 0 : 1];
  const authorQuery = author && "query" in author ? author.query : null;
  const labelSeed =
    labels.find(([, values]) => values?.length === 1) ?? labels.find(([, values]) => !values) ?? labels[0];
  const rows = await query(db, dialect, statement, {
    authorQuery,
    authorHandle: authorQuery?.toLowerCase() ?? null,
    authorActor: author && "actor" in author ? author.actor : null,
    mentionId: mentions?.id ?? null,
    mentionHandle: mentions?.handle ?? null,
    mentionResolve: mentions?.resolve ? 1 : 0,
    boardId: scope.boardId,
    orgId: scope.orgId,
    channel: channel ?? null,
    readableChannels: readableChannels === undefined ? null : JSON.stringify(readableChannels),
    from: from ?? null,
    root: re?.root ?? null,
    reply: re?.reply ?? null,
    under: under ?? null,
    labels: JSON.stringify(labels),
    labelKey: labelSeed?.[0] ?? null,
    labelValue: labelSeed?.[1]?.length === 1 ? (labelSeed[1][0] ?? null) : null,
    text: text ?? null,
    // Past every log position, so the first page reads through the same index range as the older ones.
    beforeActive: before?.active ?? Number.MAX_SAFE_INTEGER,
    beforeRoot: before?.root ?? Number.MAX_SAFE_INTEGER,
    // Every thread is active at a position past zero, the lowest cursor.
    after: after ?? 0,
    // One row past the latest page says whether an older thread exists without a second read.
    limit: after === undefined ? limit + 1 : limit,
  });
  const head = Number(rows[0]?.head ?? 0);
  const listed = rows.filter((row) => row.view != null);
  const extra = after === undefined && listed.length > limit;
  const page = extra ? listed.slice(1) : listed;
  const oldest = page[0];
  const older = extra && oldest ? { active: Number(oldest.active), root: Number(oldest.id) } : null;
  const threads = page.map((row) => ({
    message: JSON.parse(String(row.view)) as Message,
    replies: Number(row.replies),
    last: row.last_view == null ? null : (JSON.parse(String(row.last_view)) as Message),
  }));
  return { threads, head, older };
}

/** The thread reads of one board's view: one statement reads the message and its replies together. */
export function threadReads(db: Db, dialect: Dialect, scope: BoardScope): Pick<BoardView, "thread" | "listThreads"> {
  return {
    listThreads: (...args) => listThreads(db, dialect, scope, ...args),
    thread: (...args) => readThread(db, dialect, scope, ...args),
  };
}
