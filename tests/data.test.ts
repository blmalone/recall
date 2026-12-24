import test from "node:test";
import assert from "node:assert/strict";
import { dayAt, days, shift, validDay } from "../lib/calendar";
import { parseExport, habitChanges } from "../lib/habitkit";
import {
  buildModel,
  baseline,
  compare,
  format,
  mean,
  groupTrend,
} from "../lib/metrics";
import { seal, unseal } from "../lib/vault";
import { exampleWorkout, backup, sample } from "./fixtures";
import type { Dashboard } from "../lib/types";

function base(): Dashboard {
  return { ...sample(), ring: {}, habits: [], workouts: [], sources: {} };
}
test("calendar arithmetic uses local dates through DST and leap days", () => {
  assert.equal(shift("2026-03-08", 1), "2026-03-09");
  assert.equal(shift("2026-11-01", 1), "2026-11-02");
  assert.equal(dayAt("2026-03-08T04:59:59Z", "America/New_York"), "2026-03-07");
  assert.equal(dayAt("2026-03-09T04:00:00Z", "America/New_York"), "2026-03-09");
  assert.equal(days("2024-02-28", "2024-03-01").length, 3);
  assert.equal(validDay("2026-02-29"), false);
});
test("grouped overlays use each metric’s actual count, keep zero and leave empty months blank", () => {
  const { steps, hrv } = buildModel(base()).metrics;
  steps.values = { "2024-01-29": 0, "2024-01-31": 100, "2024-03-06": 600 };
  hrv.values = { "2024-01-31": 39, "2024-02-29": 44 };
  const plot = groupTrend(
    days("2024-01-29", "2024-03-07"),
    [steps, hrv],
    "month",
  );
  assert.deepEqual(plot.dates, ["2024-01-29", "2024-02-01", "2024-03-01"]);
  assert.deepEqual(plot.series[0].values, {
    "2024-01-29": 50,
    "2024-03-01": 600,
  });
  assert.deepEqual(plot.series[1].values, {
    "2024-01-29": 39,
    "2024-02-01": 44,
  });
  assert.deepEqual(plot.periods, {
    "2024-01-29": { end: "2024-01-31", counts: [2, 1], partial: true },
    "2024-02-01": { end: "2024-02-29", counts: [0, 1] },
    "2024-03-01": { end: "2024-03-07", counts: [1, 0], partial: true },
  });
  assert.equal(steps.values["2024-01-29"], 0);
  assert.equal(
    format(buildModel(base()).metrics.workouts, 1 / 31),
    "0.03 sessions",
  );
});
test("weeks start on Monday without losing partial weeks or splitting at a year boundary", () => {
  const { hrv } = buildModel(base()).metrics;
  hrv.values = { "2025-12-31": 50, "2026-01-01": 80 };
  const plot = groupTrend(days("2025-12-28", "2026-01-06"), [hrv], "week");
  assert.deepEqual(plot.dates, ["2025-12-28", "2025-12-29", "2026-01-05"]);
  assert.deepEqual(plot.series[0].values, { "2025-12-29": 65 });
  assert.equal(plot.periods["2025-12-29"].end, "2026-01-04");
});
test("HabitKit v2 retains local dates, daily quantities and targets and omits private notes", () => {
  const file = backup();
  file.completions.push(file.completions[0]);
  const habits = parseExport(JSON.stringify(file));
  assert.equal(habits.length, 2);
  assert.deepEqual(habits[0].values, { "2026-03-01": 12 });
  assert.equal(habits[0].targets?.[0].amount, 10);
  assert.deepEqual(habits[1].values, { "2026-03-02": 1 });
  assert.ok(!JSON.stringify(habits).includes("note"));
  assert.deepEqual(habitChanges(habits, parseExport(JSON.stringify(file))), {
    lost: 0,
    changed: 0,
    removed: 0,
    added: 0,
    newEntries: 0,
    entries: 2,
  });
  const prior = parseExport(JSON.stringify(backup()));
  habits[0].values["2026-03-01"] = 11;
  assert.equal(habitChanges(prior, habits).lost, 1);
  assert.equal(habitChanges(prior, habits.slice(1)).removed, 1);
});
test("invalid dates, partial exports, unknown quantities and conflicting IDs fail closed", () => {
  const b = backup();
  for (const row of [
    { habitId: "absent" },
    { date: "2026-02-32" },
    { amountOfCompletions: -1 },
    { amountOfCompletions: undefined },
  ]) {
    assert.throws(() =>
      parseExport(
        JSON.stringify({
          ...b,
          completions: [{ ...b.completions[0], ...row }],
        }),
      ),
    );
  }
  b.completions.push({ ...b.completions[0], amountOfCompletions: 123 });
  assert.throws(() => parseExport(JSON.stringify(b)));
  for (const bad of ["[]", "{}", "{", "null"])
    assert.throws(() => parseExport(bad));
});
test("prior 30 calendar days exclude today, count zero, and skip missing observations", () => {
  const data = base();
  data.ring = {
    "2026-01-01": { steps: 9999 },
    "2026-01-02": { steps: 0 },
    "2026-01-21": { hrv: 5 },
    "2026-01-31": { steps: 100 },
    "2026-02-01": { steps: 1000 },
  };
  const { metrics } = buildModel(data, "2026-02-01");
  assert.deepEqual(baseline(metrics.steps, "2026-02-01"), { avg: 50, n: 2 });
  assert.deepEqual(mean([]), { avg: undefined, n: 0 });
  assert.equal(format(metrics.hrv, 1e-13, true), "0 ms");
  assert.equal(format(metrics.sleep, 75), "1h 15m");
});
test("training coverage starts on the first local session day, ends at sync, and pairs the next morning", () => {
  const data = base();
  data.workouts = [
    { ...exampleWorkout("2026-03-08"), start: "2026-03-08T04:00:00Z" },
    exampleWorkout("2026-03-07"),
    exampleWorkout("2026-03-09"),
  ];
  data.sources.hevy = {
    synced: "2026-03-11T12:00:00Z",
    connected: true,
    revision: "test",
  };
  data.ring = {
    "2026-03-07": { hrv: 1 },
    "2026-03-08": { hrv: 51 },
    "2026-03-09": { hrv: 41 },
    "2026-03-10": { hrv: 61 },
  };
  const { metrics, today } = buildModel(data, "2026-03-12");
  assert.deepEqual(metrics.workouts.values, {
    "2026-03-07": 2,
    "2026-03-08": 0,
    "2026-03-09": 1,
    "2026-03-10": 0,
  });
  assert.equal(metrics.volume.values["2026-03-07"], 1440);
  assert.deepEqual(
    compare(metrics.workouts, metrics.hrv, days("2026-03-06", today), 1, today),
    {
      yes: { avg: 56, n: 2 },
      no: { avg: 41, n: 1 },
      difference: 15,
      missing: 1,
      unknown: 2,
      total: 3,
    },
  );
});
test("habits use valid tracking dates, explicit zeros, skipped days and time-specific goals", () => {
  const data = base();
  data.habits = parseExport(JSON.stringify(backup()));
  const h = data.habits[0];
  Object.assign(h.values, { "2026-03-03": 3, "2026-03-04": 0 });
  h.skipped = ["2026-03-05"];
  h.targets?.unshift({ amount: 1, start: "2026-03-06" });
  h.values["2026-03-06"] = 1;
  data.habits[1].values["2026-03-05"] = 1;
  data.ring = {
    "2026-03-01": { steps: 100 },
    "2026-03-02": { steps: 10 },
    "2026-03-03": { steps: 25 },
    "2026-03-04": { steps: 40 },
    "2026-03-05": { steps: 999 },
    "2026-03-06": { steps: 120 },
  };
  const { metrics, today } = buildModel(data, "2026-03-09");
  const group = metrics["habit:books"];
  const range = days("2026-03-01", today);
  assert.equal(group.values["2026-03-05"], undefined);
  const result = compare(group, metrics.steps, range, 0, today, h);
  assert.deepEqual(result, {
    yes: { avg: 110, n: 2 },
    no: { avg: 25, n: 3 },
    unknown: 3,
    missing: 0,
    difference: 85,
    total: 5,
  });
  assert.equal(compare(group, metrics.steps, range, 0, today).yes.n, 3);
  assert.equal(
    compare(group, metrics.hrv, range, 1, today).difference,
    undefined,
  );
});
test("encrypted credentials are bound to the owner and service, with fresh nonces", () => {
  process.env.HEALTH_ENCRYPTION_KEY = "ac".repeat(32);
  const encrypted = seal("test", "oura", { secret: "fixture" });
  assert.ok(!encrypted.includes("fixture"));
  assert.notEqual(encrypted, seal("test", "oura", { secret: "fixture" }));
  assert.deepEqual(unseal("test", "oura", encrypted), { secret: "fixture" });
  assert.throws(() => unseal("other", "oura", encrypted));
  assert.throws(() => unseal("test", "hevy", encrypted));
  const bytes = Buffer.from(encrypted, "base64url");
  bytes[18] ^= 1;
  assert.throws(() => unseal("test", "oura", bytes.toString("base64url")));
  delete process.env.HEALTH_ENCRYPTION_KEY;
  assert.throws(() => seal("x", "y", "z"));
});
test("folder refresh reads only the newest named daily backup and fails with no permission", async () => {
  const { newest, readFile } = await import("../app/folder");
  const calls: string[] = [];
  const directory = {
    queryPermission: async () => "prompt" as PermissionState,
    requestPermission: async () => "granted" as PermissionState,
    async *values() {
      for (const name of [
        "habitkit_backup_abc_1788529000000.json",
        "unrelated_file.json",
        "habitkit_backup_abc_1788528000000.json",
      ]) {
        yield {
          kind: "file",
          name,
          async getFile() {
            calls.push(name);
            return new File([JSON.stringify(backup())], name);
          },
        };
      }
    },
  };
  const result = await newest(directory);
  assert.equal((await readFile(result.file)).length, 2);
  assert.equal(result.backupAt, 1788529000000);
  assert.deepEqual(calls, ["habitkit_backup_abc_1788529000000.json"]);
  let prompted = false;
  await assert.rejects(
    newest(
      {
        ...directory,
        requestPermission: async () => {
          prompted = true;
          return "granted";
        },
      },
      false,
    ),
    /Allow read access/,
  );
  assert.equal(prompted, false);
  await assert.rejects(
    newest({ ...directory, requestPermission: async () => "denied" }),
    /Allow read access/,
  );
  assert.equal(calls.length, 1);
});

test("Oura workout comparisons require evidence of wear on a completed day without a log", () => {
  const data = sample();
  data.ring = {
    "2026-02-01": { steps: 14, nonWear: 0 },
    "2026-02-02": { ringWorkouts: 2 },
    "2026-02-03": { steps: 54, nonWear: 80 },
    "2026-02-04": { steps: 12, nonWear: 780 },
    "2026-02-05": { steps: 63 },
    "2026-02-06": { steps: 35, nonWear: 0 },
  };
  const m = buildModel(data, "2026-02-06").metrics;
  assert.deepEqual(m.ringWorkouts.values, { "2026-02-02": 2, "2026-02-03": 0 });
  assert.equal(format(m.bedtime, -5), "23:55");
  assert.equal(format(m.bedtime, 5), "00:05");
  assert.equal(format(m.bedtime, -10, true), "−10m");
});
