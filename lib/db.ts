import postgres from "postgres";
import { dayAt, shift } from "./calendar";
import { habitChanges } from "./habitkit";
import { workouts } from "./hevy";
import { history, heartRates, renew, type Grant } from "./oura";
import { keyReady, seal, unseal } from "./vault";
import {
  Problem,
  type Dashboard,
  type Provider,
  type Settings,
  type Habit,
  type OuraView,
  type WorkoutDetail,
} from "./types";

let pool: ReturnType<typeof postgres> | undefined;
type Tx = postgres.TransactionSql;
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
async function preferences(sql: Tx): Promise<Settings> {
  const [p] =
    await sql`select zone,weight,height_cm,weight_kg from health.preferences`;
  return p
    ? {
        zone: p.zone,
        weight: p.weight,
        heightCm: p.height_cm ?? undefined,
        weightKg: p.weight_kg ?? undefined,
      }
    : fallback;
}
export async function dashboard(
  owner: string,
  email: string,
): Promise<Dashboard> {
  return transaction(owner, async (sql) => {
    const result: Dashboard = {
      email,
      settings: await preferences(sql),
      sources: {},
      secureSetup: keyReady(),
      ring: {},
      habits: [],
      workouts: [],
    };
    const rows =
      await sql`select provider,revision,synced_at,vault is not null as connected,snapshot from health.sources`;
    for (const row of rows) {
      const name: Provider = row.provider;
      result.sources[name] = {
        revision: row.revision,
        synced: row.synced_at?.toISOString() ?? null,
        connected: row.connected || name === "habitkit",
      };
      if (name === "habitkit") result.habits = row.snapshot;
      if (name === "hevy") result.workouts = row.snapshot;
    }
    return result;
  });
}
export function saveSettings(
  owner: string,
  { zone, weight, heightCm, weightKg }: Settings,
) {
  return transaction(owner, async (sql) => {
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
export async function connectOura(
  owner: string,
  grant: Grant,
  rev: string | null,
) {
  const vault = seal(owner, "oura", grant);
  return transaction(owner, async (sql) => {
    if (!rev) return snapshot(sql, "oura", null, {}, vault, null);
    verifyWrite(
      await sql`update health.sources set vault=${vault},snapshot='{}'::jsonb,synced_at=null,revision=gen_random_uuid() where provider='oura' and revision=${rev} returning provider`,
    );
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
    if (grant.expires < Date.now() + 180000) {
      grant = await renew(grant);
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
export async function syncOura(
  owner: string,
  full: boolean,
  now = new Date(),
  start?: string,
): Promise<OuraView> {
  const source = await ouraAccess(owner);
  const today = dayAt(now, source.zone);
  const from = full
    ? "2013-01-01"
    : [start, shift(today, -90)].filter((d): d is string => !!d).sort()[0];
  const readings = await history(source.access, from, today, source.scopes);
  if ((await revision(owner, "oura")) !== source.rev)
    throw new Problem("Oura changed while syncing. Please refresh.", 409);
  return {
    ...readings,
    pulse: source.scopes?.includes("heartrate") ? "loading" : undefined,
    revision: source.rev,
    synced: now.toISOString(),
    from,
    full,
  };
}
export async function syncPulse(owner: string, rev: string, start: string) {
  const source = await ouraAccess(owner);
  if (source.rev !== rev)
    throw new Problem("Oura changed. Please refresh.", 409);
  if (!source.scopes?.includes("heartrate"))
    throw new Problem("Heart rate access is required.", 403);
  const today = dayAt(new Date(), source.zone);
  if (start > today) throw new Problem("Choose a past date.");
  const ring = await heartRates(source.access, start, today, source.zone);
  if ((await revision(owner, "oura")) !== rev)
    throw new Problem("Oura changed. Please refresh.", 409);
  return { ring };
}
export async function saveWorkouts(
  owner: string,
  items: WorkoutDetail[],
  vault: string,
  rev: string | null,
  now: Date,
) {
  return transaction(owner, async (sql) => {
    const summary = items.map(({ detail: _, ...item }) => item);
    await snapshot(sql, "hevy", rev, summary, vault, now);
    await sql`delete from health.sessions`;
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
  });
}
