import { expect, test } from "bun:test";
import { type Db, type Dialect, postgresText } from "../src/db.ts";
import { createStatementRenderer, query, sql } from "../src/sql.ts";

test("a connection renders each statement once per dialect and binds fresh values", async () => {
  const render = createStatementRenderer();
  const db: Db = {
    render,
    query: async (text, values) => [{ text, value: values[0] ?? null }],
    transaction: async (fn) => fn(db),
  };
  let placeholders = 0;
  const dialect: Dialect = {
    ...postgresText,
    placeholder: (index) => {
      placeholders++;
      return postgresText.placeholder(index);
    },
  };
  const sqlite: Dialect = { ...dialect, name: "sqlite", placeholder: () => "?" };
  const statement = sql`SELECT ${"value"}`;
  const other = sql`SELECT ${"other"}`;
  expect(await query(db, dialect, statement, { value: 1 })).toEqual([{ text: "SELECT $1", value: 1 }]);
  expect(await query(db, dialect, statement, { value: 2 })).toEqual([{ text: "SELECT $1", value: 2 }]);
  expect(placeholders).toBe(1);
  expect(await query(db, sqlite, statement, { value: 3 })).toEqual([{ text: "SELECT ?", value: 3 }]);
  expect(await query(db, dialect, other, { other: 4 })).toEqual([{ text: "SELECT $1", value: 4 }]);
  expect(placeholders).toBe(2);
  expect(createStatementRenderer()(statement, dialect)).toEqual({ text: "SELECT $1", names: ["value"] });
  expect(placeholders).toBe(3);
});
