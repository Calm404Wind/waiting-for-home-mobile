const CACHE_PREFIX = 'waiting-for-home-mobile-';
const APP_CACHE = `${CACHE_PREFIX}v43.3-r2`;
const ASSET_QUERY = 'v=43.3&rev=2';
// Let the access gateway handle every navigation and resource on test tunnels.
// A cached shell can hide the login page when the group session expires.
const isTestTunnel = ['.trycloudflare.com', '.app.lhr.life', '.srv.us', '.devtunnels.ms']
  .some(suffix => self.location.hostname.endsWith(suffix));

// Only precache the minimal initial boot shell during SW install.
const SHELL = [
  '/',
  '/manifest.webmanifest',
  '/static/app.css',
  '/static/motion.css',
  '/static/motion.js',
  '/static/dom.js',
  '/static/icons.js',
  '/static/mobile.js',
  '/static/account.js',
  '/static/learn.js',
  '/static/icon-192.png',
  '/static/icon-512.png',
  '/static/icon-maskable-512.png',
];

// On-demand feature modules, extracted CSS, and map assets are cached lazily when visited.
const LAZY_ASSETS = [
  '/static/account.css',
  '/static/actions.css',
  '/static/swipe.css',
  '/static/insights.css',
  '/static/profile.css',
  '/static/swipe.js',
  '/static/insights.js',
  '/static/flow-paths.js',
  '/static/scatter-viewport.js',
  '/static/profile.js',
  '/static/actions.js',
  '/static/qr.js',
  '/static/street-map.js',
  '/static/district-atlas.js',
  '/static/hk-district-land.js',
  '/static/hk-land.js',
  '/static/map-geography.js',
  '/static/map-regions.js',
  '/static/map.css',
  '/static/wait-labels.js',
  '/static/vendor/leaflet/leaflet.js',
  '/static/vendor/leaflet/leaflet.css',
];

const CACHEABLE = new Set([...SHELL, ...LAZY_ASSETS]);

function isCacheableStaticPath(pathname) {
  return CACHEABLE.has(pathname) || pathname.startsWith('/static/vendor/leaflet/images/');
}

self.addEventListener('install', event => {
  if (isTestTunnel) {
    event.waitUntil(self.skipWaiting());
    return;
  }
  const shell = SHELL.map(path => new Request(/\.(js|css)$/.test(path) ? `${path}?${ASSET_QUERY}` : path, {cache: 'reload'}));
  event.waitUntil(caches.open(APP_CACHE).then(cache => cache.addAll(shell)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && (isTestTunnel || key !== APP_CACHE))
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('message', event => {
  if (isTestTunnel || event.source?.type !== 'window' || event.origin !== self.location.origin ||
      event.data?.type !== 'cache-visited-static' || !Array.isArray(event.data.paths)) return;
  const visited = new Set(event.data.paths);
  // Intersect with this build's fixed public assets. Leaflet JS uses a bare vendor import.
  const paths = LAZY_ASSETS.map(path => path === '/static/vendor/leaflet/leaflet.js' ? path : `${path}?${ASSET_QUERY}`)
    .filter(path => visited.has(path));
  if (!paths.length) return;
  event.waitUntil(caches.open(APP_CACHE).then(cache => Promise.allSettled(paths.map(async path => {
    if (await cache.match(path)) return;
    const response = await fetch(path, {cache: 'force-cache', credentials: 'omit', mode: 'same-origin', redirect: 'error'});
    if (response.ok && /^(?:text\/css|(?:text|application)\/javascript)\b/i.test(response.headers.get('Content-Type') || '')) {
      await cache.put(path, response);
    }
  }))));
});

self.addEventListener('fetch', event => {
  if (isTestTunnel || event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate' && (url.searchParams.has('animal') || url.searchParams.has('resume'))) return;
  const shellUrl = url.pathname;
  if (!isCacheableStaticPath(shellUrl)) return;
  event.respondWith(fetch(event.request).then(async response => {
    if (response.ok) {
      const cache = await caches.open(APP_CACHE);
      await cache.put(event.request, response.clone());
    }
    return response;
  }).catch(async () => {
    const cache = await caches.open(APP_CACHE);
    return (await cache.match(event.request)) || Response.error();
  }));
});
