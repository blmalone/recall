import { expect, test } from "@playwright/test";
import { dayAt, shift } from "../lib/calendar";
import { patternFact, personalPatterns } from "../lib/insights";
import { noOverflow } from "./dashboard-test";
import { sample, patternSample } from "./fixtures";

for (const width of [320, 390, 1360]) {
  test(`insights link to separate periods and real comparisons at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const data = sample();
    const today = dayAt(new Date(), data.settings.zone);
    const { ring, ratings } = patternSample(today);
    data.ring = ring;
    data.journal = Object.fromEntries(
      Object.entries(ratings).map(([day, clarity]) => [
        day,
        { recorded: day, revision: "test", entry: { clarity } },
      ]),
    );
    for (const s of Object.values(data.sources)) s.connected = false;
    const pattern = patternFact(personalPatterns(ring, today).matches);
    if (!pattern?.pattern) throw new Error("Fixture needs an insight");
    const report = {
      at: new Date().toISOString(),
      headline: "A later night",
      insight: "Your bedtime moved later.",
      sources: ["Oura"],
      evidence: [
        { label: "Sleep duration", metric: "sleep", detail: "372 minutes" },
      ],
      comparisons: [pattern],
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
    const link = page.getByRole("link", { name: "Explore Sleep timing" });
    await expect(link).toContainText(pattern.pattern.summary);
    await link.click();
    await expect(page).toHaveURL(/#insights\/bedtime$/);
    const card = page.getByRole("article");
    await expect(card).toContainText("65 minutes later");
    await expect(card).toContainText("00:20");
    await expect(card).toContainText("23:15");
    await noOverflow(page);
    const proof = card.getByRole("button", { name: "See why" });
    await proof.click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toContainText("Last 90 days");
    const later = sheet.getByRole("button", { name: "Later comparison" });
    await expect(later).toBeDisabled();
    const rows = sheet.getByRole("table");
    const latest = await rows.textContent();
    await page.keyboard.press("ArrowLeft");
    await expect(rows).not.toHaveText(latest ?? "");
    await expect(later).toBeEnabled();
    await later.click();
    await expect(rows).toHaveText(latest ?? "");
    const dates = sheet.getByRole("combobox", { name: "Jump to date" });
    await dates.selectOption({
      index: (await dates.locator("option").count()) - 1,
    });
    await expect(
      sheet.getByRole("button", { name: "Earlier comparison" }),
    ).toBeDisabled();
    await expect(rows).not.toHaveText(latest ?? "");
    await sheet.locator("summary").click();
    await expect(sheet).toContainText("Each night appears once");
    await page.keyboard.press("Escape");
    await expect(proof).toBeFocused();
    for (const [id, label] of [
      ["sleep", "Catch-up sleep"],
      ["steps", "Steps & resting pulse"],
      ["hrv", "Heart rate variability"],
      ["clarity", "Mental clarity"],
    ]) {
      await page.locator(`a[href="#insights/${id}"]`).click();
      await expect(card).toContainText(label);
      await expect(card.getByRole("heading", { level: 2 })).toBeInViewport();
      if (id === "hrv")
        await expect(card.locator(".ratePeriod")).toHaveCount(2);
      if (id === "steps")
        await expect(card.getByRole("table")).toContainText("Night before");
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
    await expect(card).toContainText("Heart rate variability");
    await page.getByRole("link", { name: "Compare", exact: true }).click();
    await expect(page.getByLabel("Activity or habit")).toBeVisible();
    await page.getByRole("link", { name: "Patterns", exact: true }).click();
    await expect(card).toContainText("Sleep timing");
    expect(attempts.every((refresh) => !refresh)).toBe(true);
    expect(attempts.length).toBeLessThanOrEqual(1);
  });
}

test("on-device insights use earlier Oura readings once and work without AI or a second source", async ({
  page,
}) => {
  const data = sample();
  const today = dayAt(new Date(), data.settings.zone);
  const { ring } = patternSample(today);
  for (const row of Object.values(ring)) delete row.ringWorkouts;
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
    if (op === "patternHistory") {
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
  await expect(page.locator(".briefPattern")).toBeVisible();
  await page.getByRole("link", { name: "Insights", exact: true }).click();
  await expect(page.getByRole("article")).toContainText("Sleep timing");
  await expect(page.getByText("Still learning")).toBeVisible();
  await expect(page.locator(".missingDay")).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Compare", exact: true }),
  ).toHaveCount(0);
  await page.locator('a[href="#insights/hrv"]').click();
  await expect(page.locator(".ratePeriod")).toHaveCount(2);
  await page.goBack();
  await expect(page.getByRole("article")).toContainText("Sleep timing");
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(page.locator(".briefPattern")).toBeVisible();
  await page.getByRole("link", { name: "Insights", exact: true }).click();
  await expect(page.getByRole("article")).toContainText("Sleep timing");
  await expect(page.locator(".missingDay")).toHaveCount(0);
  expect(calls).toEqual([
    `oura ${shift(today, -90)}`,
    `patternHistory ${shift(today, -90)}`,
  ]);
});

test("an unavailable history leaves recent patterns usable, then retries only the gap", async ({
  page,
}) => {
  const data = sample();
  const today = dayAt(new Date(), data.settings.zone);
  const { ring } = patternSample(today);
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
    if (payload.op !== "patternHistory") return r.abort();
    attempts++;
    if (attempts === 1)
      return r.fulfill({ status: 502, json: { error: "Unavailable" } });
    return r.fulfill({
      json: Object.fromEntries(Object.entries(ring).filter(([d]) => d < from)),
    });
  });
  await page.goto("/#insights/hrv");
  await expect(page.getByText("Earlier readings unavailable.")).toBeVisible();
  const card = page.getByRole("article");
  await expect(card).toContainText("Heart rate variability");
  await expect(card).toContainText("Last 90 days ·");
  await expect(card.locator(".ratePeriod")).toHaveCount(0);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(card).toContainText("Past year ·");
  await expect(card.locator(".ratePeriod")).toHaveCount(2);
  await expect(page.locator(".missingDay")).toHaveCount(0);
  expect(attempts).toBe(2);
});

test("older patterns remain available after months without recent ring wear", async ({
  page,
}) => {
  const data = sample();
  const today = dayAt(new Date(), data.settings.zone);
  data.sources = { oura: data.sources.oura };
  data.workouts = [];
  data.habits = [];
  data.ring = {};
  const from = shift(today, -90);
  const { ring } = patternSample(today);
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
    if (req.postDataJSON().op !== "patternHistory") return r.abort();
    return r.fulfill({
      json: Object.fromEntries(Object.entries(ring).filter(([d]) => d < from)),
    });
  });
  await page.goto("/#insights/bedtime");
  const card = page.getByRole("article");
  await expect(card).toContainText("Sleep timing");
  await card.getByRole("button", { name: "See why" }).click();
  const recent = page.getByRole("dialog").locator(".periodResult").last();
  await expect(recent).toContainText("0 pairs");
  await expect(recent).toContainText("Too few readings");
});
