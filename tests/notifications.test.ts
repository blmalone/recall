import assert from "node:assert/strict";
import test from "node:test";
import { createHmac, randomUUID } from "node:crypto";
import {
  validHevyDelivery,
  hevyAuthorization,
  validOuraDelivery,
  registerOura,
  challenge,
  ouraDelivery,
  hevyDelivery,
} from "../lib/notifications";
import { workoutChanges } from "../lib/hevy";

test("notification credentials are bound to one connection and signed Oura payloads expire", () => {
  const header = hevyAuthorization("owner", "vault");
  assert.ok(validHevyDelivery("owner", "vault", header));
  assert.ok(!validHevyDelivery("other", "vault", header));
  assert.ok(!validHevyDelivery("owner", "new", header));
  assert.ok(!validHevyDelivery("owner", "vault", null));
  const now = Date.now(),
    timestamp = String(now);
  const body = JSON.stringify({
    data_type: "daily_sleep",
    event_type: "update",
  });
  const headers = new Headers({
    "x-oura-timestamp": timestamp,
    "x-oura-signature": createHmac("sha256", "test")
      .update(timestamp + body)
      .digest("hex")
      .toUpperCase(),
  });
  assert.ok(validOuraDelivery("test", headers, body, now));
  assert.ok(!validOuraDelivery("test", headers, body + " ", now));
  assert.ok(!validOuraDelivery("test", headers, body, now + 301000));
  assert.ok(ouraDelivery.safeParse(JSON.parse(body)).success);
  assert.ok(!hevyDelivery.safeParse({ workoutId: "malformed" }).success);
});

test("Oura registration is idempotent, answers the official challenge and ignores unrelated destinations", async (t) => {
  const client = {
    clientId: "demo",
    clientSecret: "secret",
    access: "none",
    refresh: "none",
    expires: 0,
    scopes: ["daily"],
  };
  const configured: object[] = [];
  let created = 0;
  t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    assert.equal(url, "https://api.ouraring.com/v2/webhook/subscription");
    assert.equal(opts.redirect, "error");
    if (opts.method === "GET") return Response.json(configured);
    const { verification_token, ...entry } = JSON.parse(String(opts.body));
    const q = new URLSearchParams({ verification_token, challenge: "random" });
    assert.equal(challenge("secret", "owner", q), "random");
    assert.equal(challenge("secret", "other", q), null);
    const value = {
      ...entry,
      id: randomUUID(),
      expiration_time: new Date(Date.now() + 30 * 86400000).toISOString(),
    };
    configured.push(value);
    created++;
    return Response.json(value);
  });
  const first = await registerOura("owner", client, "https://example.org");
  assert.equal(first.count, 12);
  assert.equal(created, 12);
  await registerOura("owner", client, "https://example.org");
  assert.equal(created, 12);
});

test("Hevy events normalize updates and prefer the most recent edit or deletion", async (t) => {
  const date = "2026-07-10T12:05:00Z";
  const workout = {
    id: "abc",
    title: "Demo",
    start_time: date,
    end_time: date,
    exercises: [],
  };
  t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    const q = new URL(url);
    assert.equal(q.pathname, "/v1/workouts/events");
    assert.equal(q.searchParams.get("since"), date);
    assert.equal(new Headers(opts.headers).get("api-key"), "fake");
    const page = Number(q.searchParams.get("page"));
    return Response.json({
      page_count: 2,
      page,
      events:
        page === 1
          ? [
              { type: "deleted", id: "gone" },
              { type: "updated", workout },
            ]
          : [
              { type: "updated", workout: { ...workout, id: "gone" } },
              { type: "updated", workout: { ...workout, title: "old" } },
            ],
    });
  });
  const events = await workoutChanges("fake", new Date(date));
  assert.equal(events.get("gone"), null);
  assert.equal(events.get("abc")?.title, "Demo");
});
