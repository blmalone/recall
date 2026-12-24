import assert from "node:assert/strict";
import test from "node:test";
import { strToU8, zipSync } from "fflate";
import { parseStravaCSV, readStravaExport } from "../lib/strava-file";
import { activitySummary, stravaFile } from "../lib/strava-activity";
import {
  stravaClient,
  startStrava,
  finishStrava,
  refreshStrava,
  revokeStrava,
  fetchStravaPage,
  StravaRevoked,
} from "../lib/strava";

const header =
  "Activity ID,Activity Date,Activity Name,Activity Type,Activity Description,Elapsed Time,Distance,Filename,Elapsed Time,Moving Time,Distance,Elevation Gain,Average Heart Rate";
const csv = [
  header,
  '101,"Mar 7, 2026, 11:50:59 PM","Beach, path",Run,"private, note",900,3.2,route.gpx,900,825,5150.5,20,141',
  '102,"8 Mar 2026, 12:01:00 AM",Secret,Ride,,1200,3.8,,1200,1100,6040,0,',
  '102,"8 Mar 2026, 12:01:00 AM",Secret,Ride,,1200,3.8,,1200,1100,6040,0,',
  '103,"Feb 30, 2026, 3:04:05 PM",Secret,Run,,180,1.5,,180,120,2000,,',
  "104,2026-03-09 07:20:08,Secret,Strength Training,,1800,0,,1800,1600,,,",
].join("\r\n");
test("Strava exports use UTC, raw metric distance and selected fields, and collapse repeated IDs", async () => {
  const { items, skipped } = parseStravaCSV(csv);
  assert.equal(skipped, 1);
  assert.equal(items.length, 3);
  assert.equal(items[0].start, "2026-03-09T07:20:08.000Z");
  assert.equal(items[1].start, "2026-03-08T00:01:00.000Z");
  assert.equal(items[1].climb, 0);
  assert.deepEqual(items[2], {
    id: "101",
    sport: "Run",
    start: "2026-03-07T23:50:59.000Z",
    elapsed: 900,
    moving: 825,
    meters: 5150.5,
    climb: 20,
    bpm: 141,
  });
  assert.doesNotMatch(JSON.stringify(items), /Secret|Beach|route|private/);
  const single = parseStravaCSV(
    "Activity ID,Activity Date,Activity Type,Elapsed Time,Distance\n55,2026-06-08T11:32:08Z,Trail Run,2500,3.5",
  );
  assert.equal(single.items[0].meters, undefined);
  const zip = zipSync({
    "folder/activities.csv": strToU8(csv),
    "folder/activities/walk.fit": strToU8("private"),
    "folder/personal.csv": strToU8("private"),
  });
  assert.deepEqual(
    await readStravaExport(new File([new Uint8Array(zip)], "export.zip")),
    { items, skipped },
  );
  const duplicate = zipSync({
    "a/activities.csv": strToU8(csv),
    "b/activities.csv": strToU8(csv),
  });
  await assert.rejects(
    readStravaExport(new File([new Uint8Array(duplicate)], "file.zip")),
  );
  assert.throws(() => parseStravaCSV("wrong,file\n1,2"));
  assert.equal(stravaFile.safeParse([...items, items[1]]).success, false);
  assert.equal(
    activitySummary.safeParse({ ...items[0], route: "withheld" }).success,
    false,
  );
  assert.equal(
    activitySummary.safeParse({ ...items[0], id: "../../../other" }).success,
    false,
  );
});

const origin = "https://example.org";
const config = {
  STRAVA_CLIENT_ID: "123",
  STRAVA_CLIENT_SECRET: "fictional-example",
};
const grant = {
  athlete: 42,
  access: "temporary",
  refresh: "synthetic",
  clientId: "123",
  includePrivate: false,
  expires: Date.now() - 1000,
};
test("Strava authorization checks app, state, time, permission, refresh rotation and revocation", async (t) => {
  const before = { ...process.env };
  t.after(() => {
    for (const k of Object.keys(config)) {
      if (before[k] === undefined) delete process.env[k];
      else process.env[k] = before[k];
    }
  });
  delete process.env.STRAVA_CLIENT_ID;
  assert.equal(stravaClient(), undefined);
  assert.throws(() => startStrava(origin, null, false));
  Object.assign(process.env, config);
  const { url, pending } = startStrava(origin, null, false);
  const query = new URL(url).searchParams;
  assert.equal(query.get("scope"), "activity:read");
  assert.equal(query.get("redirect_uri"), origin + "/api/strava/callback");
  assert.equal(url.includes(config.STRAVA_CLIENT_SECRET), false);
  assert.equal(
    new URL(startStrava(origin, null, true).url).searchParams.get("scope"),
    "activity:read,activity:read_all",
  );
  const requests: { path: string; body: URLSearchParams; header: Headers }[] =
    [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(new URL(url).origin, "https://www.strava.com");
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    requests.push({
      path: new URL(url).pathname,
      body: init.body as URLSearchParams,
      header: new Headers(init.headers),
    });
    if (url.endsWith("/revoke")) return new Response();
    return Response.json({
      athlete: { id: 42, firstname: "secret" },
      access_token: "temp",
      refresh_token: "rotated" + requests.length,
      expires_at: Math.floor(Date.now() / 1000) + 7200,
    });
  });
  const params = {
    state: pending.state,
    code: "example",
    scope: "activity:read",
  };
  const q = new URLSearchParams(params);
  await assert.rejects(finishStrava(pending, origin + "/other", q));
  await assert.rejects(finishStrava({ ...pending, until: 0 }, origin, q));
  await assert.rejects(
    finishStrava({ ...pending, clientId: "555" }, origin, q),
  );
  for (const [key, value] of [
    ["state", "other"],
    ["scope", "read"],
    ["error", "access_denied"],
  ]) {
    const invalid = new URLSearchParams(params);
    invalid.set(key, value);
    await assert.rejects(finishStrava(pending, origin, invalid));
  }
  assert.equal(requests.length, 0);
  const token = await finishStrava(pending, origin, q);
  assert.equal(token.athlete, 42);
  assert.equal(token.includePrivate, false);
  assert.doesNotMatch(JSON.stringify(token), /secret/);
  assert.equal(await refreshStrava(token), token);
  const rotated = await refreshStrava({ ...token, expires: 0 });
  assert.equal(rotated.refresh, "rotated2");
  assert.equal(requests[1].body.get("refresh_token"), "rotated1");
  await revokeStrava(rotated);
  assert.equal(requests[2].path, "/oauth/revoke");
  assert.equal(requests[2].body.get("token"), "rotated2");
  assert.match(requests[2].header.get("authorization") ?? "", /^Basic /);
});

test("Strava reads are athlete-specific, omit GPS and private records by default and handle failures", async (t) => {
  const record = {
    id: 987,
    sport_type: "Run",
    athlete: { id: 42 },
    start_date: "2026-04-04T12:30:00Z",
    elapsed_time: 900,
    moving_time: 875,
    distance: 3040,
    name: "private name",
    map: { summary_polyline: "private track" },
  };
  let status = 200;
  let athlete = 42;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const parsed = new URL(url);
    assert.equal(parsed.pathname, "/api/v3/athlete/activities");
    assert.equal(parsed.searchParams.get("page"), "2");
    assert.equal(
      new Headers(init.headers).get("authorization"),
      "Bearer temporary",
    );
    if (status !== 200) return new Response("private error", { status });
    return Response.json([
      { ...record, athlete: { id: athlete } },
      { ...record, id: 988, visibility: "only_me" },
    ]);
  });
  const page = await fetchStravaPage(grant, 2);
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].sport, "Run");
  assert.equal(page.more, false);
  assert.doesNotMatch(JSON.stringify(page), /private|map|track|athlete/);
  assert.equal(
    (await fetchStravaPage({ ...grant, includePrivate: true }, 2)).items.length,
    2,
  );
  athlete = 55;
  await assert.rejects(fetchStravaPage(grant, 2));
  status = 429;
  await assert.rejects(fetchStravaPage(grant, 2), /15 minutes/);
  status = 401;
  await assert.rejects(fetchStravaPage(grant, 2), StravaRevoked);
});
