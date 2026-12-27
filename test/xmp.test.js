import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  parseXml, parseXmp, extractXmpPacket, decodeBase85, encodeBase85, decodeBigTable, parseRgbTable, rgbTableToLut,
  parseLookTable, lookTableToLut, findProfileLut, encodeRgbTable, buildProfileXmp, parseLrtemplate, spaceMatrix, RGB_TABLE_CURVES,
} from '../core/xmp.js';
import { bakeLut3d, lutSampler, sampleLut, lutStrength } from '../core/lut.js';
import { md5, textToBytes } from '../core/bytes.js';
import { parseCube } from '../core/lut.js';

const rnd = (n, seed = 1) => { const b = new Uint8Array(n); let s = seed; for (let i = 0; i < n; i++) { s = (s * 1103515245 + 12345) >>> 0; b[i] = (s >>> 16) & 255; } return b; };
const worst = (a, b, n = 2000) => {
  const sa = lutSampler(a), sb = lutSampler(b), x = [0, 0, 0], y = [0, 0, 0];
  let w = 0, s = 3;
  const r = () => { s = (s * 1103515245 + 12345) >>> 0; return s / 4294967296; };
  for (let i = 0; i < n; i++) { const c = [r(), r(), r()]; sa(c[0], c[1], c[2], x); sb(c[0], c[1], c[2], y); w = Math.max(w, Math.abs(x[0] - y[0]), Math.abs(x[1] - y[1]), Math.abs(x[2] - y[2])); }
  return w;
};

/** The binary block of an RGB table, written the way the DNG SDK writes it. */
function rgbTableBlock({ divisions, fn, primaries = 0, gamma = 1, minAmount = 0, maxAmount = 2 }) {
  const N = divisions, buf = Buffer.alloc(16 + N * N * N * 6 + 28);
  buf.writeUInt32LE(1, 0); buf.writeUInt32LE(1, 4); buf.writeUInt32LE(3, 8); buf.writeUInt32LE(N, 12);
  let p = 16;
  const nop = (i) => Math.floor((i * 0xffff + (N >> 1)) / (N - 1)), o = [0, 0, 0];
  for (let r = 0; r < N; r++) for (let g = 0; g < N; g++) for (let b = 0; b < N; b++) {
    fn(r / (N - 1), g / (N - 1), b / (N - 1), o);
    [r, g, b].forEach((idx, c) => { buf.writeUInt16LE((Math.round(Math.min(Math.max(o[c], 0), 1) * 65535) - nop(idx)) & 0xffff, p); p += 2; });
  }
  buf.writeUInt32LE(primaries, p); buf.writeUInt32LE(gamma, p + 4); buf.writeUInt32LE(0, p + 8);
  buf.writeDoubleLE(minAmount, p + 12); buf.writeDoubleLE(maxAmount, p + 20);
  return new Uint8Array(buf);
}
/** Compress and text-encode a block like Camera Raw does: size, zlib (real compression), base 85. */
function tableText(block) {
  const z = zlib.deflateSync(block, { level: 9 }), packed = Buffer.alloc(4 + z.length);
  packed.writeUInt32LE(block.length, 0); z.copy(packed, 4);
  return encodeBase85(new Uint8Array(packed));
}
const xmpWith = (attrs, inner = '') => `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Adobe XMP Core 7.0-c000 1.000000, 0000/00/00-00:00:00        ">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
${Object.entries(attrs).map(([k, v]) => `   crs:${k}="${v}"`).join('\n')}>
${inner}
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
const alt = (tag, v) => `   <crs:${tag}><rdf:Alt><rdf:li xml:lang="x-default">${v}</rdf:li></rdf:Alt></crs:${tag}>`;
const seq = (tag, items) => `   <crs:${tag}><rdf:Seq>${items.map((i) => `<rdf:li>${i}</rdf:li>`).join('')}</rdf:Seq></crs:${tag}>`;

test('base 85: every length round-trips; the first characters match the SDK alphabet', () => {
  for (const n of [0, 1, 2, 3, 4, 5, 7, 8, 1001, 1002, 1003]) {
    const d = rnd(n, n + 9), t = encodeBase85(d);
    assert.equal(t.length, Math.floor(n / 4) * 5 + (n % 4 ? (n % 4) + 1 : 0));
    assert.deepEqual([...decodeBase85(t)], [...d]);
  }
  assert.equal(encodeBase85(new Uint8Array([0, 0, 0, 0])), '00000');
  assert.equal(encodeBase85(new Uint8Array([84, 0, 0, 0])), '#0000');
  assert.equal(encodeBase85(new Uint8Array([85, 0, 0, 0])), '01000');
  assert.deepEqual([...decodeBase85('#00\n 00')], [84, 0, 0, 0]); // white space is skipped
});

test('XML reader: attributes, entities, comments, CDATA, self-closing', () => {
  const x = parseXml('<?xml version="1.0"?><a x="1 &amp; 2"><!-- c --><b/><c>t&lt;<![CDATA[<raw>]]></c></a>');
  const a = x.children[0];
  assert.equal(a.attrs.x, '1 & 2');
  assert.deepEqual(a.children.map((c) => c.name), ['b', 'c']);
  assert.equal(a.children[1].text, 't<<raw>');
});

test('a Lightroom profile made from a LUT: table decoded exactly, fingerprint is the MD5 of the block', () => {
  const fn = (r, g, b, o) => { o[0] = r ** 0.8; o[1] = g * 0.9 + 0.05; o[2] = b * b; };
  const block = rgbTableBlock({ divisions: 32, fn }), fp = md5(block);
  const xmp = xmpWith({ PresetType: 'Look', SupportsAmount: 'True', ConvertToGrayscale: 'False', RGBTable: fp, [`Table_${fp}`]: tableText(block), HasSettings: 'True' },
    alt('Name', 'Teal &amp; Orange') + alt('Group', 'Film Pack'));
  const { props, name, group } = parseXmp(xmp);
  assert.equal(name, 'Teal & Orange');
  assert.equal(group, 'Film Pack');
  const t = parseRgbTable(decodeBigTable(props[`Table_${fp}`]));
  assert.equal(t.divisions, 32);
  assert.deepEqual([t.primaries, t.gamma, t.gamut, t.minAmount, t.maxAmount], [0, 1, 0, 0, 2]);
  const found = findProfileLut(props);
  assert.equal(found.mono, false);
  assert.ok(worst(found.lut, bakeLut3d(32, fn)) < 2e-5);
  assert.equal(found.lut.size, 32);
  // Camera Raw reads the reference in either letter case and looks for the table under the
  // fingerprint in capitals; a reference written in small letters must find it too
  const small = findProfileLut(parseXmp(xmp.replace(`crs:RGBTable="${fp}"`, () => `crs:RGBTable="${fp.toLowerCase()}"`)).props);
  assert.equal(small.lut.size, 32);
  assert.ok(worst(small.lut, found.lut) === 0);
});

test('table colour spaces and curves are the ones Camera Raw uses (the DNG SDK\'s numbers)', () => {
  // RGB → XYZ (D50), the matrices printed in the SDK's dng_color_space.cpp (four decimals)
  const PCS = {
    sRGB: [0.4361, 0.3851, 0.1431, 0.2225, 0.7169, 0.0606, 0.0139, 0.0971, 0.7141],
    Adobe: [0.6097, 0.2053, 0.1492, 0.3111, 0.6257, 0.0632, 0.0195, 0.0609, 0.7446],
    ProPhoto: [0.7977, 0.1352, 0.0313, 0.2880, 0.7119, 0.0001, 0.0000, 0.0000, 0.8249],
    P3: [0.5151, 0.2920, 0.1571, 0.2412, 0.6922, 0.0666, -0.0010, 0.0419, 0.7843],
    Rec2020: [0.6735, 0.1657, 0.1251, 0.2791, 0.6753, 0.0456, -0.0019, 0.0300, 0.7971],
  };
  const mul = (a, b) => { const o = new Array(9); for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) o[r * 3 + k] = a[r * 3] * b[k] + a[r * 3 + 1] * b[3 + k] + a[r * 3 + 2] * b[6 + k]; return o; };
  const inv = (m) => {
    const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
    return [A / det, (c * h - b * i) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, (c * d - a * f) / det, C / det, (b * g - a * h) / det, (a * e - b * d) / det];
  };
  const app = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
  for (const name of ['Adobe', 'ProPhoto', 'P3', 'Rec2020']) {
    const to = mul(inv(PCS[name]), PCS.sRGB), back = mul(inv(PCS.sRGB), PCS[name]);
    assert.ok(spaceMatrix('sRGB', name).every((v, i) => Math.abs(v - to[i]) < 6e-4), `sRGB → ${name}`);
    assert.ok(spaceMatrix(name, 'sRGB').every((v, i) => Math.abs(v - back[i]) < 6e-4), `${name} → sRGB`);
  }
  // the curves, in the order of the table's gamma field
  const [lin, srgb, g18, g22, rec] = RGB_TABLE_CURVES;
  assert.equal(lin.enc(0.3), 0.3);
  assert.ok(Math.abs(srgb.enc(0.0031308) - 0.0031308 * 12.92) < 1e-9 && Math.abs(srgb.enc(0.18) - 0.46135) < 1e-4);
  // gamma 1.8 / 2.2: the power law, except below x1 where a cubic leaves black with slope 32
  for (const [curve, gamma, x1, y1] of [[g18, 1.8, 8.2118790552e-4, 0.019310851], [g22, 2.2, 0.0034800731, 0.0763027458]]) {
    assert.ok(Math.abs(curve.enc(x1) - y1) < 1e-8, `γ${gamma}: meets the power law at x1`);
    assert.ok(Math.abs(curve.enc(x1 * 1.0001) - (x1 * 1.0001) ** (1 / gamma)) < 1e-12);
    assert.ok(Math.abs(curve.enc(1e-7) / 1e-7 - 32) < 0.05, `γ${gamma}: slope 32 at black`);
    assert.ok(curve.enc(x1 / 2) < (x1 / 2) ** (1 / gamma), `γ${gamma}: the toe runs below the pure power`);
    assert.ok(Math.abs(curve.enc(0.5) - 0.5 ** (1 / gamma)) < 1e-12 && Math.abs(curve.dec(0.5) - 0.5 ** gamma) < 1e-12);
    for (const x of [0, 1e-6, x1 / 3, x1, 0.01, 0.4, 1]) assert.ok(Math.abs(curve.dec(curve.enc(x)) - x) < 1e-9, `γ${gamma} round trip at ${x}`);
  }
  // "Rec.2020" tables use the Rec.709 curve
  assert.ok(Math.abs(rec.enc(0.01) - 0.045) < 1e-12 && Math.abs(rec.enc(1) - 1) < 1e-12 && Math.abs(rec.enc(0.18) - (1.0992968268094429 * 0.18 ** 0.45 - 0.0992968268094429)) < 1e-12);
  for (const x of [0, 0.01, 0.0180539685108078, 0.2, 1]) assert.ok(Math.abs(rec.dec(rec.enc(x)) - x) < 1e-9);

  // a whole table the way the reference applies it: picture → the table's primaries → clip →
  // encode → table (tetrahedral) → decode → back. Here the tables are in ProPhoto / gamma 1.8.
  const enc = mul(inv(PCS.ProPhoto), PCS.sRGB), dec = mul(inv(PCS.sRGB), PCS.ProPhoto);
  const pin = (v) => Math.min(1, Math.max(0, v));
  let seed = 7;
  const rand = () => { seed = (seed * 1103515245 + 12345) >>> 0; return ((seed >>> 8) & 0xffff) / 65535; };
  const colours = [[0.5, 0.5, 0.5], [0.02, 0.02, 0.02], [0.9, 0.2, 0.1], [0.04, 0.01, 0.03], [1, 1, 1], [0, 0, 0]];
  for (let i = 0; i < 600; i++) colours.push([rand(), rand(), rand()]);
  const against = (fn) => {
    const lut = rgbTableToLut(parseRgbTable(rgbTableBlock({ divisions: 32, fn, primaries: 2, gamma: 2 })));
    const table = lutSampler(bakeLut3d(32, fn)), o = [0, 0, 0];
    let worstErr = 0, sum = 0;
    for (const c of colours) {
      const inT = app(enc, c.map(srgb.dec)).map((v) => g18.enc(pin(v)));
      table(inT[0], inT[1], inT[2], o);
      const want = app(dec, o.map((v) => g18.dec(pin(v)))).map((v) => srgb.enc(pin(v))), got = sampleLut(lut, ...c);
      const e = Math.max(...got.map((v, i) => Math.abs(v - want[i])));
      worstErr = Math.max(worstErr, e); sum += e;
    }
    return { worst: worstErr, mean: sum / colours.length };
  };
  const same = against((r, g, b, o) => { o[0] = r; o[1] = g; o[2] = b; });
  assert.ok(same.worst < 1e-3, `a table that changes nothing, in ProPhoto / γ1.8: ${JSON.stringify(same)}`);
  // a table with a shape: exact on average; where the result leaves the sRGB gamut the
  // conversion (a 33-point grid) rounds the corner of the clip, by a few hundredths at most
  const shaped = against((r, g, b, o) => { o[0] = 0.04 + 0.92 * r ** 0.9; o[1] = g * (0.85 + 0.15 * b); o[2] = 0.03 + 0.9 * b * b; });
  assert.ok(shaped.mean < 0.002 && shaped.worst < 0.05, `a shaped table in ProPhoto / γ1.8: ${JSON.stringify(shaped)}`);
});

test('profile tables in other colour spaces are converted to sRGB', () => {
  // an identity table stays an identity whatever space it is defined in
  for (const [primaries, gamma] of [[1, 3], [2, 2], [3, 1], [4, 4], [0, 0]]) {
    const block = rgbTableBlock({ divisions: 17, fn: (r, g, b, o) => { o[0] = r; o[1] = g; o[2] = b; }, primaries, gamma });
    const lut = rgbTableToLut(parseRgbTable(block));
    // colours outside the smaller space clip, so check the inside of the cube
    for (const c of [[0.5, 0.5, 0.5], [0.3, 0.4, 0.5], [0.8, 0.7, 0.6], [0.2, 0.2, 0.2]]) {
      const o = sampleLut(lut, ...c);
      assert.ok(o.every((v, i) => Math.abs(v - c[i]) < 0.012), `space ${primaries}/${gamma}: ${c} -> ${o}`);
    }
  }
  const m = spaceMatrix('sRGB', 'sRGB');
  assert.ok([1, 0, 0, 0, 1, 0, 0, 0, 1].every((v, i) => Math.abs(m[i] - v) < 1e-9));
  // white stays white between spaces
  const w = spaceMatrix('sRGB', 'ProPhoto');
  assert.ok(Math.abs(w[0] + w[1] + w[2] - 1) < 1e-6 && Math.abs(w[6] + w[7] + w[8] - 1) < 1e-6);
});

test('1D profile tables and damaged ones', () => {
  const N = 16, buf = Buffer.alloc(16 + N * 6 + 28);
  buf.writeUInt32LE(1, 0); buf.writeUInt32LE(1, 4); buf.writeUInt32LE(1, 8); buf.writeUInt32LE(N, 12);
  // all deltas zero = identity
  buf.writeUInt32LE(0, 16 + N * 6); buf.writeUInt32LE(1, 20 + N * 6); buf.writeDoubleLE(0, 28 + N * 6); buf.writeDoubleLE(1, 36 + N * 6);
  const t = parseRgbTable(new Uint8Array(buf));
  assert.equal(t.dimensions, 1);
  assert.ok(lutStrength(rgbTableToLut(t)) < 1e-4);
  assert.throws(() => parseRgbTable(new Uint8Array(buf.subarray(0, 40))), /不完整/);
  assert.throws(() => decodeBigTable('abc'), /不完整/);
  assert.throws(() => decodeBigTable(encodeBase85(new Uint8Array([10, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8]))), /解压失败/);
  assert.throws(() => findProfileLut({ RGBTable: 'ABCDEF' }), /没有表格数据/);
  assert.equal(findProfileLut({ Exposure2012: '+1' }), null);
});

test('HSV look tables (older profiles): identity stays put, a saturation table desaturates', () => {
  const make = (hues, sats, vals, cell, version = 2, encoding = 0) => {
    const buf = Buffer.alloc(20 + hues * sats * vals * 12 + 4 + (version === 2 ? 16 : 0));
    buf.writeUInt32LE(0, 0); buf.writeUInt32LE(version, 4); buf.writeUInt32LE(hues, 8); buf.writeUInt32LE(sats, 12); buf.writeUInt32LE(vals, 16);
    let p = 20;
    for (let v = 0; v < vals; v++) for (let h = 0; h < hues; h++) for (let s = 0; s < sats; s++) { const d = cell(h, s, v); buf.writeFloatLE(d[0], p); buf.writeFloatLE(d[1], p + 4); buf.writeFloatLE(d[2], p + 8); p += 12; }
    buf.writeUInt32LE(encoding, p);
    if (version === 2) { buf.writeDoubleLE(0, p + 4); buf.writeDoubleLE(2, p + 12); }
    return new Uint8Array(buf);
  };
  const id = parseLookTable(make(36, 8, 1, () => [0, 1, 1]));
  assert.deepEqual([id.hues, id.sats, id.vals, id.maxAmount], [36, 8, 1, 2]);
  assert.ok(lutStrength(lookTableToLut(id)) < 2e-3, String(lutStrength(lookTableToLut(id))));
  assert.ok(lutStrength(lookTableToLut(parseLookTable(make(24, 6, 5, () => [0, 1, 1], 1, 1)))) < 2e-3);
  const grey = lookTableToLut(parseLookTable(make(6, 2, 1, () => [0, 0, 1])));
  const o = sampleLut(grey, 0.9, 0.2, 0.1);
  assert.ok(Math.abs(o[0] - o[1]) < 0.02 && Math.abs(o[1] - o[2]) < 0.02, String(o));
  // a hue turn of 120° sends red to green (in ProPhoto, then back: roughly)
  const turn = sampleLut(lookTableToLut(parseLookTable(make(6, 2, 1, () => [120, 1, 1]))), 0.8, 0.1, 0.1);
  assert.ok(turn[1] > turn[0] && turn[1] > turn[2], String(turn));
  // through the XMP wrapper
  const block = make(6, 2, 1, () => [0, 0, 1]), fp = md5(block);
  const found = findProfileLut({ LookTable: fp, [`Table_${fp}`]: tableText(block) });
  assert.ok(Math.abs(sampleLut(found.lut, 1, 0, 0)[0] - sampleLut(found.lut, 1, 0, 0)[2]) < 0.02);
  // a damaged table (one number is not a number) is refused, not turned into a broken look
  assert.throws(() => parseLookTable(make(6, 2, 1, (h, s) => (h === 3 && s === 1 ? [NaN, 1, 1] : [0, 1, 1]))), /损坏/);
  assert.throws(() => parseLookTable(make(6, 2, 1, (h) => (h === 2 ? [0, Infinity, 1] : [0, 1, 1]))), /损坏/);
  // 数量 100 is as strong as the profile's maker said, within what the table allows, as Camera Raw pins it
  // (an old table without a range: always the whole)
  const c = [0.8, 0.3, 0.2], close = (a, b, what) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 2e-3), `${what}: ${a} vs ${b}`);
  const tables = (o) => Object.fromEntries(Object.entries(o).flatMap(([k, t]) => [[k, md5(t)], [`Table_${md5(t)}`, tableText(t)]]));
  const at = (o, more = {}) => sampleLut(findProfileLut({ ...tables(o), ...more }).lut, ...c);
  const ranged = make(6, 2, 1, () => [0, 0, 1]), fixed = make(6, 2, 1, () => [0, 0, 1], 1), whole = at({ LookTable: ranged });
  const part = (k) => c.map((v, i) => Math.min(1, Math.max(0, v + k * (whole[i] - v))));
  close(at({ LookTable: ranged }, { LookTableAmount: '0.4' }), part(0.4), '40 % of the look table');
  close(at({ LookTable: ranged }, { LookTableAmount: '3.5' }), part(2), 'no more than the table allows');
  close(at({ LookTable: fixed }, { LookTableAmount: '0.4' }), whole, 'a table without a range');
  // with both tables each goes at its own strength, the look table first
  const lift = rgbTableBlock({ divisions: 17, fn: (r, g, b, o) => { o[0] = r; o[1] = g; o[2] = 1; } }), both = at({ LookTable: ranged, RGBTable: lift }, { RGBTableAmount: '0.5' });
  close(both, [whole[0], whole[1], (whole[2] + 1) / 2], 'the whole look table, then half of the other');
});

test('our own profile export reads back as the same look, and names survive XML', async () => {
  const fn = (r, g, b, o) => { o[0] = r ** 1.3; o[1] = g; o[2] = 0.1 + b * 0.8; };
  const lut = bakeLut3d(33, fn);
  const enc = await encodeRgbTable(lut);
  assert.equal(enc.fingerprint, md5(enc.bytes));
  const xmp = await buildProfileXmp({ name: '我的 <LUT> & "A"', lut });
  // every table gets its own id, also two that only differ far from the table's start
  const uuidOf = async (l, name = 'A') => (await buildProfileXmp({ name, lut: l })).match(/crs:UUID="([0-9A-F]{32})"/)[1];
  const far = bakeLut3d(33, (r, g, b, o) => { fn(r, g, b, o); if (r > 0.9 && g > 0.9 && b > 0.9) o[1] *= 0.5; });
  assert.notEqual(await uuidOf(lut), await uuidOf(far));
  assert.notEqual(await uuidOf(lut), await uuidOf(lut, 'B'));
  assert.equal(await uuidOf(lut), await uuidOf(bakeLut3d(33, fn)));
  assert.match(xmp, /crs:PresetType="Look"/);
  const read = parseXmp(xmp);
  assert.equal(read.name, '我的 <LUT> & "A"');
  assert.equal(read.group, '拍到');
  assert.ok(worst(findProfileLut(read.props).lut, lut) < 0.004);
});

test('the table format agrees with an independent decoder (mini-film, which reads real Lightroom profiles)', () => {
  // These vectors are that project's own test cases for Adobe's base 85 and for the binary
  // RGB table. Everything else in this file is written and read by the same code, so this
  // is the check that the layout is not merely self-consistent.
  assert.deepEqual([...decodeBase85('00000')], [0, 0, 0, 0]);
  assert.deepEqual([...decodeBase85('10000')], [1, 0, 0, 0]);
  assert.deepEqual([...decodeBase85('120')], [171, 0]); // a short last group: 1 + 2·85
  const digits = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?`'|()[]{}@%$#";
  for (let i = 0; i < 85; i++) assert.deepEqual([...decodeBase85(`${digits[i]}0000`)], [i, 0, 0, 0], digits[i]);

  // header: type 1, version 1, 1 dimension, 2 divisions; samples are stored as 16-bit
  // differences from the ramp (i·65535 + divisions/2) / (divisions − 1), wrapping around
  const b = Buffer.alloc(16 + 12 + 28 + 4);
  [1, 1, 1, 2].forEach((v, i) => b.writeUInt32LE(v, i * 4));
  [10, 20, 30, 1000, 2000, 3000].forEach((v, i) => b.writeUInt16LE(v, 16 + i * 2));
  b.writeUInt32LE(2, 28); b.writeUInt32LE(2, 32); b.writeUInt32LE(1, 36); // ProPhoto, gamma 1.8, extend
  b.writeDoubleLE(0.25, 40); b.writeDoubleLE(1.75, 48);
  b.writeUInt32LE(44, 56); // newer tables end with a flags word: it must not get in the way
  const t = parseRgbTable(new Uint8Array(b));
  assert.equal(t.dimensions, 1);
  assert.equal(t.divisions, 2);
  assert.deepEqual([...t.samples], [11, 21, 31, 1000, 2000, 3000]);
  assert.deepEqual([t.primaries, t.gamma, t.gamut, t.minAmount, t.maxAmount], [2, 2, 1, 0.25, 1.75]);

  // a 3D table: red is the outer loop and blue the inner one
  const c = Buffer.alloc(16 + 8 * 6 + 28);
  [1, 1, 3, 2].forEach((v, i) => c.writeUInt32LE(v, i * 4));
  let p = 16;
  for (let r = 0; r < 2; r++) for (let g = 0; g < 2; g++) for (let bl = 0; bl < 2; bl++) {
    // what is stored is the sample minus the ramp value of its own index (1 at index 0, 65536 → 0 at index 1)
    [[r, 1000], [g, 2000], [bl, 3000]].forEach(([i, k]) => { c.writeUInt16LE((i * k - (i ? 0 : 1)) & 0xffff, p); p += 2; });
  }
  c.writeUInt32LE(0, p); c.writeUInt32LE(1, p + 4); c.writeUInt32LE(0, p + 8); c.writeDoubleLE(0, p + 12); c.writeDoubleLE(1, p + 20);
  const t3 = parseRgbTable(new Uint8Array(c));
  const at = (r, g, bl) => [...t3.samples.subarray(((r * 2 + g) * 2 + bl) * 3, ((r * 2 + g) * 2 + bl) * 3 + 3)];
  assert.deepEqual(at(0, 0, 0), [0, 0, 0]);
  assert.deepEqual(at(1, 0, 0), [1000, 0, 0]);
  assert.deepEqual(at(0, 1, 0), [0, 2000, 0]);
  assert.deepEqual(at(0, 0, 1), [0, 0, 3000]);
  assert.deepEqual(at(1, 1, 1), [1000, 2000, 3000]);
});

