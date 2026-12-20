import { Data, Effect } from "effect";
import postgres from "postgres";
import { indexTopics } from "./topics";
import {
  empty,
  Problem,
  type Collection,
  type RecordEntry,
  type Event,
  type Exchange,
} from "./model";

let pool: ReturnType<typeof postgres> | undefined;
export class DatabaseError extends Data.TaggedError("DatabaseError") {}

// Keep one native transaction callback. A rejected callback makes Postgres.js
// roll back before we translate the failure into an Effect error.
export function transaction<T>(
  owner: string,
  work: (sql: postgres.TransactionSql) => Promise<T>,
) {
  return Effect.tryPromise({
    try: async () => {
      if (!process.env.DATABASE_URL) throw Error("Missing database URL");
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
        if (role.name !== "recall_app")
          throw Error("Use the restricted recall_app role");
        return work(sql);
      })) as T;
    },
    catch: (error) => (error instanceof Problem ? error : new DatabaseError()),
  });
}
export async function loadCollection(
  sql: postgres.TransactionSql,
  zone: string,
  lock = false,
) {
  const read = () =>
    sql`select data,revision from recall.collections ${lock ? sql`for update` : sql``}`;
  let [row] = await read();
  if (!row) {
    await sql`insert into recall.collections(data) values (${JSON.stringify(empty(zone))}::text::jsonb) on conflict do nothing`;
    [row] = await read();
  }
  // Upgrade old collections once, under the same lock as a normal save.
  if ((!row.data.topics || !row.data.attempts) && !lock)
    [row] = await sql`select data,revision from recall.collections for update`;
  if (!row.data.topics || !row.data.attempts) {
    const data: Collection = { ...empty(zone), ...row.data };
    row = { data, revision: await save(sql, data) };
  }
  return { data: row.data as Collection, revision: row.revision as string };
}
export async function reviewHistory(sql: postgres.TransactionSql) {
  const rows =
    await sql`select event - 'before' - 'after' - 'log' as entry from recall.reviews order by seq`;
  return rows.map((e) => e.entry as Event);
}
export async function load(
  sql: postgres.TransactionSql,
  zone: string,
  lock = false,
) {
  const collection = await loadCollection(sql, zone, lock);
  return { ...collection, history: await reviewHistory(sql) };
}
export async function save(
  sql: postgres.TransactionSql,
  data: Collection,
  options?: { studyOnly: boolean },
) {
  if (!options?.studyOnly) indexTopics(data);
  const [row] =
    await sql`update recall.collections set data=${JSON.stringify(data)}::text::jsonb, revision=gen_random_uuid() returning revision`;
  return row.revision as string;
}
export async function append(sql: postgres.TransactionSql, e: RecordEntry) {
  await sql`insert into recall.reviews(card_id,event) values (${e.card},${JSON.stringify(e)}::text::jsonb)`;
}
export async function chatContext(
  sql: postgres.TransactionSql,
  plan: string,
  chapter: number,
) {
  const rows = await sql<
    Exchange[]
  >`select question,reply,model from recall.tutor_turns where plan=${plan} and chapter=${chapter} order by seq desc limit 24`;
  let remaining = 48000;
  const turns: Exchange[] = [];
  for (const row of rows) {
    remaining -= row.question.length + row.reply.length;
    if (remaining < 0) break;
    turns.unshift(row);
  }
  return turns;
}
export async function close() {
  await pool?.end();
}
