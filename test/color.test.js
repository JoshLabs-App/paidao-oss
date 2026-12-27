import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyColor, cssFilter, PRESETS, MONO_PRESETS, addLook, removeLook, lookOf, warmLooks, grainNoise, grainFor } from '../core/color.js';
import { parseLrPreset } from '../core/lrpreset.js';
import { applyLook } from '../core/lrlook.js';

const swatch = () => {
  const w = 8, h = 8, px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { px[i * 4] = (i * 37) % 256; px[i * 4 + 1] = (i * 91) % 256; px[i * 4 + 2] = (i * 53) % 256; px[i * 4 + 3] = 255; }
  return { w, h, px };
};

test('natural leaves pixels unchanged', () => {
  const { w, h, px } = swatch();
  const before = Uint8ClampedArray.from(px);
  applyColor(px, w, h, 'natural');
  assert.deepEqual(px, before);
});

test('mono makes grey, warm adds red over blue, alpha kept', () => {
  const a = swatch();
  applyColor(a.px, a.w, a.h, 'mono');
  for (let i = 0; i < a.px.length; i += 4) {
    assert.ok(Math.abs(a.px[i] - a.px[i + 1]) <= 1 && Math.abs(a.px[i + 1] - a.px[i + 2]) <= 1);
    assert.equal(a.px[i + 3], 255);
  }
  const g = { w: 1, h: 1, px: new Uint8ClampedArray([128, 128, 128, 255]) };
  applyColor(g.px, 1, 1, 'warm');
  assert.ok(g.px[0] > g.px[2] + 10, `warm: ${g.px}`);
});

test('every preset keeps values in range and has a CSS approximation', () => {
  for (const [id, p] of Object.entries(PRESETS)) {
    const s = swatch();
    applyColor(s.px, s.w, s.h, id);
    for (const v of s.px) assert.ok(v >= 0 && v <= 255);
    assert.ok(p.name);
    assert.equal(typeof cssFilter(id), 'string');
  }
  assert.equal(cssFilter('natural'), 'none');
  assert.match(cssFilter('mono'), /grayscale\(1\)/);
});

test('black-and-white presets: several, untoned ones stay grey, toned ones tint, red filter darkens blue', () => {
  assert.ok(MONO_PRESETS.length >= 6);
  for (const id of MONO_PRESETS) {
    const s = swatch();
    applyColor(s.px, s.w, s.h, id);
    for (let i = 0; i < s.px.length; i += 4) {
      const spread = Math.max(s.px[i], s.px[i + 1], s.px[i + 2]) - Math.min(s.px[i], s.px[i + 1], s.px[i + 2]);
      if (!PRESETS[id].tone) assert.ok(spread <= 1, `${id}: ${s.px.slice(i, i + 3)}`);
    }
    assert.match(cssFilter(id), /grayscale\(1\)/);
  }
  const grey = { w: 1, h: 1, px: new Uint8ClampedArray([128, 128, 128, 255]) };
  applyColor(grey.px, 1, 1, 'monoSepia');
  assert.ok(grey.px[0] > grey.px[2] + 20, `sepia: ${grey.px}`);
  const sky = () => new Uint8ClampedArray([60, 110, 220, 255]);
  const plain = sky(), red = sky();
  applyColor(plain, 1, 1, { mono: true });
  applyColor(red, 1, 1, { mono: true, mix: PRESETS.monoRed.mix });
  assert.ok(red[0] < plain[0] - 10, `red filter: ${red[0]} vs ${plain[0]}`);
});

import { colorParams, presetOrder, pinPreset } from '../core/color.js';

test('colorParams: natural is the identity', () => {
  assert.deepEqual(colorParams('natural'), { ex: 1, c: 1, s: 1, wr: 0, ti: 0, fade: 0, vig: 0, mono: 0, mix: [0.2126, 0.7152, 0.0722], tone: null, grain: 0 });
  assert.equal(colorParams('mono').mono, 1);
  assert.deepEqual(colorParams('monoRed').mix, PRESETS.monoRed.mix);
});

test('filter order: each long-press moves one to the front, so presses in turn set the order', () => {
  const all = presetOrder([]);
  assert.deepEqual([...all].sort(), Object.keys(PRESETS).sort());
  assert.deepEqual(all.slice(0, 1 + MONO_PRESETS.length), ['natural', ...MONO_PRESETS]);
  assert.equal(presetOrder([], 'film')[0], 'film');
  let pins = pinPreset([], 'mono');
  pins = pinPreset(pins, 'japan');
  assert.deepEqual(pins, ['japan', 'mono']);
  const order = presetOrder(pins, 'film');
  assert.deepEqual(order.slice(0, 3), ['japan', 'mono', 'film']);
  assert.equal(order.length, all.length);
  assert.equal(new Set(order).size, all.length);
  assert.deepEqual(pinPreset(pins, 'mono'), ['mono', 'japan']); // re-pin moves to the front
  assert.deepEqual(pinPreset(pins, 'nope'), pins); // unknown ids ignored
  // long-press 胶片, then 奶油, then 清透 → 清透 奶油 胶片 …
  let seq = [];
  for (const id of ['film', 'cream', 'clear']) seq = pinPreset(seq, id);
  assert.deepEqual(presetOrder(seq).slice(0, 3), ['clear', 'cream', 'film']);
  assert.deepEqual(presetOrder(['gone', 'mono']), ['mono', ...all.filter((x) => x !== 'mono')]);
});

// ---------- Lightroom presets in the same list ----------
const joshXmp = readFileSync(new URL('../web/presets/josh.xmp', import.meta.url), 'utf8');

test('a Lightroom preset joins the filter list and is drawn by its look', () => {
  const parsed = parseLrPreset(joshXmp, 'josh.xmp');
  assert.ok(parsed.ok, parsed.error);
  const builtIn = Object.keys(PRESETS).length;
  try {
    addLook('lr-t1', parsed);
    addLook('lru-t2', { ...parsed, name: '  ' }, { imported: true });
    addLook('lr-t3', parsed);
    assert.equal(PRESETS['lr-t1'].name, parsed.name);
    assert.equal(PRESETS['lru-t2'].name, '未命名预设');
    // 原色 first, then built-in Lightroom presets, then imported ones, then everything else
    assert.deepEqual(presetOrder([], undefined).slice(0, 5), ['natural', 'lr-t1', 'lr-t3', 'lru-t2', MONO_PRESETS[0]]);
    assert.deepEqual(pinPreset(['mono'], 'lru-t2'), ['lru-t2', 'mono']);
    assert.equal(presetOrder(['lru-t2'], undefined)[0], 'lru-t2');

    const look = lookOf('lr-t1');
    assert.equal(lookOf('lr-t1'), look, 'compiled once, then reused');
    assert.equal(lookOf('mono'), null);
    assert.equal(lookOf('no-such-preset'), null);

    const a = swatch(), b = swatch(), before = Uint8ClampedArray.from(a.px);
    applyColor(a.px, a.w, a.h, 'lr-t1');
    applyLook(b.px, b.w, b.h, look, grainNoise);
    assert.deepEqual(a.px, b.px, 'applyColor hands Lightroom presets to applyLook');
    assert.notDeepEqual(a.px, before, 'the preset changes the picture');
    for (let i = 3; i < a.px.length; i += 4) assert.equal(a.px[i], 255, 'alpha kept');
    assert.equal(typeof cssFilter('lr-t1'), 'string');

    assert.equal(removeLook('lr-t1'), true);
    assert.equal(PRESETS['lr-t1'], undefined);
    assert.equal(lookOf('lr-t1'), null);
    assert.equal(removeLook('mono'), false, 'the built-in looks stay');
    assert.ok(PRESETS.mono);
  } finally {
    for (const id of ['lr-t1', 'lru-t2', 'lr-t3']) removeLook(id);
  }
  assert.equal(Object.keys(PRESETS).length, builtIn);
});

test('a photo taken with a preset that is gone later is left as shot', () => {
  const { w, h, px } = swatch();
  const before = Uint8ClampedArray.from(px);
  applyColor(px, w, h, 'lru-deleted');
  assert.deepEqual(px, before);
});

test('warmLooks compiles unused Lightroom presets in small slices, the same as the first tap would', () => {
  const parsed = (v) => ({ ok: true, name: 'x', settings: { Contrast2012: v, Shadows2012: 40 }, curves: {}, look: null, notes: [] });
  addLook('warm-a', parsed(30)); addLook('warm-b', parsed(60)); addLook('warm-c', parsed(10));
  try {
    const used = lookOf('warm-a'), steps = warmLooks();
    let n = 0;
    for (let s = steps.next(); !s.done; s = steps.next()) if (++n === 1200) removeLook('warm-c'); // taken out while the work goes on
    assert.ok(n > 1000, `${n} slices`);
    assert.equal(lookOf('warm-a'), used, 'a table that is ready is left alone');
    const warmed = lookOf('warm-b'); removeLook('warm-b'); addLook('warm-b', parsed(60));
    assert.deepEqual(warmed.lut, lookOf('warm-b').lut);
    assert.equal(lookOf('warm-c'), null, 'a removed preset does not come back');
    assert.equal([...warmLooks()].length, 0, 'nothing left to do');
  } finally { for (const id of ['warm-a', 'warm-b', 'warm-c']) removeLook(id); }
});

test('颗粒 is as coarse in a photo of 12 million pixels as in the viewfinder', () => {
  assert.equal(grainFor(1440, 1920), grainNoise); assert.equal(grainFor(2048, 1536), grainNoise);
  const big = grainFor(3072, 4096);
  for (let y = 0; y < 40; y += 2) for (let x = 0; x < 40; x += 2) { // a dot is two pixels wide and high
    const v = big(x, y);
    assert.equal(v, grainNoise(x / 2, y / 2));
    assert.ok(big(x + 1, y) === v && big(x, y + 1) === v && big(x + 1, y + 1) === v);
  }
});
