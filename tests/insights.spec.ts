import { expect, test } from "@playwright/test";
import { dayAt, shift } from "../lib/calendar";
import { discoveries, discoveryFact } from "../lib/discoveries";
import { noOverflow } from "./dashboard-test";
import { sample, discoverySample } from "./fixtures";

for (const width of [320, 390, 1360]) {
  test(`insights link to separate periods and real comparisons at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const data = sample();
    const today = dayAt(new Date(), data.settings.zone);
    const { ring, sessions, workouts } = discoverySample(today);
    data.ring = ring;
    data.workouts = workouts;
    data.settings.weight = "lb";
    for (const s of Object.values(data.sources)) s.connected = false;
    const fact = discoveryFact(discoveries(ring, today, sessions));
    if (!fact?.discovery) throw new Error("Expected a discovery");
    const report = {
      at: new Date().toISOString(),
      headline: "A lower readiness score",
      insight: "Your readiness was below your usual score.",
      sources: ["Oura", "Hevy"],
      evidence: [
        { label: "Readiness", metric: "readiness", detail: "72 points" },
      ],
      comparisons: [fact],
    };
    const saved = { day: today, report };
    const attempts: boolean[] = [];
    await page.route("**/api/dashboard", (route) => {
      const req = route.request();
      if (req.method() === "GET")
        return route.fulfill({
          json: {
            ...data,
            dailyBrief: {
              enabled: true,
              available: true,
              oura: true,
              scope: "journal",
              unlimited: true,
              saved,
            },
          },
        });
      const { op, refresh } = req.postDataJSON();
      if (op !== "dailyBrief") return route.abort();
      attempts.push(refresh);
      return route.fulfill({
        json: { ...saved, state: "ready", canRefresh: true },
      });
    });
    await page.goto("/");
    const link = page.getByRole("link", { name: "Explore Readiness" });
    await expect(link).toContainText(fact.discovery.summary);
    await link.click();
    await expect(page).toHaveURL(/#insights\/readiness$/);
    const card = page.getByRole("article");
    await expect(card).toContainText("1.4 fewer reps");
    await expect(card).toContainText("26 pairs");
    await expect(card).toContainText("Fewer reps in 22 of 26 pairs");
    await expect(page.getByText("Catch-up sleep")).toHaveCount(0);
    await expect(page.getByText("Steps & resting pulse")).toHaveCount(0);
    await noOverflow(page);
    const proof = card.getByRole("button", { name: "See why" });
    await proof.click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toContainText("Last 90 days");
    const later = sheet.getByRole("button", { name: "Later pair" });
    await expect(later).toBeDisabled();
    const rows = sheet.getByRole("table");
    await expect(sheet).toContainText("Bench press · 110.2 lb");
    await expect(rows).toContainText("Readiness");
    const latest = await rows.textContent();
    await page.keyboard.press("ArrowLeft");
    await expect(rows).not.toHaveText(latest ?? "");
    await expect(later).toBeEnabled();
    await later.click();
    await expect(rows).toHaveText(latest ?? "");
    const dates = sheet.getByRole("combobox", { name: "Jump to pair" });
    await dates.selectOption({
      index: (await dates.locator("option").count()) - 1,
    });
    await expect(
      sheet.getByRole("button", { name: "Earlier pair" }),
    ).toBeDisabled();
    await expect(rows).not.toHaveText(latest ?? "");
    await sheet.locator("summary").click();
    await expect(sheet).toContainText("Each date is paired once");
    await page.keyboard.press("Escape");
    await expect(proof).toBeFocused();
    await card
      .getByRole("button", { name: "Inspect a pair" })
      .click({ position: { x: 1, y: 12 } });
    await expect(sheet).toContainText("Pair 1 of 26");
    await page.keyboard.press("Escape");
    for (const [id, label] of [
      ["timing", "Sleep timing"],
      ["carryover", "Sleep history"],
      ["readiness", "Readiness & strength"],
    ]) {
      await page.locator(`a[href="#insights/${id}"]`).click();
      await expect(card).toContainText(label);
      await expect(card.getByRole("heading", { level: 2 })).toBeInViewport();
      await noOverflow(page);
      await proof.click();
      await expect(sheet).toHaveAccessibleName(label);
      await expect(rows).toBeVisible();
      await sheet.locator("summary").click();
      expect(
        await sheet.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      await sheet.getByRole("button", { name: "Close" }).click();
    }
    await page.goBack();
    await expect(card).toContainText("Sleep history");
    await page.getByRole("link", { name: "Compare", exact: true }).click();
    await expect(page.getByLabel("Activity or habit")).toBeVisible();
    await page.getByRole("link", { name: "Discoveries", exact: true }).click();
    await expect(card).toContainText("Readiness & strength");
    expect(attempts.every((refresh) => !refresh)).toBe(true);
    expect(attempts.length).toBeLessThanOrEqual(1);
  });
}

test("on-device insights use earlier Oura readings once and work without AI or a second source", async ({
  page,
}) => {
  const data = sample();
  const today = dayAt(new Date(), data.settings.zone);
  const { ring } = discoverySample(today);

  data.sources = { oura: data.sources.oura };
  data.ring = {};
  data.habits = [];
  data.workouts = [];
  data.journal = {
    [today]: { recorded: today, revision: "example", entry: { clarity: 1 } },
  };
  const calls: string[] = [];
  await page.route("**/api/dashboard", (r) => {
    const req = r.request();
    if (req.method() === "GET") return r.fulfill({ json: data });
    const {
      op,
      from = shift(today, -90),
      before,
      revision,
    } = req.postDataJSON();
    if (op === "discoveryHistory") {
      calls.push(`${op} ${before}`);
      expect(revision).toBe(data.sources.oura?.revision);
      return r.fulfill({
        json: Object.fromEntries(
          Object.entries(ring).filter(([d]) => d < before),
        ),
      });
    }
    calls.push(`${op} ${from}`);
    if (op !== "oura") return r.abort();
    return r.fulfill({
      json: {
        revision: data.sources.oura?.revision,
        synced: new Date().toISOString(),
        from,
        full: false,
        ring: Object.fromEntries(
          Object.entries(ring).filter(([d]) => d >= from),
        ),
      },
    });
  });
  await page.goto("/");
  await expect(page.locator(".briefDiscovery")).toHaveCount(0);
  await page.getByRole("link", { name: "Insights", exact: true }).click();
  await expect(page.getByRole("article")).toContainText("Sleep history");
  await expect(page.getByRole("article")).toContainText(
    "Higher pulse in 25 of 25 pairs",
  );
  await expect(page.locator(".missingDay")).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Compare", exact: true }),
  ).toHaveCount(0);
  await page.locator('a[href="#insights/timing"]').click();
  await expect(page.getByRole("article")).toContainText("Overnight HRV");
  await page.goBack();
  await expect(page.getByRole("article")).toContainText("Sleep history");
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(page.locator(".briefDiscovery")).toHaveCount(0);
  await page.getByRole("link", { name: "Insights", exact: true }).click();
  await expect(page.getByRole("article")).toContainText("Sleep history");
  await expect(page.locator(".missingDay")).toHaveCount(0);
  expect(calls).toEqual([
    `oura ${shift(today, -90)}`,
    `discoveryHistory ${shift(today, -90)}`,
  ]);
});

test("an unavailable history leaves recent discoveries usable, then retries only the gap", async ({
  page,
}) => {
  const data = sample();
  const today = dayAt(new Date(), data.settings.zone);
  const { ring } = discoverySample(today);
  const from = shift(today, -90);
  data.sources = { oura: data.sources.oura };
  data.ring = {};
  let attempts = 0;
  await page.route("**/api/dashboard", (r) => {
    const req = r.request();
    if (req.method() === "GET") return r.fulfill({ json: data });
    const payload = req.postDataJSON();
    if (payload.op === "oura")
      return r.fulfill({
        json: {
          revision: data.sources.oura?.revision,
          synced: new Date().toISOString(),
          from,
          full: false,
          ring: Object.fromEntries(
            Object.entries(ring).filter(([d]) => d >= from),
          ),
        },
      });
    if (payload.op !== "discoveryHistory") return r.abort();
    attempts++;
    if (attempts === 1)
      return r.fulfill({ status: 502, json: { error: "Unavailable" } });
    return r.fulfill({
      json: Object.fromEntries(Object.entries(ring).filter(([d]) => d < from)),
    });
  });
  await page.goto("/#insights/timing");
  await expect(page.getByText("Earlier readings unavailable.")).toBeVisible();
  const card = page.getByRole("article");
  await expect(card).toContainText("Sleep timing");
  await expect(card).toContainText("Last 90 days");
  await expect(card).toContainText("Still learning");
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(card).toContainText("Past year");
  await expect(card).toContainText("Lower HRV in 46 of 52 pairs");
  await expect(page.locator(".missingDay")).toHaveCount(0);
  expect(attempts).toBe(2);
});

test("older discoveries remain available after months without recent ring wear", async ({
  page,
}) => {
  const data = sample();
  const today = dayAt(new Date(), data.settings.zone);
  data.sources = { oura: data.sources.oura };
  data.workouts = [];
  data.habits = [];
  data.ring = {};
  const from = shift(today, -90);
  const { ring } = discoverySample(today);
  await page.route("**/api/dashboard", (r) => {
    const req = r.request();
    if (req.method() === "GET") return r.fulfill({ json: data });
    if (req.postDataJSON().op === "oura")
      return r.fulfill({
        json: {
          revision: data.sources.oura?.revision,
          synced: new Date().toISOString(),
          from,
          full: false,
          ring: {},
        },
      });
    if (req.postDataJSON().op !== "discoveryHistory") return r.abort();
    return r.fulfill({
      json: Object.fromEntries(Object.entries(ring).filter(([d]) => d < from)),
    });
  });
  await page.goto("/#insights/timing");
  const card = page.getByRole("article");
  await expect(card).toContainText("Sleep timing");
  await card.getByRole("button", { name: "See why" }).click();
  const recent = page.getByRole("dialog").locator(".periodResult").last();
  await expect(recent).toContainText("0 pairs");
  await expect(recent).toContainText("Too few pairs");
});

test("sparse and contradictory records stay inspectable without promoting a finding", async ({
  page,
}) => {
  const data = sample();
  const today = dayAt(new Date(), data.settings.zone);
  const { ring, workouts } = discoverySample(today);
  data.sources = {};
  data.ring = ring;
  data.workouts = workouts;
  for (const [date, row] of Object.entries(ring)) {
    row.hrv = row.bedtime === 25 ? (date >= shift(today, -90) ? 90 : 55) : 65;
    row.rhr = 52;
    row.readiness = 81;
  }
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route("**/api/dashboard", (r) =>
    r.request().method() === "GET" ? r.fulfill({ json: data }) : r.abort(),
  );
  await page.goto("/#insights/timing");
  const card = page.getByRole("article");
  await expect(card).toContainText("Mixed results");
  await expect(card).toContainText("reversed");
  await page.locator('a[href="#insights/carryover"]').click();
  await expect(card).toContainText("Similar averages");
  await page.locator('a[href="#insights/readiness"]').click();
  await expect(card).toContainText("Still learning");
  await expect(card).toContainText("0 pairs");
  await expect(card.locator(".pairChart")).toHaveCount(0);
  await card.getByRole("button", { name: "How it works" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("8 pairs");
  await expect(dialog.getByText(/at least 8 points/)).toBeVisible();
  await expect(dialog.getByRole("table")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await noOverflow(page);
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Today’s brief" }),
  ).toBeVisible();
  await expect(page.locator(".briefDiscovery")).toHaveCount(0);
});

test("a previously saved brief has no shortcut or extra row for retired findings", async ({
  page,
}) => {
  const data = sample();
  const today = dayAt(new Date(), data.settings.zone);
  data.sources = {};
  data.ring = {};
  const report = {
    at: new Date().toISOString(),
    headline: "Example day",
    insight: "You logged a workout yesterday.",
    sources: ["Hevy"],
    evidence: [
      { label: "Training", metric: "workouts", detail: "One workout" },
    ],
    comparisons: [
      {
        label: "Catch-up sleep",
        metric: "sleep",
        detail: "Retired comparison",
        pattern: { id: "sleep", summary: "Retired insight" },
      },
    ],
  };
  const saved = { day: today, report };
  await page.route("**/api/dashboard", (r) =>
    r.fulfill({
      json:
        r.request().method() === "GET"
          ? {
              ...data,
              dailyBrief: {
                enabled: true,
                available: true,
                scope: "journal",
                saved,
              },
            }
          : { ...saved, state: "ready" },
    }),
  );
  await page.goto("/");
  const brief = page.getByRole("region", { name: "Today’s brief" });
  await expect(brief).toContainText("Example day");
  await brief.getByRole("button", { name: "See why" }).click();
  await expect(brief).toContainText("One workout");
  await expect(brief).not.toContainText("Retired");
  await expect(brief.locator(".briefExtra")).toHaveCount(0);
  await expect(brief.locator('a[href^="#insights/"]')).toHaveCount(0);
});
