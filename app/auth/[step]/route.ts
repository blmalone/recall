import { Effect } from "effect";
import { NextResponse, type NextRequest } from "next/server";
import { OAuth2Client } from "google-auth-library";
import { members } from "../../../lib/household";
import { currentAccess } from "../../../lib/membership";
import {
  googleChallenge,
  passkeyCookie,
  setChallenge,
} from "../../../lib/passkey-state";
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
    return new NextResponse("Baseline needs configuration.", {
      status: 503,
      headers: noStore,
    });
  const google = new OAuth2Client(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    `${origin}/auth/callback`,
  );
  if (step === "login") {
    // Bind only known in-app destinations to the one-time sign-in state.
    const next = req.nextUrl.searchParams.get("next");
    const state =
      (next === "passkey" || next === "sync" ? `${next}.` : "") +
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
  const denied = (reason = "retry") => {
    const response = NextResponse.redirect(`${origin}/?denied=${reason}`, {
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
      const email = user?.email?.toLowerCase();
      if (!email || user?.email_verified !== true || !user.sub)
        return denied("account");
      const setup = q.get("state")?.startsWith("passkey.");
      const response = NextResponse.redirect(
        setup
          ? `${origin}/#settings/passkey`
          : q.get("state")?.startsWith("sync.")
            ? `${origin}/#settings/habitkit`
            : origin,
        { headers: noStore },
      );
      response.cookies.set(stateName, "", expired);
      let token: string;
      if (permitted(email, user.email_verified, user.hd, user.sub)) {
        token = yield* sign(email, user.sub, origin);
      } else {
        // The owner confirmation flow must never switch to a member.
        const member = members().find(
          (m) => m.email === email && m.origin === origin,
        );
        if (
          setup ||
          !member ||
          !email.endsWith("@gmail.com") ||
          user.sub === process.env.GOOGLE_SUB
        )
          return denied("account");
        const access = yield* Effect.tryPromise(() => currentAccess(member));
        if (!access?.key) return denied("account");
        const { google, id } = access.key;
        if (!google) {
          // No session until the matching, existing passkey confirms.
          const state = yield* Effect.tryPromise(() =>
            googleChallenge(
              origin,
              member.owner,
              access.revision,
              id,
              user.sub,
            ),
          );
          response.headers.set("location", `${origin}/#link-google`);
          return setChallenge(response, origin, state);
        }
        if (google.subject !== user.sub) return denied("account");
        token = yield* sign(email, member.owner, origin, {
          memberSession: google.session,
        });
      }
      response.cookies.set(passkeyCookie, "", expired);
      response.cookies.set(cookie, token, {
        ...cookieOptions,
        maxAge: 14 * 86400,
      });
      return response;
    });
    // Never log OAuth codes or provider responses.
    return Effect.runPromise(login.pipe(Effect.orElseSucceed(() => denied())));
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
  for (const name of [cookie, stateName, "__Host-oura-state", passkeyCookie])
    response.cookies.set(name, "", expired);
  return response;
}
