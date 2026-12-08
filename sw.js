// The service worker: lets Stepwise be installed and played offline.
//
// Network first, always: every request goes to the server (revalidated, so a
// deploy shows up at once, not after the host's cache runs out) and the copy
// kept here is only used when the network is not there. So nothing here can
// leave a player on an old version, and there is no version number to bump.
//
// SHELL is fetched on install so the game works offline from the first visit.
// tests/pwa.test.js checks that it names every file the game loads.

const CACHE = 'stepwise';
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/style.css',
  'js/audio.js',
  'js/drills.js',
  'js/game.js',
  'js/ldtk.js',
  'js/levels.js',
  'js/main.js',
  'js/midi.js',
  'js/overworld.js',
  'js/piano.js',
  'js/pond.js',
  'js/practice.js',
  'js/progression.js',
  'js/spells.js',
  'js/pwa.js',
  'js/regions.js',
  'js/scene.js',
  'js/theory.js',
  'js/tune.js',
  'js/village.js',
  'js/world.js',
  'vendor/three/three.module.js',
  'vendor/three/three.core.js',
  'vendor/three/addons/loaders/GLTFLoader.js',
  'vendor/three/addons/utils/BufferGeometryUtils.js',
  'vendor/three/addons/utils/SkeletonUtils.js',
  'assets/bell.glb',
  'assets/crystal.glb',
  'assets/rocks.glb',
  'assets/tuner.glb',
  'assets/world/town.png',
  'assets/world/dungeon.png',
  'world/stepwise.ldtk',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL.map((path) => new Request(path, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  event.respondWith(fromNetwork(req));
});

async function fromNetwork(req) {
  const cache = await caches.open(CACHE);
  try {
    // 'no-cache' asks the server whether the file changed (a cheap 304 when it hasn't).
    // A page request cannot be copied with options, so it is asked for by its address.
    const res = await fetch(req.mode === 'navigate' ? new Request(req.url, { cache: 'no-cache' }) : new Request(req, { cache: 'no-cache' }));
    if (res.ok && res.type === 'basic') cache.put(req, res.clone());
    return res;
  } catch (err) {
    // Offline. A page address may carry ?level=… or ?all: the game is the same page.
    const kept = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
    if (kept) return kept;
    if (req.mode === 'navigate') {
      const page = await cache.match('index.html');
      if (page) return page;
    }
    throw err;
  }
}
