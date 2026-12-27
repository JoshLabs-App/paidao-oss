// The presets that ship with the app, and the engine against Lightroom's own output.
// test/fixtures/lr-truth.json is a small slice of the measurements (scripts/lrcal/fixture.mjs writes it): for each
// probe, 121 colours of the lattice chart, what Lightroom Mobile made of them, and the engine's error when the
// fixture was written. A change that moves the engine away from Lightroom fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parseLrPreset } from '../core/lrpreset.js';
import { compileLook, applyLook, lookColor, lookLutTexture, LOOK_LUT_N } from '../core/lrlook.js';
import { renderEdit } from '../core/lrextra.js';
import { hsRow, presenceRow } from '../core/lrhs.js';
import { TONE_NODES } from '../core/lrtables.js';
import { newEdit } from '../core/lredit.js';

const dir = new URL('../web/presets/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')).presets;
const load = (p) => parseLrPreset(readFileSync(new URL(p.file, dir), 'utf8'), p.file);
const flat = (w, h, r, g, b) => { const px = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) px.set([r, g, b, 255], i * 4); return px; };

test('all nine presets are listed, parse and draw something', () => {
  assert.deepEqual(index.map((p) => p.id), ['josh', 'josh-1', 'blue', 'blue-dot']);
  assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith('.xmp')).sort(), index.map((p) => p.file).sort(), 'every .xmp in the folder is listed and the other way round');
  for (const p of index) {
    const parsed = load(p);
    assert.equal(parsed.ok, true, `${p.id} parses`);
    assert.ok(parsed.name, `${p.id} has a name`);
    const look = compileLook(parsed), n = LOOK_LUT_N;
    assert.equal(look.lut.length, n * n * n * 3);
    let moved = 0;
    for (let b = 0, i = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++, i += 3) {
      moved += Math.abs(look.lut[i] - r * 255 / (n - 1)) + Math.abs(look.lut[i + 1] - g * 255 / (n - 1)) + Math.abs(look.lut[i + 2] - b * 255 / (n - 1));
    }
    assert.ok(moved / (n * n * n * 3) > 2, `${p.id} changes the picture (mean ${(moved / (n * n * n * 3)).toFixed(1)} levels)`);
    assert.equal(look.adaptive, true, `${p.id} uses Highlights / Shadows, so its table follows the picture`);
  }
});

test('a built-in style is drawn after the vignette, from a table of its own', () => {
  for (const p of index) {
    const parsed = load(p), look = compileLook(parsed), both = !!parsed.look && look.p[8] !== 0;
    assert.equal(!!look.lut2, both, `${p.id}: second table only with a style and a vignette`);
    assert.equal(look.p[19], both ? 1 : 0);
    const t = lookLutTexture(look), side = LOOK_LUT_N * 6;
    assert.deepEqual([t.width, t.height, t.data.length], [side, side * (both ? 2 : 1), side * side * (both ? 2 : 1) * 3]);
  }
  assert.deepEqual(index.filter((p) => compileLook(load(p)).lut2).map((p) => p.id), []);
  // order: vignette first, then the style. Drawing the two in two passes gives the same picture.
  const style = { name: 'Modern 08', amount: 1 }, vig = { PostCropVignetteAmount: -60, Saturation: 20 };
  const w = 48, h = 36;
  const whole = applyLook(flat(w, h, 150, 120, 90), w, h, compileLook({ settings: vig, curves: {}, look: style }));
  const twice = applyLook(applyLook(flat(w, h, 150, 120, 90), w, h, compileLook({ settings: vig, curves: {}, look: null })), w, h, compileLook({ settings: {}, curves: {}, look: style }));
  const other = applyLook(applyLook(flat(w, h, 150, 120, 90), w, h, compileLook({ settings: {}, curves: {}, look: style })), w, h, compileLook({ settings: vig, curves: {}, look: null }));
  let dTwice = 0, dOther = 0;
  for (let i = 0; i < whole.length; i++) { dTwice = Math.max(dTwice, Math.abs(whole[i] - twice[i])); dOther += Math.abs(whole[i] - other[i]); }
  assert.ok(dTwice <= 2, `vignette then style, in one pass or two (worst pixel ${dTwice})`);
  assert.ok(dOther / whole.length > 0.5, 'and that is not the same as style then vignette');
  assert.ok(Math.abs(whole[0] - whole[(h / 2 * w + w / 2) * 4]) > 10, 'the corner is darker than the middle');
});

test('the engine stays as close to Lightroom as when the fixture was written', () => {
  const fx = JSON.parse(readFileSync(new URL('fixtures/lr-truth.json', import.meta.url), 'utf8'));
  const pts = Buffer.from(fx.points, 'base64'), n = pts.length / 3, stats = { q: Float32Array.from(fx.stats) }, c = [0, 0, 0];
  assert.ok(fx.probes.length >= 40 && n >= 100, `${fx.probes.length} probes of ${n} colours`);
  let sum = 0, was = 0;
  for (const p of fx.probes) {
    const want = Buffer.from(p.out, 'base64'), look = compileLook({ settings: p.settings, curves: p.curves || {}, look: null }, stats);
    let e = 0;
    for (let i = 0; i < n; i++) {
      lookColor(look, pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2], c);
      e += Math.abs(c[0] - want[i * 3]) + Math.abs(c[1] - want[i * 3 + 1]) + Math.abs(c[2] - want[i * 3 + 2]);
    }
    e /= n * 3; sum += e; was += p.err;
    assert.ok(e <= p.err + 0.3, `${p.id} ${p.label}: ${e.toFixed(2)} levels from Lightroom, was ${p.err}`);
  }
  assert.ok(sum / fx.probes.length <= was / fx.probes.length + 0.05, `mean ${(sum / fx.probes.length).toFixed(2)}, was ${(was / fx.probes.length).toFixed(2)}`);
});

test('sliders that follow the picture do something in the photo editor in both directions', () => {
  // The engine may draw one direction only; the editor's stand-in then has to cover the other (it once went dead).
  const w = 160, h = 120, src = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const t = ((x >> 4) + (y >> 4)) % 2 * 60; src.set([40 + x / 2 + t, 50 + y / 2 + t, 70 + t, 255], (y * w + x) * 4); }
  const change = (k, v) => {
    const e = newEdit(), px = src.slice(); e.s = { ...e.s, [k]: v }; renderEdit(px, w, h, e, { scale: 1 });
    let d = 0; for (let i = 0; i < px.length; i++) d += Math.abs(px[i] - src[i]); return d / (w * h * 3);
  };
  for (const [k, least] of [['Dehaze', 3], ['Highlights2012', 2], ['Shadows2012', 2], ['Contrast2012', 2], ['Whites2012', 0.5], ['Blacks2012', 1], ['Clarity2012', 0.05], ['Texture', 0.05]]) {
    for (const v of [-60, 60]) assert.ok(change(k, v) > least, `${k} ${v} changes the picture by ${change(k, v).toFixed(2)} levels`);
  }
});

// Mean distance from Lightroom's own curves in levels of 255: the values when this was written, rounded up.
const LIMITS = { H: 5.8, S: 5.3, HS: 4.0, D50: 4.0, K50: 3.9, d50: 3.5, d100: 5.4 };
test('the curves guessed from the brightness spread fit Lightroom on photos the fit never saw', () => {
  const fx = JSON.parse(readFileSync(new URL('fixtures/lr-curves.json', import.meta.url), 'utf8')), err = {};
  for (const { q, curves } of Object.values(fx.photos)) {
    for (const [key, [from, to, share]] of Object.entries(curves)) {
      const [H, S, D, K] = fx.settings[key], row = H || S ? hsRow(H, S, { q }) : presenceRow(D, K, { q });
      let d = 0, w = 0;
      from.forEach((x, i) => {
        let k = 1; while (k < TONE_NODES.length - 1 && TONE_NODES[k] < x) k++;
        const y = row[k - 1] + (row[k] - row[k - 1]) * (x - TONE_NODES[k - 1]) / (TONE_NODES[k] - TONE_NODES[k - 1]);
        d += Math.abs(y - to[i]) * share[i]; w += share[i];
      });
      (err[key] ??= []).push(d / w);
    }
  }
  const mean = Object.fromEntries(Object.entries(err).map(([k, a]) => [k, a.reduce((x, v) => x + v, 0) / a.length]));
  for (const [key, most] of Object.entries(LIMITS)) assert.ok(mean[key] <= most, `${key}: ${mean[key].toFixed(2)} levels from Lightroom, at most ${most}. All: ${JSON.stringify(mean)}`);
});
