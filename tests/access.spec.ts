import { expect, test, type Page } from "@playwright/test";
import { NextRequest } from "next/server";
import { createHmac, randomBytes } from "node:crypto";
import { Effect } from "effect";
import { SignJWT } from "jose";
import { ownerScope } from "../lib/owner-passkey";
import { overviewOrder } from "../lib/overview-order";
import { dayAt, shift } from "../lib/calendar";
import { members } from "../lib/household";
import * as db from "../lib/db";
import { seal, unseal } from "../lib/vault";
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
const extra = `synthetic-${randomBytes(8).toString("hex")}@gmail.com`;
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
      await sql`delete from health.daily_briefs`;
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
  await page.route(`${origin}/**`, (route) =>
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
    expect(url.origin + url.pathname).toBe(`${origin}/`);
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
  const stateCookie = `${state?.name}=${state?.value}`;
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
  const challengeCookie = `${authState?.name}=${authState?.value}`;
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
  const memberCookie = `${auth.cookie}=${session?.value}`;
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
  const layout = { op: "overviewOrder", order: overviewOrder().reverse() };
  expect((await write(layout, memberCookie, ownerTag)).status).toBe(409);
  expect((await own(layout)).status).toBe(200);
  expect((await write({ ...layout, order: overviewOrder(true) })).status).toBe(
    200,
  );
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
      seal(owner, "hevy", `demo-${name}`),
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
  expect(a.settings.overviewOrder).toEqual(overviewOrder(true));
  expect(b.settings.overviewOrder).toEqual(layout.order);
  expect(b.settings.zone).toBe("Europe/Dublin");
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
    const req = new NextRequest(`${origin}/api/hooks/oura`, {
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
    return `${name}=${value}`;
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
        `/auth/callback?code=test&state=${state}`,
        undefined,
        `__Host-recall-state=${saved}`,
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
    expect(owner.headers.get("location")).toBe(`${origin}/#settings/passkey`);
    expect(
      (await (await read(cookie(owner, auth.cookie))).json()).canInvite,
    ).toBe(true);
    const first = await callback();
    expect(first.headers.get("location")).toBe(`${origin}/#link-google`);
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
    expect(next.headers.get("location")).toBe(`${origin}/`);
    const startSync = await GET(request("/auth/login?next=sync"), {
      params: Promise.resolve({ step: "login" }),
    });
    const syncState = startSync.cookies.get("__Host-recall-state")?.value;
    expect(syncState).toMatch(/^sync\./);
    const synced = await callback({}, syncState);
    expect(synced.headers.get("location")).toBe(`${origin}/#settings/habitkit`);
    expect(
      (await callback({}, "outside.example")).headers.get("location"),
    ).toBe(`${origin}/`);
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
      (await post(answer, `${cookie(unlink)}; ${google}`, tag)).status,
    ).toBe(200);
    expect((await read(google)).status).toBe(401);
    expect((await (await read(passkeySession)).json()).googleLinked).toBe(
      false,
    );
    expect((await callback()).headers.get("location")).toBe(
      `${origin}/#link-google`,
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
    return `${value?.name}=${value?.value}`;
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
      call(setup, `${session}; ${pending}`, tag);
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
    const keySession = `${auth.cookie}=${result.cookies.get(auth.cookie)?.value}`;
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

// Only synthetic data and a stubbed Responses API are used here.
test("daily briefs require a matching session, minimize data, share work across tabs and honor deletion", async () => {
  await clean();
  const auth = await import("../lib/auth");
  const dashboard = await import("../app/api/dashboard/route");
  const { dailyBrief, setBriefPreference } = await import("../lib/brief");
  const cookie =
    auth.cookie +
    "=" +
    (await Effect.runPromise(auth.sign(primaryEmail, primary, origin)));
  const tag = auth.viewTag(primary);
  const write = (body: unknown, session = cookie, view = tag) =>
    dashboard.POST(request("/api/dashboard", body, session, view));
  const enable = { op: "briefPreference", enabled: true, scope: "history" };
  const call = { op: "dailyBrief", refresh: false };
  const prior = globalThis.fetch;
  const oldKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "synthetic-key";
  const calls: string[] = [];
  let release: (() => void) | undefined;
  let slow = true;
  let fail = false;
  globalThis.fetch = async (url, init) => {
    expect(url).toBe("https://api.openai.com/v1/responses");
    const body = JSON.parse(String(init?.body));
    const planning = body.text.format.name === "history_plan";
    calls.push(String(init?.body));
    if (slow)
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    if (fail) return new Response("sensitive error text", { status: 500 });
    const message = planning
      ? { checks: [], daysAgo: [0] }
      : {
          headline: "A day to compare",
          insight: "Your mood rating gives you a starting point.",
          evidence: [0],
        };
    return Response.json({
      status: "completed",
      model: "gpt-6.3-astra",
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: JSON.stringify(message) }],
        },
      ],
    });
  };
  try {
    expect((await write(enable, "")).status).toBe(401);
    expect((await write(enable, cookie, "wrong")).status).toBe(409);
    expect((await write({ ...enable, owner: accounts[0].owner })).status).toBe(
      400,
    );
    expect((await write({ ...call, prompt: "custom" })).status).toBe(400);
    expect((await write(call)).status).toBe(403);
    // A retired numeric brief never authorizes the richer history request.
    await db.transaction(
      primary,
      (sql) =>
        sql`insert into health.daily_briefs(enabled,scope) values (true,'summary')`,
    );
    expect((await db.dashboard(primary, primaryEmail)).dailyBrief).toEqual({
      enabled: false,
      available: true,
      paused: true,
    });
    expect((await write({ ...call, refresh: true })).status).toBe(403);
    expect((await write({ ...enable, scope: "summary" })).status).toBe(400);
    expect((await write({ op: "briefPreference", enabled: true })).status).toBe(
      400,
    );
    expect(calls).toEqual([]);
    expect(
      (await write({ op: "briefPreference", enabled: false })).status,
    ).toBe(200);
    expect(
      (await db.dashboard(primary, primaryEmail)).dailyBrief?.paused,
    ).toBeUndefined();
    expect((await write(enable)).status).toBe(200);
    expect(await (await write(call)).json()).toMatchObject({ state: "empty" });
    expect(calls).toHaveLength(0);
    await db.saveJournal(primary, today, {
      mood: 4,
      note: "secret journal",
      symptoms: ["anxious"],
      medication: "missed",
      pattern: "wave",
      phq: [2, 1],
    });
    await db.saveHabits(primary, [
      { id: "personal-id", name: "private-label", values: { [today]: 1 } },
    ]);
    await db.saveArchive(primary, { [today]: { sleep: 487, hrv: 1234 } });
    const pending = write(call);
    await expect.poll(() => calls.length).toBe(1);
    expect(
      await (await write({ ...call, refresh: true })).json(),
    ).toMatchObject({ state: "working" });
    slow = false;
    release?.();
    const first = await (await pending).json();
    expect(first.state).toBe("ready");
    expect(first.canRefresh).toBe(true);
    expect(calls).toHaveLength(2);
    const plan = JSON.parse(calls[0]);
    expect(plan.input).toContain("private-label");
    const payload = JSON.parse(calls[1]);
    expect(payload).toMatchObject({
      model: "gpt-6.3-astra",
      store: false,
      reasoning: { effort: "high" },
      max_output_tokens: 2048,
    });
    expect(payload.input).toContain("Daily mood");
    expect(payload.input).toContain("Today · 4/5");
    for (const input of [plan.input, payload.input])
      expect(input).not.toMatch(
        /journal|secret|anxious|missed|wave|phq|personal-id|1234|487|sleep|oura|example.org|synthetic|owner|@|\d{4}-\d\d-/i,
      );
    const [stored] = await db.transaction(
      primary,
      (sql) => sql`select report from health.daily_briefs`,
    );
    expect(stored.report).not.toContain("starting point");
    const dashboardBrief = (await db.dashboard(primary, primaryEmail))
      .dailyBrief;
    expect(dashboardBrief).toEqual({
      enabled: true,
      available: true,
      scope: "history",
      saved: { day: today, report: first.report },
    });
    expect(
      await db.transaction(
        accounts[0].owner,
        (sql) => sql`select report from health.daily_briefs`,
      ),
    ).toHaveLength(0);
    await expect(dailyBrief(accounts[0].owner, false)).rejects.toThrow(
      /Turn on/,
    );
    expect(await (await write(call)).json()).toEqual(first);
    expect(calls).toHaveLength(2);
    const revision = (await db.dashboard(primary, primaryEmail)).journal?.[
      today
    ].revision;
    await db.saveJournal(
      primary,
      today,
      { mood: 4, note: "changed private note" },
      revision,
    );
    expect(await (await write(call)).json()).toEqual(first);
    const newEdit = (await db.dashboard(primary, primaryEmail)).journal?.[today]
      .revision;
    await db.saveJournal(primary, today, { mood: 5, clarity: 2 }, newEdit);
    expect(await (await write(call)).json()).toMatchObject({
      state: "changed",
      canRefresh: true,
    });
    expect(calls).toHaveLength(2);
    expect((await (await write({ ...call, refresh: true })).json()).state).toBe(
      "ready",
    );
    expect(calls).toHaveLength(4);
    await db.remove(primary, "habitkit");
    expect(await (await write(call)).json()).toMatchObject({
      state: "available",
      canRefresh: true,
    });
    await setBriefPreference(primary, { enabled: false });
    await setBriefPreference(primary, { enabled: true, scope: "history" });
    expect((await (await write(call)).json()).state).toBe("available");
    expect(calls).toHaveLength(4);

    const other = accounts[0].owner;
    await setBriefPreference(other, { enabled: true, scope: "history" });
    await db.saveJournal(other, today, { mood: 2 });
    fail = true;
    expect(await dailyBrief(other, false)).toMatchObject({
      state: "failed",
      canRefresh: true,
    });
    expect((await dailyBrief(other, false)).state).toBe("failed");
    expect(calls).toHaveLength(5);
    expect(JSON.parse(calls[4]).input).toContain("Daily mood");
    expect(calls[4]).not.toContain("private-label");
    fail = false;
    slow = true;
    const late = dailyBrief(other, true);
    await expect.poll(() => calls.length).toBe(6);
    await setBriefPreference(other, { enabled: false });
    release?.();
    await expect(late).rejects.toThrow(/settings changed/);
    const [revoked] = await db.transaction(
      other,
      (sql) => sql`select enabled,report,request_id from health.daily_briefs`,
    );
    expect(revoked).toEqual({ enabled: false, report: null, request_id: null });
    // A new local date restores the budget, even when the source facts
    // haven't changed. Member activity never spends the owner's budget.
    slow = false;
    await db.transaction(primary, async (sql) => {
      await sql`update health.daily_briefs set
        previous_try=now()-interval '3 days',last_try=now()-interval '2 days'`;
    });
    expect((await dailyBrief(primary, false)).state).toBe("ready");
    expect((await dailyBrief(primary, false)).state).toBe("ready");
    expect(calls).toHaveLength(8);
    expect(calls[7]).toContain("Today · 5/5");
    expect(calls[7]).not.toContain("Today · 2/5");
    const updated = (await db.dashboard(primary, primaryEmail)).journal?.[
      today
    ];
    // A rating can be cleared while keeping the rest of the check-in.
    const kept = await db.saveJournal(
      primary,
      today,
      { mood: 5 },
      updated?.revision,
    );
    const [cleared] = await db.transaction(
      primary,
      (sql) => sql`select report from health.daily_briefs`,
    );
    expect(cleared.report).toBeNull();
    expect(kept?.entry).toEqual({ mood: 5 });
    await db.saveJournal(primary, today, null, kept?.revision);
    expect((await dailyBrief(primary, false, true)).state).toBe("empty");
    expect(calls).toHaveLength(8);
  } finally {
    release?.();
    globalThis.fetch = prior;
    if (oldKey == null) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = oldKey;
    await clean();
  }
});

test("full-history briefs isolate accounts, keep ring readings local, and re-check journal permission between requests", async () => {
  await clean();
  const { dailyBrief, setBriefPreference } = await import("../lib/brief");
  const other = accounts[0].owner;
  const oldFetch = globalThis.fetch;
  const originalKey = process.env.OPENAI_API_KEY;
  const calls: { stage: string; input: string }[] = [];
  let paused = false;
  let resume: (() => void) | undefined;
  globalThis.fetch = async (url, init) => {
    expect(url).toBe("https://api.openai.com/v1/responses");
    const body = JSON.parse(String(init?.body));
    const stage = body.text.format.name;
    calls.push({ stage, input: body.input });
    if (stage === "history_plan" && paused)
      await new Promise<void>((resolve) => {
        resume = resolve;
      });
    const output =
      stage === "history_plan"
        ? { checks: [], daysAgo: [0, 1, 2] }
        : {
            headline: "A recent check-in",
            insight: "You have a mood rating to compare.",
            evidence: [0],
          };
    return Response.json({
      status: "completed",
      model: "gpt-6.3-astra",
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: JSON.stringify(output) }],
        },
      ],
    });
  };
  process.env.OPENAI_API_KEY = "synthetic";
  try {
    for (const [name, owner] of [
      ["Piano", primary],
      ["Pottery", other],
    ]) {
      await db.saveHabits(owner, [
        {
          id: "hidden-id",
          name,
          values: { [today]: 1, [date]: 2, [shift(today, -135)]: 3 },
        },
      ]);
      await db.saveJournal(owner, today, {
        mood: 4,
        note: `Journal for ${name}`,
        pattern: "mixed",
        symptoms: ["fatigue"],
        medication: "missed",
        phq: [1, 0],
      });
      await db.saveArchive(owner, { [today]: { hrv: 1456, sleep: 601 } });
      await db.saveWorkouts(
        owner,
        [
          {
            ...exampleWorkout(date),
            title: "Hidden title",
            id: "hidden-session-id",
          },
        ],
        null,
        null,
        new Date(),
      );
      await setBriefPreference(owner, {
        enabled: true,
        scope: owner === primary ? "history" : "journal",
      });
    }
    const brief = await dailyBrief(primary, false);
    expect(brief.state).toBe("ready");
    expect(calls.map((c) => c.stage)).toEqual(["history_plan", "daily_brief"]);
    const sent = calls.map((c) => c.input).join(" ");
    expect(sent).toContain("Piano");
    expect(sent).toContain("Bench press");
    expect(sent).toContain("135");
    expect(sent).not.toMatch(
      /Pottery|mixed|fatigue|missed|journal|phq|hidden|oura|1456|601|primary@example/i,
    );
    expect((await dailyBrief(primary, true)).state).toBe("ready");
    expect(calls).toHaveLength(2);

    expect((await dailyBrief(other, false)).state).toBe("ready");
    const extra = calls
      .slice(2)
      .map((c) => c.input)
      .join(" ");
    expect(extra).toContain("Journal for Pottery");
    expect(extra).toContain("fatigue");
    expect(extra).not.toMatch(/Piano|hidden|oura|1456|601|member@example/i);
    expect(
      JSON.stringify(
        (await db.dashboard(other, memberEmail)).dailyBrief?.saved,
      ),
    ).not.toMatch(/journal for|fatigue|medication|hidden/i);
    const entry = (await db.dashboard(other, memberEmail)).journal?.[today];
    await db.saveJournal(other, today, { mood: 4 }, entry?.revision);
    expect(
      (await db.dashboard(other, memberEmail)).dailyBrief?.saved,
    ).toBeUndefined();
    // Switching scope must drop the less restrictive output and the previous claim.
    // It cannot reset today's attempt cap or restore a withdrawn permission.
    await setBriefPreference(primary, { enabled: true, scope: "journal" });
    expect(
      (await db.dashboard(primary, primaryEmail)).dailyBrief?.saved,
    ).toBeUndefined();
    paused = true;
    const pending = dailyBrief(primary, true, true);
    await expect.poll(() => !!resume).toBe(true);
    expect((await dailyBrief(primary, false)).state).toBe("working");
    await setBriefPreference(primary, { enabled: true, scope: "history" });
    resume?.();
    await expect(pending).rejects.toMatchObject({ status: 409 });
    expect(calls).toHaveLength(5);
    expect(calls[4].stage).toBe("history_plan");
    expect(calls[4].input).not.toContain("Journal for");
    expect((await dailyBrief(primary, false, true)).state).toBe("available");
    const prior = (await db.dashboard(primary, primaryEmail)).dailyBrief;
    expect(prior).toMatchObject({ enabled: true, scope: "history" });
    expect(prior?.saved).toBeUndefined();
    await setBriefPreference(primary, { enabled: false });
    expect((await db.dashboard(primary, primaryEmail)).dailyBrief).toEqual({
      enabled: false,
      available: true,
    });
    expect((await db.dashboard(other, memberEmail)).dailyBrief).toMatchObject({
      enabled: true,
      scope: "journal",
    });
  } finally {
    resume?.();
    globalThis.fetch = oldFetch;
    if (originalKey == null) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalKey;
    await clean();
  }
});

test("a new day rechecks the encrypted plan once, a new week or explicit refresh replans", async () => {
  await clean();
  const { dailyBrief, setBriefPreference } = await import("../lib/brief");
  const stages: string[] = [];
  const oldFetch = globalThis.fetch,
    key = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "synthetic";
  globalThis.fetch = async (_, init) => {
    const body = JSON.parse(String(init?.body));
    const stage = body.text.format.name;
    stages.push(stage);
    expect(body.reasoning.effort).toBe("high");
    expect(body.store).toBe(false);
    expect(body.input).not.toMatch(
      /questions|fingerprint|metricsKey|private-id/,
    );
    const result =
      stage === "history_plan"
        ? { checks: [], daysAgo: [0] }
        : {
            headline: "A daily check-in",
            insight: "You rated your mood.",
            evidence: [0],
          };
    return Response.json({
      status: "completed",
      model: body.model,
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: JSON.stringify(result) }],
        },
      ],
    });
  };
  // Age a real encrypted test report, keeping the date in its authenticated
  // context in sync with the date column. No clock changes in other workers.
  async function age(days: number) {
    await db.transaction(primary, async (sql) => {
      const [row] = await sql`select report from health.daily_briefs`;
      const prior = shift(today, -days);
      const stored = unseal<{ questions: { day: string } }>(
        primary,
        `brief/${today}`,
        row.report,
      );
      expect(stored.questions.day).toBe(today);
      stored.questions.day = prior;
      const data = seal(primary, `brief/${prior}`, stored);
      await sql`update health.daily_briefs set report=${data},report_day=${prior},previous_try=null,last_try=null`;
    });
  }
  try {
    await db.saveJournal(primary, today, { mood: 4 });
    await setBriefPreference(primary, { enabled: true, scope: "history" });
    const read = () => dailyBrief(primary, false, true);
    expect((await read()).state).toBe("ready");
    expect(stages).toEqual(["history_plan", "daily_brief"]);
    await age(1);
    expect(
      (await db.dashboard(primary, primaryEmail, true)).dailyBrief?.saved,
    ).toBeUndefined();
    const both = await Promise.all([read(), read()]);
    expect(both.some((r) => r.state === "ready")).toBe(true);
    expect(stages).toEqual(["history_plan", "daily_brief", "daily_brief"]);
    expect(
      JSON.stringify(
        (await db.dashboard(primary, primaryEmail, true)).dailyBrief,
      ),
    ).not.toContain("questions");
    const [row] = await db.transaction(
      primary,
      async (sql) => sql`select report from health.daily_briefs`,
    );
    expect(
      unseal<{ questions: { day: string } }>(
        primary,
        `brief/${today}`,
        row.report,
      ).questions.day,
    ).toBe(shift(today, -1));
    expect((await dailyBrief(primary, true, true)).state).toBe("ready");
    await age(7);
    expect((await read()).state).toBe("ready");
    expect(stages.slice(3)).toEqual([
      "history_plan",
      "daily_brief",
      "history_plan",
      "daily_brief",
    ]);
    expect((await read()).state).toBe("ready");
    expect(stages).toHaveLength(7);
  } finally {
    globalThis.fetch = oldFetch;
    if (key == null) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = key;
    await clean();
  }
});

test("the owner can refresh the brief and members without a grant stay limited", async () => {
  await clean();
  const auth = await import("../lib/auth");
  const api = await import("../app/api/dashboard/route");
  const member = accounts[0];
  const key = seal(member.owner, "passkey", {
    id: "credential",
    publicKey: "synthetic",
    counter: 0,
  });
  const [row] = await db.transaction(
    member.owner,
    (sql) =>
      sql`insert into health.member_access(passkey) values (${key}) returning session_id`,
  );
  const ownerCookie =
    auth.cookie +
    "=" +
    (await Effect.runPromise(auth.sign(primaryEmail, primary, origin)));
  const memberCookie =
    auth.cookie +
    "=" +
    (await Effect.runPromise(
      auth.sign(member.email, member.owner, origin, {
        memberSession: row.session_id,
      }),
    ));
  const get = async (invited = false) =>
    (
      await api.GET(
        request(
          "/api/dashboard",
          undefined,
          invited ? memberCookie : ownerCookie,
        ),
      )
    ).json();
  const post = (body: unknown, invited = false) =>
    api.POST(
      request(
        "/api/dashboard",
        body,
        invited ? memberCookie : ownerCookie,
        auth.viewTag(invited ? member.owner : primary),
      ),
    );
  const enable = { op: "briefPreference", enabled: true, scope: "history" };
  const read = { op: "dailyBrief", refresh: false };
  const update = { ...read, refresh: true };
  const oldFetch = globalThis.fetch;
  const oldKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "synthetic-key";
  const requests: { stage: string; input: string }[] = [];
  const providerCalls: string[] = [];
  let outage = false;
  let fail = false;
  let hold = false;
  let resume: (() => void) | undefined;
  globalThis.fetch = async (url, init) => {
    const address = new URL(String(url));
    if (address.hostname === "api.ouraring.com") {
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBe("Bearer owner-access");
      expect(address.searchParams.get("fields")).not.toMatch(
        /notes|comment|custom|summary/,
      );
      providerCalls.push(address.searchParams.get("start_date") ?? "");
      const sleep = {
        day: today,
        type: "long_sleep",
        total_sleep_duration: 26880,
        average_hrv: 82,
        lowest_heart_rate: 48,
        average_heart_rate: 56,
        id: "hidden-provider-id",
        note: "hidden-extra-field",
        ai_summary: "hidden-interpretation",
      };
      if (hold && address.pathname.endsWith("/sleep"))
        await new Promise<void>((resolve) => {
          resume = resolve;
        });
      const nights =
        address.searchParams.get("start_date") === "2013-01-01"
          ? Array.from({ length: 100 }, (_, i) => ({
              ...sleep,
              id: `hidden-night-${i}`,
              day: shift(today, -i),
              average_hrv: i % 4 === 0 ? 82 : 64,
              lowest_heart_rate: i % 4 === 0 ? 48 : 55,
            }))
          : [sleep];
      return Response.json({
        data: outage || !address.pathname.endsWith("/sleep") ? [] : nights,
      });
    }
    expect(String(url)).toBe("https://api.openai.com/v1/responses");
    const body = JSON.parse(String(init?.body));
    const stage = body.text.format.name;
    requests.push({ stage, input: body.input });
    if (fail) return new Response("sensitive message", { status: 500 });
    const input = JSON.parse(body.input);
    const observations = input.observations ?? input;
    const index = Array.isArray(observations)
      ? observations.findIndex((r: { label: string }) => r.label === "HRV")
      : -1;
    const output =
      stage === "history_plan"
        ? { checks: [], daysAgo: [0] }
        : index >= 0
          ? {
              headline: "Your overnight HRV",
              insight: "Your HRV was 82 ms.",
              evidence: [index],
            }
          : {
              headline: "A new entry",
              insight: "You logged your mood.",
              evidence: [0],
            };
    return Response.json({
      status: "completed",
      model: "gpt-6.3-astra",
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: JSON.stringify(output) }],
        },
      ],
    });
  };
  try {
    expect((await post({ ...enable, oura: true })).status).toBe(400);
    for (const owner of [primary, member.owner]) {
      await db.connectOura(
        owner,
        {
          ...credentials,
          access: owner === primary ? "owner-access" : "other-access",
          refresh: "hidden-token",
          expires: Date.now() + 3600000,
          subject: "hidden-subject",
          scopes: ["daily"],
        },
        null,
      );
      await db.saveJournal(owner, today, {
        mood: owner === primary ? 5 : 2,
        note: owner === primary ? "hidden-journal" : "hidden-member-journal",
      });
    }
    expect((await get()).dailyBrief).toMatchObject({
      unlimited: true,
      oura: false,
      enabled: false,
    });
    const status = (await get(true)).dailyBrief;
    expect(status.unlimited).toBeUndefined();
    expect(status.oura).toBeUndefined();
    expect((await post({ ...enable, oura: true }, true)).status).toBe(403);
    expect((await post({ ...update, unlimited: true }, true)).status).toBe(400);
    expect((await post({ ...update, oura: true })).status).toBe(400);
    expect(
      (await post({ ...update, ring: { [today]: { hrv: 1 } } })).status,
    ).toBe(400);

    expect((await post(enable, true)).status).toBe(200);
    expect((await post(update, true)).status).toBe(403);
    const memberBrief = await (await post(read, true)).json();
    expect(memberBrief).toMatchObject({ state: "ready", canRefresh: false });
    expect(await (await post(update, true)).json()).toEqual(memberBrief);
    expect(requests).toHaveLength(2);
    for (const request of requests)
      expect(request.input).not.toMatch(/oura|HRV|hidden|5\/5/i);
    for (const mood of [3, 4] as const) {
      const revision = (await get(true)).journal[today].revision;
      await db.saveJournal(member.owner, today, { mood }, revision);
      expect(await (await post(update, true)).json()).toEqual(memberBrief);
      expect(await (await post(read, true)).json()).toEqual(memberBrief);
    }
    expect(requests).toHaveLength(2);
    // Resetting access cannot bypass the daily cap.
    expect((await post({ ...enable, enabled: false }, true)).status).toBe(200);
    expect((await post(enable, true)).status).toBe(200);
    expect((await (await post(update, true)).json()).state).toBe("limit");
    expect((await (await post(read, true)).json()).state).toBe("limit");
    expect(requests).toHaveLength(2);
    // On a new day, the member can generate one ordinary brief again.
    await db.transaction(member.owner, async (sql) => {
      await sql`update health.daily_briefs set last_try=now()-interval '2 days'`;
    });
    expect((await post(enable, true)).status).toBe(200);
    expect((await (await post(read, true)).json()).state).toBe("ready");
    expect(requests).toHaveLength(4);
    expect(providerCalls).toHaveLength(0);
    expect((await post({ ...enable, oura: true })).status).toBe(200);
    expect((await get()).dailyBrief.oura).toBe(true);
    const first = await (await post(read)).json();
    expect(first).toMatchObject({ state: "ready", canRefresh: true });
    expect(first.report.sources).toContain("Mood");
    expect(first.report.sources).toContain("Oura");
    expect(first.report.evidence).toContainEqual(
      expect.objectContaining({ metric: "hrv", oura: true }),
    );
    expect(requests[5].input).toContain("82 ms");
    expect(requests[5].input).toContain("448 min");
    expect(requests[5].input).toContain("48 bpm");
    expect(requests[5].input).toContain("5/5");
    expect(providerCalls.length).toBeGreaterThan(0);
    expect(new Set(providerCalls)).toEqual(new Set(["2013-01-01"]));
    const count = providerCalls.length;
    expect(await (await post(read)).json()).toEqual(first);
    expect(providerCalls).toHaveLength(count);
    expect(requests).toHaveLength(6);
    for (let i = 0; i < 3; i++) {
      expect(await (await post(update)).json()).toMatchObject({
        state: "ready",
        canRefresh: true,
      });
    }
    expect(requests).toHaveLength(12);
    expect((await (await post(update, true)).json()).canRefresh).toBe(false);
    const last = (await get()).dailyBrief.saved.report;
    outage = true;
    expect(await (await post(update)).json()).toMatchObject({
      state: "ouraUnavailable",
      report: last,
      canRefresh: true,
    });
    expect(requests).toHaveLength(12);
    outage = false;
    fail = true;
    expect(await (await post(update)).json()).toMatchObject({
      state: "failed",
      report: last,
      canRefresh: true,
    });
    fail = false;
    const expanded = await (await post(update)).json();
    expect(expanded.state).toBe("ready");
    expect(expanded.report.sources).toContain("Oura");
    expect(expanded.report.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metric: "hrv",
          reading: expect.objectContaining({ n: 30, value: 82 }),
        }),
        expect.objectContaining({
          metric: "rhr",
          reading: expect.objectContaining({ n: 30, value: 48 }),
        }),
        expect.objectContaining({
          morning: expect.objectContaining({
            recent: { similar: 7, total: 30 },
          }),
        }),
      ]),
    );
    expect((await get()).dailyBrief.saved.report).toEqual(expanded.report);
    expect(JSON.stringify((await get(true)).dailyBrief.saved)).not.toMatch(
      /morning|hrv|82 ms/i,
    );
    expect(providerCalls.at(-1)).toBe("2013-01-01");
    expect(requests.slice(-2).map((r) => r.stage)).toEqual([
      "history_plan",
      "daily_brief",
    ]);
    expect(requests.at(-2)?.input).toContain('"Oura","HRV"');
    expect(requests.at(-1)?.input).toContain("82 ms");
    for (const call of requests.slice(4))
      expect(call.input).not.toMatch(
        /hidden|other-access|owner-access|example\.org|2\/5|synthetic|journal/i,
      );
    expect((await get()).ring).toEqual({});
    expect((await get(true)).dailyBrief.saved.report.sources).not.toContain(
      "Oura",
    );

    const full = { ...enable, scope: "journal", oura: true };
    expect((await post(full, true)).status).toBe(403);
    expect((await post(full)).status).toBe(200);
    expect((await (await post(update)).json()).state).toBe("ready");
    expect(requests.at(-2)?.input).not.toContain("hidden-journal");
    const writer = requests.at(-1)?.input;
    expect(writer).toContain("hidden-journal");
    expect(writer).toContain("82 ms");
    expect(writer).not.toMatch(
      /hidden-member|hidden-extra|hidden-provider|hidden-interpretation|owner-access|other-access/,
    );
    expect((await get()).dailyBrief).toMatchObject({
      enabled: true,
      scope: "journal",
      oura: true,
    });
    expect((await (await post(read)).json()).state).toBe("ready");
    expect(requests).toHaveLength(17);

    hold = true;
    const paused = post(update);
    await expect.poll(() => !!resume).toBe(true);
    expect((await (await post(update)).json()).state).toBe("working");
    await db.remove(primary, "oura");
    hold = false;
    resume?.();
    expect((await paused).status).toBe(409);
    expect(requests).toHaveLength(17);
    expect((await get()).dailyBrief.saved).toBeUndefined();
    expect((await get()).dailyBrief.oura).toBeUndefined();
  } finally {
    resume?.();
    globalThis.fetch = oldFetch;
    if (oldKey == null) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = oldKey;
    await clean();
  }
});

test("a member gets a private full brief once per day by default", async () => {
  await checkMemberBrief(false);
});

test("a member allowed to refresh the brief gets fresh private input on every manual request", async () => {
  await checkMemberBrief(true);
});

async function checkMemberBrief(unlimited: boolean) {
  await clean();
  const auth = await import("../lib/auth");
  const api = await import("../app/api/dashboard/route");
  const member = accounts[0];
  const key = seal(member.owner, "passkey", {
    id: "member-credential",
    publicKey: "synthetic",
    counter: 0,
  });
  const [row] = await db.transaction(
    member.owner,
    (sql) =>
      sql`insert into health.member_access(passkey,oura_brief_allowed,brief_refresh_allowed)
      values (${key},true,${unlimited}) returning session_id`,
  );
  const cookie =
    auth.cookie +
    "=" +
    (await Effect.runPromise(
      auth.sign(member.email, member.owner, origin, {
        memberSession: row.session_id,
      }),
    ));
  const get = async () =>
    (await api.GET(request("/api/dashboard", undefined, cookie))).json();
  const post = (body: unknown, owner = member.owner) =>
    api.POST(request("/api/dashboard", body, cookie, auth.viewTag(owner)));
  const read = { op: "dailyBrief", refresh: false };
  const manual = { ...read, refresh: true };
  const oldFetch = globalThis.fetch;
  const oldKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "synthetic-key";
  const calls: { stage: string; input: string }[] = [];
  const ringTokens = new Set<string>();
  let fail = false;
  let ringCalls = 0;
  globalThis.fetch = async (url, init) => {
    const address = new URL(String(url));
    if (address.hostname === "api.ouraring.com") {
      ringCalls++;
      ringTokens.add(new Headers(init?.headers).get("authorization") ?? "");
      expect(address.searchParams.get("start_date")).toBe("2013-01-01");
      const nights = Array.from({ length: 100 }, (_, i) => ({
        day: shift(today, -i),
        type: "long_sleep",
        total_sleep_duration: 26880,
        average_hrv: i % 4 === 0 ? 78 : 64,
        lowest_heart_rate: i % 4 === 0 ? 47 : 55,
        average_heart_rate: 56,
        id: `secret-night-${i}`,
      }));
      return Response.json({
        data: address.pathname.endsWith("/sleep") ? nights : [],
      });
    }
    expect(String(url)).toBe("https://api.openai.com/v1/responses");
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      store: false,
      model: "gpt-6.3-astra",
      reasoning: { effort: "high" },
    });
    const stage = body.text.format.name;
    calls.push({ stage, input: body.input });
    if (fail) return new Response("synthetic outage", { status: 503 });
    const output =
      stage === "history_plan"
        ? { checks: [], daysAgo: [0] }
        : {
            headline: "Today’s reading",
            insight: "Your new reading is available.",
            evidence: [0],
          };
    return Response.json({
      status: "completed",
      model: body.model,
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: JSON.stringify(output) }],
        },
      ],
    });
  };
  async function nextDay() {
    await db.transaction(member.owner, async (sql) => {
      await sql`update health.daily_briefs set report=null,report_day=null,
      last_try=now()-interval '2 days', previous_try=now()-interval '3 days'`;
    });
  }
  try {
    for (const owner of [primary, member.owner]) {
      await db.connectOura(
        owner,
        {
          ...credentials,
          access: owner === primary ? "owner-token" : "member-token",
          refresh: "secret-refresh",
          expires: Date.now() + 3600000,
          subject: "secret-subject",
          scopes: ["daily"],
        },
        null,
      );
      await db.saveJournal(owner, today, {
        mood: 4,
        note: owner === primary ? "owner note" : "member note",
      });
    }
    const enable = { op: "briefPreference", enabled: true, scope: "history" };
    expect((await post(enable)).status).toBe(200);
    const before = await get();
    const revision = before.sources.oura.revision;
    expect(before.dailyBrief).toMatchObject({
      oura: false,
      ouraRevision: revision,
    });
    expect(!!before.dailyBrief.unlimited).toBe(unlimited);
    expect(before.canInvite).toBeUndefined();
    expect((await post({ ...manual, unlimited: true })).status).toBe(400);
    expect((await post(manual, primary)).status).toBe(409);
    const full = {
      ...enable,
      scope: "journal",
      oura: true,
      ouraRevision: revision,
    };
    expect((await post(full, primary)).status).toBe(409);
    expect(
      (await post({ ...full, ouraRevision: crypto.randomUUID() })).status,
    ).toBe(409);
    expect((await post({ ...full, scope: "history" })).status).toBe(400);
    const old = await (await post(read)).json();
    expect(old.state).toBe("ready");
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(calls)).not.toMatch(
      /member note|owner note|HRV|Oura/i,
    );
    expect(ringCalls).toBe(0);
    expect((await post(full)).status).toBe(200);
    expect((await get()).dailyBrief).toMatchObject({
      enabled: true,
      scope: "journal",
      oura: true,
    });
    expect(await (await post(read)).json()).toEqual(old);
    if (!unlimited) {
      expect(await (await post(manual)).json()).toEqual(old);
      await nextDay();
    }
    expect(calls).toHaveLength(2);
    expect(ringCalls).toBe(0);
    const fresh = await (await post(unlimited ? manual : read)).json();
    expect(fresh).toMatchObject({ state: "ready", canRefresh: unlimited });
    expect(fresh.report.sources).toEqual(
      expect.arrayContaining(["Oura", "Mood"]),
    );
    expect(
      fresh.report.evidence.some((f: { morning?: unknown }) => !!f.morning),
    ).toBe(true);
    expect(calls.slice(2).map((c) => c.stage)).toEqual([
      "history_plan",
      "daily_brief",
    ]);
    expect(calls.at(-1)?.input).toContain("78 ms");
    expect(calls.at(-1)?.input).toContain("member note");
    expect(JSON.stringify(calls)).not.toMatch(
      /owner note|secret-night|secret-refresh|token|example\.org/i,
    );
    expect(ringTokens).toEqual(new Set(["Bearer member-token"]));
    const count = ringCalls;
    for (const req of [read, read])
      expect(await (await post(req)).json()).toEqual(fresh);
    expect(ringCalls).toBe(count);
    expect(calls).toHaveLength(4);
    if (unlimited) {
      const journal = (await get()).journal[today];
      await db.saveJournal(
        member.owner,
        today,
        { mood: 3, note: "updated member note" },
        journal.revision,
      );
      // Replacing private text invalidates the old report. It must
      // be possible to generate again without waiting for another day.
      expect(await (await post(read)).json()).toEqual({
        day: today,
        state: "available",
        canRefresh: true,
      });
      expect(calls).toHaveLength(4);
      for (let i = 0; i < 3; i++) {
        const next = await (await post(manual)).json();
        expect(next).toMatchObject({ state: "ready", canRefresh: true });
        expect(calls.at(-1)?.input).toContain("updated member note");
        expect(calls.at(-1)?.input).not.toContain("owner note");
        expect((await get()).dailyBrief.saved.report).toEqual(next.report);
      }
      expect(calls).toHaveLength(10);
      expect(ringCalls).toBe(count * 4);
      expect(ringTokens).toEqual(new Set(["Bearer member-token"]));
      const last = (await get()).dailyBrief.saved.report;
      fail = true;
      expect(await (await post(manual)).json()).toMatchObject({
        state: "failed",
        canRefresh: true,
        report: last,
      });
      expect((await get()).dailyBrief.saved.report).toEqual(last);
      return;
    }
    expect(await (await post(manual)).json()).toEqual(fresh);
    await nextDay();
    fail = true;
    expect(await (await post(read)).json()).toMatchObject({
      state: "failed",
      canRefresh: true,
    });
    expect(await (await post(read)).json()).toMatchObject({
      state: "failed",
      canRefresh: true,
    });
    expect(calls).toHaveLength(5);
    expect(await (await post(manual)).json()).toMatchObject({
      state: "failed",
      canRefresh: false,
    });
    expect(await (await post(manual)).json()).toMatchObject({
      state: "limit",
    });
    expect(calls).toHaveLength(6);
    await db.remove(member.owner, "oura");
    expect((await get()).dailyBrief.oura).toBeUndefined();
    expect((await get()).dailyBrief.saved).toBeUndefined();
    expect((await post(full)).status).toBe(400);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldKey == null) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = oldKey;
    await clean();
  }
}

test("HabitKit phone uploads are account-bound, repeat-safe and revocable", async () => {
  await clean();
  const auth = await import("../lib/auth");
  const api = await import("../app/api/dashboard/route");
  const sync = await import("../app/api/habitkit/sync/route");
  const download = await import("../app/api/habitkit/shortcut/route");
  const { backup } = await import("./fixtures");
  const { parseExport } = await import("../lib/habitkit");
  const member = accounts[0];
  const key = seal(member.owner, "passkey", {
    id: "phone",
    publicKey: "synthetic",
    counter: 0,
  });
  const [row] = await db.transaction(
    member.owner,
    (sql) =>
      sql`insert into health.member_access(passkey) values (${key}) returning session_id`,
  );
  const cookie = async (email: string, owner: string, memberSession?: string) =>
    auth.cookie +
    "=" +
    (await Effect.runPromise(
      auth.sign(
        email,
        owner,
        origin,
        memberSession ? { memberSession } : undefined,
      ),
    ));
  const invited = await cookie(member.email, member.owner, row.session_id);
  const admin = await cookie(primaryEmail, primary);
  const read = async (session = invited) =>
    (await api.GET(request("/api/dashboard", undefined, session))).json();
  const link = (owner: string, session: string, enabled = true) =>
    api.POST(
      request(
        "/api/dashboard",
        { op: "habitkitSync", enabled },
        session,
        auth.viewTag(owner),
      ),
    );
  async function issue(owner = member.owner, session = invited) {
    const res = await link(owner, session);
    expect(res.status).toBe(200);
    const { code } = await res.json();
    expect(code).toEqual(expect.any(String));
    return code as string;
  }

  const stamp = Date.now() - 60_000;
  async function send(
    code: string,
    time = stamp,
    body?: string,
    type = "application/json",
  ) {
    const method = body === undefined ? "GET" : "POST";
    const req = new NextRequest(`${origin}/api/habitkit/sync`, {
      method,
      headers: {
        host: new URL(origin).host,
        ...(code ? { authorization: `Bearer ${code}` } : { cookie: invited }),
        "x-baseline-backup": String(time),
        "content-type": type,
      },
      body,
    });
    return sync[method](req);
  }
  async function reply(res: Promise<Response>, text: string) {
    const response = await res;
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(text);
  }

  try {
    const address = "/api/habitkit/shortcut";
    expect((await download.GET(request(address))).status).toBe(401);
    delete process.env.HABITKIT_SHORTCUT;
    expect((await link(member.owner, invited)).status).toBe(503);
    expect(
      (await download.GET(request(address, undefined, invited))).status,
    ).toBe(404);
    const generic = Buffer.from("AEA1 synthetic shortcut");
    process.env.HABITKIT_SHORTCUT = generic.toString("base64");
    const shortcut = await download.GET(request(address, undefined, invited));
    expect(shortcut.headers.get("content-disposition")).toContain(
      "Sync HabitKit.shortcut",
    );
    expect(shortcut.headers.get("cache-control")).toContain("no-store");
    expect(Buffer.from(await shortcut.arrayBuffer())).toEqual(generic);
    expect((await link(primary, invited)).status).toBe(409);
    expect((await link(member.owner, admin)).status).toBe(409);
    const first = await issue();
    const code = await issue();
    expect(code).not.toBe(first);
    const before = await read();
    expect(before.habitkitShortcut).toBe(true);
    expect(before.habitkitSync).toBeDefined();
    expect(before.habitkitSync.backup).toBeUndefined();
    expect(JSON.stringify(before)).not.toContain(code);
    expect((await read(admin)).habitkitSync).toBeUndefined();

    const file = backup();
    const raw = JSON.stringify({
      ...file,
      owner: primary,
      reminders: ["private reminder"],
    });
    for (const denied of ["", "invalid", first]) {
      expect((await send(denied)).status).toBe(401);
      expect((await send(denied, stamp, raw)).status).toBe(401);
    }
    expect((await send(code, stamp + 600_000)).status).toBe(400);
    expect((await send(code, stamp, "{")).status).toBe(400);
    expect((await send(code, stamp, raw, "text/html")).status).toBe(415);
    expect((await send(code, stamp, " ".repeat(4_000_001))).status).toBe(413);
    await reply(send(code), "upload");
    await reply(send(code, stamp, raw, "application/octet-stream"), "saved");
    const saved = await read();
    expect(saved.habitkitSync.backup).toBe(new Date(stamp).toISOString());
    expect(saved.habits).toEqual(parseExport(raw));
    expect(JSON.stringify(saved)).not.toMatch(/discard this|private reminder/);
    expect((await read(admin)).habits).toEqual([]);

    const revision = saved.sources.habitkit.revision;
    file.completions[0].amountOfCompletions = 17;
    const more = JSON.stringify(file);
    for (const time of [stamp, stamp - 1]) {
      await reply(send(code, time), "skip");
      await reply(send(code, time, more), "skip");
    }
    expect(await db.revision(member.owner, "habitkit")).toBe(revision);
    await reply(send(code, stamp + 1), "upload");
    await reply(send(code, stamp + 1, more, "text/plain"), "saved");
    const current = await read();
    expect(current.habits).toEqual(parseExport(more));
    expect((await send(code, stamp + 2, raw)).status).toBe(409);
    expect((await read()).habits).toEqual(current.habits);
    await reply(send(code, stamp + 2), "upload");

    const ownerCode = await issue(primary, admin);
    const duplicate = await Promise.all([
      send(ownerCode, stamp, raw),
      send(ownerCode, stamp, raw),
    ]);
    expect((await Promise.all(duplicate.map((r) => r.text()))).sort()).toEqual([
      "saved",
      "skip",
    ]);
    const ownerRevision = await db.revision(primary, "habitkit");
    await reply(send(ownerCode, stamp + 1, raw), "skip");
    expect(await db.revision(primary, "habitkit")).toBe(ownerRevision);
    await reply(send(ownerCode, stamp + 1), "skip");
    expect((await read(admin)).habits).toEqual(parseExport(raw));
    const updated = backup();
    updated.intervals[0].requiredNumberOfCompletionsPerDay = 20;
    await reply(send(ownerCode, stamp + 2, JSON.stringify(updated)), "saved");
    expect((await read(admin)).habits[0].targets[0].amount).toBe(20);
    expect((await read()).habits).toEqual(current.habits);
    await db.remove(primary, "habitkit");
    expect((await send(ownerCode, stamp + 2, more)).status).toBe(401);
    expect((await read(admin)).habitkitSync).toBeUndefined();
    expect(await db.revision(primary, "habitkit")).toBeNull();

    await db.saveHabits(
      member.owner,
      parseExport(raw),
      true,
      current.sources.habitkit.revision,
    );
    expect((await send(code, stamp + 3, more)).status).toBe(401);
    const next = await issue();
    expect((await link(member.owner, invited, false)).status).toBe(200);
    expect((await send(next, stamp + 4, more)).status).toBe(401);
    expect((await read()).habits).toEqual(parseExport(raw));
    const last = await issue();
    const prior = process.env.MEMBER_EMAILS;
    delete process.env.MEMBER_EMAILS;
    expect((await send(last)).status).toBe(401);
    process.env.MEMBER_EMAILS = prior;
    await db.transaction(member.owner, async (sql) => {
      await sql`delete from health.member_access`;
      await sql`insert into health.member_access(passkey) values (${key})`;
    });
    expect((await send(last, stamp + 5, more)).status).toBe(401);
  } finally {
    delete process.env.HABITKIT_SHORTCUT;
    await clean();
  }
});
