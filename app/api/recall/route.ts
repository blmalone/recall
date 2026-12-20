import { Effect, Exit, Result } from "effect";
import { type NextRequest, NextResponse } from "next/server";
import {
  action,
  normalized,
  preferences,
  Problem,
  queue,
  type Item,
  type Plan,
  type Exchange,
  type Question,
} from "../../../lib/model";
import { selectModel, serverModel } from "../../../lib/models";
import type { Preview } from "../../../lib/ai";
import { recordQuiz } from "../../../lib/understanding";
import { changeTopic } from "../../../lib/topics";
import { quiz } from "../../../lib/quiz";
import {
  teach,
  finishLesson,
  practice,
  askTutor,
  lessonQuiz,
} from "../../../lib/learn";
import { scheduler, metrics, rate, revert } from "../../../lib/schedule";
import {
  transaction,
  append,
  load,
  loadCollection,
  reviewHistory,
  save,
  chatContext,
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
const handle = Effect.fnUntraced(function* (
  req: NextRequest,
  preview?: Preview,
) {
  const user = yield* identity(req);
  if (!user) return json({ configured: configured() }, 401);
  const { owner, email, origin } = user;
  const zone = preferences.shape.zone
    .catch("UTC")
    .parse(req.headers.get("x-time-zone"));
  let turn: Exchange | undefined;
  const describe = Effect.fnUntraced(function* ({
    data,
    history,
    revision,
  }: Awaited<ReturnType<typeof load>>) {
    const now = new Date();
    const s = yield* Effect.promise(() => scheduler(data.settings.retention));
    return json({
      ...data,
      email,
      local,
      revision,
      history,
      now,
      ai: !!process.env.OPENAI_API_KEY,
      defaultModel: serverModel(),
      turn,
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
  if (a.op === "chatHistory")
    return yield* transaction(owner, async (sql) => {
      const rows =
        await sql`select question,reply,model,at from recall.tutor_turns where plan=${a.id} and chapter=${a.chapter} order by seq`;
      return json({ messages: Array.from(rows) });
    });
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
  let plan: Plan | undefined;
  // Keep network calls outside transactions. Check the revision again before committing.
  if (
    a.op === "generate" ||
    a.op === "cards" ||
    a.op === "regenerate" ||
    a.op === "plan" ||
    a.op === "lesson" ||
    a.op === "askTutor" ||
    a.op === "lessonQuiz"
  ) {
    const { data, body, discussion } = yield* transaction(
      owner,
      async (sql) => {
        const { data, revision } = await loadCollection(sql, zone);
        check(revision);
        const id =
          a.op === "regenerate" &&
          data.cards.find((c) => c.id === a.id)?.source;
        const body = id
          ? (await sql`select body from recall.sources where id=${id}`)[0]?.body
          : undefined;
        const discussion =
          a.op === "askTutor" || a.op === "lessonQuiz"
            ? await chatContext(
                sql,
                a.id,
                a.op === "askTutor"
                  ? a.chapter
                  : (data.plans.find((p) => p.id === a.id)?.completed.length ??
                      0),
              )
            : [];
        return { data, body, discussion };
      },
    );
    if (a.op === "plan" || a.op === "lesson")
      plan = yield* teach(a, data, preview);
    else if (a.op === "askTutor") {
      const { reply } = yield* askTutor(a, data, discussion, preview);
      const choice =
        a.model ??
        data.plans.find((p) => p.id === a.id)?.model ??
        data.settings.tutorModel;
      turn = {
        question: a.question,
        reply,
        model: selectModel(choice, a.question).model,
      };
    } else if (a.op === "lessonQuiz")
      plan = yield* lessonQuiz(a, data, discussion);
    else if (a.op === "regenerate")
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
    if (a.op === "finishLesson") imported = finishLesson(data, a);
    if (a.op === "askTutor" || a.op === "clearChat") {
      const p = data.plans.find((p) => p.id === a.id);
      if (!p) throw new Problem("Open a lesson first.");
      if (a.op === "clearChat") {
        await sql`delete from recall.tutor_turns where plan=${a.id} and chapter=${a.chapter}`;
        p.chatChapters = p.chatChapters?.filter((i) => i !== a.chapter);
        if (a.chapter === 0) delete p.opening;
      } else if (turn) {
        if (req.signal.aborted) throw new Problem("Stopped.");
        await sql`insert into recall.tutor_turns(plan,chapter,question,reply,model) values (${a.id},${a.chapter},${a.question},${turn.reply},${turn.model})`;
        p.chatChapters = [...new Set([...(p.chatChapters ?? []), a.chapter])];
        if (a.model) p.model = a.model;
        data.plans = [p, ...data.plans.filter((other) => other !== p)];
      }
    } else if (plan) {
      if (req.signal.aborted) throw new Problem("Stopped.");
      const updated = plan;
      data.plans = [updated, ...data.plans.filter((p) => p.id !== updated.id)];
    } else if (
      a.op === "mergeTopic" ||
      a.op === "editTopic" ||
      a.op === "deleteTopic" ||
      a.op === "connect" ||
      a.op === "disconnect"
    ) {
      changeTopic(data, a);
    } else if (a.op === "deletePlan") {
      await sql`delete from recall.tutor_turns where plan=${a.id}`;
      data.plans = data.plans.filter((p) => p.id !== a.id);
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
          status: source.method === "lesson" ? "active" : "draft",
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
    } else if ("id" in a && a.op !== "finishLesson") {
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

async function respond(req: NextRequest, preview?: Preview) {
  const exit = await Effect.runPromiseExit(
    handle(req, preview).pipe(Effect.provideService(CardGenerator, generate)),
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
export function GET(req: NextRequest) {
  return respond(req);
}
export async function POST(req: NextRequest) {
  if (req.headers.get("accept") !== "application/x-ndjson") return respond(req);
  if (!(await Effect.runPromise(identity(req))))
    return json({ configured: configured() }, 401);
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      function send(value: unknown) {
        if (!req.signal.aborted)
          controller.enqueue(encoder.encode(JSON.stringify(value) + "\n"));
      }
      try {
        let previous = "";
        const res = await respond(req, (text) => {
          send(
            text.startsWith(previous)
              ? { delta: text.slice(previous.length) }
              : { text },
          );
          previous = text;
        });
        if (req.signal.aborted) return;
        send({ result: await res.json(), status: res.status });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "private, no-store, no-transform",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
