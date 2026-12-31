const BYPASSED_PATH_PREFIXES = ['/api', '/auth', '/mcp', '/login', '/logout'];

function isBypassedPath(pathname) {
  return BYPASSED_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (isBypassedPath(url.pathname)) return;

  // Non-caching pass-through handler: leave network handling to the browser so
  // real-time sync, OAuth, and D1 APIs are never intercepted or cached.
});
