// 앱 Service Worker: alertkit 푸시 핸들러 + 앱 셸 캐시(오프라인에서도 열림)
importScripts('./alertkit/push-sw.js');
self.alertkit.install({ icon: './icons/icon-192.png', badge: './icons/badge.png', openUrl: './' });

const CACHE = 'alerts-shell-v1';
const SHELL = ['./', './index.html', './styles.css', './app.js', './manifest.webmanifest', './icons/icon-192.png', './alertkit/push-client.js', './alertkit/policy.mjs', './app/engine.mjs', './app/rules.mjs', './app/scenario.mjs', './app/format.mjs'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map((u) => c.add(u)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/data/')) {
    // 데이터는 항상 최신 우선, 오프라인이면 마지막 캐시
    e.respondWith(fetch(req).then((r) => { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(req, cp)); return r; }).catch(() => caches.match(req)));
    return;
  }
  // 앱 셸: 캐시 즉시 응답 + 백그라운드 갱신
  e.respondWith(caches.match(req).then((hit) => {
    const net = fetch(req).then((r) => { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(req, cp)); return r; }).catch(() => hit);
    return hit || net;
  }));
});
