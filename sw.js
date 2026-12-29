/**
 * LyricWave Service Worker (PWA Offline & Shell Caching)
 */

const CACHE_NAME = 'lyricwave-v42';
const STATIC_ASSETS = [
  './',
  './index.html',
  './privacy.html',
  './styles.css',
  './config.js',
  './auth.js',
  './types.js',
  './engine.js',
  './lyrics.js',
  './reel.js',
  './translate.js',
  './audio-reactive.js',
  './visuals.js',
  './kinetic.js',
  './card.js',
  './db.js',
  './musicbrainz.js',
  './library.js',
  './library-view.js',
  './openverse.js',
  './user-lyrics.js',
  './queue.js',
  './playlists.js',
  './backup.js',
  './mic.js',
  './shazam-core.js',
  './search.js',
  './song-match.js',
  './youtube-lyrics.js',
  './visualizers.js',
  './song-visuals.js',
  './android-app.js',
  './butterchurn.min.js',
  './butterchurn-presets.js',
  './translation.js',
  './mini-window.js',
  './lyric-video.js',
  './mp4.js',
  './lastfm.js',
  './spotify-source.js',
  './phone-source.js',
  './app.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/visualizers.jpg',
  './icons/grain.png',
  './icons/lumen.woff2'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  // Only handle GET requests; never intercept or cache POST/PUT/DELETE
  if (event.request.method !== 'GET') {
    return;
  }

  const url = new URL(event.request.url);

  // Only the app's own files. Everything else (artwork, fonts, audio, lyrics APIs) goes straight to
  // the network: a request re-sent from here falls under this worker's connect-src policy, which
  // blocked cover art for returning visitors.
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  event.respondWith(appFile(event.request));
});

const NETWORK_WAIT_MS = 3000;

/**
 * Network first, so every page load gets files from one deploy instead of a mix of old and new.
 * Falls back to the cached copy when offline, or when the network takes too long.
 */
async function appFile(request) {
  const cache = await caches.open(CACHE_NAME);
  const fromCache = async () => (await cache.match(request, { ignoreSearch: request.mode === 'navigate' }))
    || (request.mode === 'navigate' ? cache.match('./index.html') : undefined);

  const network = fetch(request).then((res) => {
    if (res.ok && res.type === 'basic') cache.put(request, res.clone()).catch(() => {});
    return res;
  });
  network.catch(() => {}); // handled below; avoids an unhandled rejection after a timeout

  const slow = new Promise((resolve) => setTimeout(resolve, NETWORK_WAIT_MS, null));
  try {
    const first = await Promise.race([network, slow]);
    if (first) return first;
    return (await fromCache()) || (await network);
  } catch {
    return (await fromCache()) || new Response('You are offline.', { status: 503, headers: { 'Content-Type': 'text/plain' } });
  }
}
