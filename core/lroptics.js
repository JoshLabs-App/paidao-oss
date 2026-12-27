// 拍到 core — 光学: 移除色差 (further down) and 去边. Dark things against something very bright (branches against the sky, a
// window frame, a lamp at night) get a purple or green rim that was not in the scene. 去边 takes
// the colour out of pixels that have such a hue AND sit where dark meets very bright; a purple
// flower or a green leaf away from such an edge is left alone.
//
// Lightroom's names: DefringePurpleAmount and DefringeGreenAmount, 0–20. Its hue ranges are not
// offered; the ranges below are the usual ones for the two kinds of rim.

export const OPTICS_DEFAULTS = { AutoLateralCA: 0, DefringePurpleAmount: 0, DefringeGreenAmount: 0 };

const PURPLE = [250, 325], GREEN = [95, 170], SOFT = 15; // hue, degrees; SOFT = how wide the ranges fade out
const ramp = (v, a, b) => (v <= a ? 0 : v >= b ? 1 : (v - a) / (b - a));
const band = (hue, [lo, hi]) => ramp(hue, lo - SOFT, lo) * (1 - ramp(hue, hi, hi + SOFT));
const amount = (v) => Math.min(20, Math.max(0, Number(v) || 0)) / 20;

/** What 去边 has to do for these settings ({purple, green}, each 0..1), or null when it has nothing to do. */
export function defringePlan(s) {
  const purple = amount(s?.DefringePurpleAmount), green = amount(s?.DefringeGreenAmount);
  return purple || green ? { purple, green } : null;
}

/**
 * 去边, in place on RGBA pixels.
 * @param {number} [scale] this picture's pixels per pixel of the full-size photo (a rim is a few full-size pixels wide)
 */
export function defringe(px, w, h, s, scale = 1) {
  const plan = defringePlan(s);
  if (!plan) return px;
  // how dark and how bright it gets near each pixel: the picture in blocks, each block looking at its eight neighbours too
  const B = Math.min(12, Math.max(2, Math.round(6 * scale))), bw = Math.ceil(w / B), bh = Math.ceil(h / B);
  const lo = new Uint8Array(bw * bh).fill(255), hi = new Uint8Array(bw * bh);
  for (let y = 0, i = 0; y < h; y++) {
    const row = Math.floor(y / B) * bw;
    for (let x = 0; x < w; x++, i += 4) {
      const Y = (77 * px[i] + 150 * px[i + 1] + 29 * px[i + 2]) >> 8, k = row + Math.floor(x / B);
      if (Y < lo[k]) lo[k] = Y;
      if (Y > hi[k]) hi[k] = Y;
    }
  }
  const edge = new Float32Array(bw * bh); // 1 where dark meets very bright, 0 on even ground
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    let a = 255, b = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = bx + dx, y = by + dy;
      if (x < 0 || y < 0 || x >= bw || y >= bh) continue;
      a = Math.min(a, lo[y * bw + x]); b = Math.max(b, hi[y * bw + x]);
    }
    edge[by * bw + bx] = ramp(b - a, 60, 130) * ramp(b, 140, 210);
  }
  for (let y = 0, i = 0; y < h; y++) {
    const row = Math.floor(y / B) * bw;
    for (let x = 0; x < w; x++, i += 4) {
      const e = edge[row + Math.floor(x / B)];
      if (!e) continue;
      const r = px[i], g = px[i + 1], b = px[i + 2], mx = Math.max(r, g, b), c = mx - Math.min(r, g, b);
      if (c < 12) continue; // no colour to speak of
      let hue = mx === r ? (g - b) / c : mx === g ? (b - r) / c + 2 : (r - g) / c + 4;
      hue = (hue * 60 + 360) % 360;
      const k = Math.max(plan.purple * band(hue, PURPLE), plan.green * band(hue, GREEN));
      if (!k) continue;
      const keep = 1 - Math.min(1, k * 2.5 * ramp(c, 12, 40) * e), Y = (77 * r + 150 * g + 29 * b) / 256;
      px[i] = Math.round(Y + (r - Y) * keep); px[i + 1] = Math.round(Y + (g - Y) * keep); px[i + 2] = Math.round(Y + (b - Y) * keep);
    }
  }
  return px;
}

// ---------- 移除色差 ----------
// A lens draws red and blue a little bigger or smaller than green. In the middle of the photo
// nothing shows; towards the corners every edge gets a thin red / cyan or blue / yellow line
// along it. measureFringe finds how much bigger the red and the blue picture are than the green
// one in this photo; whoever draws the photo (core/lrwarp.js warpPixels, web/editor-warp.js)
// then takes red and blue from where they belong, and the lines are gone.

/** The soft curve's four weights for a place t (0..1) past a pixel: on the pixel they are 1/6, 4/6, 1/6, 0. */
function soft(t, w) { const u = 1 - t; w[0] = u * u * u / 6; w[1] = (3 * t * t * t - 6 * t * t + 4) / 6; w[2] = (3 * u * u * u - 6 * u * u + 4) / 6; w[3] = t * t * t / 6; }
const REACH = 0.004; // the most a colour's picture is taken to differ in size (0.4 %: more than any lens does)
const PIECE = 64;    // side of the pieces of the photo that are looked at, in pixels
const COLS = 8, ROWS = 6;

/**
 * How much bigger the red and the blue picture are than the green one.
 * @param {number} w @param {number} h the photo's size
 * @param {(x:number, y:number, side:number) => ArrayLike<number>|null} read RGBA of the square piece of the photo whose top left corner is (x, y)
 * @returns {{r:number, b:number}|null} r = 0.001: red is drawn 0.1 % bigger than green. null = nothing worth correcting
 */
export function measureFringe(w, h, read) {
  const cx = w / 2, cy = h / 2, R = Math.hypot(cx, cy), margin = Math.ceil(REACH * R) + 2, side = PIECE + 2 * margin;
  if (Math.min(w, h) < side * 2) return null;
  const pieces = [], n = (PIECE / 2) ** 2;
  for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) {
    const px = (i + 0.5) / COLS * w, py = (j + 0.5) / ROWS * h;
    if (Math.hypot(px - cx, py - cy) < 0.4 * R) continue; // too near the middle to tell anything
    const x0 = Math.round(Math.min(w - side, Math.max(0, px - side / 2))), y0 = Math.round(Math.min(h - side, Math.max(0, py - side / 2)));
    const d = read(x0, y0, side);
    if (!d) continue;
    // green at every second pixel of the inner square, read through the same soft curve, as differences from its average
    const g = new Float32Array(n), row = side * 4;
    let sum = 0, q = 0;
    for (let b = 0; b < PIECE; b += 2) for (let a = 0; a < PIECE; a += 2) {
      const o = ((margin + b) * side + margin + a) * 4 + 1;
      let v = 0;
      for (let t = -1; t <= 1; t++) v += (t ? 1 : 4) * (d[o + t * row - 4] + 4 * d[o + t * row] + d[o + t * row + 4]);
      sum += g[q++] = v / 36;
    }
    let norm = 0;
    for (let t = 0; t < n; t++) { g[t] -= sum / n; norm += g[t] * g[t]; }
    if (norm / n < 25) continue; // an even piece (sky, a wall) has nothing to line up
    pieces.push({ d, x0, y0, g, norm: Math.sqrt(norm), far: Math.hypot(x0 + side / 2 - cx, y0 + side / 2 - cy) });
  }
  // How alike one colour (0 = red, 2 = blue), taken from where a picture k bigger would have it, is to green: -1..1.
  // The colour is read through a soft four-pixel curve that softens the same whether it lands on a pixel or between
  // two (the usual two-pixel reading is sharpest on a pixel, which would favour "no difference" and whole pixels).
  const alike = (p, c, k) => {
    let sv = 0, svv = 0, svg = 0, q = 0;
    const d = p.d, row = side * 4, wy = [0, 0, 0, 0], wx = [0, 0, 0, 0];
    for (let b = 0; b < PIECE; b += 2) {
      const ly = margin + b + (p.y0 + margin + b + 0.5 - cy) * k, yi = Math.floor(ly);
      soft(ly - yi, wy);
      for (let a = 0; a < PIECE; a += 2) {
        const lx = margin + a + (p.x0 + margin + a + 0.5 - cx) * k, xi = Math.floor(lx), o = (yi - 1) * row + (xi - 1) * 4 + c;
        soft(lx - xi, wx);
        let v = 0;
        for (let t = 0; t < 4; t++) { const e = o + t * row; v += wy[t] * (wx[0] * d[e] + wx[1] * d[e + 4] + wx[2] * d[e + 8] + wx[3] * d[e + 12]); }
        sv += v; svv += v * v; svg += v * p.g[q++];
      }
    }
    const spread = svv - sv * sv / n;
    return spread > 1e-6 ? svg / (p.norm * Math.sqrt(spread)) : 0;
  };
  const step = Math.min(0.0004, 0.75 / R), steps = Math.floor(REACH / step), fine = step / 4;
  const size = (c) => {
    const use = pieces.filter((p) => alike(p, c, 0) > 0.5); // where this colour does not follow green there is nothing to line up either
    if (use.length < 4) return 0;
    // every piece at every size on a coarse ladder; the size that suits them best together
    const table = use.map((p) => { const t = new Float32Array(2 * steps + 1); for (let i = -steps; i <= steps; i++) t[i + steps] = alike(p, c, i * step); return t; });
    const sum = (i) => table.reduce((v, t) => v + t[i], 0), score = (k) => use.reduce((v, p) => v + alike(p, c, k), 0);
    let best = 0, top = sum(steps);
    const at0 = top;
    for (let i = 0; i <= 2 * steps; i++) { const v = sum(i); if (v > top) { top = v; best = (i - steps) * step; } }
    for (let i = -3; i <= 3; i++) { if (!i) continue; const k = best + i * fine, v = score(k); if (v > top) { top = v; best = k; } }
    const lo = score(best - fine), hi = score(best + fine), bow = lo - 2 * top + hi;
    if (bow < 0) best += fine * 0.5 * (lo - hi) / bow; // the top of the curve through the best three
    // under a third of a pixel in the corner, or hardly any better than leaving it: leave it
    if (Math.abs(best) * R < 0.33 || top - at0 < 0.001 * use.length) return 0;
    // A lens does the same all round the photo. Coloured things, a glow round a lamp or a purple rim also put one
    // colour off, but each piece differently: so every piece that can tell is asked, and most must say the same.
    let can = 0, agree = 0;
    use.forEach((p, n) => {
      const t = table[n];
      let at = 0, least = Infinity;
      for (let i = 0; i <= 2 * steps; i++) { if (t[i] > t[at]) at = i; if (t[i] < least) least = t[i]; }
      if (t[at] - least < 0.02) return; // this piece looks alike at every size (its edges run towards the middle): it cannot tell
      can++;
      let k = (at - steps) * step;
      if (at > 0 && at < 2 * steps) { const b2 = t[at - 1] - 2 * t[at] + t[at + 1]; if (b2 < 0) k += step * 0.5 * (t[at - 1] - t[at + 1]) / b2; }
      if (Math.abs(k - best) * p.far <= 0.35) agree++; // within a third of a pixel, where this piece is
    });
    return agree >= 4 && agree >= 0.6 * can ? +best.toFixed(6) : 0;
  };
  const r = size(0), b = size(2);
  return r || b ? { r, b } : null;
}
