import { type NextRequest, NextResponse } from "next/server";
import {
  action,
  normalized,
  preferences,
  Problem,
  queue,
  type Action,
  type Item,
  type Source,
  type Collection,
  type Question,
} from "../../../lib/model";
import { scheduler, metrics, rate, revert } from "../../../lib/schedule";
import { transaction, append, load, save } from "../../../lib/db";
import { local, configured, identity, origin } from "../../../lib/auth";
import { generate, fingerprint, unique } from "../../../lib/generate";
import { fetchShare } from "../../../lib/shared";

export const maxDuration = 120;
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
type Prepared = { source: Source; cards: Question[]; body?: string };
async function prepare(
  input: Extract<Action, { op: "generate" | "cards" }>,
  data: Collection,
): Promise<Prepared> {
  const manual = input.op === "cards";
  const { text, title } = manual
    ? {
        text: input.deck.cards.map((c) => c.question).join("\n"),
        title: input.deck.title,
      }
    : input.link
      ? await fetchShare(input.text)
      : input;
  if (text.length > 90000)
    throw new Problem("Select a shorter section (up to 90,000 characters).");
  const hash = fingerprint(text);
  if (data.sources.some((s) => s.hash === hash))
    throw new Problem(
      "Already imported. Check your library or pending questions.",
    );
  const result = manual ? input.deck : await generate(text, data.cards);
  const cards = unique(result.cards, data.cards);
  if (!cards.length)
    throw new Problem(
      result.cards.length
        ? "These questions already exist."
        : "No lasting concepts found. Try a more substantive selection.",
    );
  const source: Source = {
    id: crypto.randomUUID(),
    hash,
    title: title || result.title || "Untitled notes",
    count: cards.length,
    created: new Date().toISOString(),
    stored: !manual && input.store,
    method: manual ? "cards" : input.link ? "link" : "text",
  };
  return { source, cards, body: source.stored ? text : undefined };
}
async function handle(req: NextRequest) {
  const user = await identity(req);
  if (!user) return json({ configured: configured() }, 401);
  const { owner, email } = user;
  const zone = preferences.shape.zone
    .catch("UTC")
    .parse(req.headers.get("x-time-zone"));
  const describe = async ({
    data,
    history,
    revision,
  }: Awaited<ReturnType<typeof load>>) => {
    const now = new Date();
    const s = await scheduler(data.settings.retention);
    return json({
      ...data,
      email,
      local,
      revision,
      history,
      now,
      ai: !!process.env.OPENAI_API_KEY,
      ...metrics(s, data, history, now),
    });
  };
  if (req.method === "GET")
    return describe(await transaction(owner, (sql) => load(sql, zone, true)));
  if (
    req.headers.get("origin") !== origin ||
    !req.headers.get("content-type")?.startsWith("application/json")
  )
    return json({ error: "Invalid origin." }, 403);
  if (Number(req.headers.get("content-length")) > 2_000_000)
    return json({ error: "Import a smaller selection." }, 413);
  const parsed = action.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return json(
      { error: "Check your input. " + parsed.error.issues[0].message },
      400,
    );
  const a = parsed.data;
  const check = (rev: string) => {
    if (req.headers.get("if-match") !== rev)
      throw new Problem(
        "Your library changed in another tab. Reload before continuing.",
      );
  };
  let imported: Prepared | undefined;
  let replacement: Question | undefined;
  // Keep network calls outside transactions. Check the revision again before committing.
  if (a.op === "generate" || a.op === "cards" || a.op === "regenerate") {
    const { data, body } = await transaction(owner, async (sql) => {
      const { data, revision } = await load(sql, zone);
      check(revision);
      const id =
        a.op === "regenerate" && data.cards.find((c) => c.id === a.id)?.source;
      const body = id
        ? (await sql`select body from recall.sources where id=${id}`)[0]?.body
        : undefined;
      return { data, body };
    });
    if (a.op === "regenerate") {
      const target = data.cards.find(
        (c) => c.id === a.id && c.status === "draft",
      );
      if (!target || !(body || target.excerpt))
        throw new Problem(
          "Regeneration requires a retained excerpt or original source.",
        );
      replacement = unique(
        (await generate(body || target.excerpt, data.cards, target)).cards,
        data.cards,
      )[0];
      if (!replacement)
        throw new Problem(
          "No distinct replacement found. Try editing this question.",
        );
    } else if (a.op === "cards" || a.op === "generate")
      imported = await prepare(a, data);
  }
  const result = await transaction(owner, async (sql) => {
    const { data, revision, history } = await load(sql, zone, true);
    check(revision);
    if (a.op === "export") {
      const sources = await sql`select id,body from recall.sources`;
      const records = await sql`select event from recall.reviews order by seq`;
      return json({
        format: "recall-v1",
        scheduler: "FSRS-7",
        exportedAt: new Date(),
        ...data,
        originals: Array.from(sources),
        history: records.map((e) => e.event),
      });
    }
    if (a.op === "source") {
      const [row] = await sql`select body from recall.sources where id=${a.id}`;
      return json({ body: row?.body });
    }
    if (a.op === "clear") {
      await sql`delete from recall.collections`;
      return json({ cleared: true });
    }
    const s = await scheduler(data.settings.retention);
    const now = new Date();
    if (imported) {
      const { source, cards, body } = imported;
      data.sources.unshift(source);
      if (body)
        await sql`insert into recall.sources(id,body) values (${source.id},${body})`;
      for (const q of cards) {
        const id = crypto.randomUUID();
        data.cards.push({
          ...q,
          id,
          status: "draft",
          source: source.id,
          added: source.created,
          memory: s.newCard({ now, cardId: id }),
        });
      }
    } else if (a.op === "settings") data.settings = a.settings;
    else if (a.op === "forget") {
      await sql`delete from recall.sources where id=${a.id}`;
      const src = data.sources.find((x) => x.id === a.id);
      if (src) {
        src.stored = false;
        src.title = "Deleted source";
      }
      for (const c of data.cards) if (c.source === a.id) c.excerpt = "";
    } else if (a.op === "undo") {
      const [previous] =
        await sql`select seq,event from recall.reviews order by seq desc limit 1`;
      const c = data.cards.find((c) => c.id === previous?.event.card);
      if (!previous || !c) throw new Problem("No review to undo.");
      revert(c, previous.event, a.id);
      await sql`delete from recall.reviews where seq=${previous.seq}`;
    } else if ("id" in a) {
      const c: Item | undefined = data.cards.find((x) => x.id === a.id);
      if (!c) throw new Problem("Question no longer available.");
      switch (a.op) {
        case "grade":
          if (!queue(data, history, now).all.includes(c))
            throw new Problem(
              "Question is no longer due. Reload to update the queue.",
            );
          await append(sql, rate(s, c, a.grade, now, data.settings.retention));
          break;
        case "approve":
          if (c.status === "draft") {
            c.status = "active";
            c.added = now.toISOString();
          }
          break;
        case "toggle":
          if (c.status !== "draft")
            c.status = c.status === "active" ? "suspended" : "active";
          break;
        case "edit":
          if (
            data.cards.some(
              (other) =>
                other.id !== c.id &&
                normalized(other.question) === normalized(a.card.question),
            )
          )
            throw new Problem("That question is already in your library.");
          Object.assign(c, a.card);
          break;
        case "regenerate":
          Object.assign(c, replacement);
          break;
        case "remove":
          await sql`delete from recall.reviews where card_id=${c.id}`;
          data.cards = data.cards.filter((x) => x !== c);
          if (!data.cards.some((x) => x.source === c.source)) {
            data.sources = data.sources.filter((x) => x.id !== c.source);
            await sql`delete from recall.sources where id=${c.source}`;
          }
          break;
      }
    }
    await save(sql, data);
    return load(sql, zone);
  });
  return result instanceof Response ? result : describe(result);
}
export async function GET(req: NextRequest) {
  try {
    return await handle(req);
  } catch (error) {
    if (error instanceof Problem) return json({ error: error.message }, 400);
    const code =
      error instanceof Error && "code" in error
        ? String(error.code)
        : "unknown";
    console.error("Recall request failed", code.slice(0, 12));
    return json(
      {
        error:
          "Could not access Recall. Check the database connection and reload.",
      },
      500,
    );
  }
}
export const POST = GET;
