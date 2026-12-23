import { Effect } from "effect";
import { NextResponse, type NextRequest } from "next/server";
import { OAuth2Client } from "google-auth-library";
import {
  configured,
  cookie,
  cookieOptions,
  sign,
  permitted,
  trustedOrigin,
} from "../../../lib/auth";

const stateName = "__Host-recall-state";
const noStore = { "Cache-Control": "private, no-store" };
// Browsers apply __Host- requirements even when expiring a cookie.
const expired = { ...cookieOptions, maxAge: 0 };

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ step: string }> },
) {
  const { step } = await params;
  const origin = trustedOrigin(req);
  if (!configured() || !origin)
    return new Response("Baseline needs configuration.", { status: 503 });
  const google = new OAuth2Client(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    origin + "/auth/callback",
  );
  if (step === "login") {
    // Only allow this fixed in-app destination. Bind it to the existing
    // one-time OAuth state, never an arbitrary redirect URL.
    const state =
      (req.nextUrl.searchParams.get("next") === "passkey" ? "passkey." : "") +
      crypto.randomUUID();
    const response = NextResponse.redirect(
      google.generateAuthUrl({
        scope: ["openid", "email"],
        prompt: "select_account",
        state,
      }),
      { headers: noStore },
    );
    response.cookies.set(stateName, state, { ...cookieOptions, maxAge: 600 });
    return response;
  }
  const q = req.nextUrl.searchParams;
  const code = q.get("code");
  const denied = () => {
    const response = NextResponse.redirect(origin + "/?denied=1", {
      headers: noStore,
    });
    response.cookies.set(stateName, "", expired);
    return response;
  };
  if (
    step === "callback" &&
    code &&
    q.get("state") &&
    q.get("state") === req.cookies.get(stateName)?.value
  ) {
    const login = Effect.gen(function* () {
      const { tokens } = yield* Effect.tryPromise(() => google.getToken(code));
      const idToken = tokens.id_token;
      if (!idToken) return denied();
      const ticket = yield* Effect.tryPromise(() =>
        google.verifyIdToken({
          idToken,
          audience: process.env.GOOGLE_CLIENT_ID,
        }),
      );
      const user = ticket.getPayload();
      if (
        user?.email &&
        permitted(user.email, user.email_verified, user.hd, user.sub)
      ) {
        const returnTo = q.get("state")?.startsWith("passkey.")
          ? origin + "/#settings/passkey"
          : origin;
        const response = NextResponse.redirect(returnTo, { headers: noStore });
        response.cookies.set(stateName, "", expired);
        response.cookies.set(
          cookie,
          yield* sign(user.email.toLowerCase(), user.sub, origin),
          { ...cookieOptions, maxAge: 14 * 86400 },
        );
        return response;
      }
      return denied();
    });
    // Never log OAuth codes or provider responses.
    return Effect.runPromise(login.pipe(Effect.orElseSucceed(denied)));
  }
  return denied();
}
export async function POST(req: NextRequest) {
  const origin = trustedOrigin(req);
  if (
    req.nextUrl.pathname !== "/auth/logout" ||
    !origin ||
    req.headers.get("origin") !== origin
  )
    return NextResponse.json(
      { signedOut: false },
      { status: 403, headers: noStore },
    );
  const response = NextResponse.json({ signedOut: true }, { headers: noStore });
  for (const name of [
    cookie,
    stateName,
    "__Host-oura-state",
    "__Host-passkey-state",
  ])
    response.cookies.set(name, "", expired);
  return response;
}
