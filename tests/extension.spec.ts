import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { chromium, expect, test } from "@playwright/test";
import { empty, type Action } from "../lib/model";
import sample from "../docs/cards.json";

type ChromeTabs = {
  query(options: { active: boolean }): Promise<{ id: number }[]>;
  sendMessage(id: number, message: { type: string }): Promise<unknown>;
};

for (const layout of ["roles", "transcript", "selection", "web"]) {
  test(
    "the extension transfers only loaded messages once using " + layout,
    async ({ baseURL }, testInfo) => {
      if (!baseURL || new URL(baseURL).hostname !== "127.0.0.1")
        throw Error("Local tests only");
      const build = execFileSync(
        process.execPath,
        ["scripts/build-extension.mjs", baseURL],
        { encoding: "utf8" },
      ).trim();
      const folder = testInfo.outputPath("extension");
      cpSync(build, folder, { recursive: true });
      if (layout === "web") {
        // Automation can't press Chrome's toolbar. Give only this test copy
        // access to the intercepted article instead of the activeTab gesture.
        const file = folder + "/manifest.json";
        const manifest = JSON.parse(readFileSync(file, "utf8"));
        expect(manifest.host_permissions).toBeUndefined();
        expect(manifest.permissions).toEqual(["activeTab", "scripting"]);
        manifest.host_permissions = ["https://example.invalid/*"];
        writeFileSync(file, JSON.stringify(manifest));
      }
      const context = await chromium.launchPersistentContext("", {
        channel: "chromium",
        executablePath: process.env.EXTENSION_CHROMIUM,
        viewport: { width: 390, height: 844 },
        args: [
          "--disable-extensions-except=" + folder,
          "--load-extension=" + folder,
        ],
      });
      try {
        // Intercept both sites. Never contact a real chat account or generate real cards.
        const actions: Action[] = [];
        const now = new Date().toISOString();
        const source = {
          id: crypto.randomUUID(),
          title: sample.title,
          created: now,
          count: 1,
          stored: false,
        };
        const card = {
          ...sample.cards[0],
          id: crypto.randomUUID(),
          source: source.id,
          status: "draft",
          memory: { reps: 0 },
          added: now,
        };
        await context.route("**/*", async (route) => {
          const request = route.request();
          const url = new URL(request.url());
          if (url.origin === "https://example.invalid") {
            return route.fulfill({
              contentType: "text/html",
              body: `<title>How prices work</title>
              <header>Menu</header><main><nav>News</nav><article>
              <h1>Prices</h1><p>Supply and <b>demand</b> matter.</p>
              <aside>Related pages</aside><div hidden>Invisible</div><button>Send</button>
              <form><textarea>Private draft</textarea></form><footer>Footer</footer>
              </article></main>`,
            });
          }
          if (url.origin === "https://chatgpt.com") {
            return route.fulfill({
              contentType: "text/html",
              body: `<title>ChatGPT - Markets and incentives</title>
          <nav>Other chats</nav><div>
          ${
            layout === "transcript"
              ? `
            <div data-virtualized-turn>
              <h4>You said:</h4>
              <div data-user-message-bubble="true"><div class="whitespace-pre-wrap">What changes?</div></div>
              <div data-turn-response="analysis"><div data-response-body>Intermediate</div></div>
              <div data-turn-response="answer"><div data-final-response>
                <h4>ChatGPT said:</h4>
                <div data-response-body style="display:contents">
                  <div data-dil-response><p>${sample.cards[0].excerpt}</p><div hidden>Hidden</div></div>
                </div>
              </div></div>
              <div inert><div data-user-message-bubble="true">Old branch</div></div>
            </div>
            <form><div data-user-message-bubble="true">Unsent</div></form>
            <aside><div data-user-message-bubble="true">Sidebar</div></aside>
          `
              : `
          <aside><div data-message-author-role="user">Sidebar</div></aside>
          <div data-message-author-role="user"><div class="whitespace-pre-wrap">What changes?</div></div>
          <div data-message-author-role="tool">Tool output</div>
          <div hidden data-message-author-role="assistant">Hidden</div>
          <div data-message-author-role="assistant"><div class="markdown">${sample.cards[0].excerpt}</div></div>
          <form><div data-message-author-role="user">Unsent</div></form>
          `
          }
          <button data-testid="stop-button">Stop</button></div>`,
            });
          }
          if (url.origin !== baseURL) return route.abort();
          if (url.pathname !== "/api/recall") return route.continue();
          if (request.method() === "POST") {
            const action = request.postDataJSON();
            actions.push(action);
            if (action.op === "approve") card.status = "active";
          }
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
              cards: actions.length ? [card] : [],
              sources: actions.length ? [source] : [],
            },
          });
        });
        const chat = await context.newPage();
        if (layout === "web") {
          await chat.goto("https://example.invalid/story?private=1");
          const clickIcon = async () => {
            const worker =
              context.serviceWorkers()[0] ??
              (await context.waitForEvent("serviceworker"));
            const [preview] = await Promise.all([
              context.waitForEvent("page"),
              worker.evaluate(async () => {
                const api = globalThis as typeof globalThis & {
                  chrome: { tabs: ChromeTabs };
                  importTab: (tab: { id: number }) => Promise<void>;
                };
                const [tab] = await api.chrome.tabs.query({ active: true });
                await api.importTab(tab);
              }),
            ]);
            await expect(
              preview.getByRole("heading", { name: "Import from the web" }),
            ).toBeVisible();
            return preview;
          };
          const preview = await clickIcon();
          await expect(preview.getByLabel("Source title")).toHaveValue(
            "How prices work",
          );
          await expect(preview.getByLabel("Text to study")).toHaveValue(
            "Prices\n\nSupply and demand matter.",
          );
          expect(actions).toHaveLength(0);
          await preview.getByText("Cancel").click();
          await preview.close();
          await chat.bringToFront();
          await chat.getByText("demand", { exact: true }).selectText();
          const selected = await clickIcon();
          await expect(selected.getByLabel("Text to study")).toHaveValue(
            "demand",
          );
          expect(actions).toHaveLength(0);
          await selected.getByLabel("Text to study").fill("Edited selection");
          await selected
            .getByRole("button", { name: "Generate questions" })
            .click();
          await expect(
            selected.getByText(card.question, { exact: true }),
          ).toBeVisible();
          expect(actions).toEqual([
            {
              op: "generate",
              text: "Edited selection",
              title: "How prices work",
              link: false,
              store: false,
            },
          ]);
          return;
        }
        await chat.goto("https://chatgpt.com/c/synthetic");
        const button = chat.getByRole("button", {
          name: /^Remember (this|selection)$/,
        });
        await expect(button).toBeVisible();
        const worker =
          context.serviceWorkers()[0] ??
          (await context.waitForEvent("serviceworker"));
        await worker.evaluate(async () => {
          const { chrome } = globalThis as typeof globalThis & {
            chrome: { tabs: ChromeTabs };
          };
          const [tab] = await chrome.tabs.query({ active: true });
          await chrome.tabs.sendMessage(tab.id, { type: "reveal" });
        });
        await expect(chat.getByText(/2 loaded messages/)).toContainText(
          new URL(baseURL).host,
        );
        expect(actions).toHaveLength(0);
        await button.click();
        await expect(chat.getByText(/Wait until ChatGPT/)).toBeVisible();
        await chat.getByTestId("stop-button").evaluate((el) => el.remove());
        await button.evaluate((el) => (el as HTMLButtonElement).click());
        if (layout === "selection") {
          await chat.locator("nav").selectText();
          await button.click();
          await expect(chat.getByText(/within one message/)).toBeVisible();
          await chat.locator(".markdown").selectText();
          await expect(button).toHaveText("Remember selection");
        }
        const before = context.pages().length;
        const [recall] = await Promise.all([
          context.waitForEvent("page"),
          button.click(),
        ]);
        await expect(
          recall.getByText(card.question, { exact: true }),
        ).toBeVisible();
        expect(context.pages()).toHaveLength(before + 1);
        expect(actions).toEqual([
          {
            op: "generate",
            text:
              layout === "selection"
                ? card.excerpt
                : "User: What changes?\n\nAssistant: " + card.excerpt,
            title: sample.title,
            store: false,
            link: false,
          },
        ]);
        expect(recall.url()).toBe(baseURL + "/#import/extension");
        expect(
          await recall.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        await recall
          .getByRole("button", { name: "Approve", exact: true })
          .click();
        await expect(recall.getByText("Review complete")).toBeVisible();
        await recall.reload();
        await expect(recall.getByText("Import paused")).toBeVisible();
        expect(actions.map((a) => a.op)).toEqual(["generate", "approve"]);
      } finally {
        await context.close();
      }
    },
  );
}
