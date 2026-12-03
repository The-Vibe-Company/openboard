import { type Migration, migrations, splitStatements } from "@openboard/driver-sql";

/**
 * Renders a migration written for Postgres to SQLite, by the mechanical differences of docs/data-model.md "DDL":
 * integer types become `INTEGER`, `BYTEA` becomes `BLOB`, identity keys become `INTEGER PRIMARY KEY`, tables are
 * `STRICT` and, with a composite key, `WITHOUT ROWID`. Postgres notification functions and triggers, extensions and trigram indexes
 * are omitted, `CONCURRENTLY` is stripped, and `ucs_basic` becomes the default SQLite binary collation.
 */
export function renderDdl(postgres: string): string {
  const statements = splitStatements(postgres);
  return statements
    .filter(
      (statement) =>
        (/^CREATE TRIGGER (?:sync_task_expiry_job|sync_schedule_send_job|queue_usage_|adjust_late_usage_|keep_unrolled_usage_|clear_purged_org_usage|(?:insert|update)_message_search_terms|update_message_label_terms|(?:insert|update)_task_root_projection)/i.test(
          statement,
        ) ||
          !/^CREATE (?:EXTENSION|FUNCTION|TRIGGER)\b/i.test(statement)) &&
        !/\bUSING\s+gin\b/i.test(statement),
    )
    .map((statement) => {
      const inlined = inlineTrigger(statement, statements) ?? statement;
      return renderStatement(renderSearchTerms(inlined, statements));
    })
    .map((statement) => `${statement};`)
    .join("\n");
}

/** Rebuild the table for system SQLite versions without ALTER COLUMN DROP NOT NULL. */
export function renderMigration(migration: Migration): string {
  if (migration.name === "0070-backfill-task-root-projection") {
    return renderDdl(migration.sql.replace(/^ {2}AND tasks.board_id = .*\n/m, ""));
  }
  if (migration.name === "0060-reproject-job-guards") {
    const triggers = migrations
      .filter(({ version }) => version === 30 || version === 57)
      .flatMap(({ sql }) => splitStatements(sql))
      .filter((statement) => /^CREATE TRIGGER sync_(task_expiry|schedule_send)_job/.test(statement));
    const drops = triggers.map((trigger) => `DROP TRIGGER ${trigger.split(" ")[2]}`).join(";\n");
    const functions = migration.sql.replaceAll("CREATE OR REPLACE FUNCTION", "CREATE FUNCTION");
    return renderDdl([drops, functions, ...triggers].join(";\n").replaceAll(";;", ";"));
  }
  if (migration.name !== "0034-webhook-pings") return renderDdl(migration.sql);
  const original = migrations.find(({ name }) => name === "0032-webhooks");
  const schema = splitStatements(original?.sql ?? "");
  const table = schema.find((statement) => statement.startsWith("CREATE TABLE webhook_deliveries "));
  if (!table) throw new Error("missing webhook deliveries schema");
  const copy = table
    .replace("CREATE TABLE webhook_deliveries ", "CREATE TABLE webhook_deliveries_new ")
    .replace(/\b(event|thread) BIGINT NOT NULL\b/g, "$1 BIGINT");
  const indexes = schema.filter((statement) => statement.includes(" ON webhook_deliveries "));
  const additive = splitStatements(migration.sql).filter((statement) => !statement.endsWith(" DROP NOT NULL"));
  return renderDdl(
    [
      copy,
      "INSERT INTO webhook_deliveries_new SELECT * FROM webhook_deliveries",
      "DROP TABLE webhook_deliveries",
      "ALTER TABLE webhook_deliveries_new RENAME TO webhook_deliveries",
      ...indexes,
      ...additive,
    ].join(";\n"),
  );
}

// SQLite inlines the shared DML in row triggers that also run on Postgres.
function inlineTrigger(statement: string, statements: readonly string[]): string | undefined {
  const call = /EXECUTE FUNCTION (\w+)\((?:'(at|created_at)')?\)$/.exec(statement);
  if (!call) return undefined;
  const functionName = `CREATE FUNCTION ${call[1]}()`;
  const definition =
    statements.find((candidate) => candidate.startsWith(functionName)) ??
    (call[1] === "queue_usage_day" &&
      splitStatements(migrations.find(({ name }) => name === "0044-usage")?.sql ?? "").find((candidate) =>
        candidate.startsWith(functionName),
      ));
  if (call[1] === "keep_unrolled_usage_delivery") {
    const guard = /IF (EXISTS \([\s\S]+?\)) THEN/.exec(definition || "")?.[1];
    if (!guard) throw new Error(`cannot render trigger ${call[1]}`);
    return statement.replace(call[0], `BEGIN SELECT RAISE(IGNORE) WHERE ${guard}; END`);
  }
  const body = /\bBEGIN\s+([\s\S]+?)\s+RETURN NEW;/.exec(definition || "")?.[1];
  if (!body) throw new Error(`cannot render trigger ${call[1]}`);
  const dml = call[2] ? body.replace(/^[\s\S]*?END IF;\s*/, "").replaceAll("source_at", `NEW.${call[2]}`) : body;
  return statement.replace(call[0], `BEGIN ${dml} END`);
}

/** SQLite inlines the same term extraction over the trigger row or the existing messages. */
function renderSearchTerms(statement: string, statements: readonly string[]): string {
  if (statement.startsWith("CREATE TRIGGER update_message_label_terms ")) {
    return statement.replace("jsonb_each_text(NEW.labels::jsonb)", "json_each(NEW.labels)");
  }
  if (!statement.includes("message_search_terms(")) return statement;
  const sourceMigration = migrations.find(({ name }) => name === "0066-message-search-terms");
  const extraction = (
    statement.startsWith("CREATE TRIGGER") ? statements : splitStatements(sourceMigration?.sql ?? "")
  ).find((candidate) => candidate.startsWith("CREATE FUNCTION message_search_terms("));
  const body = extraction?.split("$$")[1]?.trim();
  if (!body) throw new Error("missing message search term extraction");
  const source = "SELECT row_org, row_board, row_id, row_text, row_labels, row_view";
  const select = (rows: string) =>
    body
      .replace(source, rows)
      .replace("jsonb_array_elements(view::jsonb -> 'mentions')", "json_each(view, '$.mentions')")
      .replace("jsonb_each_text(labels::jsonb)", "json_each(labels)")
      // Quote the source as one JSON string, then turn each delimiter into an array boundary.
      .replace(
        "string_to_table(body, '@[') WITH ORDINALITY AS ref(value, n)",
        `json_each('[' || replace(json_quote(body), '@[', '","') || ']') AS ref`,
      )
      .replace(
        `string_to_table(view::jsonb ->> 'reactions', '"') WITH ORDINALITY AS ref(value, n)`,
        String.raw`json_each('[' || replace(json_quote((view -> 'reactions') || ''), '\"', '","') || ']') AS ref`,
      )
      .replaceAll("ref.n > 1", "ref.key > 0");
  if (statement.startsWith("CREATE TRIGGER")) {
    return statement
      .replace(
        /SELECT \* FROM message_search_terms\(([^)]+)\)/,
        (_, args: string) => `SELECT * FROM (${select(`SELECT ${args}`)})`,
      )
      .replaceAll("::jsonb", "");
  }
  const rows = "SELECT org_id, board_id, id, text, labels, view FROM messages";
  return statement.replace(/SELECT indexed\.\*[\s\S]+m\.id <= \$4/, `SELECT * FROM (${select(rows)}) WHERE true`);
}

// Postgres can delete from a simple view directly. SQLite needs the declared base-row key.
function renderViewDelete(statement: string): string | undefined {
  const [, view, table, names] =
    /^COMMENT ON VIEW ([a-z_][a-z0-9_]*) IS 'sqlite delete from ([a-z_][a-z0-9_]*) by ([a-z_][a-z0-9_]*(?:, [a-z_][a-z0-9_]*)*)'$/i.exec(
      statement,
    ) ?? [];
  if (!view || !table || !names) return undefined;
  const key = names
    .split(", ")
    .map((column) => `${column} = OLD.${column}`)
    .join(" AND ");
  return `CREATE TRIGGER ${view}_delete INSTEAD OF DELETE ON ${view}
    BEGIN DELETE FROM ${table} WHERE ${key}; END`;
}

function renderStatement(statement: string): string {
  const viewDelete = renderViewDelete(statement);
  if (viewDelete) return viewDelete;
  const rendered = statement
    .replace(
      /\bBIGINT\s+GENERATED ALWAYS AS IDENTITY \(NO CYCLE\) PRIMARY KEY\b/gi,
      "INTEGER PRIMARY KEY AUTOINCREMENT",
    )
    .replace(/\bBIGINT\s+GENERATED\s+ALWAYS\s+AS\s+IDENTITY\s+PRIMARY\s+KEY\b/gi, "INTEGER PRIMARY KEY")
    .replace(/\b(?:BIGINT|SMALLINT|INTEGER)\b/g, "INTEGER")
    .replace(/\s+FOR KEY SHARE(?: OF \w+)?$/i, "")
    .replace(/\bBYTEA\b/g, "BLOB")
    .replace(/\s+COLLATE\s+ucs_basic\b/gi, "")
    .replace(/\s+text_pattern_ops\b/gi, " COLLATE NOCASE")
    .replace(/\bstrpos(?=\s*\()/gi, "instr")
    .replace(/\bCREATE\s+(UNIQUE\s+)?INDEX\s+CONCURRENTLY\b/gi, (_, unique = "") => `CREATE ${unique}INDEX`);
  if (!/^CREATE\s+TABLE\b/i.test(rendered)) return rendered;
  const composite = /\bPRIMARY\s+KEY\s*\([^)]*,[^)]*\)/i.test(rendered);
  return `${rendered} STRICT${composite ? ", WITHOUT ROWID" : ""}`;
}
