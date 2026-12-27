// 拍到 core — colour lookup tables (LUT): the .cube / .3dl / HaldCLUT files that Lightroom,
// Photoshop, DaVinci Resolve and film-look packs use.
// In memory a 3D table is size³ RGB triples with red changing fastest. That is the order of
// a .cube file and the layout of a WebGL 3D texture (x = red, y = green, z = blue).

/**
 * @typedef {object} Lut
 * @property {'3d'|'1d'} kind
 * @property {number} size  grid points per axis
 * @property {Float32Array} data  3d: size³×3 (red fastest); 1d: size×3
 * @property {number[]} min  input value that maps to the first grid point, per channel
 * @property {number[]} max  input value that maps to the last grid point, per channel
 * @property {string} [title]
 */

/** Larger tables are resampled down to this (65³ floats = 3.3 MB). */
export const MAX_LUT_SIZE = 65;
const MAX_1D_SIZE = 65536;

/** A table that changes nothing. */
export function identityLut(size = 33) {
  return bakeLut3d(size, (r, g, b, o) => { o[0] = r; o[1] = g; o[2] = b; });
}

/**
 * Build a 3D table by calling fn for every grid point.
 * @param {number} size
 * @param {(r:number,g:number,b:number,out:number[])=>void} fn inputs 0..1
 * @returns {Lut}
 */
export function bakeLut3d(size, fn) {
  const data = new Float32Array(size * size * size * 3);
  const o = [0, 0, 0], k = 1 / (size - 1);
  let i = 0;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    fn(r * k, g * k, b * k, o);
    data[i++] = o[0]; data[i++] = o[1]; data[i++] = o[2];
  }
  return { kind: '3d', size, data, min: [0, 0, 0], max: [1, 1, 1] };
}

const bad = (msg) => { const e = new Error(msg); e.name = 'LutError'; return e; };
const isNumberStart = (c) => (c >= 48 && c <= 57) || c === 45 || c === 43 || c === 46; // 0-9 - + .

/**
 * The numbers of a row. They are separated by spaces or tabs (anything after the third is
 * left alone). Some programs write commas: between the numbers ("0.1, 0.2, 0.3" or
 * "0.1,0.2,0.3"), or as the decimal mark ("0,25 0,5 0,75") on a computer set to a language
 * that uses one. A row that mixes the two cannot be told apart and gives NaN.
 * @param {string} line
 * @returns {number[]}
 */
function rowNumbers(line) {
  let t = line.split(/\s+/);
  if (line.indexOf(',') < 0) { // the usual case
    if (t.length > 3) t.length = 3;
    for (let k = 0; k < t.length; k++) t[k] = Number(t[k]);
    return t;
  }
  if (t.length === 1) t = line.split(','); // no spaces at all: the commas are between the numbers
  else if (t.length > 3) t.length = 3;
  return t.map((s) => {
    if (s.endsWith(',')) s = s.slice(0, -1);
    if (s.includes(',')) s = /^[-+]?\d*,\d+(e[-+]?\d+)?$/i.test(s) ? s.replace(',', '.') : 'x';
    return s === '' ? NaN : Number(s);
  });
}

/**
 * Parse an Adobe / IRIDAS / Resolve .cube file (3D, 1D, or a 1D shaper followed by a 3D table).
 * @param {string} text
 * @returns {Lut}
 */
export function parseCube(text) {
  let title = '', n1 = 0, n3 = 0;
  let min = [0, 0, 0], max = [1, 1, 1], range1 = null, range3 = null;
  let vals = new Float32Array(4096), count = 0;
  if (text.indexOf('\r') >= 0) text = text.replace(/\r\n?/g, '\n'); // Windows and old Mac line ends
  let pos = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const len = text.length;
  while (pos < len) {
    let end = text.indexOf('\n', pos);
    if (end < 0) end = len;
    const line = text.slice(pos, end).trim();
    pos = end + 1;
    if (!line || line.charCodeAt(0) === 35) continue; // '#'
    if (isNumberStart(line.charCodeAt(0))) {
      const t = rowNumbers(line);
      if (t.length !== 3) throw bad(`第 ${count / 3 + 1} 行数据不是三个数`);
      if (count + 3 > vals.length) { const n = new Float32Array(vals.length * 2); n.set(vals); vals = n; }
      for (let k = 0; k < 3; k++) {
        const v = t[k];
        // (a table holds colours: a value far outside 0..1 is a damaged file, and would not fit the table's number format)
        if (!Number.isFinite(v) || Math.abs(v) > 1e6) throw bad(`第 ${count / 3 + 1} 行有无法识别的数字`);
        vals[count++] = v;
      }
      continue;
    }
    const sp = line.search(/\s/);
    const key = (sp < 0 ? line : line.slice(0, sp)).toUpperCase();
    const rest = sp < 0 ? '' : line.slice(sp).trim();
    const nums = () => rowNumbers(rest);
    if (key === 'TITLE') title = rest.replace(/^"(.*)"$/, '$1');
    else if (key === 'LUT_1D_SIZE') n1 = parseInt(rest, 10);
    else if (key === 'LUT_3D_SIZE') n3 = parseInt(rest, 10);
    else if (key === 'DOMAIN_MIN') { const v = nums(); if (v.length >= 3 && v.every(Number.isFinite)) min = v.slice(0, 3); }
    else if (key === 'DOMAIN_MAX') { const v = nums(); if (v.length >= 3 && v.every(Number.isFinite)) max = v.slice(0, 3); }
    else if (key === 'LUT_1D_INPUT_RANGE') { const v = nums(); if (v.length >= 2 && v.every(Number.isFinite)) range1 = v; }
    else if (key === 'LUT_3D_INPUT_RANGE') { const v = nums(); if (v.length >= 2 && v.every(Number.isFinite)) range3 = v; }
    // other keywords (LUT_IN_VIDEO_RANGE …) are ignored
  }
  if (!(n1 > 0) && !(n3 > 0)) {
    // no size line: work it out from the number of rows
    const rows = count / 3, c = Math.round(Math.cbrt(rows));
    if (c >= 2 && c * c * c === rows) n3 = c;
    else throw bad('不是 .cube 文件：缺少 LUT_3D_SIZE');
  }
  if (n3 > 256 || n1 > MAX_1D_SIZE || n3 === 1 || n1 === 1 || !Number.isInteger(n1 || 0) || !Number.isInteger(n3 || 0)) throw bad('LUT 尺寸不对');
  const need1 = n1 > 0 ? n1 * 3 : 0, need3 = n3 > 0 ? n3 * n3 * n3 * 3 : 0;
  if (count !== need1 + need3) throw bad(`数据行数不对：应有 ${(need1 + need3) / 3} 行，实际 ${count / 3} 行`);
  for (let k = 0; k < 3; k++) if (!(max[k] > min[k])) throw bad('DOMAIN_MIN / DOMAIN_MAX 不对');
  const dom = (range) => (range && range[1] > range[0]
    ? { min: [range[0], range[0], range[0]], max: [range[1], range[1], range[1]] } : { min, max });
  const one = need1 ? { kind: '1d', size: n1, data: vals.slice(0, need1), ...dom(range1), title } : null;
  if (!need3) return one;
  let cube = { kind: '3d', size: n3, data: vals.slice(need1, need1 + need3), ...dom(range3), title };
  if (one) {
    // shaper then cube: bake both into one table over the shaper's input range
    const s1 = lutSampler(one), s3 = lutSampler(cube), t = [0, 0, 0];
    const size = Math.min(Math.max(n3, 33), MAX_LUT_SIZE);
    const lo = one.min, hi = one.max;
    cube = bakeLut3d(size, (r, g, b, o) => {
      s1(lo[0] + r * (hi[0] - lo[0]), lo[1] + g * (hi[1] - lo[1]), lo[2] + b * (hi[2] - lo[2]), t);
      s3(t[0], t[1], t[2], o);
    });
    cube.min = lo.slice(); cube.max = hi.slice(); cube.title = title;
  }
  return cube.size > MAX_LUT_SIZE ? resampleLut(cube, MAX_LUT_SIZE) : cube;
}

/**
 * Parse an Autodesk / Lustre .3dl file: an optional line of grid positions, then size³
 * integer triples with blue changing fastest. Read the way OpenColorIO reads it:
 *  - lines that are not all numbers are keywords (3DMESH, Mesh 4 12, LUT8, gamma 1.0) or
 *    comments, and are passed over;
 *  - the output depth comes from "Mesh <in> <out>" when it is there, else from the largest
 *    value, allowing values to overshoot up to twice the nominal white;
 *  - a first line that is not an even ramp is a shaper curve applied before the table.
 * @param {string} text
 * @returns {Lut}
 */
export function parse3dl(text) {
  let grid = null, depth = 0;
  const vals = [];
  for (let line of text.split(/\r\n|\n|\r/)) {
    line = line.trim();
    if (!line || line[0] === '#' || line[0] === '<') continue;
    if (/^mesh\b/i.test(line)) { const t = line.split(/\s+/); if (+t[2] > 0 && +t[2] <= 16) depth = +t[2]; continue; }
    const t = line.split(/[\s,]+/).filter(Boolean).map(Number);
    if (t.some((v) => !Number.isFinite(v))) continue; // a keyword line
    if (t.length === 3) vals.push(t[0], t[1], t[2]);
    else if (t.length > 3) { if (grid || vals.length) throw bad('数据行不是三个数'); grid = t; }
    // (one or two numbers alone on a line: not data)
  }
  // (a 3×3×3 table's grid line has three numbers too, and was taken for a data row)
  if (!grid && vals.length === 28 * 3) grid = vals.splice(0, 3);
  const rows = vals.length / 3;
  const size = Math.round(Math.cbrt(rows));
  if (size < 2 || size * size * size !== rows) throw bad(`数据行数不对：${rows} 行不是一个立方体`);
  const white = (top) => (top <= 1 ? 1 : top <= 511 ? 255 : top <= 2047 ? 1023 : top <= 8191 ? 4095 : 65535);
  let top = 0;
  for (const v of vals) { if (v < 0) throw bad('数据里有负数'); if (v > top) top = v; }
  const scale = depth ? 2 ** depth - 1 : white(top);
  const data = new Float32Array(rows * 3);
  // file order: red outermost, blue innermost → memory order: red fastest
  let i = 0;
  for (let r = 0; r < size; r++) for (let g = 0; g < size; g++) for (let b = 0; b < size; b++) {
    const o = ((b * size + g) * size + r) * 3;
    data[o] = vals[i++] / scale; data[o + 1] = vals[i++] / scale; data[o + 2] = vals[i++] / scale;
  }
  let lut = { kind: '3d', size, data, min: [0, 0, 0], max: [1, 1, 1] };
  if (grid && grid.length >= 2) {
    // the first line: even steps from black to white mean "nothing to do"; anything else is a curve
    const gw = white(Math.max(...grid)), n = grid.length;
    const even = grid.every((v, k) => Math.abs(v / gw - k / (n - 1)) <= 2 / gw + 1e-6);
    if (!even) {
      const curve = new Float32Array(n * 3);
      grid.forEach((v, k) => { curve[k * 3] = curve[k * 3 + 1] = curve[k * 3 + 2] = v / gw; });
      const s1 = lutSampler({ kind: '1d', size: n, data: curve, min: [0, 0, 0], max: [1, 1, 1] }), s3 = lutSampler(lut), t = [0, 0, 0];
      lut = bakeLut3d(Math.min(Math.max(size, 33), MAX_LUT_SIZE), (r, g, b, o) => { s1(r, g, b, t); s3(t[0], t[1], t[2], o); });
    }
  }
  return lut.size > MAX_LUT_SIZE ? resampleLut(lut, MAX_LUT_SIZE) : lut;
}

/**
 * A HaldCLUT picture (level L: L³ × L³ pixels, cube size L²) as a table.
 * @param {Uint8Array|Uint8ClampedArray} rgba pixels, 4 bytes each
 * @param {number} width
 * @param {number} height
 * @returns {Lut}
 */
export function lutFromHald(rgba, width, height) {
  const level = Math.round(Math.cbrt(width));
  if (width !== height || level < 2 || level * level * level !== width) throw bad('不是 HaldCLUT 图片：应是正方形，边长为 8、27、64、125、216、512 等');
  const size = level * level, n = size * size * size;
  if (rgba.length < n * 4) throw bad('HaldCLUT 图片数据不完整');
  if (!looksLikeHald(rgba, size)) throw bad('这张图片不是 HaldCLUT：它是一张普通图片，不是颜色表');
  const data = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    data[i * 3] = rgba[i * 4] / 255; data[i * 3 + 1] = rgba[i * 4 + 1] / 255; data[i * 3 + 2] = rgba[i * 4 + 2] / 255;
  }
  const lut = { kind: '3d', size, data, min: [0, 0, 0], max: [1, 1, 1] };
  return size > MAX_LUT_SIZE ? resampleLut(lut, MAX_LUT_SIZE) : lut;
}

/**
 * Is this picture a colour table? Any square picture of a fitting size (a 512×512 logo …)
 * has the right shape. In a table, what comes out follows what goes in — in a strong look, a
 * black-and-white one, a negative, even with the channels swapped: brightness goes up and
 * down with the brightness of the cell's own colour, or red and green each drive one of the
 * channels. In a photo or a logo the pixels have nothing to do with the cell they sit in.
 * (Blue alone would not tell: it runs from top to bottom of the picture, as the light in many
 * photos does.)
 */
function looksLikeHald(rgba, size) {
  const n = size * size * size;
  let step = 1;
  for (const p of [1, 3, 7, 13, 31, 61, 127]) { step = p; if (n / p <= 300000 && size % p !== 0) break; }
  // sums for the correlations of (cell brightness, cell red, cell green) with (brightness, r, g, b) of the pixel
  const N = 3, M = 4, sx = new Float64Array(N), sxx = new Float64Array(N), sy = new Float64Array(M), syy = new Float64Array(M), sxy = new Float64Array(N * M);
  const x = [0, 0, 0], y = [0, 0, 0, 0];
  let count = 0;
  for (let i = 0; i < n; i += step) {
    const r = (i % size) / (size - 1), g = (Math.floor(i / size) % size) / (size - 1), b = Math.floor(i / (size * size)) / (size - 1);
    x[0] = 0.2126 * r + 0.7152 * g + 0.0722 * b; x[1] = r; x[2] = g;
    y[1] = rgba[i * 4] / 255; y[2] = rgba[i * 4 + 1] / 255; y[3] = rgba[i * 4 + 2] / 255;
    y[0] = 0.2126 * y[1] + 0.7152 * y[2] + 0.0722 * y[3];
    for (let a = 0; a < N; a++) { sx[a] += x[a]; sxx[a] += x[a] * x[a]; for (let c = 0; c < M; c++) sxy[a * M + c] += x[a] * y[c]; }
    for (let c = 0; c < M; c++) { sy[c] += y[c]; syy[c] += y[c] * y[c]; }
    count += 1;
  }
  const corr = (a, c) => {
    const vx = sxx[a] - (sx[a] * sx[a]) / count, vy = syy[c] - (sy[c] * sy[c]) / count;
    return vx > 1e-9 && vy > 1e-9 ? Math.abs((sxy[a * M + c] - (sx[a] * sy[c]) / count) / Math.sqrt(vx * vy)) : 0;
  };
  const best = (a) => Math.max(corr(a, 1), corr(a, 2), corr(a, 3));
  return corr(0, 0) >= 0.5 || (best(1) >= 0.5 && best(2) >= 0.5);
}

/**
 * A fast sampler for one table: 3D uses tetrahedral interpolation (what Adobe Camera Raw and
 * the DNG SDK use for profile tables), 1D interpolates each channel. Inputs outside the
 * table's domain are clamped.
 * @param {Lut} lut
 * @returns {(r:number,g:number,b:number,out:number[])=>number[]}
 */
export function lutSampler(lut) {
  const { size: N, data, min, max } = lut;
  const s0 = (N - 1) / (max[0] - min[0]), s1 = (N - 1) / (max[1] - min[1]), s2 = (N - 1) / (max[2] - min[2]);
  const m0 = min[0], m1 = min[1], m2 = min[2], top = N - 1, last = N - 2;
  if (lut.kind === '1d') {
    return (r, g, b, out) => {
      let x = (r - m0) * s0; x = x < 0 ? 0 : x > top ? top : x;
      let i = x | 0; if (i > last) i = last;
      let f = x - i;
      out[0] = data[i * 3] + (data[i * 3 + 3] - data[i * 3]) * f;
      x = (g - m1) * s1; x = x < 0 ? 0 : x > top ? top : x;
      i = x | 0; if (i > last) i = last; f = x - i;
      out[1] = data[i * 3 + 1] + (data[i * 3 + 4] - data[i * 3 + 1]) * f;
      x = (b - m2) * s2; x = x < 0 ? 0 : x > top ? top : x;
      i = x | 0; if (i > last) i = last; f = x - i;
      out[2] = data[i * 3 + 2] + (data[i * 3 + 5] - data[i * 3 + 2]) * f;
      return out;
    };
  }
  const R = 3, G = 3 * N, B = 3 * N * N, RGB = R + G + B;
  return (r, g, b, out) => {
    let x = (r - m0) * s0, y = (g - m1) * s1, z = (b - m2) * s2;
    x = x < 0 ? 0 : x > top ? top : x; y = y < 0 ? 0 : y > top ? top : y; z = z < 0 ? 0 : z > top ? top : z;
    let xi = x | 0, yi = y | 0, zi = z | 0;
    if (xi > last) xi = last; if (yi > last) yi = last; if (zi > last) zi = last;
    const fr = x - xi, fg = y - yi, fb = z - zi;
    // walk from the cube's low corner to its high corner along the largest fraction first
    let o1, o2, f1, f2, f3;
    if (fg >= fr) {
      if (fb >= fg) { o1 = B; o2 = B + G; f1 = fb; f2 = fg; f3 = fr; }
      else if (fb >= fr) { o1 = G; o2 = B + G; f1 = fg; f2 = fb; f3 = fr; }
      else { o1 = G; o2 = G + R; f1 = fg; f2 = fr; f3 = fb; }
    } else if (fb >= fr) { o1 = B; o2 = B + R; f1 = fb; f2 = fr; f3 = fg; }
    else if (fb >= fg) { o1 = R; o2 = B + R; f1 = fr; f2 = fb; f3 = fg; }
    else { o1 = R; o2 = G + R; f1 = fr; f2 = fg; f3 = fb; }
    const w0 = 1 - f1, w1 = f1 - f2, w2 = f2 - f3;
    const p = (zi * N + yi) * N * 3 + xi * 3;
    out[0] = w0 * data[p] + w1 * data[p + o1] + w2 * data[p + o2] + f3 * data[p + RGB];
    out[1] = w0 * data[p + 1] + w1 * data[p + o1 + 1] + w2 * data[p + o2 + 1] + f3 * data[p + RGB + 1];
    out[2] = w0 * data[p + 2] + w1 * data[p + o1 + 2] + w2 * data[p + o2 + 2] + f3 * data[p + RGB + 2];
    return out;
  };
}

/** Sample once (use lutSampler in loops). */
export function sampleLut(lut, r, g, b, out = [0, 0, 0]) { return lutSampler(lut)(r, g, b, out); }

/** The same table on another grid size (always 3D, same input domain). */
export function resampleLut(lut, size) {
  const s = lutSampler(lut), lo = lut.min, hi = lut.max;
  const out = bakeLut3d(size, (r, g, b, o) => s(lo[0] + r * (hi[0] - lo[0]), lo[1] + g * (hi[1] - lo[1]), lo[2] + b * (hi[2] - lo[2]), o));
  out.min = lo.slice(); out.max = hi.slice();
  if (lut.title) out.title = lut.title;
  return out;
}

/** A 3D table from any table (1D tables become 3D), at most MAX_LUT_SIZE per side. */
export function toLut3d(lut, size) {
  if (lut.kind === '3d' && (!size || size === lut.size)) return lut;
  return resampleLut(lut, size || Math.min(Math.max(lut.kind === '1d' ? 33 : lut.size, 17), MAX_LUT_SIZE));
}

/** True when every output is grey (a black-and-white table). */
export function lutIsMono(lut, eps = 0.004) {
  const d = lut.data;
  for (let i = 0; i < d.length; i += 3) if (Math.abs(d[i] - d[i + 1]) > eps || Math.abs(d[i + 1] - d[i + 2]) > eps) return false;
  return true;
}

/** Largest difference from the identity table (0 = changes nothing). */
export function lutStrength(lut) {
  const { size: N, data, min, max } = lut;
  let worst = 0;
  if (lut.kind === '1d') {
    for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(data[i * 3 + c] - (min[c] + (i / (N - 1)) * (max[c] - min[c]))));
    return worst;
  }
  let i = 0;
  for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) {
    worst = Math.max(worst,
      Math.abs(data[i++] - (min[0] + (r / (N - 1)) * (max[0] - min[0]))),
      Math.abs(data[i++] - (min[1] + (g / (N - 1)) * (max[1] - min[1]))),
      Math.abs(data[i++] - (min[2] + (b / (N - 1)) * (max[2] - min[2]))));
  }
  return worst;
}

const fmt = (v) => (Object.is(v, -0) ? 0 : v).toFixed(6);
/** .cube titles are ASCII: other characters would break stricter readers. */
const asciiTitle = (s) => String(s || '').replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'").trim();

/**
 * Write a table as a .cube file (opens in Lightroom / Camera Raw profile creation, Photoshop,
 * Resolve, Premiere, Final Cut …).
 * @param {Lut} lut
 * @param {{title?:string, comment?:string}} [o]
 */
export function serializeCube(lut, o = {}) {
  const out = [];
  const title = asciiTitle(o.title ?? lut.title);
  if (title) out.push(`TITLE "${title}"`);
  for (const line of String(o.comment || '').split('\n')) if (line.trim()) out.push(`# ${line.trim()}`);
  out.push(lut.kind === '1d' ? `LUT_1D_SIZE ${lut.size}` : `LUT_3D_SIZE ${lut.size}`);
  out.push(`DOMAIN_MIN ${lut.min.map(fmt).join(' ')}`, `DOMAIN_MAX ${lut.max.map(fmt).join(' ')}`, '');
  const d = lut.data;
  for (let i = 0; i < d.length; i += 3) out.push(`${fmt(d[i])} ${fmt(d[i + 1])} ${fmt(d[i + 2])}`);
  return out.join('\n') + '\n';
}

/** What a file is, from its name: 'cube' | '3dl' | 'xmp' | 'lrtemplate' | 'hald' | 'dng' | 'zip' | 'image' | null. */
export function lutFileKind(name = '') {
  const ext = String(name).toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  return { cube: 'cube', '3dl': '3dl', xmp: 'xmp', lrtemplate: 'lrtemplate', png: 'hald', dng: 'dng', zip: 'zip',
    jpg: 'image', jpeg: 'image', webp: 'image', heic: 'image' }[ext] || null;
}
