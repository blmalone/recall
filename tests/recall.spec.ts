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
      await sql`select set_config('recall.owner','other',true)`;
      expect(await sql`select owner from recall.collections`).toHaveLength(0);
      await sql`select set_config('recall.owner','fictional',true)`;
      await sql`delete from recall.collections`;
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
    const output =
      text.format.name === "quiz_feedback"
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
    await expect(page.getByText("Review drafts")).toHaveCount(0);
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
    await page.getByRole("link", { name: "Quiz me" }).click();
    await page.getByRole("button", { name: /Multiple choice/ }).click();
    await page.getByText("All defects get fixed.").click();
    await expect(page.getByText("Not quite")).toBeVisible();
    await expect(
      page.getByText("This assumes every bug is equally easy."),
    ).toBeVisible();
    await fits();
    await click("Finish quiz");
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
    expect((await snapshot()).revision).toEqual(state.revision);
    expect((await snapshot()).history).toEqual(state.history);
    expect(calls).toHaveLength(4);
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
    await nav("Import");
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
    await nav("Progress");
    await expect(page.locator(".heat span")).toHaveCount(126);
    await fits();
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
