import { test, expect } from "@playwright/test";
import { empty, type Action } from "../lib/model";
import sample from "../docs/cards.json";

for (const width of [320, 390, 1280]) {
  test(
    "Today accepts a shared link, keeps private links local, and opens just the new drafts at " +
      width +
      "px",
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 844 });
      const actions: Action[] = [];
      const now = new Date().toISOString();
      const source = {
        id: crypto.randomUUID(),
        title: sample.title,
        created: now,
        count: 2,
        stored: false,
      };
      const opener = "What is an incentive?";
      const draft = {
        ...sample.cards[0],
        id: crypto.randomUUID(),
        source: source.id,
        status: "draft",
        added: now,
        memory: { reps: 0 },
      };
      await page.route("**/api/recall", async (route) => {
        const req = route.request();
        if (req.method() === "POST") actions.push(req.postDataJSON());
        return route.fulfill({
          json: {
            ...empty("UTC"),
            now,
            email: "test@example.org",
            local: true,
            ai: true,
            intervals: {},
            history: [],
            revision: String(actions.length),
            sources: actions.length ? [source, { ...source, id: "older" }] : [],
            cards: actions.length
              ? [
                  {
                    ...draft,
                    id: crypto.randomUUID(),
                    type: "Recall",
                    question: opener,
                  },
                  draft,
                  {
                    ...draft,
                    id: crypto.randomUUID(),
                    source: "older",
                    question: "Unrelated draft",
                  },
                ]
              : [],
          },
        });
      });
      await page.goto("/");
      await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
      await expect(page.locator("nav a")).toHaveText([
        "Today",
        "Library",
        "Progress",
        "Settings",
      ]);
      const fits = async () =>
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
      await fits();
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        path: info.outputPath("today.png"),
        animations: "disabled",
      });
      const field = page.getByLabel("ChatGPT link or text");
      const chat = "https://chatgpt.com/c/" + crypto.randomUUID();
      await field.fill(chat + "?src=history_search");
      await expect(
        page.getByRole("link", { name: "Open in ChatGPT" }),
      ).toHaveAttribute("href", chat);
      await field.press("Control+Enter");
      await fits();
      await field.fill("https://example.org/share/wrong");
      const remember = page.getByRole("button", { name: "Remember this" });
      await expect(remember).toBeDisabled();
      expect(actions).toHaveLength(0);
      const link = chat.replace("/c/", "/share/");
      await field.fill(link + "?tracking=1");
      await remember.click();
      await expect(
        page.getByText(draft.question, { exact: true }),
      ).toBeVisible();
      await expect(page.locator(".item summary b")).toHaveText([
        opener,
        draft.question,
      ]);
      await expect(page.getByText("Unrelated draft")).toHaveCount(0);
      expect(actions).toEqual([
        { op: "generate", text: link, title: "", link: true, store: false },
      ]);
      await fits();
    },
  );
}
