import { Effect } from "effect";
import { NextResponse, type NextRequest } from "next/server";
import { identity, local, cookieOptions } from "../../../../lib/auth";
import {
  finish,
  OuraConnectionError,
  type Pending,
} from "../../../../lib/oura";
import { Problem } from "../../../../lib/types";
import { connectOura } from "../../../../lib/db";
import { unseal } from "../../../../lib/vault";

export async function GET(req: NextRequest) {
  const user = await Effect.runPromise(identity(req));
  const headers = { "Cache-Control": "private, no-store" };
  if (!user)
    return new Response("Sign in before connecting Oura.", {
      status: 401,
      headers,
    });
  const { owner, origin } = user;
  const name = local ? "oura-state" : "__Host-oura-state";
  const state = req.cookies.get(name)?.value;
  let result = "expired";
  try {
    if (state) {
      const pending = unseal<Pending>(owner, "oauth", state);
      const params = req.nextUrl.searchParams;
      if (pending.state === params.get("state") && params.get("error")) {
        result = params.get("error") === "access_denied" ? "denied" : "scope";
      } else {
        const exchange = finish(pending, origin, params);
        result = "exchange";
        const grant = await exchange;
        result = "save";
        await connectOura(owner, grant, pending.revision);
        result = "ready";
      }
    }
  } catch (err) {
    // Only redirect with known failure categories. Never echo provider input.
    if (err instanceof OuraConnectionError) result = err.reason;
    else if (err instanceof Problem && err.status === 403)
      result = "credentials";
    else if (err instanceof Problem && err.status === 409) result = "changed";
  }
  const response = NextResponse.redirect(origin + "/#oura-" + result, {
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
