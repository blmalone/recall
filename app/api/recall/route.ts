import { Effect, Exit, Result } from "effect";
import { type NextRequest, NextResponse } from "next/server";
import {
  action,
  normalized,
  preferences,
  Problem,
  queue,
  type Item,
  type Question,
} from "../../../lib/model";
import { recordQuiz } from "../../../lib/understanding";
import { changeTopic } from "../../../lib/topics";
import { quiz } from "../../../lib/quiz";
import { practice } from "../../../lib/practice";
import { scheduler, metrics, rate, revert } from "../../../lib/schedule";
import {
  transaction,
  append,
  load,
  loadCollection,
  reviewHistory,
  save,
} from "../../../lib/db";
import { local, configured, identity } from "../../../lib/auth";
import { CardGenerator, generate } from "../../../lib/generate";
import { prepare, regenerate, type Prepared } from "../../../lib/prepare";

export const maxDuration = 120;
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
const handle = Effect.fnUntraced(function* (req: NextRequest) {
  const user = yield* identity(req);
  if (!user) return json({ configured: configured() }, 401);
  const { owner, email, origin } = user;
  const zone = preferences.shape.zone
    .catch("UTC")
    .parse(req.headers.get("x-time-zone"));
  const describe = Effect.fnUntraced(function* ({
    data,
    history,
    revision,
  }: Awaited<ReturnType<typeof load>>) {
    const now = new Date();
    const s = yield* Effect.promise(() => scheduler(data.settings.retention));
    return json({
      cards: data.cards,
      sources: data.sources,
      topics: data.topics,
      connections: data.connections,
      attempts: data.attempts,
      settings: preferences.parse(data.settings),
      email,
      local,
      revision,
      history,
      now,
      ai: !!process.env.OPENAI_API_KEY,
      ...metrics(s, data, history, now),
    });
  });
  if (req.method === "GET") {
    const snapshot = yield* transaction(owner, (sql) => load(sql, zone, true));
    return yield* describe(snapshot);
  }
  if (
    req.headers.get("origin") !== origin ||
    !req.headers.get("content-type")?.startsWith("application/json")
  )
    return json({ error: "Invalid origin." }, 403);
  if (Number(req.headers.get("content-length")) > 2_000_000)
    return json({ error: "Import a smaller selection." }, 413);
  const body = yield* Effect.tryPromise(() => req.json()).pipe(
    Effect.orElseSucceed(() => null),
  );
  const parsed = action.safeParse(body);
  if (!parsed.success)
    return json(
      { error: "Check your input. " + parsed.error.issues[0].message },
      400,
    );
  const a = parsed.data;
  const check = (rev: string) => {
    if (req.headers.get("x-recall-revision") !== rev)
      throw new Problem(
        "Your library changed in another tab. Reload before continuing.",
      );
  };
  if (a.op === "choices" || a.op === "assess" || a.op === "practice") {
    const collection = yield* transaction(owner, async (sql) => {
      const { data, revision } = await loadCollection(sql, zone);
      check(revision);
      return data;
    });

    if (a.op === "practice") return json(yield* practice(a, collection));
    return json(
      yield* quiz(
        a,
        collection.cards,
        a.op === "assess"
          ? collection.settings.gradingModel
          : collection.settings.quizModel,
      ),
    );
  }
  let imported: Prepared | undefined;
  let replacement: Question | undefined;
  // Keep network calls outside transactions. Check the revision again before committing.
  if (a.op === "generate" || a.op === "cards" || a.op === "regenerate") {
    const { data, body } = yield* transaction(owner, async (sql) => {
      const { data, revision } = await loadCollection(sql, zone);
      check(revision);
      const id =
        a.op === "regenerate" && data.cards.find((c) => c.id === a.id)?.source;
      const body = id
        ? (await sql`select body from recall.sources where id=${id}`)[0]?.body
        : undefined;
      return { data, body };
    });
    if (a.op === "regenerate")
      replacement = yield* regenerate(a.id, data, body);
    else if (a.op === "generate" || a.op === "cards")
      imported = yield* prepare(a, data);
  }
  const result = yield* transaction(owner, async (sql) => {
    const { data, revision } = await loadCollection(sql, zone, true);
    check(revision);
    if (a.op === "export") {
      const sources = await sql`select id,body from recall.sources`;
      const records = await sql`select event from recall.reviews order by seq`;
      return json({
        format: "recall-v1",
        scheduler: "FSRS-7",
        exportedAt: new Date(),
        ...data,
        conversations: Array.from(
          await sql`select plan,chapter,at,question,reply,model from recall.tutor_turns order by seq`,
        ),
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
    const now = new Date();
    if (a.op === "recordQuiz") {
      const existing = data.attempts.some((row) => row.id === a.id);
      if (existing)
        return { data, revision, history: await reviewHistory(sql) };
      recordQuiz(data, a, now);
      const next = await save(sql, data, { studyOnly: true });
      // Older tabs expect a full snapshot. New tabs already hold the checked revision.
      if (req.headers.get("x-recall-delta") === "score")
        return json({ revision: next, attempt: data.attempts.at(-1) });
      return { data, revision: next, history: await reviewHistory(sql) };
    }
    const history = await reviewHistory(sql);
    const s = await scheduler(data.settings.retention);
    if (
      a.op === "mergeTopic" ||
      a.op === "editTopic" ||
      a.op === "deleteTopic" ||
      a.op === "connect" ||
      a.op === "disconnect"
    ) {
      changeTopic(data, a);
    } else if (imported) {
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
      history.pop();
    } else if ("id" in a) {
      const c: Item | undefined = data.cards.find((x) => x.id === a.id);
      if (!c) throw new Problem("Question no longer available.");
      switch (a.op) {
        case "grade": {
          if (!queue(data, history, now).all.includes(c))
            throw new Problem(
              "Question is no longer due. Reload to update the queue.",
            );
          const event = rate(s, c, a.grade, now, data.settings.retention);
          if (a.reviewId) {
            if (history.some((e) => e.id === a.reviewId))
              throw new Problem("Review already recorded.");
            event.id = a.reviewId;
          }
          await append(sql, event);
          const { id, card, at, grade, fresh } = event;
          history.push({ id, card, at, grade, fresh });
          break;
        }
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
          data.attempts = data.attempts.filter((x) => x.card !== c.id);
          data.cards = data.cards.filter((x) => x !== c);
          if (!data.cards.some((x) => x.source === c.source)) {
            data.sources = data.sources.filter((x) => x.id !== c.source);
            await sql`delete from recall.sources where id=${c.source}`;
          }
          break;
      }
    }
    const nextRevision = await save(sql, data, {
      studyOnly: a.op === "grade" || a.op === "undo",
    });
    return {
      data,
      revision: nextRevision,
      history:
        a.op === "remove" ? history.filter((e) => e.card !== a.id) : history,
    };
  });
  return result instanceof Response ? result : yield* describe(result);
});

async function respond(req: NextRequest) {
  const exit = await Effect.runPromiseExit(
    handle(req).pipe(Effect.provideService(CardGenerator, generate)),
    { signal: req.signal },
  );
  if (Exit.isSuccess(exit)) return exit.value;
  if (req.signal.aborted) return new Response(null, { status: 499 });
  const failure = Exit.findError(exit);
  if (Result.isSuccess(failure)) {
    const error = failure.success;
    if (error._tag === "Problem") return json({ error: error.message }, 400);
    console.error("Recall request failed", error._tag);
    return json(
      {
        error:
          "Could not access Recall. Check the database connection and reload.",
      },
      500,
    );
  }
  // Never log a raw cause. It may include a conversation or provider response.
  console.error("Unexpected Recall failure");
  return json({ error: "Could not complete this request. Try again." }, 500);
}
export { respond as GET, respond as POST };
