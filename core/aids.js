// 取景辅助: what the lines over the viewfinder, its level and its marks are worked out from. Pure
// arithmetic: web/aids.js draws it over the picture, web/probe.js reads the picture's pixels.

/** 构图线: the name, and the lines in a box of 100 × 100 that is stretched over the picture. */
export const GRIDS = {
  thirds: { name: '三分', path: 'M33.333 0V100M66.667 0V100M0 33.333H100M0 66.667H100' },
  golden: { name: '黄金分割', path: 'M38.197 0V100M61.803 0V100M0 38.197H100M0 61.803H100' },
  diagonal: { name: '对角线', path: 'M0 0L100 100M100 0L0 100M50 0V100M0 50H100' },
  cross: { name: '中心', path: 'M50 0V100M0 50H100' },
  off: { name: '关', path: '' },
};
/** What is on when nobody has chosen anything: the lines of thirds. */
const FIRST = { grid: 'thirds', level: false, histogram: false, zebra: false, peaking: false };
/** The kept settings, whole: anything missing or unknown is as at the start. */
export function aidsOf(kept) {
  const out = { ...FIRST };
  for (const k of Object.keys(out)) if (typeof kept?.[k] === typeof out[k]) out[k] = kept[k];
  if (!Object.hasOwn(GRIDS, out.grid)) out.grid = FIRST.grid;
  return out;
}

/** Degrees off that still count as straight. */
export const LEVEL_OK = 1;
/**
 * What the level shows for the way the phone is held (core/hold.js holdFromDown).
 * @param {{flat:boolean, lean:number|null, tilt:number|null, pitchDown:number, right:number, up:number}|null} hold
 * @param {boolean} [front] the front camera is in use: it points up when the back one points down
 * @returns {{flat:false, angle:number, rest:number, ok:boolean}|{flat:true, x:number, y:number, ok:boolean}|null}
 *   angle: the horizon, in degrees the way CSS turns things (+ = clockwise); rest: the straight position nearest
 *   to it, 0 or 90 (the phone is on its side). Lying flat, for a picture from above: x, y = the spot
 *   straight below the camera (straight above it when it points up), in degrees to the right of and below the middle of the picture
 */
export function levelOf(hold, front = false) {
  if (!hold) return null;
  if (hold.flat) {
    const s = (hold.pitchDown >= 0) === front ? -1 : 1, deg = (v) => Math.asin(Math.min(1, Math.max(-1, v))) * 180 / Math.PI;
    const x = s * deg(hold.right), y = -s * deg(hold.up);
    return { flat: true, x: x + 0, y: y + 0, ok: Math.hypot(x, y) < LEVEL_OK * 1.5 };
  }
  return { flat: false, angle: -hold.lean + 0, rest: Math.round(hold.lean / 90) % 2 ? 90 : 0, ok: Math.abs(hold.tilt) < LEVEL_OK };
}

/** 过曝提示: from this brightness on (of 255) the finished picture has no detail left to show. */
export const ZEBRA_FROM = 250;
/** 对焦提示: how much finest detail (of 255) makes an edge count as sharp. The grain of a dim picture stays below it. */
export const PEAK_FROM = 40;
const STRIPE = 8; // cells from one stripe to the next
/**
 * 过曝提示 and 对焦提示, painted: slanted stripes on what is blown out, red on what is sharp, see-through elsewhere.
 * @param {Uint8Array} px what web/probe.js reads: w × h cells of [r, g, b, finest detail in the cell], the last row first
 * @param {Uint8ClampedArray} out RGBA of the same size, the first row first
 * @param {{zebra?:boolean, peaking?:boolean, phase?:number}} o phase: how many cells the stripes have moved
 */
export function paintMarks(px, w, h, out, { zebra = false, peaking = false, phase = 0 }) {
  out.fill(0);
  for (let y = 0, j = 0; y < h; y++) {
    let i = (h - 1 - y) * w * 4;
    for (let x = 0; x < w; x++, i += 4, j += 4) {
      if (peaking && px[i + 3] >= PEAK_FROM) { out[j] = 255; out[j + 1] = 62; out[j + 2] = 40; out[j + 3] = 235; } else if (zebra && 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2] >= ZEBRA_FROM) {
        const dark = (x + y + phase) % STRIPE < STRIPE / 2;
        out[j] = out[j + 1] = out[j + 2] = dark ? 12 : 255; out[j + 3] = dark ? 190 : 90;
      }
    }
  }
}
