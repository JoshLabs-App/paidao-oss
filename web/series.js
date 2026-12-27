// The series of the album (core/series.js) as the pages use them. A photo's signature comes from its
// small picture the first time it is asked for and is remembered on this phone, so that a later
// filter or crop does not take it out of its series.
import { runsOf, seriesIn, signature } from './core/series.js';

const KEY = 'paidao.sigs', SIDE = 36;
const sigs = (() => { try { return new Map(Object.entries(JSON.parse(localStorage.getItem(KEY)) || {}).map(([id, s]) => [Number(id), [...atob(s)].map((c) => c.charCodeAt(0))])); } catch { return new Map(); } })();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([...sigs].filter(([, s]) => s).map(([id, s]) => [id, btoa(String.fromCharCode(...s))])))); } catch { /* measured again next time */ } };

const c = document.createElement('canvas'); c.width = c.height = SIDE;
const g = c.getContext('2d', { willReadFrequently: true });
async function measure(item) {
  try {
    const b = await createImageBitmap(item.thumb);
    g.imageSmoothingQuality = 'high'; g.drawImage(b, 0, 0, SIDE, SIDE); b.close?.();
    return signature(g.getImageData(0, 0, SIDE, SIDE).data, SIDE, SIDE);
  } catch (e) { console.error(e); return null; }
}

/** @param {object[]} items the album, newest first @returns {Promise<object[][]>} its series, each newest first */
export async function seriesOf(items) {
  const todo = runsOf(items).flat().filter((it) => !sigs.has(it.id));
  for (const it of todo) sigs.set(it.id, await measure(it));
  if (todo.length) {
    const there = new Set(items.map((it) => it.id));
    for (const id of sigs.keys()) if (!there.has(id)) sigs.delete(id);
    save();
  }
  return seriesIn(items, (it) => sigs.get(it.id));
}
