import { expect, test } from "bun:test";
import { BlockJsonTree, PrimitiveValue } from "../src/components/BlockJsonTree.tsx";
import { BlockFields } from "../src/components/BlockView.tsx";
import * as jv from "../src/components/json-value.ts";

test("json-value helpers cover tokens, surrogate pairs, strings, URLs, previews, and lossless JSON", () => {
  const sha = "a".repeat(40);
  const emoji = "🚀".repeat(34);
  expect(jv.isCollapsibleToken(sha) && jv.isCollapsibleToken(emoji)).toBe(true);
  expect(jv.isCollapsibleToken("a".repeat(32)) || jv.isCollapsibleToken(`${sha} x`)).toBe(false);
  expect(jv.isCollapsibleToken(`${sha}\n`)).toBe(false);
  for (const token of [sha, emoji]) {
    const { prefix, suffix } = jv.tokenParts(token);
    expect(prefix + suffix).toBe(token);
    expect(Array.from(suffix).length).toBeLessThanOrEqual(10);
    expect(prefix.length > 0 && suffix.length > 0 && prefix.isWellFormed() && suffix.isWellFormed()).toBe(true);
  }
  expect(jv.tokenParts("ab")).toEqual({ prefix: "ab", suffix: "" });
  expect(jv.shortToken("550e8400-e29b-41d4-a716-446655440000")).toBe("550e8400…");
  expect(jv.shortToken(`sha256:${"a1b2c3d4e5f6".repeat(2)}`)).toBe("sha256:a1b2c3d…");
  expect([jv.shortToken("0123456789abcdef"), jv.shortToken("1700000000000")]).toEqual(["0123456…", "1700000000000"]);
  const fmt = ["", "true", "false", "null", "-3.14e2", "Fix"].map(jv.formatString).join("|");
  expect(fmt).toBe('""|"true"|"false"|"null"|"-3.14e2"|Fix');
  const uri = { format: "uri" };
  expect(jv.safeHref("https://example.com/")).toBe("https://example.com/");
  expect(jv.safeHref("http://example.com/", uri)).toBe("http://example.com/");
  const bad = jv.safeHref("http://example.com/") ?? jv.safeHref("javascript:alert(1)", uri) ?? jv.safeHref("data:x,1");
  expect(bad).toBeUndefined();
  expect(jv.previewCollection({}) + jv.previewCollection([])).toBe("{}[]");
  expect(jv.previewCollection({ sha, ok: true })).toBe("{sha: aaaaaaa…, ok: true}");
  const bounded = jv.previewCollection({ alpha: 1, beta: 2, gamma: 3, delta: 4 }, 20);
  expect(bounded.length <= 20 && bounded.endsWith("…}")).toBe(true);
  expect(jv.previewCollection([1, 2, 3, 4, 5], 12)).toBe("[1, 2, 3, …]");
  const big = '{"id":9007199254740993}';
  expect(jv.losslessJson({ id: 9007199254740992 }, big)).toBe(big);
  expect(jv.losslessJson({ a: 1 }, " ") + jv.copyValueText("raw")).toBe('{\n  "a": 1\n}raw');
});

test("BlockFields orders schema keys, collapses leaf gutter, and renders safe primitives", () => {
  const details = { title: "Details", description: "Nested", properties: { links: { items: { format: "uri" } } } };
  const data = {
    extra: "<script>text</script>",
    count: 0,
    details: { links: ["https://example.com/", "http://example.com/", "javascript:alert(1)"] },
  };
  const schema = { properties: { details, count: {} }, additionalProperties: { title: "Extra field" } };
  expect(BlockFields({ data, schema })).toMatchObject({ type: BlockJsonTree, props: { data, schema } });
  const root = BlockJsonTree({ data, schema });
  const rows = (root.props.children as Array<{ props: { row: { label: string; description?: string } } }>).map(
    (c) => c.props.row,
  );
  expect(root.props["data-has-gutter"]).toBe(true);
  expect(rows.map((r) => r.label)).toEqual(["Details", "count", "extra"]);
  expect(rows[0]?.description).toBe("Nested");
  expect(BlockJsonTree({ data: { a: 1, b: "ok" } }).props["data-has-gutter"]).toBe(false);
  const leaf = (value: unknown, s?: Record<string, unknown>) =>
    (PrimitiveValue({ value, schema: s, label: "k" }).props as { children: unknown[] }).children[0];
  const uri = { format: "uri" };
  expect(leaf("https://example.com/")).toMatchObject({ type: "a", props: { href: "https://example.com/" } });
  expect(leaf("http://example.com/", uri)).toMatchObject({ type: "a", props: { href: "http://example.com/" } });
  expect(leaf("javascript:alert(1)", uri)).toMatchObject({ type: "span", props: { children: "javascript:alert(1)" } });
  expect(leaf(0)).toMatchObject({ type: "span", props: { className: "block-val block-mono block-val-number" } });
  expect(leaf(null)).toMatchObject({ type: "span", props: { children: "null" } });
  expect(PrimitiveValue({ value: "a".repeat(40), label: "sha" })).toMatchObject({ props: { value: "a".repeat(40) } });
});
