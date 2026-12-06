#!/usr/bin/env node
/**
 * server/run.mjs — GitHub Actions(트리거 서버)에서 실행되는 진입점.
 *
 * 환경변수
 *   ACTION        evaluate | test | feedback_fp | unmute | reset_today | init   (기본 evaluate)
 *   SCENARIO      rainy_slow | hot_menu | closing_day | normal                  (기본 normal)
 *   SIM_TIME      "HH:MM" 사업장 현지 시각 시뮬레이션 (비우면 시나리오 기본 시각)
 *   SIM_DATE      "YYYY-MM-DD" (비우면 사업장 현지 오늘)
 *   REAL_TIME=1   SIM_TIME 대신 실제 현재 시각 사용 (cron 운영용)
 *   ALERT_ID      feedback_fp / unmute 대상
 *   SUBSCRIPTION  단일 구독 JSON (workflow_dispatch 입력)
 *   PUSH_SUBSCRIPTIONS  구독 JSON 배열(Secret)
 *   VAPID_PRIVATE_KEY (필수, Secret) / VAPID_PUBLIC_KEY / VAPID_SUBJECT
 *   DRY_RUN=1     파일만 갱신하고 푸시는 보내지 않음
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configureVapid, collectSubscriptions, sendToAll, derivePublicKey } from './alertkit/dispatch.mjs';
import { DEFAULT_POLICY, isQuietHours } from '../docs/alertkit/policy.mjs';
import { runEngine, emptyState, applyFeedback, applyUnmute, applyResetToday, rebuildSnapshot, compactSnapshot } from '../docs/app/engine.mjs';
import { SCENARIOS } from '../docs/app/scenario.mjs';
import { parseHM, hm } from '../docs/app/format.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.DATA_DIR || path.join(ROOT, 'docs', 'data');
const env = (k, d = '') => (process.env[k] ?? d).toString().trim();

const readJson = (f, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
  } catch {
    return fallback;
  }
};
const writeJson = (f, obj) => fs.writeFileSync(path.join(DATA, f), JSON.stringify(obj, null, 2) + '\n');

function localNow(tz) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date()).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: (+parts.hour % 24) + +parts.minute / 60 };
}

const action = env('ACTION', 'evaluate');
const dry = env('DRY_RUN') === '1';
const history = readJson('history.json');
if (!history) throw new Error('docs/data/history.json 이 없습니다. `npm run history` 로 생성하세요.');
const policy = DEFAULT_POLICY;

// ── 기준 시각/시나리오 ──────────────────────────────────────────────
const now = localNow(history.business.tz);
const prevSnap = readJson('snapshot.json');
const scenarioId = SCENARIOS[env('SCENARIO')] ? env('SCENARIO') : prevSnap?.asOf?.scenario ?? 'normal';
const date = env('SIM_DATE') || now.date;
let time;
if (env('REAL_TIME') === '1') time = now.time;
else if (/^\d{1,2}:\d{2}$/.test(env('SIM_TIME'))) time = parseHM(env('SIM_TIME'));
else time = SCENARIOS[scenarioId].defaultTime;
console.log(`[run] action=${action} scenario=${scenarioId} date=${date} time=${hm(time)} dry=${dry}`);

// ── VAPID / 구독자 ───────────────────────────────────────────────────
let publicKey = null;
let canSend = false;
if (env('VAPID_PRIVATE_KEY')) {
  publicKey = configureVapid({ subject: env('VAPID_SUBJECT', 'mailto:admin@example.com'), privateKey: env('VAPID_PRIVATE_KEY'), publicKey: env('VAPID_PUBLIC_KEY') });
  canSend = !dry;
} else {
  console.warn('[run] VAPID_PRIVATE_KEY 없음 → 푸시 발송 생략(상태/스냅샷만 갱신)');
}
const subs = collectSubscriptions(env('SUBSCRIPTION'), env('PUSH_SUBSCRIPTIONS'));
console.log(`[run] 구독자 ${subs.length}명`);
if (publicKey) writeJson('server.json', { vapidPublicKey: publicKey, updatedAt: new Date().toISOString() });

async function push(payload, opts) {
  if (!canSend || !subs.length) {
    console.log(`[push] 건너뜀 (canSend=${canSend}, 구독자=${subs.length}) — ${payload.title}`);
    return { sent: 0, failed: 0, gone: [], results: [] };
  }
  const r = await sendToAll(subs, payload, opts);
  console.log(`[push] "${payload.title}" 성공 ${r.sent} / 실패 ${r.failed}`);
  for (const x of r.results.filter((y) => !y.ok)) console.warn(`  ✗ ${x.status} ${x.endpoint.slice(0, 60)}… ${x.message ?? ''}`);
  if (r.gone.length) console.warn(`  만료된 구독 ${r.gone.length}개 — Secret/입력에서 제거하세요.`);
  return r;
}

// ── 액션 ────────────────────────────────────────────────────────────
let state = readJson('state.json') ?? emptyState();
let snapshot;

if (action === 'evaluate' || action === 'init') {
  const res = runEngine({ history, state, scenarioId, date, time, policy });
  state = res.state;
  snapshot = res.snapshot;
  for (const [id, e] of Object.entries(res.evals)) console.log(`[eval] ${id}: ${e.status}${e.reasonKo ? ` — ${e.reasonKo}` : ''}`);
  if (action === 'evaluate') {
    for (const alert of res.fired) {
      const payload = {
        v: 1,
        type: 'alert',
        id: alert.id,
        alertId: alert.alertId,
        title: alert.title,
        body: alert.message,
        evidence: alert.evidence,
        action: alert.action,
        ts: alert.ts,
        snapshot: compactSnapshot(snapshot),
      };
      alert.delivered = await push(payload, { topic: alert.alertId, urgency: 'high' }).then((r) => ({ sent: r.sent, failed: r.failed }));
      // feed 항목에도 발송 결과 반영
      const f = state.feed.find((x) => x.id === alert.id);
      if (f) f.delivered = alert.delivered;
    }
    snapshot.feed = state.feed;
  }
} else if (action === 'test') {
  const res = runEngine({ history, state, scenarioId, date, time, policy });
  snapshot = res.snapshot; // 평가 결과로 state를 바꾸지 않는다
  if (isQuietHours(time, policy)) {
    console.log('[test] 야간 시간대 — 테스트 푸시도 발송하지 않음');
  } else {
    await push({ v: 1, type: 'test', id: `test-${Date.now()}`, alertId: 'test', title: '알림 연결 테스트', body: 'GitHub Actions 서버에서 보낸 푸시가 도착했어요.', evidence: [`발송 시각 ${new Date().toISOString()}`], ts: new Date().toISOString() }, { ttl: 300 });
  }
} else if (action === 'feedback_fp' || action === 'unmute' || action === 'reset_today') {
  const alertId = env('ALERT_ID');
  let note = null;
  if (action === 'feedback_fp') {
    const r = applyFeedback(state, alertId, policy);
    state = r.state;
    note = r.muted ? { title: '알림 자동 중지', body: `오탐이 ${r.falsePositives}회 쌓여 이 알림을 멈췄어요. 대시보드에서 다시 켤 수 있어요.` } : { title: '오탐 기록', body: `오탐 ${r.falsePositives}/${policy.maxFalsePositives}회. ${policy.maxFalsePositives}회가 되면 이 알림은 자동으로 멈춰요.` };
    console.log(`[feedback] ${alertId}: 오탐 ${r.falsePositives}/${policy.maxFalsePositives} muted=${r.muted}`);
  } else if (action === 'unmute') {
    state = applyUnmute(state, alertId);
  } else {
    state = applyResetToday(state, date);
  }
  const asOf = prevSnap?.asOf ?? { date, time: hm(time), scenario: scenarioId };
  snapshot = rebuildSnapshot({ history, state, asOf, policy });
  if (note && !isQuietHours(time, policy)) {
    await push({ v: 1, type: 'info', id: `fb-${Date.now()}`, alertId, title: note.title, body: note.body, ts: new Date().toISOString(), snapshot: compactSnapshot(snapshot) }, { ttl: 600 });
  }
} else {
  throw new Error(`알 수 없는 ACTION: ${action}`);
}

snapshot.lastRun = { action, at: new Date().toISOString(), subscribers: subs.length, pushed: canSend };
fs.mkdirSync(DATA, { recursive: true });
writeJson('state.json', state);
writeJson('snapshot.json', snapshot);
console.log('[run] 완료 — state.json, snapshot.json 갱신');
