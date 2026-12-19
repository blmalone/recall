(() => {
  const origin = "RECALL_ORIGIN";
  if (window.top !== window || location.origin !== origin) return;
  const id = /^#import\/extension\/([a-f0-9-]{36})$/.exec(location.hash)?.[1];
  if (!id) return;
  const api = globalThis.browser ?? globalThis.chrome;
  async function ready(event) {
    if (
      event.origin !== origin ||
      event.source !== window ||
      event.data?.type !== "recall:ready" ||
      event.data.id !== id
    )
      return;
    window.removeEventListener("message", ready);
    let payload = null;
    try {
      payload = await api.runtime.sendMessage({ type: "take", id });
    } catch {
      /* The temporary handoff expired. */
    }
    window.postMessage({ type: "recall:import", id, payload }, origin);
  }
  window.addEventListener("message", ready);
})();
