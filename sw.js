// Makes the site installable as an app. Pages come from the network; only the shell is kept for offline start.
const SHELL = "nyk-shell-v1";
self.addEventListener("install", e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(["/", "/index.html", "/manifest.webmanifest", "/icon-192.png"]))));
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});
