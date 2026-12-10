// Service worker do app (PWA): deixa o Radar instalável e abrindo mesmo com internet ruim.
// Telas e scripts: rede primeiro (sempre a versão nova) e, sem rede, a última cópia guardada.
// Dados da API (/api) nunca são guardados no aparelho.
const CACHE = 'radar-v122';
const BASICO = ['/', '/app.js', '/style.css', '/logo.svg', '/logo-govimport.png', '/manifest.webmanifest', '/icones/icone-192.png',
  '/vendor/bootstrap/css/bootstrap.min.css', '/vendor/bootstrap/js/bootstrap.bundle.min.js', '/vendor/bootstrap-icons/bootstrap-icons.min.css'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASICO)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return; // API: sempre direto na rede
  e.respondWith((async () => {
    try {
      const r = await fetch(e.request);
      if (r.ok && r.type === 'basic') { const copia = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copia)); }
      return r;
    } catch {
      const guardado = await caches.match(e.request, { ignoreSearch: url.pathname === '/' });
      return guardado || (e.request.mode === 'navigate' ? caches.match('/') : Response.error());
    }
  })());
});
