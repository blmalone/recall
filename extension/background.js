// A short-lived, single-use handoff. Nothing is written to extension storage.
const destination = "RECALL_ORIGIN";
const pending = new Map();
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
    const id = crypto.randomUUID();
    const tab = chrome.tabs.create({
      url: destination + "/#import/extension/" + id,
      active: true,
    });
    pending.set(id, {
      text: message.text,
      title: message.title,
      expires: Date.now() + 60000,
      tab,
    });
    setTimeout(() => pending.delete(id), 60000);
    tab.then(
      () => respond({ ok: true }),
      () => {
        pending.delete(id);
        respond({ ok: false });
      },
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
        respond({ text: entry.text, title: entry.title });
      },
      () => respond(null),
    );
    return true;
  }
  return false;
});

// Clicking the pinned icon locates the page button. It never imports a chat.
chrome.action.onClicked.addListener(async (tab) => {
  if (tab.id === undefined) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "reveal" }, { frameId: 0 });
  } catch {
    await chrome.action.setTitle({
      tabId: tab.id,
      title: "Open or refresh a conversation on chatgpt.com",
    });
    await chrome.action.setBadgeText({ tabId: tab.id, text: "!" });
  }
});
