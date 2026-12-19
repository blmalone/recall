import { Effect } from "effect";
import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { randomBytes } from "node:crypto";

test("production rejects local mode, missing sessions, unverified and non-owner accounts", async () => {
  Object.assign(process.env, {
    NODE_ENV: "production",
    APP_URL: "https://example.org",
    ALTERNATE_APP_URL: "https://learn.example.org",
    ALLOWED_EMAIL: "learner@example.org",
    GOOGLE_CLIENT_ID: "fixture",
    GOOGLE_CLIENT_SECRET: "fixture",
    DATABASE_URL: "unused",
    SESSION_SECRET: randomBytes(32).toString("hex"),
    RECALL_LOCAL: "true",
  });
  delete process.env.GOOGLE_SUB;
  const auth = await import("../lib/auth");
  const req = (token = "", host = "example.org") =>
    new NextRequest("https://example.org/", {
      headers: { host, cookie: auth.cookie + "=" + token },
    });
  const identity = (request: NextRequest) =>
    Effect.runPromise(auth.identity(request));
  const sign = (email: string, sub: string, origin = "https://example.org") =>
    Effect.runPromise(auth.sign(email, sub, origin));
  assert.equal(auth.local, false);
  assert.equal(auth.permitted("learner@example.org", false), false);
  assert.equal(auth.permitted("other@example.org", true), false);
  assert.equal(
    auth.permitted("learner@example.org", true, "example.org"),
    true,
  );
  assert.equal(await identity(req()), undefined);
  const token = await sign("learner@example.org", "student");
  assert.equal(await identity(req(token, "unexpected.example.org")), undefined);
  assert.equal((await identity(req(token)))?.owner, "student");
  assert.equal(await identity(req(token, "learn.example.org")), undefined);
  const alternate = await sign(
    "learner@example.org",
    "student",
    "https://learn.example.org",
  );
  assert.equal(
    (await identity(req(alternate, "learn.example.org")))?.owner,
    "student",
  );
  assert.equal(await identity(req(alternate)), undefined);
  assert.equal(
    await identity(req(await sign("other@example.org", "other"))),
    undefined,
  );
});
