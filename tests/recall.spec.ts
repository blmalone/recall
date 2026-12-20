import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import postgres from "postgres";
import { load } from "../lib/db";
import sample from "../docs/cards.json";

test("RLS hides all rows outside the current owner", async () => {
  const db = postgres(process.env.TEST_DATABASE_URL || "", { max: 1 });
  try {
    await db.begin(async (sql) => {
      await sql`select set_config('recall.owner','fictional',true)`;
      await sql`insert into recall.collections(data) values ('{}')`;
      await sql`insert into recall.tutor_turns(plan,chapter,question,reply,model) values (gen_random_uuid(),0,'Synthetic','Example','test')`;
      await sql`select set_config('recall.owner','other',true)`;
      expect(await sql`select owner from recall.tutor_turns`).toHaveLength(0);
      expect(await sql`select owner from recall.collections`).toHaveLength(0);
      await sql`select set_config('recall.owner','fictional',true)`;
      await sql`delete from recall.collections`;
      expect(await sql`select owner from recall.tutor_turns`).toHaveLength(0);
    });
  } finally {
    await db.end();
  }
});
test("an older library gains stable topic IDs once and keeps its plan progress", async () => {
  const db = postgres(process.env.TEST_DATABASE_URL || "", { max: 1 });
  try {
    await db.begin(async (sql) => {
      const owner = crypto.randomUUID();
      await sql`select set_config('recall.owner',${owner},true)`;
      const plan = {
        topic: "reinforcement learning",
        id: crypto.randomUUID(),
        chapters: ["Feedback", "Actions", "Decisions"],
        completed: [
          {
            text: "A reward provides feedback.",
            score: 1,
            missed: ["Choice"],
            saved: 0,
          },
        ],
      };
      await sql`insert into recall.collections(data) values (${JSON.stringify({ plans: [plan], cards: [], sources: [] })}::text::jsonb)`;
      const first = await load(sql, "UTC");
      const next = await load(sql, "UTC", true);
      expect(first.revision).toBe(next.revision);
      expect(next.data.plans[0]).toEqual({
        ...plan,
        topic: "Reinforcement Learning",
        topicId: first.data.topics[0].id,
      });
      expect(next.data.topics[0].aliases).toContain("RL");
      await sql`delete from recall.collections`;
      expect(await sql`select owner from recall.tutor_turns`).toHaveLength(0);
    });
  } finally {
    await db.end();
  }
});
test("private selection, structured generation, approval, scheduling, export and no-cost import", async ({
  page,
  request,
  baseURL,
}) => {
  const calls: string[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    calls.push(body);
    const { input, text } = JSON.parse(body);
    const card = {
      ...sample.cards[0],
      question: JSON.parse(input).target
        ? "Why can a target distort incentives?"
        : "How do incentives affect behavior?",
    };
    const check = {
      question: "What does scarcity mean?",
      type: "Reasoning",
      concept: "Scarcity",
      correct: "Resources are limited.",
      alternatives: [
        "Every good is free.",
        "Demand always falls.",
        "Supply is unlimited.",
      ],
      explanation: "A limited resource forces a choice.",
    };
    const chapter = JSON.parse(input).currentChapter;
    const lessonReplies: Record<string, unknown> = {
      first_lesson: {
        subject: "Scarcity",
        suggestions: ["Market prices", "Incentives"],
        chapters: ["Time limits", "Choosing priorities", "Trade-offs"],
        text: "One hour of practice leaves one fewer hour to rest.",
        questions: [
          { ...check, question: "Why is free time scarce?" },
          { ...check, question: "Why do people budget time?" },
        ],
      },
      beginner_plan: {
        subject: "Scarcity",
        suggestions: ["Opportunity cost", "Market prices"],
        chapters: ["Scarcity", "Limited space", "Decisions"],
      },
      tutor_reply: {
        reply: JSON.parse(input).discussion?.length
          ? "A shelf can hold only so many books."
          : "A shelf is a simple example of a limit.",
      },
      discussion_quiz: {
        questions: [
          {
            ...check,
            question: "Why is shelf space scarce?",
            concept: "Space",
          },
          {
            ...check,
            question: "What makes the number of seats in a theatre scarce?",
            concept: "Capacity",
          },
        ],
      },
    };
    const output =
      text.format.name === "more_practice"
        ? {
            questions: [
              {
                ...check,
                question:
                  "Why is time scarce in scenario " + calls.length + "?",
              },
              {
                ...check,
                question:
                  "What limits production in scenario " + calls.length + "?",
              },
            ],
          }
        : text.format.name === "learning_plan"
          ? {
              chapters: ["Trade-offs", "Alternatives", "Comparing costs"],
              warmup: check,
              subject: "Opportunity Cost",
              suggestions: ["Trade-offs", "Sunk costs"],
            }
          : text.format.name === "topic_lesson"
            ? {
                text: "An hour spent walking cannot also be spent swimming.",
                questions: [
                  {
                    ...check,
                    question:
                      chapter +
                      " — Why must a student choose how to spend an hour?",
                  },
                  {
                    ...check,
                    question:
                      chapter +
                      " — What constrains how many books fit on a shelf?",
                    concept: "Capacity",
                    type: "Application",
                  },
                ],
              }
            : text.format.name === "quiz_feedback"
              ? {
                  grade: "partial",
                  feedback: "Explain why prevention receives less attention.",
                }
              : text.format.name === "quiz_choices"
                ? {
                    questions: [
                      {
                        index: 0,
                        correct: "The proxy rewards measurable work.",
                        alternatives: [
                          {
                            text: "All defects get fixed.",
                            why: "This assumes every bug is equally easy.",
                          },
                          {
                            text: "Prevention becomes more attractive.",
                            why: "Prevention reduces the count.",
                          },
                          {
                            text: "Quality cannot change.",
                            why: "The allocation of effort can change.",
                          },
                        ],
                      },
                    ],
                  }
                : { title: "Incentives", cards: [card] };
    if (JSON.parse(body).stream) {
      res.setHeader("Content-Type", "text/event-stream");
      const stream = JSON.stringify(lessonReplies[text.format.name] ?? output);
      for (let i = 0; i < stream.length; i += 10)
        res.write(
          "data: " +
            JSON.stringify({
              type: "response.output_text.delta",
              delta: stream.slice(i, i + 10),
            }) +
            "\n\n",
        );
      res.end('data: {"type":"response.completed"}\n\n');
      return;
    }
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        object: "response",
        status: "completed",
        output: [
          {
            type: "message",
            role: "assistant",
            content: [
              {
                type: "output_text",
                text: JSON.stringify(lessonReplies[text.format.name] ?? output),
                annotations: [],
              },
            ],
          },
        ],
      }),
    );
  });
  await new Promise<void>((resolve) =>
    server.listen(3130, "127.0.0.1", resolve),
  );
  try {
    const snapshot = async () =>
      await (await request.get("/api/recall")).json();
    const initial = await snapshot();
    expect(initial.local).toBe(true);
    const headers = {
      Origin: baseURL || "",
      "X-Recall-Revision": initial.revision,
    };
    expect(
      (
        await request.post("/api/recall", {
          headers: { ...headers, Origin: "https://example.org" },
          data: { op: "clear" },
        })
      ).status(),
    ).toBe(403);
    await request.post("/api/recall", { headers, data: { op: "clear" } });
    await page.setViewportSize({ width: 390, height: 844 });
    // A platform can reject even an empty If-Match header with HTTP 412.
    const firstRead = page.waitForRequest("**/api/recall");
    await page.goto("/#import");
    const readHeaders = (await firstRead).headers();
    expect(readHeaders).not.toHaveProperty("if-match");
    expect(readHeaders).not.toHaveProperty("x-recall-revision");
    const click = (name: string) =>
      page.getByRole("button", { name, exact: true }).click();
    const nav = (name: string) =>
      page
        .getByRole("navigation")
        .getByRole("link", { name, exact: true })
        .click();
    const fits = async () =>
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    await click("ChatGPT export");
    const source = sample.cards[0].excerpt;
    const entries = [source, "UNSELECTED"].map((title) => ({
      title,
      current_node: "a",
      mapping: {
        a: {
          message: { author: { role: "user" }, content: { parts: [title] } },
        },
      },
    }));
    await page.getByLabel("Choose JSON file").setInputFiles({
      name: "conversations.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(entries)),
    });
    await page.getByLabel(source).check();
    await page.getByLabel("Keep a copy", { exact: false }).check();
    await click("Generate questions (1)");
    await expect(
      page.getByText("How do incentives affect behavior?"),
    ).toBeVisible();
    expect(calls).toHaveLength(1);
    expect(calls[0]).not.toContain("UNSELECTED");
    expect(JSON.parse(calls[0]).store).toBe(false);
    expect(JSON.parse(calls[0]).text.format.strict).toBe(true);
    const draft = await snapshot();
    expect(draft.cards[0].status).toBe("draft");
    // A stale tab must fail before calling the provider or changing a card.
    const stale = await request.post("/api/recall", {
      headers,
      data: { op: "regenerate", id: draft.cards[0].id },
    });
    expect(stale.status()).toBe(400);
    expect((await stale.json()).error).toContain("another tab");
    expect((await snapshot()).revision).toBe(draft.revision);
    expect(calls).toHaveLength(1);
    await fits();
    await nav("Today");
    await expect(page.getByText("Ready to learn?")).toBeVisible();
    await expect(
      page.getByText("Your quiz results and daily reviews will appear here."),
    ).toBeVisible();
    await expect(page.locator(".activity")).toHaveCount(0);
    await nav("Library");
    await page
      .locator(".library-tabs")
      .getByText(/Drafts/)
      .click();
    await click("Regenerate");
    await expect(
      page.getByText("Why can a target distort incentives?"),
    ).toBeVisible();
    await click("Edit");
    await page
      .locator('[name="question"]')
      .fill("How can a proxy distort incentives?");
    await click("Save changes");
    await click("Approve");
    await expect(page.getByText("All drafts reviewed.")).toBeVisible();
    await nav("Today");
    await click("Start review");
    await expect(page.getByText("Show answer")).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: "How can a proxy distort incentives?",
      }),
    ).toBeVisible();
    await fits();
    await expect(page.getByText(sample.cards[0].answer)).toHaveCount(0);
    await page.keyboard.press("Space");
    await expect(page.getByText(sample.cards[0].answer)).toBeVisible();
    await expect(page.locator(".grades small")).toHaveCount(4);
    await fits();
    await page.keyboard.press("3");
    await expect(page.getByText("Session complete")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Keep going" }),
    ).toBeVisible();
    await click("Undo");
    await expect(
      page.getByText("How can a proxy distort incentives?"),
    ).toBeVisible();
    expect((await snapshot()).history).toHaveLength(0);
    await page.getByText("Show answer").click();
    await page.getByText("Good", { exact: true }).click();
    await click("Back to Today");
    await expect(page.getByText("All caught up")).toBeVisible();
    await page.reload();
    await expect(page.getByText("All caught up")).toBeVisible();
    const state = await snapshot();
    expect(state.history).toHaveLength(1);
    expect(Date.parse(state.cards[0].memory.dueAt)).toBeGreaterThan(Date.now());
    expect(
      (
        await request.post("/api/recall", {
          headers,
          data: { op: "undo", id: state.history[0].id },
        })
      ).status(),
    ).toBe(400);
    await nav("Settings");
    const slider = page.getByRole("slider", { name: "Thinking effort" });
    async function chooseModel(label: RegExp, model: RegExp) {
      await page.getByRole("button", { name: label }).click();
      await page.getByRole("button", { name: /Change model,/ }).click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: model })
        .click();
    }
    await expect(
      page.getByRole("button", { name: "New chats, 6.3 Astra, High" }),
    ).toBeVisible();
    await chooseModel(/Quizzes & imports, 6.3 Astra, High/, /6.2 Sol/);
    await slider.press("Enter");
    await page
      .getByRole("button", { name: "Written grading, 6.3 Astra, High" })
      .click();
    await slider.press("ArrowLeft");
    await slider.press("Enter");
    await click("Save settings");
    await expect(page.getByText("Changes saved.")).toBeVisible();
    await nav("Today");
    await page.getByRole("link", { name: "Quiz me" }).click();
    await page.getByRole("button", { name: /Multiple choice/ }).click();
    // Lose the acknowledgement for the first score after the database commits.
    await page.route(
      "**/api/recall",
      async (route) => {
        if (route.request().postDataJSON()?.op !== "recordQuiz")
          return route.continue();
        const saved = await route.fetch();
        expect(saved.status()).toBe(200);
        await route.abort("failed");
      },
      { times: 1 },
    );
    await page.getByText("All defects get fixed.").click();
    await expect(page.getByText("Not quite")).toBeVisible();
    await expect(
      page.getByText("This assumes every bug is equally easy."),
    ).toBeVisible();
    await fits();
    await click("Finish quiz");
    await expect(
      page.getByRole("button", { name: "Keep going" }),
    ).toBeVisible();
    await click("New quiz");
    await page.getByRole("button", { name: /Written answer/ }).click();
    await page
      .getByLabel("Your answer")
      .fill("Targets change how people work.");
    await click("Check answer");
    await expect(page.getByText("Partly correct")).toBeVisible();
    await fits();
    await click("Finish quiz");
    await page.getByRole("link", { name: "Back to Today" }).click();
    const quizzed = await snapshot();
    expect(quizzed.attempts).toMatchObject([
      { mode: "choice", grade: "incorrect" },
      { mode: "written", grade: "partial" },
    ]);
    expect(JSON.stringify(quizzed)).not.toContain(
      "Targets change how people work.",
    );
    expect(quizzed.cards).toEqual(state.cards);
    expect((await snapshot()).history).toEqual(state.history);
    expect(calls).toHaveLength(4);
    expect(JSON.parse(calls[0])).toMatchObject({
      model: "gpt-6.3-astra",
      reasoning: { effort: "high" },
    });
    expect(JSON.parse(calls[3]).reasoning.effort).toBe("medium");
    expect(JSON.parse(calls[2]).model).toBe("gpt-6.2-sol");
    expect(JSON.parse(calls[3]).model).toBe("gpt-6.3-astra");
    expect(JSON.parse(calls[3]).store).toBe(false);
    expect(calls[3]).not.toContain(source);
    await nav("Library");
    await page.locator("summary").click();
    await expect(
      page.getByRole("button", { name: "Memory palace Coming soon" }),
    ).toBeDisabled();
    await fits();
    page.once("dialog", (d) => d.accept());
    await click("Delete source text");
    await expect(
      page.locator(".context").getByText("Deleted source"),
    ).toBeVisible();
    await nav("Settings");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      click("Export all data"),
    ]);
    const exported = JSON.parse(
      (await import("node:fs")).readFileSync(await download.path(), "utf8"),
    );
    expect(exported.originals).toHaveLength(0);
    expect(exported.cards[0].excerpt).toBe("");
    expect(exported.history[0].after).toEqual(state.cards[0].memory);
    const callsBeforeJson = calls.length;
    await nav("Library");
    await page.getByRole("link", { name: "Import", exact: true }).click();
    await click("JSON cards");
    for (let i = 0; i < 2; i++) {
      await expect(
        page.getByRole("textbox", { name: "JSON cards" }),
      ).toHaveValue("");
      await page
        .getByRole("textbox", { name: "JSON cards" })
        .fill(JSON.stringify(sample));
      await click("Import cards");
      await expect(
        page.getByText(sample.cards[0].question, { exact: true }),
      ).toBeVisible();
    }
    await expect(page.locator("aside")).toContainText("Already imported");
    expect(calls).toHaveLength(callsBeforeJson);
    await click("Dismiss");
    await page.setViewportSize({ width: 1280, height: 850 });
    await click("Collapse sidebar");
    await page.reload();
    await click("Expand sidebar");
    await nav("Progress");
    await expect(page.locator(".heat span")).toHaveCount(126);
    await fits();

    await nav("Today");
    await page.getByRole("link", { name: "Learn a topic" }).click();
    await page
      .getByLabel("What would you like to understand?")
      .fill("Opportunity cost");
    await click("Guided plan");
    await page.getByRole("radio", { name: /Test my understanding/ }).check();
    await click("Create plan");
    await expect(page.getByText("What does scarcity mean?")).toBeVisible();
    await fits();
    await page.setViewportSize({ width: 390, height: 844 });
    const correct = page.getByRole("button", { name: /Resources are limited/ });
    await correct.click();
    await fits();
    const aboveNav = async (name: string) => {
      const button = page.getByRole("button", { name, exact: true });
      await expect
        .poll(async () => {
          const box = await button.boundingBox();
          const nav = await page.getByRole("navigation").boundingBox();
          return !!(box && nav && box.y >= 0 && box.y + box.height <= nav.y);
        })
        .toBe(true);
    };
    await aboveNav("Start lesson");
    await click("Start lesson");
    await click("Quiz me");
    await expect(page.getByText("Question 1 of 2")).toBeVisible();
    const beforeLesson = await snapshot();
    const beforePractice = calls.length;
    expect(
      JSON.parse(JSON.parse(calls.at(-1) ?? "").input).warmup.correct,
    ).toBe(true);
    await page.reload();
    await click("Quiz me");
    await expect(page.getByText("Question 1 of 2")).toBeVisible();
    await correct.click();
    await page.getByLabel("Add this question to daily review").uncheck();
    await click("Next question");
    await page.getByRole("button", { name: /Supply is unlimited/ }).click();
    await expect(page.getByText("Not quite")).toBeVisible();
    await fits();
    await aboveNav("Finish & save 1 question");
    await click("Finish & save 1 question");
    await expect(page.getByText(/1 of 2 correct/)).toBeVisible();
    const afterLesson = await snapshot();
    expect(calls).toHaveLength(beforePractice);
    expect(afterLesson.history).toEqual(beforeLesson.history);
    expect(afterLesson.cards).toHaveLength(beforeLesson.cards.length + 1);
    expect(afterLesson.cards.at(-1)).toMatchObject({
      status: "active",
      memory: { reps: 0 },
      tags: ["Opportunity Cost", "Capacity"],
    });
    await nav("Today");
    const lessonRow = page
      .locator(".activity")
      .filter({ hasText: "Opportunity Cost" });
    await expect(lessonRow).toHaveCount(1);
    await expect(lessonRow).toContainText("2 answers · 50% score");
    await expect(lessonRow).toHaveAttribute(
      "href",
      "#library/topics/" + afterLesson.plans[0].topicId,
    );
    await page.getByText("Continue learning", { exact: false }).click();
    await click("Keep going");
    const dialog = page.getByRole("dialog", { name: "Extra practice" });
    await dialog.getByText("Supply is unlimited.").click();
    await expect(dialog.getByText("Not quite")).toBeVisible();
    await click("Next question");
    await dialog.getByText("Resources are limited.").click();
    await dialog.getByRole("button", { name: "Keep going" }).click();
    await expect(dialog.getByText("Question 1 of 2")).toBeVisible();
    const latestPair = JSON.parse(calls.at(-1) ?? "");
    expect(latestPair.instructions).not.toEqual(
      JSON.parse(calls.at(-2) ?? "").instructions,
    );
    const extra = JSON.parse(latestPair.input);
    expect(extra.recent).toHaveLength(2);
    expect(extra.missed).toEqual(["Scarcity"]);
    await fits();
    await click("Done");
    const practiced = await snapshot();
    expect(practiced.history).toEqual(afterLesson.history);
    expect(practiced.attempts.slice(-4)).toMatchObject([
      { mode: "lesson", grade: "correct" },
      { mode: "lesson", grade: "incorrect" },
      { mode: "practice", grade: "incorrect" },
      { mode: "practice", grade: "correct" },
    ]);
    await click("Next lesson");
    await click("Quiz me");
    await expect(page.getByText("Question 1 of 2")).toBeVisible();
    const nextRequest = JSON.parse(calls.at(-1) ?? "");
    expect(nextRequest.store).toBe(false);
    expect(JSON.parse(nextRequest.input).previous).toEqual({
      correctOutOfTwo: 1,
      revisit: ["Capacity"],
    });
    page.once("dialog", (d) => d.accept());
    await click("Delete plan");
    await expect(
      page.getByRole("button", { name: "Ask tutor", exact: true }),
    ).toBeVisible();
    const deleted = await snapshot();
    expect(deleted.plans).toEqual([]);
    expect(deleted.cards).toEqual(afterLesson.cards);
    await nav("Today");
    await click("Start review");
    await click("Show answer");
    await page.getByText("Good", { exact: true }).click();
    await expect(page.getByText("Session complete")).toBeVisible();
    const finished = await snapshot();
    await click("Keep going");
    await expect(dialog.getByText("Question 1 of 2")).toBeVisible();
    const practiceInput = JSON.parse(JSON.parse(calls.at(-1) ?? "").input);
    expect(practiceInput.material).toEqual([
      {
        question: deleted.cards.at(-1).question,
        answer: deleted.cards.at(-1).answer,
      },
    ]);
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await expect(page.getByText("Session complete")).toBeVisible();
    expect((await snapshot()).revision).toEqual(finished.revision);
    await click("Back to Today");
    await page.getByRole("link", { name: "Learn a topic" }).click();
    await click("Guided plan");
    await expect(
      page.getByRole("radio", { name: /Teach me from scratch/ }),
    ).toBeChecked();
    await page
      .getByLabel("What would you like to understand?")
      .fill("Scarcity in economics");
    await click("Create plan");
    await expect(page.getByText("Start lesson")).toBeVisible();
    const latestInput = () => JSON.parse(JSON.parse(calls.at(-1) ?? "").input);
    expect(latestInput()).toEqual({ topic: "Scarcity in Economics" });
    await expect(page.getByText("Warm-up")).toHaveCount(0);
    await click("Start lesson");
    await expect(page.getByText("Ask your tutor")).toBeVisible();
    expect(latestInput()).not.toHaveProperty("library");
    await expect(page.getByText("Question 1 of 2")).toHaveCount(0);
    await fits();
    const startChat = await snapshot();
    expect(startChat.defaultModel).toBe("astra-high");
    expect(JSON.parse(calls.at(-1) ?? "")).toMatchObject({
      model: "gpt-6.3-astra",
      reasoning: { effort: "high" },
    });
    await page
      .getByRole("button", { name: "Tutor model, 6.3 Astra, High" })
      .click();
    await expect(slider).toHaveAttribute("aria-valuetext", "High");
    await slider.press("ArrowRight");
    await expect(slider).toHaveAttribute("aria-valuetext", "Extra high");
    await slider.press("Enter");
    await click("Show me an example");
    await expect(
      page.getByText("A shelf is a simple example of a limit."),
    ).toBeVisible();
    const followUp = "How does that work with books?";
    await page.getByRole("textbox", { name: "Ask your tutor" }).fill(followUp);
    await click("Send question");
    await expect(
      page.getByText("A shelf can hold only so many books."),
    ).toBeVisible();
    expect(latestInput().discussion).toEqual([
      {
        question: "Show me an example",
        model: "gpt-6.3-astra",
        reply: "A shelf is a simple example of a limit.",
      },
    ]);
    expect(latestInput().question).toBe(followUp);
    expect(JSON.parse(calls.at(-1) ?? "").store).toBe(false);
    await expect(
      page.getByRole("button", { name: "Send question" }),
    ).toBeVisible();
    const latestRequest = JSON.parse(calls.at(-1) ?? "");
    expect(latestRequest.model).toBe("gpt-6.3-astra");
    expect(latestRequest.reasoning.effort).toBe("xhigh");
    expect((await snapshot()).revision).not.toBe(startChat.revision);
    async function exportedChats() {
      const response = await request.post("/api/recall", {
        headers: {
          ...headers,
          "X-Recall-Revision": (await snapshot()).revision,
        },
        data: { op: "export" },
      });
      return (await response.json()).conversations;
    }
    expect(await exportedChats()).toHaveLength(2);
    await page.reload();
    await expect(page.getByText(followUp)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Tutor model, 6.3 Astra, Extra high" }),
    ).toBeVisible();
    await fits();
    await click("Quiz me");
    await expect(page.getByText("Why is shelf space scarce?")).toBeVisible();
    expect(latestInput().discussion).toHaveLength(2);
    expect(JSON.stringify(await snapshot())).not.toContain(followUp);
    await correct.click();
    await click("Next question");
    await correct.click();
    await click("Finish & save 2 questions");
    await expect(page.getByText(/2 of 2 correct/)).toBeVisible();
    const learned = await snapshot();
    expect(learned.history).toEqual(finished.history);
    expect(learned.cards.at(-2).question).toEqual("Why is shelf space scarce?");
    await page.locator(".chapters summary").click();
    await expect(page.getByText(followUp)).toBeVisible();
    page.once("dialog", (d) => d.accept());
    await click("Clear chat");
    await expect(page.getByText(followUp)).toHaveCount(0);
    await click("Explain more simply");
    await expect(
      page.getByText("A shelf is a simple example of a limit."),
    ).toBeVisible();
    page.once("dialog", (d) => d.accept());
    await click("Clear chat");
    await expect(
      page.getByText("A shelf is a simple example of a limit."),
    ).toHaveCount(0);

    expect(await exportedChats()).toHaveLength(0);
    const costBefore = calls.length;
    await nav("Library");
    await page.getByRole("link", { name: "Plans", exact: true }).click();
    await expect(
      page.locator("main").getByText("1 of 3 lessons complete"),
    ).toBeVisible();
    await page.locator(".library-tabs").getByText("Topics").click();
    await page.getByLabel("Search topics").fill("scarcity");
    await page
      .locator("main .topic-row")
      .getByText("Scarcity in Economics", { exact: true })
      .click();
    await page.getByText("Manage topic").click();
    await page
      .getByLabel("Aliases, separated by commas")
      .fill("Resource Limits");
    await click("Save topic");
    await expect(page.getByText("Also known as Resource Limits")).toBeVisible();
    await fits();
    await page
      .locator("main")
      .getByRole("link", { name: "Learn a topic" })
      .click();
    const input = page.getByLabel("What would you like to understand?");
    await input.fill("resource limits");
    await click("Open existing plan");
    await expect(page.getByText(/2 of 2 correct/)).toBeVisible();
    await nav("Today");
    await page.getByRole("link", { name: "Learn a topic" }).click();
    await page.locator(".idea").filter({ hasText: "Market Prices" }).click();
    await expect(input).toHaveValue("Market Prices");
    expect(calls).toHaveLength(costBefore);
    expect((await snapshot()).history).toEqual(learned.history);
    await fits();
    await page.goto("/");
    await input.fill("Why is free time scarce for a synthetic learner?");
    await chooseModel(/Tutor model,/, /6.2 Sol/);
    await slider.press("End");
    await expect(slider).toHaveAttribute("aria-valuetext", "Max");
    await page.keyboard.press("Escape");
    await click("Ask tutor");
    await expect(page.getByText("Ask your tutor")).toBeVisible();
    expect(JSON.parse(calls.at(-1) ?? "").model).toBe("gpt-6.2-sol");
    expect(JSON.parse(calls.at(-1) ?? "").reasoning.effort).toBe("max");
    await expect(
      page.getByText("One hour of practice leaves one fewer hour to rest."),
    ).toBeVisible();
    const instant = await snapshot();
    expect(instant.plans[0].opening).toContain("synthetic learner");
    await nav("Progress");
    await page
      .locator(".level-row")
      .filter({ hasText: "Scarcity in Economics" })
      .click();
    await click("Quiz this topic");
    await dialog.getByText("Resources are limited.").click();
    await expect(
      dialog.getByRole("button", { name: "Next question" }),
    ).toBeEnabled();
    await click("Done");
    await page.reload();
    await expect(page.getByText(/3 graded answers/)).toBeVisible();
    await page.getByText("Quiz history").click();
    await expect(page.locator(".history-line")).toContainText("3 graded");
    await fits();
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("ratings advance immediately, roll back failures and reconcile lost acknowledgements", async ({
  page,
  request,
  baseURL,
}) => {
  const read = async () => (await request.get("/api/recall")).json();
  const post = async (revision: string, data: unknown) =>
    request.post("/api/recall", {
      headers: { Origin: baseURL || "", "X-Recall-Revision": revision },
      data,
    });
  const initial = await read();
  expect(initial.local).toBe(true);
  await post(initial.revision, { op: "clear" });
  const other = "What can a proxy leave out?";
  const created = await post((await read()).revision, {
    op: "cards",
    deck: {
      ...sample,
      cards: [...sample.cards, { ...sample.cards[0], question: other }],
    },
  });
  const drafts = await created.json();
  let revision = drafts.revision;
  for (const card of drafts.cards) {
    const res = await post(revision, { op: "approve", id: card.id });
    revision = (await res.json()).revision;
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#review");
  await page.getByText("Show answer").click();
  const release = Promise.withResolvers<void>();
  let dropped = false;
  await page.route("**/api/recall", async (route) => {
    const req = route.request();
    if (req.method() !== "POST" || req.postDataJSON().op !== "grade")
      return route.continue();
    if (!dropped) {
      dropped = true;
      await release.promise;
      return route.abort("failed");
    }
    // This time the transaction committed, but its response never reached the browser.
    const saved = await route.fetch();
    expect(saved.status()).toBe(200);
    return route.abort("failed");
  });
  const good = page.getByText("Good", { exact: true });
  await good.click();
  await expect(page.getByText(other)).toBeVisible();
  expect((await read()).history).toHaveLength(0);
  release.resolve();
  await expect(page.getByText(/score wasn’t saved/)).toBeVisible();
  await expect(page.getByText(sample.cards[0].answer)).toBeVisible();
  await good.click();
  await expect(page.getByRole("button", { name: "Undo" })).toBeEnabled();
  await expect(page.getByText(other)).toBeVisible();
  const next = await read();
  expect(next.history).toHaveLength(1);
  expect(next.cards[0].memory.reps).toBe(1);
  expect(
    (
      await post(revision, { op: "grade", id: drafts.cards[0].id, grade: 2 })
    ).status(),
  ).toBe(400);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText(sample.cards[0].question)).toBeVisible();
  expect((await read()).history).toHaveLength(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByText("Show answer").click();
  expect(
    await page
      .locator(".answer")
      .evaluate((el) => getComputedStyle(el).animationName),
  ).toBe("none");
  const state = await read();
  const change = {
    op: "recordQuiz",
    id: crypto.randomUUID(),
    mode: "choice",
    grade: "incorrect",
    from: { card: state.cards[0].id },
  };
  const response = await request.post("/api/recall", {
    headers: {
      Origin: baseURL || "",
      "X-Recall-Revision": state.revision,
      "X-Recall-Delta": "score",
    },
    data: change,
  });
  const result = await response.json();
  expect(Object.keys(result).sort()).toEqual(["attempt", "revision"]);
  expect(result.attempt.id).toBe(change.id);
  const replay = await (await post(result.revision, change)).json();
  expect(replay.attempts).toHaveLength(1);
  expect(replay.revision).toBe(result.revision);

  // Two devices rate the same card against the same snapshot. Only one wins.
  const writes = await Promise.all(
    [2, 4].map((grade) =>
      post(replay.revision, {
        op: "grade",
        id: state.cards[0].id,
        reviewId: crypto.randomUUID(),
        grade,
      }),
    ),
  );
  expect(writes.map((res) => res.status()).sort()).toEqual([200, 400]);
  const final = await read();
  expect(final.history).toHaveLength(1);
  expect(final.cards[0].memory.reps).toBe(1);
  const exported = await (await post(final.revision, { op: "export" })).json();
  expect(exported.history[0].after).toEqual(final.cards[0].memory);
  expect(exported.attempts).toEqual(final.attempts);
});
