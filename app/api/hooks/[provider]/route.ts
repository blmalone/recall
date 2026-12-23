import { after, type NextRequest } from "next/server";
import { deliverySource, notifySource, updateHevy } from "../../../../lib/db";
import { unseal } from "../../../../lib/vault";
import type { Grant } from "../../../../lib/oura";
import {
  challenge,
  deliveryOwner,
  hevyDelivery,
  ouraDelivery,
  validOuraDelivery,
  validHevyDelivery,
} from "../../../../lib/notifications";

export const maxDuration = 90;
type Context = { params: Promise<{ provider: string }> };
const headers = { "Cache-Control": "private, no-store" };
const empty = (status: number) => new Response(null, { status, headers });
function target(req: NextRequest) {
  const origin = process.env.APP_URL;
  return origin && new URL(origin).host === req.headers.get("host")
    ? deliveryOwner()
    : undefined;
}

export async function GET(req: NextRequest, { params }: Context) {
  const owner = target(req);
  if (!owner || (await params).provider !== "oura") return empty(404);
  try {
    const source = await deliverySource(owner, "oura");
    if (!source) return empty(404);
    const client = unseal<Grant>(owner, "oura", source.vault);
    const value = challenge(
      client.clientSecret,
      owner,
      req.nextUrl.searchParams,
    );
    return value
      ? Response.json({ challenge: value }, { headers })
      : empty(401);
  } catch {
    return empty(503);
  }
}

export async function POST(req: NextRequest, { params }: Context) {
  const owner = target(req);
  const { provider } = await params;
  if (!owner || (provider !== "hevy" && provider !== "oura")) return empty(404);
  if (!req.body || Number(req.headers.get("content-length")) > 16384)
    return empty(413);
  if (
    !req.headers.has(provider === "hevy" ? "authorization" : "x-oura-signature")
  )
    return empty(401);
  try {
    const reader = req.body.getReader();
    let n = 0;
    const chunks: Uint8Array[] = [];
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > 16384) {
        await reader.cancel();
        return empty(413);
      }
      chunks.push(value);
    }
    const raw = Buffer.concat(chunks).toString("utf8");
    const source = await deliverySource(owner, provider);
    if (!source) return empty(404);
    if (provider === "oura") {
      const grant = unseal<Grant>(owner, "oura", source.vault);
      if (!validOuraDelivery(grant.clientSecret, req.headers, raw))
        return empty(401);
      const event = ouraDelivery.safeParse(JSON.parse(raw));
      if (!event.success) return empty(400);
      // A signed change is a freshness hint. Never store the Oura payload.
      if (!(await notifySource(owner, provider, source.revision)))
        return empty(409);
    } else {
      if (
        !validHevyDelivery(
          owner,
          source.vault,
          req.headers.get("authorization"),
        )
      )
        return empty(401);
      const event = hevyDelivery.safeParse(JSON.parse(raw));
      if (!event.success) return empty(400);
      if (!(await notifySource(owner, provider, source.revision)))
        return empty(409);
      // Hevy needs a 200 within five seconds. A missed update is recovered
      // through the regular event feed on the next foreground check.
      after(async () => {
        try {
          await updateHevy(owner, event.data.workoutId);
        } catch {
          /* Fall back to foreground sync. */
        }
      });
    }
    return empty(200);
  } catch (e) {
    return empty(e instanceof SyntaxError ? 400 : 503);
  }
}
