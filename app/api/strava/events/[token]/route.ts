import { timingSafeEqual } from "node:crypto";
import { after, type NextRequest } from "next/server";
import { z } from "zod";
import { trustedOrigin } from "../../../../../lib/auth";
import { readJSON } from "../../../../../lib/json";
import { notifyStrava } from "../../../../../lib/strava-store";
import { stravaClient, stravaReady } from "../../../../../lib/strava";
import { Problem } from "../../../../../lib/types";

const headers = { "Cache-Control": "private, no-store" };
const empty = (status: number) => new Response(null, { status, headers });
type Context = { params: Promise<{ token: string }> };
async function recognized(req: NextRequest, context: Context) {
  const secret = process.env.STRAVA_WEBHOOK_TOKEN ?? "";
  const { token } = await context.params;
  return (
    trustedOrigin(req)?.startsWith("https://") &&
    stravaClient() &&
    /^[0-9a-f]{64}$/.test(secret) &&
    /^[0-9a-f]{64}$/.test(token) &&
    timingSafeEqual(Buffer.from(token), Buffer.from(secret))
  );
}
export async function GET(req: NextRequest, context: Context) {
  if (!(await recognized(req, context))) return empty(404);
  const q = req.nextUrl.searchParams;
  const challenge = q.get("hub.challenge");
  if (
    q.get("hub.mode") !== "subscribe" ||
    q.get("hub.verify_token") !== "baseline" ||
    !challenge ||
    challenge.length > 1024
  )
    return empty(400);
  return Response.json({ "hub.challenge": challenge }, { headers });
}

const event = z.object({
  subscription_id: z.int().positive(),
  owner_id: z.int().positive(),
  object_id: z.int().positive(),
  event_time: z.int().positive(),
  object_type: z.enum(["athlete", "activity"]),
  aspect_type: z.enum(["create", "update", "delete"]),
  updates: z
    .object({ authorized: z.union([z.string(), z.boolean()]).optional() })
    .optional(),
});
export async function POST(req: NextRequest, context: Context) {
  if (!stravaReady() || !(await recognized(req, context))) return empty(404);
  try {
    const result = event.safeParse(await readJSON(req, 16384));
    if (!result.success) return empty(400);
    const e = result.data;
    if (String(e.subscription_id) !== process.env.STRAVA_SUBSCRIPTION_ID)
      return empty(403);
    if (Math.abs(e.event_time * 1000 - Date.now()) > 15 * 60000)
      return empty(200);
    const revoked =
      e.object_type === "athlete" &&
      e.object_id === e.owner_id &&
      String(e.updates?.authorized) === "false";
    if (e.object_type === "activity" || revoked) {
      const id = e.owner_id;
      after(async () => {
        try {
          await notifyStrava(id, revoked);
        } catch {
          /* Recheck on open. */
        }
      });
    }
    return empty(200);
  } catch (e) {
    return empty(e instanceof Problem ? e.status : 400);
  }
}
