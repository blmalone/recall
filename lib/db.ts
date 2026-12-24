import {
  deliveryOwners,
  registerOura,
  hevyAuthorization,
} from "./notifications";
import postgres from "postgres";
import { dayAt, fromNoon, shift } from "./calendar";
import type { FocusCheck, FocusResult, FocusTest } from "./focus";
import type { Journal, JournalEntry } from "./journal";
import type { BriefReport } from "./brief";
import { habitChanges } from "./habitkit";
import { workoutChanges, fetchWorkout, workouts } from "./hevy";
import { workingSets } from "./training";
import { members } from "./household";
import type { OverviewSection } from "./overview-order";
import { history, heartRates, renew, ouraSubject, type Grant } from "./oura";
import { mergeRing, replaceReadings } from "./ring";
import { apiStorageApproved } from "./storage";
import { keyReady, seal, unseal } from "./vault";
import {
  Problem,
  type Dashboard,
  type Provider,
  type Settings,
  type Habit,
  type OuraView,
  type Ring,
  type WorkoutDetail,
  type Workout,
} from "./types";

let pool: ReturnType<typeof postgres> | undefined;
export type Tx = postgres.TransactionSql;
export async function transaction<T>(
  owner: string,
  work: (sql: Tx) => Promise<T>,
) {
  if (!process.env.DATABASE_URL || !owner)
    throw new Error("Database not configured");
  pool ??= postgres(process.env.DATABASE_URL, {
    ssl: process.env.DATABASE_CA
      ? {
          ca: process.env.DATABASE_CA.replace(/\\n/g, "\n"),
          rejectUnauthorized: true,
        }
      : undefined,
    prepare: false,
    max: 3,
    idle_timeout: 10,
    connect_timeout: 10,
  });
  return (await pool.begin(async (sql) => {
    const [role] =
      await sql`select current_user as name,set_config('recall.owner',${owner},true)`;
    if (role.name !== "recall_app") throw new Error("Use the restricted role");
    return work(sql);
  })) as T;
}
export async function close() {
  await pool?.end();
  pool = undefined;
}
const fallback: Settings = { zone: "America/New_York", weight: "kg" };
export async function preferences(sql: Tx): Promise<Settings> {
  const [p] =
    await sql`select zone,weight,height_cm,weight_kg,overview_order from health.preferences`;
  return p
    ? {
        zone: p.zone,
        weight: p.weight,
        overviewOrder: p.overview_order ?? undefined,
        heightCm: p.height_cm ?? undefined,
        weightKg: p.weight_kg ?? undefined,
      }
    : fallback;
}
// Read both permissions from this account when displaying the brief and
// again when reserving a paid request. Neither grants access to other data.
export async function briefAccess(
  sql: Tx,
  owner: string,
  signedInOwner = false,
) {
  if (!owner.startsWith("member:"))
    return {
      ring: owner !== "local",
      unlimited: signedInOwner && owner !== "local",
    };
  const [row] = await sql`select oura_brief_allowed,brief_refresh_allowed
    from health.member_access where passkey is not null`;
  return {
    ring: !!row?.oura_brief_allowed,
    unlimited: !!row?.brief_refresh_allowed,
  };
}
export async function dashboard(
  owner: string,
  email: string,
  signedInOwner = false,
) {
  return transaction(owner, async (sql) => {
    const settings = await preferences(sql);
    const [brief] =
      await sql`select enabled,scope,oura_enabled,upgrade_dismissed,report_day::text,report from health.daily_briefs`;
    const available = !!process.env.OPENAI_API_KEY?.trim() && keyReady();
    const member = owner.startsWith("member:");
    const { ring: canUseRing, unlimited } = await briefAccess(
      sql,
      owner,
      signedInOwner,
    );
    // Show today's brief with the first paint. No fingerprint, past report
    // or attempt timestamps need to leave the server.
    const day = dayAt(new Date(), settings.zone);
    const saved =
      available &&
      brief?.enabled &&
      (!brief.oura_enabled || canUseRing) &&
      brief.report_day === day &&
      brief.report
        ? {
            day,
            report: unseal<{ report: BriefReport }>(
              owner,
              "brief/" + day,
              brief.report,
            ).report,
          }
        : undefined;
    const result: Dashboard = {
      dailyBrief:
        available || brief?.enabled
          ? {
              available,
              ...(unlimited && { unlimited }),
              enabled: !!brief?.enabled,
              scope: brief?.scope ?? "summary",
              saved,
            }
          : undefined,
      email,
      settings,
      sources: {},
      secureSetup: keyReady(),
      delivery: deliveryOwners().includes(owner),
      storeApi: apiStorageApproved(),
      ring: {},
      habits: [],
      workouts: [],
    };
    const rows =
      await sql`select provider,revision,synced_at,notified_at,subscribed_until,vault is not null as connected,snapshot,
        case when provider='hevy' then (select jsonb_object_agg(id,exercises) from health.sessions) end as exercises
        from health.sources`;
    for (const row of rows) {
      const name: Provider = row.provider;
      result.sources[name] = {
        revision: row.revision,
        synced: row.synced_at?.toISOString() ?? null,
        connected: row.connected || name === "habitkit",
        notified: row.notified_at?.toISOString(),
        subscribedUntil: row.subscribed_until?.toISOString(),
      };
      if (name === "habitkit") result.habits = row.snapshot;
      // Read the summary and sets from the same database snapshot. Keep
      // full set lists on the server until a specific workout is opened.
      if (name === "hevy")
        result.workouts = row.snapshot.map((w: Workout) => ({
          ...w,
          lifts: workingSets(row.exercises?.[w.id] ?? []),
        }));
      if (name === "oura" && result.sources.oura) {
        if (result.dailyBrief && row.connected && canUseRing) {
          result.dailyBrief.oura = !!(brief?.enabled && brief.oura_enabled);
          result.dailyBrief.ouraRevision = row.revision;
          if (
            member &&
            available &&
            brief?.enabled &&
            !brief.oura_enabled &&
            !brief.upgrade_dismissed
          )
            result.dailyBrief.showUpgrade = true;
        }
        const archive = row.snapshot.archive ?? {};
        const saved = result.storeApi ? (row.snapshot.saved ?? {}) : {};
        result.ring = mergeRing(archive, saved);
        result.sources.oura.archiveDays = Object.keys(archive).length;
        result.sources.oura.archiveAt = row.snapshot.archiveAt;
      }
    }
    return { ...result, ...(await trackingRecords(sql, owner, true)) };
  });
}

// Only the dashboard and an explicit journal opt-in need full entries.
export async function trackingRecords(
  sql: Tx,
  owner: string,
  includeDetails: boolean,
) {
  type Entry = { day: string; recorded: Date; revision: string };
  type Reading = Entry & {
    input: FocusResult["input"];
    alertness: number;
    reaction: number | null;
    taps: number | null;
    slow: number | null;
    missed: number | null;
    early: number | null;
    matches: number | null;
    errors: number | null;
    digit_span: number | null;
    recall_correct: number | null;
  };
  const checks = await sql<Reading[]>`
      select day::text,recorded,revision,input,alertness,reaction,taps,slow,missed,early,matches,errors,digit_span,recall_correct
      from health.focus_checks order by day`;
  const focus: Record<string, FocusCheck> = {};
  for (const row of checks) {
    const {
      day,
      recorded,
      revision,
      input,
      alertness,
      reaction,
      taps,
      slow,
      missed,
      early,
      matches,
      errors,
      digit_span,
      recall_correct,
    } = row;
    focus[day] ??= {};
    const check = focus[day];
    const info = {
      recorded: recorded.toISOString(),
      revision,
      input,
      alertness,
    };
    // Also reads combined checks while the independent-test migration rolls out.
    if (
      reaction != null &&
      taps != null &&
      slow != null &&
      missed != null &&
      early != null
    )
      check.reaction = { ...info, reaction, taps, slow, missed, early };
    if (matches != null && errors != null)
      check.matching = { ...info, matches, errors };
    if (digit_span != null && recall_correct != null)
      check.memory = { ...info, span: digit_span, correct: recall_correct };
  }
  const ratings = await sql<(Entry & { score: number })[]>`
      select day::text,recorded,revision,score from health.work_ratings order by day`;
  const workRatings = Object.fromEntries(
    ratings.map(({ day, recorded, ...rating }) => [
      day,
      { ...rating, recorded: recorded.toISOString() },
    ]),
  );
  const journal: Journal = {};
  const entries = await sql<(Entry & { content: string })[]>`
      select day::text,recorded,revision,content from health.journal order by day`;
  for (const { day, recorded, revision, content } of entries) {
    const entry = unseal<JournalEntry>(owner, "journal/" + day, content);
    if (!includeDetails && entry.mood == null) continue;
    journal[day] = {
      recorded: recorded.toISOString(),
      revision,
      entry: includeDetails ? entry : { mood: entry.mood },
    };
  }
  return { focus, workRatings, journal };
}
const focusConflict = () =>
  new Problem(
    "Your result changed in another window. Check the latest result and try again.",
    409,
  );

// A deleted record must not be recoverable from a cached brief, and a
// response still in flight must not be able to put it back.
async function clearBrief(sql: Tx, scope?: "journal" | "expanded") {
  // Lock even an apparently empty enabled row. Another tab may be
  // reserving a generation in a transaction that hasn't committed yet.
  await sql`update health.daily_briefs set request_id=null, report_day=null, report=null
    where enabled and (${scope == null} or scope='journal' or (${scope === "expanded"} and scope='history'))`;
}

// Connecting a different ring must never carry permission over from
// the old one. Also cancel any brief being generated from that source.
export async function forgetBriefRing(sql: Tx) {
  await sql`update health.daily_briefs set oura_enabled=false,
    request_id=null,report_day=null,report=null where oura_enabled`;
}

async function deleteTest(
  sql: Tx,
  day: string,
  test: FocusTest,
  revision: string,
) {
  const removed = await sql`delete from health.focus_checks
    where day=${day} and test=${test} and revision=${revision} returning day`;
  if (!removed.length) throw focusConflict();
}

export function saveFocus(
  owner: string,
  day: string,
  check: FocusResult,
  replace?: string,
) {
  return transaction(owner, async (sql) => {
    const { zone } = await preferences(sql);
    if (dayAt(new Date(), zone) !== day)
      throw new Problem("The dashboard day changed. Start a new test.", 409);
    // A redo can replace only the exact test the user saw. Each other test
    // is independent, including saves from another device for this day.
    if (replace) await deleteTest(sql, day, check.test, replace);
    const { test, input, alertness } = check;
    const reaction = check.test === "reaction" ? check : undefined;
    const matching = check.test === "matching" ? check : undefined;
    const memory = check.test === "memory" ? check : undefined;
    const saved = await sql`
      insert into health.focus_checks(day,test,input,alertness,reaction,taps,slow,missed,early,matches,errors,digit_span,recall_correct)
      values(${day},${test},${input},${alertness},${reaction?.reaction ?? null},${reaction?.taps ?? null},
        ${reaction?.slow ?? null},${reaction?.missed ?? null},${reaction?.early ?? null},
        ${matching?.matches ?? null},${matching?.errors ?? null},${memory?.span ?? null},${memory?.correct ?? null})
      on conflict (owner,day,test) do nothing returning day`;
    if (!saved.length) throw focusConflict();
  });
}
export function removeFocus(
  owner: string,
  day: string | null,
  revisions?: Partial<Record<FocusTest, string>>,
) {
  return transaction(owner, async (sql) => {
    await clearBrief(sql);
    if (day === null) {
      await sql`delete from health.focus_checks`;
      await sql`delete from health.work_ratings`;
    } else {
      if (!revisions || !Object.keys(revisions).length) throw focusConflict();
      for (const test of Object.keys(revisions).sort() as FocusTest[]) {
        const revision = revisions[test];
        if (!revision) throw focusConflict();
        await deleteTest(sql, day, test, revision);
      }
    }
  });
}
export function saveWorkRating(
  owner: string,
  day: string,
  score: number | null,
  revision?: string,
) {
  return transaction(owner, async (sql) => {
    if (score !== null) {
      const { zone } = await preferences(sql);
      const now = new Date();
      if (dayAt(now, zone) !== day || !fromNoon(now, zone))
        throw new Problem(
          "Rate today’s work from noon in your dashboard time zone.",
          409,
        );
    }
    if (revision) {
      const removed = await sql`delete from health.work_ratings
        where day=${day} and revision=${revision} returning day`;
      if (!removed.length) throw focusConflict();
    }
    if (score === null) return clearBrief(sql);
    const saved =
      await sql`insert into health.work_ratings(day,score) values(${day},${score})
      on conflict (owner,day) do nothing returning day`;
    if (!saved.length) throw focusConflict();
  });
}
const journalConflict = () =>
  new Problem(
    "This entry changed on another device. Check the latest version before editing again.",
    409,
  );

export function saveJournal(
  owner: string,
  day: string,
  entry: JournalEntry | null,
  revision?: string,
) {
  return transaction(owner, async (sql) => {
    const today = dayAt(new Date(), (await preferences(sql)).zone);
    if (entry && day > today)
      throw new Problem("Choose today or an earlier date.");
    let prior: JournalEntry | undefined;
    if (revision) {
      const [removed] =
        await sql`delete from health.journal where day=${day} and revision=${revision} returning content`;
      if (!removed) throw journalConflict();
      prior = unseal<JournalEntry>(owner, "journal/" + day, removed.content);
      if (prior.mood != null && entry?.mood == null) await clearBrief(sql);
      else if (
        Object.entries(prior).some(
          ([key, value]) =>
            key !== "mood" &&
            JSON.stringify(value) !==
              JSON.stringify(entry?.[key as keyof JournalEntry]),
        )
      )
        await clearBrief(sql, "journal");
    }
    if (!entry) {
      if (!revision) throw journalConflict();
      return null;
    }
    if (entry.phq && !prior?.phq) {
      if (day !== today)
        throw new Problem("Complete the two-week check for today.");
      const recent =
        await sql`select day::text,content from health.journal where day between ${shift(today, -13)} and ${today}`;
      if (
        recent.some(
          (row) =>
            unseal<JournalEntry>(owner, "journal/" + row.day, row.content).phq,
        )
      )
        throw new Problem(
          "You’ve already completed a check within the last two weeks.",
          409,
        );
    }
    const content = seal(owner, "journal/" + day, entry);
    const [saved] =
      await sql`insert into health.journal(day,content) values(${day},${content}) on conflict do nothing returning revision,recorded`;
    if (!saved) throw journalConflict();
    return {
      revision: saved.revision as string,
      recorded: saved.recorded.toISOString() as string,
      entry,
    };
  });
}
// Delete only the versions that were on screen at confirmation. An edit
// on another device makes the transaction roll back instead of disappearing.
export function clearJournal(owner: string, revisions: string[]) {
  return transaction(owner, async (sql) => {
    const deleted =
      await sql`delete from health.journal where revision in ${sql(revisions)} returning day`;
    if (deleted.length !== revisions.length) throw journalConflict();
    await clearBrief(sql);
    const [newer] = await sql`select 1 from health.journal limit 1`;
    if (newer) throw journalConflict();
  });
}

// A layout edit from a second device must not replace a newer profile or time zone.
export function saveOverviewOrder(owner: string, order: OverviewSection[]) {
  return transaction(owner, async (sql) => {
    await sql`insert into health.preferences(zone,overview_order)
      values(${fallback.zone},${order}::text[])
      on conflict(owner) do update set overview_order=excluded.overview_order`;
  });
}

export function saveSettings(
  owner: string,
  { zone, weight, heightCm, weightKg }: Settings,
) {
  return transaction(owner, async (sql) => {
    const previous = await preferences(sql);
    if (
      previous.zone !== zone ||
      previous.weight !== weight ||
      previous.heightCm !== heightCm ||
      previous.weightKg !== weightKg
    )
      await clearBrief(sql, "expanded");
    await sql`insert into health.preferences(zone,weight,height_cm,weight_kg)
      values(${zone},${weight},${heightCm ?? null},${weightKg ?? null})
      on conflict(owner) do update set zone=excluded.zone, weight=excluded.weight,
      height_cm=excluded.height_cm,weight_kg=excluded.weight_kg`;
  });
}

function verifyWrite(rows: readonly unknown[]) {
  if (!rows.length)
    throw new Problem(
      "This connection changed in another window. Refresh and try again.",
      409,
    );
}
export async function revision(
  owner: string,
  name: Provider,
): Promise<string | null> {
  return transaction(
    owner,
    async (sql) =>
      (await sql`select revision from health.sources where provider=${name}`)[0]
        ?.revision ?? null,
  );
}
async function snapshot(
  sql: Tx,
  name: Provider,
  rev: string | null,
  value: unknown,
  vault: string | null,
  synced: Date | null,
) {
  const data = JSON.stringify(value);
  const rows = rev
    ? await sql`update health.sources set snapshot=${data}::text::jsonb, vault=${vault}, synced_at=${synced},revision=gen_random_uuid() where provider=${name} and revision=${rev} returning provider`
    : await sql`insert into health.sources(provider,snapshot,vault,synced_at) values(${name},${data}::text::jsonb,${vault},${synced}) on conflict do nothing returning provider`;
  verifyWrite(rows);
}
export async function saveHabits(
  owner: string,
  habits: Habit[],
  replace = false,
  expectedRevision?: string,
) {
  return transaction(owner, async (sql) => {
    const [row] =
      await sql`select revision,snapshot from health.sources where provider='habitkit' for update`;
    // A stale tab must never restore a removed source.
    if (expectedRevision !== row?.revision)
      throw new Problem(
        "Your habit history changed. Reload before importing.",
        409,
      );
    if (row) {
      const { lost, removed } = habitChanges(row.snapshot, habits);
      if (replace && (lost || removed)) await clearBrief(sql);
      if ((lost || removed) && !replace)
        throw new Problem(
          "This file removes habits or lowers daily totals. Review it in Settings before replacing history.",
          409,
        );
    }
    await snapshot(
      sql,
      "habitkit",
      row?.revision ?? null,
      habits,
      null,
      new Date(),
    );
  });
}
export async function saveArchive(
  owner: string,
  imported: Ring | null,
  expectedRevision?: string,
) {
  return transaction(owner, async (sql) => {
    const [row] =
      await sql`select snapshot,vault,revision,synced_at from health.sources where provider='oura' for update`;
    if (row?.revision !== expectedRevision)
      throw new Problem("Oura history changed. Reload before importing.", 409);
    if (!imported && !row?.vault) {
      await sql`delete from health.sources where provider='oura'`;
      return;
    }
    const value = { ...row?.snapshot };
    if (imported) {
      value.archive = mergeRing(value.archive ?? {}, imported);
      value.archiveAt = new Date().toISOString();
    } else {
      delete value.archive;
      delete value.archiveAt;
    }
    if (JSON.stringify(value.archive ?? {}).length > 3900000)
      throw new Problem(
        "This saved history is too large. Choose fewer years.",
        413,
      );
    await snapshot(
      sql,
      "oura",
      row?.revision ?? null,
      value,
      row?.vault ?? null,
      row?.synced_at ?? null,
    );
  });
}
// Personal exports never imply permission to store API responses. Renewals
// and archive edits serialize on the same row, and disconnects win over reads.
async function finishOuraRead(
  owner: string,
  rev: string,
  ring: Ring,
  from: string,
  to: string,
  loaded: string[],
  pulse: boolean,
) {
  if (!apiStorageApproved()) {
    if ((await revision(owner, "oura")) !== rev)
      throw new Problem("Oura changed while syncing. Please refresh.", 409);
    return;
  }
  await transaction(owner, async (sql) => {
    const [row] =
      await sql`select snapshot->'saved' as saved from health.sources where provider='oura' and revision=${rev} and vault is not null for update`;
    if (!row)
      throw new Problem("Oura changed while syncing. Please refresh.", 409);
    const saved = replaceReadings(
      row.saved ?? {},
      ring,
      from,
      to,
      loaded,
      pulse,
    );
    await sql`update health.sources set snapshot=jsonb_set(snapshot,'{saved}',${JSON.stringify(saved)}::text::jsonb),synced_at=clock_timestamp() where provider='oura' and revision=${rev}`;
  });
}
export async function connectOura(
  owner: string,
  grant: Grant,
  rev: string | null,
) {
  if (members().length && !grant.subject)
    grant = {
      ...grant,
      subject: await ouraSubject(grant.access),
      subjectCheckedAt: Date.now(),
    };
  const vault = seal(owner, "oura", grant);
  return transaction(owner, async (sql) => {
    if (!rev) await snapshot(sql, "oura", null, {}, vault, null);
    else
      verifyWrite(
        await sql`update health.sources set vault=${vault},snapshot=snapshot-'saved',synced_at=null,subscribed_until=null,notified_at=null,revision=gen_random_uuid() where provider='oura' and revision=${rev} returning provider`,
      );
    await forgetBriefRing(sql);
  });
}
// Reuse the client without exposing it to the browser or combining it with
// a newer connection's revision.
export function ouraClient(owner: string) {
  return transaction(owner, async (sql) => {
    const [row] =
      await sql`select revision,vault from health.sources where provider='oura'`;
    if (!row?.vault) throw new Problem("Enter your Oura app details first.");
    const { clientId, clientSecret } = unseal<Grant>(owner, "oura", row.vault);
    return {
      client: { clientId, clientSecret },
      revision: row.revision as string,
    };
  });
}
function ouraAccess(owner: string) {
  return transaction(owner, async (sql) => {
    const { zone } = await preferences(sql);
    // Oura refresh tokens are single-use. Only exchange an expiring token while locked.
    const [row] =
      await sql`select revision,vault from health.sources where provider='oura' for update`;
    if (!row?.vault) throw new Problem("Connect Oura first.");
    let grant = unseal<Grant>(owner, "oura", row.vault);
    let changed = false;
    if (grant.expires < Date.now() + 180000) {
      grant = { ...(await renew(grant)), subject: grant.subject };
      changed = true;
    }
    // A missing permission or a provider outage should not slow every pulse refresh.
    if (
      members().length &&
      !grant.subject &&
      Date.now() - (grant.subjectCheckedAt ?? 0) >= 3600000
    ) {
      grant.subject = await ouraSubject(grant.access);
      grant.subjectCheckedAt = Date.now();
      changed = true;
    }
    if (changed) {
      await sql`update health.sources set vault=${seal(owner, "oura", grant)} where provider='oura'`;
    }
    return {
      access: grant.access,
      scopes: grant.scopes,
      rev: row.revision,
      zone,
    };
  });
}
// Run only for a reserved brief. No wearable data comes from the caller.
// Use daily measurements, including overnight HR, without retrieving pulse
// traces or activity descriptions. The readings live for this request only.
export async function briefRing(owner: string, today: string, full: boolean) {
  const source = await ouraAccess(owner);
  const start = full ? "2013-01-01" : shift(today, -90);
  const result = await history(
    source.access,
    start,
    today,
    source.scopes,
    true,
  );
  return result.ring;
}

export async function syncOura(
  owner: string,
  full: boolean,
  now = new Date(),
  start?: string,
  recent = false,
): Promise<OuraView> {
  const source = await ouraAccess(owner);
  const today = dayAt(now, source.zone);
  const from = recent
    ? shift(today, -6)
    : full
      ? "2013-01-01"
      : [start, shift(today, -90)].filter((d): d is string => !!d).sort()[0];
  const includeHeart = source.scopes?.includes("heartrate");
  // Small foreground refreshes include the current week of samples. They
  // can finish while an older segment is still loading in another request.
  const [readings, samples] = await Promise.all([
    history(source.access, from, today, source.scopes),
    recent && includeHeart
      ? heartRates(source.access, from, today, source.zone, today).catch(
          (error) => {
            if (!(error instanceof Problem)) throw error;
            return undefined;
          },
        )
      : undefined,
  ]);
  if (samples) readings.ring = mergeRing(readings.ring, samples.ring);
  await finishOuraRead(
    owner,
    source.rev,
    readings.ring,
    from,
    today,
    readings.loaded,
    !!samples,
  );
  return {
    ...readings,
    trace: samples?.trace,
    pulse: !includeHeart
      ? undefined
      : !recent
        ? "loading"
        : samples
          ? "ready"
          : "failed",
    revision: source.rev,
    synced: now.toISOString(),
    from,
    full: full && !recent,
  };
}
export async function syncPulse(
  owner: string,
  rev: string,
  start: string,
  end?: string,
) {
  const source = await ouraAccess(owner);
  if (source.rev !== rev)
    throw new Problem("Oura changed. Please refresh.", 409);
  if (!source.scopes?.includes("heartrate"))
    throw new Problem("Heart rate access is required.", 403);
  const today = dayAt(new Date(), source.zone);
  const to = end ?? today;
  if (start > to || to > today || start < shift(to, -111))
    throw new Problem("Choose up to 112 days ending no later than today.");
  const response = await heartRates(
    source.access,
    start,
    to,
    source.zone,
    to === today ? today : undefined,
  );
  await finishOuraRead(owner, rev, response.ring, start, to, [], true);
  return response;
}
export async function saveWorkouts(
  owner: string,
  items: WorkoutDetail[],
  vault: string | null,
  rev: string | null,
  now: Date,
) {
  return transaction(owner, async (sql) => {
    if (vault === null) {
      const [active] =
        await sql`select vault is not null as connected from health.sources where provider='hevy' for update`;
      if (active?.connected)
        throw new Problem(
          "Remove the live Hevy connection before using a file.",
          409,
        );
    }
    const summary = items.map(({ detail: _, ...item }) => item);
    await snapshot(sql, "hevy", rev, summary, vault, now);
    const prior = await sql`delete from health.sessions returning id`;
    if (prior.length) {
      const ids = new Set(items.map((item) => item.id));
      if (prior.some((row) => !ids.has(row.id))) await clearBrief(sql);
    }
    if (items.length)
      await sql`insert into health.sessions(id,exercises) select id,detail from jsonb_to_recordset(${JSON.stringify(items.map(({ id, detail }) => ({ id, detail })))}::text::jsonb) as x(id text,detail jsonb)`;
  });
}
export async function syncHevy(owner: string, apiKey?: string) {
  const now = new Date();
  const [row] = await transaction(
    owner,
    async (sql) =>
      sql`select revision,vault from health.sources where provider='hevy'`,
  );
  const vault = apiKey ? seal(owner, "hevy", apiKey) : row?.vault;
  if (!vault) throw new Problem("Connect Hevy first.");
  const entries = await workouts(
    apiKey ?? unseal<string>(owner, "hevy", vault),
  );
  await saveWorkouts(owner, entries, vault, row?.revision ?? null, now);
  return entries.length;
}
export async function details(owner: string, id: string) {
  return transaction(owner, async (sql) => {
    const [row] =
      await sql`select exercises from health.sessions where id=${id}`;
    if (!row) throw new Problem("Workout no longer available.", 404);
    return row.exercises;
  });
}
export function remove(owner: string, name: Provider) {
  return transaction(owner, async (sql) => {
    await sql`delete from health.sources where provider=${name}`;
    if (name === "oura") await forgetBriefRing(sql);
    else await clearBrief(sql);
  });
}

// Sync only changes while the dashboard is in use. The full replacement path
// remains available for manual refresh and initial import.
export async function updateHevy(owner: string, trigger?: string) {
  const [source] = await transaction(
    owner,
    async (sql) =>
      sql`select revision,vault,synced_at from health.sources where provider='hevy'`,
  );
  if (!source?.vault || !source.synced_at)
    throw new Problem("Connect Hevy first.");
  const key = unseal<string>(owner, "hevy", source.vault);
  const checked = new Date();
  const changes = await workoutChanges(
    key,
    new Date(+source.synced_at - 60000),
  );
  if (trigger && !changes.has(trigger))
    changes.set(trigger, await fetchWorkout(key, trigger));
  return transaction(owner, async (sql) => {
    const [row] =
      await sql`select revision,snapshot,synced_at from health.sources where provider='hevy' for update`;
    if (!row || row.revision !== source.revision || +row.synced_at > +checked)
      return false;
    const summaries = new Map(
      (row.snapshot as Workout[]).map((w) => [w.id, w]),
    );
    let changed = false;
    for (const [id, item] of changes) {
      if (!item) {
        if (summaries.delete(id)) {
          await clearBrief(sql);
          await sql`delete from health.sessions where id=${id}`;
          changed = true;
        }
      } else {
        const { detail, ...summary } = item;
        const diff =
          await sql`insert into health.sessions(id,exercises) values(${id},${JSON.stringify(detail)}::text::jsonb)
          on conflict(owner,id) do update set exercises=excluded.exercises where health.sessions.exercises is distinct from excluded.exercises returning id`;
        if (diff.length || !summaries.has(id)) changed = true;
        else {
          const previous = summaries.get(id);
          if (
            !previous ||
            Object.entries(summary).some(
              ([key, v]) => previous[key as keyof Workout] !== v,
            )
          )
            changed = true;
        }
        summaries.set(id, summary);
      }
    }
    if (changed)
      await snapshot(
        sql,
        "hevy",
        source.revision,
        [...summaries.values()].sort(
          (a, b) => Date.parse(b.start) - Date.parse(a.start),
        ),
        source.vault,
        checked,
      );
    else
      await sql`update health.sources set synced_at=${checked} where provider='hevy'`;
    return changed;
  });
}

export async function deliverySource(owner: string, provider: "oura" | "hevy") {
  const [row] = await transaction(
    owner,
    async (sql) =>
      sql`select vault,revision from health.sources where provider=${provider} and vault is not null`,
  );
  if (!row) return;
  return { vault: row.vault as string, revision: row.revision as string };
}
export async function notifySource(
  owner: string,
  provider: "oura" | "hevy",
  rev: string,
) {
  return transaction(
    owner,
    async (sql) =>
      (
        await sql`update health.sources set notified_at=clock_timestamp()
    where provider=${provider} and revision=${rev}
    returning provider`
      ).length > 0,
  );
}
export async function enableDelivery(
  owner: string,
  provider: "oura" | "hevy",
  origin: string,
) {
  if (
    !deliveryOwners().includes(owner) ||
    ![process.env.APP_URL, process.env.ALTERNATE_APP_URL].includes(origin) ||
    !origin.startsWith("https://")
  )
    throw new Problem(
      "Configure the delivery owner and a trusted HTTPS address first.",
    );
  const source = await deliverySource(owner, provider);
  if (!source) throw new Problem("Connect the source first.");
  if (provider === "hevy")
    return {
      url: origin + "/api/hooks/hevy",
      authorization: hevyAuthorization(owner, source.vault),
    };
  const result = await registerOura(
    owner,
    unseal<Grant>(owner, "oura", source.vault),
    origin,
  );
  await transaction(owner, async (sql) =>
    verifyWrite(
      await sql`update health.sources set subscribed_until=${result.until}
    where provider='oura' and revision=${source.revision} returning provider`,
    ),
  );
  return { count: result.count, missing: result.missed.length };
}
export async function activity(owner: string) {
  const rows = await transaction(
    owner,
    async (sql) =>
      sql`select provider,revision,notified_at from health.sources`,
  );
  return Object.fromEntries(
    rows.map((row) => [
      row.provider,
      { revision: row.revision, notified: row.notified_at?.toISOString() },
    ]),
  );
}
