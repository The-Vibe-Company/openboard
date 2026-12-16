import { expect, test } from "@playwright/test";
import { serve } from "./support/serve.ts";
import { signIn } from "./support/sign-in.ts";

test("a manager archives, restores and permanently deletes a channel", async ({ page }) => {
  const app = await serve();
  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await signIn(page, app.url, "ada");
    await page.getByLabel("Organization name").fill("Acme");
    await page.getByRole("button", { name: "Create organization" }).click();

    const path = "work/archive-me";
    const channels = page.getByRole("navigation", { name: "Channels", exact: true });
    const link = channels.getByRole("link", { name: path, exact: true });
    const threads = page.getByRole("list", { name: "Latest threads" });
    const composer = page.getByRole("textbox", { name: "Message", exact: true });
    const actions = page.getByRole("button", { name: "Channel actions" });
    await page.getByRole("button", { name: "New channel" }).click();
    await page.getByRole("textbox", { name: "New channel path" }).fill(path);
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(link).toHaveAttribute("aria-current", "page");
    await composer.fill("Keep this history");
    await page.getByRole("button", { name: "Post", exact: true }).click();
    await expect(threads.getByText("Keep this history", { exact: true })).toBeVisible();

    await actions.click();
    await page.getByRole("button", { name: "Archive channel", exact: true }).click();
    await expect(page.getByText("This channel is archived and read-only.")).toBeVisible();
    await expect(composer).toHaveCount(0);
    await expect(link).toHaveCount(0);
    await channels.getByText("Archived", { exact: true }).click();
    await link.click();
    await page.reload();
    await expect(threads.getByText("Keep this history", { exact: true })).toBeVisible();
    await expect(composer).toHaveCount(0);
    await page.getByRole("link", { name: "All tasks" }).click();
    await expect(page.getByRole("heading", { name: "Tasks", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "New task" })).toHaveCount(0);
    await page.goBack();
    await page.getByRole("button", { name: "Unarchive", exact: true }).click();

    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(channels.getByText("Archived", { exact: true })).toHaveCount(0);
    await composer.fill("Back in the feed");
    await page.getByRole("button", { name: "Post", exact: true }).click();
    await expect(threads.getByText("Back in the feed", { exact: true })).toBeVisible();

    await actions.click();
    await page.getByRole("button", { name: "Delete channel…" }).click();
    const dialog = page.getByRole("dialog", { name: "Delete channel?" });
    const confirm = dialog.getByRole("button", { name: "Delete channel", exact: true });
    const input = dialog.getByRole("textbox");
    await expect(dialog).toContainText("2 threads and 2 messages");
    await expect(confirm).toBeDisabled();
    await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ colorScheme: "dark" });
    await input.fill(path.toUpperCase());
    await expect(confirm).toBeDisabled();
    await input.fill(path);
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(`${app.url}/acme/main`);
    await page.getByRole("button", { name: "Board menu" }).click();
    await expect(link).toHaveCount(0);
  } finally {
    await app.stop();
  }
});
