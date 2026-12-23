import assert from "node:assert/strict";
import test from "node:test";
import { zipSync, strToU8 } from "fflate";
import { parseOuraFile } from "../lib/archive";
const file = (entry: Record<string, string>) => {
  const data = zipSync(
    Object.fromEntries(Object.entries(entry).map(([k, v]) => [k, strToU8(v)])),
  );
  return new File([new Uint8Array(data)], "export.zip");
};
const demo = {
  "data/daily_sleep.csv":
    "day;score;contributors;note\n2026-05-01;77;{'total_sleep': 92, 'timing': None};private\n",
  "data/dailyreadiness.csv":
    "day;score;temperature_deviation;contributors.sleep_balance\n2026-05-01;90;-0.14;76",
  "data/sleepmodel.csv":
    "day;type;bedtime_start;bedtime_end;total_sleep_duration;average_hrv\n2026-05-01;long_sleep;2026-04-30T23:00:00-04:00;2026-05-01T07:00:00-04:00;27000;60\n2026-05-01;late_nap;;;3600;77",
  "data/dailyactivity.csv":
    "day,steps,medium_activity_time,high_activity_time,non_wear_time\n2026-05-01,0,600,3540,\n",
  "data/dailyspo2.csv": 'day;spo2_percentage\n2026-05-01;"{""average"": 97.5}"',
  "data/workout.csv":
    "day;id;start_datetime;end_datetime;calories;note\n2026-05-01;first;2026-05-01T11:00Z;2026-05-01T12:00Z;140;private\n2026-05-01;first;2026-05-01T11:00Z;2026-05-01T12:00Z;140;private",
  "data/heartrate.csv":
    "bpm;timestamp;source\n65;2026-05-02T02:00:00;awake\n105;2026-05-02T03:01:00+00:00;workout",
  "data/enhancedtag.csv": "day;note\n2026-03-01;private",
  "data/personalinfo.csv": "private",
};
test("personal Oura ZIP converts selected numeric fields, keeps zero and omits notes, identifiers and raw samples", async () => {
  const result = await parseOuraFile(file(demo), "America/New_York");
  assert.deepEqual(result, {
    skipped: 0,
    ring: {
      "2026-05-01": {
        sleepScore: 77,
        totalSleepScore: 92,
        readiness: 90,
        temperature: -0.14,
        sleepBalance: 76,
        sleep: 450,
        hrv: 60,
        bedtime: -60,
        wakeTime: 420,
        steps: 0,
        mediumMinutes: 10,
        highMinutes: 59,
        activeMinutes: 69,
        oxygen: 97.5,
        ringWorkouts: 1,
        workoutMinutes: 60,
        workoutCalories: 140,
        awakeHeart: 65,
        workoutHeart: 105,
        lowestHeart: 65,
        peakHeart: 105,
        dailyHeart: 85,
      },
    },
  });
  assert.doesNotMatch(JSON.stringify(result), /private|first|timestamp/);
});
test("single CSV, duplicates, unsupported, empty and malformed archives", async () => {
  const csv = new File(
    ["day,score\r\n2026-05-01,72\r\ninvalid,90"],
    "DailySleep.csv",
  );
  assert.deepEqual(await parseOuraFile(csv, "UTC"), {
    ring: { "2026-05-01": { sleepScore: 72 } },
    skipped: 1,
  });
  await assert.rejects(
    parseOuraFile(
      file({ ...demo, "another/dailysleep.csv": "day;score" }),
      "UTC",
    ),
    /Duplicate/,
  );
  await assert.rejects(
    parseOuraFile(file({ "personalinfo.csv": "private" }), "UTC"),
    /No supported/,
  );
  await assert.rejects(
    parseOuraFile(new File(["invalid"], "wrong.zip"), "UTC"),
  );
  await assert.rejects(
    parseOuraFile(
      new File(["day;score\n2026-04-04;bad"], "dailysleep.csv"),
      "UTC",
    ),
  );
});
