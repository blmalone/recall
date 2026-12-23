import { expect, test, type Page } from "@playwright/test";
import * as db from "../lib/db";
import { parseExport } from "../lib/habitkit";
import { dayAt } from "../lib/calendar";
import { seal } from "../lib/vault";
import { backup, sample, exampleWorkout } from "./fixtures";

const uri = new URL(
  process.env.TEST_DATABASE_URL || "postgres://localhost/missing",
);
if (
  !["127.0.0.1", "localhost"].includes(uri.hostname) ||
  uri.pathname !== "/recall_test"
)
  throw new Error("Tests need isolated local storage");
process.env.DATABASE_URL = uri.href;
process.env.HEALTH_ENCRYPTION_KEY = "aa".repeat(32);
delete process.env.DATABASE_CA;
const origin = "http://127.0.0.1:3128";
const owner = "local";
async function clear() {
  await db.transaction(owner, async (sql) => {
    await sql`delete from health.sources`;
    await sql`delete from health.preferences`;
  });
}
test.beforeEach(clear);
test.afterAll(async () => {
  await clear();
  await db.close();
});

async function populate() {
  const data = sample();
  const secret = seal(owner, "hevy", "sample-api-key");
  await db.saveWorkouts(
    owner,
    data.workouts.map((w) => ({
      ...exampleWorkout(w.start.slice(0, 10)),
      ...w,
    })),
    secret,
    null,
    new Date(),
  );
  await db.saveHabits(owner, data.habits);
  await db.transaction(owner, async (sql) => {
    await sql`insert into health.sources(provider,vault,synced_at,snapshot) values ('oura',${seal(owner, "oura", { access: "fake-token" })},now(),${JSON.stringify(data.ring)}::text::jsonb)`;
  });
}
async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
}
test("isolates owners, keeps credentials private, removes workout detail and blocks cross-origin writes", async ({
  request,
}) => {
  await populate();
  const other = await db.dashboard("someone-else", "demo@example.org");
  expect(other.workouts).toHaveLength(0);
  expect(other.sources).toEqual({});
  await expect(
    db.details("someone-else", sample().workouts[0].id),
  ).rejects.toThrow();
  await expect(
    db.transaction(
      "someone-else",
      async (sql) =>
        sql`insert into health.preferences(owner,zone) values('local','UTC')`,
    ),
  ).rejects.toThrow();
  const response = await request.get("/api/dashboard");
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(await response.text()).not.toMatch(
    /vault|sample-api-key|fake-token|Bench press/,
  );
  const bad = await request.post("/api/dashboard", {
    headers: { origin: "https://other.example" },
    data: { op: "remove", provider: "hevy" },
  });
  expect(bad.status()).toBe(403);
  const badZone = await request.post("/api/dashboard", {
    headers: { origin },
    data: { op: "settings", zone: "Mars/Io", weight: "kg" },
  });
  expect(badZone.status()).toBe(400);
  const id = sample().workouts[0].id;
  expect(await db.details(owner, id)).toHaveLength(1);
  await db.remove(owner, "hevy");
  await expect(db.details(owner, id)).rejects.toThrow();
  expect((await request.get("/api/recall")).status()).toBe(404);
});
test("authenticated Oura setup keeps secrets out of redirect and rejects a mismatched state", async ({
  request,
}) => {
  const response = await request.post("/api/dashboard", {
    headers: { origin },
    data: {
      op: "authorize",
      clientId: "synthetic",
      clientSecret: "secret-fixture",
    },
  });
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(body.url).toContain("https://cloud.ouraring.com/oauth/authorize");
  expect(body.url).not.toContain("secret-fixture");
  const cookie = response.headers()["set-cookie"];
  expect(cookie).toContain("HttpOnly");
  expect(cookie).not.toContain("secret-fixture");
  const denied = await request.get(
    "/api/oura/callback?code=fake&state=invalid",
    { maxRedirects: 0 },
  );
  expect(denied.status()).toBe(303);
  expect(denied.headers().location).toBe(origin + "/#oura-error");
  expect(await db.revision(owner, "oura")).toBe(null);
});
test("private import strips notes, previews, keeps repeats idempotent, guards replacements, deletes on request", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: /HabitKit/ }).click();
  const dialog = page.getByRole("dialog");
  async function upload(file: unknown) {
    await dialog
      .locator("input[type=file]")
      .setInputFiles({
        name: "habitkit.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(file)),
      });
  }
  const file = backup();
  await upload(file);
  await expect(dialog).toContainText("2 habits · 2 entries");
  const send = page.waitForRequest(
    (r) => r.method() === "POST" && r.url().includes("/api/dashboard"),
  );
  await dialog.getByText("Import habits").click();
  expect((await send).postData()).not.toContain("discard this");
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByText("Update import").click();
  await upload(file);
  await dialog.getByText("Import habits").click();
  await expect(dialog).toBeHidden();
  const data = await db.dashboard(owner, "test@example.org");
  expect(data.habits.length).toBe(2);
  expect(data.habits[0].values["2026-03-01"]).toBe(12);
  const prior = data.sources.habitkit?.revision;
  const older = { ...file, completions: file.completions.slice(1) };
  const response = await request.post("/api/dashboard", {
    headers: { origin },
    data: {
      op: "habitkit",
      revision: prior,
      habits: parseExport(JSON.stringify(older)),
    },
  });
  expect(response.status()).toBe(409);
  expect(await db.revision(owner, "habitkit")).toBe(prior);
  await page.getByText("Update import").click();
  await upload(older);
  await expect(dialog.getByText(/lowers 1 entries/)).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Import habits" }),
  ).toHaveCount(0);
  await dialog.getByLabel("Close").click();
  await page.getByLabel("Remove HabitKit").click();
  await dialog.getByText("Remove data").click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => db.revision(owner, "habitkit")).toBeNull();
});

for (const width of [320, 390, 1280]) {
  test(
    "daily readings, exercises, trends, overlays and next-day comparisons at " +
      width +
      "px",
    async ({ page }) => {
      await populate();
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/");
      await expect(
        page.getByRole("heading", { name: "Daily metrics" }),
      ).toBeVisible();
      await expect(page.locator(".scores")).toContainText("Readiness");
      await noOverflow(page);
      await page.getByLabel("Previous day").click();
      await page.getByRole("button", { name: "Today", exact: true }).click();
      await page.locator(".session").first().click();
      await expect(page.getByText("Bench press")).toBeVisible();
      await expect(page.getByText("40 kg · 8 reps")).toBeVisible();
      await page.getByLabel("Close").click();
      await page.getByRole("link", { name: "Trends" }).click();
      await page.getByText("Overlay metric").click();
      await expect(page.getByLabel("Comparison metric")).toHaveValue("hrv");
      await page.getByRole("button", { name: "7D" }).click();
      await expect(page.getByText("6 of 7 days")).toHaveCount(2);
      const slider = page.getByRole("slider");
      await slider.focus();
      await slider.press("ArrowLeft");
      await expect(page.locator(".tip")).toContainText("HRV");
      await page.getByLabel("Comparison metric").selectOption("workouts");
      await page.getByRole("button", { name: "Custom" }).click();
      await expect(page.getByLabel("From", { exact: true })).toBeVisible();
      await noOverflow(page);
      await page.getByRole("link", { name: "Insights" }).click();
      await expect(page.locator(".compare")).toContainText("Next morning");
      await page.getByLabel("Activity or habit").selectOption("habit:h0");
      await page.getByLabel("Health outcome").selectOption("hrv");
      await expect(page.locator(".sample")).toContainText("paired days");
      await expect(page.locator(".caveat")).toContainText("not cause");
      await noOverflow(page);
      await page.getByRole("link", { name: "Settings" }).click();
      await page.getByRole("button", { name: /Time zone/ }).click();
      await page.getByLabel("Weight unit").selectOption("lb");
      await page.getByText("Save preferences").click();
      await expect(page.locator(".prefs").first()).toContainText("lb");
      await noOverflow(page);
    },
  );
}

test("two concurrent syncs cannot bring back removed sources or partially replace sessions", async () => {
  const entry = exampleWorkout(dayAt(new Date(), "America/New_York"));
  const vault = seal(owner, "hevy", "fixture");
  await db.saveWorkouts(owner, [entry], vault, null, new Date());
  const rev = await db.revision(owner, "hevy");
  await expect(
    db.saveWorkouts(owner, [entry, entry], vault, rev, new Date()),
  ).rejects.toThrow();
  expect(await db.revision(owner, "hevy")).toBe(rev);
  expect(await db.details(owner, entry.id)).toEqual(entry.detail);
  await db.remove(owner, "hevy");
  await expect(
    db.saveWorkouts(owner, [entry], vault, rev, new Date()),
  ).rejects.toThrow();
  expect(await db.revision(owner, "hevy")).toBeNull();
});
