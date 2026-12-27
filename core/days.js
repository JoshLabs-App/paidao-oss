// The dates between the photos of an album: 今天, 昨天, 12月22日 星期二, 2025年8月3日 星期日.
const WEEK = '日一二三四五六';
/** The same for every moment of one day, by the clock of this phone. */
export const dayKey = (t) => { const d = new Date(t); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };
/** @param {number} t @param {number} [now] */
export function dayName(t, now = Date.now()) {
  const d = new Date(t), n = new Date(now), key = dayKey(t);
  if (key === dayKey(n)) return '今天';
  if (key === dayKey(new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1))) return '昨天';
  return `${d.getFullYear() === n.getFullYear() ? '' : `${d.getFullYear()}年`}${d.getMonth() + 1}月${d.getDate()}日 星期${WEEK[d.getDay()]}`;
}
