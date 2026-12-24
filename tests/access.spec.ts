import { expect, test, type Page } from "@playwright/test";
import { NextRequest } from "next/server";
import { createHmac, randomBytes } from "node:crypto";
import { Effect } from "effect";
import { SignJWT } from "jose";
import { ownerScope } from "../lib/owner-passkey";
import { dayAt, shift } from "../lib/calendar";
import { members } from "../lib/household";
import * as db from "../lib/db";
import { seal } from "../lib/vault";
import { exampleWorkout } from "./fixtures";

// These tests call the real handlers with a virtual device and synthetic
// credentials. Never connect to a developer's personal or remote database.
const testUrl = new URL(
  process.env.TEST_DATABASE_URL || "postgres://localhost/missing",
);
if (
  !["localhost", "127.0.0.1"].includes(testUrl.hostname) ||
  testUrl.pathname !== "/recall_test"
)
  throw new Error("Use the disposable local database.");
const origin = "https://baseline.test";
const primary = "synthetic-google-1";
const primaryEmail = "primary@example.org";
const memberEmail = "member@example.org";
const extra = "synthetic-" + randomBytes(8).toString("hex") + "@gmail.com";
const credentials = { clientId: "demo-app", clientSecret: "synthetic-secret" };
const today = dayAt(new Date(), "America/New_York");
const date = shift(today, -2);
let accounts: ReturnType<typeof members>;
const oldEnv = { ...process.env };
test.beforeAll(async () => {
  Object.assign(process.env, {
    APP_URL: origin,
    RECALL_LOCAL: "false",
    MEMBER_EMAILS:
      memberEmail +
      ", " +
      extra.toUpperCase() +
      "," +
      memberEmail +
      "," +
      primaryEmail,
    MEMBER_ORIGIN: origin,
    GOOGLE_SUB: primary,
    ALLOWED_EMAIL: primaryEmail,
    SESSION_SECRET: randomBytes(32).toString("hex"),
    HEALTH_ENCRYPTION_KEY: "cc".repeat(32),
    GOOGLE_CLIENT_ID: "test",
    GOOGLE_CLIENT_SECRET: "secret",
    DATABASE_URL: testUrl.href,
  });
  delete process.env.DATABASE_CA;
  delete process.env.HEALTH_WEBHOOK_OWNER;
  accounts = members();
  await clean();
});
async function clean() {
  await db.transaction(ownerScope(origin), async (sql) => {
    await sql`delete from health.owner_passkeys`;
  });
  for (const owner of [primary, ...accounts.map((m) => m.owner)]) {
    await db.transaction(owner, async (sql) => {
      await sql`delete from health.sources`;
      await sql`delete from health.preferences`;
      await sql`delete from health.journal`;
      await sql`delete from health.member_access`;
      await sql`delete from health.work_ratings`;
      await sql`delete from health.focus_checks`;
    });
  }
}
test.afterAll(async () => {
  await clean();
  await db.close();
  for (const key of Object.keys(process.env))
    if (!(key in oldEnv)) delete process.env[key];
  Object.assign(process.env, oldEnv);
});
function request(
  path: string,
  body?: unknown,
  cookie = "",
  tag = "",
  source = origin,
) {
  return new NextRequest(origin + path, {
    method: body ? "POST" : "GET",
    headers: {
      host: new URL(origin).host,
      origin: source,
      "content-type": "application/json",
      cookie,
      "x-baseline-view": tag,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}
async function device(page: Page) {
  const session = await page.context().newCDPSession(page);
  await session.send("WebAuthn.enable");
  await session.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await page.route(origin + "/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Test</title>",
    }),
  );
  await page.goto(origin);
}
async function credential(
  page: Page,
  options:
    | PublicKeyCredentialCreationOptionsJSON
    | PublicKeyCredentialRequestOptionsJSON,
) {
  return page.evaluate(async (options) => {
    const key =
      "rp" in options
        ? await navigator.credentials.create({
            publicKey:
              PublicKeyCredential.parseCreationOptionsFromJSON(options),
          })
        : await navigator.credentials.get({
            publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
          });
    if (!(key instanceof PublicKeyCredential))
      throw new Error("Device rejected request");
    return key.toJSON();
  }, options);
}
test("a private invitation enrolls only its addressee, verifies a passkey and isolates dashboards", async ({
  page,
}) => {
  const auth = await import("../lib/auth");
  const dashboard = await import("../app/api/dashboard/route");
  const passkey = await import("../app/api/passkey/route");
  const ownerCookie =
    auth.cookie +
    "=" +
    (await Effect.runPromise(auth.sign(primaryEmail, primary, origin)));
  const ownerTag = auth.viewTag(primary);
  const [member, other] = accounts;
  expect(accounts.map((a) => a.email)).toEqual([memberEmail, extra]);
  await device(page);
  const read = (cookie = "") =>
    dashboard.GET(request("/api/dashboard", undefined, cookie));
  const write = (body: unknown, cookie = ownerCookie, tag = ownerTag) =>
    dashboard.POST(request("/api/dashboard", body, cookie, tag));
  const begin = (body: unknown, cookie = "") =>
    passkey.POST(request("/api/passkey", body, cookie));
  const anonymous = await read();
  expect(anonymous.status).toBe(401);
  expect(await anonymous.json()).toEqual({
    error: "Sign in to continue.",
    passkey: true,
  });
  expect(
    (
      await passkey.POST(
        request("/api/passkey", { op: "login" }, "", "", "https://other.test"),
      )
    ).status,
  ).toBe(403);
  expect(
    (await write({ op: "invite", email: "unlisted@example.org" })).status,
  ).toBe(403);
  expect(
    (await write({ op: "invite", email: extra }, ownerCookie, "")).status,
  ).toBe(409);
  const ownerGrant = {
    ...credentials,
    access: "example-grant",
    refresh: "example-refresh",
    expires: Date.now() + 3600000,
    subject: "ring-owner",
  };
  await db.connectOura(primary, ownerGrant, null);
  const newLink = async (email = memberEmail) => {
    const issued = await write({ op: "invite", email });
    expect(issued.status).toBe(200);
    const url = new URL((await issued.json()).link);
    expect(url.origin + url.pathname).toBe(origin + "/");
    expect(url.search).toBe("");
    expect(url.hash).toMatch(/^#join=[\w-]{43}$/);
    return url.hash.slice(6);
  };
  const invite = await newLink();
  const attempt = {
    op: "register",
    email: member.email,
    invite,
    zone: "Europe/Dublin",
  };
  expect((await begin({ ...attempt, email: extra })).status).toBe(403);
  expect((await begin(attempt, ownerCookie)).status).toBe(409);
  const valid = await newLink();
  expect((await begin(attempt)).status).toBe(403);
  const start = await begin({ ...attempt, invite: valid });
  expect(start.status).toBe(200);
  const state = start.cookies.get("__Host-passkey-state");
  expect(state).toMatchObject({
    secure: true,
    httpOnly: true,
    sameSite: "strict",
  });
  const stateCookie = state?.name + "=" + state?.value;
  const registration = {
    op: "finish",
    response: await credential(page, await start.json()),
  };
  const registered = await begin(registration, stateCookie);
  expect(registered.status).toBe(200);
  expect((await begin(registration, stateCookie)).status).toBe(409);
  expect((await begin({ ...attempt, invite: valid })).status).toBe(403);
  expect((await write({ op: "invite", email: memberEmail })).status).toBe(409);
  const login = await begin({ op: "login" });
  const loginOptions = await login.json();
  expect(loginOptions.allowCredentials ?? []).toEqual([]);
  expect(JSON.stringify(loginOptions)).not.toContain("example.org");
  const authState = login.cookies.get("__Host-passkey-state");
  const challengeCookie = authState?.name + "=" + authState?.value;
  const loginAnswer = {
    op: "finish",
    response: await credential(page, loginOptions),
  };
  const signedIn = await begin(loginAnswer, challengeCookie);
  expect(signedIn.status).toBe(200);
  expect((await begin(loginAnswer, challengeCookie)).status).not.toBe(200);
  const session = signedIn.cookies.get(auth.cookie);
  expect(session).toMatchObject({
    secure: true,
    httpOnly: true,
    sameSite: "lax",
  });
  const memberCookie = auth.cookie + "=" + session?.value;
  const memberView = await (await read(memberCookie)).json();
  expect(memberView).toMatchObject({
    email: memberEmail,
    member: true,
    sharedOura: true,
    settings: { zone: "Europe/Dublin" },
    sources: {},
    delivery: true,
  });
  expect(memberView.invitations).toBeUndefined();
  expect(JSON.stringify(memberView)).not.toContain(ownerGrant.access);
  expect(JSON.stringify(memberView)).not.toContain(credentials.clientSecret);
  const memberTag = memberView.viewTag;
  expect(memberTag).not.toBe(ownerTag);
  expect(memberView.canInvite).toBeUndefined();
  for (const op of ["status", "add"]) {
    expect(
      (
        await passkey.POST(
          request("/api/passkey", { op }, memberCookie, memberTag),
        )
      ).status,
    ).toBe(403);
  }
  const own = (payload: unknown) => write(payload, memberCookie, memberTag);
  expect((await own({ op: "invite", email: extra })).status).toBe(403);
  expect((await own({ op: "authorize", extended: true })).status).toBe(200);
  // Simulate a stale tab, same-named sources and identical record IDs.
  const entry = {
    op: "journal",
    day: date,
    entry: { pattern: "window", note: "synthetic private note", impact: 0 },
  };
  expect((await write(entry, memberCookie, ownerTag)).status).toBe(409);
  expect((await write({ ...entry, entry: { pattern: "wave" } })).status).toBe(
    200,
  );
  expect((await own(entry)).status).toBe(200);
  const habit = (name: string) => ({
    op: "habitkit",
    habits: [{ id: "log", name, values: { [date]: 1 } }],
  });
  expect((await own(habit("Member log"))).status).toBe(200);
  expect((await write(habit("Owner log"))).status).toBe(200);
  for (const [owner, name] of [
    [primary, "A"],
    [member.owner, "B"],
  ]) {
    const w = exampleWorkout(date);
    w.detail[0].name = name;
    await db.saveWorkouts(
      owner,
      [w],
      seal(owner, "hevy", "demo-" + name),
      null,
      new Date(),
    );
  }
  expect((await db.details(primary, exampleWorkout(date).id))[0].name).toBe(
    "A",
  );
  expect(
    (await db.details(member.owner, exampleWorkout(date).id))[0].name,
  ).toBe("B");
  const a = await (await read(ownerCookie)).json();
  const b = await (await read(memberCookie)).json();
  expect(a.journal[date].entry).toEqual({ pattern: "wave" });
  expect(b.journal[date].entry).toEqual(entry.entry);
  expect(a.passkey).toBe(true);
  expect(a.invitations).toBeUndefined();
  expect(JSON.stringify(a)).not.toContain(memberEmail);
  expect(JSON.stringify(a)).not.toContain(extra);
  expect(a.habits[0].name).toBe("Owner log");
  expect(b.habits[0].name).toBe("Member log");
  expect(
    (await own({ ...entry, entry: null, revision: a.journal[date].revision }))
      .status,
  ).toBe(409);
  expect((await own({ op: "remove", provider: "hevy" })).status).toBe(200);
  expect((await own({ op: "remove", provider: "habitkit" })).status).toBe(200);
  expect((await db.dashboard(primary, primaryEmail)).workouts).toHaveLength(1);
  expect((await db.dashboard(primary, primaryEmail)).habits).toHaveLength(1);
  await db.transaction(member.owner, async (sql) => {
    const [row] = await sql`select content from health.journal`;
    expect(row.content).not.toContain(entry.entry.note);
    const columns =
      await sql`select owner from health.journal where owner=${primary}`;
    expect(columns).toHaveLength(0);
  });
  expect(
    (await own({ op: "clearJournal", revisions: [b.journal[date].revision] }))
      .status,
  ).toBe(200);
  expect(
    (await db.dashboard(primary, primaryEmail)).journal?.[date].entry.pattern,
  ).toBe("wave");
  expect((await db.dashboard(other.owner, extra)).journal).toEqual({});
  const cancelled = await newLink(extra);
  expect(
    (await write({ op: "invite", email: extra, cancel: true })).status,
  ).toBe(200);
  expect(
    (await begin({ op: "register", email: extra, invite: cancelled })).status,
  ).toBe(403);
  const list = process.env.MEMBER_EMAILS;
  process.env.MEMBER_EMAILS = extra;
  try {
    expect((await read(memberCookie)).status).toBe(401);
  } finally {
    process.env.MEMBER_EMAILS = list;
  }
});

test("a shared Oura app routes authenticated events only to the matching ring", async () => {
  const hooks = await import("../app/api/hooks/[provider]/route");
  const [member] = accounts;
  await clean();
  for (const [owner, subject] of [
    [primary, "one"],
    [member.owner, "two"],
  ]) {
    await db.connectOura(
      owner,
      {
        ...credentials,
        subject,
        access: "test",
        refresh: "test",
        expires: Date.now() + 600000,
      },
      null,
    );
  }
  const deliver = async (user_id?: string) => {
    const timestamp = String(Date.now());
    const body = JSON.stringify({
      user_id,
      data_type: "daily_sleep",
      event_type: "update",
    });
    const signature = createHmac("sha256", credentials.clientSecret)
      .update(timestamp + body)
      .digest("hex");
    const req = new NextRequest(origin + "/api/hooks/oura", {
      method: "POST",
      body,
      headers: {
        host: "baseline.test",
        "x-oura-timestamp": timestamp,
        "x-oura-signature": signature,
      },
    });
    expect(
      (await hooks.POST(req, { params: Promise.resolve({ provider: "oura" }) }))
        .status,
    ).toBe(200);
  };
  await deliver();
  await deliver("stranger");
  expect(
    (await db.dashboard(primary, primaryEmail)).sources.oura?.notified,
  ).toBeUndefined();
  expect(
    (await db.dashboard(member.owner, member.email)).sources.oura?.notified,
  ).toBeUndefined();
  await deliver("two");
  expect(
    (await db.dashboard(primary, primaryEmail)).sources.oura?.notified,
  ).toBeUndefined();
  expect(
    (await db.dashboard(member.owner, member.email)).sources.oura?.notified,
  ).toBeTruthy();
  await deliver("one");
  expect(
    (await db.dashboard(primary, primaryEmail)).sources.oura?.notified,
  ).toBeTruthy();
});

test("Google can only link to an enrolled member with their own passkey", async ({
  page,
}) => {
  const { OAuth2Client } = await import("google-auth-library");
  const auth = await import("../lib/auth");
  const { invite } = await import("../lib/membership");
  const { GET } = await import("../app/auth/[step]/route");
  const dashboard = await import("../app/api/dashboard/route");
  const key = await import("../app/api/passkey/route");
  const [, member] = accounts;
  const post = (body: unknown, cookie = "", tag = "") =>
    key.POST(request("/api/passkey", body, cookie, tag));
  const read = (cookie: string) =>
    dashboard.GET(request("/api/dashboard", undefined, cookie));
  const cookie = (
    r: Awaited<ReturnType<typeof GET>>,
    name = "__Host-passkey-state",
  ) => {
    const value = r.cookies.get(name)?.value;
    expect(value).toBeTruthy();
    return name + "=" + value;
  };
  const payload = {
    email: extra.toUpperCase(),
    email_verified: true,
    sub: "test-member-google-sub",
  };
  const proto = OAuth2Client.prototype;
  const { getToken, verifyIdToken } = proto;
  let verified = payload;
  // Stub only the two Google network calls. The device, cookies, access
  // checks and database transactions use the production handlers.
  Object.assign(proto, {
    getToken: async () => ({ tokens: { id_token: "test-token" } }),
    verifyIdToken: async () => ({ getPayload: () => verified }),
  });
  const callback = (overrides = {}, state = "test", saved = state) => {
    verified = { ...payload, ...overrides };
    return GET(
      request(
        "/auth/callback?code=test&state=" + state,
        undefined,
        "__Host-recall-state=" + saved,
      ),
      { params: Promise.resolve({ step: "callback" }) },
    );
  };
  const refused = async (overrides = {}, state?: string, saved?: string) => {
    const result = await callback(overrides, state, saved);
    expect(result.headers.get("location")).toContain("?denied=");
    expect(result.cookies.get(auth.cookie)).toBeUndefined();
    expect(result.cookies.get("__Host-passkey-state")?.value).toBeFalsy();
  };
  await clean();
  try {
    await device(page);
    const invitation = await invite(primary, member);
    if (!("link" in invitation)) throw Error("Expected an invitation");
    await refused();
    const enrollment = await post({
      op: "register",
      email: extra,
      invite: invitation.link.split("#join=")[1],
    });
    const enrolled = await post(
      {
        op: "finish",
        response: await credential(page, await enrollment.json()),
      },
      cookie(enrollment),
    );
    const passkeySession = cookie(enrolled, auth.cookie);
    const tag = auth.viewTag(member.owner);
    await db.saveWorkouts(
      member.owner,
      [exampleWorkout(date)],
      seal(member.owner, "hevy", "demo"),
      null,
      new Date(),
    );
    await refused({ email_verified: false });
    await refused({ email: memberEmail });
    await refused({ sub: primary });
    await refused({}, "passkey.owner");
    await refused({}, "mismatch", "test");
    const owner = await callback(
      { email: primaryEmail, sub: primary },
      "passkey.owner",
    );
    expect(owner.headers.get("location")).toBe(origin + "/#settings/passkey");
    expect(
      (await (await read(cookie(owner, auth.cookie))).json()).canInvite,
    ).toBe(true);
    const first = await callback();
    expect(first.headers.get("location")).toBe(origin + "/#link-google");
    expect(first.cookies.get(auth.cookie)).toBeUndefined();
    const pending = cookie(first);
    expect(pending).not.toContain(payload.sub);
    expect((await post({ op: "linkGoogle" })).status).toBe(403);
    const options = await (await post({ op: "linkGoogle" }, pending)).json();
    expect(options.allowCredentials).toHaveLength(1);
    const assertion = await credential(page, options);
    const finish = { op: "finish", response: assertion };
    expect(
      (
        await post(
          { ...finish, response: { ...assertion, id: "another" } },
          pending,
        )
      ).status,
    ).toBe(403);
    expect((await post(finish, pending)).status).toBe(200);
    expect((await post(finish, pending)).status).toBeGreaterThanOrEqual(400);
    await refused({ sub: "another-google-id" });
    const next = await callback();
    expect(next.headers.get("location")).toBe(origin + "/");
    const google = cookie(next, auth.cookie);
    const view = await (await read(google)).json();
    expect(view).toMatchObject({
      member: true,
      googleLinked: true,
      email: extra,
      viewTag: tag,
    });
    expect(view.workouts).toHaveLength(1);
    expect(view.canInvite).toBeUndefined();
    expect(JSON.stringify(view)).not.toContain(payload.sub);
    expect((await post({ op: "add" }, google, tag)).status).toBe(403);
    const normal = await post({ op: "login" });
    expect(
      (
        await post(
          {
            op: "finish",
            response: await credential(page, await normal.json()),
          },
          cookie(normal),
        )
      ).status,
    ).toBe(200);
    expect((await read(google)).status).toBe(200);
    const remove = { op: "unlinkGoogle" };
    expect((await post(remove, google, auth.viewTag(primary))).status).toBe(
      403,
    );
    const unlink = await post(remove, google, tag);
    const answer = {
      op: "finish",
      response: await credential(page, await unlink.json()),
    };
    expect((await post(answer, cookie(unlink), tag)).status).toBe(403);
    expect(
      (await post(answer, cookie(unlink) + "; " + google, tag)).status,
    ).toBe(200);
    expect((await read(google)).status).toBe(401);
    expect((await (await read(passkeySession)).json()).googleLinked).toBe(
      false,
    );
    expect((await callback()).headers.get("location")).toBe(
      origin + "/#link-google",
    );
  } finally {
    Object.assign(proto, { getToken, verifyIdToken });
    await clean();
  }
});

test("owner passkey opens the same dashboard, requires Google to change and revokes cleanly", async ({
  page,
}) => {
  const auth = await import("../lib/auth");
  const dashboard = await import("../app/api/dashboard/route");
  const passkey = await import("../app/api/passkey/route");
  await clean();
  await device(page);
  const google =
    auth.cookie +
    "=" +
    (await Effect.runPromise(auth.sign(primaryEmail, primary, origin)));
  const tag = auth.viewTag(primary);
  const previous = process.env.MEMBER_EMAILS;
  const state = (res: Awaited<ReturnType<typeof passkey.POST>>) => {
    const value = res.cookies.get("__Host-passkey-state");
    expect(value?.httpOnly).toBe(true);
    expect(value?.secure).toBe(true);
    return value?.name + "=" + value?.value;
  };
  const call = (body: unknown, session = "", view = "", source = origin) =>
    passkey.POST(request("/api/passkey", body, session, view, source));
  const read = (session: string) =>
    dashboard.GET(request("/api/dashboard", undefined, session));
  const googleAt = async (secondsAgo: number) =>
    auth.cookie +
    "=" +
    (await new SignJWT({ email: primaryEmail })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(primary)
      .setIssuer(origin)
      .setIssuedAt(Math.floor(Date.now() / 1000) - secondsAgo)
      .setExpirationTime("1d")
      .sign(new TextEncoder().encode(process.env.SESSION_SECRET)));
  try {
    process.env.MEMBER_EMAILS = "";
    delete process.env.GOOGLE_SUB;
    await db.saveJournal(primary, date, { mood: 3 });
    const first = await (await read(google)).json();
    expect(first).toMatchObject({ passkey: true, viewTag: tag });
    expect(first.canInvite).toBeUndefined();
    expect((await call({ op: "add" })).status).toBe(403);
    expect((await call({ op: "add" }, google, "other")).status).toBe(403);
    expect(
      (await call({ op: "add" }, google, tag, "https://another.test")).status,
    ).toBe(403);
    const stale = await googleAt(660);
    expect((await call({ op: "add" }, stale, tag)).status).toBe(428);
    expect(await (await call({ op: "status" }, stale, tag)).json()).toEqual({
      recent: false,
      key: null,
    });
    const start = await call({ op: "add" }, google, tag);
    expect(start.status).toBe(200);
    const options = await start.json();
    expect(options.user.name).toBe(primaryEmail);
    expect(Buffer.from(options.user.id, "base64url").toString()).not.toBe(
      primary,
    );
    expect(options.authenticatorSelection.userVerification).toBe("required");
    const pending = state(start);
    const setup = { op: "finish", response: await credential(page, options) };
    const register = (session: string) =>
      call(setup, session + "; " + pending, tag);
    expect((await register(await googleAt(20))).status).toBe(403);
    expect((await register(stale)).status).toBe(428);
    expect((await register(google)).status).toBe(200);
    expect((await register(google)).status).toBe(409);
    expect((await call({ op: "add" }, google, tag)).status).toBe(409);
    const info = await (await call({ op: "status" }, google, tag)).json();
    expect(info).toEqual({
      recent: true,
      key: { id: expect.any(String), createdAt: expect.any(String) },
    });
    await db.transaction(primary, async (sql) => {
      expect(
        await sql`select enrollment from health.owner_passkeys`,
      ).toHaveLength(0);
    });
    await db.transaction(ownerScope(origin), async (sql) => {
      const [row] = await sql`select credential from health.owner_passkeys`;
      expect(row.credential).not.toContain(primary);
      expect(row.credential).not.toContain(options.user.id);
    });
    const login = await call({ op: "login" });
    const challenge = await login.json();
    expect(challenge.allowCredentials ?? []).toHaveLength(0);
    const signIn = {
      op: "finish",
      response: await credential(page, challenge),
    };
    process.env.GOOGLE_SUB = "other";
    expect((await call(signIn, state(login))).status).toBe(403);
    process.env.GOOGLE_SUB = primary;
    const result = await call(signIn, state(login));
    expect(result.status).toBe(200);
    expect((await call(signIn, state(login))).status).toBeGreaterThanOrEqual(
      400,
    );
    const keySession =
      auth.cookie + "=" + result.cookies.get(auth.cookie)?.value;
    const same = await (await read(keySession)).json();
    expect(same.viewTag).toBe(tag);
    expect(same.member).toBeFalsy();
    expect(same.journal[date].entry).toEqual({ mood: 3 });
    const remove = { op: "remove", id: info.key.id };
    expect((await call(remove, keySession, tag)).status).toBe(428);
    expect(
      (await call({ ...remove, id: crypto.randomUUID() }, google, tag)).status,
    ).toBe(409);
    expect((await call(remove, google, tag)).status).toBe(200);
    expect((await read(keySession)).status).toBe(401);
    expect((await register(google)).status).toBe(409);
    expect((await (await read(google)).json()).journal[date].entry).toEqual({
      mood: 3,
    });
    expect(await (await call({ op: "status" }, google, tag)).json()).toEqual({
      recent: true,
      key: null,
    });
  } finally {
    process.env.GOOGLE_SUB = primary;
    process.env.MEMBER_EMAILS = previous;
    await clean();
  }
});

test("Strava access isolates people, encrypts files, rotates only once and clears revoked grants", async () => {
  await clean();
  const auth = await import("../lib/auth");
  const dashboard = await import("../app/api/dashboard/route");
  const callback = await import("../app/api/strava/callback/route");
  const events = await import("../app/api/strava/events/[token]/route");
  const { saveStrava, stravaPage, notifyStrava } =
    await import("../lib/strava-store");
  const cookie =
    auth.cookie +
    "=" +
    (await Effect.runPromise(auth.sign(primaryEmail, primary, origin)));
  const tag = auth.viewTag(primary);
  const [member] = accounts;
  const write = (body: unknown) =>
    dashboard.POST(request("/api/dashboard", body, cookie, tag));
  const items = [
    {
      id: "127",
      sport: "Hiking",
      start: "2026-06-01T16:00:00Z",
      elapsed: 1234,
    },
  ];
  const file = { op: "stravaFile", items, replace: false };
  const start = { op: "stravaStart", includePrivate: false };
  const env = {
    STRAVA_CLIENT_ID: "123",
    STRAVA_CLIENT_SECRET: "fictional-only",
    STRAVA_WEBHOOK_TOKEN: "af".repeat(32),
    STRAVA_SUBSCRIPTION_ID: "777",
  };
  const prior = { ...process.env };
  const original = globalThis.fetch;
  try {
    for (const key of Object.keys(env)) delete process.env[key];
    expect((await write(start)).status).toBe(503);
    expect((await dashboard.POST(request("/api/dashboard", file))).status).toBe(
      401,
    );
    expect(
      (
        await dashboard.POST(
          request("/api/dashboard", file, cookie, auth.viewTag(member.owner)),
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await dashboard.POST(
          request("/api/dashboard", file, cookie, tag, "https://other.example"),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await write({
          ...file,
          items: [{ ...items[0], privateNote: "ignored" }],
        })
      ).status,
    ).toBe(400);
    expect((await write(file)).status).toBe(200);
    const revision = await db.revision(primary, "strava");
    if (!revision) throw Error("Missing file revision");
    expect((await write(file)).status).toBe(409);
    expect((await write({ ...file, revision })).status).toBe(400);
    expect((await write({ op: "stravaPage", revision, page: 1 })).status).toBe(
      200,
    );
    const readStored = () =>
      db.transaction(
        primary,
        async (sql) =>
          sql`select snapshot,vault from health.sources where provider='strava'`,
      );
    const [stored] = await readStored();
    expect(stored.vault).toBeNull();
    expect(stored.snapshot.file).toBeTruthy();
    expect(JSON.stringify(stored)).not.toContain("Hiking");
    const data = await db.dashboard(primary, primaryEmail);
    expect(data.workouts).toHaveLength(0);
    expect(JSON.stringify(data)).not.toContain(stored.snapshot.file);
    expect(
      (await db.dashboard(member.owner, member.email)).sources.strava,
    ).toBeUndefined();
    await saveStrava(member.owner, null, {
      items: [{ ...items[0], sport: "Swim" }],
    });
    await expect(stravaPage(member.owner, revision, 1)).rejects.toThrow();
    expect((await stravaPage(primary, revision, 1)).items).toEqual(items);
    expect((await write({ op: "stravaDisconnect", revision })).status).toBe(
      200,
    );
    expect((await write({ op: "stravaPage", revision, page: 1 })).status).toBe(
      409,
    );
    const other = await db.revision(member.owner, "strava");
    if (!other) throw Error("Missing member revision");
    expect((await stravaPage(member.owner, other, 1)).items[0].sport).toBe(
      "Swim",
    );

    Object.assign(process.env, env);
    const challengePath =
      "/api/strava/events/test?hub.challenge=synthetic&hub.mode=subscribe&hub.verify_token=baseline";
    const context = {
      params: Promise.resolve({ token: env.STRAVA_WEBHOOK_TOKEN }),
    };
    expect(
      (
        await events.GET(request(challengePath), {
          params: Promise.resolve({ token: "bad" }),
        })
      ).status,
    ).toBe(404);
    expect(
      await (await events.GET(request(challengePath), context)).json(),
    ).toEqual({ "hub.challenge": "synthetic" });
    const event = {
      object_id: 110,
      owner_id: 45,
      aspect_type: "create",
      event_time: Math.floor(Date.now() / 1000),
      object_type: "activity",
      subscription_id: 123,
    };
    expect(
      (await events.POST(request("/api/strava/events/test", event), context))
        .status,
    ).toBe(403);
    const response = await write(start);
    expect(response.status).toBe(200);
    const url = new URL((await response.json()).url);
    expect(url.hostname).toBe("www.strava.com");
    expect(url.href).not.toContain(env.STRAVA_CLIENT_SECRET);
    const saved = response.cookies.get("__Host-strava-state");
    expect(saved?.httpOnly).toBe(true);
    expect(saved?.secure).toBe(true);
    const callbackCookie = cookie + "; __Host-strava-state=" + saved?.value;
    const path =
      "/api/strava/callback?code=example&scope=activity:read&state=" +
      url.searchParams.get("state");
    const finish = (p = path) =>
      callback.GET(request(p, undefined, callbackCookie));
    expect((await finish(path + "mismatch")).headers.get("location")).toBe(
      origin + "/#strava-changed",
    );
    let exchanges = 0;
    let revoked = false;
    globalThis.fetch = async (input, init) => {
      const target = new URL(String(input));
      if (target.hostname !== "www.strava.com")
        throw Error("Unexpected provider");
      if (target.pathname === "/oauth/token") {
        exchanges++;
        return Response.json({
          access_token: "synthetic-token" + exchanges,
          refresh_token: "synthetic-next" + exchanges,
          expires_at:
            Math.floor(Date.now() / 1000) + (exchanges === 1 ? 30 : 7200),
          athlete: { id: 45 },
        });
      }
      if (target.pathname === "/api/v3/athlete/activities") {
        if (revoked) return new Response(null, { status: 401 });
        if (
          new Headers(init?.headers).get("authorization") !==
          "Bearer synthetic-token2"
        )
          throw Error("Missed refresh");
        return Response.json([
          {
            id: 123,
            athlete: { id: 45 },
            start_date: items[0].start,
            type: "Rowing",
            elapsed_time: 2400,
            name: "private title",
          },
        ]);
      }
      throw Error("Unexpected path");
    };
    expect((await finish()).headers.get("location")).toBe(
      origin + "/#strava-ready",
    );
    const live = await db.revision(primary, "strava");
    if (!live) throw Error("Missing live connection");
    const pages = await Promise.all([
      stravaPage(primary, live, 1),
      stravaPage(primary, live, 1),
    ]);
    expect(exchanges).toBe(2);
    expect(pages[0].items[0].sport).toBe("Rowing");
    expect(JSON.stringify(pages)).not.toMatch(
      /private title|synthetic-token|grant/,
    );
    expect(JSON.stringify(await readStored())).not.toMatch(
      /private title|synthetic-token|synthetic-next|Rowing/,
    );
    expect(
      (await write({ ...file, replace: true, revision: live })).status,
    ).toBe(409);
    const grant = {
      athlete: 45,
      clientId: "123",
      includePrivate: false,
      access: "fixture",
      refresh: "fixture",
      expires: Date.now() + 750000,
    };
    await expect(saveStrava(member.owner, other, { grant })).rejects.toThrow(
      /already connected/,
    );
    expect((await stravaPage(member.owner, other, 1)).items[0].sport).toBe(
      "Swim",
    );
    await notifyStrava(54, false);
    expect((await db.activity(primary)).strava.notified).toBeUndefined();
    await notifyStrava(45, true);
    expect((await db.activity(primary)).strava.notified).toBeTruthy();
    expect(await db.revision(primary, "strava")).toBe(live);
    revoked = true;
    await notifyStrava(45, true);
    expect(await db.revision(primary, "strava")).toBeNull();
    expect(await db.revision(member.owner, "strava")).toBe(other);
  } finally {
    globalThis.fetch = original;
    for (const key of Object.keys(env)) {
      if (prior[key] === undefined) delete process.env[key];
      else process.env[key] = prior[key];
    }
    await clean();
  }
});
