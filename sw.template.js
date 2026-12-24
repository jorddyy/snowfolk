// Filled in and written to dist/sw.js by pwa.ts.
const PREFIX = 'snowfolk-';
const CACHE = PREFIX + '%VERSION%';
const FILES = '%FILES%';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

// A new version waits until the game is closed, so a running game keeps the files it belongs to.
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      // Other sites on the same address may have caches too: only remove our own.
      .then((names) => Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  const own = () => caches.open(CACHE);
  if (request.mode === 'navigate') {
    // Online you always get the newest version; offline the saved one.
    e.respondWith(fetch(request).catch(async () => (await (await own()).match('./')) ?? Response.error()));
    return;
  }
  e.respondWith(own().then(async (c) => (await c.match(request)) ?? fetch(request)));
});
