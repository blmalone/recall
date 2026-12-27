import { expect, test } from "@playwright/test";
import * as db from "../lib/db";
import { overviewOrder } from "../lib/overview-order";
import { dayAt, shift } from "../lib/calendar";
import { sample } from "./fixtures";
import {
  useTestDatabase,
  owner,
  origin,
  populate,
  mockRing,
  noOverflow,
} from "./dashboard-test";

useTestDatabase();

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
      await page.getByRole("link", { name: "Compare", exact: true }).click();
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

test("mobile sign-out confirms a private request, retries offline and clears open tabs without a download", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const other = await context.newPage();
  await other.goto("/#settings");
  await other.getByRole("button", { name: /Time zone/ }).click();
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
    await expect(tab.locator(".settings,.checkIn,dialog")).toHaveCount(0);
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
    await page.goto(`/${slug}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    await expect(page.locator("body")).not.toContainText("demo@example.org");
    await noOverflow(page);
  }
  expect(calls).toEqual([]);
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
    page.getByRole("region", { name: "Daily check-in" }),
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
  await page.goto(`/#join=${"x".repeat(43)}`);
  const form = page.locator("form.enrolling");
  await expect(
    form.getByRole("button", { name: "Create my passkey" }),
  ).toBeVisible();
  await expect(page).toHaveURL(`${origin}/`);
  await expect(form.getByRole("textbox")).toHaveCount(1);
  await expect(form).toContainText("admin can access saved data");
  await noOverflow(page);
  await form.getByLabel("Email address").fill("invitee@example.org");
  const privacy = page.waitForEvent("popup");
  await form.getByRole("link", { name: "Details" }).click();
  const policy = await privacy;
  await expect(policy).toHaveURL(`${origin}/privacy`);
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
        loaded: ["Workouts", "Stress"],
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
  await expect(
    page.getByRole("region", { name: "Daily check-in" }),
  ).toHaveCount(1);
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
  await page.getByRole("link", { name: "Compare", exact: true }).click();
  await page.getByLabel("Activity or habit").selectOption("activity:Running");
  await page.getByLabel("Health outcome").selectOption("hrv");
  await expect(page.locator(".compare")).toContainText("No running logged");
  await expect(page.locator(".compare")).toContainText("Next morning");
  await noOverflow(page);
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

test("Overview gives both accounts the same optional mood and clarity controls", async ({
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
    const mood = page.getByRole("region", { name: "Daily check-in" });
    await expect(mood).toBeInViewport();
    await expect(
      mood
        .getByRole("group", { name: "Mood", exact: true })
        .getByRole("button"),
    ).toHaveCount(5);
    await expect(
      page.locator(".overviewStack > :first-child"),
    ).toHaveAccessibleName("Daily check-in");
    const clarity = mood.getByRole("group", { name: "Mental clarity" });
    await expect(clarity.getByRole("button")).toHaveText([
      "Foggy",
      "Normal",
      "Sharp",
    ]);
    await expect(mood.locator("[aria-pressed=true]")).toHaveCount(0);
    await expect(
      page.getByRole("button", {
        name: /Daily focus|Test reaction|Rate your work/,
      }),
    ).toHaveCount(0);
    const dialog = page.getByRole("dialog");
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
  const workouts = sample().workouts.map(({ lifts: _, ...workout }) => ({
    ...workout,
    detail: [],
  }));
  await db.saveWorkouts(owner, workouts, null, null, new Date());
  const other = "another-account";
  const first = page.locator(".overviewStack > :first-child");
  const arrange = page.getByRole("button", { name: "Arrange overview" });
  const dialog = page.getByRole("dialog", { name: "Arrange overview" });
  const up = dialog.getByRole("button", { name: "Move Daily check-in up" });
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  await page.goto("/");
  await arrange.press("Enter");
  await expect(save).toBeDisabled();
  await up.click();
  await expect(up).toBeDisabled();
  await noOverflow(page);
  await page.keyboard.press("Escape");
  await expect(arrange).toBeFocused();
  await expect(first).toHaveClass(/training/);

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
  await expect(first).toHaveAccessibleName("Daily check-in");
  const order = [
    "brief",
    "scores",
    "pulse",
    "mood",
    "metrics",
    "training",
    "activities",
    "trend",
  ];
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
  await expect(first).toHaveAccessibleName("Daily check-in");
  await arrange.click();
  await dialog.getByRole("button", { name: "Reset order" }).click();
  await save.click();
  await expect(first).toHaveClass(/training/);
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
  const grip = items
    .filter({ hasText: "Daily check-in" })
    .locator(".arrangeGrip");
  const target = items.filter({ hasText: "Oura scores" });
  await grip.dragTo(target, { targetPosition: { x: 22, y: 22 } });
  await expect(items.nth(1)).toHaveText("Daily check-in");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".scores")).toBeVisible();
  await expect(
    page.locator(".overviewStack > :nth-child(2)"),
  ).toHaveAccessibleName("Daily check-in");
  const { settings } = await db.dashboard(owner, "owner@example.org");
  expect(settings.overviewOrder).toEqual([
    "brief",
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
