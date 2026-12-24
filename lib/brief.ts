import { createHash, randomUUID } from "node:crypto";
import { dayAt, shift } from "./calendar";
import { briefFacts, type BriefInput, type Fact } from "./brief-facts";
import { interpret, planHistory } from "./brief-model";
import { prepareHistory, type History } from "./brief-history";
import { preferences, trackingRecords, transaction, type Tx } from "./db";
import { keyReady, seal, unseal } from "./vault";
import { Problem } from "./types";
import type { BriefScope, Settings, Workout, Exercise } from "./types";
import type { JournalEntry } from "./journal";

export type BriefReport = Awaited<ReturnType<typeof interpret>> & {
  at: string;
  sources?: string[];
  checked?: number;
};
export type BriefView = {
  day: string;
  state: "ready" | "empty" | "working" | "failed" | "changed" | "limit";
  report?: BriefReport;
  canRefresh?: boolean;
};
type Stored = { report: BriefReport; fingerprint: string };
type Claim = {
  id: string;
  day: string;
  facts: Fact[];
  history?: History;
  fingerprint: string;
  prior?: BriefReport;
  canRetry: boolean;
};

function configured() {
  if (!keyReady() || !process.env.OPENAI_API_KEY?.trim())
    throw new Problem("Daily briefs aren’t configured.", 503);
}

export async function setBriefPreference(
  owner: string,
  enabled: boolean,
  scope: BriefScope = "summary",
) {
  if (enabled) configured();
  await transaction(owner, async (sql) => {
    if (enabled) {
      await sql`insert into health.daily_briefs (enabled,scope) values (true,${scope})
        on conflict (owner) do update set enabled=true,scope=excluded.scope,
        request_id=null, report=null, report_day=null
        where not daily_briefs.enabled or daily_briefs.scope<>excluded.scope`;
    } else {
      await sql`update health.daily_briefs set enabled=false, scope='summary', request_id=null,
        report=null, report_day=null`;
    }
  });
}

// Fetch just the approved providers. Neither an uploaded ring archive nor
// live wearable data is available to the planner or the final writer.
async function historyFor(
  sql: Tx,
  owner: string,
  today: string,
  settings: Settings,
  scope: BriefScope,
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
  return prepareHistory({
    today,
    settings,
    includeDetails,
    ...records,
    workouts,
    habits: habits?.snapshot ?? [],
    connected: !!hevy?.connected,
    synced: hevy?.synced_at?.toISOString() ?? null,
  });
}

async function observations(
  sql: Tx,
  owner: string,
  today: string,
  zone: string,
) {
  const from = shift(today, -90);
  // No Oura source (including uploads), credentials, workout detail or inputs
  // supplied by the caller enter this calculation.
  const sources =
    await sql`select provider, snapshot, synced_at, vault is not null as connected
    from health.sources where provider in ('hevy','habitkit')`;
  const hevy = sources.find((s) => s.provider === "hevy");
  const work =
    await sql`select day::text, score from health.work_ratings where day between ${from} and ${today}`;
  const tests = await sql<
    BriefInput["tests"]
  >`select day::text, input, alertness, reaction, matches, digit_span
    from health.focus_checks where day between ${from} and ${today} order by day,recorded,test`;
  const journal =
    await sql`select day::text,content from health.journal where day between ${from} and ${today}`;
  const mood: Record<string, number> = {};
  for (const row of journal) {
    const rating = unseal<JournalEntry>(
      owner,
      "journal/" + row.day,
      row.content,
    ).mood;
    if (rating != null) mood[row.day] = rating;
  }
  return briefFacts({
    today,
    zone,
    mood,
    tests,
    work: Object.fromEntries(work.map((row) => [row.day, row.score])),
    hevyThrough:
      hevy?.connected && hevy.synced_at
        ? shift(dayAt(hevy.synced_at, zone), -1)
        : undefined,
    workouts: hevy?.snapshot ?? [],
    habits: sources.find((s) => s.provider === "habitkit")?.snapshot ?? [],
  });
}

// Reserve the call before contacting OpenAI. A simultaneous request on a
// second device sees the reservation. No database lock spans a network call.
async function reserve(
  owner: string,
  refresh: boolean,
): Promise<Claim | BriefView> {
  return transaction(owner, async (sql): Promise<Claim | BriefView> => {
    const [row] =
      await sql`select enabled,scope,report_day::text,report,request_id,last_try,previous_try
      from health.daily_briefs for update`;
    if (!row?.enabled) throw new Problem("Turn on daily briefs first.", 403);
    configured();
    const settings = await preferences(sql);
    const zone = settings.zone;
    const now = new Date();
    const day = dayAt(now, zone);
    const used = [row.last_try, row.previous_try].filter(
      (t) => t && dayAt(t, zone) === day,
    ).length;
    const saved =
      row.report_day === day && row.report
        ? unseal<Stored>(owner, "brief/" + day, row.report)
        : undefined;
    const report = saved?.report;
    if (row.request_id && +now - +row.last_try < 165000)
      return { day, state: "working", report };
    if (row.report && !saved)
      await sql`update health.daily_briefs set report_day=null, report=null`;
    const history =
      row.scope === "history" || row.scope === "journal"
        ? await historyFor(sql, owner, day, settings, row.scope)
        : undefined;
    const facts = history?.facts ?? (await observations(sql, owner, day, zone));
    if (!facts.length) return { day, state: "empty" };
    const fingerprint =
      history?.fingerprint ??
      createHash("sha256").update(JSON.stringify(facts)).digest("hex");
    if (saved?.fingerprint === fingerprint)
      return { day, state: "ready", report };
    if (used >= 2) return { day, state: "limit", report };
    if (!refresh && (report || used)) {
      return {
        day,
        state: report ? "changed" : "failed",
        report,
        canRefresh: true,
      };
    }
    const id = randomUUID();
    await sql`update health.daily_briefs set request_id=${id},previous_try=last_try,last_try=${now}`;
    return {
      id,
      day,
      facts,
      history,
      fingerprint,
      prior: report,
      canRetry: used === 0,
    };
  });
}

export async function dailyBrief(
  owner: string,
  refresh: boolean,
): Promise<BriefView> {
  const reservation = await reserve(owner, refresh);
  if ("state" in reservation) return reservation;
  const { id, day, facts, history, fingerprint, prior, canRetry } = reservation;
  const invalidated = new Problem(
    "Brief settings changed. Reload to continue.",
    409,
  );
  let report: BriefReport;
  try {
    let evidence: ReturnType<History["investigate"]> | undefined;
    if (history) {
      const plan = await planHistory(history.catalog);
      // A user can withdraw or narrow consent while the planner is working.
      // A changed scope, deletion or newer attempt always invalidates this ID.
      const [active] = await transaction(
        owner,
        (sql) => sql`select 1 from health.daily_briefs
        where enabled and scope in ('history','journal') and request_id=${id}`,
      );
      if (!active) throw invalidated;
      evidence = history.investigate(plan);
    }
    const result = await interpret(evidence?.facts ?? facts, evidence?.context);
    report = {
      ...result,
      at: new Date().toISOString(),
      sources: evidence?.sources,
      checked: evidence?.checked,
    };
  } catch {
    const released = await transaction(
      owner,
      async (sql) =>
        sql`update health.daily_briefs set request_id=null where request_id=${id} returning owner`,
    );
    if (!released.length) throw invalidated;
    return { day, state: "failed", report: prior, canRefresh: canRetry };
  }
  const content = seal(owner, "brief/" + day, { report, fingerprint });
  const saved = await transaction(
    owner,
    async (sql) => sql`update health.daily_briefs set request_id=null,
    report_day=${day},report=${content} where enabled and request_id=${id} returning owner`,
  );
  // An opt-out or deletion during generation must win over a late response.
  if (!saved.length) throw invalidated;
  return { day, state: "ready", report };
}
