// 데모용 과거 데이터(요일별 4주 시간대 매출, 메뉴별 7일 판매량)를 결정론적으로 생성한다.
// 실서비스에서는 이 파일 대신 POS/DB 조회로 같은 모양의 데이터를 채우면 된다.
import fs from 'node:fs';

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(20261206);

// 07시~20시 영업(21:00 마감). 시간대별 매출 비중
const raw = [0, 0, 0, 0, 0, 0, 0, 0.04, 0.07, 0.05, 0.05, 0.1, 0.15, 0.11, 0.06, 0.05, 0.06, 0.09, 0.1, 0.06, 0.02, 0, 0, 0];
const sum = raw.reduce((a, b) => a + b, 0);
const W = raw.map((x) => x / sum);

const dayTotals = [1050000, 950000, 980000, 1000000, 1020000, 1200000, 1300000]; // 일~토

const salesByWeekday = {};
for (let wd = 0; wd < 7; wd++) {
  salesByWeekday[wd] = [];
  for (let w = 0; w < 4; w++) {
    const total = dayTotals[wd] * (1 + (rng() - 0.5) * 0.12);
    salesByWeekday[wd].push(W.map((x) => (x ? Math.round((total * x * (1 + (rng() - 0.5) * 0.16)) / 100) * 100 : 0)));
  }
}

const menu = [
  { id: 'tuna', name: '참치김밥', category: '김밥', price: 4500, daily: 52, prepared: 60 },
  { id: 'cheese', name: '치즈김밥', category: '김밥', price: 4000, daily: 44, prepared: 52 },
  { id: 'bulgogi', name: '불고기김밥', category: '김밥', price: 5000, daily: 40, prepared: 48 },
  { id: 'tteok', name: '떡볶이', category: '분식', price: 5000, daily: 70, prepared: 85 },
  { id: 'ramen', name: '라면', category: '분식', price: 4500, daily: 60, prepared: 72 },
  { id: 'odeng', name: '어묵', category: '분식', price: 2000, daily: 75, prepared: 90 },
  { id: 'sundae', name: '순대', category: '분식', price: 4500, daily: 30, prepared: 40 },
];

const menuHistory = {};
for (const m of menu) {
  menuHistory[m.id] = [];
  for (let d = 0; d < 7; d++) {
    const day = m.daily * (1 + (rng() - 0.5) * 0.1);
    menuHistory[m.id].push(W.map((x) => (x ? Math.max(0, Math.round(day * x * (1 + (rng() - 0.5) * 0.3))) : 0)));
  }
}

const history = {
  business: { name: '모닝김밥 분식', tz: 'Asia/Seoul', open: 7, close: 21, avgTicket: 8600 },
  salesByWeekday,
  menu: menu.map(({ daily, ...rest }) => rest),
  menuHistory,
  rain: { rainyAvgDropPct: 31, samples: 7 },
};

fs.writeFileSync(new URL('../docs/data/history.json', import.meta.url), JSON.stringify(history));
console.log('docs/data/history.json written');
