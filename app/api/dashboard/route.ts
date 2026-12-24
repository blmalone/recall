import { NextResponse, type NextRequest } from "next/server";
import { Effect } from "effect";
import { z } from "zod";
import {
  configured,
  identity,
  local,
  cookieOptions,
  trustedOrigin,
  viewTag,
} from "../../../lib/auth";
import { readJSON } from "../../../lib/json";
import { members, passkeyOrigin } from "../../../lib/household";
import { invite, sharedClient } from "../../../lib/membership";
import * as db from "../../../lib/db";
import { validDay, validZone } from "../../../lib/calendar";
import { journalSchema } from "../../../lib/journal";
import { focusSchema, focusTests } from "../../../lib/focus";
import { overviewSections } from "../../../lib/overview-order";
import { dailyBrief, setBriefPreference } from "../../../lib/brief";
import { workoutFile, summarise } from "../../../lib/hevy";
import { habitSchema } from "../../../lib/habitkit";
import { archiveSchema } from "../../../lib/storage";
import { authorize } from "../../../lib/oura";
import { Problem } from "../../../lib/types";
import { keyReady, seal } from "../../../lib/vault";

export const maxDuration = 180;
const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  Vary: "Cookie",
};
const json = (value: unknown, status = 200) =>
  NextResponse.json(value, { status, headers });
const authError = (req: NextRequest) => {
  const origin = trustedOrigin(req);
  return json(
    {
      error: "Sign in to continue.",
      passkey:
        !!origin && origin === passkeyOrigin() && configured() && keyReady(),
    },
    401,
  );
};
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
  z.strictObject({
    op: z.literal("briefPreference"),
    enabled: z.boolean(),
    scope: z.enum(["summary", "history", "journal"]).optional(),
    oura: z.boolean().optional(),
    ouraRevision: z.uuid().optional(),
  }),
  z.strictObject({ op: z.literal("dismissBriefUpgrade") }),
  z.strictObject({
    op: z.literal("dailyBrief"),
    refresh: z.boolean(),
  }),
  z.strictObject({
    op: z.literal("journal"),
    day,
    entry: journalSchema.nullable(),
    revision: z.uuid().optional(),
  }),
  z.strictObject({
    op: z.literal("clearJournal"),
    revisions: z.array(z.uuid()).min(1).max(40000),
  }),
  z.strictObject({
    op: z.literal("invite"),
    email: z.email(),
    cancel: z.boolean().optional(),
  }),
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
  z.strictObject({
    op: z.literal("hevyFile"),
    workouts: workoutFile,
    revision: z.uuid().optional(),
    replace: z.boolean(),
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
  z.strictObject({
    op: z.literal("overviewOrder"),
    order: z
      .array(z.enum(overviewSections))
      .length(overviewSections.length)
      .refine((ids) => new Set(ids).size === ids.length),
  }),
  z.object({ op: z.literal("workout"), id: z.string().max(200) }),
  z.object({
    op: z.literal("remove"),
    provider: z.enum(["oura", "habitkit", "hevy"]),
  }),
]);
async function body(req: NextRequest) {
  const input = action.safeParse(
    await readJSON(
      req,
      4000000,
      "This import is too large (4 MB after removing notes).",
    ),
  );
  if (!input.success) throw new Problem("Check your input and try again.");
  return input.data;
}
// Only a signed-in owner can request extra paid generations. The local
// development shortcut and invited accounts retain the normal limit.
function briefOwner(user: { member: boolean }) {
  return !local && user.member === false;
}
export async function GET(req: NextRequest) {
  try {
    const user = await Effect.runPromise(identity(req));
    if (!user) return authError(req);
    const accounts = members();
    const dashboard = await db.dashboard(user.owner, user.email);
    if (dashboard.dailyBrief && briefOwner(user))
      dashboard.dailyBrief.unlimited = true;
    const passkey = passkeyOrigin() === user.origin && dashboard.secureSetup;
    if (accounts.length || passkey) {
      dashboard.viewTag = viewTag(user.owner);
      dashboard.passkey = passkey;
      if (!user.member && accounts.length) dashboard.canInvite = true;
      if (user.member) {
        dashboard.member = true;
        dashboard.googleLinked = user.googleLinked;
        dashboard.sharedOura = user.sharedOura;
      }
    }
    return json(dashboard);
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: NextRequest) {
  try {
    const user = await Effect.runPromise(identity(req));
    if (!user) return authError(req);
    const { owner, origin } = user;
    if (req.headers.get("origin") !== origin)
      return json({ error: "Origin rejected." }, 403);
    const accounts = members();
    const tag = req.headers.get("x-baseline-view");
    if ((tag || accounts.length) && tag !== viewTag(owner))
      return json(
        { error: "Your account changed. Reload before continuing." },
        409,
      );
    const a = await body(req);
    switch (a.op) {
      case "briefPreference":
        await setBriefPreference(
          owner,
          a.enabled,
          a.scope,
          a.oura,
          a.ouraRevision,
        );
        break;
      case "dismissBriefUpgrade":
        await db.transaction(
          owner,
          (sql) => sql`update health.daily_briefs
          set upgrade_dismissed=true where enabled and not oura_enabled`,
        );
        break;
      case "dailyBrief":
        return json(await dailyBrief(owner, a.refresh, briefOwner(user)));
      case "invite": {
        const account = accounts.find((m) => m.email === a.email);
        if (!account || user.member)
          throw new Problem(
            "Only the owner can create links for approved email addresses.",
            403,
          );
        return json(await invite(owner, account, a.cancel));
      }
      case "authorize": {
        const shared =
          user.member && !a.clientId ? await sharedClient(owner) : undefined;
        const details =
          a.clientId && a.clientSecret
            ? {
                client: { clientId: a.clientId, clientSecret: a.clientSecret },
                revision: await db.revision(owner, "oura"),
              }
            : shared
              ? { client: shared, revision: await db.revision(owner, "oura") }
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
      case "hevyFile": {
        if (a.revision && !a.replace)
          throw new Problem(
            "Confirm replacement of the previous workout file.",
          );
        const items = a.workouts
          .map(summarise)
          .sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
        await db.saveWorkouts(
          owner,
          items,
          null,
          a.revision ?? null,
          new Date(),
        );
        break;
      }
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
      case "journal":
        return json({
          row: await db.saveJournal(owner, a.day, a.entry, a.revision),
        });
      case "clearJournal":
        await db.clearJournal(owner, a.revisions);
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
      case "overviewOrder":
        await db.saveOverviewOrder(owner, a.order);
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
