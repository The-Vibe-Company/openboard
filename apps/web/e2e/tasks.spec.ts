import { expect, type Locator, type Page, test } from "@playwright/test";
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

test("the channel lists open tasks oldest first and the thread shows public claim details", async ({ page }) => {
  const app = await serve();
  try {
    await signIn(page, app.url, "ada");
    const owner = sessionClient(page, app.url);
    await owner.createOrg({ slug: "acme", name: "Acme" });
    const { secret } = await owner.createConnection({
      name: "agents",
      can: { dev: ["read", "post", "label"] },
      direct: true,
      profiles: ["fixer"],
    });
    const endpoint = `${app.url}/api/acme/main/tasks`;
    const headers = { authorization: `Bearer ${secret}`, "x-board-profile": "fixer" };
    const created = await page.request.post(endpoint, { headers, data: { channel: "dev", text: "   \nReady work" } });
    expect(created.status()).toBe(201);
    const { task: ready } = (await created.json()) as { task: { id: string } };
    const { task: claimed } = await owner.createTask({ channel: "dev", text: "Claimed work" });
    await owner.createTask({ channel: "general", text: "Other channel task" });
    await owner.postMessage({ channel: "dev", text: "Ordinary thread" });
    const result = await page.request.post(`${endpoint}/${claimed.id}/claim`, {
      headers,
      data: {},
    });
    expect(result.status()).toBe(200);
    const { claim } = (await result.json()) as { claim: { until: string; token: string; epoch: number } };

    await test.step("dev lists ready and claimed tasks oldest first with their thread links", async () => {
      await page.clock.install();
      await page.goto(`${app.url}/acme/main?channel=dev`);
      const tasks = page.getByRole("list", { name: "Open tasks" });
      const rows = tasks.getByRole("listitem");
      await expect(rows).toHaveCount(2);
      await expect(rows.nth(0).getByText("ready", { exact: true })).toBeVisible();
      await expect(rows.nth(1).getByText("claimed by fixer via agents", { exact: true })).toBeVisible();
      await expect(tasks.getByRole("link", { name: `Thread #${ready.id}` })).toHaveAttribute(
        "href",
        `/acme/main/t/${ready.id}?channel=dev`,
      );
      await expect(tasks.getByRole("link", { name: "Claimed work" })).toHaveAttribute(
        "href",
        `/acme/main/t/${claimed.id}?channel=dev`,
      );
      await expectTaskLayout(page, tasks.locator(".ui-badge"), "channel");
      await tasks.getByRole("link", { name: "Claimed work" }).click();
    });

    await test.step("the claimed thread shows state, owner, holder and expiry without the claim token", async () => {
      await expect(page).toHaveURL(`${app.url}/acme/main/t/${claimed.id}?channel=dev`);
      const details = page.getByRole("region", { name: "Task details" });
      await expect(details.locator("dt")).toHaveText(["State", "Owner", "Claim holder", "Until"]);
      await expect(details.locator("dd").nth(0)).toHaveText("claimed by fixer via agents");
      await expect(details.locator("dd").nth(1)).toHaveText("ada");
      await expect(details.locator("dd").nth(2)).toHaveText("fixer via agents");
      await expect(details.locator("time")).toHaveAttribute("datetime", claim.until);
      expect((await page.content()).includes(claim.token)).toBe(false);
      const renewal = await page.request.post(`${endpoint}/${claimed.id}/renew`, {
        headers,
        data: { epoch: claim.epoch, token: claim.token, lease: 1800 },
      });
      const { until } = (await renewal.json()) as { until: string };
      await page.clock.fastForward(10_000);
      await expect(details.locator("time")).toHaveAttribute("datetime", until);
      await expectTaskLayout(page, details.locator(".ui-badge"), "thread");
    });

    await test.step("a profile-created task shows its connection as owner", async () => {
      await page.goto(`${app.url}/acme/main/t/${ready.id}`);
      await expect(page.getByRole("heading", { name: `Thread #${ready.id}`, exact: true })).toBeVisible();
      const details = page.getByRole("region", { name: "Task details" });
      await expect(details.locator("dt")).toHaveText(["State", "Owner"]);
      await expect(details.locator("dd")).toHaveText(["ready", "agents"]);
    });
  } finally {
    await app.stop();
  }
});

test("the thread renders distinct task badges and places the reply composer after the messages", async ({ page }) => {
  let now = Date.now();
  const app = await serve({ now: () => now });
  try {
    await signIn(page, app.url, "ada");
    const owner = sessionClient(page, app.url);
    await owner.createOrg({ slug: "acme", name: "Acme" });
    const { task: ready } = await owner.createTask({ channel: "dev", text: "Ready work" });
    const { task: canceled } = await owner.createTask({ channel: "dev", text: "Canceled work" });
    await owner.cancelTask({ id: canceled.id, reason: "No longer needed" });
    const { task: completed, claim: completion } = await owner.createTask({
      channel: "dev",
      text: "Completed work",
      claim: true,
    });
    const { task: failed, claim: failure } = await owner.createTask({
      channel: "dev",
      text: "Failed work",
      claim: true,
    });
    if (!completion || !failure) throw new Error("Expected claims for the terminal tasks");
    await owner.completeTask({ id: completed.id, epoch: completion.epoch, token: completion.token });
    await owner.failTask({ id: failed.id, epoch: failure.epoch, token: failure.token, reason: "Fixture failure" });
    const { task: expiring, claim } = await owner.createTask({ channel: "dev", text: "Claimed work", claim: true });
    if (!claim) throw new Error("Expected a claim for the expiring task");

    await page.clock.setFixedTime(now);
    const colors = new Set<string>();
    for (const [id, state, label] of [
      [ready.id, "ready", "ready"],
      [expiring.id, "claimed", "claimed by ada"],
      [completed.id, "completed", "completed"],
      [failed.id, "failed", "failed"],
      [canceled.id, "canceled", "canceled"],
      [expiring.id, "expired", "expired"],
    ] as const) {
      if (state === "expired") now = Date.parse(claim.until);
      await page.goto(`${app.url}/acme/main/t/${id}`);
      const details = page.getByRole("region", { name: "Task details" });
      const badge = details.locator(".ui-badge");
      await expect(badge).toHaveText(label);
      const color = await badge.evaluate((element) => getComputedStyle(element).borderInlineStartColor);
      colors.add(color);
      process.stdout.write(`Task #${id} ${state}: ${label}, ${color}\n`);
      if (state === "ready") {
        now += 10_000;
        await page.clock.setFixedTime(now);
        const fresh = await owner.claimTask({ id: ready.id, lease: 30 });
        const time = details.locator("time");
        await expect(time).toHaveAttribute("datetime", fresh.claim.until);
        expect(await time.textContent()).toBe("30s remaining");
      }
    }
    expect(colors.size).toBe(6);
    await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
  } finally {
    await app.stop();
  }
});

async function expectTaskLayout(page: Page, badges: Locator, screen: string) {
  const originalViewport = page.viewportSize();
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 900 });
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const metrics = await badges.evaluateAll((elements) => ({
        pageWidth: document.documentElement.scrollWidth,
        scheme: getComputedStyle(document.documentElement).colorScheme,
        badgesFit:
          elements.length > 0 &&
          elements.every((badge) => {
            const rect = badge.getBoundingClientRect();
            return rect.width > 0 && rect.left >= 0 && rect.right <= document.documentElement.clientWidth;
          }),
      }));
      expect(metrics).toEqual({ pageWidth: width, scheme, badgesFit: true });
      process.stdout.write(`Task ${screen} ${width}px ${scheme}: ${JSON.stringify(metrics)}\n`);
      await test.info().attach(`task-${screen}-${width}-${scheme}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    }
  }
  if (originalViewport) await page.setViewportSize(originalViewport);
  await page.emulateMedia({ colorScheme: null });
}

test("channel tabs keep terminal tasks out of messages at desktop and mobile widths", async ({ page }) => {
  const app = await serve();
  try {
    await signIn(page, app.url, "ada");
    const owner = sessionClient(page, app.url);
    await owner.createOrg({ slug: "acme", name: "Acme" });
    await owner.createTask({ channel: "dev", text: "Open work" });
    for (const state of ["completed", "failed"] as const) {
      const { task, claim } = await owner.createTask({ channel: "dev", text: `${state} work`, claim: true });
      if (!claim) throw new Error("Expected task claim");
      const lease = { id: task.id, epoch: claim.epoch, token: claim.token };
      if (state === "completed") await owner.completeTask(lease);
      else await owner.failTask({ ...lease, reason: "Fixture failure" });
    }
    await owner.postMessage({ channel: "dev", text: "Ordinary thread" });
    const threads = page.getByRole("list", { name: "Latest threads" });
    const tabs = page.getByRole("tablist", { name: "Channel views" });
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${app.url}/acme/main?channel=dev`);
      await expect(threads.getByRole("listitem")).toHaveText([/Ordinary thread/]);
      await tabs.getByRole("tab", { name: "Tasks" }).click();
      await page.getByRole("button", { name: "All", exact: true }).click();
      await expect(page.getByRole("list", { name: "Open tasks" })).toContainText("Open work");
      const done = page.getByRole("list", { name: "Completed tasks" });
      await expect(done.getByRole("link")).toHaveText(["failed work", "completed work"]);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await tabs.getByRole("tab", { name: "Messages" }).click();
      await expect(threads.getByRole("listitem")).toHaveText([/Ordinary thread/]);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await tabs.getByRole("tab", { name: "Activity" }).click();
      await expect(page.getByRole("list", { name: "Live board events" })).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
  } finally {
    await app.stop();
  }
});

test("Done history expands and collapses on the board and in the channel", async ({ page }) => {
  const app = await serve();
  try {
    await signIn(page, app.url, "ada");
    const owner = sessionClient(page, app.url);
    await owner.createOrg({ slug: "acme", name: "Acme" });
    const { task: first } = await owner.createTask({ channel: "dev", text: "First created, last settled" });
    for (let index = 1; index <= 8; index++) {
      const { task } = await owner.createTask({ channel: "dev", text: `Previous task ${index}` });
      await owner.cancelTask({ id: task.id, reason: "Finished fixture" });
    }
    await owner.cancelTask({ id: first.id, reason: "Finished fixture" });

    await page.goto(`${app.url}/acme/main/tasks`);
    const done = page.getByRole("region", { name: "Done", exact: true });
    const cards = done.getByRole("listitem");
    await expect(cards).toHaveCount(8);
    await expect(cards.first()).toContainText("First created, last settled");
    await done.getByRole("button", { name: "Show more (1 more)" }).click();
    await expect(cards).toHaveCount(9);
    await done.getByRole("button", { name: "Show less" }).click();
    await expect(cards).toHaveCount(8);

    await page.goto(`${app.url}/acme/main?channel=dev`);
    await page.getByRole("tab", { name: "Tasks" }).click();
    await page.getByRole("button", { name: "Done", exact: true }).click();
    const rows = page.getByRole("list", { name: "Completed tasks" }).getByRole("listitem");
    await expect(rows).toHaveCount(8);
    await page.getByRole("button", { name: "Show more (1 remaining)" }).click();
    await expect(rows).toHaveCount(9);
    await page.getByRole("button", { name: "Show less" }).click();
    await expect(rows).toHaveCount(8);
  } finally {
    await app.stop();
  }
});

test("active board and queue rows expand in place with the full count and keyboard focus", async ({ page }) => {
  const app = await serve();
  try {
    await signIn(page, app.url, "ada");
    const owner = sessionClient(page, app.url);
    await owner.createOrg({ slug: "acme", name: "Acme" });
    for (let index = 1; index <= 26; index++) {
      await owner.createTask({ channel: "dev", text: `Active task ${index}` });
    }

    await page.clock.install();
    await page.goto(`${app.url}/acme/main/tasks`);
    const ready = page.getByRole("region", { name: "Ready", exact: true });
    const cards = ready.getByRole("listitem");
    await expect(ready.getByText("26", { exact: true })).toBeVisible();
    await expect(cards).toHaveCount(25);
    await ready.getByRole("button", { name: "Show more (1 more)" }).press("Enter");
    await expect(cards).toHaveCount(26);
    await expect(cards.last().getByRole("link")).toBeFocused();

    await page.getByRole("button", { name: "Queue", exact: true }).click();
    const queue = page.getByRole("list", { name: "Task queue", exact: true });
    const rows = queue.getByRole("listitem");
    await expect(rows).toHaveCount(25);
    await expect(page.getByRole("button", { name: "open 26", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Show more (1 remaining)" }).press("Enter");
    await expect(rows).toHaveCount(26);
    const lastLink = rows.last().getByRole("link");
    const age = lastLink.locator("time");
    await expect(lastLink).toBeFocused();
    const previousAge = await age.innerText();
    await page.clock.fastForward(2000);
    await expect(age).not.toHaveText(previousAge);
    await expect(lastLink).toBeFocused();
    await test.info().attach("board-task-queue-expanded", { body: await page.screenshot(), contentType: "image/png" });
  } finally {
    await app.stop();
  }
});

test("board and queue show active tasks beyond 100 completed tasks and exact counts", async ({ page }) => {
  const app = await serve();
  try {
    await signIn(page, app.url, "ada");
    const owner = sessionClient(page, app.url);
    await owner.createOrg({ slug: "acme", name: "Acme" });
    for (let index = 1; index <= 101; index++) {
      const { task, claim } = await owner.createTask({ channel: "dev", text: `Historical task ${index}`, claim: true });
      if (!claim) throw new Error("Expected a claim for the historical task");
      await owner.completeTask({ id: task.id, epoch: claim.epoch, token: claim.token });
    }
    const { task: active } = await owner.createTask({ channel: "dev", text: "Active after history" });
    await page.goto(`${app.url}/acme/main/tasks`);
    await expect(page.getByRole("region", { name: "Ready", exact: true })).toContainText("Active after history");

    await page.getByRole("button", { name: "Queue", exact: true }).click();
    const queue = page.getByRole("list", { name: "Task queue" });
    await expect(queue).toContainText("Active after history");
    await expect(page.getByRole("button", { name: "all 102", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "completed 101", exact: true }).click();
    await expect(queue.getByText("Historical task 100", { exact: true })).toBeVisible();
    await expect(queue).not.toContainText("Active after history");
    await page.getByRole("button", { name: "Load older tasks" }).click();
    await expect(queue.getByText("Historical task 101", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "ready 1", exact: true }).click();
    await expect(queue).toContainText("Active after history");
    await owner.createTask({ channel: "dev", text: "Created while viewing queue" });
    await expect(page.getByRole("button", { name: "ready 2", exact: true })).toBeVisible();
    await expect(queue).toContainText("Created while viewing queue");

    await page.getByRole("button", { name: "Board", exact: true }).click();
    const ready = page.getByRole("region", { name: "Ready", exact: true });
    await expect(ready).toContainText("Created while viewing queue");
    const { claim } = await owner.claimTask({ id: active.id });
    await owner.completeTask({ id: active.id, epoch: claim.epoch, token: claim.token });
    await expect(ready).not.toContainText("Active after history");
    await expect(page.getByRole("region", { name: "Done", exact: true })).toContainText("Active after history");
  } finally {
    await app.stop();
  }
});

test("loads URL facets together and creates an assigned task under a subtree", async ({ page }) => {
  const historyScans: string[] = [];
  page.on("request", (request) => {
    if (/\/tasks\?.*\bstate=all\b/.test(request.url())) historyScans.push(request.url());
  });
  const app = await serve();
  try {
    await signIn(page, app.url, "true");
    const owner = sessionClient(page, app.url);
    await owner.createOrg({ slug: "acme", name: "Acme" });
    const { task: prerequisite } = await owner.createTask({
      channel: "dev",
      text: "Prepare rollout",
      labels: { region: "east,west" },
    });
    const live = page.waitForResponse(/\/events\?all=true$/);
    await page.goto(
      `${app.url}/acme/main/tasks?channel=dev/&label=region%3Deast%2Cwest&label=1e5&label=123&owner=true&for=123&state=open`,
    );
    await live;
    const assignee = page.getByLabel("Assignee", { exact: true });
    await expect(assignee).toHaveValue("123");
    await expect(page.getByLabel("Labels (one per line)")).toHaveValue("region=east,west\n1e5\n123");
    await page.getByRole("button", { name: "New task" }).click();
    await page.getByLabel("Channel", { exact: true }).fill("dev/rollout");
    await page.getByLabel("Task description").fill("Ship rollout");
    await page.getByLabel("Depends on (task IDs)").fill(prerequisite.id);
    await page.getByLabel("Assign to profile").fill("reviewer");
    const created = page.waitForResponse((response) => response.status() === 201 && response.url().endsWith("/tasks"));
    await page.getByRole("button", { name: "Create task" }).click();
    const createdTask = (await (await created).json()).task;
    await expect(page.getByRole("button", { name: "Create task" })).toHaveCount(0);
    const actor = `${prerequisite.task.owner}+reviewer`;
    const counts = () => page.waitForResponse(new RegExp(`/tasks/counts\\?.*for=${encodeURIComponent(actor)}`));
    const initialCounts = counts();
    await assignee.fill(actor);
    await page.getByRole("button", { name: "Apply filters" }).click();
    expect(await (await initialCounts).json()).toMatchObject({ counts: { all: 0 } });
    const refreshedCounts = counts();
    await owner.labelMessage({ id: createdTask.id, set: { region: "east,west", "1e5": "yes", "123": "yes" } });
    const countSearch = new URL((await refreshedCounts).url()).searchParams;
    expect(countSearch.getAll("label")).toEqual(["region=east,west", "1e5", "123"]);
    expect([countSearch.get("owner"), countSearch.get("for")]).toEqual(["true", actor]);
    await expect(page.getByRole("button", { name: "all 1", exact: true })).toBeVisible();
    await page.reload();
    await page.getByRole("link", { name: /Ship rollout/ }).click();
    const need = page.getByRole("link", { name: `#${prerequisite.id} ready` });
    await expect(need).toHaveAttribute("title", "Prepare rollout");
    const { claim } = await owner.claimTask({ id: prerequisite.id });
    await owner.completeTask({ id: prerequisite.id, epoch: claim.epoch, token: claim.token });
    await expect(page.getByRole("link", { name: `#${prerequisite.id} completed` })).toBeVisible();
    expect(historyScans).toEqual([]);
  } finally {
    await app.stop();
  }
});
