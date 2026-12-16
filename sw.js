/* Offline cache. A delivery yard is exactly where the signal drops, so the app
   must open and work with no network at all once it has been visited once.

   Network first, so a fix reaches phones on their next open - but only for a
   few seconds. One bar of signal is worse than none: without the time limit a
   fetch that neither succeeds nor fails keeps the app on a blank screen until
   the browser gives up. */
const CACHE = 'bamboo-counter-v13';
const ASSETS = ['./', 'index.html', 'style.css', 'app.js', 'test.html', 'manifest.webmanifest', 'icon.svg'];
const NETWORK_MS = 3500;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* Only good, same-origin answers are kept, and only under their plain path:
   the self test loads app.js with a cache-busting query every run, and keeping
   each of those would grow the cache without end. */
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;

  const fromCache = () => caches.match(req, { ignoreSearch: true })
    .then(m => m || caches.match('index.html'))
    .then(m => m || Promise.reject(new Error('offline and not cached')));

  /* GitHub Pages lets browsers reuse a file for ten minutes without asking, which
     would hide a fix that is already live. Revalidating makes "network first"
     mean fresh. A page navigation keeps its own request: rebuilding it would
     turn a server redirect into an error. */
  const fresh = req.mode === 'navigate' ? fetch(req) : fetch(req.url, { cache: 'no-cache' });

  let stored = Promise.resolve();
  const net = fresh.then(r => {
    if (r.ok && !url.search) {
      const copy = r.clone();
      stored = caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
    }
    return r;
  });
  // keep the worker alive to finish storing even when the cache answered first
  e.waitUntil(net.then(() => stored, () => {}));

  e.respondWith(new Promise((resolve, reject) => {
    let settled = false;
    const fallback = () => {
      if (settled) return;
      settled = true;
      fromCache().then(resolve, () => net.then(resolve, reject));
    };
    const timer = setTimeout(fallback, NETWORK_MS);
    net.then(r => {
      clearTimeout(timer);
      if (!settled) { settled = true; resolve(r); }
    }, () => { clearTimeout(timer); fallback(); });
  }));
});
