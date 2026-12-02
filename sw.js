/* Dispensa · sovaracing — cache per uso offline della pagina. Alzare CACHE a ogni rilascio. */
var CACHE = "dispensa-v0.3-2";
var FILES = ["./", "index.html", "config.js", "js/core.js", "js/env-prova.js", "js/env-supa.js", "js/supabase.js", "manifest.webmanifest", "icons/icon-192.png"];
self.addEventListener("install", function (e) { e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); })); self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(caches.keys().then(function (k) { return Promise.all(k.filter(function (x) { return x !== CACHE; }).map(function (x) { return caches.delete(x); })); })); self.clients.claim(); });
self.addEventListener("fetch", function (e) {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(function (r) { var c = r.clone(); caches.open(CACHE).then(function (x) { x.put(e.request, c); }); return r; }).catch(function () { return caches.match(e.request); }));
});
