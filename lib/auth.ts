import { Effect } from "effect";
import { SignJWT, jwtVerify } from "jose";
import type { NextRequest } from "next/server";
export const origin = process.env.APP_URL || "http://127.0.0.1:3127";
export const local =
  process.env.NODE_ENV === "development" &&
  process.env.RECALL_LOCAL === "true" &&
  ["127.0.0.1", "localhost"].includes(new URL(origin).hostname);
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
    origin.startsWith("https://") &&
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
export function sign(email: string, sub: string) {
  return Effect.tryPromise(() =>
    new SignJWT({ email })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(sub)
      .setIssuer(origin)
      .setIssuedAt()
      .setExpirationTime("14d")
      .sign(secret),
  );
}
export function validHost(req: NextRequest) {
  return req.headers.get("host") === new URL(origin).host;
}
export const identity = Effect.fnUntraced(function* (req: NextRequest) {
  if (!validHost(req)) return;
  if (local) return { owner: "local", email: "demo@example.org" };
  if (!configured()) return;
  const session = yield* Effect.tryPromise(() =>
    jwtVerify(req.cookies.get(cookie)?.value || "", secret, {
      issuer: origin,
      algorithms: ["HS256"],
    }),
  ).pipe(Effect.orElseSucceed(() => undefined));
  if (!session) return;
  const { payload } = session;
  if (
    payload.email === allow &&
    allow &&
    payload.sub &&
    (!process.env.GOOGLE_SUB || process.env.GOOGLE_SUB === payload.sub)
  )
    return { owner: payload.sub, email: allow };
});
