'use strict';

// 温州案件检索 PWA Service Worker
const CACHE = 'case-collector-v1';
const SHELL = [
  '/', '/index.html', '/style.css', '/app.js',
  '/manifest.webmanifest',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // API 与 SSE 直接走网络，保证实时性
  if (url.pathname.startsWith('/api/')) return;

  e.respondWith(
    fetch(req).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
      return res;
    }).catch(() => caches.match(req).then((hit) => hit || caches.match('/index.html')))
  );
});

// 收到推送时显示通知
self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch (err) { data = { body: e.data ? e.data.text() : '' }; }
  const title = data.title || '温州案件 · 新数据';
  const options = {
    body: data.body || '采集到新的公开裁判文书',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: 'new-cases',
    data: { url: data.url || '/' }
  };
  e.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('message', (e) => {
  const d = e.data || {};
  if (d.type === 'notify') {
    e.waitUntil(self.registration.showNotification(d.title || '温州案件', {
      body: d.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: 'new-cases',
      data: { url: '/' }
    }));
  }
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if (c.url.includes(new URL(url, self.location.origin).pathname)) return c.focus();
    return self.clients.openWindow(url);
  }));
});
