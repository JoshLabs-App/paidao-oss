// The live views follow the picture the way the saved photo does: baking a table in slices
// (core/lrlook.js compileLookSteps), the editor handing one set of stats to the live view and the
// saved photo (core/lrextra.js), the camera's follower (core/lrfollow.js), and u_lr_p as six vec4.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseLrPreset, LR_DEFAULTS } from '../core/lrpreset.js';
import { compileLook, compileLookSteps, applyLook, lookColor, lookStats, lookUniforms, LOOK_GLSL, LOOK_LUT_N } from '../core/lrlook.js';
import { lrPoint, lrAdaptive } from '../core/lrmodel.js';
import { compileEdit, renderEdit } from '../core/lrextra.js';
import { newEdit } from '../core/lredit.js';
import { grainNoise } from '../core/color.js';
import { LookFollower, lookDrift, FOLLOW } from '../core/lrfollow.js';
import * as core from '../core/index.js';
import { rng } from './synth.js';

const web = new URL('../web/', import.meta.url);
const builtIn = (id) => parseLrPreset(readFileSync(new URL(`presets/${id}.xmp`, web), 'utf8'), `${id}.xmp`);
const BENDS = { settings: { Contrast2012: 40, Highlights2012: -60, Shadows2012: 50, Exposure2012: 0.3 }, curves: {}, look: null }; // follows the picture
const FIXED = { settings: { Exposure2012: 0.5, Saturation: 20, Whites2012: 15 }, curves: {}, look: null };                      // the same on every picture
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const differ = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };

/** A test picture: a slope of brightness around `key` (0..1) with some colour and a little noise. */
function picture(seed, key, spread, w = 96, h = 72) {
  const r = rng(seed), px = new Uint8ClampedArray(w * h * 4), tint = [r() * 0.2 - 0.1, r() * 0.2 - 0.1, r() * 0.2 - 0.1];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = key + spread * ((x / w + y / h) / 2 - 0.5) + (r() - 0.5) * 0.06, i = (y * w + x) * 4;
    for (let c = 0; c < 3; c++) px[i + c] = Math.round(Math.min(1, Math.max(0, v + tint[c] * (x / w))) * 255);
    px[i + 3] = 255;
  }
  return { data: px, width: w, height: h };
}
const statsOf = (p) => lookStats(p.data, p.width, p.height);
const DARK = picture(1, 0.25, 0.4), BRIGHT = picture(2, 0.75, 0.4), MIDDLE = picture(3, 0.5, 0.9);

test('baking a table in slices gives the same bytes as compileLook', () => {
  const rows = LOOK_LUT_N * LOOK_LUT_N;
  for (const [name, parsed] of [['bends', BENDS], ['fixed', FIXED]]) {
    for (const stats of [undefined, statsOf(DARK)]) {
      const whole = compileLook(parsed, stats), steps = compileLookSteps(parsed, stats);
      let n = 0, last = 0, s = steps.next();
      while (!s.done) { assert.ok(s.value > last && s.value <= 1, `${name}: the share done rises (${s.value} after ${last})`); last = s.value; n++; s = steps.next(); }
      assert.equal(n, rows * (whole.lut2 ? 2 : 1), `${name}: one slice per row of each table`);
      assert.equal(last, 1);
      const sliced = s.value;
      assert.ok(same(sliced.lut, whole.lut) && same(sliced.p, whole.p) && (!whole.lut2 || same(sliced.lut2, whole.lut2)), `${name}: tables and numbers, ${stats ? 'for a picture' : 'for an average photo'}`);
      assert.deepEqual({ ...sliced, lut: 0, p: 0 }, { ...whole, lut: 0, p: 0 }, `${name}: everything else`);
      assert.equal(sliced.lut.length, LOOK_LUT_N ** 3 * 3);
    }
  }
  // and the table is what the engine says about each colour of the lattice, for that picture
  const stats = statsOf(BRIGHT), s = { ...LR_DEFAULTS, ...BENDS.settings }, n = LOOK_LUT_N, out = [0, 0, 0], lut = compileLook(BENDS, stats).lut;
  assert.ok(lrAdaptive(s), 'the test preset follows the picture');
  const point = lrPoint({ s, curves: {}, look: null }, stats);
  let i = 0;
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    point(r / (n - 1), g / (n - 1), b / (n - 1), out);
    for (let c = 0; c < 3; c++, i++) if (lut[i] !== Math.round(Math.min(1, Math.max(0, out[c])) * 255)) assert.fail(`lattice colour ${r},${g},${b} channel ${c}`);
  }
});

test('a look compiled with stats is not baked again; one compiled without is baked for the pixels it is given', () => {
  const own = compileLook(BENDS, statsOf(DARK)), open = compileLook(BENDS);
  assert.deepEqual([own.adaptive, own.parsed, open.adaptive, open.parsed === BENDS], [false, null, true, true]);
  assert.deepEqual([compileLook(FIXED).adaptive, compileLook(FIXED).parsed], [false, null], 'a preset that does not bend is never open');
  const px = () => BRIGHT.data.slice(), { width: w, height: h } = BRIGHT;
  const kept = applyLook(px(), w, h, own), rebaked = applyLook(px(), w, h, open), forBright = applyLook(px(), w, h, compileLook(BENDS, statsOf(BRIGHT)));
  assert.ok(same(rebaked, forBright), 'the open look is baked for the picture it is drawn on');
  assert.ok(differ(kept, forBright) > kept.length / 8, 'the look made for another picture keeps its own table');
  const out = [0, 0, 0], src = BRIGHT.data;
  for (let i = 0; i < src.length; i += 4) { // every pixel went through the table made for DARK, untouched
    lookColor(own, src[i], src[i + 1], src[i + 2], out);
    for (let c = 0; c < 3; c++) if (kept[i + c] !== Math.round(out[c])) assert.fail(`pixel ${i / 4} channel ${c}: ${kept[i + c]} against ${out[c]}`);
  }
});

test('the editor: compileEdit and renderEdit given the same stats agree with applyLook of a look compiled with those stats', () => {
  const s = { ...BENDS.settings, Dehaze: 20, PostCropVignetteAmount: -25, GrainAmount: 30 };
  const edit = newEdit({ s }), key = JSON.stringify(edit), parsed = { settings: { ...LR_DEFAULTS, ...s }, curves: {}, look: null };
  const stats = statsOf(MIDDLE);                                    // the whole photo, as loaded
  const px = () => DARK.data.slice(), { width: w, height: h } = DARK; // the pixels being drawn are not the whole photo
  const live = compileEdit(edit, stats), engine = compileLook(parsed, stats);
  assert.deepEqual([live.adaptive, live.parsed], [false, null], 'the live look is fixed to the photo');
  assert.ok(same(live.lut, engine.lut) && same(live.p, engine.p), 'the live view draws the table baked for the photo');
  const saved = renderEdit(px(), w, h, edit, { stats });
  assert.ok(same(saved, applyLook(px(), w, h, engine, grainNoise)), 'the saved photo is that table on the pixels');
  assert.ok(same(saved, renderEdit(px(), w, h, edit, { look: live })), 'the same with the live view\'s own look handed over');
  assert.ok(differ(saved, renderEdit(px(), w, h, edit)) > saved.length / 8, 'without the stats the table is baked for the pixels at hand instead');
  assert.equal(JSON.stringify(edit), key, 'the edit is left alone');
  // without vignette and grain every saved pixel is the live table read at that colour: what the live view shows
  const plain = newEdit({ s: BENDS.settings }), table = compileEdit(plain, stats), out = [0, 0, 0], src = DARK.data, flat = renderEdit(px(), w, h, plain, { stats });
  for (let i = 0; i < src.length; i += 4) {
    lookColor(table, src[i], src[i + 1], src[i + 2], out);
    for (let c = 0; c < 3; c++) if (flat[i + c] !== Math.round(out[c])) assert.fail(`pixel ${i / 4} channel ${c}: ${flat[i + c]} against ${out[c]}`);
  }
  assert.ok(compileEdit(newEdit({ s: BENDS.settings })).adaptive, 'compileEdit without stats stays open, as before');
});

test('lookDrift: nothing for the same picture or a preset that does not bend, little for a hair of change, a lot for another picture', () => {
  const a = statsOf(DARK), b = statsOf(BRIGHT), nudged = { q: b.q.map((v) => v + 0.002) };
  assert.equal(lookDrift(BENDS, a, a), 0);
  assert.equal(lookDrift(FIXED, a, b), 0);
  const near = lookDrift(BENDS, nudged, b), far = lookDrift(BENDS, a, b);
  assert.ok(near >= 0 && near < FOLLOW.drift && far > 3 * FOLLOW.drift, `a hair brighter ${near}, another picture ${far}`);
});

test('the camera\'s follower: bakes for the picture in view a little per frame, stays put on a still picture, follows a new one', () => {
  let t = 0, ticks = 0, reads = 0, shown = DARK;
  const f = new LookFollower({ clock: () => { ticks++; return (t += 0.25); } }); // every look at the clock costs a quarter of a millisecond
  const base = compileLook(BENDS), read = () => { reads++; return shown; };
  const perFrame = FOLLOW.budget / 0.25 + 1;                                     // looks at the clock a frame may take
  let now = 0, worst = 0;
  const frame = () => { const before = ticks, look = f.step(base, now, read); worst = Math.max(worst, ticks - before); now += 16; return look; };
  const run = (frames) => { const seen = new Set(); for (let i = 0; i < frames; i++) seen.add(frame()); return seen; };

  // a preset that does not bend: handed straight back, the picture is never read
  const fixed = compileLook(FIXED);
  assert.equal(f.step(fixed, 0, read), fixed);
  assert.equal(reads, 0);

  assert.equal(frame(), base, 'the first frame still shows the average-photo table');
  assert.equal(reads, 1, 'and reads the picture at once');
  const first = [...run(100)].pop();
  assert.notEqual(first, base, 'a table for the picture is on screen within 100 frames');
  assert.ok(same(first.lut, compileLook(BENDS, statsOf(DARK)).lut), 'it is the table the saved photo would get');
  assert.deepEqual([first.adaptive, first.parsed], [false, null]);
  assert.ok(worst <= perFrame, `no frame bakes for longer than its budget (${worst} looks at the clock, ${perFrame} allowed)`);

  // a still picture: the table stays put and nothing is baked
  const before = ticks, still = run(250);
  assert.deepEqual([...still], [first], 'the same table for 4 seconds of the same picture');
  assert.equal(ticks, before, 'no baking at all');
  assert.ok(Math.abs(reads - now / FOLLOW.every) <= 1, `the picture is read every ${FOLLOW.every} ms (${reads} times in ${now} ms)`);

  // the picture changes: new tables arrive, and the last one fits the new picture
  shown = BRIGHT;
  const moving = run(700);
  assert.ok(moving.size >= 2, 'a new table was swapped in');
  const settled = frame(), made = f.made.get(base);
  assert.equal(made.look, settled);
  assert.ok(lookDrift(BENDS, made.stats, statsOf(BRIGHT)) <= FOLLOW.drift, 'the table on screen is within the allowed drift of the new picture');
  assert.ok(lookDrift(BENDS, statsOf(DARK), statsOf(BRIGHT)) > 3 * FOLLOW.drift, 'which the old table was far from');
  assert.ok(worst <= perFrame, `still within the budget (${worst})`);
  assert.deepEqual([...run(250)], [settled], 'and stays put again');

  // the camera is opened again (reset), or no frame came for a while: the picture is read at once
  let n = reads;
  f.reset(); frame();
  assert.equal(reads, n + 1, 'after reset');
  assert.equal(frame(), settled, 'the table baked before is the first guess');
  n = reads; now += FOLLOW.gap + 100; frame();
  assert.equal(reads, n + 1, 'after a gap');

  // nothing to read yet (the camera has only just started): asked again on the very next frame
  f.reset(); n = reads;
  const nothing = () => { reads++; return null; };
  f.step(base, now, nothing); now += 16; f.step(base, now, nothing); now += 16; frame(); now += 16; frame();
  assert.equal(reads, n + 3, 'two empty readings, then a real one, then none for half a second');

  // another preset takes over at once and starts from its own average table
  const other = compileLook({ ...BENDS, settings: { ...BENDS.settings, Contrast2012: -30 } });
  assert.equal(frame() === settled && f.step(other, now, read), other);
});

test('u_lr_p travels as six vec4, and the shaders read each number from its own slot', () => {
  assert.match(LOOK_GLSL, /uniform vec4 u_lr_p\[6\];/);
  assert.doesNotMatch(LOOK_GLSL, /uniform float u_lr_p/);
  const uses = [...LOOK_GLSL.matchAll(/u_lr_p\[(\d+)\](\.[xyzw]\b)?/g)].slice(1); // the first is the declaration
  assert.ok(uses.length >= 15 && uses.every((m) => m[2] && +m[1] < 6), 'every use names one of the 6 vectors and one of its 4 parts');
  const slots = [...new Set(uses.map((m) => +m[1] * 4 + 'xyzw'.indexOf(m[2][1])))].sort((a, b) => a - b);
  assert.deepEqual(slots, [0, 1, 2, 3, 4, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 19], 'the slots applyLook reads: local part, vignette, grain, second table');
  const p = lookUniforms(compileLook(BENDS)).u_lr_p;
  assert.ok(p instanceof Float32Array && p.length === 24, '24 numbers = 6 x 4');
  for (const f of ['viewfinder.js', 'editor-view.js']) {
    const src = readFileSync(new URL(f, web), 'utf8');
    assert.match(src, /uniform4fv\([\w.]*u_lr_p,/, `${f} uploads u_lr_p as vec4`);
    assert.doesNotMatch(src, /uniform1fv\([\w.]*u_lr_p/, `${f}: not as single floats`);
  }
});

test('the web layer finds what it needs in core/index.js, and both live views are wired to the picture', () => {
  for (const n of ['lookStats', 'compileLookSteps', 'LookFollower', 'STAT_SIDE']) assert.ok(n in core, n);
  const vf = readFileSync(new URL('viewfinder.js', web), 'utf8'), ed = readFileSync(new URL('editor-view.js', web), 'utf8');
  assert.match(vf, /this\.follow\.step\(/, 'the viewfinder asks the follower for the look of each frame');
  assert.match(vf, /this\.follow\.reset\(\)/, 'and forgets the picture when the camera is opened again');
  assert.doesNotMatch(vf, /setInterval|setTimeout/, 'no timers: nothing runs while the camera is off');
  assert.ok(vf.indexOf('this.follow.step(') < vf.indexOf('gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src)'), 'the picture is read before the new frame is sent to the GPU');
  assert.match(vf, /getContext\('webgl2', opts\) \|\| this\.canvas\.getContext\('webgl', opts\)/, 'WebGL 2 where there is one, WebGL 1 otherwise');
  assert.match(vf, /fenceSync\(/, 'with WebGL 2 the pixels are taken on a later frame, without waiting for the GPU');
  assert.match(vf.slice(vf.indexOf('  clear() {')), /this\._dropWait\(\)/, 'a copy still on its way is dropped when the camera stops');
  assert.equal((vf.match(/createTexture\(/g) || []).length, 4, 'no texture was added: the frame, the grain tile, one helper for the table and the blurred copy, and the picture under an edit');
  assert.ok(vf.indexOf('this.live.step(') > 0 && vf.indexOf('this.live.step(') < vf.indexOf('gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src)'), 'an edit made on the camera page follows the picture the same way');
  assert.match(ed, /compileEdit\(edit, this\.stats\)/, 'the editor bakes the live table for the photo');
  const renders = [...ed.matchAll(/renderEdit\(([^;]*);/g)].map((m) => m[1]);
  assert.ok(renders.length >= 4 && renders.every((r) => /stats: this\.stats|\blook\b/.test(r)), 'every saved or small rendering gets the same stats (or the live look itself)');
});
