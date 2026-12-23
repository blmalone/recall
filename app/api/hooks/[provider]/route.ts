import { after, type NextRequest } from "next/server";
import { trustedOrigin } from "../../../../lib/auth";
import { deliverySource, notifySource, updateHevy } from "../../../../lib/db";
import { unseal } from "../../../../lib/vault";
import type { Grant } from "../../../../lib/oura";
import {
  challenge,
  deliveryOwners,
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
  return trustedOrigin(req)?.startsWith("https://") ? deliveryOwners() : [];
}

export async function GET(req: NextRequest, { params }: Context) {
  const owners = target(req);
  if (!owners.length || (await params).provider !== "oura") return empty(404);
  try {
    let found = false;
    for (const owner of owners) {
      const source = await deliverySource(owner, "oura");
      if (!source) continue;
      found = true;
      const client = unseal<Grant>(owner, "oura", source.vault);
      const value = challenge(
        client.clientSecret,
        owner,
        req.nextUrl.searchParams,
      );
      if (value) return Response.json({ challenge: value }, { headers });
    }
    return empty(found ? 401 : 404);
  } catch {
    return empty(503);
  }
}

export async function POST(req: NextRequest, { params }: Context) {
  const owners = target(req);
  const { provider } = await params;
  if (!owners.length || (provider !== "hevy" && provider !== "oura"))
    return empty(404);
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
    let signed = false,
      found = false;
    for (const owner of owners) {
      const source = await deliverySource(owner, provider);
      if (!source) continue;
      found = true;
      if (provider === "oura") {
        const grant = unseal<Grant>(owner, "oura", source.vault);
        if (!validOuraDelivery(grant.clientSecret, req.headers, raw)) continue;
        signed = true;
        const event = ouraDelivery.safeParse(JSON.parse(raw));
        if (!event.success) return empty(400);
        // Shared applications receive events for every Oura user. Ignore
        // unrecognized or missing subjects, even when the signature is valid.
        if (
          (owners.length > 1 || grant.subject) &&
          (!grant.subject || grant.subject !== event.data.user_id)
        )
          continue;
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
          continue;
        const event = hevyDelivery.safeParse(JSON.parse(raw));
        if (!event.success) return empty(400);
        if (!(await notifySource(owner, provider, source.revision)))
          return empty(409);
        // A missed update is recovered by the next foreground check.
        after(async () => {
          try {
            await updateHevy(owner, event.data.workoutId);
          } catch {
            /* Fall back to foreground sync. */
          }
        });
      }
      return empty(200);
    }
    return empty(signed ? 200 : found ? 401 : 404);
  } catch (e) {
    return empty(e instanceof SyntaxError ? 400 : 503);
  }
}
