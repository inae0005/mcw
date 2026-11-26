const CACHE = 'connection-shell-v14';
const SHELL = ['./', './styles.css', './workbench.css', './app.js', './identity.js', './display.js', './folders.js', './input.js', './terminals.js', './workbench.js', './drafts.js', './preview.js', './vendor/editor.js', './vendor/preview.js', './vendor/pdf.mjs', './vendor/pdf.worker.mjs', './vendor/katex.min.css', './vendor/xterm.js', './vendor/xterm.css', './icon.svg', './icon-192.png', './icon-512.png', './manifest.webmanifest'];
SHELL.push('./icons.js','./ansi.js');
self.addEventListener('install', event => { event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', event => { event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('connection-shell-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== location.origin || event.request.method !== 'GET' || url.pathname.startsWith('/api/') || url.pathname === '/ws') return;
  event.respondWith(fetch(event.request).then(response => { if (response.ok) { const copy = response.clone(); caches.open(CACHE).then(cache => cache.put(event.request, copy)); } return response; }).catch(() => caches.match(event.request)));
});
