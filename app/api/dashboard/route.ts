import { NextResponse, type NextRequest } from "next/server";
import { Effect } from "effect";
import { z } from "zod";
import { identity, local, cookieOptions } from "../../../lib/auth";
import * as db from "../../../lib/db";
import { validDay, validZone } from "../../../lib/calendar";
import { focusSchema, focusTests } from "../../../lib/focus";
import { habitSchema } from "../../../lib/habitkit";
import { archiveSchema } from "../../../lib/storage";
import { authorize } from "../../../lib/oura";
import { Problem } from "../../../lib/types";
import { seal } from "../../../lib/vault";

export const maxDuration = 180;
const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  Vary: "Cookie",
};
const json = (value: unknown, status = 200) =>
  NextResponse.json(value, { status, headers });
const authError = () => json({ error: "Sign in to continue." }, 401);
function failure(e: unknown) {
  return e instanceof Problem
    ? json({ error: e.message }, e.status)
    : json({ error: "Unable to access your data. Please try again." }, 503);
}
const secret = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .regex(/^[!-~]+$/);
const day = z
  .string()
  .length(10)
  .refine((d) => validDay(d) && d >= "2013-01-01");
const action = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("authorize"),
      clientId: secret.optional(),
      clientSecret: secret.optional(),
      extended: z.boolean().optional(),
    })
    .refine((a) => !!a.clientId === !!a.clientSecret),
  z.object({
    op: z.literal("oura"),
    full: z.boolean().optional(),
    recent: z.boolean().optional(),
    from: day.optional(),
  }),
  z.object({
    op: z.literal("pulse"),
    revision: z.uuid(),
    from: day,
    to: day.optional(),
  }),
  z.object({ op: z.literal("hevy"), apiKey: secret.optional() }),
  z.object({ op: z.literal("delivery"), provider: z.enum(["oura", "hevy"]) }),
  z.object({ op: z.literal("activity") }),
  z.object({ op: z.literal("changes") }),
  z.strictObject({
    op: z.literal("focus"),
    day,
    check: focusSchema,
    replace: z.uuid().optional(),
  }),
  z
    .strictObject({
      op: z.literal("removeFocus"),
      day: day.nullable(),
      revisions: z
        .partialRecord(z.enum(focusTests), z.uuid())
        .refine((v) => Object.keys(v).length > 0)
        .optional(),
    })
    .refine((v) => (v.day === null) === (v.revisions === undefined)),
  z
    .strictObject({
      op: z.literal("workRating"),
      day,
      score: z.int().min(1).max(5).nullable(),
      revision: z.uuid().optional(),
    })
    .refine((v) => v.score !== null || !!v.revision),
  z.strictObject({
    op: z.literal("archive"),
    ring: archiveSchema,
    revision: z.uuid().optional(),
  }),
  z.strictObject({ op: z.literal("clearArchive"), revision: z.uuid() }),
  z.object({
    op: z.literal("habitkit"),
    habits: habitSchema,
    replace: z.boolean().optional(),
    revision: z.uuid().optional(),
  }),
  z.object({
    op: z.literal("settings"),
    zone: z.string().max(100).refine(validZone),
    weight: z.enum(["kg", "lb"]),
    heightCm: z.number().positive().max(300).optional(),
    weightKg: z.number().positive().max(1000).optional(),
  }),
  z.object({ op: z.literal("workout"), id: z.string().max(200) }),
  z.object({
    op: z.literal("remove"),
    provider: z.enum(["oura", "habitkit", "hevy"]),
  }),
]);
async function body(req: NextRequest) {
  if (
    req.headers.get("content-type")?.split(";")[0] !== "application/json" ||
    !req.body
  )
    throw new Problem("Send JSON.", 415);
  const reader = req.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 4000000) {
      await reader.cancel();
      throw new Problem(
        "This import is too large (4 MB after removing notes).",
        413,
      );
    }
    chunks.push(value);
  }
  try {
    return action.parse(JSON.parse(Buffer.concat(chunks).toString()));
  } catch {
    throw new Problem("Check your input and try again.");
  }
}
export async function GET(req: NextRequest) {
  try {
    const user = await Effect.runPromise(identity(req));
    if (!user) return authError();
    return json(await db.dashboard(user.owner, user.email));
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: NextRequest) {
  try {
    const user = await Effect.runPromise(identity(req));
    if (!user) return authError();
    const { owner, origin } = user;
    if (req.headers.get("origin") !== origin)
      return json({ error: "Origin rejected." }, 403);
    const a = await body(req);
    switch (a.op) {
      case "authorize": {
        const details =
          a.clientId && a.clientSecret
            ? {
                client: { clientId: a.clientId, clientSecret: a.clientSecret },
                revision: await db.revision(owner, "oura"),
              }
            : await db.ouraClient(owner);
        const { url, pending } = authorize(
          details.client,
          origin,
          details.revision,
          a.extended,
        );
        const response = json({ url });
        response.cookies.set(
          local ? "oura-state" : "__Host-oura-state",
          seal(owner, "oauth", pending),
          { ...cookieOptions, secure: !local, maxAge: 600 },
        );
        return response;
      }
      case "workout":
        return json({ exercises: await db.details(owner, a.id) });
      case "oura":
        return json(
          await db.syncOura(owner, !!a.full, new Date(), a.from, !!a.recent),
        );
      case "pulse":
        return json(await db.syncPulse(owner, a.revision, a.from, a.to));
      case "hevy":
        return json({ workouts: await db.syncHevy(owner, a.apiKey) });
      case "delivery":
        return json(await db.enableDelivery(owner, a.provider, origin));
      case "activity":
        return json(await db.activity(owner));
      case "focus":
        await db.saveFocus(owner, a.day, a.check, a.replace);
        break;
      case "removeFocus":
        await db.removeFocus(owner, a.day, a.revisions);
        break;
      case "workRating":
        await db.saveWorkRating(owner, a.day, a.score, a.revision);
        break;
      case "changes": {
        const checked = new Date().toISOString();
        return json({ changed: await db.updateHevy(owner), checked });
      }
      case "habitkit":
        await db.saveHabits(owner, a.habits, a.replace, a.revision);
        break;
      case "archive":
      case "clearArchive":
        await db.saveArchive(
          owner,
          a.op === "archive" ? a.ring : null,
          a.revision,
        );
        break;
      case "settings":
        await db.saveSettings(owner, a);
        break;
      case "remove":
        await db.remove(owner, a.provider);
        break;
    }
    return json({ ok: true });
  } catch (e) {
    return failure(e);
  }
}
