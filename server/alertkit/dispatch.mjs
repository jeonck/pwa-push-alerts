/**
 * alertkit/dispatch.mjs — Web Push 발송 단위 모듈 (Node 전용).
 * 앱 로직과 무관: VAPID 설정 → 구독 수집 → 암호화 발송 → 결과 반환.
 */
import crypto from 'node:crypto';
import webpush from 'web-push';

const MAX_PAYLOAD = 3800; // Web Push 한도(약 4KB)보다 약간 작게

/** VAPID 개인키(base64url)에서 공개키를 계산한다 → 비밀키 1개만 Secret으로 관리 가능 */
export function derivePublicKey(privateKeyB64u) {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(Buffer.from(privateKeyB64u, 'base64url'));
  return ecdh.getPublicKey().toString('base64url');
}

export function configureVapid({ subject, privateKey, publicKey }) {
  const pub = publicKey || derivePublicKey(privateKey);
  webpush.setVapidDetails(subject, pub, privateKey);
  return pub;
}

/** JSON 문자열(객체 1개 또는 배열) 여러 개를 합쳐 endpoint 기준으로 중복 제거 */
export function collectSubscriptions(...jsonStrings) {
  const map = new Map();
  for (const raw of jsonStrings) {
    if (!raw || !String(raw).trim()) continue;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      console.warn('[dispatch] 구독 JSON 파싱 실패 — 무시');
      continue;
    }
    for (const s of Array.isArray(parsed) ? parsed : [parsed]) {
      if (s?.endpoint && s?.keys?.p256dh && s?.keys?.auth) map.set(s.endpoint, s);
      else console.warn('[dispatch] 형식이 올바르지 않은 구독 — 무시');
    }
  }
  return [...map.values()];
}

export function payloadSize(obj) {
  return Buffer.byteLength(JSON.stringify(obj));
}

/** 한도를 넘으면 snapshot을 빼고 보낸다(클라이언트는 폴링으로 보완) */
export function fitPayload(payload) {
  if (payloadSize(payload) <= MAX_PAYLOAD) return payload;
  const { snapshot, ...rest } = payload;
  console.warn(`[dispatch] payload ${payloadSize(payload)}B > ${MAX_PAYLOAD}B — snapshot 제외`);
  return rest;
}

/**
 * @returns {Promise<{sent:number, failed:number, gone:string[], results:object[]}>}
 */
export async function sendToAll(subscriptions, payload, { ttl = 3600, urgency = 'normal', topic } = {}) {
  const body = JSON.stringify(fitPayload(payload));
  const results = await Promise.all(
    subscriptions.map(async (sub) => {
      try {
        const res = await webpush.sendNotification(sub, body, { TTL: ttl, urgency, ...(topic ? { topic } : {}) });
        return { endpoint: sub.endpoint, ok: true, status: res.statusCode };
      } catch (e) {
        return { endpoint: sub.endpoint, ok: false, status: e.statusCode ?? 0, gone: e.statusCode === 404 || e.statusCode === 410, message: e.body || e.message };
      }
    }),
  );
  return {
    sent: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    gone: results.filter((r) => r.gone).map((r) => r.endpoint),
    results,
  };
}
