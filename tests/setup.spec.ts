import { test, expect, type Page } from "@playwright/test";
import type { Dashboard } from "../lib/types";

async function start(page: Page, overrides: Partial<Dashboard> = {}) {
  const data: Dashboard = {
    email: "demo@example.org",
    settings: { zone: "America/New_York", weight: "kg" },
    sources: {},
    secureSetup: true,
    ring: {},
    workouts: [],
    habits: [],
    ...overrides,
  };
  const submitted: unknown[] = [];
  await page.setViewportSize({ width: 320, height: 675 });
  await page.route("**/api/dashboard", (route) => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({ json: data });
    submitted.push(req.postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/#settings");
  return {
    dialog: page.getByRole("dialog"),
    connect: (name: string) =>
      page
        .locator(".sourceSettings")
        .filter({ hasText: name })
        .getByRole("button", { name: "Connect", exact: true })
        .click(),
    submitted,
  };
}

test("switching setup methods discards the key and resets the form", async ({
  page,
}) => {
  const { dialog, connect, submitted } = await start(page);
  await connect("Hevy");
  const key = dialog.getByLabel("API key");
  await expect(key).toHaveAttribute("type", "password");
  await key.fill("discard-this-example");
  await dialog.getByRole("button", { name: "Import CSV instead" }).click();
  await expect(key).toHaveCount(0);
  await dialog.getByRole("button", { name: /Use a Hevy Pro key/ }).click();
  await expect(key).toHaveValue("");
  await key.fill("demo-key");
  await dialog.getByRole("button", { name: "Import workouts" }).click();
  await expect(dialog).toHaveCount(0);

  await connect("Oura Ring");
  await dialog.getByLabel("Client ID").fill("test-app");
  const secret = dialog.getByLabel("Client secret");
  await expect(secret).toHaveAttribute("type", "password");
  await secret.fill("demo-secret");
  await dialog.getByRole("checkbox").uncheck();
  await dialog.getByRole("button", { name: "Continue to Oura" }).click();
  await expect(dialog).toHaveCount(0);
  expect(submitted).toEqual([
    { op: "hevy", apiKey: "demo-key" },
    {
      op: "authorize",
      clientId: "test-app",
      clientSecret: "demo-secret",
      extended: false,
    },
  ]);
  await expect(page.locator("body")).not.toContainText(
    /demo-key|demo-secret|discard-this-example/,
  );
});

test("a shared Oura app never prompts a member for the owner's credentials", async ({
  page,
}) => {
  const { dialog, connect, submitted } = await start(page, {
    sharedOura: true,
    member: true,
  });
  await connect("Oura Ring");
  await expect(dialog.locator("input:not([type=checkbox])")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Continue to Oura" }).click();
  await expect(dialog).toHaveCount(0);
  expect(submitted).toEqual([{ op: "authorize", extended: true }]);
});

test("without server encryption, setup permits files but never asks for credentials", async ({
  page,
}) => {
  const { dialog, connect, submitted } = await start(page, {
    secureSetup: false,
  });
  await connect("Hevy");
  await expect(dialog.getByLabel("Hevy workout CSV")).toHaveCount(1);
  await expect(dialog.locator('input[type="password"]')).toHaveCount(0);
  await dialog.getByLabel("Close").click();
  await connect("Oura Ring");
  await expect(dialog).toContainText("HEALTH_ENCRYPTION_KEY");
  await expect(dialog.locator("input")).toHaveCount(0);
  expect(submitted).toEqual([]);
});

test("a paused brief can be cleared without granting more access", async ({
  page,
}) => {
  const { dialog, submitted } = await start(page, {
    dailyBrief: { available: true, enabled: false, paused: true },
  });
  await page.getByRole("button", { name: /Daily brief.*Paused/ }).click();
  await expect(
    dialog.getByRole("button", { name: "Turn on daily brief" }),
  ).toBeVisible();
  expect(submitted).toEqual([]);
  await dialog
    .getByRole("button", { name: "Turn off and clear brief" })
    .click();
  await expect(dialog).toHaveCount(0);
  expect(submitted).toEqual([{ op: "briefPreference", enabled: false }]);
});
