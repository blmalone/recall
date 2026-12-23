import { expect, test, type Page } from "@playwright/test";
import * as db from "../lib/db";
import { parseExport } from "../lib/habitkit";
import { dayAt, shift } from "../lib/calendar";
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
  expect(denied.headers().location).toBe(origin + "/#oura-expired");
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
  await expect(dialog.getByText(/lower 1 entry/)).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Import habits" }),
  ).toHaveCount(0);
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
      await noOverflow(page);
      await page.getByLabel("Previous day").click();
      const priorDay = shift(dayAt(new Date(), "America/New_York"), -1);
      await page.locator(".signals button").first().click();
      await expect(page.getByLabel("To", { exact: true })).toHaveValue(
        priorDay,
      );
      await page.getByRole("link", { name: "Overview" }).click();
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
  await page.getByLabel("Remove Oura Ring").click();
  await page.getByRole("button", { name: "Remove data" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByText(/90 days · Latest/)).toHaveCount(0);
  await page.getByRole("link", { name: "Overview" }).click();
  await expect(page.getByText("Connect Oura")).toBeVisible();
  expect(await db.revision(owner, "oura")).toBeNull();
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

test("a linked folder can start behind, update once on open and refuse a rollback", async ({
  page,
}) => {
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
  await page.getByText("Update import").click();
  await page.getByRole("button", { name: "Link backup folder" }).click();
  await expect(page.getByText(/This backup would remove/)).toBeVisible();
  await page.getByLabel(/Import new entries when I open/).check();
  await page.getByRole("button", { name: "Link folder only" }).click();
  await expect(page.getByText("Checks on open")).toBeVisible();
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
  const after = current.sources.habitkit?.revision;
  expect(after).not.toBe(revision);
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
  await expect(page.getByText("Checks on open")).toHaveCount(0);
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
  await expect.poll(() => reads.length).toBe(3);
  expect(reads).toEqual([
    [shift(today, -111), today],
    [shift(today, -223), shift(today, -112)],
    [earliest, shift(today, -224)],
  ]);
  await expect(page.getByText(/Loading heart rate/)).toHaveCount(0);
  await expect(page.getByText(/couldn’t load/)).toHaveCount(0);
});
