import { Effect } from "effect";
import { NextResponse, type NextRequest } from "next/server";
import {
  identity,
  local,
  cookieOptions,
  trustedOrigin,
} from "../../../../lib/auth";
import { finishStrava, type StravaPending } from "../../../../lib/strava";
import { saveStrava } from "../../../../lib/strava-store";
import { Problem } from "../../../../lib/types";
import { unseal } from "../../../../lib/vault";

export async function GET(req: NextRequest) {
  const headers = { "Cache-Control": "private, no-store" };
  const origin = trustedOrigin(req);
  if (!origin) return new Response(null, { status: 403, headers });
  const name = local ? "strava-state" : "__Host-strava-state";
  let result = "expired";
  try {
    const user = await Effect.runPromise(identity(req));
    const cookie = req.cookies.get(name)?.value;
    if (user && cookie) {
      const pending = unseal<StravaPending>(user.owner, "strava/oauth", cookie);
      result = "error";
      const grant = await finishStrava(
        pending,
        origin,
        req.nextUrl.searchParams,
      );
      await saveStrava(user.owner, pending.revision, { grant });
      result =
        pending.includePrivate && !grant.includePrivate ? "limited" : "ready";
    }
  } catch (error) {
    if (error instanceof Problem) {
      if (error.status === 400) result = "cancelled";
      if (error.status === 403) result = "permission";
      if (error.status === 409) result = "changed";
    }
  }
  const response = NextResponse.redirect(origin + "/#strava-" + result, {
    status: 303,
    headers,
  });
  response.cookies.set(name, "", {
    ...cookieOptions,
    secure: !local,
    maxAge: 0,
  });
  return response;
}
