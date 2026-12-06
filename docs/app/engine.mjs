// 엔진: 시나리오 → 규칙 평가 → 정책(가드레일) → 상태/스냅샷 갱신. 순수 함수(브라우저·Node 공용).
import { DEFAULT_POLICY, gate, markSent, recordFalsePositive, unmute, resetToday, REASONS_KO } from '../alertkit/policy.mjs';
import { ALERT_IDS, evaluateRules } from './rules.mjs';
import { buildToday, avgHourlySales, avgHourlyItem, cumTo, sum, SCENARIOS, withScenarioHours } from './scenario.mjs';
import { hm, koHour, parseHM, weekdayOf, WEEKDAYS_KO } from './format.mjs';

export const emptyState = () => ({
  version: 1,
  alerts: Object.fromEntries(ALERT_IDS.map((id) => [id, { lastSentDate: null, falsePositives: 0, muted: false }])),
  feed: [],
  lastEval: {},
  briefing: null,
});

const FEED_MAX = 30;
const clone = (o) => JSON.parse(JSON.stringify(o));

export function runEngine({ history: baseHistory, state, scenarioId, date, time, policy = DEFAULT_POLICY, nowIso = new Date().toISOString(), rules = evaluateRules }) {
  const history = withScenarioHours(baseHistory, scenarioId);
  const st = clone(state ?? emptyState());
  for (const id of ALERT_IDS) st.alerts[id] ??= { lastSentDate: null, falsePositives: 0, muted: false };
  const today = buildToday(history, scenarioId, date, time);
  const results = rules({ history, today, date, T: time });

  const fired = [];
  const evals = {};
  for (const id of ALERT_IDS) {
    const r = results[id];
    let status;
    let reason;
    if (!r.triggered) {
      status = 'not-triggered';
      reason = r.why;
    } else if (!r.alert.evidence?.length) {
      status = 'suppressed';
      reason = 'no-evidence'; // 근거 없는 제안은 보내지 않는다
    } else {
      const g = gate({ alertId: id, state: st, date, time, policy });
      if (!g.allow) {
        status = 'suppressed';
        reason = g.reason;
      } else {
        status = 'sent';
        markSent(st, id, date);
        const entry = { id: `${date}-${id}`, ts: nowIso, date, time: hm(time), ...r.alert };
        fired.push(entry);
        st.feed.unshift(entry);
        if (id === 'closing_summary' && r.briefing) st.briefing = r.briefing;
      }
    }
    evals[id] = { at: `${date} ${hm(time)}`, status, reason, reasonKo: REASONS_KO[reason] ?? reason, metrics: r.metrics ?? null };
    st.lastEval[id] = evals[id];
  }
  st.feed = st.feed.slice(0, FEED_MAX);

  const snapshot = buildSnapshot({ history, today, st, scenarioId, date, time, policy, nowIso });
  return { state: st, fired, evals, snapshot };
}

export function buildSnapshot({ history, today, st, scenarioId, date, time, policy = DEFAULT_POLICY, nowIso }) {
  const { open, close } = history.business;
  const h = Math.min(Math.floor(time), close);
  const avgH = avgHourlySales(history, date).map((v) => Math.round(v / 100) * 100);
  const todayCum = cumTo(today.hourlySales, h);
  const avgCum = cumTo(avgHourlySales(history, date), h);

  const items = history.menu.map((m) => {
    const sold = sum(today.sold[m.id]);
    const avgItemCum = cumTo(avgHourlyItem(history, m.id), h);
    const eta = st.lastEval?.stockout?.metrics?.risks?.find((r) => r.id === m.id)?.eta ?? null;
    return {
      id: m.id,
      name: m.name,
      category: m.category,
      prepared: m.prepared,
      sold,
      left: Math.max(0, m.prepared - sold),
      pace: avgItemCum >= 5 ? +(sold / avgItemCum).toFixed(2) : null,
      eta,
    };
  });

  const gates = {};
  for (const id of ALERT_IDS) {
    const a = st.alerts[id];
    const e = st.lastEval[id] ?? {};
    gates[id] = {
      status: e.status ?? 'idle',
      reason: e.reason ?? null,
      reasonKo: e.reasonKo ?? null,
      at: e.at ?? null,
      lastSentDate: a.lastSentDate,
      falsePositives: a.falsePositives,
      maxFalsePositives: policy.maxFalsePositives,
      muted: a.muted,
    };
  }

  const sc = SCENARIOS[scenarioId];
  return {
    schema: 1,
    generatedAt: nowIso,
    business: { name: history.business.name, open, close },
    policy: { quietStart: policy.quietStart, quietEnd: policy.quietEnd, maxFalsePositives: policy.maxFalsePositives },
    asOf: { date, time: hm(time), upto: h, weekday: WEEKDAYS_KO[weekdayOf(date)], label: `${koHour(h)} 기준`, scenario: scenarioId, scenarioLabel: sc?.label ?? scenarioId },
    kpi: {
      todaySales: todayCum,
      avgSales: Math.round(avgCum / 100) * 100,
      diffPct: avgCum ? Math.round((todayCum / avgCum - 1) * 100) : 0,
      orders: today.orders,
      rain: !!today.weather?.rain,
    },
    hourly: { today: today.hourlySales.map((v) => Math.round(v / 100) * 100), avg: avgH, open, close },
    items,
    gates,
    feed: st.feed,
    briefing: st.briefing,
  };
}

/** 평가 없이(상태 변경 액션 후) 마지막 기준 시각으로 스냅샷만 다시 만든다. */
export function rebuildSnapshot({ history: baseHistory, state, asOf, policy = DEFAULT_POLICY, nowIso = new Date().toISOString() }) {
  const history = withScenarioHours(baseHistory, asOf.scenario);
  const time = parseHM(asOf.time);
  const today = buildToday(history, asOf.scenario, asOf.date, time);
  return buildSnapshot({ history, today, st: state, scenarioId: asOf.scenario, date: asOf.date, time, policy, nowIso });
}

/** 푸시 payload용 축약 스냅샷(4KB 한도 대비). feed 전체 대신 방금 발송된 항목만 싣는다. */
export function compactSnapshot(snapshot) {
  const { feed, ...rest } = snapshot;
  return {
    ...rest,
    hourly: { ...rest.hourly, today: rest.hourly.today.map((v) => Math.round(v / 1000)), avg: rest.hourly.avg.map((v) => Math.round(v / 1000)), unit: 1000 },
    items: rest.items.map(({ id, name, category, prepared, sold, left, pace, eta }) => [id, name, category, prepared, sold, left, pace, eta]),
  };
}

/** compactSnapshot의 역변환(대시보드가 사용) */
export function expandSnapshot(c) {
  const u = c.hourly.unit ?? 1;
  return {
    ...c,
    hourly: { ...c.hourly, today: c.hourly.today.map((v) => v * u), avg: c.hourly.avg.map((v) => v * u) },
    items: c.items.map(([id, name, category, prepared, sold, left, pace, eta]) => ({ id, name, category, prepared, sold, left, pace, eta })),
  };
}

/* 사용자 액션 */
export function applyFeedback(state, alertId, policy = DEFAULT_POLICY) {
  const st = clone(state);
  const r = recordFalsePositive(st, alertId, policy);
  st.lastEval ??= {};
  return { state: st, ...r };
}
export function applyUnmute(state, alertId) {
  const st = clone(state);
  unmute(st, alertId);
  return st;
}
export function applyResetToday(state, date) {
  const st = clone(state);
  resetToday(st, date);
  return st;
}
