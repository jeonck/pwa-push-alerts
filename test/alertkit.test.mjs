import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gate, isQuietHours, markSent, recordFalsePositive, unmute, resetToday, DEFAULT_POLICY } from '../docs/alertkit/policy.mjs';
import { runEngine, emptyState, applyFeedback, compactSnapshot, expandSnapshot } from '../docs/app/engine.mjs';
import { payloadSize } from '../server/alertkit/dispatch.mjs';

const history = JSON.parse(fs.readFileSync(new URL('../docs/data/history.json', import.meta.url)));
const DATE = '2026-12-09'; // 수요일
const run = (state, scenarioId, time) => runEngine({ history, state, scenarioId, date: DATE, time });

test('야간(22:00–07:00) 경계', () => {
  assert.equal(isQuietHours(21.99), false);
  assert.equal(isQuietHours(22), true);
  assert.equal(isQuietHours(3), true);
  assert.equal(isQuietHours(6.99), true);
  assert.equal(isQuietHours(7), false);
});

test('같은 알림은 하루 1회', () => {
  const st = emptyState();
  assert.equal(gate({ alertId: 'sales_drop', state: st, date: DATE, time: 15 }).allow, true);
  markSent(st, 'sales_drop', DATE);
  assert.deepEqual(gate({ alertId: 'sales_drop', state: st, date: DATE, time: 16 }), { allow: false, reason: 'already-sent' });
  assert.equal(gate({ alertId: 'sales_drop', state: st, date: '2026-12-10', time: 15 }).allow, true);
  resetToday(st, DATE);
  assert.equal(gate({ alertId: 'sales_drop', state: st, date: DATE, time: 16 }).allow, true);
});

test('오탐 3회 → 자동 중지, 다시 켜면 초기화', () => {
  const st = emptyState();
  assert.equal(recordFalsePositive(st, 'stockout').muted, false);
  assert.equal(recordFalsePositive(st, 'stockout').muted, false);
  const r = recordFalsePositive(st, 'stockout');
  assert.deepEqual(r, { falsePositives: 3, muted: true });
  assert.deepEqual(gate({ alertId: 'stockout', state: st, date: DATE, time: 12 }), { allow: false, reason: 'muted' });
  unmute(st, 'stockout');
  assert.equal(gate({ alertId: 'stockout', state: st, date: DATE, time: 12 }).allow, true);
});

test('매출 급감: 비 오는 날 시나리오(오후 3시) 발송 + 근거 숫자', () => {
  const r = run(emptyState(), 'rainy_slow', 15);
  assert.equal(r.fired.length, 1);
  const a = r.fired[0];
  assert.equal(a.alertId, 'sales_drop');
  assert.match(a.message, /평소보다 \d+% 낮아요/);
  assert.match(a.message, /비 오는 날 패턴과 비슷해요/);
  assert.ok(a.evidence.length >= 3 && a.evidence.every((e) => /\d/.test(e)));
});

test('매출 급감: 오후 2시 이전에는 발동하지 않음', () => {
  const r = run(emptyState(), 'rainy_slow', 13.5);
  assert.equal(r.fired.length, 0);
  assert.equal(r.evals.sales_drop.status, 'not-triggered');
});

test('매출 급감: 평범한 하루는 발동하지 않음(30% 미만)', () => {
  assert.equal(run(emptyState(), 'normal', 15).fired.length, 0);
});

test('품절 위험: 김밥 3종, 근거에 판매량·남은 수량·소진 시각', () => {
  const r = run(emptyState(), 'hot_menu', 11.5);
  assert.equal(r.fired.length, 1);
  const a = r.fired[0];
  assert.equal(a.alertId, 'stockout');
  assert.match(a.message, /^김밥 3종이 오후 \d+시 전에 품절될 수 있어요/);
  assert.equal(a.evidence.length, 3);
  assert.ok(a.evidence.every((e) => /오늘 \d+개/.test(e) && /남은 \d+개/.test(e) && /예상 소진/.test(e)));
});

test('마감 요약: 종료 후 30분 이내에만, 환불·할인·팁 분리 표기', () => {
  const ok = run(emptyState(), 'closing_day', 21 + 10 / 60);
  assert.equal(ok.fired.length, 1);
  const ev = ok.fired[0].evidence.join('\n');
  for (const k of ['총매출', '주문', '최고 메뉴', '환불', '할인', '팁']) assert.match(ev, new RegExp(k));
  assert.equal(ok.state.briefing.items.length, 2);
  assert.match(ok.fired[0].message, /내일 제안 2개/);
  // 30분 경과
  assert.equal(run(emptyState(), 'closing_day', 21.6).fired.length, 0);
  // 영업 종료 전
  assert.equal(run(emptyState(), 'closing_day', 20.5).evals.closing_summary.status, 'not-triggered');
});

test('엔진 + 가드레일: 두 번째 실행은 이미 발송으로 차단', () => {
  const first = run(emptyState(), 'rainy_slow', 15);
  const second = run(first.state, 'rainy_slow', 16);
  assert.equal(second.fired.length, 0);
  assert.equal(second.evals.sales_drop.reason, 'already-sent');
});

test('엔진 + 가드레일: 야간에는 조건이 맞아도 발송 금지(심야 영업 시나리오)', () => {
  const q = run(emptyState(), 'late_night', 23 + 10 / 60);
  assert.equal(q.fired.length, 0);
  assert.equal(q.evals.closing_summary.status, 'suppressed');
  assert.equal(q.evals.closing_summary.reason, 'quiet-hours');
  assert.equal(q.state.alerts.closing_summary.lastSentDate, null); // 발송 기록도 남기지 않음
  assert.equal(q.snapshot.business.close, 23);
  // 같은 마감 요약을 야간이 아닌 시각에 평가하면 발송된다(마감 직후 22:00 이전)
  assert.equal(run(emptyState(), 'closing_day', 21.2).fired.length, 1);
});

test('엔진 + 가드레일: 오탐 3회 후 자동 중지된 알림은 발송 안 됨', () => {
  let st = emptyState();
  for (let i = 0; i < 3; i++) st = applyFeedback(st, 'sales_drop').state;
  const r = run(st, 'rainy_slow', 15);
  assert.equal(r.fired.length, 0);
  assert.equal(r.evals.sales_drop.reason, 'muted');
  assert.equal(r.snapshot.gates.sales_drop.muted, true);
});

test('근거 숫자 없는 알림은 발송하지 않음', () => {
  const rules = () => ({
    sales_drop: { triggered: true, alert: { alertId: 'sales_drop', title: 't', message: '근거 없는 제안', evidence: [], action: { label: 'x' } } },
    stockout: { triggered: false, why: '-' },
    closing_summary: { triggered: false, why: '-' },
  });
  const r = runEngine({ history, state: emptyState(), scenarioId: 'normal', date: DATE, time: 15, rules });
  assert.equal(r.fired.length, 0);
  assert.equal(r.evals.sales_drop.reason, 'no-evidence');
  assert.equal(r.state.alerts.sales_drop.lastSentDate, null);
});

test('푸시 payload가 4KB 한도 이내 + 축약/복원이 가역적', () => {
  for (const [sc, t] of [['rainy_slow', 15], ['hot_menu', 11.5], ['closing_day', 21.2]]) {
    const r = run(emptyState(), sc, t);
    const a = r.fired[0];
    const payload = { v: 1, type: 'alert', id: a.id, alertId: a.alertId, title: a.title, body: a.message, evidence: a.evidence, action: a.action, ts: a.ts, snapshot: compactSnapshot(r.snapshot) };
    assert.ok(payloadSize(payload) < 3800, `${sc} payload ${payloadSize(payload)}B`);
    const back = expandSnapshot(compactSnapshot(r.snapshot));
    assert.equal(back.items.length, r.snapshot.items.length);
    assert.equal(back.items[0].name, r.snapshot.items[0].name);
    assert.ok(Math.abs(back.hourly.today[12] - r.snapshot.hourly.today[12]) <= 500);
  }
});
