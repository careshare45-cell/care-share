const CACHE = "careshare-v5";
const ASSETS = ["./", "./index.html", "./style.css", "./app.js", "./config.js", "./i18n.js", "./ads.js", "./ads-config.js", "./manifest.json", "./icon.svg", "./tilu.jpg", "./privacy.html"];
self.addEventListener("install", event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS))));
self.addEventListener("activate", event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))));
self.addEventListener("fetch", event => { if (event.request.method === "GET" && new URL(event.request.url).origin === self.location.origin) event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request))); });
