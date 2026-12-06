/**
 * alertkit/push-client.js — 브라우저용 Web Push 클라이언트 단위 모듈 (ES module, 의존성 없음)
 *
 *   import * as kit from './alertkit/push-client.js';
 *   const reg = await kit.registerSW('./sw.js');
 *   const sub = await kit.subscribe(reg, VAPID_PUBLIC_KEY);   // 권한 요청 + 구독 → JSON
 *   const off = kit.onMessage((m) => { if (m.type === 'alertkit:push') render(m.payload); });
 */

export const isSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const permission = () => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

/** iOS(16.4+)는 "홈 화면에 추가"한 PWA에서만 웹 푸시가 가능하다. */
export const needsInstallForPush = () => isIOS() && !isStandalone();

export function urlBase64ToUint8Array(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function registerSW(url = './sw.js', options = {}) {
  if (!('serviceWorker' in navigator)) throw new Error('이 브라우저는 Service Worker를 지원하지 않아요.');
  await navigator.serviceWorker.register(url, options);
  return navigator.serviceWorker.ready;
}

export async function getSubscription(reg) {
  const sub = await reg.pushManager.getSubscription();
  return sub ? sub.toJSON() : null;
}

/** 권한 요청(사용자 제스처 안에서 호출) → 구독 생성 → 구독 JSON 반환 */
export async function subscribe(reg, vapidPublicKey) {
  if (!vapidPublicKey) throw new Error('서버 공개키(VAPID)가 아직 없어요.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied' ? '알림 권한이 차단돼 있어요. 브라우저 설정에서 허용해 주세요.' : '알림 권한이 허용되지 않았어요.');
  const key = urlBase64ToUint8Array(vapidPublicKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    // 서버 키가 바뀌었다면 기존 구독은 무효 → 재구독
    const cur = sub.options?.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
    if (cur && (cur.length !== key.length || cur.some((v, i) => v !== key[i]))) {
      await sub.unsubscribe();
      sub = null;
    }
  }
  sub = sub || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
  return sub.toJSON();
}

export async function unsubscribe(reg) {
  const sub = await reg.pushManager.getSubscription();
  return sub ? sub.unsubscribe() : false;
}

/** Service Worker가 보내는 { type:'alertkit:*' } 메시지 구독. 해제 함수를 반환. */
export function onMessage(handler) {
  const fn = (e) => {
    if (e.data && typeof e.data.type === 'string' && e.data.type.startsWith('alertkit:')) handler(e.data);
  };
  navigator.serviceWorker.addEventListener('message', fn);
  return () => navigator.serviceWorker.removeEventListener('message', fn);
}

/** 푸시 없이 로컬에서 알림을 띄운다(브라우저 시뮬레이션용) */
export async function showLocal(reg, title, options = {}) {
  if (permission() !== 'granted') return false;
  await reg.showNotification(title, { icon: './icons/icon-192.png', badge: './icons/badge.png', ...options });
  return true;
}
