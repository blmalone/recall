import { expect, test } from "@playwright/test";
import * as db from "../lib/db";
import { dayAt, prettyDate, shift } from "../lib/calendar";
import { sample } from "./fixtures";
import { useTestDatabase, owner, noOverflow } from "./dashboard-test";

useTestDatabase();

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
  const week = quick.getByRole("group", { name: "Last seven days" });
  const yesterday = shift(today, -1);
  await expect(week.getByRole("button").last()).toHaveAccessibleName(
    `Today, ${prettyDate(today, "long")}, Good`,
  );
  await expect(week.getByRole("button").nth(5)).toHaveAccessibleName(
    `${prettyDate(yesterday, "weekday")}, ${prettyDate(yesterday, "long")}, no mood logged`,
  );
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
  await expect(
    page.getByText(/No one monitors|About this journal/),
  ).toHaveCount(0);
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
  const saveCheck = dialog.getByRole("button", { name: "Save PHQ-2" });
  await expect(saveCheck).toBeDisabled();
  await expect(saveCheck).toBeInViewport({ ratio: 0.99 });
  await expect(dialog).not.toContainText("No one monitors");
  await dialog.getByRole("radio", { name: "Several days" }).first().check();
  await dialog
    .getByRole("radio", { name: "More than half the days" })
    .last()
    .check();
  await saveCheck.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".screenScore")).toContainText("3/6");
  await expect(
    page.getByText(`Next check · ${prettyDate(shift(today, 14), "long")}`),
  ).toBeVisible();
  await page.getByRole("button", { name: "Edit latest check" }).click();
  await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(2);
  await expect(
    dialog.getByRole("button", { name: "Delete this PHQ-2 check" }),
  ).toBeInViewport({ ratio: 0.99 });
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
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
