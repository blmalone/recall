// A short-lived, single-use handoff. Nothing is written to extension storage.
const destination = "RECALL_ORIGIN";
const pending = new Map();
async function openRecall(payload) {
  const id = crypto.randomUUID();
  const tab = chrome.tabs.create({
    url: destination + "/#import/extension/" + id,
    active: true,
  });
  pending.set(id, { payload, expires: Date.now() + 60000, tab });
  setTimeout(() => pending.delete(id), 60000);
  try {
    await tab;
  } catch (error) {
    pending.delete(id);
    throw error;
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!sender.url || sender.frameId > 0) return false;
  const origin = new URL(sender.url).origin;
  if (message.type === "import" && origin === "https://chatgpt.com") {
    if (
      typeof message.text !== "string" ||
      !message.text.trim() ||
      message.text.length > 90000 ||
      typeof message.title !== "string" ||
      message.title.length > 140
    )
      return false;
    openRecall({ kind: "chat", title: message.title, text: message.text }).then(
      () => respond({ ok: true }),
      () => respond({ ok: false }),
    );
    return true;
  }
  if (message.type === "take" && origin === destination) {
    const entry = pending.get(message.id);
    if (!entry || entry.expires <= Date.now()) {
      respond(null);
      return false;
    }
    entry.tab.then(
      (tab) => {
        if (tab.id !== sender.tab?.id || !pending.delete(message.id)) {
          respond(null);
          return;
        }
        respond(entry.payload);
      },
      () => respond(null),
    );
    return true;
  }
  return false;
});

// Chrome grants temporary access to this tab on a deliberate user click.
// Page imports always stop at a preview before the server receives any text.
async function importTab(tab) {
  if (tab.id === undefined) return;
  const origin = tab.url && new URL(tab.url).origin;
  if (origin === "https://chatgpt.com") {
    try {
      await chrome.tabs.sendMessage(tab.id, { type: "reveal" }, { frameId: 0 });
    } catch {
      await openRecall({ kind: "page", error: "reload" });
    }
    return;
  }
  if (origin === destination) {
    await chrome.tabs.create({ url: destination + "/#import" });
    return;
  }
  let page;
  if (tab.url && /^https?:/.test(tab.url)) {
    try {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["page.js"],
      });
      page = result?.result;
    } catch {
      // Chrome blocks access to internal pages, the Web Store and some viewers.
    }
  }
  await openRecall(page || { kind: "page", error: "restricted" });
}
chrome.action.onClicked.addListener(importTab);
