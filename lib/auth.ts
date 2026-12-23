import { createHmac } from "node:crypto";
import { members } from "./household";
import { enrolledSession } from "./membership";
import { Effect } from "effect";
import { SignJWT, jwtVerify } from "jose";
import type { NextRequest } from "next/server";
const primary = process.env.APP_URL || "http://127.0.0.1:3127";
function loopback(value: string | undefined) {
  return (
    !!value &&
    URL.canParse(value) &&
    ["127.0.0.1", "localhost"].includes(new URL(value).hostname)
  );
}
export const local =
  process.env.NODE_ENV === "development" &&
  !process.env.VERCEL &&
  process.env.RECALL_LOCAL === "true" &&
  loopback(primary) &&
  loopback(process.env.DATABASE_URL);
const alternate = process.env.ALTERNATE_APP_URL;
const origins = [primary];
if (
  !local &&
  alternate?.startsWith("https://") &&
  new URL(alternate).origin === alternate
)
  origins.push(alternate);

// Never derive OAuth callbacks from an untrusted Host or forwarded header.
export function trustedOrigin(req: NextRequest) {
  return origins.find((url) => new URL(url).host === req.headers.get("host"));
}
export const cookie = "__Host-recall";
export const cookieOptions = {
  httpOnly: true,
  secure: true,
  path: "/",
  sameSite: "lax" as const,
};
const secret = new TextEncoder().encode(process.env.SESSION_SECRET);
const allow = process.env.ALLOWED_EMAIL?.trim().toLowerCase();
export function configured() {
  return !!(
    primary.startsWith("https://") &&
    secret.length >= 32 &&
    allow &&
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET &&
    process.env.DATABASE_URL
  );
}
export function permitted(
  email?: string,
  verified?: boolean,
  hosted?: string,
  sub?: string,
) {
  return !!(
    verified &&
    email &&
    email.toLowerCase() === allow &&
    (process.env.GOOGLE_SUB
      ? sub === process.env.GOOGLE_SUB
      : hosted || email.endsWith("@gmail.com"))
  );
}
// Guard writes from another tab after this browser changes accounts.
export function viewTag(owner: string) {
  return createHmac("sha256", secret)
    .update("baseline/view/" + owner)
    .digest("base64url");
}
export function sign(
  email: string,
  sub: string,
  origin: string,
  memberSession?: string,
) {
  return Effect.tryPromise(() =>
    new SignJWT({ email, memberSession })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(sub)
      .setIssuer(origin)
      .setIssuedAt()
      .setExpirationTime("14d")
      .sign(secret),
  );
}
export const identity = Effect.fnUntraced(function* (req: NextRequest) {
  const origin = trustedOrigin(req);
  if (!origin) return;
  if (local)
    return {
      owner: "local",
      email: "demo@example.org",
      origin,
      member: false as const,
    };
  if (!configured()) return;
  const session = yield* Effect.tryPromise(() =>
    jwtVerify(req.cookies.get(cookie)?.value || "", secret, {
      issuer: origin,
      algorithms: ["HS256"],
    }),
  ).pipe(Effect.orElseSucceed(() => undefined));
  if (!session) return;
  const { payload } = session;
  if (typeof payload.memberSession === "string") {
    const account = members().find((item) => item.owner === payload.sub);
    const sessionId = payload.memberSession;
    if (
      !account ||
      origin !== account.origin ||
      payload.email !== account.email ||
      payload.sub !== account.owner
    )
      return;
    const enrolled = yield* Effect.tryPromise(() =>
      enrolledSession(account.owner, sessionId),
    );
    if (enrolled) return { ...account, ...enrolled, member: true as const };
    return;
  }
  if (
    payload.email === allow &&
    allow &&
    payload.sub &&
    !payload.sub.startsWith("member:") &&
    (!process.env.GOOGLE_SUB || process.env.GOOGLE_SUB === payload.sub)
  )
    return { owner: payload.sub, email: allow, origin, member: false as const };
});
