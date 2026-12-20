import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import postgres from "postgres";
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
test("retired tutor operations cannot start a new session", async ({
  request,
  baseURL,
}) => {
  const res = await request.post("/api/recall", {
    headers: { Origin: baseURL || "" },
    data: { op: "plan", topic: "Example" },
  });
  expect(res.status()).toBe(400);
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
                text: JSON.stringify(output),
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
    expect(JSON.parse(calls[0]).instructions).toContain(
      "Start with a Recall question",
    );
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
    await expect(page.getByText("Review your drafts")).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Review drafts" }),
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
    await expect(page.getByText("AI models")).toHaveCount(0);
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
    expect(JSON.parse(calls[3]).reasoning.effort).toBe("high");
    expect(JSON.parse(calls[2]).model).toBe("gpt-6.3-astra");
    expect(JSON.parse(calls[3]).model).toBe("gpt-6.3-astra");
    expect(JSON.parse(calls[3]).store).toBe(false);
    expect(calls[3]).not.toContain(source);
    await nav("Library");
    await page.locator("summary").click();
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
    await expect(
      page.locator(".activity").filter({ hasText: "2 answers · 25% score" }),
    ).toHaveCount(1);
    await nav("Progress");
    await page.locator(".level-row").first().click();
    await click("Quiz this topic");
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
    expect(JSON.parse(calls.at(-2) ?? "").instructions).toContain(
      "Start with a Recall question",
    );
    expect(latestPair.instructions).toContain("Step back to the missed idea");
    const extra = JSON.parse(latestPair.input);
    expect(extra.recent).toHaveLength(2);
    expect(extra.missed).toEqual(["Scarcity"]);
    await fits();
    await click("Done");
    const practiced = await snapshot();
    expect(practiced.history).toEqual(state.history);
    expect(practiced.attempts.slice(-2)).toMatchObject([
      { mode: "practice", grade: "incorrect" },
      { mode: "practice", grade: "correct" },
    ]);
    await page.reload();
    await expect(page.getByText(/4 graded answers/)).toBeVisible();
    await page.getByText("Quiz history").click();
    await expect(page.locator(".history-line")).toContainText("4 graded");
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
