import { test as base, expect, type Page } from "@playwright/test";
import { serve } from "./support/serve.ts";
import { signIn } from "./support/sign-in.ts";

async function seed(owner: Page, url: string, seedThread: boolean) {
  await signIn(owner, url, "ada");
  return owner.evaluate(async (seedThread) => {
    const session = await fetch("/api/x/session");
    const { csrf } = await session.json();
    async function post(path: string, body: object) {
      const response = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json", "x-ob-csrf": csrf },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(`Setup POST ${path} returned ${response.status}`);
      return response.json();
    }
    await post("/api/x/orgs", { slug: "acme", name: "Acme" });
    if (seedThread) await post("/api/acme/main/messages", { channel: "dev", text: "Earlier thread" });
    const { url } = await post("/api/x/orgs/acme/invitations", { role: "member" });
    return new URL(url).pathname.split("/").at(-1);
  }, seedThread);
}

async function seedAgentActor(owner: Page, url: string) {
  const { csrf } = await (await owner.request.get(`${url}/api/x/session`)).json();
  const conn = await owner.request.post(`${url}/api/acme/main/x/connections`, {
    headers: { "x-ob-csrf": csrf, origin: url },
    data: { name: "julian", can: { "dev/": ["read", "post"] }, direct: true },
  });
  const headers = {
    authorization: `Bearer ${(await conn.json()).secret}`,
    "content-type": "application/json",
    "x-board-profile": "claude",
  };
  const body = JSON.stringify({ channel: "dev", text: "Seed from Claude" });
  expect((await fetch(`${url}/api/acme/main/messages`, { method: "POST", headers, body })).ok).toBe(true);
}

const test = base.extend<{ boardUrl: string; seedThread: boolean; seedAgent: boolean }>({
  seedThread: [true, { option: true }],
  seedAgent: [false, { option: true }],
  boardUrl: async ({ browser, page, seedThread, seedAgent }, use) => {
    const server = await serve();
    try {
      const owner = await browser.newPage();
      let invitation: string | undefined;
      try {
        invitation = await seed(owner, server.url, seedThread);
        if (seedAgent) await seedAgentActor(owner, server.url);
      } finally {
        await owner.close();
      }
      if (!invitation) throw new Error("Missing invitation");
      await signIn(page, server.url, "grace");
      await page.goto(`${server.url}/invite/${invitation}`);
      await page.getByRole("button", { name: "Join Acme" }).click();
      await page.waitForURL(`${server.url}/acme/main`);
      if (seedThread) {
        await page.goto(`${server.url}/acme/main?channel=dev`);
        await expect(page.getByRole("list", { name: "Latest threads" }).getByText("Earlier thread")).toBeVisible();
      }
      await use(`${server.url}/api/acme/main`);
    } finally {
      await server.stop();
    }
  },
});

async function readThreads(page: Page, boardUrl: string) {
  const response = await page.request.get(`${boardUrl}/threads?channel=dev`);
  expect(response.status()).toBe(200);
  return (await response.json()).threads;
}

test("a member posts a new thread at the top of the selected channel", async ({ page, boardUrl }) => {
  const draft = page.getByRole("textbox", { name: "Message" });
  await draft.fill("ship it");
  await draft.press("Meta+Enter");

  const threads = page.getByRole("list", { name: "Latest threads" }).getByRole("listitem");
  await expect(threads).toHaveCount(2);
  await expect(threads.first()).toContainText("ship it");
  await expect(threads.first()).toContainText("grace");
  await expect(draft).toHaveValue("");
  expect(await readThreads(page, boardUrl)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        message: expect.objectContaining({ text: "ship it", author: expect.objectContaining({ name: "grace" }) }),
      }),
    ]),
  );
});

test("a refusal keeps the draft and a double click retries it once", async ({ page, boardUrl }) => {
  const requests: { channel: string; text: string; id: string }[] = [];
  const messages = `${boardUrl}/messages`;
  await page.route(messages, async (route) => {
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) {
      await route.fulfill({
        status: 429,
        json: { error: { code: "rate_limited", message: "Posting too fast.", hint: "Wait before trying again." } },
      });
      return;
    }
    await route.continue();
  });

  const draft = page.getByRole("textbox", { name: "Message" });
  const post = page.getByRole("button", { name: "Post", exact: true });
  await draft.fill("retry this");
  await post.click();
  const error = page.getByRole("alert");
  await expect(error).toContainText("Posting too fast.");
  await expect(error).toContainText("Wait before trying again.");
  await expect(draft).toHaveValue("retry this");

  await post.dblclick();
  await expect(draft).toHaveValue("");
  await expect(error).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Latest threads" }).getByText("retry this", { exact: true })).toHaveCount(
    1,
  );
  expect(requests).toEqual([
    { channel: "dev", text: "retry this", id: expect.stringMatching(/^[0-9a-f]{32}$/) },
    requests[0],
  ]);
  const threads = await readThreads(page, boardUrl);
  expect(threads).toHaveLength(2);
});

test("a post refreshes a thread list that is still loading", async ({ page, boardUrl }) => {
  const channelUrl = page.url();
  await page.goto("about:blank");
  const waiting = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  // Hold the startup reconciliation so the composer itself has to refresh the pending list.
  await page.route(
    `${boardUrl}/events?all=true`,
    async (route) => {
      await release.promise;
      await route.continue();
    },
    { times: 1 },
  );
  await page.route(
    `${boardUrl}/threads?channel=dev`,
    async (route) => {
      const snapshot = await route.fetch();
      waiting.resolve();
      await release.promise;
      await route.fulfill({ response: snapshot });
    },
    { times: 1 },
  );

  try {
    await page.goto(channelUrl);
    await waiting.promise;
    await expect(page.getByRole("status").filter({ hasText: "Loading threads" })).toBeVisible();
    await page.getByRole("textbox", { name: "Message" }).fill("while loading");
    await page.getByRole("button", { name: "Post", exact: true }).click();
    const threads = page.getByRole("list", { name: "Latest threads" }).getByRole("listitem");
    await expect(threads.first()).toContainText("while loading");
  } finally {
    release.resolve();
  }
});

test.describe("empty board", () => {
  test.use({ seedThread: false });

  test("a member posts the first thread in general", async ({ page, boardUrl }) => {
    await expect(page.getByRole("heading", { name: "No messages yet" })).toBeVisible();
    await page.getByRole("textbox", { name: "Message" }).fill("First thread");
    await page.getByRole("button", { name: "Post", exact: true }).click();
    const channels = page.getByRole("navigation", { name: "Channels" });
    await expect(channels.getByRole("link", { name: "general" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("list", { name: "Latest threads" }).getByRole("listitem")).toContainText(
      "First thread",
    );
    const response = await page.request.get(`${boardUrl}/threads?channel=general`);
    expect(response.status()).toBe(200);
    expect((await response.json()).threads).toHaveLength(1);
  });
});

test("composer shortcuts, drafts, drop/paste queuing, send-later, schedules at, and arrow-up edit", async ({
  page,
  boardUrl,
}) => {
  const base = new URL(boardUrl).origin;
  const draft = page.getByRole("textbox", { name: "Message" });
  await draft.fill("ship");
  await draft.selectText();
  for (const key of ["b", "i", "e"]) await draft.press(`ControlOrMeta+${key}`);
  await expect(draft).toHaveValue("**_`ship`_**");
  await page.goto(`${base}/acme/main/schedules`);
  await page.getByRole("button", { name: "New schedule" }).click();
  await page.getByLabel("Or send at (date & time)").fill(new Date(Date.now() + 86_400_000).toISOString().slice(0, 16));
  await expect(page.getByLabel("First fire in (e.g. 5m, 2h)")).toBeDisabled();
  await page.getByLabel("Message text").fill("Scheduled via at");
  await page.getByRole("button", { name: "Schedule post" }).click();
  await expect(page.getByRole("table", { name: "Board schedules" })).toContainText("Scheduled via at");
  await page.goto(`${base}/acme/main?channel=dev`);
  await expect(draft).toHaveValue("**_`ship`_**");
  const sendLater = page.getByRole("button", { name: "Send later" });
  await expect(sendLater).toBeEnabled();
  await page.evaluate(() => {
    const form = document.querySelector<HTMLFormElement>("form.composer");
    const ta = form?.querySelector<HTMLTextAreaElement>("textarea");
    if (!form || !ta) throw new Error("Missing composer");
    const [drop, paste] = [new DataTransfer(), new DataTransfer()];
    drop.items.add(new File(["drop"], "dropped.txt", { type: "text/plain" }));
    paste.items.add(new File(["png"], "", { type: "image/png" }));
    form.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: drop }));
    ta.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: paste }));
  });
  const pending = page.getByRole("list", { name: "Pending attachments" });
  await expect(pending).toContainText(/dropped\.txt[\s\S]*pasted-1\.png|pasted-1\.png[\s\S]*dropped\.txt/);
  await sendLater.click();
  await page.getByLabel("Repeat every").fill("1h");
  await page.getByLabel("Max runs").fill("2");
  await page.getByRole("button", { name: "Schedule send" }).click();
  await expect(page.getByRole("status")).toContainText("Message scheduled.");
  await expect(draft).toHaveValue("");
  const { schedules } = await (await page.request.get(`${boardUrl}/schedules`)).json();
  expect(schedules).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ text: "Scheduled via at" }),
      expect.objectContaining({ text: "**_`ship`_**", every: 3_600_000, times: 2 }),
    ]),
  );
  await draft.fill("Editable post");
  await page.getByRole("button", { name: "Post", exact: true }).click();
  await page
    .getByRole("list", { name: "Latest threads" })
    .getByRole("link", { name: /Editable post/ })
    .click();
  await expect(page.getByRole("list", { name: "Thread messages" })).toContainText("Editable post");
  await draft.focus();
  await draft.press("ArrowUp");
  await expect(page.getByRole("textbox", { name: "Edit message text" })).toHaveValue("Editable post");
});

test("uploading attachments shows per-file progress chips, supports cancelling one, and posts the survivor", async ({
  page,
  boardUrl,
}) => {
  const gates = new Map([
    ["first.txt", Promise.withResolvers<void>()],
    ["second.txt", Promise.withResolvers<void>()],
  ]);
  await page.route(`${boardUrl}/attachments`, async (route) => {
    const gate = gates.get(decodeURIComponent(route.request().headers()["x-board-filename"] ?? ""));
    if (gate) await gate.promise;
    await route.continue().catch(() => {});
  });
  try {
    await page.locator("form.composer input[type='file']").setInputFiles([
      { name: "first.txt", mimeType: "text/plain", buffer: Buffer.from("cancel me") },
      { name: "second.txt", mimeType: "text/plain", buffer: Buffer.from("keep and post") },
    ]);
    const chips = page.getByRole("list", { name: "Pending attachments" }).getByRole("listitem");
    const post = page.getByRole("button", { name: "Post", exact: true });
    await expect(chips).toHaveCount(2);
    await expect(chips.nth(0)).toHaveAttribute("data-uploading", "true");
    await expect(chips.nth(1)).toHaveAttribute("data-uploading", "true");
    await expect(page.getByRole("progressbar", { name: "Uploading first.txt" })).toBeAttached();
    expect(await chips.nth(0).evaluate((el) => getComputedStyle(el, "::after").height)).toBe("2px");
    await expect(post).toBeDisabled();

    await page.getByRole("button", { name: "Cancel upload first.txt" }).click();
    gates.get("first.txt")?.resolve();
    await expect(chips).toHaveCount(1);
    await expect(chips.first()).toContainText("second.txt");
    await expect(chips.first()).toHaveAttribute("data-uploading", "true");
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(post).toBeDisabled();

    gates.get("second.txt")?.resolve();
    await expect(chips.first()).not.toHaveAttribute("data-uploading", "true");
    await expect(page.getByRole("button", { name: "Remove second.txt" })).toBeVisible();
    await expect(post).toBeEnabled();

    await page.getByRole("textbox", { name: "Message" }).fill("With uploaded file");
    await post.click();
    await expect(page.getByRole("list", { name: "Latest threads" }).getByRole("listitem").first()).toContainText(
      "With uploaded file",
    );
    await page
      .getByRole("list", { name: "Latest threads" })
      .getByRole("link", { name: /With uploaded file/ })
      .click();
    await expect(page.getByRole("list", { name: "Attachments" })).toContainText("second.txt");
    await expect(page.getByRole("list", { name: "Attachments" })).not.toContainText("first.txt");
    const posted = (await readThreads(page, boardUrl)).find(
      (t: { message: { text: string } }) => t.message.text === "With uploaded file",
    );
    expect(posted.message.attachments).toEqual([expect.objectContaining({ name: "second.txt" })]);
  } finally {
    for (const gate of gates.values()) gate.resolve();
  }
});

test.describe("composer @ mentions", () => {
  test.use({ seedAgent: true });

  test("autocomplete filters, navigates, disambiguates to @[actor-id], and renders @handle", async ({
    page,
    boardUrl,
  }) => {
    const { actors } = await (await page.request.get(`${boardUrl}/actors`)).json();
    const ada = actors.find((a: { handle: string }) => a.handle === "ada");
    const claude = actors.find((a: { handle: string }) => a.handle.endsWith("claude"));
    const posted: string[] = [];
    await page.route(`${boardUrl}/messages`, async (r) => {
      if (r.request().method() === "POST") posted.push(r.request().postDataJSON().text);
      await r.continue();
    });
    const draft = page.getByRole("textbox", { name: "Message" });
    const menu = page.getByRole("listbox", { name: "Mention someone" });
    const options = menu.getByRole("option");

    await draft.click();
    await draft.pressSequentially("@");
    await expect(options).toHaveCount(2);
    await draft.press("ArrowUp");
    await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
    await draft.press("ArrowDown");
    await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
    await draft.pressSequentially("cl");
    await expect(options).toHaveCount(1);
    await draft.press("Escape");
    await expect(menu).toHaveCount(0);

    await draft.fill("");
    await draft.pressSequentially("Ping @cl");
    await expect(options).toHaveCount(1);
    await page.getByRole("button", { name: "Labels" }).focus();
    await expect(menu).toHaveCount(0);
    await draft.focus();
    await expect(options).toHaveCount(1);
    await draft.press("Tab");
    await draft.pressSequentially("@");
    await expect(menu).toBeVisible();
    await draft.press("Shift+Enter");
    await expect(menu).toHaveCount(0);
    await draft.pressSequentially("cc @ad");
    await expect(options).toHaveCount(1);
    await draft.press("Enter");
    await draft.pressSequentially("@");
    await menu.getByRole("option", { name: /@ada/ }).click();
    await draft.pressSequentially("@");
    await expect(menu).toBeVisible();
    await draft.press("ControlOrMeta+Enter");
    await expect(draft).toHaveValue("");
    expect(posted).toEqual([`Ping @[${claude.id}] @\ncc @[${ada.id}] @[${ada.id}] @`]);

    const row = page.getByRole("list", { name: "Latest threads" }).getByRole("listitem").first();
    await expect(row).toContainText(`Ping @${claude.handle}`);
    await expect(row).not.toContainText("@[");
    await row.getByRole("link").click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText(`Ping @${claude.handle}`);
    await expect(page.getByRole("article").locator(".message-mention")).toHaveText([
      `@${claude.handle}`,
      "@ada",
      "@ada",
    ]);
    await expect(page.getByRole("article")).not.toContainText("@[");
    await draft.focus();
    await draft.press("ArrowUp");
    await expect(page.getByRole("textbox", { name: "Edit message text" })).toBeVisible();
  });
});
