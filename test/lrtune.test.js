// 调色 on the camera page: the colour table keeps up with a finger on a slider (core/lrtune.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newEdit, withValue, withValues, withProfile, valueOf } from '../core/lredit.js';
import { compileEdit, renderEdit, developPixels } from '../core/lrextra.js';
import { compileLook, lookColor, lookStats, lookLutTexture, LOOK_LUT_N } from '../core/lrlook.js';
import { LiveEdit, LIVE, editParsed, presetOp, filterEdit, amountKind, amountOn, withAmount, isTuned } from '../core/lrtune.js';
import { FOLLOW } from '../core/lrfollow.js';
import { addLook, removeLook, applyColor } from '../core/color.js';
import { addProfile, removeProfile } from '../core/lutprofile.js';

const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
/** A picture that is `level` bright (0..255) with a slope. */
function picture(level, w = 48, h = 36) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { const v = level + 60 * ((i % w) / w - 0.5); data.set([v, v, v, 255], i * 4); }
  return { data, width: w, height: h };
}
const statsOf = (p) => lookStats(p.data, p.width, p.height);
/** A camera: frames 16 ms apart; every read of the clock while a table is made costs `cost` ms (a slow phone: more). */
function camera({ cost = 0.05, pic = picture(120) } = {}) {
  let spent = 0;
  const live = new LiveEdit({ clock: () => (spent += cost) }), c = { live, now: 1000, pic, reads: 0, most: 0 };
  c.frame = (edit) => { c.now += 16; const from = spent, look = live.step(edit, c.now, () => { c.reads++; return c.pic; }); c.most = Math.max(c.most, spent - from); return look; };
  c.run = (edit, n) => { let look; for (let i = 0; i < n; i++) look = c.frame(edit); return look; };
  return c;
}

test('the first frame of an edit has its colours at once, as a draft; at rest it gets the table of the saved photo', () => {
  const cam = camera(), edit = newEdit({ s: { Exposure2012: 0.6, Saturation: 30, Contrast2012: 25 } });
  const first = cam.frame(edit);
  assert.equal(first.n, LIVE.draft, 'a rough table to begin with');
  const rest = cam.run(edit, 200), photo = compileEdit(edit, statsOf(cam.pic));
  assert.equal(rest.n, LOOK_LUT_N);
  assert.ok(same(rest.lut, photo.lut) && same(rest.p, photo.p), 'the very table the photo is drawn with');
  // the draft is close in the colours a camera sees (skin, sky, leaves, walls); only colours at the very
  // edge of what a screen shows are further off, and only while the finger moves
  const a = [0, 0, 0], b = [0, 0, 0], drafty = compileLook(editParsed(edit), statsOf(cam.pic), LIVE.draft);
  let off = 0, n = 0;
  for (let r = 0; r <= 255; r += 15) for (let g = 0; g <= 255; g += 15) for (let bl = 0; bl <= 255; bl += 15) {
    if (Math.max(r, g, bl) - Math.min(r, g, bl) > 0.45 * Math.max(r, g, bl)) continue;
    lookColor(drafty, r, g, bl, a); lookColor(rest, r, g, bl, b);
    off += Math.max(...a.map((v, i) => Math.abs(v - b[i]))); n++;
  }
  assert.ok(off / n < 1.5, `a draft is ${(off / n).toFixed(2)} levels off on average`);
  assert.equal(lookLutTexture(drafty).width, LIVE.draft * 6, 'the shader is given its size');
});

test('a steady drag shows new drafts all the way and never holds a frame up', () => {
  const cam = camera({ cost: 0.2 }); // a slow phone: a draft takes several frames
  let edit = newEdit({ s: { Vibrance: 10 } });
  cam.frame(edit); cam.most = 0; // (the very first table is made in one go: there is nothing else to show)
  const shown = new Set();
  for (let v = 1; v <= 60; v++) { edit = withValue(edit, 'Exposure2012', v / 20); shown.add(cam.frame(edit).lut); }
  assert.ok(shown.size >= 8, `the picture followed ${shown.size} times during 60 frames`);
  assert.ok(cam.most <= LIVE.budget + 0.5, `at most ${cam.most.toFixed(1)} ms of work in a frame`);
  assert.equal(cam.live.made.look.n, LIVE.draft, 'no full table while the finger moves');
  const rest = cam.run(edit, 400);
  assert.ok(same(rest.lut, compileEdit(edit, statsOf(cam.pic)).lut), 'the last value is the one that stays');
});

test('sliders that bend to the picture follow it, and do not jump when another slider moves', () => {
  const cam = camera({ pic: picture(60) });
  let edit = newEdit({ s: { Contrast2012: 60, Shadows2012: 40 } });
  const dark = cam.run(edit, 200);
  assert.ok(same(dark.lut, compileEdit(edit, statsOf(picture(60))).lut), 'made for the dark picture');
  edit = withValue(edit, 'Saturation', 10);
  const next = cam.run(edit, 5), average = compileLook(editParsed(edit), undefined, LIVE.draft), own = compileLook(editParsed(edit), statsOf(picture(60)), LIVE.draft);
  assert.ok(same(next.lut, own.lut) && !same(next.lut, average.lut), 'the draft of the next edit is made for this picture too, not for an average one');
  cam.pic = picture(190);
  const bright = cam.run(edit, 300);
  assert.ok(same(bright.lut, compileEdit(edit, statsOf(picture(190))).lut), 'the camera turns to something bright: a new table');
  const reads = cam.reads;
  cam.run(edit, 60);
  assert.ok(cam.reads - reads <= Math.ceil(60 * 16 / FOLLOW.every) + 1, 'the picture is read about twice a second');
  assert.equal(cam.live.job, null, 'and nothing is made while nothing changes');
});

test('another edit during the full table: it is dropped; the camera off and on: the old picture is forgotten', () => {
  const cam = camera({ cost: 0.4 });
  const a = newEdit({ s: { Exposure2012: 1 } }), b = newEdit({ s: { Exposure2012: -1 } });
  cam.run(a, 12);
  assert.ok(cam.live.job?.fine, 'the full table is on its way');
  cam.frame(b);
  assert.ok(!cam.live.job || !cam.live.job.fine, 'not any more');
  cam.run(b, 400);
  assert.ok(same(cam.live.made.look.lut, compileEdit(b, statsOf(cam.pic)).lut));
  cam.now += FOLLOW.gap + 100;
  cam.pic = null; // the camera is only just open: nothing to read yet
  cam.frame(b);
  assert.equal(cam.live.q, null);
  cam.live.reset();
  assert.ok(cam.frame(b).lut.length, 'drawn all the same');
});

test('拍到\'s own filter under the sliders is a step of its own, not part of the table', () => {
  const plain = newEdit({ s: { Exposure2012: 0.4 } }), over = withProfile(plain, 'film');
  assert.ok(same(compileEdit(plain).lut, compileEdit(over).lut));
  const vf = readFileSync(new URL('../web/viewfinder.js', import.meta.url), 'utf8');
  assert.match(vf, /_drawUnder\(under/);
  assert.match(vf, /profileAmount\(edit\)/);
});

/** An imported filter, taken out again after the test. */
function filter(t, id, parsed, lut = false) { t.after(() => removeLook(id)); return addLook(id, { name: id, ...parsed }, { imported: true, lut }); }

test('a filter is an edit: what a preset sets are sliders, one of 拍到\'s own is the profile under them', (t) => {
  const id = filter(t, 'lru-test', { settings: { Contrast2012: 40, Exposure2012: 0.5, Vibrance: -20 }, curves: { ToneCurvePV2012: [[0, 20], [255, 240]] }, look: null });
  const edit = filterEdit(id);
  assert.deepEqual([valueOf(edit, 'Contrast2012'), valueOf(edit, 'Exposure2012'), valueOf(edit, 'Vibrance'), valueOf(edit, 'Shadows2012')], [40, 0.5, -20, 0]);
  assert.deepEqual(edit.curves.ToneCurvePV2012, [[0, 20], [255, 240]]);
  assert.equal(filterEdit('film').profile, 'film');
  assert.equal(filterEdit('gone').profile, 'natural', 'a filter that is not there any more is no filter');
  assert.equal(isTuned(null, id), false);
  assert.equal(isTuned(edit, id), false, 'as it came');
  assert.equal(isTuned(withValue(edit, 'Shadows2012', 10), id), true);
  assert.equal(isTuned(withValue(withValue(edit, 'Shadows2012', 10), 'Shadows2012', 0), id), false, 'and put back by hand');
  assert.deepEqual(presetOp(id).id, id);
});

test('数量: a preset moves what it sets, a LUT and one of 拍到\'s own have a strength, 原色 has none', (t) => {
  const pre = filter(t, 'lru-a', { settings: { Contrast2012: 40, Exposure2012: 0.5 }, curves: { ToneCurvePV2012: [[0, 20], [255, 240]] }, look: null });
  const lut = filter(t, 'lut-a', { settings: {}, curves: {}, look: { name: 'My LUT', amount: 1 } }, true);
  assert.equal(amountKind(filterEdit(pre), pre), 'preset');
  assert.equal(amountKind(filterEdit(lut), lut), 'look');
  assert.equal(amountKind({ ...filterEdit(lut), look: { name: 'Another', amount: 1 } }, lut), null, 'the LUT was changed for another: its own slider is with the list of LUTs');
  assert.equal(amountKind(filterEdit('film'), 'film'), 'profile');
  assert.equal(amountKind(withProfile(filterEdit('film'), 'cream'), 'film'), null);
  assert.equal(amountKind(filterEdit('natural'), 'natural'), null);
  assert.equal(amountKind(newEdit(), 'gone'), null);
  // half of what the preset sets; what was changed by hand stays
  const mine = withValues(filterEdit(pre), { Shadows2012: 30, Exposure2012: 1 }), half = withAmount(mine, pre, 50);
  assert.deepEqual([valueOf(half, 'Contrast2012'), valueOf(half, 'Exposure2012'), valueOf(half, 'Shadows2012'), amountOn(half, pre)], [20, 1, 30, 50]);
  assert.deepEqual(half.curves.ToneCurvePV2012, [[0, 10], [255, 248]], 'the curve is halfway to a straight line');
  const back = withAmount(half, pre, 100);
  assert.deepEqual([valueOf(back, 'Contrast2012'), valueOf(back, 'Exposure2012'), back.pre ?? null], [40, 1, null], 'and back again');
  const none = withAmount(filterEdit(pre), pre, 0);
  assert.equal(valueOf(none, 'Contrast2012'), 0);
  assert.equal(amountOn(none, pre), 0);
  assert.equal(isTuned(none, pre), true, '0 is a change that is kept');
  assert.equal(valueOf(withAmount(none, pre, 200), 'Contrast2012'), 80, 'up to twice as strong');
  assert.equal(amountOn(half, 'film'), 100, 'the 数量 belongs to the preset it was set for');
});

test('another filter: its colours are there in the very same frame; a LUT that loads later is drawn as soon as it has', (t) => {
  const cam = camera(), a = newEdit({ s: { Exposure2012: 1 } }), b = newEdit({ s: { Saturation: -100 } });
  for (let i = 0; i < 60; i++) { cam.now += 16; cam.live.step(a, cam.now, () => cam.pic, 'a'); }
  cam.now += 16;
  const look = cam.live.step(b, cam.now, () => null, 'b'), out = [0, 0, 0];
  lookColor(look, 220, 40, 40, out);
  assert.ok(Math.max(...out) - Math.min(...out) < 4, 'not one frame of the new filter with the colours of the one before');
  // a filter naming a LUT that is not in memory yet
  const named = newEdit({ look: { name: 'Late LUT', amount: 1 } }), id = 'late-lut';
  t.after(() => removeProfile(id));
  cam.now += 16;
  lookColor(cam.live.step(named, cam.now, () => null, 'c'), 200, 60, 60, out);
  assert.ok(out[0] > 180 && out[1] < 80, 'drawn without it meanwhile');
  addProfile({ id, name: 'Late LUT', n: 2, data: new Uint16Array(24).fill(32768) }); // everything becomes one grey
  cam.now += 16;
  lookColor(cam.live.step(named, cam.now, () => null, 'c'), 200, 60, 60, out);
  assert.ok(Math.max(...out) - Math.min(...out) < 4 && Math.abs(out[0] - 128) < 4, `the LUT is in (${out.map(Math.round)})`);
});

test('the spread the filter had been drawn with is taken over, so the picture does not jump when the first slider moves', () => {
  const cam = camera({ pic: picture(60) }), edit = newEdit({ s: { Contrast2012: 60 } }), seed = statsOf(picture(60)).q;
  const first = cam.live.step(edit, 5000, () => null, 'a', seed);
  assert.ok(same(first.lut, compileLook(editParsed(edit), { q: seed.slice() }, LIVE.draft).lut));
  cam.live.reset();
  assert.ok(same(cam.live.step(edit, 5000, () => null, 'a').lut, compileLook(editParsed(edit), undefined, LIVE.draft).lut), 'without one: an average picture');
});

test('a photo taken with a preset has what the viewfinder cannot show: its 纹理, 清晰度 and 锐化, as in the editor', (t) => {
  const w = 48, h = 32, raw = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { const v = ((i % w) >> 3) % 2 ? 150 : 90; raw.set([v + 20, v, v - 20, 255], i * 4); } // stripes: something with edges
  const made = (o) => { const px = raw.slice(); developPixels(px, w, h, o); return px; };
  const crisp = filter(t, 'lru-crisp', { settings: { Contrast2012: 20, Texture: 30, Clarity2012: 40, Sharpness: 60 }, curves: {}, look: null });
  const plain = filter(t, 'lru-plain', { settings: { Contrast2012: 20 }, curves: {}, look: null });
  const photo = made({ preset: crisp }), editor = raw.slice(), flat = made({ preset: plain });
  renderEdit(editor, w, h, filterEdit(crisp), { stats: lookStats(raw, w, h), photo: [w, h] });
  assert.ok(same(photo, editor), 'the photo is what the editor shows when it is opened');
  assert.ok(Math.max(...photo.map((v, i) => Math.abs(v - flat[i]))) > 8, 'and its edges are crisper than without');
  const live = raw.slice();
  applyColor(live, w, h, plain);
  assert.ok(same(flat, live), 'a preset without them: exactly what the viewfinder shows');
  assert.ok(same(made({ preset: plain, shot: filterEdit(crisp) }), photo), 'and what 调色 made of a filter goes before the filter');
});
