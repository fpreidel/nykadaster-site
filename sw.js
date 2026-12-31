// Makes the site installable as an app, and keeps it from opening blank. On 2026-12-13 the host answered "200 OK" with
// empty files and the app window stayed white. So: the page and the map shapes come from the network, but an answer that is
// empty or cut off is not accepted. It is asked for once more past every cache; then the last good copy on this machine is used.
const SHELL = "nyk-shell-v2";
const page = "/index.html";
const whole = async (r, html) => { if (!r || !r.ok) return false; const t = await r.clone().text(); return html ? t.includes("</html>") : t.trim().length > 0; };
async function fresh(url, html) {
  // The first try used to be a bare fetch(url), with no cache option - the browser's own HTTP cache could
  // answer it without ever reaching the network, so a stale-but-complete old page passed whole() and got
  // served and re-cached forever (Frans 2026-12-17, then again 2026-12-21: "nothing changed" after a real
  // fix had gone live). no-store on both tries is what the top comment already claimed this did.
  const ask = [() => fetch(url, {cache: "no-store"}), () => fetch(url + (url.includes("?") ? "&" : "?") + "again=" + Date.now(), {cache: "reload"})];
  for (const go of ask) { try { const r = await go(); if (await whole(r, html)) return r; if (r.status === 404) return r; } catch (e) { /* no connection: try again, then the kept copy */ } }
  return null;
}
async function serve(url, key, html) {
  const r = await fresh(url, html), c = await caches.open(SHELL);
  if (r) { if (r.ok) await c.put(key, r.clone()); return r; }
  return (await c.match(key)) || new Response("<!doctype html><meta name=viewport content='width=device-width'><title>New York Kadaster</title><body style='font:18px Helvetica,Arial;padding:40px;background:#0a0b0d;color:#e8ecef'>New York Kadaster could not be reached. <a style='color:#FFD400' href='/'>Try again</a></body></html>",
    {status: 503, headers: {"content-type": "text/html; charset=utf-8"}});
}
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(serve(page, page, true).catch(() => {})); });
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  if (e.request.mode === "navigate" && ["/", page, "/firm", "/accounting", "/staff", "/it"].includes(u.pathname)) e.respondWith(serve(u.pathname + u.search, page, true));
  else if (u.pathname.startsWith("/geo/")) e.respondWith(serve(u.pathname, u.pathname, false));
});
