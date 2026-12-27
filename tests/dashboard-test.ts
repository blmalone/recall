import { expect, test, type Page } from "@playwright/test";
import * as db from "../lib/db";
import { dayAt, shift } from "../lib/calendar";
import { seal } from "../lib/vault";
import { sample, sampleSets } from "./fixtures";

export const owner = "local";
export const origin = "http://127.0.0.1:3128";

// Register the cleanup hooks for each suite that uses the local dashboard.
// Tests that intercept all dashboard requests do not need database access.
export function useTestDatabase() {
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
}

export function sourceSummary(page: Page, name: string) {
  return page.locator(".sourceSettings > summary").filter({ hasText: name });
}

export async function populate() {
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
export async function mockRing(page: Page) {
  const revision = await db.revision(owner, "oura");
  const reads: boolean[] = [];
  await page.route("**/api/dashboard", async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const args = req.postDataJSON();
    if (args.op === "discoveryHistory")
      return route.fulfill({
        json: Object.fromEntries(
          Object.entries(sample().ring).filter(([d]) => d < args.before),
        ),
      });
    if (args.op !== "oura") return route.continue();
    const full = args.full;
    reads.push(full);
    const { ring } = sample();
    const from = full
      ? "2013-01-01"
      : (args.from ?? shift(dayAt(new Date(), "America/New_York"), -90));
    for (const d of Object.keys(ring)) if (d < from) delete ring[d];
    await route.fulfill({
      json: {
        revision,
        ring,
        from,
        full,
        loaded: ["Activity", "Stress", "Workouts"],
        synced: new Date().toISOString(),
      },
    });
  });
  return reads;
}
export async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
}
