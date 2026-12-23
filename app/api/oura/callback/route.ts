import { Effect } from "effect";
import { NextResponse, type NextRequest } from "next/server";
import { identity, local, cookieOptions } from "../../../../lib/auth";
import { finish, type Pending } from "../../../../lib/oura";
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
  let ok = false;
  try {
    if (state) {
      const pending = unseal<Pending>(owner, "oauth", state);
      const grant = await finish(pending, origin, req.nextUrl.searchParams);
      await connectOura(owner, grant, pending.revision);
      ok = true;
    }
  } catch {
    /* Keep codes, state and provider messages out of logs and redirect URLs. */
  }
  const response = NextResponse.redirect(
    origin + (ok ? "/#oura-ready" : "/#oura-error"),
    { status: 303, headers },
  );
  response.cookies.set(name, "", {
    ...cookieOptions,
    secure: !local,
    maxAge: 0,
  });
  return response;
}
