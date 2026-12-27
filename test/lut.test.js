import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  identityLut, bakeLut3d, parseCube, parse3dl, lutFromHald, lutSampler, sampleLut, resampleLut, toLut3d,
  lutIsMono, lutStrength, serializeCube, lutFileKind, MAX_LUT_SIZE,
} from '../core/lut.js';

const rnd = (seed) => () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
const worstDiff = (lut, fn, n = 3000) => {
  const s = lutSampler(lut), r = rnd(7), o = [0, 0, 0], e = [0, 0, 0];
  let worst = 0;
  for (let i = 0; i < n; i++) {
    const c = [r(), r(), r()];
    s(c[0], c[1], c[2], o); fn(c[0], c[1], c[2], e);
    worst = Math.max(worst, Math.abs(o[0] - e[0]), Math.abs(o[1] - e[1]), Math.abs(o[2] - e[2]));
  }
  return worst;
};

test('identity table changes nothing; tetrahedral interpolation is exact for straight-line colour changes', () => {
  assert.ok(lutStrength(identityLut(17)) < 1e-6);
  assert.ok(worstDiff(identityLut(5), (r, g, b, o) => { o[0] = r; o[1] = g; o[2] = b; }) < 1e-6);
  const fn = (r, g, b, o) => { o[0] = 0.2 * r + 0.5 * g + 0.1 * b + 0.05; o[1] = 0.9 * g; o[2] = 0.3 * r + 0.6 * b; };
  assert.ok(worstDiff(bakeLut3d(9, fn), fn) < 1e-6);
});

test('tables are stored red-fastest; inputs outside the domain are clamped', () => {
  const lut = bakeLut3d(3, (r, g, b, o) => { o[0] = r; o[1] = g * 0.5; o[2] = 1 - b; });
  // second entry = red one step up
  assert.deepEqual([...lut.data.slice(3, 6)], [0.5, 0, 1]);
  assert.deepEqual(sampleLut(lut, 2, -1, 0.5).map((v) => +v.toFixed(6)), [1, 0, 0.5]);
});

test('.cube: round trip, title, comments, Windows line ends, missing size line, domain', () => {
  const lut = bakeLut3d(9, (r, g, b, o) => { o[0] = r ** 0.8; o[1] = g * 0.9 + 0.05; o[2] = b * b; });
  const text = serializeCube(lut, { title: '测试 "A"', comment: 'line one\nline two' });
  assert.match(text, /^TITLE "__ 'A'"\n# line one\n# line two\nLUT_3D_SIZE 9\n/);
  const back = parseCube(text);
  assert.equal(back.size, 9);
  assert.ok(back.data.every((v, i) => Math.abs(v - lut.data[i]) < 1e-6));
  const rows = Array.from({ length: 8 }, (_, i) => `${i & 1} ${(i >> 1) & 1} ${(i >> 2) & 1}`);
  const bare = parseCube('\ufeff# made on Windows\r\n' + rows.join('\r\n') + '\r\n');
  assert.equal(bare.size, 2);
  assert.equal(lutStrength(bare), 0);
  const dom = parseCube('LUT_3D_SIZE 2\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2\n' + rows.map((r) => r.split(' ').map((v) => v * 2).join(' ')).join('\n'));
  assert.deepEqual(dom.max, [2, 2, 2]);
  assert.deepEqual(sampleLut(dom, 1, 0.5, 2).map((v) => +v.toFixed(6)), [1, 0.5, 2]);
  assert.equal(lutStrength(dom), 0);
});

test('.cube: 1D tables, and a 1D shaper followed by a 3D table baked into one', () => {
  const one = parseCube('LUT_1D_SIZE 3\n0 0 0\n0.25 0.5 0.75\n1 1 1\n');
  assert.equal(one.kind, '1d');
  assert.ok(Math.abs(sampleLut(one, 0.5, 0.5, 0.5)[0] - 0.25) < 1e-6);
  assert.ok(Math.abs(sampleLut(one, 0.25, 0.25, 0.25)[1] - 0.25) < 1e-6);
  assert.equal(toLut3d(one).kind, '3d');
  // shaper squares the value, cube inverts it
  let text = 'LUT_1D_SIZE 33\nLUT_3D_SIZE 2\n';
  for (let i = 0; i < 33; i++) { const v = (i / 32) ** 2; text += `${v} ${v} ${v}\n`; }
  for (let i = 0; i < 8; i++) text += `${1 - (i & 1)} ${1 - ((i >> 1) & 1)} ${1 - ((i >> 2) & 1)}\n`;
  const both = parseCube(text);
  assert.equal(both.kind, '3d');
  const out = sampleLut(both, 0.5, 0, 1);
  assert.ok(Math.abs(out[0] - 0.75) < 0.01 && Math.abs(out[1] - 1) < 1e-6 && Math.abs(out[2]) < 1e-6, String(out));
});

test('.cube: broken files say what is wrong', () => {
  assert.throws(() => parseCube('LUT_3D_SIZE 2\n0 0 0\n1 1 1\n'), /数据行数不对/);
  assert.throws(() => parseCube('hello\nworld\n'), /缺少 LUT_3D_SIZE/);
  assert.throws(() => parseCube('LUT_3D_SIZE 2\n0 0\n'), /不是三个数/);
  assert.throws(() => parseCube('LUT_3D_SIZE 2\n0 0 x\n'), /无法识别/);
});

test('.cube: tables larger than the limit are resampled down', () => {
  const big = bakeLut3d(70, (r, g, b, o) => { o[0] = r * r; o[1] = g; o[2] = b; });
  const back = parseCube(serializeCube(big));
  assert.equal(back.size, MAX_LUT_SIZE);
  assert.ok(Math.abs(sampleLut(back, 0.5, 0.3, 0.9)[0] - 0.25) < 0.002);
});

test('.3dl: blue changes fastest in the file, depth from the largest value', () => {
  let text = '0 64 128 192 256 320 384 448 512 576 640 704 768 832 896 960 1023\n';
  for (let r = 0; r < 17; r++) for (let g = 0; g < 17; g++) for (let b = 0; b < 17; b++) text += `${Math.round((r / 16) * 4095)} ${Math.round((g / 16) * 2047)} ${Math.round((b / 16) * 4095)}\n`;
  const lut = parse3dl(text);
  assert.equal(lut.size, 17);
  const o = sampleLut(lut, 0.25, 0.5, 0.75);
  assert.ok(Math.abs(o[0] - 0.25) < 1e-3 && Math.abs(o[1] - 0.25) < 1e-3 && Math.abs(o[2] - 0.75) < 1e-3, String(o));
  assert.throws(() => parse3dl('0 1 2\n3 4 5\n'), /不是一个立方体/);
});

test('.3dl as other programs write it: keyword lines, values above white, a shaper line', () => {
  const ramp = (n, max) => Array.from({ length: n }, (_, i) => Math.round((i * max) / (n - 1)));
  const rows = (n, max, k = 1) => {
    const out = [];
    for (let r = 0; r < n; r++) for (let g = 0; g < n; g++) for (let b = 0; b < n; b++) out.push([r, g, b].map((v) => Math.round(((v * max) / (n - 1)) * k)).join(' '));
    return out;
  };
  const near = (lut, at, want, eps = 2e-3) => { const o = sampleLut(lut, ...at); assert.ok(o.every((v, i) => Math.abs(v - want[i]) < eps), `${at} -> ${o}`); };
  // Lustre, Nuke and OpenColorIO start with "3DMESH" and "Mesh <input bits> <output bits>", and end with keywords
  const lustre = parse3dl(['#Tokens required by applications - do not edit', '3DMESH', 'Mesh 4 12', ramp(17, 1023).join(' '), '', ...rows(17, 4095), '', 'LUT8', 'gamma 1.0', ''].join('\n'));
  assert.equal(lustre.size, 17);
  near(lustre, [0.2, 0.5, 0.9], [0.2, 0.5, 0.9]);
  // the Mesh line says 12 bit, also when the look is so dark that no value passes 1023
  near(parse3dl(['3DMESH', 'Mesh 4 12', ramp(17, 1023).join(' '), ...rows(17, 4095, 0.2)].join('\n')), [1, 1, 1], [0.2, 0.2, 0.2]);
  // no Mesh line: the depth is guessed from the largest value, which may pass white a little
  near(parse3dl([ramp(17, 1023).join(' '), ...rows(17, 4095, 1.02)].join('\n')), [1, 1, 1], [1.02, 1.02, 1.02]);
  near(parse3dl([ramp(17, 1023).join(' '), ...rows(17, 1023)].join('\n')), [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]);
  // a 3×3×3 table: its grid line has three numbers like a data row
  const tiny = parse3dl(['0 512 1023', ...rows(3, 4095)].join('\n'));
  assert.equal(tiny.size, 3);
  near(tiny, [1, 0, 0.5], [1, 0, 0.5]);
  // a first line that is not an even ramp is a curve applied before the table (here: a gamma 2 curve)
  const bent = parse3dl([ramp(17, 1023).map((v) => Math.round((v / 1023) ** 2 * 1023)).join(' '), ...rows(17, 4095)].join('\n'));
  near(bent, [0.5, 0.25, 1], [0.25, 0.0625, 1], 6e-3);
  // tabs, Windows line ends, commas
  assert.equal(parse3dl([ramp(17, 1023).join('\t'), ...rows(17, 4095).map((l) => l.replace(/ /g, '\t'))].join('\r\n')).size, 17);
  assert.throws(() => parse3dl(['3DMESH', 'Mesh 4 12', ramp(17, 1023).join(' '), ...rows(17, 4095).slice(0, 369)].join('\n')), /不是一个立方体/);
  assert.throws(() => parse3dl([ramp(17, 1023).join(' '), ...rows(17, 4095), ramp(17, 1023).join(' ')].join('\n')), /不是三个数/);
});

test('HaldCLUT picture: level 4 is a 64×64 picture holding a 16³ table', () => {
  const size = 16, W = 64, px = new Uint8ClampedArray(W * W * 4);
  let i = 0;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) { px[i++] = Math.round((r / 15) * 255); px[i++] = Math.round((g / 15) * 255); px[i++] = 255 - Math.round((b / 15) * 255); px[i++] = 255; }
  const lut = lutFromHald(px, W, W);
  assert.equal(lut.size, 16);
  const o = sampleLut(lut, 0.2, 0.6, 0.9);
  assert.ok(Math.abs(o[0] - 0.2) < 0.01 && Math.abs(o[1] - 0.6) < 0.01 && Math.abs(o[2] - 0.1) < 0.01, String(o));
  assert.throws(() => lutFromHald(px, 60, 60), /HaldCLUT/);
});

test('HaldCLUT: an ordinary square picture of a fitting size is not a table; strong tables still are', () => {
  const size = 16, W = 64;
  const picture = (px) => { const out = new Uint8ClampedArray(W * W * 4); for (let i = 0; i < W * W; i++) { const c = px(i % W, Math.floor(i / W)); out[i * 4] = c[0]; out[i * 4 + 1] = c[1]; out[i * 4 + 2] = c[2]; out[i * 4 + 3] = 255; } return out; };
  const table = (fn) => picture((x, y) => { const i = y * W + x, o = fn((i % size) / 15, (Math.floor(i / size) % size) / 15, Math.floor(i / (size * size)) / 15); return o.map((v) => Math.round(Math.min(Math.max(v, 0), 1) * 255)); });
  // a logo: white, a dark disc, a red bar
  const logo = picture((x, y) => (Math.hypot(x - 32, y - 28) < 18 ? [30, 30, 40] : y > 52 ? [220, 30, 30] : [255, 255, 255]));
  assert.throws(() => lutFromHald(logo, W, W), /不是 HaldCLUT/);
  // a photo-like picture: bright at the top, dark at the bottom (blue in a table also runs top to bottom)
  assert.throws(() => lutFromHald(picture((x, y) => { const v = 255 - y * 4; return [v, v, Math.min(255, v + 20)]; }), W, W), /不是 HaldCLUT/);
  assert.throws(() => lutFromHald(picture(() => [128, 128, 128]), W, W), /不是 HaldCLUT/);
  // tables: black and white, a negative, channels swapped, a heavy fade
  const y = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  assert.ok(lutIsMono(lutFromHald(table((r, g, b) => [y(r, g, b), y(r, g, b), y(r, g, b)]), W, W)));
  assert.ok(Math.abs(sampleLut(lutFromHald(table((r, g, b) => [1 - r, 1 - g, 1 - b]), W, W), 0.2, 0.2, 0.2)[0] - 0.8) < 0.01);
  assert.ok(Math.abs(sampleLut(lutFromHald(table((r, g, b) => [b, r, g]), W, W), 1, 0, 0)[1] - 1) < 0.01);
  assert.equal(lutFromHald(table((r, g, b) => [0.3 + r * 0.3, 0.3 + g * 0.25, 0.35 + b * 0.2]), W, W).size, 16);
});

test('.cube numbers: commas between numbers or as the decimal mark are read; values no table can hold are refused', () => {
  const rows = (fmt) => { let t = 'LUT_3D_SIZE 2\n'; for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) t += fmt(r * 0.25, g * 0.5, b) + '\n'; return t; };
  const want = [0.25, 0.5, 1];
  const check = (text) => assert.deepEqual(Array.from(sampleLut(parseCube(text), 1, 1, 1)).map((v) => +v.toFixed(4)), want);
  check(rows((r, g, b) => `${r.toFixed(6)} ${g.toFixed(6)} ${b.toFixed(6)}`));
  check(rows((r, g, b) => `${r.toFixed(6)}, ${g.toFixed(6)}, ${b.toFixed(6)}`));
  check(rows((r, g, b) => `${r.toFixed(6)},${g.toFixed(6)},${b.toFixed(6)}`));
  check(rows((r, g, b) => `${r.toFixed(6)}\t${g.toFixed(6)}\t${b.toFixed(6)}`.replace(/\./g, ','))); // 0,250000 0,500000 1,000000
  assert.throws(() => parseCube('LUT_3D_SIZE 2\n1e39 0 0\n' + '0 0 0\n'.repeat(7)), /无法识别的数字/);
  assert.throws(() => parseCube('LUT_3D_SIZE 2\nInfinity 0 0\n' + '0 0 0\n'.repeat(7)), /数据行数不对/); // not a number at all: not a data row
  assert.throws(() => parseCube('LUT_3D_SIZE 2\n0,2,5 0 0\n' + '0 0 0\n'.repeat(7)), /无法识别的数字/);
  assert.throws(() => parseCube('LUT_3D_SIZE 2\n0,1,0,2,0,3\n' + '0 0 0\n'.repeat(7)), /不是三个数/); // commas both ways: cannot be told apart
  // the header in the same spelling
  const comma = parseCube('LUT_3D_SIZE 2\nDOMAIN_MIN 0,0 0,0 0,0\nDOMAIN_MAX 2,0 2,0 2,0\n' + '0,5 0,5 0,5\n'.repeat(8));
  assert.deepEqual([comma.min, comma.max], [[0, 0, 0], [2, 2, 2]]);
});

test('helpers: resample, mono check, strength, file kinds', () => {
  const lut = bakeLut3d(17, (r, g, b, o) => { const y = 0.3 * r + 0.6 * g + 0.1 * b; o[0] = o[1] = o[2] = y; });
  assert.ok(lutIsMono(lut));
  assert.ok(!lutIsMono(identityLut(5)));
  assert.ok(lutStrength(lut) > 0.5);
  const small = resampleLut(lut, 9);
  assert.equal(small.size, 9);
  assert.ok(Math.abs(sampleLut(small, 1, 0, 0)[0] - 0.3) < 1e-6);
  assert.equal(lutFileKind('A/B/Film Look.CUBE'), 'cube');
  assert.equal(lutFileKind('x.3dl'), '3dl');
  assert.equal(lutFileKind('preset.xmp'), 'xmp');
  assert.equal(lutFileKind('old.lrtemplate'), 'lrtemplate');
  assert.equal(lutFileKind('hald.png'), 'hald');
  assert.equal(lutFileKind('mobile.dng'), 'dng');
  assert.equal(lutFileKind('pack.zip'), 'zip');
  assert.equal(lutFileKind('notes.txt'), null);
});
