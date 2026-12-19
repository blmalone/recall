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
  if (
    step === "callback" &&
    code &&
    q.get("state") &&
    q.get("state") === req.cookies.get(stateName)?.value
  ) {
    try {
      const { tokens } = await google.getToken(code);
      if (!tokens.id_token) throw Error();
      const user = (
        await google.verifyIdToken({
          idToken: tokens.id_token,
          audience: process.env.GOOGLE_CLIENT_ID,
        })
      ).getPayload();
      if (
        user?.email &&
        permitted(user.email, user.email_verified, user.hd, user.sub)
      ) {
        const response = NextResponse.redirect(origin);
        response.cookies.delete(stateName);
        response.cookies.set(
          cookie,
          await sign(user.email.toLowerCase(), user.sub),
          { ...cookieOptions, maxAge: 14 * 86400 },
        );
        return response;
      }
    } catch {
      /* Never log OAuth codes or provider responses. */
    }
  }
  return NextResponse.redirect(origin + "/?denied=1");
}
export async function POST(req: NextRequest) {
  if (!validHost(req) || req.headers.get("origin") !== origin)
    return new Response(null, { status: 403 });
  const response = NextResponse.redirect(origin, 303);
  response.cookies.delete(cookie);
  return response;
}
