// Never cache study content, authenticated responses or private imports.
self.addEventListener("install", (event) =>
  event.waitUntil(self.skipWaiting()),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);
self.addEventListener("fetch", (event) => {
  if (event.request.mode === "navigate")
    event.respondWith(
      fetch(event.request).catch(
        () =>
          new Response("Recall needs a connection. Reconnect and reload.", {
            headers: { "Content-Type": "text/plain" },
          }),
      ),
    );
});
