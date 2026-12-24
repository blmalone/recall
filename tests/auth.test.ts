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

test("provider notifications share the login host allowlist and require authentication on both configured domains", async () => {
  const { POST } = await import("../app/api/hooks/[provider]/route");
  process.env.HEALTH_WEBHOOK_OWNER = "student";
  try {
    for (const provider of ["hevy", "oura"]) {
      for (const host of [
        "example.org",
        "learn.example.org",
        "untrusted.example.org",
      ]) {
        const response = await POST(
          new NextRequest("https://" + host + "/api/hooks/" + provider, {
            method: "POST",
            headers: { host },
            body: "{}",
          }),
          { params: Promise.resolve({ provider }) },
        );
        assert.equal(
          response.status,
          host === "untrusted.example.org" ? 404 : 401,
        );
        assert.match(response.headers.get("cache-control") ?? "", /no-store/);
      }
    }
  } finally {
    delete process.env.HEALTH_WEBHOOK_OWNER;
  }
});

test("logout expires the host-only session and pending authorizations with the required secure attributes", async () => {
  const { POST } = await import("../app/auth/[step]/route");
  const logout = (origin: string) =>
    POST(
      new NextRequest("https://example.org/auth/logout", {
        method: "POST",
        headers: { host: "example.org", origin },
      }),
    );
  for (const origin of ["https://other.example.org", "null", ""]) {
    const rejected = await logout(origin);
    assert.equal(rejected.status, 403);
    assert.equal(rejected.headers.has("set-cookie"), false);
    assert.match(rejected.headers.get("cache-control") ?? "", /no-store/);
    assert.deepEqual(await rejected.json(), { signedOut: false });
  }
  const result = await logout("https://example.org");
  assert.equal(result.status, 200);
  assert.equal(result.headers.has("location"), false);
  assert.deepEqual(await result.json(), { signedOut: true });
  assert.match(result.headers.get("cache-control") ?? "", /no-store/);
  const cookies = result.headers.getSetCookie();
  assert.equal(cookies.length, 5);
  for (const name of [
    "__Host-recall",
    "__Host-recall-state",
    "__Host-oura-state",
    "__Host-strava-state",
    "__Host-passkey-state",
  ]) {
    const expired = cookies.find((v) => v.startsWith(name + "=;"));
    assert.ok(expired);
    assert.match(expired, /Secure/);
    assert.match(expired, /HttpOnly/);
    assert.match(expired, /Path=\//);
    assert.match(expired, /Max-Age=0/);
    assert.doesNotMatch(expired, /Domain=/);
  }
});

test("only a fixed Settings destination can be carried through Google sign-in", async () => {
  const { GET } = await import("../app/auth/[step]/route");
  for (const next of [
    "passkey",
    "https://untrusted.example.org",
    "/arbitrary",
    "",
  ]) {
    const response = await GET(
      new NextRequest(
        "https://example.org/auth/login?next=" + encodeURIComponent(next),
        {
          headers: { host: "example.org" },
        },
      ),
      { params: Promise.resolve({ step: "login" }) },
    );
    const location = response.headers.get("location");
    assert.ok(location);
    const destination = new URL(location);
    assert.equal(destination.origin, "https://accounts.google.com");
    const state = destination.searchParams.get("state");
    assert.ok(state);
    assert.equal(state.startsWith("passkey."), next === "passkey");
    assert.ok(
      response.headers
        .get("set-cookie")
        ?.startsWith("__Host-recall-state=" + state + ";"),
    );
    assert.equal(
      destination.searchParams.get("redirect_uri"),
      "https://example.org/auth/callback",
    );
  }
});
