const CACHE = "kioku-v1";
self.addEventListener("install", (e) => { self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(["./", "./index.html"]).catch(() => {}))); });
self.addEventListener("activate", (e) => e.waitUntil(
  caches.keys().then((k) => Promise.all(k.filter((x) => x !== CACHE).map((x) => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== self.location.origin) return;
  e.respondWith(fetch(e.request).then((r) => { const c = r.clone();
    caches.open(CACHE).then((x) => x.put(e.request, c)).catch(() => {}); return r; })
    .catch(() => caches.match(e.request).then((r) => r || caches.match("./index.html"))));
});
self.addEventListener("message", (e) => {
  const d = e.data || {};
  if (d.type === "notify") self.registration.showNotification(d.title || "記憶図書館",
    { body: d.body || "", icon: "./icon-192.png", badge: "./icon-192.png", tag: "kioku", renotify: true, silent: !!d.silent });
});
self.addEventListener("notificationclick", (e) => { e.notification.close();
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((l) => {
    for (const c of l) if ("focus" in c) return c.focus(); return clients.openWindow("./"); })); });
