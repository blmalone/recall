import { randomUUID } from "node:crypto";
import { dayAt } from "./calendar";
import type { Fact } from "./brief-facts";
import { interpret, planHistory } from "./brief-model";
import {
  prepareHistory,
  reuseQuestions,
  saveQuestions,
  type History,
  type WeeklyPlan,
} from "./brief-history";
import {
  briefRing,
  forgetBriefRing,
  briefAccess,
  preferences,
  trackingRecords,
  transaction,
  type Tx,
} from "./db";
import { keyReady, seal, unseal } from "./vault";
import { isBriefScope, Problem } from "./types";
import type { BriefScope, Ring, Settings, Workout, Exercise } from "./types";

export type BriefReport = Awaited<ReturnType<typeof interpret>> & {
  at: string;
  sources?: string[];
  comparisons?: Fact[];
};
export type BriefView = {
  day: string;
  state:
    | "ready"
    | "empty"
    | "working"
    | "failed"
    | "changed"
    | "limit"
    | "available"
    | "ouraUnavailable";
  report?: BriefReport;
  canRefresh?: boolean;
};
type Stored = {
  report: BriefReport;
  fingerprint: string;
  questions?: WeeklyPlan;
};
type Claim = {
  id: string;
  day: string;
  scope: BriefScope;
  prepared?: History;
  prior?: BriefReport;
  questions?: WeeklyPlan;
  unlimited: boolean;
  canRetry: boolean;
};

function configured() {
  if (!keyReady() || !process.env.OPENAI_API_KEY?.trim())
    throw new Problem("Daily briefs aren’t configured.", 503);
}

type Preference =
  | { enabled: false }
  | { enabled: true; scope: BriefScope; oura?: boolean; ouraRevision?: string };

export async function setBriefPreference(
  owner: string,
  preference: Preference,
) {
  if (preference.enabled) configured();
  await transaction(owner, async (sql) => {
    if (!preference.enabled) {
      await sql`update health.daily_briefs set enabled=false, scope='summary', oura_enabled=false, request_id=null,
        report=null, report_day=null`;
      return;
    }
    const { scope, oura = false, ouraRevision } = preference;
    if (oura) {
      const member = owner.startsWith("member:");
      if (!(await briefAccess(sql, owner)).ring)
        throw new Problem("Oura briefs are unavailable for this account.", 403);
      const [connected] =
        await sql`select revision from health.sources where provider='oura' and vault is not null for share`;
      if (!connected) throw new Problem("Connect Oura first.");
      if ((member || ouraRevision) && connected.revision !== ouraRevision)
        throw new Problem("Oura changed. Please refresh.", 409);
      if (member) {
        if (scope !== "journal") throw new Problem("Use the full daily brief.");
        // Keep today's brief until a new one is ready.
        const [existing] = await sql`update health.daily_briefs
            set scope='journal',oura_enabled=true,request_id=null
            where enabled and scope in ('history','journal') and not oura_enabled returning owner`;
        if (existing) return;
      }
    }
    await sql`insert into health.daily_briefs (enabled,scope,oura_enabled) values (true,${scope},${oura})
        on conflict (owner) do update set enabled=true,scope=excluded.scope,
        oura_enabled=excluded.oura_enabled,
        request_id=null, report=null, report_day=null
        where not daily_briefs.enabled or daily_briefs.scope<>excluded.scope or daily_briefs.oura_enabled<>excluded.oura_enabled`;
  });
}

// Stored sources are separate from the optional live daily readings.
async function historyFor(
  sql: Tx,
  owner: string,
  today: string,
  settings: Settings,
  scope: BriefScope,
  ring?: Ring,
) {
  const [hevy] =
    await sql`select snapshot, synced_at, vault is not null as connected,
    (select jsonb_object_agg(id,exercises) from health.sessions) as exercises
    from health.sources where provider='hevy'`;
  const [habits] =
    await sql`select snapshot from health.sources where provider='habitkit'`;
  const workouts = (hevy?.snapshot ?? []).map((w: Workout) => ({
    ...w,
    detail: (hevy.exercises?.[w.id] ?? []) as Exercise[],
  }));
  const includeDetails = scope === "journal";
  const records = await trackingRecords(sql, owner, includeDetails);
  return prepareHistory(
    {
      today,
      settings,
      includeDetails,
      ...records,
      workouts,
      habits: habits?.snapshot ?? [],
      connected: !!hevy?.connected,
      synced: hevy?.synced_at?.toISOString() ?? null,
    },
    ring,
  );
}

// Reserve the call before contacting OpenAI. A simultaneous request on a
// second device sees the reservation. No database lock spans a network call.
async function reserve(
  owner: string,
  refresh: boolean,
  signedInOwner: boolean,
): Promise<Claim | BriefView> {
  return transaction(owner, async (sql): Promise<Claim | BriefView> => {
    const [row] =
      await sql`select enabled,scope,oura_enabled,report_day::text,report,request_id,last_try,previous_try,retry_allowed
      from health.daily_briefs for update`;
    if (!row?.enabled || !isBriefScope(row.scope))
      throw new Problem("Turn on daily briefs first.", 403);
    configured();
    // Refresh privileges and ring access are independent. If provider
    // approval is withdrawn, forget the ring result before serving the cache.
    const { ring, unlimited } = await briefAccess(sql, owner, signedInOwner);
    const useRing = row.oura_enabled && ring;
    if (row.oura_enabled && !useRing) {
      await forgetBriefRing(sql);
      row.report = row.request_id = null;
    }
    const settings = await preferences(sql);
    const zone = settings.zone;
    const now = new Date();
    const day = dayAt(now, zone);
    const used = [row.last_try, row.previous_try].filter(
      (t) => t && dayAt(t, zone) === day,
    ).length;
    const previous = row.report
      ? unseal<Stored>(owner, `brief/${row.report_day}`, row.report)
      : undefined;
    const saved = row.report_day === day ? previous : undefined;
    const report = saved?.report;
    // The route can run for 180 seconds, including the live ring fetch.
    if (row.request_id && +now - +row.last_try < 190_000)
      return { day, state: "working", report };
    if (row.report && !saved)
      await sql`update health.daily_briefs set report_day=null, report=null`;
    // Standard accounts get one completed brief and one retry on failure.
    // Changing inputs or clearing the result never resets the limit.
    if (!unlimited) {
      if (report) return { day, state: "ready", report, canRefresh: false };
      const mayRetry = used === 1 && (row.retry_allowed || !!row.request_id);
      if (used && !mayRetry) return { day, state: "limit" };
      if (mayRetry && !refresh)
        return { day, state: "failed", canRefresh: true };
      if (refresh && !mayRetry)
        throw new Problem("Manual refresh is off for this account.", 403);
    }
    // Reserve before fetching Oura. Passive visits neither fetch a second
    // copy of the ring history nor trigger another paid generation.
    const prepared = useRing
      ? undefined
      : await historyFor(sql, owner, day, settings, row.scope);
    if (prepared && !prepared.facts.length) return { day, state: "empty" };
    // Visiting Overview, polling and syncing must never spend another
    // request. Only a deliberate refresh may reuse identical inputs.
    if (unlimited && !refresh && (report || used)) {
      if (saved && (useRing || saved.fingerprint === prepared?.fingerprint))
        return { day, state: "ready", report, canRefresh: true };
      return {
        day,
        state: report ? "changed" : "available",
        report,
        canRefresh: true,
      };
    }
    const id = randomUUID();
    await sql`update health.daily_briefs set request_id=${id},retry_allowed=false,previous_try=last_try,last_try=${now}`;
    return {
      id,
      day,
      scope: row.scope,
      prepared,
      prior: report,
      questions: refresh ? undefined : previous?.questions,
      unlimited,
      canRetry: unlimited || used === 0,
    };
  });
}

export async function dailyBrief(
  owner: string,
  refresh: boolean,
  signedInOwner = false,
): Promise<BriefView> {
  const reservation = await reserve(owner, refresh, signedInOwner);
  if ("state" in reservation) return reservation;
  const { id, day, prior, canRetry, scope, unlimited } = reservation;
  const invalidated = new Problem(
    "Brief settings changed. Reload to continue.",
    409,
  );
  let report: BriefReport;
  let questions: WeeklyPlan | undefined;
  let prepared = reservation.prepared;
  try {
    if (!prepared) {
      const ring = await briefRing(owner, day);
      prepared = await transaction(owner, async (sql) => {
        const [active] =
          await sql`select 1 from health.daily_briefs where enabled and oura_enabled and request_id=${id} for update`;
        const settings = await preferences(sql);
        if (
          !active ||
          !(await briefAccess(sql, owner)).ring ||
          dayAt(new Date(), settings.zone) !== day
        )
          throw invalidated;
        const input = await historyFor(sql, owner, day, settings, scope, ring);
        if (!input.facts.some((f) => f.oura))
          throw new Error("No recent Oura readings");
        return input;
      });
    }
    const reused = reuseQuestions(prepared, reservation.questions, day);
    const plan = reused ?? (await planHistory(prepared.catalog));
    questions = reused
      ? reservation.questions
      : saveQuestions(prepared, plan, day);
    // Recheck the reservation between requests. Deletion, a change in
    // permission or a newer attempt must win over a slow plan.
    const active = await transaction(owner, async (sql) => {
      const [row] = await sql`select oura_enabled from health.daily_briefs
        where enabled and scope=${scope} and request_id=${id}`;
      return row && (!row.oura_enabled || (await briefAccess(sql, owner)).ring);
    });
    if (!active) throw invalidated;
    const { facts: reviewed, context, sources } = prepared.investigate(plan);
    const result = await interpret(reviewed, context);
    // The personal comparison and its supporting readings are computed
    // here. Keep them visible even when the writer cites another detail.
    const morning = reviewed.find((f) => f.morning);
    const cited = new Set(result.evidence);
    if (morning?.morning) {
      cited.add(morning);
      for (const condition of morning.morning.conditions) {
        const fact = reviewed.find(
          (f) =>
            f.oura &&
            f.reading &&
            f.metric === condition.metric &&
            f.through === day,
        );
        if (fact) cited.add(fact);
      }
    }
    report = {
      ...result,
      evidence: [...cited],
      comparisons: reviewed.filter((f) => f.paired && !cited.has(f)),
      at: new Date().toISOString(),
      sources,
    };
  } catch {
    const released = await transaction(
      owner,
      async (sql) =>
        sql`update health.daily_briefs set request_id=null,retry_allowed=${!unlimited && canRetry}
          where request_id=${id} returning owner`,
    );
    if (!released.length) throw invalidated;
    return {
      day,
      state: prepared ? "failed" : "ouraUnavailable",
      report: prior,
      canRefresh: canRetry,
    };
  }
  const { fingerprint } = prepared;
  const content = seal(owner, `brief/${day}`, {
    report,
    fingerprint,
    questions,
  });
  const saved = await transaction(
    owner,
    async (sql) => sql`update health.daily_briefs set request_id=null,
    report_day=${day},report=${content} where enabled and request_id=${id} returning owner`,
  );
  // An opt-out or deletion during generation must win over a late response.
  if (!saved.length) throw invalidated;
  return { day, state: "ready", report, canRefresh: unlimited };
}
