import { expect, type Page, test } from "@playwright/test";
import { browserClient } from "../src/api/client.ts";
import { serve } from "./support/serve.ts";
import { signIn } from "./support/sign-in.ts";

function sessionClient(page: Page, url: string) {
  return browserClient(url, { org: "acme", board: "main" }, async (request) => {
    const headers = new Headers(request.headers);
    headers.set("origin", url);
    const response = await page.request.fetch(request.url, {
      method: request.method,
      headers: Object.fromEntries(headers),
      ...(request.body ? { data: await request.text() } : {}),
    });
    return new Response(await response.text(), { status: response.status(), headers: response.headers() });
  });
}

function agentWriter(api: string, secret: string) {
  return async (path: string, data: Record<string, string> = {}) => {
    const response = await fetch(api + path, {
      method: "POST",
      headers: {
        authorization: `Bearer ${secret}`,
        "content-type": "application/json",
        "x-board-profile": "writer",
      },
      body: JSON.stringify(data),
    });
    expect(response.ok).toBe(true);
    return response.json() as Promise<{ message: { id: string } }>;
  };
}

test("a member sees an agent's post, reply, edit, and deletion live", async ({ page }) => {
  const server = await serve();
  try {
    await signIn(page, server.url, "ada");
    const owner = sessionClient(page, server.url);
    await owner.createOrg({ slug: "acme", name: "Acme" });
    const { secret } = await owner.createConnection({
      name: "writer",
      can: { "dev/": ["read", "post"] },
      direct: true,
    });
    const api = `${server.url}/api/acme/main`;
    const write = agentWriter(api, secret);
    await write("/messages", { channel: "dev", text: "Earlier discussion" });

    const { url } = await owner.createInvitation({ org: "acme", role: "member" });
    await signIn(page, server.url, "grace");
    await sessionClient(page, server.url).acceptInvitation({ token: new URL(url).pathname.split("/").at(-1) ?? "" });

    await page.route(
      `${api}/events?all=true`,
      async (route) => {
        await write("/messages", { channel: "dev/startup", text: "Posted before the stream opened" });
        await route.continue();
      },
      { times: 1 },
    );
    const stream = page.waitForResponse(`${api}/events?all=true`);
    await page.goto(`${server.url}/acme/main?channel=dev`);
    expect((await stream).ok()).toBe(true);
    const rows = page.getByRole("list", { name: "Latest threads" }).getByRole("listitem");
    await expect(rows.first()).toContainText("Earlier discussion");
    const channels = page.getByRole("navigation", { name: "Channels" });
    await expect(channels.getByRole("link", { name: "dev/startup" })).toBeVisible();

    await write("/channels", { path: "dev/planning" });
    await expect(channels.getByRole("link", { name: "dev/planning" })).toBeVisible();

    const navigations: string[] = [];
    const streams: string[] = [];
    page.on("request", (request) => {
      if (request.resourceType() === "document") navigations.push(request.url());
      if (request.url() === `${api}/events?all=true`) streams.push(request.url());
    });
    const posted = performance.now();
    const { message: root } = await write("/messages", { channel: "dev", text: "Live discussion" });
    await expect(rows.first()).toContainText("Live discussion", { timeout: 1000 });
    expect(performance.now() - posted).toBeLessThan(1000);

    await rows.first().getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`/acme/main/t/${root.id}(?:\\?|$)`));
    const messages = page.getByRole("list", { name: "Thread messages" }).getByRole("article");
    await expect(messages.locator("p")).toHaveText(["Live discussion"]);

    const replied = performance.now();
    const { message: reply } = await write("/messages", { re: root.id, text: "Live reply" });
    await expect(messages.locator("p")).toHaveText(["Live discussion", "Live reply"], { timeout: 1000 });
    expect(performance.now() - replied).toBeLessThan(1000);

    const edited = performance.now();
    await write(`/messages/${reply.id}/edit`, { text: "Live reply edited" });
    await expect(messages.locator("p")).toHaveText(["Live discussion", "Live reply edited"], { timeout: 1000 });
    expect(performance.now() - edited).toBeLessThan(1000);

    const deleted = performance.now();
    await write(`/messages/${reply.id}/delete`);
    await expect(messages.locator("p")).toHaveText(["Live discussion", "Message deleted"], { timeout: 1000 });
    expect(performance.now() - deleted).toBeLessThan(1000);
    expect(navigations).toEqual([]);
    expect(streams).toEqual([]);
  } finally {
    await server.stop();
  }
});

test("the browser resumes the board stream after its last SSE checkpoint", async ({ page }) => {
  let resumedFrom: string | null = null;
  const checkpoints: string[] = [];
  const server = await serve({
    async onResponse(request, response) {
      if (
        new URL(request.url).pathname !== "/api/acme/main/events" ||
        request.headers.get("accept") !== "text/event-stream" ||
        !response.ok
      )
        return response;
      await response.body?.cancel();
      const cursor = request.headers.get("last-event-id");
      if (cursor !== null) {
        resumedFrom = cursor;
        return new Response(null, { status: 204 });
      }
      return new Response(`retry: 10\n${checkpoints.map((id) => `id: ${id}\n\n`).join("")}`, {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
  try {
    await signIn(page, server.url, "ada");
    const owner = sessionClient(page, server.url);
    await owner.createOrg({ slug: "acme", name: "Acme" });
    for (const text of ["First checkpoint", "Last checkpoint"]) {
      const { message } = await owner.postMessage({ channel: "dev", text });
      checkpoints.push(message.id);
    }
    await page.goto(`${server.url}/acme/main?channel=dev`);
    await expect.poll(() => resumedFrom, { timeout: 1000 }).toBe(checkpoints[1]);
  } finally {
    await server.stop();
  }
});

test("the Agents view receives sightings on the existing board stream", async ({ page }) => {
  const server = await serve();
  try {
    await signIn(page, server.url, "ada");
    // Leave onboarding before setup can redirect it to the board.
    await page.goto("about:blank");
    const owner = sessionClient(page, server.url);
    await owner.createOrg({ slug: "acme", name: "Acme" });
    await owner.postMessage({ channel: "dev", text: "Existing discussion" });
    const { secret } = await owner.createConnection({
      name: "writer",
      can: { "dev/": ["read", "post"] },
      direct: true,
    });
    const api = `${server.url}/api/acme/main`;
    const streamUrl = `${api}/events?all=true`;
    const streams: string[] = [];
    page.on("request", (request) => {
      if (request.resourceType() === "eventsource") streams.push(request.url());
    });
    const stream = page.waitForResponse(streamUrl);
    await page.goto(`${server.url}/acme/main`);
    expect((await stream).ok()).toBe(true);
    await page.getByRole("navigation", { name: "Board views" }).getByRole("link", { name: "Agents" }).click();
    await expect(page.getByRole("heading", { name: "Agents & Actors" })).toBeVisible();
    const table = page.getByRole("table", { name: "Board actors" });
    await expect(table).toContainText("ada");
    await expect(table.getByText("writer", { exact: true })).toHaveCount(0);
    await agentWriter(api, secret)("/messages", { channel: "dev", text: "First agent post" });
    await expect(table.getByText("writer", { exact: true }).first()).toBeVisible();
    expect(streams).toEqual([streamUrl]);
  } finally {
    await server.stop();
  }
});

function installMockNotification(page: Page) {
  return page.addInitScript(`(() => {
    let perm = "default";
    const state = { requests: 0, focused: 0, shown: [] };
    window.focus = () => { state.focused += 1; };
    function MockNotification(title, opts) {
      const rec = { title, body: (opts && opts.body) || "", closed: false, onclick: null };
      state.shown.push(rec);
      Object.defineProperty(this, "onclick", { get: () => rec.onclick, set: (fn) => { rec.onclick = fn; } });
      this.close = () => { rec.closed = true; };
    }
    Object.defineProperty(MockNotification, "permission", { get: () => perm });
    MockNotification.requestPermission = async () => { state.requests += 1; perm = "granted"; return perm; };
    Object.defineProperty(window, "Notification", { configurable: true, writable: true, value: MockNotification });
    window.__obNotify = state;
  })();`);
}

function readNotifyState(page: Page) {
  return page.evaluate(() => {
    const s = (
      window as unknown as {
        __obNotify: {
          requests: number;
          focused: number;
          shown: { title: string; body: string; closed: boolean }[];
        };
      }
    ).__obNotify;
    return {
      requests: s.requests,
      focused: s.focused,
      perm: Notification.permission,
      pref: localStorage.getItem("ob:notify:mentions"),
      shown: s.shown.map(({ title, body, closed }) => ({ title, body, closed })),
    };
  });
}

test("opt-in @mention notifications skip self and open the highlighted reply from Tasks", async ({ page }) => {
  const server = await serve();
  try {
    await signIn(page, server.url, "ada");
    const owner = sessionClient(page, server.url);
    await owner.createOrg({ slug: "acme", name: "Acme" });
    const { secret } = await owner.createConnection({
      name: "writer",
      can: { "dev/": ["read", "post"] },
      direct: true,
    });
    const api = `${server.url}/api/acme/main`;
    const write = agentWriter(api, secret);
    const { message: root } = await write("/messages", { channel: "dev", text: "Launch thread" });
    const { url } = await owner.createInvitation({ org: "acme", role: "member" });
    await signIn(page, server.url, "grace");
    await sessionClient(page, server.url).acceptInvitation({ token: new URL(url).pathname.split("/").at(-1) ?? "" });
    await installMockNotification(page);

    const stream = page.waitForResponse(`${api}/events?all=true`);
    await page.goto(`${server.url}/acme/main?channel=dev`);
    expect((await stream).ok()).toBe(true);
    const alerts = page.getByRole("button", { name: /^Alerts/ });
    await expect(alerts).toBeVisible();
    expect((await readNotifyState(page)).requests).toBe(0);

    await alerts.click();
    await expect(alerts).toHaveAttribute("aria-pressed", "true");
    expect((await readNotifyState(page)).requests).toBe(1);

    await page.getByRole("textbox", { name: "Message" }).fill("Self ping @grace");
    await page.getByRole("button", { name: "Post", exact: true }).click();
    await expect(page.getByRole("list", { name: "Latest threads" })).toContainText("Self ping @grace");
    expect((await readNotifyState(page)).shown).toHaveLength(0);

    await page.getByRole("navigation", { name: "Board views" }).getByRole("link", { name: "Tasks" }).click();
    await expect(page).toHaveURL(/\/acme\/main\/tasks/);
    await expect(alerts).toHaveCount(0);
    const documents: string[] = [];
    page.on("request", (request) => {
      if (request.resourceType() === "document") documents.push(request.url());
    });

    const { message: reply } = await write("/messages", { re: root.id, text: "@grace please review deploy" });
    await expect
      .poll(async () => {
        const st = await readNotifyState(page);
        return { perm: st.perm, pref: st.pref, shown: st.shown };
      })
      .toEqual({
        perm: "granted",
        pref: "on",
        shown: [
          {
            title: expect.stringMatching(/mentioned you in #dev/),
            body: expect.stringContaining("@grace please review deploy"),
            closed: false,
          },
        ],
      });

    await page.evaluate(() => {
      const s = (window as unknown as { __obNotify: { shown: { onclick: (() => void) | null }[] } }).__obNotify;
      s.shown.at(-1)?.onclick?.();
    });
    await expect(page).toHaveURL(new RegExp(`/acme/main/t/${reply.id}#reply-${reply.id}$`));
    await expect(page.locator(`#reply-${reply.id}`)).toHaveClass(/reply-highlight/);
    expect(documents).toEqual([]);
    const after = await readNotifyState(page);
    expect({ focused: after.focused, closed: after.shown.at(-1)?.closed }).toEqual({ focused: 1, closed: true });
  } finally {
    await server.stop();
  }
});
