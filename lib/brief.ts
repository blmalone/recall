import { createHash, randomUUID } from "node:crypto";
import { dayAt, shift } from "./calendar";
import { briefFacts, type BriefInput, type Fact } from "./brief-facts";
import { interpret } from "./brief-model";
import { transaction, type Tx } from "./db";
import { keyReady, seal, unseal } from "./vault";
import { Problem } from "./types";
import type { JournalEntry } from "./journal";

export type BriefReport = Awaited<ReturnType<typeof interpret>> & {
  at: string;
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
  fingerprint: string;
  prior?: BriefReport;
  canRetry: boolean;
};

function configured() {
  if (!keyReady() || !process.env.OPENAI_API_KEY?.trim())
    throw new Problem("Daily briefs aren’t configured.", 503);
}

export async function setBriefPreference(owner: string, enabled: boolean) {
  if (enabled) configured();
  await transaction(owner, async (sql) => {
    if (enabled) {
      await sql`insert into health.daily_briefs (enabled) values (true)
        on conflict (owner) do update set enabled=true`;
    } else {
      await sql`update health.daily_briefs set enabled=false, request_id=null,
        report=null, report_day=null`;
    }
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
      await sql`select enabled,report_day::text,report,request_id,last_try,previous_try
      from health.daily_briefs for update`;
    if (!row?.enabled) throw new Problem("Turn on daily briefs first.", 403);
    configured();
    const [prefs] = await sql`select zone from health.preferences`;
    const zone = prefs?.zone ?? "America/New_York";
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
    if (row.request_id && +now - +row.last_try < 110000)
      return { day, state: "working", report };
    if (row.report && !saved)
      await sql`update health.daily_briefs set report_day=null, report=null`;
    const facts = await observations(sql, owner, day, zone);
    if (!facts.length) return { day, state: "empty" };
    const fingerprint = createHash("sha256")
      .update(JSON.stringify(facts))
      .digest("hex");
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
    return { id, day, facts, fingerprint, prior: report, canRetry: used === 0 };
  });
}

export async function dailyBrief(
  owner: string,
  refresh: boolean,
): Promise<BriefView> {
  const reservation = await reserve(owner, refresh);
  if ("state" in reservation) return reservation;
  const { id, day, facts, fingerprint, prior, canRetry } = reservation;
  const invalidated = new Problem(
    "Brief settings changed. Reload to continue.",
    409,
  );
  let report: BriefReport;
  try {
    const result = await interpret(facts);
    report = { ...result, at: new Date().toISOString() };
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
