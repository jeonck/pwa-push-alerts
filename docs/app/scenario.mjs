// 데모 시나리오: 과거 평균(history)에 배율을 곱해 "오늘" 데이터를 만든다. (실서비스: POS 조회로 대체)
import { weekdayOf } from './format.mjs';

export const SCENARIOS = {
  rainy_slow: {
    label: '비 오는 날 · 매출 급감',
    desc: '오후 3시, 오늘 매출이 평소의 약 66% 수준',
    defaultTime: 15,
    salesFactor: 0.66,
    rain: true,
    itemFactor: 0.68,
    itemFactors: {},
  },
  hot_menu: {
    label: '김밥 판매 폭주 · 품절 위험',
    desc: '오전 11시 30분, 김밥 3종이 평소보다 2.6배 빠르게 판매',
    defaultTime: 11.5,
    salesFactor: 1.08,
    rain: false,
    itemFactor: 1.0,
    itemFactors: { tuna: 2.6, cheese: 2.6, bulgogi: 2.6 },
  },
  closing_day: {
    label: '영업 종료 · 마감 요약',
    desc: '밤 9시 10분, 마감 후 30분 이내',
    defaultTime: 21 + 10 / 60,
    salesFactor: 0.98,
    rain: false,
    itemFactor: 1.0,
    itemFactors: { odeng: 1.25, sundae: 0.5, bulgogi: 0.62 },
  },
  late_night: {
    label: '심야 영업 · 야간 발송 차단',
    desc: '밤 11시 10분 마감. 조건은 맞지만 야간(22–07시)이라 보내지 않아요',
    defaultTime: 23 + 10 / 60,
    close: 23,
    salesFactor: 0.98,
    rain: false,
    itemFactor: 1.0,
    itemFactors: { odeng: 1.25, sundae: 0.5, bulgogi: 0.62 },
  },
  normal: {
    label: '평범한 하루 · 알림 없음',
    desc: '오후 3시, 평소와 비슷한 매출',
    defaultTime: 15,
    salesFactor: 1.0,
    rain: false,
    itemFactor: 1.0,
    itemFactors: {},
  },
};

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export const mean = (arrs) => arrs[0].map((_, i) => arrs.reduce((a, r) => a + r[i], 0) / arrs.length);
export const sum = (a) => a.reduce((x, y) => x + y, 0);
export const cumTo = (a, h) => sum(a.slice(0, h));

/** 요일별 4주 평균 시간대 매출 */
export function avgHourlySales(history, date) {
  return mean(history.salesByWeekday[weekdayOf(date)]);
}
/** 메뉴별 7일 평균 시간대 판매량 */
export function avgHourlyItem(history, id) {
  return mean(history.menuHistory[id]);
}

/**
 * T(시각, 실수) 시점까지 "완료된 시간대"의 오늘 데이터를 만든다.
 * 반환: { hourlySales[24], sold{id:[24]}, orders, refunds, discounts, tips, weather }
 */
/** 시나리오가 영업시간을 바꾸는 경우(심야 영업) 적용한 history 사본 */
export function withScenarioHours(history, scenarioId) {
  const c = SCENARIOS[scenarioId]?.close;
  return c ? { ...history, business: { ...history.business, close: c } } : history;
}

export function buildToday(history, scenarioId, date, T) {
  const sc = SCENARIOS[scenarioId] ?? SCENARIOS.normal;
  const { open, close, avgTicket } = history.business;
  const rng = mulberry32(hashStr(date + scenarioId));
  const done = Math.min(Math.floor(T), close); // 이 시(時) 미만만 완료
  const avg = avgHourlySales(history, date);

  const hourlySales = Array.from({ length: 24 }, (_, h) =>
    h >= open && h < done ? Math.round((avg[h] * sc.salesFactor * (1 + (rng() - 0.5) * 0.08)) / 100) * 100 : 0,
  );

  const sold = {};
  for (const m of history.menu) {
    const a = avgHourlyItem(history, m.id);
    const f = sc.itemFactors[m.id] ?? sc.itemFactor;
    let cum = 0;
    sold[m.id] = Array.from({ length: 24 }, (_, h) => {
      if (h < open || h >= done) return 0;
      const want = Math.round(a[h] * f * (1 + (rng() - 0.5) * 0.08));
      const n = Math.max(0, Math.min(want, m.prepared - cum)); // 준비량 초과 판매 불가
      cum += n;
      return n;
    });
  }

  const gross = sum(hourlySales);
  const round100 = (n) => Math.round(n / 100) * 100;
  const refundCount = gross ? 2 + Math.floor(rng() * 3) : 0;
  const refunds = { count: refundCount, amount: round100(gross * 0.013 * (0.8 + rng() * 0.4)) };
  const discounts = round100(gross * 0.032 * (0.8 + rng() * 0.4));
  const tips = round100(gross * 0.006 * (0.8 + rng() * 0.4));

  return {
    hourlySales,
    sold,
    orders: Math.round(gross / (avgTicket * (0.97 + rng() * 0.06))),
    refunds,
    discounts,
    tips,
    weather: { rain: !!sc.rain },
    done,
  };
}
