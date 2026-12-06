// 알림 3종 발동 규칙. 모든 알림은 "근거 숫자(evidence)"를 반드시 포함한다.
// 순수 함수 — 브라우저(시뮬레이션)와 Node(Actions 서버)에서 동일하게 동작.
import { won, iga, koHour, koTime, WEEKDAYS_KO, weekdayOf, addDays } from './format.mjs';
import { avgHourlySales, avgHourlyItem, cumTo, sum, mean } from './scenario.mjs';

export const ALERT_IDS = ['sales_drop', 'stockout', 'closing_summary'];

export const ALERT_META = {
  sales_drop: { no: 1, name: '매출 급감', when: '오늘 매출이 평소보다 낮을 때', condition: '누적 매출이 최근 4주 같은 요일 평균보다 30% 이상 낮고, 오후 2시 이후' },
  stockout: { no: 2, name: '품절 위험', when: '인기 메뉴가 마감 전에 떨어질 때', condition: '상위 메뉴의 판매 속도가 최근 7일 평균보다 빨라 마감 전 소진이 예상될 때' },
  closing_summary: { no: 3, name: '마감 요약', when: '영업이 끝나면, 하루를 한 장으로', condition: '영업 종료 후 30분 이내 자동 발송' },
};

export const RULE_CFG = {
  dropThreshold: 0.3,
  afterHour: 14,
  paceRatioMin: 1.2, // 오늘 판매 속도 ≥ 7일 평균의 120%
  topN: 6,
  minAvgSample: 5, // 같은 시각까지 7일 평균 판매량이 이보다 작으면 표본 부족으로 판단
  summaryWindowMin: 30,
};

const no = (why, metrics = {}) => ({ triggered: false, why, metrics });

/* ───────── 알림 1 · 매출 급감 ───────── */
export function salesDrop({ history, today, date, T, cfg = RULE_CFG }) {
  const { open, close } = history.business;
  if (T < open || T >= close) return no('영업시간 아님');
  if (T < cfg.afterHour) return no('오후 2시 이전');
  const h = Math.floor(T);
  const weeks = history.salesByWeekday[weekdayOf(date)];
  const avgCum = sum(weeks.map((w) => cumTo(w, h))) / weeks.length;
  const cum = cumTo(today.hourlySales, h);
  const drop = 1 - cum / avgCum;
  const pct = Math.round(drop * 100);
  const metrics = { cum, avgCum, dropPct: pct };
  if (drop < cfg.dropThreshold) return no(`평소 대비 −${pct}% (기준 −30%)`, metrics);

  const wd = WEEKDAYS_KO[weekdayOf(date)];
  const evidence = [
    `오늘 ${koHour(h)}까지 누적 ${won(cum)}`,
    `최근 4주 ${wd}요일 평균 ${won(avgCum)}`,
    `차이 −${pct}% (기준 −${Math.round(cfg.dropThreshold * 100)}%)`,
  ];
  let rainNote = '';
  const r = history.rain;
  if (today.weather?.rain && r && Math.abs(pct - r.rainyAvgDropPct) <= 10) {
    rainNote = ' 비 오는 날 패턴과 비슷해요.';
    evidence.push(`비 오는 날 평균 −${r.rainyAvgDropPct}% (표본 ${r.samples}일)`);
  }
  return {
    triggered: true,
    metrics,
    alert: {
      alertId: 'sales_drop',
      title: '매출 급감',
      message: `오늘 매출이 평소보다 ${pct}% 낮아요.${rainNote} 저녁 재료 준비량을 줄이는 것을 권해요.`,
      evidence,
      action: { label: '저녁 재료 준비량 줄이기', detail: `평소의 ${100 - pct}% 수준으로 준비` },
    },
  };
}

/* ───────── 알림 2 · 품절 위험 ───────── */
export function stockout({ history, today, T, cfg = RULE_CFG }) {
  const { open, close } = history.business;
  if (T < open || T >= close) return no('영업시간 아님');
  const h = Math.floor(T);
  const frac = T - h;

  const ranked = history.menu
    .map((m) => ({ m, avg: avgHourlyItem(history, m.id) }))
    .sort((a, b) => sum(b.avg) - sum(a.avg))
    .slice(0, cfg.topN);

  const risks = [];
  for (const { m, avg } of ranked) {
    const soldCum = cumTo(today.sold[m.id], h);
    const avgCum = cumTo(avg, h);
    if (avgCum < cfg.minAvgSample) continue; // 표본 부족 → 근거 없음
    const ratio = soldCum / avgCum;
    if (ratio < cfg.paceRatioMin) continue;
    const left = m.prepared - soldCum;
    if (left <= 0) continue;

    // 7일 평균 시간대 패턴 × 오늘 속도 비율로 소진 시각을 추정
    let stock = left;
    let eta = null;
    let demandToClose = 0;
    for (let k = h; k < close; k++) {
      const part = k === h ? 1 - frac : 1;
      const demand = avg[k] * ratio * part;
      demandToClose += demand;
      if (eta === null && demand > 0 && stock <= demand) eta = k + (k === h ? frac : 0) + part * (stock / demand);
      stock -= demand;
    }
    if (eta === null) continue; // 마감 전 소진 예상 아님
    risks.push({ m, soldCum, avgCum, ratio, left, eta, shortfall: Math.max(1, Math.ceil(demandToClose - left)) });
  }
  if (!risks.length) return no('마감 전 소진 예상 메뉴 없음');

  risks.sort((a, b) => a.eta - b.eta);
  const byCat = {};
  for (const r of risks) (byCat[r.m.category] ??= []).push(r);
  const [cat, group] = Object.entries(byCat).sort((a, b) => b[1].length - a[1].length)[0];
  const headline = group.length >= 2 ? `${cat} ${group.length}종` : risks[0].m.name;
  const target = group.length >= 2 ? group : [risks[0]];
  // 묶어서 말하는 만큼 정확하게: 그룹 전체가 소진되는 가장 늦은 시각 기준
  const before = koHour(Math.ceil(Math.max(...target.map((r) => r.eta)) - 1e-9));

  const evidence = risks.map(
    (r) =>
      `${r.m.name}: 오늘 ${r.soldCum}개 (7일 평균 같은 시각 ${r.avgCum.toFixed(0)}개, +${Math.round((r.ratio - 1) * 100)}%) · 남은 ${r.left}개 · 예상 소진 ${koTime(r.eta)}`,
  );
  return {
    triggered: true,
    metrics: { risks: risks.map((r) => ({ id: r.m.id, ratio: +r.ratio.toFixed(2), eta: +r.eta.toFixed(2) })) },
    alert: {
      alertId: 'stockout',
      title: '품절 위험',
      message: `${iga(headline)} ${before} 전에 품절될 수 있어요. 재료가 남아 있으면 한 배치 더 준비하세요.`,
      evidence,
      action: { label: '한 배치 더 준비하기', detail: `현재 속도가 이어지면 마감까지 ${target.map((r) => r.m.name).join('·')} 합계 약 ${sum(target.map((r) => r.shortfall))}개 부족` },
    },
  };
}

/* ───────── 알림 3 · 마감 요약 ───────── */
export function closingSummary({ history, today, date, T, cfg = RULE_CFG }) {
  const { close } = history.business;
  if (T < close) return no('아직 영업 중');
  if (T > close + cfg.summaryWindowMin / 60) return no('종료 후 30분 경과');

  const gross = sum(today.hourlySales);
  const refundAmt = today.refunds.amount;
  const net = gross - refundAmt - today.discounts;
  const rows = history.menu.map((m) => ({ m, sold: sum(today.sold[m.id]) }));
  const top = [...rows].sort((a, b) => b.sold - a.sold)[0];

  // 내일 제안(근거 있는 것만, 최대 2개)
  const sug = [];
  const outRow = rows.filter((r) => r.sold / r.m.prepared >= 0.98).sort((a, b) => b.sold - a.sold)[0];
  if (outRow) {
    const next = Math.ceil(outRow.m.prepared * 1.1);
    sug.push({ title: `${outRow.m.name} 준비량 늘리기`, detail: `${outRow.m.prepared}개 → ${next}개`, evidence: `오늘 ${outRow.sold}/${outRow.m.prepared}개 전량 소진` });
  }
  const leftRow = rows.filter((r) => r.sold / r.m.prepared <= 0.65).sort((a, b) => a.sold / a.m.prepared - b.sold / b.m.prepared)[0];
  if (leftRow) {
    const next = Math.ceil(leftRow.sold * 1.05);
    sug.push({ title: `${leftRow.m.name} 준비량 줄이기`, detail: `${leftRow.m.prepared}개 → ${next}개`, evidence: `오늘 ${leftRow.m.prepared - leftRow.sold}개 남음 (소진율 ${Math.round((leftRow.sold / leftRow.m.prepared) * 100)}%)` });
  }
  if (sug.length < 2) {
    const peakH = today.hourlySales.indexOf(Math.max(...today.hourlySales));
    sug.push({ title: `${koHour(peakH)} 직전 조리 선행 준비`, detail: '피크 시간 대응', evidence: `${koHour(peakH)}대 매출 ${won(today.hourlySales[peakH])} (하루 최고)` });
  }
  const suggestions = sug.slice(0, 2);

  const evidence = [
    `총매출 ${won(gross)}`,
    `주문 ${today.orders}건`,
    `최고 메뉴 ${top.m.name} ${top.sold}개 (${won(top.sold * top.m.price)})`,
    `환불 −${won(refundAmt)} (${today.refunds.count}건)`,
    `할인 −${won(today.discounts)}`,
    `순매출 ${won(net)} (총매출 − 환불 − 할인)`,
    `팁 ${won(today.tips)} (매출과 별도)`,
  ];
  return {
    triggered: true,
    metrics: { gross, net },
    briefing: { forDate: addDays(date, 1), items: suggestions },
    alert: {
      alertId: 'closing_summary',
      title: '마감 요약',
      message: `오늘 총매출 ${won(gross)}, 주문 ${today.orders}건, 최고 메뉴 ${top.m.name}. 환불·할인·팁을 나눠 한 장으로 정리했어요. 내일 제안 ${suggestions.length}개가 아침 브리핑에 있어요.`,
      evidence,
      action: { label: '아침 브리핑 확인', detail: suggestions.map((s) => s.title).join(' · ') },
    },
  };
}

export function evaluateRules(ctx) {
  return {
    sales_drop: salesDrop(ctx),
    stockout: stockout(ctx),
    closing_summary: closingSummary(ctx),
  };
}

export { avgHourlySales, mean };
