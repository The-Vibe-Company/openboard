import { expect, test } from "bun:test";
import { emojiGlyph } from "../src/components/EmojiGlyph.ts";
import { markdownPreview, renderMarkdown } from "../src/markdown.ts";

function element(type: string, children: unknown, props = {}) {
  return { type, props: { ...props, children } };
}

test("formats paragraphs, emphasis, code, lists and HTTPS links", () => {
  const text = [
    "A **bold**, _quiet_ paragraph with `x < y`.",
    "",
    "[Help](https://example.com/help)",
    "",
    "```ts",
    "  **literal**",
    "",
    "  x < y",
    "```",
    "",
    "- one",
    "- **two**",
    "",
    "3. three",
    "4. four",
  ].join("\n");
  expect(renderMarkdown(text)).toMatchObject([
    element("p", [
      "A ",
      element("strong", ["bold"]),
      ", ",
      element("em", ["quiet"]),
      " paragraph with ",
      element("code", "x < y"),
      ".",
    ]),
    element("p", [
      element("a", "Help", {
        href: "https://example.com/help",
        target: "_blank",
        rel: "noopener noreferrer nofollow",
      }),
    ]),
    element("pre", element("code", "  **literal**\n\n  x < y")),
    element("ul", [element("li", ["one"]), element("li", [element("strong", ["two"])])]),
    element("ol", [element("li", ["three"]), element("li", ["four"])], { start: 3 }),
  ]);
});

test("displays raw tags, images and disallowed destinations as text", () => {
  const text = [
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    "<b>raw</b>",
    "[unsafe](javascript:alert(1))",
    "[unsafe](data:text/html,hello)",
    "![image](https://example.com/image.png)",
  ].join("\n");
  expect(renderMarkdown(text)).toMatchObject([element("p", [text])]);
});

test("resolves stored mentions using the actor ID in message metadata", () => {
  expect(
    renderMarkdown(
      "Hello @[ob:user:u_example], @[missing], **ask @[ob:user:u_example]**, _tell @[ob:user:u_example] please_ and `@[ob:user:u_example]`. [Ask @[ob:user:u_example]](https://example.com/help)",
      [
        { written: "@previous", actor: { id: "ob:user:u_example", handle: "ada", name: "Ada" }, candidates: [] },
        { written: "@missing", actor: null, candidates: [{ id: "missing", handle: "grace", name: "Grace" }] },
      ],
    ),
  ).toMatchObject([
    element("p", [
      "Hello ",
      element("span", "@ada", { className: "message-mention" }),
      ", @[missing], ",
      element("strong", ["ask ", element("span", "@ada")]),
      ", ",
      element("em", ["tell ", element("span", "@ada"), " please"]),
      " and ",
      element("code", "@[ob:user:u_example]"),
      ". ",
      element("a", "Ask @ada", { href: "https://example.com/help" }),
    ]),
  ]);
});

test.each([
  ["## **Deploy** _plan_ for `v2`\r\nSecond line", "Deploy plan for v2"],
  ["> > 1. * - Review **_today_**", "Review today"],
  ["- Keep snake_case and #123", "Keep snake_case and #123"],
  ["Run ``git status`` and **run `echo *`**", "Run git status and run echo *"],
  ["Use ``a ` b`` and **run `echo **`**", "Use a ` b and run echo **"],
  ["* `**literal**` <img src=x onerror=alert(1)>", "**literal** <img src=x onerror=alert(1)>"],
])("converts the first line of %j to a plain thread preview", (text, expected) => {
  expect(markdownPreview(text)).toBe(expected);
});

test("renders six heading levels and keeps HTML inside headings as text", () => {
  const html = "<img src=x onerror=alert(1)>";
  expect(
    renderMarkdown(
      ["Before", `# ${html}`, "## **Two**", "### Three ###", "#### Four", "##### Five", "###### Six", "#literal"].join(
        "\n",
      ),
    ),
  ).toMatchObject([
    element("p", ["Before"]),
    element("h1", [html]),
    element("h2", [element("strong", ["Two"])]),
    element("h3", ["Three"]),
    element("h4", ["Four"]),
    element("h5", ["Five"]),
    element("h6", ["Six"]),
    element("p", ["#literal"]),
  ]);
});

test("extracts only the first line as plain text for a thread title", () => {
  expect(markdownPreview("## **Release** _notes_ for [dev](https://example.com) and `v2` ##\r\nLater")).toBe(
    "Release notes for dev and v2",
  );
  expect(markdownPreview("- First item\rSecond line")).toBe("First item");
  expect(markdownPreview("[**Release**](/notes) with ![_diagram_](https://example.com/image.png)")).toBe(
    "Release with diagram",
  );
  expect(markdownPreview("`[literal](/notes)`")).toBe("[literal](/notes)");
  expect(markdownPreview("# <img src=x onerror=alert(1)>")).toBe("<img src=x onerror=alert(1)>");
  expect(markdownPreview("   \nLater")).toBe("");
});

test("resolves title mentions outside literal code and HTML", () => {
  const mentions = [{ written: "@old", actor: { id: "actor", handle: "ada", name: "Ada" }, candidates: [] }];
  expect(markdownPreview("[Ask @[actor]](/notes) `@[actor]` <i data-name='@[actor]'>", mentions)).toBe(
    "Ask @ada @[actor] <i data-name='@[actor]'>",
  );
});

test("resolves explicit @[actor-id] tokens using fallback actor handle map", () => {
  const actors = new Map<string, string | { handle: string }>([
    ["u_ada", "ada"],
    ["c_1", { handle: "julian/claude" }],
    ["u_empty", { handle: "" }],
  ]);
  const mentions = [{ written: "@ada", actor: { id: "u_ada", handle: "ada-meta", name: "Ada" }, candidates: [] }];
  expect(renderMarkdown("Hi @[u_ada], @[c_1], @[u_empty], @[missing]", mentions, actors)).toMatchObject([
    element("p", [
      "Hi ",
      element("span", "@ada-meta", { className: "message-mention" }),
      ", ",
      element("span", "@julian/claude", { className: "message-mention" }),
      ", @[u_empty], @[missing]",
    ]),
  ]);
  expect(markdownPreview("Ping @[c_1] and `@[c_1]`", [], actors)).toBe("Ping @julian/claude and @[c_1]");
});

test("renders aligned cells and escaped pipes without activating raw HTML or unsafe links", () => {
  const unsafe = "<img src=x> [click](javascript:alert(1))";
  const header = ["Status", "Detail", "Notes"].map((name) => element("th", [name]));
  const data = [
    element("td", [element("del", ["Old"])], { align: "left" }),
    element("td", [element("code", "x|y")], { align: "right" }),
    element("td", [unsafe], { align: "center" }),
  ];
  const table = element("table", [element("thead", element("tr", header)), element("tbody", [element("tr", data)])]);
  const text = `Status | Detail | Notes\n:--- | ---: | :---:\n~~Old~~ | \`x\\|y\` | ${unsafe}`;
  expect(renderMarkdown(text)).toMatchObject([element("div", table)]);
});

test("renders nested quotes, mixed lists, disabled tasks, and a thematic break", () => {
  const checkbox = (checked: boolean) => ({ type: "input", props: { type: "checkbox", disabled: true, checked } });
  const child = element("ol", [element("li", ["Next"])], { start: 3 });
  expect(
    renderMarkdown("> @ada\ncontinued\n\n> > ~old~\n> \noutside\n\n- [x] Ready\n\t3. Next\n- [ ] Waiting\n* * *"),
  ).toMatchObject([
    element("blockquote", [element("p", [[element("span", "@ada")], ["\ncontinued"]])]),
    element("blockquote", [element("blockquote", [element("p", [element("del", ["old"])])])]),
    element("p", ["outside"]),
    element("ul", [element("li", [checkbox(true), "Ready", child]), element("li", [checkbox(false), "Waiting"])]),
    { type: "hr" },
  ]);
});

test("maps canonical reactions and aliases and keeps custom shortcodes readable", () => {
  expect(["thumbs_up", "white_check_mark", "check", "party", "custom"].map(emojiGlyph)).toEqual([
    "👍",
    "✅",
    "✅",
    "🎉",
    "custom",
  ]);
});

test("renders indented fenced code inside a list without consuming the next item", () => {
  const text = "- one\n  ```js\n    const value = 42;\n  ````literal\n  ```\n- two\n\nAfter";
  expect(renderMarkdown(text)).toMatchObject([
    element("ul", [
      element("li", ["one", element("pre", element("code", "  const value = 42;\n````literal"))]),
      element("li", ["two"]),
    ]),
    element("p", ["After"]),
  ]);
});

test("keeps a fence with an outdented closing marker outside the list", () => {
  expect(renderMarkdown("- one\n  ```js\n  const value = 42;\n```\nAfter")).toMatchObject([
    element("ul", [element("li", ["one"])]),
    element("pre", element("code", "  const value = 42;")),
    element("p", ["After"]),
  ]);
});

test.each([
  ["- one\n  ````js\n  first\n    ````", ["one", element("pre", element("code", "first"))]],
  ["- ```lang\n  ````literal\n    ```", [element("pre", element("code", "````literal"))]],
])("recognizes an indented closing marker in %j before returning to the outer block", (list, children) => {
  const text = list + "\n  ```js\n  second\n```\nAfter";
  expect(renderMarkdown(text)).toMatchObject([
    element("ul", [element("li", children)]),
    element("pre", element("code", "  second")),
    element("p", ["After"]),
  ]);
});

test("renders 10 KB of unclosed list fence markers in under 15 ms", () => {
  const payload = "- a\n" + "  ```x\n".repeat(1428);
  renderMarkdown("- warmup\n  ```x\n");
  // Take the best of three independent samples to allow for brief CI scheduling delays.
  const timings = Array.from({ length: 3 }, () => {
    const start = performance.now();
    renderMarkdown(payload);
    return performance.now() - start;
  });
  expect(Math.min(...timings)).toBeLessThan(15);
});
