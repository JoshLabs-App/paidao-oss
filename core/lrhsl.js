// 拍到 core — Lightroom's colour mixer: hue, saturation and luminance for eight colour bands
// (HueAdjustmentRed ... LuminanceAdjustmentMagenta, each -100..100).
//
// How the mixer behaves, measured on Lightroom exports of our own test pictures (scripts/lrcal/fit_hsl.py):
//
//  - It looks at a colour in linear ProPhoto as a point around the grey axis:
//      hue    the angle around the axis (red 0, green 120, blue 240 degrees)
//      rho    the distance from the axis, so rgb = mean + rho * cos(hue - 0 / 120 / 240)
//      light  mean + rho * lam(hue): a lightness that a hue turn leaves alone
//      top, low = light +- 0.75 rho: the largest and the smallest channel with the corners rounded off
//  - Every slider kind has one value per band. Around the hue circle the eight values are joined by a smooth
//    curve through the band centres: flat at a peak or a valley, never overshooting. One band alone therefore
//    fades out exactly at its neighbours' centres; two neighbours pushed the same way reach further.
//  - All three curves are read at the hue the colour came in with. Then, in this order:
//      luminance   moves top along a lightness scale by slider * colourfulness (pale bright colours react
//                  more), and low follows on the same channel curve, so a colour never turns grey or flips
//      saturation  up: top stays and low drops (low / top to a power); down: top - low shrinks in a straight
//                  line to zero at -100 while a lightness between top and low is held
//      hue         turns the angle by the band's degrees; rho and light stay
//  - A grey has no hue and is never touched; with every slider at 0 nothing changes.
//
// The engine runs this on every point of its colour table, so nothing slow is left per colour: the hue is kept as
// its cosine and sine (no angle), the band curves are read from one table made per setting, and the two lightness
// scales of the luminance step and their inverses are tables made once from the fitted numbers. The maths is the
// one in fit_hsl.py; against the formulas worked out exactly the tables are off by 0.0004 of an 8-bit level on
// average and by less than a quarter of a level in the worst case found.

const BANDS = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'];
const RAD = Math.PI / 180;
const TOP = 0.99999;
const S3 = 0.8660254037844386;

// <fitted>
const LAM = [0.2419, 0.0042];
const CEN = [-0.02, 29.83, 55.02, 96.19, 158.95, 230.27, 274.56, 331.06];
const HUE = [[-28.87, -13.67, 13.95, 29.37], [-31.37, -16.29, 16.55, 31.59], [-28.74, -13.64, 16.28, 34], [-37.46, -19.49, 31.69, 61.38], [-57.84, -28.76, 31.48, 64.19], [-60.77, -29.81, 19.19, 40.39], [-41.47, -21.12, 25.75, 50.94], [-49.46, -24.96, 15.65, 29.88]];
const SAT = { p50: 1.3459, p100: 2.422, w: 0.5139,
  fx: [0, 0.0009, 0.00721, 0.02434, 0.0577, 0.1127, 0.19474, 0.30924, 0.46161, 0.65725, 0.90158, 1.2],
  fy: [0, 0.00146, 0.01262, 0.02856, 0.04964, 0.07893, 0.11503, 0.16015, 0.22871, 0.34848, 0.63465, 1.74241] };
const LUM = { g: 0.5736, K: 2.3225, s: 1.3903, a: 1.4443, k: 1.4113, a2: 1.2453, k2: 3.8505, p: 0.0612 };
// </fitted>

/** Width in degrees of the stretch of the hue circle that starts at band k's centre. */
const gap = (k) => (k === 7 ? CEN[0] + 360 : CEN[k + 1]) - CEN[k];

/** The curve through eight band values: its slope at each centre (0 at a peak, a valley or a flat run). */
function curve(y) {
  const m = [];
  for (let k = 0; k < 8; k++) {
    const p = (k + 7) % 8, before = (y[k] - y[p]) / gap(p), after = (y[(k + 1) % 8] - y[k]) / gap(k);
    m.push(before * after > 0 ? 2 * Math.sign(before) * Math.min(Math.abs(before), Math.abs(after)) : 0);
  }
  return { y, m };
}

/** Finds hue h (degrees) on the band circle: BAND = the stretch that starts at that band's centre, ALONG = 0..1 on it. */
let BAND = 0, ALONG = 0;
function locate(h) {
  const x = (((h - CEN[0]) % 360) + 360) % 360 + CEN[0];
  let k = 7;
  while (k > 0 && x < CEN[k]) k--;
  BAND = k; ALONG = (x - CEN[k]) / gap(k);
}

/** Reads a band curve on stretch k, u = 0..1 along it. */
function read(cv, k, u) {
  const n = (k + 1) % 8, w = gap(k), u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * cv.y[k] + (u3 - 2 * u2 + u) * w * cv.m[k] + (3 * u2 - 2 * u3) * cv.y[n] + (u3 - u2) * w * cv.m[n];
}

/** Hue slider t (-100..100) of one band -> degrees: straight lines through the measured -100, -50, 0, +50, +100. */
function hueDegrees(t, n) {
  const a = Math.abs(t) / 50, near = t < 0 ? n[1] : n[2], far = t < 0 ? n[0] : n[3];
  return a <= 1 ? a * near : near + (a - 1) * (far - near);
}

/** lam at a hue, from the cosine of the hue: LAM[0] * cos(3 hue) + LAM[1] * cos(9 hue). */
const lam = (x) => { const x3 = (4 * x * x - 3) * x; return LAM[0] * x3 + LAM[1] * (4 * x3 * x3 - 3) * x3; };

// The table F of the saturation step as straight lines: F(x) = FB[i] + FS[i] * x on stretch i (stretch 0 is x <= 0,
// where F is 0; the last line carries on above the table).
const FX = SAT.fx, FN = FX.length - 1, FS = new Float64Array(FN + 1), FB = new Float64Array(FN + 1);
for (let i = 1; i <= FN; i++) { FS[i] = (SAT.fy[i] - SAT.fy[i - 1]) / (FX[i] - FX[i - 1]); FB[i] = SAT.fy[i - 1] - FX[i - 1] * FS[i]; }
const stretch = (x) => { if (x <= 0) return 0; let i = 1; while (i < FN && x > FX[i]) i++; return i; };

const NH = 2048;    // steps around the hue circle
const NT = 2048;    // steps of each lightness table
const XLO = 1e-6;   // darker than this, both lightness scales are simple enough to need no table
let TABLES = null;

/** Everything that depends only on the fitted numbers; made the first time a mixer is asked for.
 *  The luminance step rides on two scales (x = a channel, 0..TOP):
 *    phi(x) = ln x - a ln(1 - x^k)             the curve every channel moves along
 *    psi(x) = (x^g - 1) / g - a2 ln(1 - x^k2)  the scale on which the slider is even */
function tables() {
  if (TABLES) return TABLES;
  const { g, s, a, k, a2, k2, p } = LUM;
  // Hue steps. A step is not an angle but q = sin / (|cos| + |sin|) counted through the four quarter turns,
  // which needs no atan2 per colour. For each step: the band stretch it lies in, how far along, and whether a
  // band centre lies between this step and the next (those few colours are worked out the exact way).
  const band = new Uint8Array(NH + 1), along = new Float64Array(NH + 1), edge = new Uint8Array(NH + 1);
  for (let i = 0; i <= NH; i++) {
    const q = 4 * i / NH - 1, v = q > 1 ? 2 - q : q;
    locate(Math.atan2(v, q > 1 ? Math.abs(v) - 1 : 1 - Math.abs(v)) / RAD);
    band[i] = BAND; along[i] = ALONG;
    if (i && BAND !== band[i - 1]) edge[i - 1] = 1;
  }
  // Forward table, even in z = ln(x / (1 - x)) so that both ends are fine enough:
  // [phi(x) - z, psi(x), (1 - x)^p, (1 - x)^-s] for x from XLO to TOP.
  const z0 = Math.log(XLO / (1 - XLO)), zs = NT / (Math.log(TOP / (1 - TOP)) - z0);
  const fwd = new Float64Array(4 * NT + 8), phi = new Float64Array(NT + 1);
  for (let i = 0; i <= NT; i++) {
    const z = z0 + i / zs, l1 = -Math.log1p(Math.exp(z)), lx = z + l1;                       // ln(1 - x), ln x
    fwd[4 * i] = l1 - a * Math.log(-Math.expm1(k * lx)); phi[i] = z + fwd[4 * i];
    fwd[4 * i + 1] = Math.expm1(g * lx) / g - a2 * Math.log(-Math.expm1(k2 * lx));
    fwd[4 * i + 2] = Math.exp(p * l1);
    fwd[4 * i + 3] = Math.exp(-s * l1);
  }
  fwd.copyWithin(4 * NT + 4, 4 * NT, 4 * NT + 4);          // a spare row, so reading "the next row" is always safe
  // psi backwards: phi of the x where psi(x) = q, even in sqrt(q - psi(0)). Below the forward table x^g = 1 + g q.
  const q0 = -1 / g, qs = NT / Math.sqrt(fwd[4 * NT + 1] - q0), inv = new Float64Array(NT + 2);
  for (let j = 0, i = 0; j <= NT; j++) {
    const q = q0 + (j / qs) * (j / qs);
    if (q <= fwd[1]) { inv[j] = Math.max(Math.log(g * (q - q0)) / g, -27.6); continue; }
    while (i < NT - 1 && fwd[4 * i + 5] < q) i++;
    const u = (q - fwd[4 * i + 1]) / (fwd[4 * i + 5] - fwd[4 * i + 1]);
    inv[j] = phi[i] + (phi[i + 1] - phi[i]) * u;
  }
  inv[NT + 1] = inv[NT];
  // phi backwards: the x where phi(x) = P, even in P. Below the forward table x = exp(P).
  const p0 = z0 - 2.3, ps = NT / (phi[NT] - p0), back = new Float64Array(NT + 2);
  for (let j = 0, i = 0; j <= NT; j++) {
    const P = p0 + j / ps;
    if (P <= phi[0]) { back[j] = Math.exp(P); continue; }
    while (i < NT - 1 && phi[i + 1] < P) i++;
    back[j] = 1 / (1 + Math.exp(-(z0 + (i + (P - phi[i]) / (phi[i + 1] - phi[i])) / zs)));
  }
  back[NT + 1] = back[NT];
  return (TABLES = { band, along, edge, fwd, inv, back, z0, zs, q0, qs, p0, ps });
}

/** null when every band is at 0, else fn(c) changing a linear ProPhoto colour in place. */
export function hslOp(s) {
  const slider = (kind) => BANDS.map((b) => Math.max(-100, Math.min(100, +s[kind + 'Adjustment' + b] || 0)));
  const some = (v) => v.some((x) => x !== 0);
  const hv = slider('Hue'), sv = slider('Saturation'), lv = slider('Luminance');
  if (!some(hv) && !some(sv) && !some(lv)) return null;
  const H = some(hv) ? curve(hv.map((t, b) => hueDegrees(t, HUE[b]))) : null;
  const S = some(sv) ? curve(sv.map((t) => t / 100)) : null;
  const L = some(lv) ? curve(lv.map((t) => t / 100)) : null;
  const { band, along, edge, fwd, inv, back, z0, zs, q0, qs, p0, ps } = tables();
  // The three band curves at every hue step: [luminance, saturation, cos and sin of the hue turn].
  const hue = new Float32Array(4 * NH + 8);
  for (let i = 0; i <= NH; i++) {
    const turn = H ? read(H, band[i], along[i]) * RAD : 0;
    if (L) hue[4 * i] = read(L, band[i], along[i]);
    if (S) hue[4 * i + 1] = read(S, band[i], along[i]);
    hue[4 * i + 2] = Math.cos(turn); hue[4 * i + 3] = Math.sin(turn);
  }
  hue.copyWithin(4 * NH + 4, 4 * NH, 4 * NH + 4);
  const K = LUM.K, w = SAT.w, w1 = 1 - w, p50 = SAT.p50, p100 = SAT.p100;
  let top = 0, low = 0;                          // the colour's top and low while the steps below work on it

  /** Luminance by t (-1..1) on top and low. */
  const luminance = (t) => {
    const T = Math.min(Math.max(top, 1e-9), TOP), B = Math.min(low, T);
    let z = Math.log(T / (1 - T)), f = Math.max((z - z0) * zs, 0), i = f | 0, u = f - i, o = 4 * i;
    const phiT = z + fwd[o] + (fwd[o + 4] - fwd[o]) * u, psiT = fwd[o + 1] + (fwd[o + 5] - fwd[o + 1]) * u;
    let move = t * K * (T - B) * (fwd[o + 2] + (fwd[o + 6] - fwd[o + 2]) * u), phiB = 0;   // how far top goes on psi
    if (B > 1e-9) {
      z = Math.log(B / (1 - B)); f = Math.max((z - z0) * zs, 0); i = f | 0; u = f - i; o = 4 * i;
      phiB = z + fwd[o] + (fwd[o + 4] - fwd[o]) * u;
      move *= fwd[o + 3] + (fwd[o + 7] - fwd[o + 3]) * u;
    }
    f = Math.min(Math.sqrt(Math.max(psiT + move - q0, 0)) * qs, NT); i = f | 0;
    const phi2 = inv[i] + (inv[i + 1] - inv[i]) * (f - i);                // phi of the new top
    f = Math.min(Math.max((phi2 - p0) * ps, 0), NT); i = f | 0;
    top += back[i] + (back[i + 1] - back[i]) * (f - i) - T;               // light above the scale's end is carried along
    if (B > 1e-9) {                                                       // low rides the channel curve as far as top did
      f = Math.min(Math.max((phiB + phi2 - phiT - p0) * ps, 0), NT); i = f | 0;
      low = back[i] + (back[i + 1] - back[i]) * (f - i);
    } else low = 0;
  };

  /** Saturation by t (-1..1) on top and low. */
  const saturation = (t) => {
    const c = top - low;
    if (t > 0) {
      const p = t <= 0.5 ? 1 + (p50 - 1) * t * 2 : p50 + (p100 - p50) * (t * 2 - 1);
      low = top * Math.exp(p * Math.log(1 - Math.min(Math.max(c / Math.max(top, 1e-9), 0), 0.9999)));
      return;
    }
    // Down: the new top v is where w F(v) + (1 - w) F(v - cd) is what it was before. F is made of straight lines,
    // so a Newton step lands on the answer once it is on the right stretch; lo..hi keeps the search safe.
    const cd = c * (1 + t);
    let i = stretch(top), j = stretch(low), lo = Math.min(cd, top), hi = top + 1e-9, v = top + w1 * c * t;
    const want = w * (FB[i] + FS[i] * top) + w1 * (FB[j] + FS[j] * low);
    for (let n = 0; n < 60; n++) {
      i = stretch(v); j = stretch(v - cd);
      const miss = w * (FB[i] + FS[i] * v) + w1 * (FB[j] + FS[j] * (v - cd)) - want, step = miss / (w * FS[i] + w1 * FS[j]);
      if (step > -1e-13 && step < 1e-13) break;
      if (miss > 0) hi = v; else lo = v;
      v -= step;
      if (!(v > lo && v < hi)) v = (lo + hi) / 2;
    }
    top = v; low = v - cd;
  };

  return (c) => {
    const c0 = c[0], c1 = c[1], c2 = c[2], a = c0 - (c1 + c2) / 2, b = S3 * (c1 - c2), r = Math.sqrt(a * a + b * b);
    let rho = r * 2 / 3;
    if (rho < 1e-9) return;                      // a grey has no hue: the mixer leaves it alone
    const ch = a / r, sh = b / r;                // cosine and sine of the hue
    const q = sh / (Math.abs(ch) + Math.abs(sh)), f = (ch < 0 ? 3 - q : q + 1) * (NH / 4), i = f | 0, u = f - i, o = 4 * i;
    let tLum = hue[o] + (hue[o + 4] - hue[o]) * u, tSat = hue[o + 1] + (hue[o + 5] - hue[o + 1]) * u;
    let ct = hue[o + 2] + (hue[o + 6] - hue[o + 2]) * u, st = hue[o + 3] + (hue[o + 7] - hue[o + 3]) * u;
    if (edge[i]) {                               // a band centre is next to this hue: read the curves exactly
      locate(Math.atan2(b, a) / RAD);
      const turn = H ? read(H, BAND, ALONG) * RAD : 0;
      tLum = L ? read(L, BAND, ALONG) : 0; tSat = S ? read(S, BAND, ALONG) : 0; ct = Math.cos(turn); st = Math.sin(turn);
    }
    if (tLum === 0 && tSat === 0 && st === 0) return;   // no band reaches this hue
    let light = (c0 + c1 + c2) / 3 + rho * lam(ch);
    if (tLum !== 0 || tSat !== 0) {
      top = light + 0.75 * rho; low = Math.max(light - 0.75 * rho, 0);
      if (tLum !== 0) luminance(tLum);
      if (tSat !== 0) saturation(tSat);
      rho = (top - low) / 1.5; light = (top + low) / 2;
    }
    const cx = ch * ct - sh * st, sx = sh * ct + ch * st, m = light - rho * lam(cx);   // the hue, turned
    c[0] = Math.max(0, m + rho * cx);
    c[1] = Math.max(0, m + rho * (S3 * sx - cx / 2));
    c[2] = Math.max(0, m - rho * (S3 * sx + cx / 2));
  };
}
