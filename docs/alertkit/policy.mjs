/**
 * alertkit/policy.mjs — 알림 발송 정책(가드레일). 브라우저·Node 양쪽에서 동작(순수 함수).
 *
 * 규칙
 *  1) 같은 알림은 하루(영업일 기준) 1회만
 *  2) 야간(기본 22:00–07:00) 발송 금지
 *  3) 오탐 신고가 N회(기본 3) 쌓이면 해당 알림은 자동 중지(muted)
 *
 * 상태(state)는 JSON 직렬화 가능한 객체이며, 저장 위치는 호출자가 정한다.
 */

export const DEFAULT_POLICY = Object.freeze({
  quietStart: 22, // 22:00 이후
  quietEnd: 7, // 07:00 이전
  maxFalsePositives: 3,
});

export const REASONS_KO = Object.freeze({
  'quiet-hours': '야간(22:00–07:00) 발송 금지',
  'already-sent': '오늘 이미 발송됨(하루 1회)',
  muted: '오탐 누적으로 자동 중지',
  'no-evidence': '근거 숫자가 없어 발송 안 함',
  'not-triggered': '발동 조건 미충족',
});

export function emptyAlertState() {
  return { lastSentDate: null, falsePositives: 0, muted: false };
}

/** t: 0–24 사이 실수(시각). 예) 22.5 = 22:30 */
export function isQuietHours(t, policy = DEFAULT_POLICY) {
  const { quietStart: s, quietEnd: e } = policy;
  return s > e ? t >= s || t < e : t >= s && t < e;
}

/** 발송 허용 여부. 우선순위: 자동 중지 → 야간 → 하루 1회 */
export function gate({ alertId, state, date, time, policy = DEFAULT_POLICY }) {
  const s = state?.alerts?.[alertId] ?? emptyAlertState();
  if (s.muted) return { allow: false, reason: 'muted' };
  if (isQuietHours(time, policy)) return { allow: false, reason: 'quiet-hours' };
  if (s.lastSentDate === date) return { allow: false, reason: 'already-sent' };
  return { allow: true };
}

function slot(state, alertId) {
  state.alerts ??= {};
  state.alerts[alertId] ??= emptyAlertState();
  return state.alerts[alertId];
}

export function markSent(state, alertId, date) {
  slot(state, alertId).lastSentDate = date;
  return state;
}

/** 오탐 1건 기록. 한도에 도달하면 muted=true */
export function recordFalsePositive(state, alertId, policy = DEFAULT_POLICY) {
  const s = slot(state, alertId);
  s.falsePositives += 1;
  if (s.falsePositives >= policy.maxFalsePositives) s.muted = true;
  return { falsePositives: s.falsePositives, muted: s.muted };
}

export function unmute(state, alertId) {
  const s = slot(state, alertId);
  s.muted = false;
  s.falsePositives = 0;
  return state;
}

/** 데모용: 오늘 발송 기록만 지워서 같은 알림을 다시 시험할 수 있게 한다(오탐·중지 상태는 유지). */
export function resetToday(state, date) {
  for (const s of Object.values(state.alerts ?? {})) {
    if (s.lastSentDate === date) s.lastSentDate = null;
  }
  return state;
}
