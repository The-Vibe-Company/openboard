import { expect, type Page, test } from "@playwright/test";
import { browserClient } from "../src/api/client.ts";
import { serve } from "./support/serve.ts";
import { signIn } from "./support/sign-in.ts";

const client = (page: Page, url: string) =>
  browserClient(url, { org: "acme", board: "main" }, async (req) => {
    const headers = new Headers(req.headers);
    headers.set("origin", url);
    const res = await page.request.fetch(req.url, {
      method: req.method,
      headers: Object.fromEntries(headers),
      ...(req.body ? { data: await req.text() } : {}),
    });
    return new Response(await res.text(), { status: res.status(), headers: res.headers() });
  });

async function seedBoard(owner: ReturnType<typeof client>) {
  await owner.createOrg({ slug: "acme", name: "Acme" });
  const { message: oldest } = await owner.postMessage({ channel: "dev", text: "**Bumped thread**\nDetails" });
  const { message: deleted } = await owner.postMessage({ channel: "dev", text: "Deleted thread" });
  await owner.deleteMessage({ id: deleted.id });
  const posts = ["Thread two", "Thread four", "Thread five", "Thread six", "Thread seven"];
  for (const text of posts) await owner.postMessage({ channel: "dev", text });
  await owner.postMessage({ re: oldest.id, text: "Latest reply bumps oldest to top" });
  await owner.postMessage({ channel: "teams/web", text: "Web root" });
  await owner.postMessage({ channel: "teams/web/deploys", text: "Deploy checklist" });
  return oldest.id;
}

test("sidebar lists up to 5 recent threads per visited channel, persists collapse, and shows live unreads", async ({
  page,
}, info) => {
  const server = await serve();
  try {
    await signIn(page, server.url, "ada");
    const owner = client(page, server.url);
    const oldestId = await seedBoard(owner);

    const reqs: string[] = [];
    page.on("request", (req) => {
      const u = new URL(req.url());
      if (u.pathname === "/api/acme/main/threads") reqs.push(u.searchParams.get("channel") ?? "");
    });

    await page.goto(`${server.url}/acme/main?channel=dev`);
    const sidebar = page.getByRole("navigation", { name: "Channels" });
    const devThreads = sidebar.getByRole("list", { name: "Recent threads in dev" });
    await expect(devThreads.getByRole("link")).toHaveText([
      "Bumped thread",
      "Thread seven",
      "Thread six",
      "Thread five",
      "Thread four",
    ]);
    await expect(sidebar.getByRole("button", { name: "Recent threads in teams/web" })).toHaveCount(0);
    expect(new Set(reqs)).toEqual(new Set(["dev"]));

    await devThreads.getByRole("link", { name: "Bumped thread" }).click();
    await expect(page).toHaveURL(`${server.url}/acme/main/t/${oldestId}?channel=dev`);
    await expect(devThreads.getByRole("link", { name: "Bumped thread" })).toHaveAttribute("aria-current", "page");
    await expect(sidebar.getByRole("link", { name: "dev", exact: true })).not.toHaveAttribute("aria-current", "page");

    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const shot = info.outputPath("screenshots", `sidebar-threads-${scheme}.png`);
      await page.screenshot({ path: shot, animations: "disabled" });
    }
    await page.emulateMedia({ colorScheme: "light" });

    const toggle = sidebar.getByRole("button", { name: "Recent threads in dev" });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(devThreads).toHaveCount(0);
    await expect(sidebar.getByRole("link", { name: "dev", exact: true })).toHaveAttribute("aria-current", "page");

    await page.reload();
    await expect(sidebar.getByRole("link", { name: "dev", exact: true })).toHaveAttribute("aria-current", "page");
    await sidebar.getByRole("link", { name: "dev", exact: true }).click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(devThreads.getByRole("link")).toHaveCount(5);

    await sidebar.getByRole("link", { name: "teams/web", exact: true }).click();
    const webToggle = sidebar.getByRole("button", { name: "Recent threads in teams/web" });
    const folderToggle = sidebar.getByRole("button", { name: /teams\/web/ }).first();
    await webToggle.click();
    await expect(webToggle).toHaveAttribute("aria-expanded", "false");
    await expect(folderToggle).toHaveAttribute("aria-expanded", "true");
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("openboard:channels:acme/main") ?? "{}"));
    expect([stored["threads:teams/web"], stored["fold:teams/web"]]).toEqual([true, undefined]);

    await owner.postMessage({ channel: "dev", text: "Fresh unread thread" });
    await expect(devThreads.getByRole("link").first()).toHaveText("Fresh unread thread");
    await expect(devThreads.getByRole("img", { name: "Unread: Fresh unread thread" })).toBeVisible();
    await expect(devThreads.getByRole("img", { name: "Unread: Bumped thread" })).toHaveCount(0);
    await sidebar.getByRole("link", { name: "dev", exact: true }).click();
    await expect(devThreads.getByRole("img", { name: "Unread: Fresh unread thread" })).toHaveCount(0);
  } finally {
    await server.stop();
  }
});
