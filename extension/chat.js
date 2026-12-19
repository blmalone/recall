// No history endpoints, login tokens or background crawling. Read the visible
// text only in response to the button pressed in the current top-level page.
(() => {
  if (window.top !== window || location.origin !== "https://chatgpt.com")
    return;
  const api = globalThis.browser ?? globalThis.chrome;
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = `
 :host{position:fixed;top:calc(65px + env(safe-area-inset-top));right:16px;z-index:1000;display:block;color-scheme:light dark}
 :host([hidden]){display:none}
 button,output{font:500 14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
 button{display:flex;align-items:center;gap:8px;min-height:42px;background:#305ed8;color:white;box-shadow:0 2px 7px #11295b29;border:1px solid #ffffff3b;border-radius:12px;padding:9px 14px;cursor:pointer;margin-left:auto}
 button:hover{background:#254fc1}
 button:focus-visible{outline:3px solid #8db9ff}
 button:disabled{cursor:wait}
 output{display:block;color:#24344b;background:white;padding:12px 14px;border:1px solid #dce3f1;box-shadow:0 3px 12px #11295b16;border-radius:12px;margin-top:8px;max-width:min(280px,75vw)}
 output:empty{display:none}
 @media(prefers-color-scheme:dark){output{color:#eff4ff;background:#202632;border-color:#394055}}
 @media(max-width:650px){:host{top:calc(55px + env(safe-area-inset-top));right:10px}button{font-size:13px;min-height:44px}}
 `;
  const button = document.createElement("button");
  button.type = "button";
  button.title =
    "Send loaded messages to Recall and OpenAI for study questions. The original text won’t be saved in Recall.";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [name, value] of Object.entries({
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": 1.7,
    "stroke-linejoin": "round",
    "aria-hidden": true,
  }))
    svg.setAttribute(name, String(value));
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute(
    "d",
    "M2 7 12 2 22 7 12 12Z M2 12 12 17 22 12 M2 17 12 22 22 17",
  );
  svg.append(path);
  button.append(svg, "Import to Recall");
  const status = document.createElement("output");
  root.append(style, button, status);
  const selector =
    'main [data-message-author-role="user"],main [data-message-author-role="assistant"]';
  function update() {
    host.hidden = !document.querySelector(selector);
    if (!host.isConnected) document.body.append(host);
  }
  // ChatGPT switches between chats without a full page reload.
  let pending = false;
  new MutationObserver(() => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      update();
    });
  }).observe(document.body, { childList: true, subtree: true });
  update();
  function readable(node) {
    return (
      node.getClientRects().length > 0 &&
      !node.closest(
        '[hidden],[inert],[aria-hidden="true"],nav,aside,form,[contenteditable="true"]',
      ) &&
      getComputedStyle(node).visibility === "visible"
    );
  }
  function capture() {
    return Array.from(document.querySelectorAll(selector))
      .filter(readable)
      .map((node) => {
        const assistant = node.dataset.messageAuthorRole === "assistant";
        const parts = Array.from(
          node.querySelectorAll(
            assistant ? ".markdown" : ".whitespace-pre-wrap",
          ),
        );
        const text = (parts.length ? parts : [node])
          .filter(readable)
          // biome-ignore lint/performance/useDomNodeTextContent: Read rendered text only.
          .map((p) => p.innerText.trim())
          .filter(Boolean)
          .join("\n\n");
        return text ? (assistant ? "Assistant: " : "User: ") + text : "";
      })
      .filter(Boolean)
      .join("\n\n");
  }
  let timer;
  function report(message) {
    clearTimeout(timer);
    status.textContent = message;
    timer = setTimeout(() => {
      status.textContent = "";
    }, 6500);
  }
  button.addEventListener("click", async (event) => {
    if (!event.isTrusted || button.disabled) return;
    if (document.querySelector('[data-testid="stop-button"]'))
      return report("Wait until ChatGPT finishes answering, then try again.");
    const text = capture();
    if (!text)
      return report(
        "No visible messages found. Open a conversation and try again.",
      );
    if (text.length > 90000)
      return report(
        "This chat exceeds 90,000 characters. Import a shorter passage in Recall.",
      );
    const title = document.title
      .replace(/^ChatGPT\s*[-–—]\s*|\s*[-–—]\s*ChatGPT$/gi, "")
      .trim()
      .slice(0, 140);
    button.disabled = true;
    try {
      const result = await api.runtime.sendMessage({
        type: "import",
        text,
        title: title === "ChatGPT" ? "" : title,
      });
      if (!result?.ok) throw Error();
      report("Opened Recall. Check the new tab for drafts.");
    } catch {
      report(
        "Couldn’t open Recall. Reload this page and check your extension permissions.",
      );
    } finally {
      setTimeout(() => {
        button.disabled = false;
      }, 1200);
    }
  });
})();
