// Lightroom's white balance shift for pictures that are already rendered (JPEG, not raw):
// IncrementalTemperature and IncrementalTint, each -100 .. +100, 0 = unchanged.
//
// The form that fits Lightroom's output on the colour lattice (scripts/lrcal/fit_wb.py):
//
//   1. Undo the highlight shoulder. The largest and the smallest ProPhoto channel go through one curve,
//      the middle channel keeps its place between them, so the hue does not move.
//   2. Adapt the white point there: to a cone-like space (very close to the Bradford one), a gain on each
//      of the three cone signals, and back. The gains are scaled so the smallest one is exactly 1.
//      Nothing gets darker, and because the curve ends at white, white stays white and black stays black.
//   3. Put the shoulder back, again keeping the hue. This is what makes bright colours roll off softly
//      instead of clipping, and why a colour next to white hardly changes.
//
// The two sliders move the white point in the CIE 1960 (u, v) plane. Temperature follows a bent line from
// blue to yellow, Tint a nearly straight line across it from green to magenta. The two are not independent:
// a positive Tint makes the same Temperature move stronger, a negative Tint makes it weaker. One mixed
// term covers that. Minus and plus are not mirror images of each other (Temperature -100 is a far bigger
// move than +100), so each line is a cubic through 0.
//
// The result is continuous through 0 but has a small corner there, as Lightroom has: on one side of 0 the
// blue signal is the one that stays put, on the other side the red one.
//
// Every number between the two markers is fitted; regenerate them with fit_wb.py --write.

// <fitted>
const CURVE = [0, 0.0009, 0.0004, -0.1667, -0.384, -0.5826, -0.7612, -0.8965, -0.9997, -1.0822, -1.1562, -1.2236, -1.2787, -1.3295, -1.3728, -1.4146, -1.4445, -1.4651, -1.478, -1.4792, -1.4758, -1.4599, -1.4406, -1.4063, -1.3538, -1.2886, -1.195, -1.0769, -0.9045, -0.6171];
const CONE = [0.810775, 0.309861, -0.120636, -0.109232, 1.109825, -0.000594, 0.021462, -0.074112, 1.05265];
const CONE_INV = [1.186389, -0.32217, 0.135781, 0.116759, 0.86937, 0.013871, -0.015968, 0.067777, 0.948192];
const XYZ_CONE = [0.922507, 0.260082, -0.181265, -0.751429, 1.701722, 0.027654, 0.069248, -0.117259, 1.272996];
const UV0 = [0.20916, 0.325382];
const TEMP_UV = [[-0.062445, 0.031825, 0.001855], [-0.056993, -0.007616, 0.012694]];
const TINT_UV = [[-0.020085, 0.002991, -0.012619], [0.020647, -0.001183, 0.012521]];
const MIX_UV = [-0.022119, -0.017199];
// </fitted>

const N = 1025; // size of the lookup table for the curve
const GAMMA = 2.2; // the curve nodes are evenly spaced in value ** (1 / GAMMA)
const FLOOR = 0.02; // no cone white below this share of the largest one, so no gain above 50

// The curve as a table: TX[k] is a linear value, TU[k] the same value with the shoulder undone.
// CURVE holds log(TU / TX) at evenly spaced nodes.
const TX = new Float64Array(N);
const TU = new Float64Array(N);
{
  const last = CURVE.length - 1;
  for (let k = 0; k < N; k++) {
    const t = k / (N - 1);
    const p = t * last;
    const i = Math.min(last - 1, Math.floor(p));
    const x = Math.pow(t, GAMMA);
    const u = x * Math.exp(CURVE[i] + (CURVE[i + 1] - CURVE[i]) * (p - i));
    TX[k] = x;
    TU[k] = k ? Math.max(u, TU[k - 1] + 1e-12) : u; // always rising, so it can be read backwards
  }
}

// Linear value -> value with the shoulder undone.
function undo(v) {
  const a = Math.abs(v);
  if (a >= 1) return Math.sign(v) * TU[N - 1];
  let k = Math.min(N - 2, Math.floor(Math.pow(a, 1 / GAMMA) * (N - 1)));
  while (k > 0 && TX[k] > a) k--;
  while (k < N - 2 && TX[k + 1] <= a) k++;
  const u = TU[k] + ((a - TX[k]) / (TX[k + 1] - TX[k])) * (TU[k + 1] - TU[k]);
  return v < 0 ? -u : u;
}

// The way back. Anything above the end of the curve is white.
function redo(v) {
  const a = Math.abs(v);
  if (a >= TU[N - 1]) return Math.sign(v);
  let lo = 0;
  let hi = N - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (TU[m] <= a) lo = m;
    else hi = m;
  }
  const x = TX[lo] + ((a - TU[lo]) / (TU[hi] - TU[lo])) * (TX[hi] - TX[lo]);
  return v < 0 ? -x : x;
}

// Send the largest and the smallest channel through fn; the middle one keeps its relative place.
function keepHue(fn, c) {
  const mx = Math.max(c[0], c[1], c[2]);
  const mn = Math.min(c[0], c[1], c[2]);
  const a = fn(mn);
  const k = (fn(mx) - a) / Math.max(mx - mn, 1e-12);
  c[0] = a + (c[0] - mn) * k;
  c[1] = a + (c[1] - mn) * k;
  c[2] = a + (c[2] - mn) * k;
}

// The three cone gains for a slider pair. Smallest gain is 1.
function gains(temp, tint) {
  const a = Math.max(-1, Math.min(1, temp / 100)); // the sliders stop at -100 and +100
  const b = Math.max(-1, Math.min(1, tint / 100));
  const move = (p, q, m) =>
    p[0] * a + p[1] * a * a + p[2] * a * a * a + q[0] * b + q[1] * b * b + q[2] * b * b * b + m * a * b;
  // where the sliders put the white point, in CIE 1960 u, v
  const u = UV0[0] + move(TEMP_UV[0], TINT_UV[0], MIX_UV[0]);
  const v = UV0[1] + move(TEMP_UV[1], TINT_UV[1], MIX_UV[1]);
  // u, v -> x, y -> XYZ with Y = 1 -> cone signals of that white
  const d = 2 * u - 8 * v + 4;
  const x = (3 * u) / d;
  const y = (2 * v) / d;
  const X = x / y;
  const Z = (1 - x - y) / y;
  const w = [0, 3, 6].map((i) => XYZ_CONE[i] * X + XYZ_CONE[i + 1] + XYZ_CONE[i + 2] * Z);
  const top = Math.max(w[0], w[1], w[2]);
  return w.map((wi) => top / Math.max(wi, FLOOR * top));
}

/**
 * White balance shift of a rendered picture.
 * @param {object} s  settings; reads IncrementalTemperature and IncrementalTint (-100 .. +100)
 * @returns {null | ((c: number[]) => void)}  null when both are 0; otherwise a function that changes one
 *   colour c = [r, g, b] (linear ProPhoto RGB, values >= 0) in place
 */
export function wbOp(s) {
  const temp = Number(s && s.IncrementalTemperature) || 0;
  const tint = Number(s && s.IncrementalTint) || 0;
  if (!temp && !tint) return null;

  // "to cones, gain, back" as one matrix
  const g = gains(temp, tint);
  const m = new Array(9);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      let sum = 0;
      for (let k = 0; k < 3; k++) sum += CONE_INV[3 * i + k] * g[k] * CONE[3 * k + j];
      m[3 * i + j] = sum;
    }
  }

  return (c) => {
    // The curve is measured up to white. A colour brighter than that is handled as a scaled copy.
    const top = Math.max(1, c[0], c[1], c[2]);
    c[0] /= top;
    c[1] /= top;
    c[2] /= top;
    keepHue(undo, c);
    const r = c[0];
    const gr = c[1];
    const b = c[2];
    c[0] = m[0] * r + m[1] * gr + m[2] * b;
    c[1] = m[3] * r + m[4] * gr + m[5] * b;
    c[2] = m[6] * r + m[7] * gr + m[8] * b;
    keepHue(redo, c);
    c[0] *= top;
    c[1] *= top;
    c[2] *= top;
  };
}
