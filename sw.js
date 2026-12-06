'use strict';
const APP_VERSION = '7cba58fa92ce94c21451';
const CACHE = 'exposure-offline-v2';
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.add('/offline.html')).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('exposure-offline-') && key !== CACHE).map(key => caches.delete(key)))).then(async()=>{
    await self.clients.claim();
    for(const client of await self.clients.matchAll({type:'window'}))client.postMessage({type:'exposure-update-ready',version:APP_VERSION});
  }));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  // API responses and portfolio information are never stored in the offline cache.
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/') || event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request,{cache:'no-store'}).catch(() => caches.match('/offline.html').then(page => page || new Response('請連上網路後重新開啟 exposure-manager。', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }))));
});
