/**
 * alertkit/push-sw.js — Service Worker용 푸시 핸들러 (classic script, importScripts 로 로드)
 *
 *   importScripts('./alertkit/push-sw.js');
 *   self.alertkit.install({ icon: './icons/icon-192.png', badge: './icons/badge.png', openUrl: './' });
 *
 * 동작
 *  - push        : payload(JSON)를 알림으로 표시 + 열려 있는 모든 창에 postMessage (실시간 대시보드 갱신)
 *  - click       : 앱 창을 포커스(없으면 열기) + { type:'alertkit:click', alertId, action } 전달
 *  - subchange   : 구독 갱신 필요를 창에 알림
 *
 * payload 규약 (서버 dispatch.mjs 와 동일)
 *  { v:1, type:'alert'|'info'|'test', id, alertId, title, body, evidence?:string[], action?:{label,detail}, ts, snapshot? }
 */
(function () {
  'use strict';

  function install(opts) {
    const o = Object.assign({ icon: './icons/icon-192.png', badge: './icons/badge.png', openUrl: './', actions: true }, opts || {});

    async function broadcast(message) {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const w of wins) w.postMessage(message);
      return wins;
    }

    self.addEventListener('push', (event) => {
      let p = {};
      try {
        p = event.data ? event.data.json() : {};
      } catch (e) {
        p = { title: '알림', body: event.data ? event.data.text() : '' };
      }
      const title = p.title || '알림';
      const lines = [p.body];
      if (p.evidence && p.evidence.length) lines.push('근거 · ' + p.evidence.slice(0, 3).join(' · '));
      const isAlert = p.type === 'alert';

      event.waitUntil(
        (async () => {
          await broadcast({ type: 'alertkit:push', payload: p });
          await self.registration.showNotification(title, {
            body: lines.filter(Boolean).join('\n'),
            icon: o.icon,
            badge: o.badge,
            tag: p.alertId || p.id || 'alertkit', // 같은 종류는 한 칸으로 합쳐 알림 피로를 줄인다
            renotify: true,
            timestamp: p.ts ? Date.parse(p.ts) : Date.now(),
            data: { alertId: p.alertId, id: p.id, url: o.openUrl },
            actions: o.actions && isAlert ? [{ action: 'open', title: '열기' }, { action: 'fp', title: '오탐이에요' }] : [],
          });
        })(),
      );
    });

    self.addEventListener('notificationclick', (event) => {
      event.notification.close();
      const d = event.notification.data || {};
      const act = event.action || 'open';
      event.waitUntil(
        (async () => {
          const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
          const msg = { type: 'alertkit:click', alertId: d.alertId, id: d.id, action: act };
          if (wins.length) {
            const w = wins.find((x) => x.visibilityState === 'visible') || wins[0];
            await w.focus();
            w.postMessage(msg);
            return;
          }
          const q = '?alert=' + encodeURIComponent(d.alertId || '') + (act === 'fp' ? '&fp=1' : '');
          await self.clients.openWindow((d.url || o.openUrl) + q);
        })(),
      );
    });

    self.addEventListener('pushsubscriptionchange', (event) => {
      event.waitUntil(broadcast({ type: 'alertkit:resubscribe' }));
    });
  }

  self.alertkit = { install: install };
})();
