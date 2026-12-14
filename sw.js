/* Service worker: offline app shell plus a long-lived cache for the OCR engine.

   App files are served stale-while-revalidate, so a deploy reaches installed
   apps on the next launch without touching this file. Bump SHELL_CACHE only
   when the set of shell files changes or an update must land immediately:
   any byte change here reinstalls the worker and precaches a fresh shell. */

var SHELL_CACHE = "nutrientcolor-shell-v1";
var RUNTIME_CACHE = "nutrientcolor-runtime-v1";   // Tesseract.js worker and core from the CDN
var SHELL = [
  "./",
  "./index.html",
  "./app.js",
  "./ocr.js",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png",
  "./icon-maskable.png"
];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(SHELL_CACHE).then(function (c) {
      // Bypass the HTTP cache so a new worker never precaches stale files.
      return c.addAll(SHELL.map(function (url) { return new Request(url, { cache: "reload" }); }));
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function (e) {
  var keep = [SHELL_CACHE, RUNTIME_CACHE];
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (keep.indexOf(k) < 0) return caches.delete(k);
        return null;
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;

  var url = new URL(req.url);
  var sameOrigin = url.origin === location.origin;

  // App files: answer from the cache, and meanwhile fetch the latest version
  // to store for next time. A cache-only strategy would pin installed apps to
  // an old version until the cache name changed.
  if (sameOrigin) {
    e.respondWith(
      caches.open(SHELL_CACHE).then(function (c) {
        return c.match(req).then(function (hit) {
          var network = fetch(req).then(function (res) {
            if (res && res.ok) c.put(req, res.clone());
            return res;
          }).catch(function () {
            return hit || (req.mode === "navigate" ? c.match("./index.html") : null) ||
                   new Response("", { status: 504 });
          });
          return hit || network;
        });
      })
    );
    return;
  }

  // Third-party files (the OCR engine) are large and versioned by URL: cache first.
  e.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(RUNTIME_CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () {
        return new Response("", { status: 504 });
      });
    })
  );
});
