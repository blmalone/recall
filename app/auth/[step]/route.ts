import { Effect } from "effect";
import { NextResponse, type NextRequest } from "next/server";
import { OAuth2Client } from "google-auth-library";
import {
  configured,
  origin,
  cookie,
  cookieOptions,
  sign,
  permitted,
  validHost,
} from "../../../lib/auth";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ step: string }> },
) {
  const { step } = await params;
  if (!configured() || !validHost(req))
    return new Response("Recall needs configuration.", { status: 503 });
  const google = new OAuth2Client(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    origin + "/auth/callback",
  );
  const stateName = "__Host-recall-state";
  if (step === "login") {
    const state = crypto.randomUUID();
    const response = NextResponse.redirect(
      google.generateAuthUrl({
        scope: ["openid", "email"],
        prompt: "select_account",
        state,
      }),
    );
    response.cookies.set(stateName, state, { ...cookieOptions, maxAge: 600 });
    return response;
  }
  const q = req.nextUrl.searchParams;
  const code = q.get("code");
  const denied = () => NextResponse.redirect(origin + "/?denied=1");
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
        const response = NextResponse.redirect(origin);
        response.cookies.delete(stateName);
        response.cookies.set(
          cookie,
          yield* sign(user.email.toLowerCase(), user.sub),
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
  if (!validHost(req) || req.headers.get("origin") !== origin)
    return new Response(null, { status: 403 });
  const response = NextResponse.redirect(origin, 303);
  response.cookies.delete(cookie);
  return response;
}
