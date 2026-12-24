import { expect, test, type Page } from "@playwright/test";
import * as db from "../lib/db";
import { dayAt, shift } from "../lib/calendar";
import {
  useTestDatabase,
  owner,
  origin,
  populate,
  mockRing,
  noOverflow,
} from "./dashboard-test";

useTestDatabase();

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
      : `Etc/GMT${offset < 0 ? "+" : "-"}${Math.abs(offset)}`;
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
  await rating.getByRole("button", { name: "Focus at work 3/5" }).click();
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
      .locator(`.matchKey [aria-label^="${prompt} is"]`)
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
    await expect(round).toContainText(`Round ${i + 1} of 8`);
    await expect(round).toContainText(`${length} digits`);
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
