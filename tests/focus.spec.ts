import { expect, test } from "@playwright/test";
import * as db from "../lib/db";
import { dayAt, shift } from "../lib/calendar";
import { useTestDatabase, owner, origin, noOverflow } from "./dashboard-test";
useTestDatabase();

async function archivedScores() {
  const today = dayAt(new Date(), "America/New_York");
  const prior = shift(today, -1);
  await db.transaction(owner, async (sql) => {
    await sql`insert into health.focus_checks(day,test,input,alertness,reaction,taps,slow,missed,early)
    values (${today},'reaction','touch',4,310,53,1,0,2), (${prior},'reaction','mouse',3,230,42,1,0,2)`;
    await sql`insert into health.work_ratings(day,score) values (${prior},3)`;
  });
  await db.saveJournal(owner, today, { clarity: 1 });
  return { today, prior };
}

test("no new tests or work ratings, and deleting a past result checks the owner and revision", async ({
  request,
}) => {
  const { today } = await archivedScores();
  const write = (data: unknown) =>
    request.post("/api/dashboard", { headers: { origin }, data });
  expect(
    (await write({ op: "workRating", day: today, score: 4 })).status(),
  ).toBe(400);
  expect(
    (
      await write({
        op: "focus",
        day: today,
        check: {
          test: "matching",
          input: "mouse",
          matches: 30,
          errors: 2,
          alertness: 3,
        },
      })
    ).status(),
  ).toBe(400);
  expect((await write({ op: "removeFocus" })).status()).toBe(400);
  const data = await db.dashboard(owner, "test@example.org");
  const revision = data.focus?.[today]?.reaction?.revision;
  if (!revision) throw Error("Missing synthetic score");
  const target = { day: today, test: "reaction" as const, revision };
  await expect(db.removeFocus("other", target)).rejects.toThrow();
  expect(
    (
      await write({ op: "removeFocus", target: { ...target, test: "memory" } })
    ).status(),
  ).toBe(409);
  expect((await write({ op: "removeFocus", target })).ok()).toBe(true);
  expect((await write({ op: "removeFocus", target })).status()).toBe(409);
  const after = await db.dashboard(owner, "test@example.org");
  expect(Object.keys(after.focus ?? {})).toHaveLength(1);
  expect(after.journal?.[today]?.entry).toEqual({ clarity: 1 });
});

test("past tests remain in Trends by input method and can be erased without deleting clarity", async ({
  page,
}) => {
  const { today } = await archivedScores();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/#focus");
  await expect(
    page.getByRole("heading", { name: "Daily check-in" }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByText(/Daily focus|Test reactions|Rate work focus/),
  ).toHaveCount(0);
  await page.goto("/#trends");
  await page.getByLabel("Primary metric").selectOption("reaction");
  const method = page.getByLabel("Primary input method");
  await expect(method).toHaveValue("touch");
  await expect(page.locator(".statValues")).toContainText("310 ms");
  await method.selectOption("mouse");
  await expect(page.locator(".statValues")).toContainText("230 ms");
  await noOverflow(page);
  await page.getByLabel("Primary metric").selectOption("clarity");
  await expect(page.locator(".statValues")).toContainText(
    "Foggy1Normal0Sharp0",
  );
  await page.goto("/#settings");
  const manage = page.getByRole("button", {
    name: "Manage past focus results",
  });
  await manage.click();
  const dialog = page.getByRole("dialog");
  const picker = dialog.getByLabel("Result to delete");
  await expect(dialog.getByRole("button", { name: /Delete/ })).toHaveCount(0);
  await picker.selectOption({ index: 1 });
  await dialog.getByRole("button", { name: "Delete result" }).click();
  await expect(dialog).toHaveCount(0);
  await manage.click();
  await picker.selectOption("all");
  await dialog.getByRole("button", { name: "Delete all past results" }).click();
  await expect(manage).toHaveCount(0);
  const data = await db.dashboard(owner, "test@example.org");
  expect(data.focus).toEqual({});
  expect(data.workRatings).toEqual({});
  expect(data.journal?.[today].entry).toEqual({ clarity: 1 });
});
