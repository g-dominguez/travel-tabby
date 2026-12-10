// Travel Tabby's service worker exists only so browsers will offer to install the app.
//
// It has no "fetch" listener, so it never sees a single request: every page, script and
// API call goes straight to the network as if it weren't here. Nothing is cached, nothing
// works offline, and Travelers always see live data.

self.addEventListener("install", () => {
  // Take over from an older version straight away instead of waiting for every tab to close.
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});
