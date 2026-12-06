// 한국어 표기 헬퍼 (브라우저·Node 공용)

export const WEEKDAYS_KO = ['일', '월', '화', '수', '목', '금', '토'];

export const won = (n) => Math.round(n).toLocaleString('ko-KR') + '원';

export function hasBatchim(s) {
  const c = String(s).trim().slice(-1).charCodeAt(0);
  if (c < 0xac00 || c > 0xd7a3) return false;
  return (c - 0xac00) % 28 !== 0;
}
/** "김밥 3종" → "김밥 3종이", "라면" → "라면이", "떡볶이" → "떡볶이가" */
export const iga = (s) => s + (hasBatchim(s) ? '이' : '가');

/** 정수 시(0–23) → "오후 2시" */
export function koHour(h) {
  const p = h < 12 ? '오전' : '오후';
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${p} ${hh}시`;
}

/** 실수 시각 → "오후 1시 20분" */
export function koTime(t) {
  let h = Math.floor(t);
  let m = Math.round((t - h) * 60);
  if (m === 60) {
    h += 1;
    m = 0;
  }
  return m ? `${koHour(h)} ${m}분` : koHour(h);
}

/** 실수 시각 → "13:20" */
export function hm(t) {
  let h = Math.floor(t);
  let m = Math.round((t - h) * 60);
  if (m === 60) {
    h += 1;
    m = 0;
  }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** "13:20" → 13.333 */
export function parseHM(s) {
  const [h, m] = String(s).split(':').map(Number);
  return h + (m || 0) / 60;
}

export function weekdayOf(dateStr) {
  return new Date(dateStr + 'T12:00:00Z').getUTCDay();
}

export function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
