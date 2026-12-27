import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import * as core from '../core/index.js';
import { PROMPTS, promptFor } from '../worker/templates.js';
import { cleanWish } from '../worker/wish.js';

const near = (a, b, d, m) => assert.ok(Math.abs(a - b) <= d, `${m}: ${a}, expected ${b} ± ${d}`);

test('AI templates: the app and the service know the same ones, each with an example picture', () => {
  assert.deepEqual(core.AI_TEMPLATES.map((t) => t.id).sort(), Object.keys(PROMPTS).sort());
  for (const t of core.AI_TEMPLATES) assert.ok(existsSync(new URL(`../web/samples/ai-${t.id}.webp`, import.meta.url)), t.id);
  assert.equal(promptFor(core.AI_OWN.id), null, '自己写 has no fixed prompt');
  for (const w of core.AI_WISHES) assert.equal(cleanWish(w), w);
  assert.equal(promptFor('constructor'), null); assert.equal(promptFor('write anything'), null);
});

test('AI 修图: the size sent keeps the shape and stays inside what the service takes', () => {
  const max = +readFileSync(new URL('../worker/api.js', import.meta.url), 'utf8').match(/MAX_SIDE = (\d+)/)[1];
  assert.equal(max, core.AI_LONG);
  for (const [w, h] of [[1440, 1920], [1920, 1080], [1000, 1000], [4096, 1000], [300, 400]]) {
    const s = core.aiSize(w, h);
    assert.ok(s.w % 16 === 0 && s.h % 16 === 0 && Math.max(s.w, s.h) <= max && Math.min(s.w, s.h) >= 256, `${w}×${h} → ${s.w}×${s.h}`);
    if (w / h < 3) near(s.w / s.h, w / h, 0.06, `${w}×${h} shape`);
  }
});

test('AI 修图: every failure is said in plain words, without the service or the model behind it', () => {
  for (const c of ['address', 'day', 'offline', 'refused', 'wish', 'busy', 'size', 'anything']) { const t = core.aiError(c); assert.ok(t.length > 5); assert.doesNotMatch(t, /cloudflare|flux|model|neuron|\d{3}/i); }
});

test('证件照: ids are unique, the file has the shape of the print, the head fits', () => {
  assert.equal(new Set(core.ID_SPECS.map((s) => s.id)).size, core.ID_SPECS.length);
  for (const s of core.ID_SPECS) {
    assert.ok(core.ID_GROUPS.some((g) => g.id === s.group), s.id);
    near(s.px[0] / s.px[1], s.w / s.h, 0.012, `${s.id}: shape`);
    assert.ok(s.top + s.head < s.h * 0.9, `${s.id}: room under the chin`);
    assert.ok(s.top > 0);
  }
});

test('证件照: published head rules hold', () => {
  const at = (id) => { const s = core.idSpec(id); return { ...s, mm: s.px[1] / s.h }; };
  for (const [id, lo, hi] of [['cn-pass', 28, 33], ['cn-visa', 28, 33], ['cn-drive', 19, 22], ['eu', 32, 36], ['uk', 29, 34], ['jp', 32, 36], ['kr', 32, 36], ['hk', 32, 36], ['tw', 32, 36], ['au', 32, 36], ['sg', 25, 35], ['in', 25, 35], ['ca', 31, 36], ['ca-visa', 31, 36], ['us', 25.5, 35]]) { const s = at(id); assert.ok(s.head > lo && s.head < hi, id); }
  for (const id of ['cn-pass', 'cn-visa']) { const s = at(id); assert.ok(s.top >= 3 && s.top <= 5 && s.h - s.top - s.head >= 7, `${id}: top 3–5, chin ≥ 7`); }
  const us = at('us'), eyes = 1 - (us.top + us.head * 0.48) / us.h; // eyes 56–69 % from the bottom
  assert.ok(eyes > 0.57 && eyes < 0.68, `US eye line ${eyes}`);
});

test('证件照: the crop puts crown and chin where the size wants them', () => {
  const s = core.idSpec('1cun'), c = core.idCrop(s, 200, 650, 400), k = s.px[0] / c.w;
  near((200 - c.y) * k, s.top / s.h * s.px[1], 1, 'crown'); near((650 - 200) * k, s.head / s.h * s.px[1], 1, 'head'); near(c.x + c.w / 2, 400, 1e-6, 'centred');
});

/** A dark round head on a light wall, with a coarse mask like the model's. */
function scene(n = 160) {
  const rgba = new Uint8ClampedArray(n * n * 4), coarse = new Float32Array(n * n), truth = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, d = Math.hypot(x - 80, y - 80), a = d < 40 ? 1 : 0;
    truth[i] = a; coarse[i] = Math.min(1, Math.max(0, (44 - d) / 8 + 0.0)); // soft and a little off
    rgba.set(a ? [60, 45, 40, 255] : [190, 200, 170, 255], i * 4);
  }
  return { n, rgba, coarse, truth };
}
test('证件照: the cut follows the edge in the photo, and the new background is one plain colour', () => {
  const { n, rgba, coarse, truth } = scene(), fine = core.refineAlpha(rgba, coarse, n, n);
  const err = (a) => a.reduce((s, v, i) => s + Math.abs(v - truth[i]), 0);
  assert.ok(err(fine) < err(coarse) * 0.6, `${err(fine)} against ${err(coarse)}`);
  core.changeBackground(rgba, fine, n, n, [67, 142, 219]);
  assert.deepEqual([...rgba.slice(0, 4)], [67, 142, 219, 255]);
  assert.deepEqual([...rgba.slice((80 * n + 80) * 4, (80 * n + 80) * 4 + 3)], [60, 45, 40], 'the person is untouched');
});

test('证件照: finds the top of the hair and says what is wrong', () => {
  const { n, coarse } = scene(), face = { centre: { x: 80, y: 85 }, width: 50, top: { x: 80, y: 60 } };
  near(core.crownOf(coarse, n, n, face), 41, 3, 'crown');
  const good = { turn: 0, closed: 0.1, open: 0, smile: 0.1 }, base = { face: good, light: [150, 145], headPx: 400, needPx: 300, cut: { sides: false, bottom: false, top: false } };
  assert.deepEqual(core.idProblems(base), []);
  assert.equal(core.idProblems({ ...base, face: { ...good, turn: 0.4, closed: 0.8 } }).length, 2);
  assert.equal(core.idProblems({ ...base, light: [150, 80], headPx: 100, faces: 2 }).length, 3);
  assert.match(core.idProblems({ ...base, cut: { sides: true, bottom: true, top: false } })[0], /肩膀/);
  assert.equal(core.idProblems({ ...base, outside: true }).length, 0); assert.equal(core.idProblems({ ...base, outside: true, keepBackground: true }).length, 1);
});

test('证件照: copies on a print stay inside the paper and never overlap', () => {
  for (const s of core.ID_SPECS) {
    const p = core.printSheet(s);
    assert.ok(p.cells.length >= 1, s.id);
    p.cells.forEach((a, i) => { assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= p.W && a.y + a.h <= p.H, s.id); for (const b of p.cells.slice(i + 1)) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y); });
  }
  assert.ok(core.printSheet(core.idSpec('1cun')).cells.length >= 8);
});

test('证件照: the print resolution is written into the JPEG', () => {
  const b = core.withDpi(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]).buffer, 300);
  assert.deepEqual([...b.slice(13, 18)], [1, 1, 44, 1, 44]);
});

test('证件照: someone standing behind is not kept', () => {
  const n = 40, a = new Float32Array(n * n);
  for (let y = 10; y < 40; y++) for (let x = 12; x < 28; x++) a[y * n + x] = 1;
  for (let y = 20; y < 40; y++) for (let x = 0; x < 5; x++) a[y * n + x] = 1;
  core.onlyThisPerson(a, n, n, { centre: { x: 20, y: 18 } });
  assert.equal(a[30 * n + 2], 0);
  assert.equal(a[30 * n + 20], 1);
});

test('证件照: plants behind the head are pointed out, a plain wall is not', () => {
  const face = { roll: 0, turn: 0, closed: 0, smile: 0, open: 0, size: 400, width: 300 }, cut = { sides: false, bottom: false, top: false };
  const say = (noise) => core.idProblems({ face, headPx: 900, needPx: 400, cut, noise }).some((t) => /背景太花/.test(t));
  assert.ok(say(24)); // a real selfie in front of plants, 2026-12-23
  assert.ok(!say(18));
});
