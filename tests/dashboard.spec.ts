import { expect, test, type Page } from "@playwright/test";
import * as db from "../lib/db";
import { overviewOrder } from "../lib/overview-order";
import { parseExport } from "../lib/habitkit";
import { dayAt, shift } from "../lib/calendar";
import { prepareHistory } from "../lib/brief-history";
import { seal } from "../lib/vault";
import { createHmac } from "node:crypto";
import { backup, sample, exampleWorkout, sampleSets } from "./fixtures";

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
    await sql`delete from health.daily_briefs`;
    await sql`delete from health.sources`;
    await sql`delete from health.preferences`;
    await sql`delete from health.focus_checks`;
    await sql`delete from health.work_ratings`;
    await sql`delete from health.journal`;
  });
}
test.beforeEach(clear);
test.afterAll(async () => {
  await clear();
  await db.close();
});

function sourceSummary(page: Page, name: string) {
  return page.locator(".sourceSettings > summary").filter({ hasText: name });
}

async function populate() {
  const data = sample();
  const secret = seal(owner, "hevy", "sample-api-key");
  await db.saveWorkouts(
    owner,
    data.workouts.map(({ lifts: _, ...w }, i) => ({
      detail: sampleSets(w.title, i),
      ...w,
    })),
    secret,
    null,
    new Date(),
  );
  await db.saveHabits(owner, data.habits);
  await db.connectOura(
    owner,
    {
      clientId: "test",
      clientSecret: "fixture",
      access: "fake-token",
      refresh: "fixture",
      expires: Date.now() + 3600000,
    },
    null,
  );
}
async function mockRing(page: Page) {
  const revision = await db.revision(owner, "oura");
  const reads: boolean[] = [];
  await page.route("**/api/dashboard", async (route) => {
    const req = route.request();
    if (req.method() !== "POST" || req.postDataJSON().op !== "oura")
      return route.continue();
    const full = req.postDataJSON().full;
    reads.push(full);
    const { ring } = sample();
    const from = full
      ? "2013-01-01"
      : shift(dayAt(new Date(), "America/New_York"), -90);
    for (const d of Object.keys(ring)) if (d < from) delete ring[d];
    await route.fulfill({
      json: {
        revision,
        ring,
        from,
        full,
        stressAvailable: true,
        synced: new Date().toISOString(),
      },
    });
  });
  return reads;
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
  // Overview gets per-exercise summaries. Raw sets stay behind the
  // owner-scoped, on-demand session request.
  expect(await response.text()).not.toMatch(
    /vault|sample-api-key|fake-token|warmup|"detail":|"sets":\[/,
  );
  const first = (await response.json()).workouts[0];
  expect(first.lifts[0]).toEqual({
    name: "Bench press",
    kg: 50,
    reps: 8,
    totalReps: 14,
  });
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
  expect(await db.details(owner, id)).toHaveLength(3);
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
  expect(denied.headers().location).toBe(origin + "/#oura-expired");
  expect(await db.revision(owner, "oura")).toBe(null);
});
test("private import strips notes, previews, keeps repeats idempotent, guards replacements, deletes on request", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("link", { name: /Connect your data/ }).click();
  await page.getByRole("button", { name: "Import JSON" }).click();
  const dialog = page.getByRole("dialog");
  async function upload(file: unknown) {
    await dialog.locator("input[type=file]").setInputFiles({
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
  const habitSummary = sourceSummary(page, "HabitKit");
  await expect(habitSummary).toContainText("2 habits");
  await expect(page.getByLabel("Remove HabitKit")).toBeHidden();
  await habitSummary.press("Enter");
  await expect(page.getByLabel("Remove HabitKit")).toBeVisible();
  await habitSummary.press("Space");
  await expect(page.getByLabel("Remove HabitKit")).toBeHidden();
  await habitSummary.click();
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
  await expect(dialog.getByText(/lower 1 entry/)).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Import habits" }),
  ).toHaveCount(0);
  await dialog.getByRole("checkbox").check();
  await expect(dialog.getByText("Import habits")).toBeVisible();
  await upload(older);
  await expect(dialog.getByRole("checkbox")).not.toBeChecked();
  await expect(dialog.getByText("Import habits")).toHaveCount(0);
  await dialog.getByLabel("Close").click();
  await page.getByLabel("Remove HabitKit").click();
  await dialog.getByText("Remove data").click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => db.revision(owner, "habitkit")).toBeNull();
  // A previously open tab cannot restore a deleted source with a stale refresh.
  await expect(db.saveHabits(owner, data.habits, false, prior)).rejects.toThrow(
    /changed/,
  );
  expect(await db.revision(owner, "habitkit")).toBeNull();
});

for (const width of [320, 390, 1280]) {
  test(
    "daily readings, exercises, trends, overlays and next-day comparisons at " +
      width +
      "px",
    async ({ page }) => {
      await populate();
      await mockRing(page);
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/");
      await expect(
        page.getByRole("heading", { name: "Daily metrics" }),
      ).toBeVisible();
      await expect(page.locator(".scores")).toContainText("Readiness");
      await expect(page.locator(".training h2")).toBeInViewport();
      await expect(page.locator(".trainingWeek")).toContainText("days logged");
      await expect(page.locator(".habitRow")).toHaveCount(0);
      await noOverflow(page);
      const previous = page.getByLabel("Previous day");
      const header = page.locator(".overviewTitle");
      const height = await header.evaluate((el) => el.clientHeight);
      await previous.click();
      await expect(
        page.getByRole("button", { name: "Today", exact: true }),
      ).toBeVisible();
      expect(await header.evaluate((el) => el.clientHeight)).toBe(height);
      const priorDay = shift(dayAt(new Date(), "America/New_York"), -1);
      await page.locator(".signals button").first().click();
      await expect(page.getByLabel("To", { exact: true })).toHaveValue(
        priorDay,
      );
      await page.getByRole("link", { name: "Overview" }).click();
      await page.getByLabel("Previous day").click();
      await page.getByRole("button", { name: "Today", exact: true }).click();
      await page.locator(".session").first().click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByText("40 kg · 8 reps")).toBeVisible();
      await dialog.getByRole("button", { name: /Bench press/ }).click();
      await expect(dialog.locator(".topSet")).toContainText("50 kg × 8");
      await expect(dialog.locator(".liftBests")).toContainText("Best set");
      await expect(dialog.locator(".liftBests")).toContainText("Last 28 days");
      await dialog.getByRole("slider").press("ArrowLeft");
      await expect(dialog.locator(".tip")).toContainText("Reps");
      await noOverflow(page);
      await dialog.getByRole("button", { name: "Upper body" }).click();
      await expect(dialog.getByText("40 kg · 8 reps")).toBeVisible();
      await dialog.getByLabel("Close").click();
      await page.getByRole("button", { name: "All exercises" }).click();
      await dialog.getByLabel("Find an exercise").fill("squat");
      await dialog.getByRole("button", { name: /Squat \(Barbell\)/ }).click();
      await expect(dialog.locator(".liftRow").first()).toContainText(
        "Total reps",
      );
      await dialog.getByLabel("Close").click();
      await page.locator(".trainingWeek").click();
      await expect(page.getByLabel("Primary metric")).toHaveValue(
        "workoutDays",
      );
      await expect(page.locator(".stats")).toContainText("Unknown");
      await page.getByRole("button", { name: "1Y" }).click();
      await expect(page.locator(".axisTitle")).toContainText("% days");
      await page.getByRole("button", { name: "30D" }).click();
      await page.getByLabel("Primary metric").selectOption("sleep");
      await page.getByRole("button", { name: "Overlay metric" }).click();
      await expect(page.getByLabel("Comparison metric")).toHaveValue("hrv");
      await page.getByRole("button", { name: "7D" }).click();
      await expect(page.getByText("6 of 7 days")).toHaveCount(2);
      const slider = page.getByRole("slider");
      await slider.focus();
      await slider.press("ArrowLeft");
      await expect(page.locator(".tip")).toContainText("HRV");
      await page.getByRole("button", { name: "1Y" }).click();
      const interval = page.getByLabel("Chart interval");
      await expect(interval).toHaveValue("week");
      await interval.selectOption("month");
      await slider.focus();
      await expect(slider).toHaveAttribute("aria-valuetext", /average over/);
      await expect(page.locator(".tip small")).toHaveCount(2);
      await noOverflow(page);
      await interval.selectOption("day");
      await expect(slider).toHaveAttribute("max", "364");
      await page.getByRole("button", { name: "7D" }).click();
      await expect(interval).toHaveCount(0);
      await page.getByLabel("Comparison metric").selectOption("workouts");
      await page.getByRole("button", { name: "Custom" }).click();
      await expect(page.getByLabel("From", { exact: true })).toBeVisible();
      await noOverflow(page);
      await page.getByRole("link", { name: "Insights" }).click();
      await expect(page.locator(".compare")).toContainText("Next morning");
      await expect(page.getByLabel("Activity or habit")).toHaveValue(
        "workoutDays",
      );
      await page.locator(".pattern").filter({ hasText: "HRV" }).click();
      await expect(page.getByLabel("Activity or habit")).toHaveValue(
        "strengthSplit",
      );
      await expect(page.locator(".bars")).toContainText("Lower body");
      await expect(page.locator(".bars")).toContainText("Upper body");
      await expect(page.locator(".bars")).toContainText("Middle 50%");
      const other = page.locator(".breakdown");
      await expect(other.getByRole("table")).toBeHidden();
      await other.locator("summary").click();
      await other
        .getByRole("button", { name: "Sleep duration", exact: true })
        .click();
      await expect(page.getByLabel("Health outcome")).toHaveValue("sleep");
      await expect(page.locator(".compare")).toBeFocused();
      await expect(page.getByLabel("Health outcome")).toBeInViewport();
      await page.getByLabel("Health outcome").selectOption("hrv");
      await page.getByText("How days are counted").click();
      await expect(page.locator(".caveat")).toContainText("skip mixed days");
      await page.getByRole("button", { name: "7D" }).click();
      await expect(page.getByLabel("Activity or habit")).toHaveValue(
        "strengthSplit",
      );
      await expect(page.getByLabel("Health outcome")).toHaveValue("hrv");
      await expect(page.locator(".caveat")).toContainText("Small sample");
      await noOverflow(page);
      await page.getByLabel("Activity or habit").selectOption("habit:h0");
      await page.getByLabel("Health outcome").selectOption("hrv");
      await expect(page.locator(".sample")).toContainText("paired days");
      await expect(page.locator(".caveat")).toContainText(
        "can’t establish cause",
      );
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
test("mobile profile updates are private, validated and removable", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/#settings");
  const preferences = page.getByRole("button", { name: /Time zone/ });
  await preferences.click();
  await page.getByLabel("Weight unit").selectOption("lb");
  await page.getByLabel("Height (ft)").fill("5");
  await page.getByLabel("Inches").fill("9.25");
  await page.getByLabel("Weight (lb)").fill("158");
  await page.getByText("Save preferences").click();
  await expect(preferences).toContainText("5′9.25″ · 158 lb");
  await page.reload();
  await expect(preferences).toContainText("5′9.25″ · 158 lb");
  const other = await db.dashboard("someone-else", "other@example.org");
  expect(other.settings.weightKg).toBeUndefined();
  expect(other.settings.heightCm).toBeUndefined();
  const invalid = await request.post("/api/dashboard", {
    headers: { origin },
    data: { op: "settings", zone: "UTC", weight: "lb", heightCm: -13 },
  });
  expect(invalid.status()).toBe(400);
  await preferences.click();
  await page.getByLabel("Weight unit").selectOption("kg");
  await page.getByLabel("Height (cm)").clear();
  await page.getByLabel("Weight (kg)").clear();
  await page.getByText("Save preferences").click();
  await expect(preferences).toContainText("New York · kg");
});
test("Oura follows the requested date range and lives only in the current page", async ({
  page,
}) => {
  await populate();
  const reads = await mockRing(page);
  await page.goto("/#trends");
  await expect(page.getByLabel("Primary metric")).toHaveValue("sleep");
  expect(reads).toEqual([false]);
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(page.getByText("119 of 120 days")).toBeVisible();
  expect(reads).toEqual([false, true]);
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByText(/119 days · Latest/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/90 days · Latest/)).toBeVisible();
  expect(reads).toEqual([false, true, false]);
  await sourceSummary(page, "Oura Ring").click();
  await page.getByLabel("Remove Oura Ring").click();
  await page.getByRole("button", { name: "Remove data" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByText(/90 days · Latest/)).toHaveCount(0);
  await page.getByRole("link", { name: "Overview" }).click();
  await expect(page.getByText("Connect Oura")).toBeVisible();
  expect(await db.revision(owner, "oura")).toBeNull();
});

test("mobile sign-out confirms a private request, retries offline and clears open tabs without a download", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const other = await context.newPage();
  await other.goto("/#focus");
  await expect(other.getByRole("dialog")).toBeVisible();
  await page.goto("/#settings");
  let downloads = 0;
  page.on("download", () => downloads++);
  const button = page.getByRole("button", { name: "Sign out" });
  await page.route("**/auth/logout", (route) => route.abort(), { times: 1 });
  await button.click();
  await expect(page.locator(".settings").getByRole("alert")).toContainText(
    "Couldn’t confirm sign-out",
  );
  await expect(button).toBeEnabled();
  await expect(other.getByRole("dialog")).toBeVisible();

  const response = page.waitForResponse("**/auth/logout");
  await button.click();
  const result = await response;
  expect(result.request().method()).toBe("POST");
  expect(result.request().isNavigationRequest()).toBe(false);
  expect((await result.request().allHeaders()).origin).toBe(origin);
  expect(result.status()).toBe(200);
  expect(result.headers()["cache-control"]).toContain("no-store");
  for (const tab of [page, other]) {
    await expect(
      tab.getByRole("link", { name: "Continue with Google" }),
    ).toBeVisible();
    await expect(tab.locator(".settings,.focusPanel,dialog")).toHaveCount(0);
  }
  expect(downloads).toBe(0);
  await other.close();
});

test("public policy pages explain private use and do not load a dashboard", async ({
  page,
}) => {
  const calls: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/")) calls.push(req.url());
  });
  await page.setViewportSize({ width: 320, height: 700 });
  for (const [slug, title] of [
    ["privacy", "Privacy policy"],
    ["terms", "Terms of service"],
  ]) {
    await page.goto("/" + slug);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    await expect(page.locator("body")).not.toContainText("demo@example.org");
    await noOverflow(page);
  }
  expect(calls).toEqual([]);
});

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

test("a linked folder updates on open and during use, skips repeats and refuses rollback", async ({
  page,
}) => {
  await page.clock.install();
  const file = backup();
  await db.saveHabits(owner, parseExport(JSON.stringify(file)));
  const revision = await db.revision(owner, "habitkit");
  // Exercise real browser directory handles and storage within an isolated test origin.
  await page.addInitScript(() => {
    Object.defineProperty(window, "showDirectoryPicker", {
      value: () => navigator.storage.getDirectory(),
    });
  });
  await page.goto("/#settings");
  async function writeBackup(stamp: number, data: unknown) {
    await page.evaluate(
      async ({ stamp, json }) => {
        const dir = await navigator.storage.getDirectory();
        const file = await dir.getFileHandle(
          "habitkit_backup_fixture_" + stamp + ".json",
          { create: true },
        );
        const stream = await file.createWritable();
        await stream.write(json);
        await stream.close();
      },
      { stamp, json: JSON.stringify(data) },
    );
  }
  await writeBackup(1788528000000, {
    ...file,
    completions: file.completions.slice(1),
  });
  await sourceSummary(page, "HabitKit").click();
  await page.getByText("Update import").click();
  await page.getByRole("button", { name: "Link backup folder" }).click();
  await expect(page.getByText(/This backup would remove/)).toBeVisible();
  await page.getByLabel(/Sync on open/).check();
  await page.getByRole("button", { name: "Link folder only" }).click();
  await expect(page.getByText("Auto-import on")).toBeVisible();
  expect(await db.revision(owner, "habitkit")).toBe(revision);
  await writeBackup(1788538000000, {
    ...file,
    completions: [
      ...file.completions,
      {
        habitId: "walk",
        id: "added",
        date: "2026-03-03",
        amountOfCompletions: 2,
      },
    ],
  });
  await page.reload();
  await expect(
    page.getByText("HabitKit updated", { exact: true }),
  ).toBeVisible();
  const current = await db.dashboard(owner, "demo@example.org");
  expect(current.habits[1].values["2026-03-03"]).toBe(2);
  const before = current.sources.habitkit?.revision;
  expect(before).not.toBe(revision);
  await sourceSummary(page, "HabitKit").click();
  await expect(page.getByText(/Backup from/)).toBeVisible();
  await writeBackup(1788542000000, {
    ...file,
    completions: [
      ...file.completions,
      {
        habitId: "walk",
        id: "added",
        date: "2026-03-03",
        amountOfCompletions: 4,
      },
    ],
  });
  await page.clock.fastForward(75_000);
  await expect
    .poll(
      async () =>
        (await db.dashboard(owner, "demo@example.org")).habits[1].values[
          "2026-03-03"
        ],
    )
    .toBe(4);
  const after = await db.revision(owner, "habitkit");
  expect(after).not.toBe(before);
  await page.clock.fastForward(75_000);
  await expect(page.getByText(/Backup from/)).toBeVisible();
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByText("No new HabitKit entries")).toBeVisible();
  expect(await db.revision(owner, "habitkit")).toBe(after);
  await writeBackup(1788548000000, file);
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "reduce your history" }),
  ).toBeVisible();
  expect(await db.revision(owner, "habitkit")).toBe(after);
  await page.getByRole("button", { name: "Unlink local folder" }).click();
  await expect(page.getByText("Folder unlinked on this device")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Imported", { exact: true })).toBeVisible();
  await expect(page.getByText("Auto-import on")).toHaveCount(0);
});

test("Oura rotates its token once and never stores readings, even across a retry", async () => {
  const now = new Date("2026-03-30T15:00:00Z");
  const initial = {
    clientId: "client",
    clientSecret: "synthetic",
    access: "old",
    refresh: "once",
    expires: 0,
  };
  await db.connectOura(owner, initial, null);
  const originalFetch = globalThis.fetch;
  let exchanges = 0;
  const starts = new Set<string | null>();
  let fail = false;
  globalThis.fetch = async (url, init) => {
    const req = new Request(url, init);
    const path = new URL(req.url);
    if (path.pathname === "/oauth/token") {
      exchanges++;
      expect((await req.formData()).get("refresh_token")).toBe("once");
      return Response.json({
        access_token: "current",
        refresh_token: "replacement",
        expires_in: 7200,
        scope: "daily",
      });
    }
    expect(req.headers.get("authorization")).toBe("Bearer current");
    const start = path.searchParams.get("start_date");
    starts.add(start);
    if (fail && path.pathname.endsWith("/daily_sleep"))
      return new Response("simulated outage", { status: 503 });
    const data = path.pathname.endsWith("/daily_sleep")
      ? start === "2013-01-01"
        ? [
            { day: "2024-02-01", score: 63 },
            { day: "2026-03-30", score: 75 },
          ]
        : [
            { day: "2026-03-30", score: 79 },
            { day: "2026-03-31", score: 81 },
          ]
      : [];
    return Response.json({ data, next_token: null });
  };
  try {
    const first = await db.syncOura(owner, true, now);
    expect(first.ring).toEqual({
      "2024-02-01": { sleepScore: 63 },
      "2026-03-30": { sleepScore: 75 },
    });
    expect(exchanges).toBe(1);
    expect([...starts]).toEqual(["2013-01-01"]);
    const tomorrow = new Date("2026-03-31T15:00:00Z");
    const recent = await db.syncOura(owner, false, tomorrow);
    expect(starts.has(shift("2026-03-31", -90))).toBeTruthy();
    expect(exchanges).toBe(1);
    const result = await db.dashboard(owner, "test@example.org");
    expect(recent.ring).toEqual({
      "2026-03-30": { sleepScore: 79 },
      "2026-03-31": { sleepScore: 81 },
    });
    expect(result.ring).toEqual({});
    const [stored] = await db.transaction(
      owner,
      (sql) => sql`select snapshot from health.sources where provider='oura'`,
    );
    expect(stored.snapshot).toEqual({});
    expect(JSON.stringify(recent)).not.toMatch(/replacement|synthetic|current/);
    expect(JSON.stringify(result)).not.toMatch(/replacement|synthetic/);
    fail = true;
    await expect(db.syncOura(owner, true, tomorrow)).rejects.toThrow();
    expect(await db.dashboard(owner, "test@example.org")).toEqual(result);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Hevy refresh applies workout corrections and preserves a good import when a page fails", async () => {
  const originalFetch = globalThis.fetch;
  let reps = 5;
  let fail = false;
  globalThis.fetch = async (url, init) => {
    const req = new Request(url, init);
    expect(req.method).toBe("GET");
    expect(req.headers.get("api-key")).toBe("synthetic");
    const page = Number(new URL(req.url).searchParams.get("page"));
    if (fail && page === 2) return new Response("test", { status: 503 });
    return Response.json({
      page,
      page_count: 2,
      workouts: [
        {
          id: "fixture" + page,
          title: "Session",
          start_time: "2026-01-10T15:00:00Z",
          end_time: "2026-01-10T15:40:00Z",
          exercises: [
            { title: "Press", sets: [{ type: "normal", weight_kg: 25, reps }] },
          ],
        },
      ],
    });
  };
  try {
    expect(await db.syncHevy(owner, "synthetic")).toEqual(2);
    reps = 7;
    await db.syncHevy(owner);
    const result = await db.dashboard(owner, "test@example.org");
    expect(result.workouts).toHaveLength(2);
    expect(result.workouts[0].volume).toBe(175);
    expect((await db.details(owner, "fixture2"))[0].sets[0].reps).toBe(7);
    fail = true;
    reps = 12;
    await expect(db.syncHevy(owner)).rejects.toThrow();
    expect(await db.dashboard(owner, "test@example.org")).toEqual(result);
    expect((await db.details(owner, "fixture1"))[0].sets[0].reps).toBe(7);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Hevy update events add, correct and delete workouts without duplicate history or exposing provider notes", async () => {
  await populate();
  const previous = globalThis.fetch;
  const expected = sample().workouts.length;
  let reps = 8,
    remove = false;
  globalThis.fetch = async () =>
    Response.json({
      page: 1,
      page_count: 1,
      events: remove
        ? [{ type: "deleted", id: "new" }]
        : [
            {
              type: "updated",
              workout: {
                id: "new",
                title: "Fixture",
                start_time: "2026-03-03T18:00:00Z",
                end_time: "2026-03-03T19:00:00Z",
                exercises: [
                  {
                    title: "Pull",
                    notes: "private",
                    sets: [{ type: "normal", reps }],
                  },
                ],
              },
            },
          ],
    });
  try {
    expect(await db.updateHevy(owner)).toBeTruthy();
    expect(
      (await db.dashboard(owner, "demo@example.org")).workouts,
    ).toHaveLength(expected + 1);
    expect(await db.updateHevy(owner)).toBeFalsy();
    reps = 14;
    expect(await db.updateHevy(owner)).toBeTruthy();
    const detail = await db.details(owner, "new");
    expect(detail[0].sets[0].reps).toBe(14);
    expect(JSON.stringify(detail)).not.toContain("private");
    const corrected = (
      await db.dashboard(owner, "demo@example.org")
    ).workouts.find((w) => w.id === "new");
    expect(corrected?.lifts).toEqual([
      { name: "Pull", reps: 14, kg: 0, totalReps: 14 },
    ]);
    remove = true;
    expect(await db.updateHevy(owner)).toBeTruthy();
    expect(
      (await db.dashboard(owner, "demo@example.org")).workouts,
    ).toHaveLength(expected);
    await expect(db.details(owner, "new")).rejects.toThrow();
  } finally {
    globalThis.fetch = previous;
  }
});

test("a Hevy save can arrive before the change feed, and repeated delivery keeps one workout", async () => {
  await populate();
  const previous = globalThis.fetch;
  const id = "90ea4264-0fce-41f3-8c95-c87c05f60823";
  const calls: string[] = [];
  globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    calls.push(path);
    expect(new Headers(init?.headers).get("api-key")).toBe("sample-api-key");
    if (path === "/v1/workouts/events")
      return Response.json({ page: 1, page_count: 0, events: [] });
    expect(path).toBe("/v1/workouts/" + id);
    return Response.json({
      id,
      title: "Test session",
      start_time: "2026-03-03T18:00:00Z",
      end_time: "2026-03-03T19:00:00Z",
      exercises: [
        { title: "Row", sets: [{ type: "normal", reps: 5, weight_kg: 12 }] },
      ],
    });
  };
  try {
    expect(await db.updateHevy(owner, id)).toBe(true);
    expect(await db.updateHevy(owner, id)).toBe(false);
    expect(calls).toHaveLength(4);
    const data = await db.dashboard(owner, "demo@example.org");
    expect(data.workouts.filter((w) => w.id === id)).toMatchObject([
      { sets: 1, reps: 5, volume: 60 },
    ]);
    expect((await db.details(owner, id))[0].name).toBe("Row");
  } finally {
    globalThis.fetch = previous;
  }
});

test("extended Oura pulse history is requested in consecutive batches, newest first", async ({
  page,
}) => {
  await populate();
  const revision = await db.revision(owner, "oura");
  const today = dayAt(new Date(), "America/New_York");
  const earliest = shift(today, -237);
  const reads: [string, string][] = [];
  await page.route("**/api/dashboard", async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const { op, from, to } = req.postDataJSON();
    if (op === "oura")
      return route.fulfill({
        json: {
          revision,
          ring: { [earliest]: { steps: 500 } },
          from: "2013-01-01",
          full: true,
          stressAvailable: true,
          synced: new Date().toISOString(),
          pulse: "loading",
        },
      });
    if (op !== "pulse") return route.continue();
    reads.push([from, to]);
    return route.fulfill({ json: { ring: { [from]: { dailyHeart: 60 } } } });
  });
  await page.goto("/#settings");
  await expect.poll(() => reads.length).toBe(4);
  expect(reads).toEqual([
    [shift(today, -6), today],
    [shift(today, -118), shift(today, -7)],
    [shift(today, -230), shift(today, -119)],
    [earliest, shift(today, -231)],
  ]);
  await expect(page.getByText(/Loading heart rate/)).toHaveCount(0);
  await expect(page.getByText(/couldn’t load/)).toHaveCount(0);
});

test("today's heart rate is time-stamped and a notification refreshes it during a history load", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 690 });
  const now = Date.parse("2026-09-17T19:00:00Z");
  const date = "2026-09-17";
  const f = sample();
  const status = {
    connected: true,
    synced: null,
    revision: "b459cba5-cd6d-463c-abd6-54f8eafcadcb",
  };
  const first = shift(date, -40);
  const trace = (v: number) => ({
    day: date,
    points: [
      [now - 7200000, 64],
      [now - 3600000, 74],
      [now - 3000000, v],
    ],
  });
  let older = false,
    fresh = false,
    hevy = 0,
    dashboardReads = 0;
  let release!: () => void;
  const blocker = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.clock.install({ time: now });
  await page.route("**/api/dashboard", async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      dashboardReads++;
      return route.fulfill({
        json: {
          ...f,
          delivery: true,
          ring: {},
          habits: [],
          workouts: [],
          sources: {
            oura: status,
            hevy: { ...status, synced: new Date(now).toISOString() },
          },
        },
      });
    }
    const { op, from, recent } = request.postDataJSON();
    if (op === "activity")
      return route.fulfill({
        json: {
          oura: { ...status, notified: new Date(now + 5000).toISOString() },
          hevy: { ...status, notified: new Date(now + 6000).toISOString() },
        },
      });
    if (op === "changes") {
      hevy++;
      return route.fulfill({
        json: { changed: false, checked: new Date(now + 62000).toISOString() },
      });
    }
    if (op === "oura") {
      fresh = !!recent;
      return route.fulfill({
        json: {
          ...status,
          ring: recent
            ? { [date]: { dailyHeart: 68, steps: 103 } }
            : { [first]: { steps: 220 }, [date]: { steps: 100 } },
          from: recent ? shift(date, -6) : first,
          full: false,
          stressAvailable: true,
          synced: new Date(now + (recent ? 20000 : 0)).toISOString(),
          pulse: recent ? "ready" : "loading",
          trace: recent ? trace(80) : undefined,
        },
      });
    }
    if (op === "pulse") {
      if (from === first) {
        older = true;
        await blocker;
        return route.fulfill({
          json: { ring: { [first]: { dailyHeart: 50 } } },
        });
      }
      return route.fulfill({
        json: { ring: { [date]: { dailyHeart: 65 } }, trace: trace(65) },
      });
    }
    return route.abort();
  });
  try {
    await page.goto("/");
    const plot = page.getByRole("slider", { name: /Oura heart rate/ });
    await expect(plot).toHaveAttribute("aria-valuetext", "65 bpm at 2:10 PM");
    await expect.poll(() => older).toBe(true);
    await noOverflow(page);
    await plot.press("Home");
    await expect(plot).toHaveAttribute("aria-valuetext", "64 bpm at 1:00 PM");
    await plot.press("ArrowRight");
    await expect(plot).toHaveAttribute("aria-valuetext", "74 bpm at 2:00 PM");
    await plot.press("End");
    await page.clock.fastForward(20000);
    await expect.poll(() => fresh).toBe(true);
    await expect(plot).toHaveAttribute("aria-valuetext", "80 bpm at 2:10 PM");
    release();
    await page.clock.fastForward(50000);
    await expect.poll(() => hevy).toBeGreaterThan(0);
    await expect(plot).toHaveAttribute("aria-valuetext", "80 bpm at 2:10 PM");
    await page.getByLabel("Previous day").click();
    await expect(plot).toHaveCount(0);
    await page.getByRole("link", { name: "Settings" }).click();
    await expect(page.getByText(/2 days · Latest/)).toBeVisible();
    await expect(page.getByText(/Loading heart rate/)).toHaveCount(0);
    await sourceSummary(page, "Oura Ring").click();
    await sourceSummary(page, "Hevy").click();
    await expect(
      page.getByText("Last notification 1m ago").filter({ visible: true }),
    ).toHaveCount(2);
    expect(dashboardReads).toBe(1);
  } finally {
    release();
  }
});

test("signed Oura change is an owner-scoped signal with no body saved, and removal ends delivery", async () => {
  await populate();
  const host = "owner.example.org";
  process.env.APP_URL = "https://" + host;
  process.env.HEALTH_WEBHOOK_OWNER = owner;
  try {
    const { NextRequest } = await import("next/server.js");
    const { POST } = await import("../app/api/hooks/[provider]/route");
    const raw = JSON.stringify({
      event_type: "update",
      data_type: "sleep",
      object_id: "ignored-marker",
      user_id: "ignored-identity",
    });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signed = createHmac("sha256", "fixture")
      .update(timestamp + raw)
      .digest("hex");
    const send = (body: string) =>
      POST(
        new NextRequest("https://" + host + "/api/hooks/oura", {
          method: "POST",
          headers: {
            host,
            "x-oura-timestamp": timestamp,
            "x-oura-signature": signed,
          },
          body,
        }),
        { params: Promise.resolve({ provider: "oura" }) },
      );
    expect((await send(raw + " ")).status).toBe(401);
    expect((await db.activity(owner)).oura.notified).toBeUndefined();
    expect((await send(raw)).status).toBe(200);
    expect((await db.activity(owner)).oura.notified).toBeTruthy();
    expect((await db.activity("someone-else")).oura).toBeUndefined();
    const [record] = await db.transaction(
      owner,
      (sql) => sql`select snapshot from health.sources where provider='oura'`,
    );
    expect(record.snapshot).toEqual({});
    await db.remove(owner, "oura");
    expect((await send(raw)).status).toBe(404);
  } finally {
    delete process.env.HEALTH_WEBHOOK_OWNER;
    delete process.env.APP_URL;
  }
});

test("a personal Oura file previews locally, imports once per day, survives a reload and can be removed independently", async ({
  page,
  request,
}) => {
  const text =
    "day;steps;note\n2025-03-01;1111;ignore-private\n2025-03-03;0;ignore-private\n";
  let uploads = 0,
    rawSent = false;
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().endsWith("/api/dashboard")) {
      if (req.postData()?.includes("ignore-private")) rawSent = true;
      if (req.postDataJSON()?.op === "archive") uploads++;
    }
  });
  await page.setViewportSize({ width: 390, height: 840 });
  await page.goto("/#settings");
  for (const label of ["Import Oura export", "Manage Oura export"]) {
    await page.getByText(label, { exact: true }).click();
    await page.getByLabel("Oura export file").setInputFiles({
      name: "dailyactivity.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(text),
    });
    await expect(
      page.getByText("2 days · 1 metric", { exact: true }),
    ).toBeVisible();
    await noOverflow(page);
    expect(uploads).toBe(label.startsWith("Import") ? 0 : 1);
    await page.getByRole("button", { name: "Save history" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    if (label.startsWith("Import"))
      await sourceSummary(page, "Oura Ring").click();
    await expect(page.getByText(/2 days from files/)).toBeVisible();
  }
  expect(rawSent).toBe(false);
  expect(uploads).toBe(2);
  await page.reload();
  await sourceSummary(page, "Oura Ring").click();
  await expect(page.getByText(/2 days from files/)).toBeVisible();
  await expect(page.getByText("Load full history")).toHaveCount(0);
  const existing = await db.dashboard(owner, "test@example.org");
  expect(existing.ring).toEqual({
    "2025-03-01": { steps: 1111 },
    "2025-03-03": { steps: 0 },
  });
  expect(existing.sources.oura?.connected).toBe(false);
  expect((await db.dashboard("someone-else", "demo@example.org")).ring).toEqual(
    {},
  );
  for (const invalid of [
    { notes: "bad" },
    { notes: 73 },
    { steps: "private" },
    { trace: [1, 2] },
    {},
  ]) {
    const res = await request.post("/api/dashboard", {
      headers: { origin },
      data: {
        op: "archive",
        revision: existing.sources.oura?.revision,
        ring: { "2025-03-01": invalid },
      },
    });
    expect(res.status()).toBe(400);
  }
  await page.getByText("Manage Oura export", { exact: true }).click();
  await page.getByRole("button", { name: "Remove saved export" }).click();
  await page.getByRole("button", { name: "Remove export" }).click();
  await expect(
    page.getByText("Import Oura export", { exact: true }),
  ).toBeVisible();
  await expect(
    db.saveArchive(owner, existing.ring, existing.sources.oura?.revision),
  ).rejects.toThrow();
  expect(await db.revision(owner, "oura")).toBeNull();
});
test("Oura export and approved API storage stay separate, preserve credentials and respect removals", async () => {
  const day = "2026-01-01";
  await db.saveArchive(owner, { [day]: { steps: 201 } });
  const client = {
    clientId: "demo",
    clientSecret: "fixture",
    access: "token",
    refresh: "refresh",
    expires: Date.now() + 600000,
    scopes: ["daily", "heartrate"],
  };
  await db.connectOura(owner, client, await db.revision(owner, "oura"));
  const initial = await db.dashboard(owner, "test@example.org");
  const original = globalThis.fetch;
  let corrected = false;
  globalThis.fetch = async (url) => {
    const path = new URL(String(url)).pathname;
    const data = path.endsWith("/heartrate")
      ? [{ bpm: 68, source: "awake", timestamp: day + "T17:00:00Z" }]
      : path.endsWith("/daily_sleep") && !corrected
        ? [{ day, score: 73 }]
        : [];
    return Response.json({ data });
  };
  try {
    const now = new Date(day + "T19:00Z");
    const transient = await db.syncOura(owner, false, now, undefined, true);
    expect(transient.trace?.points).toHaveLength(1);
    expect((await db.dashboard(owner, "test@example.org")).ring).toEqual({
      [day]: { steps: 201 },
    });
    process.env.OURA_API_STORAGE_APPROVED = "true";
    await db.syncOura(owner, false, now, undefined, true);
    let view = await db.dashboard(owner, "test@example.org");
    expect(view.ring[day]).toMatchObject({
      steps: 201,
      sleepScore: 73,
      dailyHeart: 68,
    });
    expect(JSON.stringify(view)).not.toContain("points");
    corrected = true;
    await db.syncOura(owner, false, now, undefined, true);
    await db.saveArchive(owner, null, initial.sources.oura?.revision);
    view = await db.dashboard(owner, "test@example.org");
    expect(view.ring[day]).toEqual({
      dailyHeart: 68,
      awakeHeart: 68,
      lowestHeart: 68,
      peakHeart: 68,
    });
    expect(view.sources.oura?.connected).toBe(true);
    expect((await db.ouraClient(owner)).client.clientId).toBe("demo");
    await db.remove(owner, "oura");
    expect((await db.dashboard(owner, "test@example.org")).ring).toEqual({});
  } finally {
    delete process.env.OURA_API_STORAGE_APPROVED;
    globalThis.fetch = original;
  }
});

const focusResult = {
  test: "reaction" as const,
  input: "touch" as const,
  alertness: 4,
  reaction: 310,
  taps: 53,
  slow: 1,
  missed: 0,
  early: 2,
};
const matched = {
  test: "matching" as const,
  input: "keyboard" as const,
  alertness: 3,
  matches: 46,
  errors: 1,
};
const recalled = {
  test: "memory" as const,
  input: "touch" as const,
  alertness: 2,
  span: 5,
  correct: 3,
};
test("private focus results reject backdating, extra fields, cross-owner access and duplicate writes", async ({
  request,
}) => {
  const day = dayAt(new Date(), "America/New_York");
  const write = (data: unknown) =>
    request.post("/api/dashboard", { headers: { origin }, data });
  const save = { op: "focus", day, check: focusResult };
  expect((await write({ ...save, day: shift(day, -1) })).status()).toBe(409);
  expect(
    (await write({ ...save, check: { ...focusResult, raw: [300] } })).status(),
  ).toBe(400);
  expect((await write({ ...save, owner: "other" })).status()).toBe(400);
  expect((await write({ op: "removeFocus" })).status()).toBe(400);
  const results = await Promise.all([write(save), write(save)]);
  expect(results.map((r) => r.status()).sort()).toEqual([200, 409]);
  expect(
    (
      await write({ ...save, check: { ...focusResult, alertness: 1 } })
    ).status(),
  ).toBe(409);
  expect((await db.dashboard("other", "other@example.org")).focus).toEqual({});
  await db.removeFocus("other", null);
  await expect(
    db.transaction(
      "other",
      async (sql) => sql`update health.focus_checks set alertness=1`,
    ),
  ).rejects.toThrow();
  const data = await (await request.get("/api/dashboard")).json();
  expect(Object.keys(data.focus)).toEqual([day]);
  const { test: kind, ...score } = focusResult;
  expect(data.focus[day]).toEqual({
    [kind]: {
      ...score,
      recorded: expect.any(String),
      revision: expect.any(String),
    },
  });
  const revision = data.focus[day].reaction.revision;
  expect((await write({ op: "removeFocus", day })).status()).toBe(400);
  expect(
    (
      await write({ op: "removeFocus", day, revisions: { reaction: revision } })
    ).status(),
  ).toBe(200);
  expect((await db.dashboard(owner, "demo@example.org")).focus).toEqual({});
});

test("memory saves only aggregate results and failed replacements keep the old check", async ({
  request,
}) => {
  const day = dayAt(new Date(), "America/New_York");
  const memory = { span: 6, correct: 4 };
  const save = (value: object | null, replace?: string) =>
    request.post("/api/dashboard", {
      headers: { origin },
      data: {
        op: "focus",
        day,
        check: { test: "memory", input: "touch", alertness: 2, ...value },
        replace,
      },
    });
  const read = async () =>
    (await db.dashboard(owner, "demo@example.org")).focus[day];
  expect((await save(memory)).status()).toBe(200);
  const saved = await read();
  expect(saved.memory).toMatchObject(memory);
  expect(Object.keys(saved)).toEqual(["memory"]);
  expect((await db.dashboard("other", "other@example.org")).focus).toEqual({});
  for (const invalid of [
    { ...memory, digits: "6320" },
    { ...memory, answers: ["0236"] },
    { span: 0, correct: 1 },
    { span: 2, correct: 8 },
    { span: 9, correct: 3 },
    { span: 5 },
    null,
  ])
    expect((await save(invalid, saved.memory?.revision)).status()).toBe(400);
  await expect(
    db.saveFocus(
      owner,
      day,
      { ...recalled, span: 10, correct: 8 },
      saved.memory?.revision,
    ),
  ).rejects.toThrow();
  expect(await read()).toEqual(saved);
  const zero = { span: 0, correct: 0 };
  expect((await save(zero, saved.memory?.revision)).status()).toBe(200);
  expect((await read()).memory).toMatchObject(zero);
  expect((await save(memory, saved.memory?.revision)).status()).toBe(409);
  await db.removeFocus(owner, day, { memory: (await read()).memory?.revision });
  expect(await read()).toBeUndefined();
});

test("different tests can save concurrently and stale edits can’t overwrite or remove other results", async ({
  request,
}) => {
  const day = await setHour(9);
  const write = async (check: unknown, replace?: string) =>
    (
      await request.post("/api/dashboard", {
        headers: { origin },
        data: { op: "focus", day, check, replace },
      })
    ).status();
  const read = async () =>
    (await db.dashboard(owner, "demo@example.org")).focus[day];
  for (const bad of [
    { ...matched, errors: null },
    { ...matched, recorded: "2025-01-01" },
    { ...matched, revision: crypto.randomUUID() },
    { ...matched, matches: undefined },
    { ...matched, span: 3 },
    { ...focusResult, matches: 0 },
    { ...recalled, test: "other" },
    { ...recalled, answers: [1] },
  ])
    expect(await write(bad)).toBe(400);
  expect(await Promise.all([write(matched), write(recalled)])).toEqual([
    200, 200,
  ]);
  const before = await read();
  expect(before.reaction).toBeUndefined();
  expect(before.memory?.span).toBe(5);
  expect(before.matching?.input).toBe("keyboard");
  expect(before.memory?.revision).not.toBe(before.matching?.revision);
  expect(await write(matched, before.memory?.revision)).toBe(409);
  expect(
    await Promise.all([
      write(focusResult),
      write({ ...recalled, span: 6 }, before.memory?.revision),
    ]),
  ).toEqual([200, 200]);
  const updated = await read();
  expect(updated.matching).toEqual(before.matching);
  expect(updated.memory?.span).toBe(6);
  expect(updated.reaction?.reaction).toBe(310);
  const remove = async (revisions: unknown) =>
    (
      await request.post("/api/dashboard", {
        headers: { origin },
        data: { op: "removeFocus", day, revisions },
      })
    ).status();
  for (const invalid of [
    {},
    { bogus: crypto.randomUUID() },
    { matching: "no" },
    { reaction: null },
  ])
    expect(await remove(invalid)).toBe(400);
  expect(
    await remove({
      matching: before.matching?.revision,
      memory: before.memory?.revision,
    }),
  ).toBe(409);
  expect(await read()).toEqual(updated);
  expect(await remove({ matching: updated.matching?.revision })).toBe(200);
  expect(await read()).toEqual({
    memory: updated.memory,
    reaction: updated.reaction,
  });
  expect(await write(matched, before.matching?.revision)).toBe(409);
  expect((await read()).matching).toBeUndefined();
});

// Choose an hour well away from the two boundaries, whatever time CI runs.
async function setHour(hour: number) {
  const now = new Date();
  const offset = ((hour - now.getUTCHours() + 36) % 24) - 12;
  const zone =
    offset === 0
      ? "UTC"
      : "Etc/GMT" + (offset < 0 ? "+" : "-") + Math.abs(offset);
  await db.saveSettings(owner, { zone, weight: "kg" });
  return dayAt(now, zone);
}

test("a redo is atomic, private and safe against stale tabs", async ({
  request,
}) => {
  const day = await setHour(9);
  const after = async () =>
    (await db.dashboard(owner, "demo@example.org")).focus;
  await db.saveFocus(owner, day, focusResult);
  const prior = (await after())[day].reaction;
  if (!prior) throw Error("Expected saved reaction time");
  const write = (data: unknown) =>
    request.post("/api/dashboard", { headers: { origin }, data });
  const redo = {
    op: "focus",
    day,
    replace: prior.revision,
    check: { ...focusResult, reaction: 278 },
  };
  expect((await write({ ...redo, day: shift(day, -1) })).status()).toBe(409);
  expect((await write({ ...redo, replace: true })).status()).toBe(400);
  await expect(
    db.saveFocus("other", day, redo.check, prior.revision),
  ).rejects.toThrow();
  // Force a DB failure after deleting the old row inside the transaction.
  await expect(
    db.saveFocus(owner, day, { ...focusResult, reaction: 0 }, prior.revision),
  ).rejects.toThrow();
  expect(await after()).toEqual({ [day]: { reaction: prior } });
  const racing = await Promise.all([write(redo), write(redo)]);
  expect(racing.map((r) => r.status()).sort()).toEqual([200, 409]);
  expect(
    (
      await write({
        op: "removeFocus",
        day,
        revisions: { reaction: prior.revision },
      })
    ).status(),
  ).toBe(409);
  const result = await after();
  expect(Object.keys(result)).toEqual([day]);
  expect(result[day].reaction?.revision).not.toBe(prior.revision);
  expect(result[day].reaction?.reaction).toBe(278);
});

test("work ratings require a private afternoon, guard edits and stay independent of redos", async ({
  request,
}) => {
  const write = (data: unknown) =>
    request.post("/api/dashboard", { headers: { origin }, data });
  const morning = await setHour(9);
  expect(
    (await write({ op: "workRating", day: morning, score: 2 })).status(),
  ).toBe(409);
  const day = await setHour(15);
  const action = { op: "workRating", day, score: 4 };
  for (const score of [0, -1, 6, 3.5, "5", null])
    expect((await write({ ...action, score })).status()).toBe(400);
  expect((await write({ ...action, owner: "other" })).status()).toBe(400);
  expect((await write({ ...action, day: shift(day, -1) })).status()).toBe(409);
  expect((await write(action)).status()).toBe(200);
  expect((await write(action)).status()).toBe(409);
  const read = () => db.dashboard(owner, "demo@example.org");
  const rating = (await read()).workRatings[day];
  expect(
    (await db.dashboard("other", "other@example.org")).workRatings,
  ).toEqual({});
  await expect(
    db.saveWorkRating("other", day, null, rating.revision),
  ).rejects.toThrow();
  await db.removeFocus("other", null);
  expect((await read()).workRatings[day]).toEqual(rating);
  await db.saveFocus(owner, day, focusResult);
  const saved = (await read()).focus[day];
  await db.saveFocus(
    owner,
    day,
    { ...focusResult, slow: 4 },
    saved.reaction?.revision,
  );
  expect((await read()).workRatings[day]).toEqual(rating);
  const edit = { ...action, revision: rating.revision, score: 3 };
  expect((await write(edit)).status()).toBe(200);
  expect((await write({ ...edit, score: null })).status()).toBe(409);
  const updated = await read();
  expect(updated.workRatings[day].score).toBe(3);
  await db.removeFocus(owner, day, {
    reaction: updated.focus[day].reaction?.revision,
  });
  expect((await read()).workRatings[day].score).toBe(3);
  await db.removeFocus(owner, null);
  expect((await read()).workRatings).toEqual({});
});

test("phone work rating takes one tap, can be edited, charted or removed without a test", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 667 });
  await setHour(9);
  await page.goto("/");
  await expect(page.locator(".focusStrip")).toBeVisible();
  await expect(page.locator(".workRating")).toHaveCount(0);
  const day = await setHour(15);
  await page.reload();
  const rating = page.locator(".workRating");
  await expect(rating).toContainText("most demanding work");
  await rating.getByRole("button", { name: "5", exact: true }).click();
  await expect(rating.locator(".workValue")).toContainText("5/5");
  await page.reload();
  await rating.getByText("Edit").click();
  await rating.getByRole("button", { name: "3", exact: true }).click();
  await expect(rating.locator(".workValue")).toContainText("3/5");
  await noOverflow(page);
  await rating.locator(".workValue").click();
  await expect(page.getByLabel("Primary metric")).toHaveValue("workFocus");
  await page.getByRole("link", { name: "Overview" }).click();
  await rating.getByText("Edit").click();
  await rating.getByText("Remove", { exact: true }).click();
  await rating.getByText("Cancel").click();
  expect(
    (await db.dashboard(owner, "demo@example.org")).workRatings[day].score,
  ).toBe(3);
  await rating.getByText("Edit").click();
  await rating.getByText("Remove", { exact: true }).click();
  await rating.getByText("Remove rating").click();
  await expect(rating).toContainText("most demanding work");
  expect((await db.dashboard(owner, "demo@example.org")).workRatings).toEqual(
    {},
  );
  await noOverflow(page);
});

async function completeReaction(page: Page) {
  // Exercise the full durations with browser time. No test-only app modes.
  for (let i = 0; i < 360; i++) {
    await page.clock.runFor(500);
    if (
      await page.evaluate(
        () =>
          document.querySelector(".tapZone")?.getAttribute("data-ready") ===
          "true",
      )
    ) {
      await page.clock.runFor(200);
      await page.keyboard.press("Space");
      await page.clock.runFor(300);
      i++;
    }
  }
  await page.clock.runFor(50);
}
async function completeMatching(page: Page, touch = false) {
  const dialog = page.getByRole("dialog");
  await dialog
    .getByText("Start matching")
    .evaluate((el: HTMLButtonElement) => el.click());
  await expect(dialog.locator(".matchPad")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(dialog.getByRole("alert")).toContainText("interrupted");
  await dialog
    .getByText("Start matching")
    .evaluate((el: HTMLButtonElement) => el.click());
  await expect(dialog.locator(".matchPad")).toBeVisible();
  for (let i = 0; i < 10; i++) {
    const prompt = await dialog
      .locator(".matchTarget svg")
      .getAttribute("aria-label");
    const answer = await dialog
      .locator('.matchKey [aria-label^="' + prompt + ' is"]')
      .getAttribute("aria-label");
    const key = Number(answer?.slice(-1));
    const digit = String(i === 0 ? (key % 6) + 1 : key);
    if (touch) {
      const box = await dialog
        .locator(".matchPad")
        .getByRole("button", { name: digit, exact: true })
        .boundingBox();
      if (!box) throw Error("Missing answer button");
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    } else await page.keyboard.press(digit);
    await page.clock.runFor(900);
  }
  await page.clock.runFor(81100);
}

async function completeMemory(page: Page, perfect = false) {
  const dialog = page.getByRole("dialog");
  const round = dialog.locator(".memoryRound");
  const pad = round.locator(".memoryPad");
  await expect(dialog).toContainText("Watch one digit");
  await dialog
    .getByText(perfect ? "Start redo" : "Start memory")
    .evaluate((el: HTMLButtonElement) => el.click());
  const lengths = perfect ? [4, 5, 6, 7, 8, 9, 9, 9] : [4, 5, 5, 4, 5, 6, 6, 7];
  for (const [i, length] of lengths.entries()) {
    await expect(round).toContainText("Round " + (i + 1) + " of 8");
    await expect(round).toContainText(length + " digits");
    if (i === 1) {
      await page.clock.runFor(1200);
      await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      await expect(dialog.getByRole("alert")).toContainText("Resume round 2");
      await dialog
        .getByRole("button", { name: "Resume round" })
        .evaluate((el: HTMLButtonElement) => el.click());
      await expect(round).toContainText("Round 2 of 8");
    }
    await expect(pad.locator("button:enabled")).toHaveCount(0);
    await page.keyboard.press("1");
    let digits = "";
    for (let j = 0; j < length; j++) {
      await page.clock.runFor(j === 0 ? 1100 : 1000);
      const shown = round.locator(".memoryDigit");
      await expect(shown).toHaveText(/^\d$/);
      digits += await shown.textContent();
    }
    expect(new Set(digits).size).toBe(length);
    await page.clock.runFor(1000);
    const slots = round.locator(".memorySlots");
    await expect(slots).toHaveText("");
    await expect(round.locator(".memoryDigit")).toHaveCount(0);
    await expect(pad.locator(".memoryNext")).toBeDisabled();
    if (!perfect && i === 1) {
      await round
        .getByText("Pass this round")
        .evaluate((el: HTMLButtonElement) => el.click());
      continue;
    }
    const answer =
      !perfect && (i === 2 || i === 5)
        ? digits
        : digits.split("").reverse().join("");
    if (perfect) {
      await page.keyboard.press("0");
      await page.keyboard.press("Backspace");
      for (const digit of answer) await page.keyboard.press(digit);
      await expect(slots).toHaveText(answer);
      await page.keyboard.press("Enter");
    } else {
      await pad
        .getByText("0", { exact: true })
        .evaluate((el: HTMLButtonElement) => el.click());
      await expect(slots).toHaveText("0");
      await pad
        .getByLabel("Delete last digit")
        .evaluate((el: HTMLButtonElement) => el.click());
      for (const digit of answer)
        await pad
          .getByText(digit, { exact: true })
          .evaluate((el: HTMLButtonElement) => el.click());
      await expect(slots).toHaveText(answer);
      await pad
        .getByLabel(i === 7 ? "Finish memory" : "Next round")
        .evaluate((el: HTMLButtonElement) => el.click());
    }
  }
}

test("completing a same-day redo replaces just the selected check", async ({
  page,
}) => {
  const today = await setHour(15);
  await db.saveFocus(owner, today, focusResult);
  await db.saveFocus(owner, today, matched);
  await db.saveFocus(owner, today, recalled);
  await db.saveWorkRating(owner, today, 3);
  const read = () => db.dashboard(owner, "demo@example.org");
  const before = await read();
  let saves = 0;
  let dropRefresh = true;
  await page.route("**/api/dashboard", (route) => {
    const req = route.request();
    if (req.method() === "POST" && req.postDataJSON().op === "focus") saves++;
    if (req.method() === "GET" && saves && dropRefresh) {
      dropRefresh = false;
      return route.abort();
    }
    return route.continue();
  });
  await page.setViewportSize({ width: 320, height: 639 });
  await page.goto("/#focus");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("3 of 3 complete");
  await dialog.locator('[data-test="memory"]').click();
  await dialog.getByRole("button", { name: "5", exact: true }).click();
  const start = Date.now();
  await page.clock.install({ time: start });
  await page.clock.pauseAt(start + 1500);
  await completeMemory(page, true);
  await page.clock.resume();
  await expect(dialog).toContainText("Your test was saved");
  await expect(dialog.locator(".focusRows")).toHaveCount(0);
  await dialog.getByText("Refresh result").click();
  await expect(dialog.locator(".focusRows")).toContainText("9 digits");
  expect(saves).toBe(1);
  const after = await read();
  expect(after.focus[today].memory?.revision).not.toBe(
    before.focus[today].memory?.revision,
  );
  expect(after.focus[today].reaction).toEqual(before.focus[today].reaction);
  expect(after.focus[today].matching).toEqual(before.focus[today].matching);
  expect(after.focus[today].memory).toMatchObject({
    input: "keyboard",
    alertness: 5,
    span: 9,
    correct: 8,
  });
  expect(Object.keys(after.focus)).toEqual([today]);
  expect(after.workRatings).toEqual(before.workRatings);
  await page.reload();
  await expect(dialog.locator(".focusRows")).toContainText("4/5");
  await expect(dialog.locator(".focusRows")).toContainText("9 digits");
  await expect(dialog.locator(".focusRows")).toContainText("100%");
  await dialog.getByText("Done").click();
  await expect(page.locator(".workValue")).toContainText("3/5");
  await noOverflow(page);
});

test("work comparisons use only matching activity dates and show no redo for a past check", async ({
  page,
}) => {
  const today = dayAt(new Date(), "America/New_York");
  await db.transaction(owner, async (sql) => {
    await sql`insert into health.work_ratings(day,recorded,score)
      select d, (d + time '15:00') at time zone 'America/New_York',5-3*(i%2)
      from (select ${today}::date - i as d, i from generate_series(0,24) i) history`;
    await sql`insert into health.focus_checks(day,test,recorded,input,alertness,reaction,taps,slow,missed,early)
      select d,'reaction', (d + time '08:00') at time zone 'America/New_York', 'touch',3,280,50,5*(i%2),0,0
      from (select ${today}::date - i as d, i from generate_series(0,24) i) history`;
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#insights");
  const panel = page.locator(".workInsights");
  await expect(panel).toContainText("25 afternoons");
  await expect(panel).toContainText("3.0 points higher");
  await expect(panel).toContainText("15 later days");
  await panel.locator("summary").click();
  await expect(panel.locator("li").first()).toContainText("5.0/5 on 13 days");
  await page.getByRole("button", { name: "7D" }).click();
  await expect(panel).toContainText("7 afternoons");
  await expect(panel).not.toContainText("later days,");
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(panel).toContainText("25 afternoons");
  await panel.getByRole("button", { name: "Trend" }).click();
  await expect(page.getByLabel("Primary metric")).toHaveValue("workFocus");
  await page.getByRole("link", { name: "Overview" }).click();
  await page.getByLabel("Previous day").click();
  await expect(page.locator(".workRating")).toContainText("Details");
  await page.locator(".focusStrip").click();
  await expect(page.getByRole("dialog").locator(".focusRows")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Redo", exact: true }),
  ).toHaveCount(0);
  await noOverflow(page);
});

test.describe("a short mobile session", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  test("matching saves first, retries a dropped write and remains through reload, an unfinished reaction test and a new device", async ({
    page,
    context,
  }) => {
    const today = await setHour(15);
    const saves: unknown[] = [];
    await page.route("**/api/dashboard", async (route) => {
      const r = route.request();
      if (r.method() === "POST" && r.postDataJSON().op === "focus") {
        saves.push(r.postDataJSON());
        if (saves.length === 1) return route.abort();
      }
      return route.continue();
    });
    await page.goto("/");
    await page.locator(".focusStrip").tap();
    const dialog = page.getByRole("dialog");
    await expect(dialog.locator(".testList button")).toHaveCount(3);
    await dialog.getByRole("button", { name: /Symbol matching/ }).tap();
    await expect(dialog.getByText("Start matching")).toBeDisabled();
    await dialog.getByRole("button", { name: "4", exact: true }).tap();
    const start = Date.now();
    await page.clock.install({ time: start });
    await page.clock.pauseAt(start + 1200);
    await completeMatching(page, true);
    await expect(dialog.getByText("Retry save")).toBeVisible();
    expect((await db.dashboard(owner, "demo@example.org")).focus).toEqual({});
    await page.clock.resume();
    await dialog.getByText("Retry save").tap();
    await expect(dialog).toContainText("1 of 3 complete");
    expect(saves).toHaveLength(2);
    expect(saves[0]).toEqual(saves[1]);
    expect(saves[0]).toEqual({
      op: "focus",
      day: today,
      check: {
        test: "matching",
        alertness: 4,
        input: "touch",
        matches: 9,
        errors: 1,
      },
    });
    const rows = dialog.locator(".focusRows");
    await expect(rows).toContainText("Symbol matches");
    await expect(rows).not.toContainText("Reaction time");
    await expect(rows).not.toContainText("Digit span");
    await dialog.getByText("Done").tap();
    await page.reload();
    await expect(page.locator(".focusStrip")).toContainText("Continue");
    const before = (await db.dashboard(owner, "demo@example.org")).focus[today];
    expect(Object.keys(before)).toEqual(["matching"]);
    await page.locator(".focusStrip").tap();
    await dialog.locator('[data-test="reaction"]').tap();
    await dialog.getByRole("button", { name: "2", exact: true }).tap();
    await dialog.getByText("Start reaction").tap();
    await expect(dialog.locator(".tapZone")).toBeVisible();
    await dialog.getByLabel("Close").tap();
    expect(
      (await db.dashboard(owner, "demo@example.org")).focus[today],
    ).toEqual(before);
    expect(saves).toHaveLength(2);
    const next = await context.newPage();
    await next.goto("/#focus");
    const other = next.getByRole("dialog");
    await expect(other).toContainText("1 of 3 complete");
    await other.getByText("View insights").tap();
    await expect(next.getByLabel("Focus result")).toHaveValue("matches");
    await expect(next.locator(".focusInsights")).toContainText(
      "1 paired check",
    );
    await next.close();
    await page.locator(".focusStrip").tap();
    await rows.getByRole("button", { name: /Symbol matches/ }).tap();
    await expect(page.getByLabel("Primary metric")).toHaveValue("matches");
    await noOverflow(page);
  });
});

test("memory can be first, with fresh ratings on a later visit and an independent interrupted reaction test", async ({
  page,
}) => {
  const today = await setHour(9);
  const read = async () =>
    (await db.dashboard(owner, "demo@example.org")).focus[today];
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#focus");
  const dialog = page.getByRole("dialog");
  await dialog.locator('[data-test="memory"]').click();
  await dialog.getByRole("button", { name: "4", exact: true }).click();
  const start = Date.now();
  await page.clock.install({ time: start });
  await page.clock.pauseAt(start + 1200);
  await completeMemory(page);
  await page.clock.resume();
  await expect(dialog).toContainText("1 of 3 complete");
  await expect(dialog.locator(".focusRows")).toContainText("7 digits");
  await expect(dialog.locator(".focusRows")).toContainText("62.5%");
  const before = await read();
  expect(Object.keys(before)).toEqual(["memory"]);
  expect(before.memory).toMatchObject({ span: 7, correct: 5, alertness: 4 });
  await dialog.locator('[data-test="reaction"]').click();
  await expect(dialog.getByText("Start reaction")).toBeEnabled();
  await dialog.getByText("All tests").click();
  await page.reload();
  await dialog.locator('[data-test="reaction"]').click();
  await expect(dialog.getByText("Start reaction")).toBeDisabled();
  await dialog.getByRole("button", { name: "2", exact: true }).click();
  await page.clock.pauseAt(
    new Date((await page.evaluate(() => Date.now())) + 1500),
  );
  const startReaction = async () => {
    await dialog
      .getByText("Start reaction")
      .evaluate((el: HTMLButtonElement) => el.click());
    await expect(dialog.locator(".tapZone")).toBeVisible();
  };
  await startReaction();
  await page.keyboard.press("Space");
  await expect(dialog.locator(".tapZone")).toHaveText("Too soon");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(dialog.getByRole("alert")).toContainText("interrupted");
  expect(await read()).toEqual(before);
  await startReaction();
  await completeReaction(page);
  await page.clock.resume();
  await expect(dialog).toContainText("2 of 3 complete");
  const after = await read();
  expect(after.memory).toEqual(before.memory);
  expect(after.reaction).toMatchObject({
    input: "keyboard",
    alertness: 2,
    early: 0,
    missed: 0,
  });
  expect(after.matching).toBeUndefined();
  await expect(dialog.locator(".focusRows")).toContainText("4/5");
  await dialog.locator('[data-test="reaction"]').click();
  await expect(dialog).toContainText("replaces only this test");
  await dialog.getByText("All tests").click();
  await dialog.locator('[data-test="reaction"]').click();
  await dialog.getByText("Start redo").click();
  await dialog.getByLabel("Close").click();
  await page.locator(".focusStrip").click();
  expect(await read()).toEqual(after);
  await dialog
    .locator(".focusRows")
    .getByRole("button", { name: /Reaction time/ })
    .click();
  await expect(page.getByLabel("Primary metric")).toHaveValue("reaction");
  await page.goto("/#focus");
  await dialog.getByText("How to read this").click();
  await dialog.getByRole("button", { name: "Remove Working memory" }).click();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(await read()).toEqual(after);
  await dialog.getByText("How to read this").click();
  await dialog.getByRole("button", { name: "Remove Working memory" }).click();
  await dialog.getByText("Remove result", { exact: true }).click();
  await expect(dialog).toContainText("1 of 3 complete");
  expect(await read()).toEqual({ reaction: after.reaction });
  await db.saveFocus(owner, today, matched);
  await page.reload();
  await dialog.getByText("How to read this").click();
  await dialog.getByText("Remove this check").click();
  await dialog.getByRole("button", { name: "Remove check" }).click();
  await expect(page.locator(".focusStrip")).toContainText("Choose a test");
  expect((await db.dashboard(owner, "demo@example.org")).focus).toEqual({});
});

test("all dates includes the first focus check without any connected source", async ({
  page,
}) => {
  const today = dayAt(new Date(), "America/New_York");
  await db.transaction(owner, async (sql) => {
    await sql`insert into health.focus_checks(day,test,input,alertness,reaction,taps,slow,missed,early)
    select ${today}::date - i, 'reaction','touch', 5-3*(i%2), 280+20*(i%2), 53, 2, 1, 0 from generate_series(0,9) i`;
  });
  await page.goto("/#insights");
  const comparison = page.locator(".focusInsights");
  await expect(page.getByLabel("Focus result")).toHaveValue("slowRate");
  await page.getByLabel("Focus result").selectOption("reaction");
  await expect(comparison).toContainText("20 ms faster");
  await page.getByRole("button", { name: "7D" }).click();
  await expect(comparison).toContainText("7 paired checks");
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(comparison).toContainText("20 ms faster");
});

test("memory charts and work comparisons exclude older checks with no memory score", async ({
  page,
}) => {
  const today = dayAt(new Date(), "America/New_York");
  await db.transaction(owner, async (sql) => {
    await sql`insert into health.focus_checks(day,test,recorded,input,alertness,digit_span,recall_correct)
      select d,'memory',(d + time '09:30') at time zone 'America/New_York','touch',5-3*(i%2),
        7-3*(i%2),5-3*(i%2)
      from (select ${today}::date - i as d,i from generate_series(0,19) i) history`;
    await sql`insert into health.focus_checks(day,test,recorded,input,alertness,matches,errors)
      select d,'matching',(d + time '17:30') at time zone 'America/New_York','keyboard',3,40,1
      from (select ${today}::date - i as d,i from generate_series(0,23) i) history`;
    await sql`insert into health.work_ratings(day,recorded,score)
      select d, (d + time '16:30') at time zone 'America/New_York',5-3*(i%2)
      from (select ${today}::date - i as d,i from generate_series(0,23) i) history`;
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#focus");
  const modal = page.getByRole("dialog");
  await expect(modal.locator(".focusRows")).toContainText("7 digits");
  await modal.getByRole("button", { name: /Digit span/ }).click();
  await expect(page.getByLabel("Primary metric")).toHaveValue("digitSpan");
  await page.getByRole("button", { name: "Overlay metric" }).click();
  await page.getByLabel("Comparison metric").selectOption("recallAccuracy");
  const chart = page.getByLabel("Explore chart by date");
  await expect(chart).toHaveAttribute(
    "aria-valuetext",
    /Digit span 7 digits, Recall accuracy 62\.5%/,
  );
  await expect(page.locator(".plot svg g text")).toHaveText([
    "0",
    "3",
    "6",
    "9",
    "0",
    "25",
    "50",
    "75",
    "100",
  ]);
  await chart.press("Home");
  await expect(chart).toHaveAttribute(
    "aria-valuetext",
    /Digit span —, Recall accuracy —/,
  );
  await page.getByRole("link", { name: "Insights" }).click();
  await page.getByLabel("Focus result").selectOption("digitSpan");
  await expect(page.locator(".focusInsights")).toContainText("3 digits longer");
  await page.getByLabel("Focus result").selectOption("recallAccuracy");
  await expect(page.locator(".focusInsights")).toContainText("37.5 pp higher");
  await page.locator(".workInsights summary").click();
  const memory = page
    .locator(".workInsights li")
    .filter({ hasText: "Longer digit span" });
  await expect(memory).toContainText("5.0/5 on 10 days");
  await expect(memory).toContainText("2.0/5 on 10 other days");
  await page.getByRole("button", { name: "7D" }).click();
  await expect(page.locator(".focusInsights")).toContainText("7 paired checks");
  await noOverflow(page);
});

test("focus compares paired sleep and next-day workout results and clears independently", async ({
  page,
}) => {
  await populate();
  await mockRing(page);
  const today = dayAt(new Date(), "America/New_York");
  await db.transaction(owner, async (sql) => {
    await sql`insert into health.focus_checks(day,test,input,alertness,reaction,taps,slow,missed,early)
    select ${today}::date - i,'reaction', case when i=30 then 'mouse' else 'touch' end, 1+i%5, 255+i, 53, 2, 1, 0 from generate_series(0,30) i`;
    await sql`insert into health.focus_checks(day,test,input,alertness,matches,errors)
    select ${today}::date - i,'matching','keyboard', 1+i%5, 40+i, 1 from generate_series(0,30) i`;
  });
  await page.setViewportSize({ width: 320, height: 650 });
  await page.goto("/#focus");
  await expect(
    page.getByRole("dialog").getByTitle("29 previous tests").first(),
  ).toBeVisible();
  await expect(
    page.getByRole("dialog").getByTitle("30 previous tests").first(),
  ).toBeVisible();
  await page.getByText("View insights").click();
  await expect(page.locator(".focusDifference")).toContainText("longer sleep");
  await page.getByLabel("Focus result").selectOption("matches");
  await page.getByLabel("Focus factor").selectOption("hrv");
  await expect(page.locator(".focusDifference")).toContainText("HRV");
  await page.getByLabel("Health outcome").selectOption("reaction");
  await expect(page.locator(".compare")).toContainText("Next day");
  // One of the 31 checks follows a day with no workout coverage.
  await expect(page.locator(".compare")).toContainText("30 paired days");
  await noOverflow(page);
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByText("Clear focus history").click();
  await page.getByRole("button", { name: "Clear all checks" }).click();
  await expect(page.getByText("Clear focus history")).toHaveCount(0);
  const data = await db.dashboard(owner, "demo@example.org");
  expect(data.focus).toEqual({});
  expect(data.workouts.length).toBeGreaterThan(0);
});

test("a phone can save one-tap moods, undo and add independent context and a PHQ-2", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const today = dayAt(new Date(), "America/New_York");
  await page.goto("/");
  const dialog = page.getByRole("dialog");
  const quick = page.getByRole("region", { name: "Mood check-in" });
  const choice = (name: string) =>
    quick.getByRole("button", { name, exact: true });
  await choice("Good").click();
  await expect(quick.getByRole("status")).toHaveText("Saved");
  await expect(choice("Good")).toHaveAttribute("aria-pressed", "true");
  await expect(dialog).toHaveCount(0);
  expect(
    (await db.dashboard(owner, "test@example.org")).journal?.[today].entry,
  ).toEqual({ mood: 4 });
  await choice("Undo").click();
  await expect(quick.getByRole("status")).toHaveText("Tap once to save");
  expect((await db.dashboard(owner, "test@example.org")).journal).toEqual({});
  await choice("Okay").click();
  await expect(quick.getByRole("status")).toHaveText("Saved");
  await page.reload();
  await expect(choice("Okay")).toHaveAttribute("aria-pressed", "true");
  await quick.getByRole("link", { name: "Mood history" }).click();
  await expect(page.locator(".moodMean")).toContainText("3/5");
  const calendar = page.getByRole("group", { name: "Last four weeks" });
  const cells = calendar.getByRole("button");
  await expect(cells).toHaveCount(28);
  await expect(cells.last()).toHaveAccessibleName(/Okay$/);
  await cells.nth(26).click();
  await expect(quick.getByRole("status")).toHaveText("Tap once to save");
  await choice("Low").click();
  await expect(cells.nth(26)).toHaveAccessibleName(/Low$/);
  await choice("Undo").click();
  await expect(cells.nth(26)).toHaveAccessibleName(/no mood logged$/);
  await cells.last().click();
  await expect(choice("Okay")).toHaveAttribute("aria-pressed", "true");
  await choice("Window, wave or note").click();
  await dialog.getByRole("button", { name: /Both/ }).click();
  await dialog.getByRole("button", { name: /Impact, symptoms/ }).click();
  await dialog.getByRole("button", { name: "0 · None" }).click();
  await dialog.getByRole("button", { name: "Dizziness" }).click();
  await dialog.getByLabel("Medication event").selectOption("change");
  await dialog.getByLabel("Note", { exact: true }).fill("Test log");
  await dialog.getByRole("button", { name: "Save details" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".journalDetail")).toContainText("Both");
  await expect(page.locator(".journalDetail")).toContainText("Impact · None");
  await expect(page.locator(".journalDetail")).toContainText("Test log");
  await expect(page.locator(".journalCaption")).toContainText("1 of 28 days");
  await page.getByRole("button", { name: "1Y", exact: true }).click();
  await expect(page.locator(".journalCaption")).toContainText("1 of 365 days");
  await noOverflow(page);
  await page.getByRole("button", { name: "Take optional check" }).click();
  await expect(
    dialog.getByRole("button", { name: "Save PHQ-2" }),
  ).toBeDisabled();
  await dialog.getByRole("radio", { name: "Several days" }).first().check();
  await dialog
    .getByRole("radio", { name: "More than half the days" })
    .last()
    .check();
  await dialog.getByRole("button", { name: "Save PHQ-2" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".screenScore")).toContainText("3/6");
  await expect(page.getByText(/discuss your symptoms/)).toBeVisible();
  await page.reload();
  await expect(page.locator(".journalDetail")).toContainText("Test log");
  await page.getByRole("button", { name: "Both · Edit" }).click();
  await dialog
    .getByRole("button", { name: "Delete this day’s mood and details" })
    .click();
  await dialog.getByRole("button", { name: "Yes, delete" }).click();
  await expect(dialog).toHaveCount(0);
  const saved = await db.dashboard(owner, "test@example.org");
  expect(saved.journal?.[today].entry).toEqual({ phq: [1, 2] });
  await page.getByRole("button", { name: "Journal data" }).click();
  await dialog
    .getByRole("button", { name: "Delete all journal entries" })
    .click();
  await dialog.getByRole("button", { name: "Yes, delete" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".screenScore")).toHaveCount(0);
  await expect(page.locator(".moodMean")).toHaveCount(0);
});

test("rapid changes keep the final choice, recover from a lost connection and preserve yesterday", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 650 });
  const today = dayAt(new Date(), "America/New_York");
  const past = shift(today, -1);
  await db.saveJournal(owner, today, { pattern: "wave", note: "a saved note" });
  let fail = false;
  await page.route("**/api/dashboard", async (route) => {
    if (
      route.request().method() === "POST" &&
      route.request().postDataJSON()?.op === "journal"
    ) {
      if (fail) return route.abort("failed");
      const result = await route.fetch();
      await new Promise((resolve) => setTimeout(resolve, 350));
      return route.fulfill({ response: result });
    }
    return route.continue();
  });
  await page.goto("/");
  const card = page.getByRole("region", { name: "Mood check-in" });
  const button = (name: string) =>
    card.getByRole("button", { name, exact: true });
  await button("Very low").click();
  await button("Okay").click();
  await button("Very good").click();
  await expect(button("Very good")).toHaveAttribute("aria-pressed", "true");
  await expect(card.getByRole("status")).toHaveText("Saved");
  expect(
    (await db.dashboard(owner, "test@example.org")).journal?.[today].entry,
  ).toEqual({ pattern: "wave", note: "a saved note", mood: 5 });
  await noOverflow(page);
  fail = true;
  await button("Low").click();
  await expect(card.getByRole("alert")).toContainText("Couldn’t confirm");
  await expect(button("Very good")).toHaveAttribute("aria-pressed", "true");
  fail = false;
  await button("Low").click();
  await expect(card.getByRole("status")).toHaveText("Saved");
  await page.getByRole("button", { name: "Previous day" }).click();
  await button("Good").click();
  await expect(card.getByRole("status")).toHaveText("Saved");
  const history = (await db.dashboard(owner, "test@example.org")).journal;
  expect(history?.[today].entry.mood).toBe(2);
  expect(history?.[past].entry.mood).toBe(4);
});

test("journal rejects future dates, stale edits and unrequested overwrites", async () => {
  const today = dayAt(new Date(), "America/New_York");
  const past = shift(today, -2);
  const row = async () =>
    (await db.dashboard(owner, "test@example.org")).journal?.[past];
  await expect(
    db.saveJournal(owner, shift(today, 1), { pattern: "window" }),
  ).rejects.toThrow();
  await expect(db.saveJournal(owner, past, { phq: [0, 1] })).rejects.toThrow();
  await db.saveJournal(owner, past, { pattern: "wave" });
  const revision = (await row())?.revision;
  await expect(
    db.saveJournal(owner, past, { pattern: "window" }),
  ).rejects.toThrow();
  await db.saveJournal(owner, past, { pattern: "mixed" }, revision);
  await expect(db.saveJournal(owner, past, null, revision)).rejects.toThrow();
  await expect(db.clearJournal(owner, [revision ?? ""])).rejects.toThrow();
  expect((await row())?.entry.pattern).toBe("mixed");
});

test("Hevy CSV imports on mobile are repeatable and cannot replace a connected account", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const csv =
    'title,start_time,end_time,description,exercise_title,exercise_notes,set_index,set_type,weight_kg,reps,distance_km,duration_seconds\nDay,"8 Mar 2026, 13:20","8 Mar 2026, 14:10",private detail,Press,private note,0,normal,20,10,,';
  await page.goto("/#settings");
  const hevy = page.locator(".sourceSettings").filter({ hasText: "Hevy" });
  await hevy.getByRole("button", { name: "Connect", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Import CSV instead" }).click();
  for (const round of [1, 2]) {
    if (round === 2)
      await hevy.getByRole("button", { name: "Update import" }).click();
    await dialog.getByLabel("Hevy workout CSV").setInputFiles({
      name: "workouts.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csv),
    });
    await expect(dialog).toContainText("1 workout");
    if (round === 2) await dialog.getByRole("checkbox").check();
    const request = page.waitForRequest(
      (req) => req.method() === "POST" && req.postDataJSON()?.op === "hevyFile",
    );
    await dialog.getByRole("button", { name: "Import workouts" }).click();
    expect((await request).postData()).not.toContain("private");
    await expect(dialog).toHaveCount(0);
    if (round === 1) await sourceSummary(page, "Hevy").click();
    await expect(hevy.getByText(/File imported/)).toBeVisible();
    const data = await db.dashboard(owner, "test@example.org");
    expect(data.workouts).toHaveLength(1);
    expect(data.sources.hevy?.connected).toBe(false);
    expect(data.workouts[0].volume).toBe(200);
  }
  await noOverflow(page);
  const secret = seal(owner, "hevy", "test");
  await db.saveWorkouts(
    owner,
    [],
    secret,
    await db.revision(owner, "hevy"),
    new Date(),
  );
  await expect(
    db.saveWorkouts(
      owner,
      [],
      null,
      await db.revision(owner, "hevy"),
      new Date(),
    ),
  ).rejects.toThrow();
  expect(
    (await db.dashboard(owner, "test@example.org")).sources.hevy?.connected,
  ).toBe(true);
});

test("everyday settings hide setup controls and only the owner can open the separate link tool", async ({
  page,
}) => {
  const view = await db.dashboard(owner, "owner@example.org");
  let member = false;
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route("**/api/dashboard", async (route) => {
    if (route.request().method() !== "GET") return route.abort();
    return route.fulfill({
      json: {
        ...view,
        member,
        canInvite: !member,
        secureSetup: true,
        passkey: true,
        viewTag: member ? "guest" : "owner",
      },
    });
  });
  await page.route("**/api/passkey", (route) =>
    route.fulfill({ json: { recent: false, key: null } }),
  );
  await page.goto("/#settings");
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  const sourceTitles = page.locator(".sourceSettings .sourceTitle");
  const integrations = [/^Oura Ring/, /^Hevy/, /^HabitKit/];
  await expect(sourceTitles).toHaveText(integrations);
  const add = page.getByRole("button", { name: /Add a passkey/ });
  await add.click();
  const confirm = page.getByRole("link", { name: "Confirm with Google" });
  await expect(confirm).toHaveAttribute("href", "/auth/login?next=passkey");
  await noOverflow(page);
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(page.getByText(/invitation|setup link|send email/i)).toHaveCount(
    0,
  );
  await expect(page.locator('a[href^="mailto:"]')).toHaveCount(0);
  await page.goto("/#invite");
  const create = page.getByRole("button", { name: "Create setup link" });
  await expect(create).toBeDisabled();
  await page.getByLabel("Email address").fill("new@example.org");
  await expect(create).toBeEnabled();
  await noOverflow(page);
  member = true;
  await page.reload();
  await expect(
    page.getByRole("region", { name: "Mood check-in" }),
  ).toBeVisible();
  await expect(create).toHaveCount(0);
  await expect(page.getByLabel("Email address")).toHaveCount(0);
  await page.goto("/#settings");
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await expect(sourceTitles).toHaveText(integrations);
  await expect(add).toHaveCount(0);
});

test("mobile invitations keep the private link out of the address bar and open privacy separately", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route("**/api/dashboard", (route) =>
    route.fulfill({ status: 401, json: { passkey: true, error: "Sign in." } }),
  );
  await page.goto("/#join=" + "x".repeat(43));
  const form = page.locator("form.enrolling");
  await expect(
    form.getByRole("button", { name: "Create my passkey" }),
  ).toBeVisible();
  await expect(page).toHaveURL(origin + "/");
  await expect(form.getByRole("textbox")).toHaveCount(1);
  await expect(form).toContainText("admin can access saved data");
  await noOverflow(page);
  await form.getByLabel("Email address").fill("invitee@example.org");
  const privacy = page.waitForEvent("popup");
  await form.getByRole("link", { name: "Details" }).click();
  const policy = await privacy;
  await expect(policy).toHaveURL(origin + "/privacy");
  await policy.close();
  await expect(form.getByLabel("Email address")).toHaveValue(
    "invitee@example.org",
  );
  await form.getByRole("link", { name: "Back to sign in" }).click();
  await expect(
    page.getByRole("button", { name: "Continue with a passkey" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Continue with Google" }),
  ).toBeVisible();
});

test("Google linking gives mobile users a clear choice and a way back", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.route("**/api/dashboard", (route) =>
    route.fulfill({
      status: 401,
      json: { passkey: true, error: "Sign in." },
    }),
  );
  await page.route("**/api/passkey", (route) => {
    expect(route.request().postDataJSON()).toEqual({ op: "linkGoogle" });
    return route.fulfill({ status: 403, json: { error: "Expired." } });
  });
  await page.goto("/#link-google");
  await expect(page.getByText("Link Google sign-in?")).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await page.getByRole("button", { name: "Confirm with passkey" }).click();
  const feedback = page.getByRole("main").getByRole("alert");
  await expect(feedback).toContainText("Start again with Google");
  await noOverflow(page);
  await page.getByRole("link", { name: "Back to sign in" }).click();
  await expect(
    page.getByRole("button", { name: "Continue with a passkey" }),
  ).toBeVisible();
  await page.goto("/?denied=account");
  await expect(feedback).toContainText("Try your passkey");
  await noOverflow(page);
});

test("owner passkey setup leaves the password manager visible and clickable", async ({
  page,
}) => {
  const view = await db.dashboard(owner, "owner@example.org");
  await page.route("**/api/dashboard", (route) =>
    route.fulfill({
      json: { ...view, secureSetup: true, passkey: true, viewTag: "owner" },
    }),
  );
  await page.route("**/api/passkey", (route) => {
    const { op } = route.request().postDataJSON();
    if (op === "status")
      return route.fulfill({ json: { recent: true, key: null } });
    if (op === "add")
      return route.fulfill({
        json: {
          rp: { name: "Baseline" },
          user: {
            id: "ZGVtbw",
            name: "owner@example.org",
            displayName: "Owner",
          },
          challenge: "c3ludGhldGlj",
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        },
      });
    return route.abort();
  });
  // An extension injects its controls into the page. A modal dialog makes
  // them inert even at the highest z-index. Check at the instant of handoff.
  await page.addInitScript(() => {
    Object.defineProperty(navigator.credentials, "create", {
      value: () =>
        new Promise((_, reject) => {
          const prompt = document.createElement("button");
          prompt.textContent = "Cancel in password manager";
          prompt.style.cssText =
            "position:fixed;top:12px;right:12px;z-index:2147483647;padding:15px;background:white;color:black";
          prompt.onclick = () => {
            prompt.remove();
            reject(new DOMException("Cancelled", "NotAllowedError"));
          };
          document.body.append(prompt);
          const { x, y } = prompt.getBoundingClientRect();
          prompt.dataset.blocked = String(
            document.elementFromPoint(x + 8, y + 8) !== prompt,
          );
        }),
    });
  });
  await page.goto("/#settings/passkey");
  const create = page.getByRole("button", {
    name: "Create passkey",
    exact: true,
  });
  const manager = page.getByText("Cancel in password manager");
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 812 });
    await create.click();
    await expect(manager).toBeVisible();
    expect(await manager.getAttribute("data-blocked")).toBe("false");
    await expect(page.locator("dialog:modal")).toHaveCount(0);
    const waiting = page.getByRole("button", { name: /Waiting for passkey/ });
    await expect(waiting).toBeDisabled();
    await expect(waiting).toBeInViewport();
    await noOverflow(page);
    await manager.click({ timeout: 2000 });
    await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(
      "Setup cancelled.",
    );
    await expect(create).toBeEnabled();
  }
});

test("individual Oura activities on mobile and desktop link to trends and next-morning comparisons", async ({
  page,
}) => {
  await populate();
  const revision = await db.revision(owner, "oura");
  const today = dayAt(new Date(), "America/New_York");
  const { ring } = sample();
  const activities = Object.entries(ring)
    .filter(([, row]) => row.ringWorkouts)
    .map(([day], i) => ({
      day,
      sport: i % 2 ? "Running" : "Strength training",
      time: "15:30",
      elapsed: 2710,
      effort: "moderate",
      meters: i % 2 ? 6230 : undefined,
      kcal: 345,
      source: "Auto-detected",
    }));
  await page.route("**/api/dashboard", async (r) => {
    const req = r.request();
    if (req.method() !== "POST" || req.postDataJSON().op !== "oura")
      return r.continue();
    await r.fulfill({
      json: {
        ring,
        activities,
        loaded: ["Workouts"],
        stressAvailable: true,
        revision,
        from: shift(today, -119),
        full: true,
        synced: new Date().toISOString(),
      },
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const feed = page.getByRole("region", { name: "Oura activities" });
  await expect(feed.locator("summary")).toHaveCount(3);
  await page.getByRole("button", { name: "Previous day" }).click();
  await expect(page.getByRole("region", { name: "Mood check-in" })).toHaveCount(
    1,
  );
  await expect(feed).toHaveCount(1);
  await feed.locator("summary").first().click();
  await expect(
    feed.getByText("Moderate · 345 kcal · Auto-detected").first(),
  ).toBeVisible();
  for (const width of [390, 320, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await noOverflow(page);
  }
  await feed.getByLabel("Activity type").selectOption("Running");
  await expect(feed.locator("summary").first()).toContainText("Running");
  await feed.getByRole("button", { name: "Show more" }).click();
  await expect(feed.locator("summary")).toHaveCount(13);
  await feed.locator("summary").first().click();
  await feed.getByRole("button", { name: "View trend" }).first().click();
  await expect(page.getByLabel("Primary metric")).toHaveValue(
    "activity:Running",
  );
  const measure = page.getByLabel("Primary activity measure");
  const interval = page.getByLabel("Chart interval");
  await expect(interval).toHaveValue("week");
  await measure.selectOption({ label: "Distance" });
  const stats = page.locator(".stats").first();
  await expect(stats).toContainText("Range total");
  await expect(stats).toContainText("km");
  await page.getByRole("button", { name: "Overlay metric" }).click();
  const slider = page.getByRole("slider");
  await slider.focus();
  await expect(slider).toHaveAttribute(
    "aria-valuetext",
    /total over.*average over/,
  );
  await expect(page.locator(".tip")).toContainText("Total");
  await expect(page.locator(".tip")).toContainText("Avg");
  await page.getByRole("button", { name: "Swap axes" }).click();
  await expect(page.getByLabel("Comparison activity measure")).toHaveValue(
    "activity:Running:meters",
  );
  await page
    .getByLabel("Primary metric")
    .selectOption("activity:Strength training");
  await measure.selectOption({ label: "Time" });
  await expect(measure.locator("option")).toHaveCount(2);
  await expect(stats).toContainText("Strength training · Time");
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await noOverflow(page);
  }
  await page.getByRole("button", { name: "7D" }).click();
  await expect(interval).toHaveCount(0);
  await expect(slider).toHaveAttribute("max", "6");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "Insights" }).click();
  await page.getByLabel("Activity or habit").selectOption("activity:Running");
  await page.getByLabel("Health outcome").selectOption("hrv");
  await expect(page.locator(".compare")).toContainText("No running logged");
  await expect(page.locator(".compare")).toContainText("Next morning");
  await noOverflow(page);
});

test("mood patterns compare rated days only and withhold differences for sparse ranges", async ({
  page,
}) => {
  const today = dayAt(new Date(), "America/New_York");
  const data = sample();
  data.workouts = [];
  data.habits = [];
  data.sources = {};
  data.ring = {};
  data.journal = {};
  for (let i = 1; i <= 24; i++) {
    const day = shift(today, -i);
    data.ring[day] = {
      sleep: i % 2 ? 480 : 420,
      steps: 3400,
      nonWear: 20,
      ringWorkouts: i % 2 ? undefined : 2,
    };
    data.journal[day] = {
      revision: "test",
      recorded: day,
      entry: { mood: i % 2 ? 4 : 2 },
    };
  }
  // Today's entry and a missing pair must not change the sleep split.
  data.ring[today] = { sleep: 200 };
  data.journal[today] = {
    revision: "test",
    recorded: today,
    entry: { mood: 5 },
  };
  data.journal[shift(today, -25)] = {
    revision: "test",
    recorded: today,
    entry: { mood: 1 },
  };
  await page.route("**/api/dashboard", (r) => r.fulfill({ json: data }));
  await page.goto("/#insights");
  const panel = page.getByRole("region", { name: "Mood patterns" });
  await expect(panel).toContainText("+2 pts");
  await expect(panel).toContainText("7h 30m or more");
  await expect(panel.locator(".bars .row").first()).toContainText("12 days");
  await expect(panel.locator(".bar")).toHaveCount(2);
  await panel.getByText("How mood is compared").click();
  await expect(panel).toContainText(
    "24 paired · 65 without mood · 1 without sleep data",
  );
  await panel.getByRole("button", { name: "Workouts" }).click();
  await expect(panel).toContainText("−2 pts");
  await expect(panel.locator(".bars .row").first()).toContainText(
    "Workout logged · 12 days",
  );
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await noOverflow(page);
  }
  await page.getByRole("button", { name: "7D" }).click();
  await expect(panel).toContainText("7 paired days");
  await expect(panel).toContainText("5 days in each group");
  await expect(panel.locator("strong, .bar")).toHaveCount(0);
  await noOverflow(page);
  for (const row of Object.values(data.ring)) delete row.ringWorkouts;
  await page.reload();
  await expect(panel).toContainText("+2 pts");
  await expect(panel.getByRole("button", { name: "Workouts" })).toHaveCount(0);
  data.journal = {};
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Insights", exact: true }),
  ).toBeVisible();
  await expect(panel).toHaveCount(0);
});

test("a missed distance stays visible as a gap in the plot, summary and daily table", async ({
  page,
}) => {
  const today = dayAt(new Date(), "America/New_York");
  const data = sample();
  data.workouts = [];
  data.habits = [];
  data.ring = {
    [shift(today, -11)]: { ringWorkouts: 1 },
    [today]: { ringWorkouts: 1 },
  };
  data.sources = {
    oura: {
      connected: false,
      revision: "test",
      synced: new Date().toISOString(),
      loaded: ["Workouts"],
      activities: [
        { day: shift(today, -11), sport: "Running", meters: 2400 },
        { day: today, sport: "Running" },
      ],
    },
  };
  await page.route("**/api/dashboard", (r) => r.fulfill({ json: data }));
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/#trends");
  await page.getByLabel("Primary metric").selectOption("activity:Running");
  await page
    .getByLabel("Primary activity measure")
    .selectOption({ label: "Distance" });
  await expect(page.locator(".stats")).toContainText("2.4 km");
  await page.getByRole("button", { name: "7D" }).click();
  await expect(page.locator(".chartBlank")).toHaveText(
    "Distance missing for 1 session",
  );
  await expect(page.locator(".stats strong")).toHaveText(["—", "—", "—"]);
  await page.getByText("Daily values", { exact: true }).click();
  await expect(page.locator(".tablePanel tbody tr").first()).toContainText(
    "Distance missing for 1 session",
  );
  await noOverflow(page);
  await page
    .getByLabel("Primary activity measure")
    .selectOption({ label: "Sessions" });
  await expect(page.locator(".stats")).toContainText("1 session");
  await expect(page.locator(".chartBlank")).toHaveCount(0);
});

test("Overview keeps both check-ins visible with different starting orders", async ({
  page,
}) => {
  await db.transaction(owner, async (sql) => {
    await sql`insert into health.preferences(zone,weight,mood_first) values ('UTC','lb',false)`;
  });
  const view = await db.dashboard(owner, "owner@example.org");
  expect(view.settings).toEqual({ zone: "UTC", weight: "lb" });
  let member = false;
  await page.route("**/api/dashboard", (route) => {
    if (route.request().method() !== "GET") return route.abort();
    return route.fulfill({ json: { ...view, member } });
  });
  for (const isMember of [false, true]) {
    member = isMember;
    await page.setViewportSize({ width: isMember ? 320 : 1280, height: 800 });
    await page.goto("/");
    const mood = page.getByRole("region", { name: "Mood check-in" });
    await expect(mood).toBeInViewport();
    await expect(
      mood
        .getByRole("group", { name: "Overall mood for the day" })
        .getByRole("button"),
    ).toHaveCount(5);
    await expect(
      page.locator(".overviewStack > :first-child"),
    ).toHaveAccessibleName(member ? "Mood check-in" : "Daily focus and work");
    await page.getByRole("button", { name: /Daily focus/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.locator(".testList button")).toHaveCount(3);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await noOverflow(page);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: /Time zone/ }).click();
    await expect(dialog.getByLabel("Weight unit")).toHaveValue("lb");
    await expect(
      page.getByRole("checkbox", { name: /one-tap mood/ }),
    ).toHaveCount(0);
  }
  expect((await db.dashboard(owner, "owner@example.org")).journal).toEqual({});
});

test("Arrange overview saves across devices, can be cancelled or reset, and keeps other accounts separate", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const profile = {
    zone: "UTC",
    weight: "lb",
    heightCm: 174,
    weightKg: 71,
  } as const;
  await db.saveSettings(owner, profile);
  const other = "another-account";
  const first = page.locator(".overviewStack > :first-child");
  const arrange = page.getByRole("button", { name: "Arrange overview" });
  const dialog = page.getByRole("dialog", { name: "Arrange overview" });
  const up = dialog.getByRole("button", { name: "Move Mood up" });
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  await page.goto("/");
  await arrange.click();
  await expect(save).toBeDisabled();
  await up.click();
  await expect(up).toBeDisabled();
  await noOverflow(page);
  await page.keyboard.press("Escape");
  await expect(first).toHaveAccessibleName("Daily focus and work");

  await arrange.click();
  await up.press("Enter");
  let fail = true;
  await page.route("**/api/dashboard", (route) => {
    const req = route.request();
    if (
      fail &&
      req.method() === "POST" &&
      req.postDataJSON().op === "overviewOrder"
    ) {
      fail = false;
      return route.abort();
    }
    return route.continue();
  });
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("Unable to connect");
  await expect(up).toBeDisabled();
  await save.click();
  await expect(first).toHaveAccessibleName("Mood check-in");
  const order = overviewOrder(true);
  expect((await db.dashboard(owner, "owner@example.org")).settings).toEqual({
    ...profile,
    overviewOrder: order,
  });
  expect(
    (await db.dashboard(other, "other@example.org")).settings.overviewOrder,
  ).toBeUndefined();

  await db.saveSettings(owner, { ...profile, weight: "kg" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.reload();
  await expect(first).toHaveAccessibleName("Mood check-in");
  await arrange.click();
  await dialog.getByRole("button", { name: "Reset order" }).click();
  await save.click();
  await expect(first).toHaveAccessibleName("Daily focus and work");
  const data = (await (await request.get("/api/dashboard")).json()).settings;
  expect(data).toEqual({
    ...profile,
    weight: "kg",
    overviewOrder: overviewOrder(),
  });
});

test("Arrange overview supports dragging past multiple sections with missing sources", async ({
  page,
}) => {
  await populate();
  await mockRing(page);
  await page.goto("/");
  await expect(page.locator(".scores")).toBeVisible();
  await page.getByRole("button", { name: "Arrange overview" }).click();
  const dialog = page.getByRole("dialog", { name: "Arrange overview" });
  const items = dialog.getByRole("listitem");
  const grip = items.filter({ hasText: "Mood" }).locator(".arrangeGrip");
  const target = items.filter({ hasText: "Oura scores" });
  await grip.dragTo(target, { targetPosition: { x: 22, y: 22 } });
  await expect(items.nth(2)).toHaveText("Mood");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".scores")).toBeVisible();
  await expect(
    page.locator(".overviewStack > :nth-child(3)"),
  ).toHaveAccessibleName("Mood check-in");
  const { settings } = await db.dashboard(owner, "owner@example.org");
  expect(settings.overviewOrder).toEqual([
    "brief",
    "focus",
    "mood",
    "pulse",
    "scores",
    "training",
    "metrics",
    "activities",
    "trend",
  ]);
});

test("Overview rejects invalid orders and cannot be used to edit another account", async ({
  request,
}) => {
  const order = overviewOrder();
  for (const body of [
    { order: order.slice(1) },
    { order: ["unknown", ...order.slice(1)] },
    { order: ["mood", ...order.slice(1)] },
    { order, owner: "another-account" },
  ]) {
    const response = await request.post("/api/dashboard", {
      headers: { origin },
      data: { op: "overviewOrder", ...body },
    });
    expect(response.status()).toBe(400);
  }
  expect(
    (await db.dashboard(owner, "owner@example.org")).settings.overviewOrder,
  ).toBeUndefined();
});
test("member phone brief waits for consent, opens evidence and has no refresh control", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const data = sample();
  for (const s of Object.values(data.sources)) s.connected = false;
  let enabled = false;
  let scope: string | undefined;
  const requests: unknown[] = [];
  await page.route("**/api/dashboard", (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({
        json: {
          ...data,
          member: true,
          viewTag: "fixture",
          dailyBrief: { enabled, available: true, scope },
        },
      });
    const payload = route.request().postDataJSON();
    requests.push(payload);
    if (payload.op === "briefPreference") {
      enabled = payload.enabled;
      scope = payload.scope;
      return route.fulfill({ json: { ok: true } });
    }
    if (payload.op !== "dailyBrief" || !enabled) return route.abort();
    return route.fulfill({
      json: {
        day: dayAt(new Date(), data.settings.zone),
        state: "ready",
        canRefresh: false,
        report: {
          at: new Date().toISOString(),
          headline: "Your weekly training",
          insight: "Your recorded sessions averaged more sets this week.",
          watch: "See how today’s focus compares.",
          evidence: [
            {
              metric: "training",
              label: "Hevy session",
              detail: "Yesterday 40 min · 12 sets logged",
            },
          ],
        },
      },
    });
  });
  await page.goto("/");
  const card = page.getByRole("region", { name: "Today’s brief" });
  await expect(card).toBeInViewport();
  await expect(card.locator(".briefOvernight")).toContainText("Oura");
  await card.getByRole("button", { name: "Enable AI" }).click();
  const dialog = page.getByRole("dialog", { name: "Daily brief" });
  await expect(dialog).toContainText("OpenAI");
  await expect(dialog).toContainText("One brief a day");
  await expect(dialog.getByRole("group")).toHaveCount(0);
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await expect(dialog).toContainText("mood notes");
  await expect(dialog).toContainText("medication changes");
  expect(requests).toEqual([]);
  await dialog.getByRole("button", { name: "Turn on daily brief" }).click();
  await expect(card).toContainText("Your weekly training");
  expect(requests).toEqual([
    { op: "briefPreference", enabled: true, scope: "journal" },
    { op: "dailyBrief", refresh: false },
  ]);
  await card.getByText("See why").click();
  await expect(
    card.getByText("Yesterday 40 min · 12 sets logged"),
  ).toBeVisible();
  await noOverflow(page);
  await expect(
    card.getByRole("button", {
      name: /Refresh brief|Update brief|Generate brief/,
    }),
  ).toHaveCount(0);
  expect(requests.at(-1)).toEqual({ op: "dailyBrief", refresh: false });
  await card.getByRole("button", { name: /Hevy session/ }).click();
  await expect(page.getByLabel("Primary metric")).toHaveValue("training");
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: /Daily brief/ }).click();
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Use all data" }),
  ).toHaveCount(0);
  await expect(dialog).toContainText("Full history");
  await expect(dialog).not.toContainText(
    /OpenAI|API credit|mood notes|Oura readings/,
  );
  await expect(dialog).toContainText("Once a day");
  await dialog
    .getByRole("button", { name: "Turn off and clear brief" })
    .click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(card.getByText("Enable AI")).toBeVisible();
  expect(requests.at(-1)).toEqual({ op: "briefPreference", enabled: false });
  await page.getByLabel("Previous day").click();
  await expect(card).toHaveCount(0);
});

test("a member with a connected ring can switch to a full brief once on a small phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const data = sample();
  const day = dayAt(new Date(), data.settings.zone);
  const revision = crypto.randomUUID();
  data.member = true;
  data.viewTag = "fixture";
  data.sources = { oura: { connected: true, synced: null, revision } };
  const report = {
    at: new Date().toISOString(),
    headline: "Your training this week",
    insight: "Your most recent session was shorter.",
    evidence: [{ label: "Session", metric: "training", detail: "35 min" }],
    sources: ["Hevy"],
  };
  const changes: unknown[] = [];
  let upgraded = false;
  await page.route("**/api/dashboard", (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({
        json: {
          ...data,
          dailyBrief: {
            available: true,
            enabled: true,
            scope: upgraded ? "journal" : "history",
            oura: upgraded,
            ouraRevision: revision,
            saved: { day, report },
          },
        },
      });
    const body = route.request().postDataJSON();
    if (body.op === "oura")
      return route.fulfill({
        json: {
          revision,
          ring: data.ring,
          from: body.from,
          synced: new Date().toISOString(),
        },
      });
    if (body.op === "dailyBrief") {
      expect(body.refresh).toBe(false);
      return route.fulfill({
        json: { day, state: "ready", report, canRefresh: false },
      });
    }
    changes.push(body);
    if (body.op === "briefPreference") upgraded = true;
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/");
  const card = page.getByRole("region", { name: "Today’s brief" });
  const openBrief = card.getByRole("button", { name: "Daily brief settings" });
  const useFull = page
    .getByRole("dialog")
    .getByRole("button", { name: "Use all data" });
  await expect(card).toContainText(report.headline);
  await expect(card).not.toContainText(
    /OpenAI|API credit|mood notes|Oura readings/,
  );
  await openBrief.click();
  await expect(page.getByRole("dialog")).toContainText(
    "Oura readings and mood notes",
  );
  await expect(useFull).toBeVisible();
  await noOverflow(page);
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(card).toContainText(report.headline);
  await expect(useFull).toHaveCount(0);
  expect(changes).toEqual([]);
  await openBrief.click();
  await useFull.click();
  await expect(card).toContainText("Oura joins your next brief.");
  await expect(card).toContainText(report.headline);
  await expect(useFull).toHaveCount(0);
  await page.reload();
  await expect(card).toContainText(report.headline);
  await expect(
    card.getByRole("button", {
      name: /Refresh brief|Use full brief|Update brief/,
    }),
  ).toHaveCount(0);
  await card.getByRole("button", { name: "Daily brief settings" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Full history");
  await expect(dialog).not.toContainText(
    /OpenAI|API credit|mood notes|Oura readings/,
  );
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: /Save changes|Use all data/ }),
  ).toHaveCount(0);
  await noOverflow(page);
  expect(changes).toEqual([
    {
      op: "briefPreference",
      enabled: true,
      scope: "journal",
      oura: true,
      ouraRevision: revision,
    },
  ]);
});

test("a member can refresh an older brief with their ring and refresh again from a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const data = sample();
  const day = dayAt(new Date(), data.settings.zone);
  const revision = crypto.randomUUID();
  data.viewTag = "synthetic";
  data.member = true;
  data.sources = { oura: { connected: true, synced: null, revision } };
  let full = false;
  let generated = 0;
  let finish: (() => void) | undefined;
  const inputs: unknown[] = [];
  const report = () => ({
    at: new Date().toISOString(),
    headline: generated ? "Fresh brief " + generated : "Earlier today",
    insight: "Your most recent session was shorter.",
    evidence: [{ label: "Session", metric: "training", detail: "35 min" }],
    sources: generated ? ["Oura", "Hevy", "Mood"] : ["Hevy", "Mood"],
  });
  await page.route("**/api/dashboard", async (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({
        json: {
          ...data,
          dailyBrief: {
            available: true,
            enabled: true,
            scope: "journal",
            unlimited: true,
            oura: full,
            ouraRevision: revision,
            saved: { day, report: report() },
          },
        },
      });
    const body = route.request().postDataJSON();
    if (body.op === "oura")
      return route.fulfill({
        json: {
          revision,
          ring: data.ring,
          from: body.from,
          synced: new Date().toISOString(),
        },
      });
    if (body.op === "briefPreference") {
      inputs.push(body);
      full = body.oura;
      return route.fulfill({ json: { ok: true } });
    }
    if (body.op !== "dailyBrief") return route.abort();
    if (body.refresh) {
      inputs.push(body);
      if (!generated)
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      generated++;
    }
    return route.fulfill({
      json: { day, state: "ready", canRefresh: true, report: report() },
    });
  });
  await page.goto("/");
  const card = page.getByRole("region", { name: "Today’s brief" });
  const refresh = card.getByRole("button", {
    name: "Refresh brief",
    exact: true,
  });
  const upgrade = page
    .getByRole("dialog")
    .getByRole("button", { name: "Refresh full brief" });
  await expect(card).toContainText("Earlier today");
  await expect(refresh).toBeEnabled();
  expect(inputs).toEqual([]);
  await card.getByRole("button", { name: "Daily brief settings" }).click();
  await upgrade.click();
  await expect.poll(() => !!finish).toBe(true);
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Updating…" }),
  ).toBeDisabled();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("button", { name: "Turn off and clear brief" }),
  ).toBeDisabled();
  finish?.();
  await expect(card).toContainText("Fresh brief 1");
  await expect(upgrade).toHaveCount(0);
  await expect(card.getByText("Oura joins your next brief.")).toHaveCount(0);
  await expect(refresh).toBeEnabled();
  await refresh.click();
  await expect(card).toContainText("Fresh brief 2");
  await page.reload();
  await expect(card).toContainText("Fresh brief 2");
  await refresh.click();
  await expect(card).toContainText("Fresh brief 3");
  expect(inputs).toEqual([
    {
      op: "briefPreference",
      enabled: true,
      scope: "journal",
      oura: true,
      ouraRevision: revision,
    },
    ...Array(3).fill({ op: "dailyBrief", refresh: true }),
  ]);
  await noOverflow(page);
});

test("a member sees a year of local morning comparisons and can only retry a failed AI brief", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const data = sample();
  const day = dayAt(new Date(), data.settings.zone);
  const at = (i: number) => shift(day, -i);
  const ring: typeof data.ring = {};
  data.ring = {};
  data.member = true;
  data.sources = { oura: data.sources.oura };
  data.journal = {};
  data.dailyBrief = { enabled: true, available: true, scope: "history" };
  for (let i = 395; i >= 0; i--) {
    const date = at(i);
    const matched = i % 4 === 0;
    ring[date] = { hrv: matched ? 45 : 70, rhr: matched ? 64 : 51 };
    if (i)
      data.journal[date] = {
        entry: { mood: matched ? 3 : 4 },
        revision: "test",
        recorded: date + "T17:00Z",
      };
  }
  const briefs: unknown[] = [];
  const loads: string[] = [];
  await page.route("**/api/dashboard", (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: data });
    const payload = route.request().postDataJSON();
    if (payload.op === "oura") {
      loads.push(payload.from);
      return route.fulfill({
        json: {
          revision: data.sources.oura?.revision,
          synced: new Date().toISOString(),
          from: payload.from,
          full: false,
          ring,
        },
      });
    }
    if (payload.op !== "dailyBrief") return route.abort();
    briefs.push(payload);
    if (briefs.length === 1)
      return route.fulfill({
        json: { day, state: "failed", canRefresh: true },
      });
    return route.fulfill({
      json: {
        day,
        state: "ready",
        canRefresh: false,
        report: {
          at: new Date().toISOString(),
          sources: ["Mood"],
          headline: "Yesterday’s check-in",
          insight: "Your mood matched your last rating.",
          evidence: [{ label: "Mood", metric: "mood", detail: "Yesterday" }],
        },
      },
    });
  });
  await page.goto("/");
  const card = page.getByRole("region", { name: "Today’s brief" });
  await expect(card.locator(".briefOvernight")).toContainText(
    "On 91 similar days",
  );
  await expect(card.getByRole("button", { name: "Retry" })).toBeVisible();
  expect(loads).toEqual([at(395)]);
  await card.getByRole("button", { name: "Retry" }).click();
  await expect(card.getByText("Yesterday’s check-in")).toBeVisible();
  await expect(
    card.getByRole("button", { name: /Retry|Update brief|Refresh brief/ }),
  ).toHaveCount(0);
  await card.getByRole("button", { name: "See why" }).click();
  const pattern = card.getByRole("region", { name: "Mornings like this" });
  await expect(pattern).toContainText("91 of 365");
  await expect(pattern).toContainText("Mood");
  await expect(
    pattern.getByRole("slider", { name: "Prior 30 mornings" }),
  ).toBeVisible();
  await expect(card.locator(".briefLocal")).toContainText(
    "Oura · On this device",
  );
  await expect(card.locator(".briefSources")).toHaveText("Reviewed · Mood");
  await expect(card.locator(".briefSpark")).toHaveCount(2);
  await noOverflow(page);
  await card.getByRole("button", { name: "Log mood" }).click();
  await expect(
    page.locator(".quickMood .moodFaces button").first(),
  ).toBeFocused();
  expect(briefs).toEqual([
    { op: "dailyBrief", refresh: false },
    { op: "dailyBrief", refresh: true },
  ]);
});

test("a saved brief opens immediately and its sleep comparison opens both 90-day charts", async ({
  page,
}) => {
  const data = sample();
  for (const source of Object.values(data.sources)) source.connected = false;
  const day = dayAt(new Date(), data.settings.zone);
  data.journal = {};
  data.ring = { [day]: { sleep: 440 } };
  for (let i = 1; i <= 30; i++) {
    const date = shift(day, -i);
    data.ring[date] = { sleep: i % 2 === 0 ? 410 : 470 };
    data.journal[date] = {
      entry: { mood: i % 2 === 0 ? 3 : 4 },
      recorded: date + "T17:00:00Z",
      revision: "example",
    };
  }
  const saved = {
    day,
    report: {
      headline: "Your recent training",
      insight: "Your logged workouts were longer this week.",
      watch: "Notice how your focus feels this afternoon.",
      at: new Date().toISOString(),
      evidence: [
        { metric: "training", label: "Hevy", detail: "Yesterday 55 min" },
      ],
    },
  };
  // A background tab should render what is already saved without
  // starting a request. Returning to it checks for new measurements.
  await page.addInitScript(() => {
    Object.defineProperty(document, "visibilityState", {
      value: "hidden",
      configurable: true,
    });
  });
  let checks = 0;
  await page.route("**/api/dashboard", (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({
        json: {
          ...data,
          dailyBrief: { enabled: true, available: true, saved },
        },
      });
    expect(route.request().postDataJSON()).toEqual({
      op: "dailyBrief",
      refresh: false,
    });
    checks++;
    return route.fulfill({ json: { state: "ready", ...saved } });
  });
  await page.goto("/");
  await expect(page.getByText(saved.report.headline)).toBeVisible();
  await expect(page.getByText("Preparing your brief…")).toHaveCount(0);
  await page.waitForTimeout(900);
  expect(checks).toBe(0);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => checks).toBe(1);
  await page.getByText("See why").click();
  await page.getByRole("button", { name: /Sleep and mood/ }).click();
  await expect(page.getByLabel("Primary metric")).toHaveValue("mood");
  await expect(page.getByLabel("Comparison metric")).toHaveValue("sleep");
  await expect(
    page.getByRole("button", { name: "90D", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("phone brief explains matched mornings, opens a test safely and reflects a new result without another paid request", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const data = sample();
  const day = dayAt(new Date(), data.settings.zone);
  const at = (i: number) => shift(day, -i);
  for (const source of Object.values(data.sources)) source.connected = false;
  data.focus = {};
  data.ring = {};
  for (let i = 115; i >= 0; i--) {
    const date = at(i);
    const matches = i % 4 === 0;
    data.ring[date] = { hrv: matches ? 41 : 63, rhr: matches ? 62 : 54 };
    if (i)
      data.focus[date] = {
        reaction: {
          reaction: matches ? 264 : 244,
          input: "touch",
          alertness: 3,
          slow: 0,
          early: 0,
          missed: 0,
          taps: 35,
          revision: "example",
          recorded: date + "T14:00Z",
        },
      };
  }
  delete data.ring[at(2)].rhr;
  const history = prepareHistory(
    {
      today: day,
      settings: data.settings,
      workouts: [],
      habits: [],
      connected: false,
      synced: null,
      focus: data.focus,
      workRatings: {},
      journal: {},
      includeDetails: false,
    },
    data.ring,
  );
  const index = (name: string) =>
    history.catalog.series.findIndex((r) => r[2] === name);
  const { facts } = history.investigate({
    checks: [
      {
        factor: index("HRV"),
        outcome: index("Reaction time"),
        split: "median",
        window: "90",
        lag: 0,
      },
    ],
    daysAgo: [],
  });
  const report = {
    headline: "Lower HRV and higher resting heart rate",
    insight: "",
    at: new Date().toISOString(),
    sources: ["Oura", "Focus"],
    evidence: facts.filter((f) => f.morning || (f.reading && f.oura)),
    comparisons: facts.filter((f) => f.paired && !f.morning),
  };
  const calls: unknown[] = [];
  await page.route("**/api/dashboard", (r) => {
    if (r.request().method() === "GET")
      return r.fulfill({
        json: {
          ...data,
          viewTag: "fixture",
          dailyBrief: {
            enabled: true,
            available: true,
            scope: "history",
            oura: true,
            unlimited: true,
            saved: { day, report },
          },
        },
      });
    calls.push(r.request().postDataJSON());
    return r.fulfill({
      json: { day, state: "ready", canRefresh: true, report },
    });
  });
  await page.goto("/");
  const card = page.getByRole("region", { name: "Today’s brief" });
  await expect(card.getByText(/20 ms slower/)).toBeVisible();
  const why = card.getByRole("button", { name: "See why" });
  await expect(why).toHaveAttribute("aria-expanded", "false");
  await why.click();
  const timeline = card.getByRole("slider", { name: "Prior 30 mornings" });
  await expect(timeline).toBeVisible();
  await expect(card.locator(".briefSpark")).toHaveCount(2);
  const current = card.locator('.briefGroup[data-today="true"]');
  await expect(current).toHaveCount(0);
  await timeline.press("End");
  await timeline.press("ArrowLeft");
  await expect(timeline).toHaveAttribute("aria-valuetext", /Gap/);
  await timeline.press("ArrowLeft");
  await timeline.press("ArrowLeft");
  await expect(timeline).toHaveAttribute(
    "aria-valuetext",
    /41 ms.*62 bpm.*Match/,
  );
  await timeline.press("Escape");
  await expect(card.getByText(/Prior 30 days/)).toContainText(
    "7 matches · 1 gap",
  );
  await card.getByText("1 other comparison").click();
  await expect(card.getByText(/HRV → Reaction time/)).toBeVisible();
  await noOverflow(page);
  await card.getByRole("button", { name: /Test reactions/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Start reaction")).toBeDisabled();
  await dialog.getByText("All tests").click();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect.poll(() => calls.length).toBe(1);
  // A later sync includes a test taken in another tab and an updated
  // reading. The old brief must not imply a match to the revised chart.
  const savedTest = data.focus[at(4)].reaction;
  if (!savedTest) throw Error("Expected sample result");
  data.focus[day] = { reaction: { ...savedTest, recorded: day + "T14:00Z" } };
  data.ring[at(2)].rhr = 55;
  await page.reload();
  await expect(
    card.getByRole("button", { name: /Today · 264 ms/ }),
  ).toBeVisible();
  await expect(
    card.getByRole("button", { name: /Test reactions/ }),
  ).toHaveCount(0);
  await why.click();
  await expect(timeline).toHaveCount(0);
  await expect(card.locator(".briefSpark")).toHaveCount(1);
  await expect(current).toContainText("264 ms");
  await noOverflow(page);
  await expect.poll(() => calls.length).toBe(2);
  data.focus[day] = {
    reaction: { ...savedTest, input: "keyboard", recorded: day + "T14:00Z" },
  };
  await page.reload();
  await why.click();
  await expect(
    card
      .getByRole("region", { name: "Mornings like this" })
      .locator(".briefCompare"),
  ).toBeVisible();
  await expect(current).toHaveCount(0);
  await expect.poll(() => calls.length).toBe(3);
  expect(calls).toEqual(Array(3).fill({ op: "dailyBrief", refresh: false }));
  await card.getByRole("button", { name: /Today · 264 ms/ }).click();
  await expect(page.getByLabel("Primary metric")).toHaveValue("reaction");
});

test("a brief can take you to the mood or work scale without choosing a rating", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const data = sample();
  for (const source of Object.values(data.sources)) source.connected = false;
  data.ring = {};
  data.workRatings = {};
  data.journal = {};
  const day = dayAt(new Date(), data.settings.zone);
  const afternoon = day + "T19:00:00Z";
  await page.clock.setFixedTime(new Date(afternoon));
  const posts: unknown[] = [];
  let metric = "mood";
  await page.route("**/api/dashboard", (route) => {
    const saved = {
      day,
      report: {
        at: afternoon,
        headline: "A recent rating",
        insight: "Your last entry was yesterday.",
        evidence: [{ metric, label: "Rating", detail: "Yesterday 3/5" }],
      },
    };
    if (route.request().method() === "GET")
      return route.fulfill({
        json: {
          ...data,
          dailyBrief: {
            enabled: true,
            available: true,
            scope: "journal",
            saved,
          },
        },
      });
    posts.push(route.request().postDataJSON());
    return route.fulfill({ json: { ...saved, state: "ready" } });
  });
  for (const [key, action, target] of [
    ["mood", "Log mood", ".quickMood .moodFaces"],
    ["workFocus", "Rate work focus", ".focusPanel .workRating .focusScale"],
  ]) {
    metric = key;
    await page.goto("/");
    await page
      .getByRole("region", { name: "Today’s brief" })
      .getByRole("button", { name: action })
      .click();
    const scale = page.locator(target);
    await expect(scale.locator("button").first()).toBeFocused();
    await expect(scale.locator("button").first()).toBeInViewport();
    await expect(scale.locator('[aria-pressed="true"]')).toHaveCount(0);
    await noOverflow(page);
  }
  for (const op of posts)
    expect(op).toEqual({ op: "dailyBrief", refresh: false });
});

test("owner phone brief shows which sources were used and handles repeated refreshes, retry and opt-out", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const data = sample();
  for (const s of Object.values(data.sources)) s.connected = false;
  const day = dayAt(new Date(), data.settings.zone);
  const calls: boolean[] = [];
  let count = 0;
  let enabled = true;
  let include = true;
  const preferences: unknown[] = [];
  let release: (() => void) | undefined;
  const report = () => ({
    at: new Date().toISOString(),
    headline: "A quieter night " + count,
    insight: "Your overnight HRV was near your average.",
    watch: "See how you feel after lunch.",
    evidence: [
      {
        metric: "hrv",
        label: "HRV",
        detail: "Today · 65 ms",
        oura: true,
        through: day,
      },
    ],
    sources: ["Mood", "Hevy", "Oura"],
  });
  await page.route("**/api/dashboard", async (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({
        json: {
          ...data,
          viewTag: "fixture",
          dailyBrief: {
            enabled,
            available: true,
            scope: enabled ? "journal" : undefined,
            unlimited: true,
            oura: include,
            saved: include ? { day, report: report() } : undefined,
          },
        },
      });
    const body = route.request().postDataJSON();
    if (body.op === "briefPreference") {
      preferences.push(body);
      enabled = body.enabled;
      include = !!body.oura;
      return route.fulfill({ json: { ok: true } });
    }
    if (body.op !== "dailyBrief") return route.abort();
    calls.push(body.refresh);
    if (!include)
      return route.fulfill({
        json: { day, state: "available", canRefresh: true },
      });
    if (body.refresh) {
      if (!count)
        await new Promise<void>((r) => {
          release = r;
        });
      count++;
    }
    const missing = count === 2;
    return route.fulfill({
      json: {
        day,
        state: missing ? "ouraUnavailable" : "ready",
        report: missing
          ? { ...report(), headline: "A quieter night 1" }
          : report(),
        canRefresh: true,
      },
    });
  });
  await page.goto("/");
  const card = page.getByRole("region", { name: "Today’s brief" });
  const refresh = card.getByRole("button", { name: "Refresh brief" });
  await expect(refresh).toBeInViewport();
  await expect(card.locator(".briefOvernight")).toHaveCount(0);
  await expect.poll(() => calls).toEqual([false]);
  await card.getByText("See why").click();
  await expect(card.getByText("Reviewed · Mood · Hevy · Oura")).toBeVisible();
  await expect(card.getByText("Today · 65 ms")).toBeVisible();
  await noOverflow(page);
  await refresh.click();
  await expect(refresh).toBeDisabled();
  await expect.poll(() => !!release).toBe(true);
  release?.();
  await expect(card).toContainText("A quieter night 1");
  await refresh.click();
  await expect(card).toContainText("Oura unavailable");
  await expect(card).toContainText("A quieter night 1");
  await refresh.click();
  await expect(card).toContainText("A quieter night 3");
  expect(calls).toEqual([false, true, true, true]);
  await card.getByRole("button", { name: "Daily brief settings" }).click();
  const dialog = page.getByRole("dialog", { name: "Daily brief" });
  await expect(dialog).toContainText("Refresh anytime");
  await expect(dialog).toContainText("Full history");
  await expect(dialog).not.toContainText(
    /OpenAI|API credit|mood notes|Oura readings/,
  );
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Use all data" }),
  ).toHaveCount(0);
  await expect(dialog.getByRole("group")).toHaveCount(0);
  await noOverflow(page);
  await dialog
    .getByRole("button", { name: "Turn off and clear brief" })
    .click();
  await expect(card.getByRole("button", { name: "Enable AI" })).toBeVisible();
  await expect(refresh).toHaveCount(0);
  await expect(card.getByText("A quieter night 3")).toHaveCount(0);
  await expect(card.locator(".briefOvernight")).toBeVisible();
  expect(calls).toEqual([false, true, true, true]);
  await card.getByRole("button", { name: "Enable AI" }).click();
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await expect(dialog.getByRole("link", { name: "Privacy" })).toHaveAttribute(
    "href",
    "/privacy",
  );
  await expect(dialog).toContainText("full history");
  await expect(dialog).toContainText("Oura readings and mood notes");
  await expect(dialog).toContainText("medication changes");
  await noOverflow(page);
  await dialog.getByRole("button", { name: "Turn on daily brief" }).click();
  await expect(refresh).toBeEnabled();
  expect(preferences).toEqual([
    { op: "briefPreference", enabled: false },
    { op: "briefPreference", enabled: true, scope: "journal", oura: true },
  ]);
  await expect.poll(() => calls).toEqual([false, true, true, true, false]);
  await page.reload();
  await expect(refresh).toBeEnabled();
  await expect
    .poll(() => calls)
    .toEqual([false, true, true, true, false, false]);
  expect(preferences).toHaveLength(2);
});

test("owner keeps narrower brief settings until choosing all data, including after reconnecting a ring", async ({
  page,
}) => {
  const data = sample();
  for (const source of Object.values(data.sources)) source.connected = false;
  let scope = "history";
  let oura: boolean | undefined;
  const preferences: unknown[] = [];
  await page.route("**/api/dashboard", async (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({
        json: {
          ...data,
          viewTag: "fixture",
          dailyBrief: {
            enabled: true,
            available: true,
            unlimited: true,
            scope,
            oura,
          },
        },
      });
    const body = route.request().postDataJSON();
    if (body.op === "dailyBrief")
      return route.fulfill({
        json: {
          day: dayAt(new Date(), data.settings.zone),
          state: "available",
          canRefresh: true,
        },
      });
    if (body.op !== "briefPreference") return route.abort();
    preferences.push(body);
    scope = body.scope;
    oura = body.oura;
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/#settings");
  const open = page.getByRole("button", { name: /Daily brief/ });
  const dialog = page.getByRole("dialog", { name: "Daily brief" });
  const save = dialog.getByRole("button", { name: "Use all data" });
  await open.click();
  await expect(dialog).not.toContainText("Oura");
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await expect(save).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(preferences).toEqual([]);
  await open.click();
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(preferences).toEqual([
    { op: "briefPreference", enabled: true, scope: "journal" },
  ]);
  oura = false;
  await page.reload();
  await open.click();
  await expect(dialog).toContainText("Oura readings");
  expect(preferences).toHaveLength(1);
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(preferences[1]).toEqual({
    op: "briefPreference",
    enabled: true,
    scope: "journal",
    oura: true,
  });
  await open.click();
  await expect(save).toHaveCount(0);
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
});
