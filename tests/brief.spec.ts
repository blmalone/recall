import { expect, test } from "@playwright/test";
import { dayAt, shift } from "../lib/calendar";
import { prepareHistory } from "../lib/brief-history";
import { sample } from "./fixtures";
import { noOverflow } from "./dashboard-test";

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
    headline: generated ? `Fresh brief ${generated}` : "Earlier today",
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
        recorded: `${date}T17:00Z`,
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
      recorded: `${date}T17:00:00Z`,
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
          recorded: `${date}T14:00Z`,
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
  data.focus[day] = { reaction: { ...savedTest, recorded: `${day}T14:00Z` } };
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
    reaction: { ...savedTest, input: "keyboard", recorded: `${day}T14:00Z` },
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
  const afternoon = `${day}T19:00:00Z`;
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
    headline: `A quieter night ${count}`,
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
