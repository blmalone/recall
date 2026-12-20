// No history endpoints, login tokens or background crawling. Read the visible
// text only in response to the button pressed in the current top-level page.
(() => {
  if (window.top !== window || location.origin !== "https://chatgpt.com")
    return;
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = `
 :host{position:fixed;top:calc(65px + env(safe-area-inset-top));right:16px;z-index:2147483646;display:block;color-scheme:light dark}
 :host([hidden]){display:none}
 button,output{font:500 14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
 button{display:flex;align-items:center;gap:8px;min-height:42px;background:#263fa9;color:white;box-shadow:0 2px 7px #11295b29;border:1px solid #ffffff3b;border-radius:4px;padding:9px 14px;cursor:pointer;margin-left:auto}
 button:hover{background:#1e3180}
 button:focus-visible{outline:3px solid #8db9ff}
 button:disabled{cursor:wait}
 output{display:block;color:#24344b;background:white;padding:12px 14px;border:1px solid #dce3f1;box-shadow:0 3px 12px #11295b16;border-radius:4px;margin-top:8px;max-width:min(280px,75vw)}
 output:empty{display:none}
 @media(prefers-color-scheme:dark){output{color:#eff4ff;background:#202632;border-color:#394055}}
 @media(max-width:650px){:host{top:calc(55px + env(safe-area-inset-top));right:10px}button{font-size:13px;min-height:44px}}
 `;
  const destination = new URL("RECALL_ORIGIN").host;
  const button = document.createElement("button");
  button.type = "button";
  button.title = `Send loaded messages to ${destination} and OpenAI for study questions. Recall keeps only the title and short excerpts.`;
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
  const label = document.createTextNode("Remember this");
  button.append(svg, label);
  // Preserve a highlighted passage when the button takes a mouse click.
  button.addEventListener("mousedown", (event) => event.preventDefault());
  document.addEventListener("selectionchange", () => {
    const selected = window.getSelection()?.isCollapsed === false;
    label.textContent = selected ? "Remember selection" : "Remember this";
    button.title = selected
      ? `Send only the highlighted passage to ${destination} and OpenAI for draft questions.`
      : `Send loaded messages to ${destination} and OpenAI for draft questions. Recall keeps the title and short excerpts.`;
  });
  const status = document.createElement("output");
  root.append(style, button, status);
  // ChatGPT renders some conversations as a virtualized list of turns.
  // Only include the user bubble and final answer, never intermediate activity.
  const userSelector =
    '[data-message-author-role="user"],[data-user-message-bubble="true"]';
  const selector = [
    userSelector,
    '[data-message-author-role="assistant"]',
    "[data-final-response] [data-response-body]",
    '[data-turn-response="answer"] [data-response-body]',
  ].join(",");
  function update() {
    host.hidden = !(
      /\/c\/[^/]+/.test(location.pathname) || document.querySelector(selector)
    );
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
    if (
      node.closest(
        '[hidden],[inert],[aria-hidden="true"],nav,aside,form,dialog,[role="dialog"],[role="navigation"],[contenteditable="true"],[data-message-author-role="tool"]',
      )
    )
      return false;
    const style = getComputedStyle(node);
    // Wrappers with display:contents have no layout box of their own.
    return (
      style.visibility === "visible" &&
      (node.getClientRects().length > 0 ||
        (style.display === "contents" &&
          Array.from(node.children).some(readable)))
    );
  }

  function messages() {
    return Array.from(document.querySelectorAll(selector)).filter(
      (node) => !node.parentElement?.closest(selector) && readable(node),
    );
  }

  function capture() {
    return messages()
      .map((node) => {
        const user = node.matches(userSelector);
        const content = user
          ? ".whitespace-pre-wrap"
          : "[data-dil-response],.markdown";
        const parts = Array.from(node.querySelectorAll(content)).filter(
          (part) => !part.parentElement?.closest(content) && readable(part),
        );
        const text = (parts.length ? parts : [node])
          // biome-ignore lint/performance/useDomNodeTextContent: Read rendered text only.
          .map((part) => part.innerText.trim())
          .filter(Boolean)
          .join("\n\n");
        return text ? (user ? "User: " : "Assistant: ") + text : "";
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
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message.type !== "reveal") return;
    const count = messages().length;
    host.hidden = false;
    button.focus({ preventScroll: true });
    report(
      count
        ? `${count} loaded messages. Click Remember this to send this chat to ${destination} and OpenAI.`
        : "Open a conversation on chatgpt.com and wait for messages to finish loading.",
    );
    respond({ ok: true });
  });
  button.addEventListener("click", async (event) => {
    if (!event.isTrusted || button.disabled) return;
    if (!chrome.runtime?.id)
      return report(
        "This button is out of date. Refresh this ChatGPT tab and try again.",
      );
    if (document.querySelector('[data-testid="stop-button"]'))
      return report("Wait until ChatGPT finishes answering, then try again.");
    const selection = window.getSelection();
    const selected = selection && !selection.isCollapsed;
    if (
      selected &&
      !messages().some(
        (node) =>
          node.contains(selection.anchorNode) &&
          node.contains(selection.focusNode),
      )
    )
      return report(
        "Highlight text within one message, or clear your selection for the full conversation.",
      );
    const text = selected ? selection.toString().trim() : capture();
    if (!text)
      return report(
        "No visible messages found. Open a conversation and try again.",
      );
    if (text.length > 90000)
      return report(
        "This chat exceeds 90,000 characters. Highlight a shorter passage and try again.",
      );
    const title = document.title
      .replace(/^ChatGPT\s*[-–—]\s*|\s*[-–—]\s*ChatGPT$/gi, "")
      .trim()
      .slice(0, 140);
    button.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({
        type: "import",
        text,
        title: title === "ChatGPT" ? "" : title,
      });
      if (!result?.ok) throw Error();
      report("Opened Recall. Check the new tab for drafts.");
    } catch {
      report(
        "Refresh this ChatGPT tab and try again. If the problem continues, check that only one Recall extension is enabled.",
      );
    } finally {
      setTimeout(() => {
        button.disabled = false;
      }, 1200);
    }
  });
})();
