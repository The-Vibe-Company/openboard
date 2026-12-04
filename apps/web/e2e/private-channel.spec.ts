import { expect, type Page, test } from "@playwright/test";
import { serve } from "./support/serve.ts";
import { signIn } from "./support/sign-in.ts";

async function sessionHeaders(page: Page, origin: string) {
  const session = await page.request.get(`${origin}/api/x/session`);
  expect(session.ok()).toBe(true);
  const { csrf } = await session.json();
  return { origin, "x-ob-csrf": csrf as string };
}

test("a private channel stays hidden from a second session while public updates continue", async ({
  page,
  browser,
}) => {
  const app = await serve();
  const member = await browser.newPage();
  try {
    const { url } = app;
    await signIn(page, url, "ada");
    await page.getByLabel("Organization name").fill("Acme");
    await page.getByRole("button", { name: "Create organization" }).click();
    const board = `${url}/acme/main`;
    const api = `${url}/api/acme/main`;
    await expect(page).toHaveURL(board);
    const headers = await sessionHeaders(page, url);
    const invitation = await page.request.post(`${url}/api/x/orgs/acme/invitations`, {
      headers,
      data: { role: "member" },
    });
    expect(invitation.status()).toBe(201);
    const link = new URL((await invitation.json()).url);

    await signIn(member, url, "grace");
    const joined = await member.request.post(`${url}/api/x/invitations/accept`, {
      headers: await sessionHeaders(member, url),
      data: { token: link.pathname.split("/").at(-1) },
    });
    expect(joined.ok()).toBe(true);
    const streamUrl = `${api}/events?all=true`;
    const posting = (channel: string, text: string) =>
      page.request.post(`${api}/messages`, { headers, data: { channel, text } });
    expect((await posting("general", "Public before private creation")).status()).toBe(201);

    await member.goto(board);
    const threads = member.getByRole("list", { name: "Latest threads" });
    await expect(threads).toContainText("Public before private creation");

    await page.getByRole("button", { name: "New channel" }).click();
    const path = page.getByRole("textbox", { name: "New channel path" });
    const create = page.getByRole("button", { name: "Create", exact: true });
    await path.fill("general");
    await page.getByRole("checkbox", { name: "Private" }).check();
    await create.click();
    await expect(page.getByRole("alert")).toHaveText("That channel already exists. Choose a new path.");
    await path.fill("private-notes");
    await create.click();
    await expect(
      page.getByRole("navigation", { name: "Channels" }).getByRole("link", { name: "private-notes" }),
    ).toBeVisible();
    expect((await posting("private-notes", "Private note")).status()).toBe(201);

    const discovery = member.waitForResponse(`${api}/channels`);
    const stream = member.waitForResponse(streamUrl);
    await member.reload();
    const channels = await discovery;
    expect(channels.status()).toBe(200);
    expect((await channels.json()).channels.map(({ path }: { path: string }) => path)).toEqual(["general"]);
    expect((await stream).status()).toBe(200);
    const navigation = member.getByRole("navigation", { name: "Channels" });
    await expect(navigation.getByRole("link", { name: "general" })).toBeVisible();
    await expect(navigation.getByRole("link", { name: "private-notes" })).toHaveCount(0);
    const direct = await member.request.get(`${api}/threads?channel=private-notes`);
    expect(direct.status()).toBe(403);

    expect((await posting("general", "Public after reload")).status()).toBe(201);
    await expect(threads).toContainText("Public after reload");
    await expect(threads).not.toContainText("Private note");
    const publicChannel = await page.request.post(`${api}/channels`, { headers, data: { path: "public-notes" } });
    expect(publicChannel.status()).toBe(201);
    await expect(navigation.getByRole("link", { name: "public-notes" })).toBeVisible();
  } finally {
    await member.context().close();
    await app.stop();
  }
});
