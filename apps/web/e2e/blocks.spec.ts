import { expect, type Page, test } from "@playwright/test";
import { browserClient } from "../src/api/client.ts";
import { serve } from "./support/serve.ts";
import { signIn } from "./support/sign-in.ts";

async function checkSchemaView(page: Page, url: string, client: ReturnType<typeof browserClient>) {
  const schema = {
    type: "object",
    properties: { report: { type: "string", description: "Published report" } },
    required: ["report"],
  };
  for (const version of [1, 2]) await client.createSchema({ name: "release", version, schema });
  const report = "https://example.com/report";
  const fence = ["```json#release@2", JSON.stringify({ report }), "```"].join("\n");
  const { message } = await client.postMessage({ channel: "dev", text: fence });
  await page.goto(`${url}/acme/main/t/${message.id}`);
  const block = page.getByRole("region", { name: "release@2" });
  await expect(block.getByRole("link", { name: report })).toHaveAttribute("href", report);
  await expect(block.getByText("Published report")).toBeVisible();
  await block.getByRole("link", { name: "release@2" }).click();
  await expect(page).toHaveURL(/settings\/schemas\?schema=release(%40|@)2/);
  const details = page.getByRole("region", { name: "Schema release@2" });
  await expect(details.getByRole("row", { name: "report string Yes Published report" })).toBeVisible();
  await expect(details.getByText("```json#release@2", { exact: false })).toBeVisible();
  const versions = page.getByRole("rowgroup").filter({ hasText: /release@2/ });
  await expect(versions.getByRole("row")).toHaveText([/release/, /release@2/, /release@1/]);
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      value: async (text: string) => sessionStorage.setItem("copied-schema", text),
    });
  });
  await details.getByRole("button", { name: "Copy JSON" }).click();
  await expect(details.getByRole("status")).toHaveText("JSON copied.");
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("copied-schema") ?? "null"))).toEqual(schema);
}

async function checkStructuredBlock(page: Page, block: ReturnType<Page["locator"]>, sha: string, source: string) {
  await expect(block.locator(".block-key")).toHaveText(["sha", "title"]);
  await expect(block.getByText("Full lowercase commit SHA")).toBeVisible();
  await expect(block.getByText("Fix display", { exact: true })).toBeVisible();
  const token = block.locator(".block-token");
  await expect(token).toHaveAttribute("data-expanded", "false");
  await expect(token).toHaveText(sha);
  await block.getByRole("button", { name: "Expand sha" }).click();
  await expect(token).toHaveAttribute("data-expanded", "true");
  await block.getByRole("button", { name: "Collapse sha" }).click();
  await expect(token).toHaveAttribute("data-expanded", "false");
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: async (text: string) => sessionStorage.setItem("copied-block", text),
    });
  });
  await block.getByRole("button", { name: "Copy JSON" }).click();
  await expect(block.getByRole("status")).toHaveText("JSON copied.");
  expect(await page.evaluate(() => sessionStorage.getItem("copied-block"))).toBe(source);
}

async function checkMarkdownMode(page: Page, url: string, client: ReturnType<typeof browserClient>) {
  await client.createSchema({
    name: "release-notes",
    version: 1,
    schema: {
      type: "object",
      properties: { body: { type: "string" }, plain: { type: "string" } },
      required: ["body", "plain"],
    },
  });
  const body = [
    "## Release Notes",
    "",
    "See [Docs](https://example.com/docs) and [Unsafe](javascript:alert(1)).",
    "",
    "- **Alpha** with `inline`\titem",
    "- Beta line four",
    "- Gamma line five",
    "- Delta line six",
    "- Epsilon line seven",
    "- Zeta line eight",
    "- Eta line nine",
    "- Theta line ten",
  ].join("\n");
  const plain = "Line one without markdown\nLine two plain text";
  const fence = ["```json#release-notes@1", JSON.stringify({ body, plain }), "```"].join("\n");
  const { message } = await client.postMessage({ channel: "dev", text: fence });
  await page.goto(`${url}/acme/main/t/${message.id}`);
  const block = page.getByRole("region", { name: "release-notes@1" });
  const boxes = block.locator(".jv-str-box");
  const mdBox = boxes.first();
  const plainBox = boxes.nth(1);

  await expect(mdBox.getByRole("button", { name: "Text" })).toHaveAttribute("aria-pressed", "true");
  await expect(mdBox.locator("h2")).toHaveCount(0);
  await expect(plainBox.getByRole("button", { name: "Markdown" })).toHaveCount(0);

  await mdBox.getByRole("button", { name: "Markdown" }).click();
  await expect(mdBox.getByRole("button", { name: "Markdown" })).toHaveAttribute("aria-pressed", "true");
  await expect(mdBox.getByRole("heading", { level: 2, name: "Release Notes" })).toBeVisible();
  const link = mdBox.getByRole("link", { name: "Docs" });
  await expect(link).toHaveAttribute("href", "https://example.com/docs");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", /noopener.*noreferrer/);
  await expect(mdBox.getByRole("link", { name: "Unsafe" })).toHaveCount(0);

  const mdBody = mdBox.locator(".jv-md-body");
  await expect(mdBody).toHaveClass(/jv-md-clamped/);
  const toggle = mdBox.getByRole("button", { name: "Show more" });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  const clampedH = (await mdBody.boundingBox())?.height ?? 0;
  await toggle.click();
  await expect(mdBox.getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");
  await expect(mdBody).not.toHaveClass(/jv-md-clamped/);
  expect((await mdBody.boundingBox())?.height ?? 0).toBeGreaterThan(clampedH);
  await mdBox.getByRole("button", { name: "Show less" }).click();
  await expect(mdBody).toHaveClass(/jv-md-clamped/);

  await mdBox.getByRole("button", { name: "Escaped" }).click();
  await expect(mdBox.getByRole("button", { name: "Escaped" })).toHaveAttribute("aria-pressed", "true");
  await expect(mdBox.locator(".jv-str-escaped")).toContainText("\\n");
  await expect(mdBox.locator(".jv-str-escaped")).toContainText("\\t");

  await page.setViewportSize({ width: 360, height: 800 });
  const layout = await mdBox.evaluate((el) => {
    const head = el.querySelector(".jv-str-head");
    if (!head) return null;
    const boxRect = el.getBoundingClientRect();
    const rects = [...head.querySelectorAll("button")].map((b) => b.getBoundingClientRect());
    const inside = rects.every((r) => r.left >= boxRect.left - 1 && r.right <= boxRect.right + 1);
    const overlaps = rects.some((a, i) =>
      rects
        .slice(i + 1)
        .some((b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1),
    );
    return { overflows: head.scrollWidth > head.clientWidth + 1, inside, overlaps, count: rects.length };
  });
  expect(layout).toEqual({ overflows: false, inside: true, overlaps: false, count: 4 });
}

test("a thread shows schema fields and raw JSON while nested fences remain code", async ({ page }, info) => {
  const server = await serve();
  try {
    await signIn(page, server.url, "ada");
    const client = browserClient(server.url, { org: "acme", board: "main" }, async (request) => {
      const headers = new Headers(request.headers);
      headers.set("origin", server.url);
      const response = await page.request.fetch(request.url, {
        method: request.method,
        headers: Object.fromEntries(headers),
        ...(request.body ? { data: await request.text() } : {}),
      });
      return new Response(await response.text(), { status: response.status(), headers: response.headers() });
    });
    await client.createOrg({ slug: "acme", name: "Acme" });
    const sha = "a".repeat(40);
    const source = JSON.stringify({ title: "Fix display", sha });
    const fence = ["```json#git-commit@1", source, "```"];
    const { message } = await client.postMessage({
      channel: "dev",
      text: ["Commit details", "", ...fence, "", "Fence example", "", "````md", ...fence, "````"].join("\n"),
    });

    const examples = [
      ["````md\rExample", ["Example"]],
      ["````md\u2028Example", []],
      ["- Example\n  ````md\n  demo\n", ["demo"]],
    ] as const;
    for (const [opening] of examples) {
      await client.postMessage({ re: message.id, text: [opening, ...fence, "````"].join("\n") });
    }

    const schemaResponse = page.waitForResponse((response) => response.url().endsWith("/schemas/git-commit%401"));
    await page.goto(`${server.url}/acme/main/t/${message.id}`);
    expect((await schemaResponse).ok()).toBe(true);
    const articles = page.getByRole("article");
    const body = articles.first().locator(".thread-message-text");
    const block = body.getByRole("region", { name: "git-commit@1" });
    await expect(block).toHaveCount(1);
    await expect(body.locator(":scope > *").evaluateAll((items) => items.map((item) => item.tagName))).resolves.toEqual(
      ["P", "SECTION", "P", "PRE"],
    );
    await expect(body.locator(":scope > p")).toHaveText(["Commit details", "Fence example"]);
    await checkStructuredBlock(page, block, sha, source);
    const raw = block.locator("pre > code");
    await expect(raw).toBeHidden();
    await block.getByText("Raw JSON", { exact: true }).click();
    await expect(raw).toBeVisible();
    await expect(raw).toHaveText(source);
    await expect(body.locator(":scope > pre > code")).toHaveText(fence.join(" "));
    await page.screenshot({ path: info.outputPath("screenshots", "block-fields.png") });

    await expect(articles.locator(".thread-message-text > pre > code")).toHaveText([
      fence.join(" "),
      ...examples.map(([, prefix]) => [...prefix, ...fence].join(" ")),
    ]);
    await expect(articles.getByRole("region", { name: "git-commit@1" })).toHaveCount(1);
    await checkSchemaView(page, server.url, client);
    await checkMarkdownMode(page, server.url, client);
  } finally {
    await server.stop();
  }
});
