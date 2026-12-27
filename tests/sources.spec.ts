import { expect, test } from "@playwright/test";
import * as db from "../lib/db";
import { parseExport } from "../lib/habitkit";
import { dayAt, shift } from "../lib/calendar";
import { seal } from "../lib/vault";
import { createHmac } from "node:crypto";
import { backup, sample, exampleWorkout } from "./fixtures";
import {
  useTestDatabase,
  owner,
  origin,
  sourceSummary,
  populate,
  mockRing,
  noOverflow,
} from "./dashboard-test";

useTestDatabase();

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
  expect(denied.headers().location).toBe(`${origin}/#oura-expired`);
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

test("iPhone setup, first sync and disconnection fit a small screen", async ({
  page,
}) => {
  const data = sample();
  const status = data.sources.habitkit;
  data.email = "a-long-synthetic-account-name@example.org";
  data.habitkitShortcut = true;
  data.sources = {};
  data.habits = [];
  const code = "example".repeat(22);
  const actions: boolean[] = [];
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined });
  });
  await page.route("**/api/dashboard", (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.fulfill({ json: data });
    const args = request.postDataJSON();
    if (args.op === "activity") return route.fulfill({ json: data.sources });
    expect(args.op).toBe("habitkitSync");
    actions.push(args.enabled);
    data.habitkitSync = args.enabled ? {} : undefined;
    return route.fulfill({ json: args.enabled ? { code } : { ok: true } });
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/#settings/habitkit");
  const modal = page.getByRole("dialog");
  await expect(modal).toContainText(data.email);
  expect(actions).toEqual([]);
  await modal.getByRole("button", { name: "Create sync code" }).click();
  await modal.getByRole("button", { name: "Copy code" }).click();
  await expect(modal.getByLabel("Private sync code")).toHaveValue(code);
  await expect(
    modal.getByRole("link", { name: "Download shortcut" }),
  ).toHaveAttribute("href", "/api/habitkit/shortcut");
  expect(page.url()).not.toContain(code);
  expect(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  expect(actions).toEqual([true]);
  data.sources.habitkit = status;
  data.habits = parseExport(JSON.stringify(backup()));
  data.habitkitSync = { backup: new Date().toISOString() };
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  await expect(modal).toContainText("2 habits synced");
  await expect(page.getByLabel("Private sync code")).toHaveCount(0);
  await modal.getByText("Done").click();
  await expect(page).toHaveURL(/#settings$/);
  const row = sourceSummary(page, "HabitKit");
  await row.click();
  await page.getByRole("button", { name: "Manage iPhone sync" }).click();
  await modal.getByText("Replace code").click();
  await modal.getByText("Cancel").click();
  await modal.getByText("Disconnect iPhone sync").click();
  await modal.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(modal).toBeHidden();
  await expect(row).toContainText("2 habits");
  await expect(row).toContainText("Imported");
  expect(actions).toEqual([true, false]);
  await noOverflow(page);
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
          `habitkit_backup_fixture_${stamp}.json`,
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

test("Discoveries reads only missing sleep and readiness for the current connection", async () => {
  await populate();
  const rev = await db.revision(owner, "oura");
  if (!rev) throw new Error("Expected the synthetic ring connection");
  const originalFetch = globalThis.fetch;
  const today = dayAt(new Date(), "America/New_York");
  const before = shift(today, -90);
  const day = shift(before, -1);
  const requests: string[] = [];
  let disconnect = false;
  globalThis.fetch = async (url, init) => {
    const req = new Request(url, init);
    const path = new URL(req.url);
    const endpoint = path.pathname.split("/").at(-1) ?? "";
    requests.push(endpoint);
    expect(req.headers.get("authorization")).toBe("Bearer fake-token");
    expect(path.searchParams.get("start_date")).toBe(shift(today, -395));
    expect(path.searchParams.get("end_date")).toBe(before);
    expect(path.searchParams.get("fields")).toBe(
      endpoint === "sleep"
        ? "day,type,bedtime_start,total_sleep_duration,average_hrv,lowest_heart_rate"
        : "day,score",
    );
    if (disconnect && endpoint === "sleep") await db.remove(owner, "oura");
    return Response.json({
      data:
        endpoint === "sleep"
          ? [
              {
                day,
                type: "long_sleep",
                average_hrv: 52,
                lowest_heart_rate: 54,
                total_sleep_duration: 27000,
                bedtime_start: `${day}T23:00:00-05:00`,
                efficiency: 97,
              },
            ]
          : [
              { day, steps: 8000, non_wear_time: 1800, score: 89 },
              { day: before, score: 42 },
            ],
    });
  };
  try {
    await expect(
      db.discoveryHistory("other-owner", rev, before),
    ).rejects.toThrow();
    await expect(db.discoveryHistory(owner, "stale", before)).rejects.toThrow();
    await expect(
      db.discoveryHistory(owner, rev, shift(today, -396)),
    ).rejects.toThrow();
    expect(requests).toEqual([]);
    const result = await db.discoveryHistory(owner, rev, before);
    expect(requests.sort()).toEqual(["daily_readiness", "sleep"]);
    expect(result).toEqual({
      [day]: {
        sleep: 450,
        bedtime: -60,
        hrv: 52,
        rhr: 54,
        readiness: 89,
      },
    });
    const dashboard = await db.dashboard(owner, "test@example.org");
    expect(dashboard.ring).toEqual({});
    expect(dashboard.sources.oura?.synced).toBeNull();
    disconnect = true;
    await expect(db.discoveryHistory(owner, rev, before)).rejects.toThrow(
      /Oura changed/,
    );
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
          id: `fixture${page}`,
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
    expect(path).toBe(`/v1/workouts/${id}`);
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
          loaded: ["Activity", "Stress", "Workouts"],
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
          loaded: ["Activity", "Stress", "Workouts"],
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
  process.env.APP_URL = `https://${host}`;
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
        new NextRequest(`https://${host}/api/hooks/oura`, {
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
    expect((await send(`${raw} `)).status).toBe(401);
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
      ? [{ bpm: 68, source: "awake", timestamp: `${day}T17:00:00Z` }]
      : path.endsWith("/daily_sleep") && !corrected
        ? [{ day, score: 73 }]
        : [];
    return Response.json({ data });
  };
  try {
    const now = new Date(`${day}T19:00Z`);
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
