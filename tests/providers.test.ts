import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { authorize, finish, history, renew, heartRates } from "../lib/oura";
import { workouts } from "../lib/hevy";
import type { Problem } from "../lib/types";

const client = { clientId: "synthetic", clientSecret: "test-value" };
const origin = "https://example.test";
test("Oura requests only Daily and Stress, binds PKCE/state/redirect and rotates refresh tokens", async (t) => {
  const { url, pending } = authorize(client, origin, null);
  const params = new URL(url).searchParams;
  assert.equal(params.get("scope"), "daily stress");
  assert.equal(
    params.get("code_challenge"),
    createHash("sha256").update(pending.verifier).digest("base64url"),
  );
  assert.equal(url.includes(client.clientSecret), false);
  const q = new URLSearchParams({ code: "fake", state: pending.state });
  assert.throws(() =>
    finish(pending, origin, new URLSearchParams({ code: "fake" })),
  );
  assert.throws(() => finish(pending, "https://different.example", q));
  assert.throws(() => finish({ ...pending, until: 0 }, origin, q));
  const bodies: URLSearchParams[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      assert.equal(url, "https://api.ouraring.com/oauth/token");
      assert.equal(options.redirect, "error");
      bodies.push(options.body as URLSearchParams);
      return Response.json({
        access_token: "temporary",
        expires_in: 7200,
        refresh_token: "next-" + bodies.length,
        scope: "daily",
      });
    },
  );
  const token = await finish(pending, origin, q);
  const updated = await renew(token);
  assert.equal(bodies[0].get("code_verifier"), pending.verifier);
  assert.equal(bodies[1].get("refresh_token"), "next-1");
  assert.equal(updated.refresh, "next-2");
});
test("Oura accepts extended, namespaced and omitted scopes without adding unrequested permissions", async (t) => {
  const { url, pending } = authorize(client, origin, null, true);
  const scopes = new URL(url).searchParams.get("scope")?.split(" ");
  assert.deepEqual(scopes, [
    "daily",
    "stress",
    "heartrate",
    "workout",
    "session",
    "spo2",
    "heart_health",
  ]);
  let scope: string | string[] | undefined;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      access_token: "fixture",
      refresh_token: "fixture-refresh",
      expires_in: "600",
      scope,
    }),
  );
  const complete = () =>
    finish(
      pending,
      origin,
      new URLSearchParams({ code: "fixture", state: pending.state }),
    );
  assert.deepEqual((await complete()).scopes, scopes);
  scope = "extapi:daily extapi:stress extapi:email";
  assert.deepEqual((await complete()).scopes, ["daily", "stress"]);
  scope = ["daily", "spo2"];
  assert.deepEqual((await complete()).scopes, ["daily", "spo2"]);
  scope = "stress";
  await assert.rejects(complete(), /Daily/);
});
test("Oura pages merge by date and select only the longest main sleep, converting seconds", async (t) => {
  const day = "2026-06-11";
  const endpoints: Record<string, object[]> = {
    daily_activity: [
      {
        day,
        score: 79,
        steps: 0,
        active_calories: 312,
        medium_activity_time: 3600,
        high_activity_time: 120,
      },
    ],
    daily_stress: [{ day, stress_high: 3900, recovery_high: null }],
    daily_resilience: [],
    daily_sleep: [{ day, score: 85 }],
    daily_readiness: [{ day, score: 91, temperature_deviation: -0.2 }],
    sleep: [
      { day, type: "sleep", total_sleep_duration: 1800 },
      {
        day,
        type: "long_sleep",
        average_hrv: 39,
        total_sleep_duration: 21000,
        efficiency: 95,
      },
    ],
  };
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async (url: URL, init: RequestInit) => {
      assert.equal(url.origin, "https://api.ouraring.com");
      assert.equal(url.searchParams.get("end_date"), "2026-06-12");
      assert.equal(
        new Headers(init.headers).get("authorization"),
        "Bearer fixture",
      );
      const key = url.pathname.split("/").pop() as string;
      if (url.searchParams.get("next_token") === "two")
        return Response.json({
          data: [
            {
              day,
              type: "long_sleep",
              total_sleep_duration: 27000,
              average_hrv: 68,
              lowest_heart_rate: 47,
              rem_sleep_duration: 6000,
            },
            {
              day,
              type: "late_nap",
              average_hrv: 999,
              total_sleep_duration: 29000,
            },
          ],
        });
      return Response.json({
        data: endpoints[key],
        next_token: key === "sleep" ? "two" : null,
      });
    },
  );
  const result = await history("fixture", "2026-06-01", day);
  assert.equal(mock.mock.callCount(), 7);
  assert.equal(result.stressAvailable, true);
  assert.deepEqual(result.ring, {
    [day]: {
      activity: 79,
      steps: 0,
      activeCalories: 312,
      activeMinutes: 62,
      mediumMinutes: 60,
      highMinutes: 2,
      stress: 65,
      sleepScore: 85,
      readiness: 91,
      temperature: -0.2,
      sleep: 450,
      hrv: 68,
      rhr: 47,
      rem: 100,
    },
  });
});
test("declining Stress leaves daily data usable, but denial of Daily stops the request", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async (url: URL) => {
    if (url.pathname.endsWith("/daily_stress"))
      return new Response(null, { status: 403 });
    const data = url.pathname.endsWith("/daily_readiness")
      ? [{ day: "2026-04-02", score: 89 }]
      : [];
    return Response.json({ data });
  });
  assert.deepEqual(await history("fixture", "2026-04-01", "2026-04-02"), {
    ring: { "2026-04-02": { readiness: 89 } },
    stressAvailable: false,
    unavailable: ["Stress"],
    loaded: [
      "Activity",
      "Readiness",
      "Resilience",
      "Sleep periods",
      "Sleep scores",
    ],
  });
  request.mock.mockImplementation(
    async () => new Response(null, { status: 403 }),
  );
  await assert.rejects(
    history("fixture", "2026-04-01", "2026-04-02"),
    /rejected/,
  );
});
test("a broken Oura cursor aborts instead of silently truncating", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ data: [], next_token: "stuck" }),
  );
  await assert.rejects(
    history("fixture", "2025-01-01", "2026-01-01"),
    /repeated/,
  );
});
const item = {
  id: "synthetic",
  title: "Training",
  start_time: "2026-03-03T14:00:00Z",
  end_time: "2026-03-03T14:59:00Z",
  description: "private",
  exercises: [
    {
      title: "Press",
      notes: "omit",
      sets: [
        { type: "normal", weight_kg: 20, reps: 12 },
        { type: "normal", weight_kg: null, reps: 6 },
      ],
    },
    {
      title: "Run",
      sets: [{ type: "normal", duration_seconds: 900, distance_meters: 2000 }],
    },
  ],
};
test("Hevy personal-key pagination, weight volume, bodyweight and timed sets", async (t) => {
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get("api-key"), "test");
    const page = Number(new URL(url).searchParams.get("page"));
    return Response.json({
      page_count: 2,
      page,
      workouts: [{ ...item, id: String(page) }],
    });
  });
  const all = await workouts("test");
  assert.equal(all.length, 2);
  const w = all[0];
  assert.equal(w.volume, 240);
  assert.equal(w.sets, 3);
  assert.equal(w.reps, 18);
  assert.equal(w.minutes, 59);
  assert.equal(w.detail[1].sets[0].meters, 2000);
  assert.ok(!JSON.stringify(w).includes("private"));
  assert.ok(!JSON.stringify(w).includes("omit"));
});
test("Hevy rejects inconsistent history and sanitises provider errors", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async (url: string) =>
    Response.json({
      page: Number(new URL(url).searchParams.get("page")),
      page_count: 2,
      workouts: [item],
    }),
  );
  await assert.rejects(workouts("test"), /history changed/);
  mock.mock.mockImplementation(
    async () => new Response("secret material", { status: 429 }),
  );
  await assert.rejects(
    workouts("test"),
    (e: Problem) => e.status === 429 && !e.message.includes("secret material"),
  );
});

test("expanded Oura summaries keep only approved scalar fields and deduplicate extra pages", async (t) => {
  const day = "2026-03-25";
  const fake: Record<string, object[]> = {
    daily_spo2: [
      {
        day,
        spo2_percentage: { average: 97.25 },
        breathing_disturbance_index: 2,
      },
    ],
    daily_resilience: [
      {
        day,
        contributors: { daytime_recovery: 40, sleep_recovery: 70, stress: 62 },
      },
    ],
    daily_cardiovascular_age: [
      { day, vascular_age: 38, pulse_wave_velocity: 6.25 },
    ],
    vO2_max: [{ day, vo2_max: 50 }],
    daily_sleep: [{ day, contributors: { restfulness: 90, deep_sleep: null } }],
    daily_readiness: [
      { day, contributors: { recovery_index: 75, hrv_balance: 65 } },
    ],
    workout: [
      {
        day,
        id: "a",
        start_datetime: "2026-03-25T12:00:00Z",
        end_datetime: "2026-03-25T12:30:00Z",
        activity: "outdoor_running",
        intensity: "moderate",
        source: "autodetected",
        calories: 100,
        distance: 2500,
        label: "never read",
      },
      {
        day,
        id: "b",
        activity: "walking",
        source: "unrecognized_source",
        start_datetime: "2026-03-25T14:00:00Z",
        end_datetime: "2026-03-25T14:25:00Z",
        calories: 25,
      },
    ],
    session: [
      {
        day,
        start_datetime: "2026-03-25T10:00:00Z",
        end_datetime: "2026-03-25T10:10:00Z",
      },
    ],
    sleep: [
      {
        day,
        type: "long_sleep",
        bedtime_start: "2026-03-24T23:45:00-04:00",
        bedtime_end: "2026-03-25T07:20:00-04:00",
        total_sleep_duration: 22500,
      },
    ],
  };
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    const k = url.pathname.split("/").at(-1) ?? "";
    const fields = url.searchParams.get("fields") ?? "";
    assert.doesNotMatch(
      fields,
      /label|mood|ring_id|^heart_rate$|location|note/,
    );
    const second = url.searchParams.has("next_token");
    if (k === "workout") {
      for (const field of ["source", "intensity", "activity"])
        assert.ok(fields.split(",").includes(field));
    }
    return Response.json({
      data: second ? [fake.workout[1]] : (fake[k] ?? []),
      next_token: k === "workout" && !second ? "second" : null,
    });
  });
  const view = await history("fake", day, day, [
    "daily",
    "stress",
    "spo2",
    "session",
    "workout",
    "heart_health",
  ]);
  assert.equal(view.loaded.length, 11);
  assert.deepEqual(view.unavailable, []);
  assert.equal(view.activities?.length, 2);
  assert.equal(view.activities?.[0].sport, "Walking");
  assert.equal(view.activities?.[0].source, undefined);
  assert.deepEqual(view.activities?.[1], {
    day,
    sport: "Outdoor running",
    time: "12:00",
    elapsed: 1800,
    effort: "moderate",
    source: "Auto-detected",
    meters: 2500,
    kcal: 100,
  });
  assert.doesNotMatch(JSON.stringify(view), /never read|unrecognized_source/);
  assert.deepEqual(view.ring[day], {
    oxygen: 97.25,
    breathingDisturbance: 2,
    dayRecovery: 40,
    sleepRecovery: 70,
    stressBalance: 62,
    vascularAge: 38,
    pulseWave: 6.25,
    vo2: 50,
    restfulness: 90,
    recoveryIndex: 75,
    hrvBalance: 65,
    ringWorkouts: 2,
    workoutMinutes: 55,
    workoutCalories: 125,
    workoutDistance: 2.5,
    sessions: 1,
    sessionMinutes: 10,
    sleep: 375,
    bedtime: -15,
    wakeTime: 440,
  });
});
test("sampled heart rate follows cursors, attributes UTC instants to local days and skips invalid samples", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async (url: URL) => {
    assert.equal(url.pathname, "/v2/usercollection/heartrate");
    if (url.searchParams.has("next_token"))
      return Response.json({
        data: [
          { timestamp: "2026-03-09T03:15:00Z", source: "workout", bpm: 132 },
          { timestamp: "2026-03-09T04:15:00Z", source: "awake", bpm: 46 },
        ],
      });
    return Response.json({
      data: [
        { timestamp: "2026-03-08T04:30:00Z", source: "awake", bpm: 52 },
        { timestamp: "2026-03-08T05:30:00Z", source: "awake", bpm: 60 },
        { timestamp: "2026-03-08T13:30:00Z", source: "awake", bpm: 72 },
        { timestamp: "2026-03-08T14:30:00Z", source: "sleep", bpm: 0 },
      ],
      next_token: "two",
    });
  });
  const { ring: pulse, trace } = await heartRates(
    "fake",
    "2026-03-08",
    "2026-03-08",
    "America/New_York",
  );
  assert.equal(mock.mock.callCount(), 2);
  assert.equal(trace, undefined);
  assert.deepEqual(pulse, {
    "2026-03-08": {
      dailyHeart: 88,
      awakeHeart: 66,
      workoutHeart: 132,
      lowestHeart: 60,
      peakHeart: 132,
    },
  });
});
test("an optional endpoint outage discards its partial page, with no extra permissions assumed", async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    const name = url.pathname.split("/").at(-1) ?? "";
    calls.push(name);
    if (url.searchParams.has("next_token"))
      return new Response(null, { status: 503 });
    const day = "2026-07-14";
    if (name === "workout")
      return Response.json({
        data: [{ day, id: "one" }],
        next_token: "another",
      });
    return Response.json({
      data: name === "daily_sleep" ? [{ day, score: 86 }] : [],
    });
  });
  const view = await history("fake", "2026-07-01", "2026-07-31", [
    "daily",
    "workout",
  ]);
  assert.deepEqual(view.unavailable, ["Workouts"]);
  assert.deepEqual(view.ring, { "2026-07-14": { sleepScore: 86 } });
  assert.equal(calls.includes("daily_spo2"), false);
  assert.equal(calls.includes("daily_stress"), false);
});

test("Oura heart-rate requests stay below 30 days and keep a shared boundary exactly once", async (t) => {
  const calls = t.mock.method(globalThis, "fetch", async (url: URL) => {
    const begin = Date.parse(url.searchParams.get("start_datetime") ?? "");
    const end = Date.parse(url.searchParams.get("end_datetime") ?? "");
    const rows = [
      { timestamp: "2026-01-29T00:00:00Z", bpm: 75, source: "awake" },
      { timestamp: "2026-01-29T01:00:00Z", bpm: 105, source: "awake" },
    ];
    if (end - begin > 30 * 86400000) return new Response(null, { status: 400 });
    return Response.json({
      data: rows.filter(
        (r) =>
          Date.parse(r.timestamp) >= begin && Date.parse(r.timestamp) <= end,
      ),
    });
  });
  const { ring: result, trace } = await heartRates(
    "fake",
    "2026-01-01",
    "2026-04-01",
    "UTC",
    "2026-01-29",
  );
  assert.deepEqual(
    trace?.points.map(([, v]) => v),
    [75, 105],
  );
  assert.equal(calls.mock.callCount(), 4);
  assert.equal(result["2026-01-29"].dailyHeart, 90);
});
