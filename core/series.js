// 同场景拍了很多张: which photos of the album belong together (taken one after another, and looking
// alike), and which of them is the sharpest, which is blurred, on which somebody has closed their
// eyes. It only finds and hints; what stays is for the person to say (web/keep.js).

/** From one photo to the next at most so long, and so many at least, to be called a series. */
export const GAP_MS = 30000, LEAST = 3;
/**
 * Two signatures (see signature) further apart than this are two different scenes; right after each other
 * (SOON) more is let pass, since nobody gets from one scene to another so fast. Measured on the pose samples
 * (2026-12-23): the same scene 5 % aside 14–25, 12 % aside 30–48, two different scenes 22 at least, half of them over 48.
 */
export const ALIKE = 30, ALIKE_SOON = 40, SOON_MS = 3000;
/** A photo with so much less detail than the best of its series is blurred. */
export const SOFT = 0.45;
/** The model's score for a closed eye, 0..1. */
export const SHUT = 0.55;
/** 最近删除 keeps things so many days. */
export const BIN_DAYS = 30, BIN_MS = BIN_DAYS * 864e5;

/** Taken here with the shutter, and not sorted yet: added photos, collages and what AI 修图 made are not part of a series. */
export const inSeries = (it) => it.type === 'photo' && !!it.raw && !!it.exif && !it.imported && !it.made && !it.sorted;

/** Runs of photos that follow each other quickly, whatever is on them. @param {object[]} items newest first @returns {object[][]} */
export function runsOf(items) {
  const runs = [];
  let run = [];
  for (const it of items.filter(inSeries)) {
    if (run.length && run.at(-1).created - it.created > GAP_MS) { runs.push(run); run = []; }
    run.push(it);
  }
  runs.push(run);
  return runs.filter((r) => r.length >= LEAST);
}
/**
 * The series of an album. @param {object[]} items newest first
 * @param {(item:object)=>(number[]|null|undefined)} sigOf the photo's signature; one without any is on its own
 * @returns {object[][]} each newest first
 */
export function seriesIn(items, sigOf) {
  const out = [];
  for (const run of runsOf(items)) {
    let now = [], was = null;
    for (const it of run) {
      const sig = sigOf(it) || null;
      if (now.length && !(sig && was && apart(sig, was) <= (now.at(-1).created - it.created <= SOON_MS ? ALIKE_SOON : ALIKE))) { out.push(now); now = []; }
      now.push(it); was = sig;
    }
    out.push(now);
  }
  return out.filter((r) => r.length >= LEAST);
}

const CELLS = 6;
/** What a photo looks like from far away: the mean colour of 6 × 6 fields, without its overall brightness (0..255 each, 128 = the mean). */
export function signature(rgba, w, h) {
  const sum = new Float64Array(CELLS * CELLS * 3), n = new Float64Array(CELLS * CELLS);
  let mean = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = Math.floor((y * CELLS) / h) * CELLS + Math.floor((x * CELLS) / w), i = (y * w + x) * 4;
    n[c]++;
    for (let k = 0; k < 3; k++) { sum[c * 3 + k] += rgba[i + k]; mean += rgba[i + k]; }
  }
  mean /= w * h * 3;
  return Array.from(sum, (v, i) => Math.round(Math.min(255, Math.max(0, v / Math.max(1, n[Math.floor(i / 3)]) - mean + 128))));
}
/** How different two signatures are: the mean distance of a field, 0..255. */
export const apart = (a, b) => (a.length === b.length ? a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length : Infinity);

/** RGBA → brightness, one number a pixel. */
export function greyOf(rgba) {
  const g = new Float32Array(rgba.length / 4);
  for (let i = 0; i < g.length; i++) g[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  return g;
}
/**
 * How much fine detail there is where there is most of it (the subject may be sharp in front of a soft background).
 * @param {Float32Array} grey @param {{x0:number, y0:number, x1:number, y1:number}} [box] only this part, as fractions
 */
export function detailOf(grey, w, h, box = { x0: 0, y0: 0, x1: 1, y1: 1 }) {
  const X0 = Math.max(1, Math.floor(box.x0 * w)), X1 = Math.min(w - 1, Math.ceil(box.x1 * w)), Y0 = Math.max(1, Math.floor(box.y0 * h)), Y1 = Math.min(h - 1, Math.ceil(box.y1 * h));
  const side = Math.max(8, Math.round(Math.min(X1 - X0, Y1 - Y0) / 10)), all = [];
  for (let y = Y0; y + side <= Y1; y += side) for (let x = X0; x + side <= X1; x += side) {
    let s = 0;
    for (let j = y; j < y + side; j++) for (let i = x; i < x + side; i++) { const p = j * w + i; s += Math.abs(4 * grey[p] - grey[p - 1] - grey[p + 1] - grey[p - w] - grey[p + w]); }
    all.push(s / (side * side));
  }
  all.sort((a, b) => b - a);
  const top = all.slice(0, Math.max(1, Math.ceil(all.length / 5)));
  return top.reduce((s, v) => s + v, 0) / top.length || 0;
}

/** Is an eye of the largest face closed? One eye alone is a wink, or hair in front of it. @param {{points:{x,y}[], shapes:{categoryName:string, score:number}[]}[]} faces */
export function eyesShut(faces) {
  const wide = (f) => { const xs = f.points.map((p) => p.x); return Math.max(...xs) - Math.min(...xs); };
  const big = [...faces].sort((a, b) => wide(b) - wide(a))[0];
  const score = (name) => big?.shapes.find((s) => s.categoryName === name)?.score || 0;
  return Math.min(score('eyeBlinkLeft'), score('eyeBlinkRight')) > SHUT;
}

/**
 * What to say about each photo of a series.
 * @param {({whole:number, face?:number, shut?:boolean}|null)[]} seen what was measured; null = not yet
 * @returns {{best:number, marks:string[]}} best: the one to suggest, or -1 when none stands out; marks: '', 'soft' or 'shut'
 */
export function judge(seen) {
  const got = seen.filter(Boolean), byFace = got.length && got.every((s) => s.face > 0), of = (s) => (byFace ? s.face : s.whole);
  if (got.length < 2) return { best: -1, marks: seen.map((s) => (s?.shut ? 'shut' : '')) };
  const top = Math.max(...got.map(of)), marks = seen.map((s) => (!s ? '' : s.shut ? 'shut' : of(s) < top * SOFT ? 'soft' : ''));
  const good = seen.map((s, i) => (s && !marks[i] ? i : -1)).filter((i) => i >= 0);
  if (got.length < seen.length || !good.length) return { best: -1, marks };
  const best = good.reduce((a, b) => (of(seen[b]) > of(seen[a]) ? b : a)), sorted = good.map((i) => of(seen[i])).sort((a, b) => a - b);
  return { best: good.length === 1 || of(seen[best]) >= sorted[Math.floor((sorted.length - 1) / 2)] * 1.05 ? best : -1, marks };
}

/** "留 1 张，收走 9 张" */
export const planSaid = (keep, all) => (!keep ? '先点「留这张」' : keep === all ? `${all} 张都留下` : `留 ${keep} 张，收走 ${all - keep} 张`);
/** Days until something deleted at `when` goes for good; the last one is "今天". */
export const daysLeft = (when, now = Date.now()) => Math.max(0, Math.ceil((when + BIN_MS - now) / 864e5));

/** Does the finished photo look different from its original, so that a copy of the original is worth its room? What was added from the phone is there already. */
export const hasOriginal = (it) => it.type === 'photo' && !!it.raw && !it.imported && !it.made && !!((it.preset && it.preset !== 'natural') || it.shot || it.edited);
/** "paidao-….jpg" → "paidao-…-original.jpg" */
export const originalName = (name) => name.replace(/(\.\w+)?$/, (ext) => `-original${ext || '.jpg'}`);
