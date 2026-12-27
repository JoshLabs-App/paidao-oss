import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GRIDS, aidsOf, levelOf, paintMarks, LEVEL_OK, ZEBRA_FROM, PEAK_FROM } from '../core/aids.js';
import { downFromAngles, holdFromDown } from '../core/hold.js';

const web = (f) => readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8');
/** The level for a phone that reports these angles. */
const at = (beta, gamma, page = 0, front = false) => levelOf(holdFromDown(downFromAngles(beta, gamma), page), front);
const near = (a, b, eps = 0.1) => Math.abs(a - b) < eps;

test('取景辅助: what is kept is made whole, and nothing but the thirds is on at the start', () => {
  assert.deepEqual(aidsOf(undefined), { grid: 'thirds', level: false, histogram: false, zebra: false, peaking: false });
  assert.deepEqual(aidsOf({ grid: 'golden', zebra: true, level: 'yes', old: 1 }), { grid: 'golden', level: false, histogram: false, zebra: true, peaking: false });
  assert.equal(aidsOf({ grid: 'toString' }).grid, 'thirds');
  for (const [id, g] of Object.entries(GRIDS)) assert.ok(g.name && (id === 'off') === !g.path, id);
});

test('水平仪: the line is the horizon, whichever way the phone is held', () => {
  let l = at(90, 0);
  assert.ok(!l.flat && near(l.angle, 0) && l.rest === 0 && l.ok);
  // the phone leans clockwise by 10°: the horizon in the picture leans the other way
  l = levelOf(holdFromDown([Math.sin(Math.PI / 18), -Math.cos(Math.PI / 18), 0]));
  assert.ok(near(l.angle, -10) && !l.ok);
  // on its side with the page locked upright: the horizon runs up and down the page
  l = at(0, 90);
  assert.ok(near(Math.abs(l.angle), 90) && l.rest === 90 && l.ok);
  l = at(0, -87);
  assert.ok(near(Math.abs(l.angle), 90) && l.rest === 90, 'leaning back does not tilt it');
  // the page turned with the phone: it lies across the page again
  l = at(0, -90, 90);
  assert.ok(near(l.angle, 0) && l.rest === 0 && l.ok);
  // just inside and just outside of "straight"
  const lean = (a) => levelOf(holdFromDown([Math.sin(a * Math.PI / 180), -Math.cos(a * Math.PI / 180), 0]));
  assert.ok(lean(LEVEL_OK - 0.1).ok && !lean(LEVEL_OK + 0.1).ok);
  assert.equal(levelOf(null), null, 'a computer says nothing');
});

test('水平仪 lying flat: the loose cross is the spot straight below the camera', () => {
  let l = at(0, 0);
  assert.ok(l.flat && near(l.x, 0) && near(l.y, 0) && l.ok);
  l = at(0, 5); // the right edge is lower: straight below lies to the right
  assert.ok(l.flat && near(l.x, 5) && near(l.y, 0) && !l.ok);
  l = at(5, 0); // the top edge is higher: straight below lies towards the bottom
  assert.ok(near(l.x, 0) && near(l.y, 5));
  // pointing at the ceiling it is the spot straight above, which lies the other way
  l = at(180, 5);
  assert.ok(l.flat && l.ok === false && near(Math.abs(l.x), 5));
  // the front camera points up while the phone lies on its back
  assert.ok(near(at(0, 5, 0, true).x, -5));
});

test('过曝提示 and 对焦提示 mark the right cells, the first row on top', () => {
  const w = 16, h = 4, px = new Uint8Array(w * h * 4), out = new Uint8ClampedArray(w * h * 4).fill(9);
  const set = (x, y, c) => px.set(c, ((h - 1 - y) * w + x) * 4); // what the graphics card hands over begins at the bottom
  const got = (x, y) => [...out.slice((y * w + x) * 4, (y * w + x) * 4 + 4)];
  for (let x = 0; x < w; x++) set(x, 0, [255, 255, 255, 0]);
  set(3, 2, [90, 90, 90, PEAK_FROM]); set(4, 2, [90, 90, 90, PEAK_FROM - 1]);
  paintMarks(px, w, h, out, { zebra: true, peaking: true });
  const stripes = Array.from({ length: w }, (_, x) => (got(x, 0)[0] < 128 ? 1 : 0)).join('');
  assert.equal(stripes, '1111000011110000', 'stripes across what is blown out');
  assert.ok(got(3, 2)[3] > 200 && got(3, 2)[0] === 255 && got(3, 2)[2] < 100, 'red on what is sharp');
  assert.deepEqual(got(4, 2), [0, 0, 0, 0]); assert.deepEqual(got(0, 3), [0, 0, 0, 0], 'see-through elsewhere, also where something was painted before');
  paintMarks(px, w, h, out, { zebra: true, peaking: true, phase: 2 });
  assert.equal(Array.from({ length: w }, (_, x) => (got(x, 0)[0] < 128 ? 1 : 0)).join(''), '1100001111000011', 'the stripes move');
  paintMarks(px, w, h, out, { peaking: true });
  assert.deepEqual(got(0, 0), [0, 0, 0, 0], 'each on its own');
  set(0, 0, [ZEBRA_FROM - 1, ZEBRA_FROM - 1, ZEBRA_FROM - 1, 0]); set(1, 0, [255, 0, 0, 0]);
  paintMarks(px, w, h, out, { zebra: true });
  assert.ok(!got(0, 0)[3] && !got(1, 0)[3] && got(2, 0)[3], 'a strong colour is not blown out');
});

test('the aids are drawn over the canvas that is photographed and recorded, never on it', () => {
  const aids = web('aids.js'), probe = web('probe.js'), html = web('index.html');
  assert.doesNotMatch(aids, /\$\('view'\)/, 'web/aids.js does not touch the viewfinder canvas');
  for (const id of ['grid-lines', 'marks', 'level', 'hist']) assert.match(html, new RegExp(`id="${id}"`));
  // the viewfinder expects its own state back
  const ask = probe.slice(probe.indexOf('  ask('), probe.indexOf('  /** The cells'));
  assert.match(ask, /bindFramebuffer\(gl\.FRAMEBUFFER, null\);\s+gl\.viewport\(0, 0, W, H\);\s+\}/, 'ends with the canvas as the target');
  assert.ok(ask.lastIndexOf('gl.activeTexture(gl.TEXTURE0)') > ask.lastIndexOf('gl.activeTexture(gl.TEXTURE5)'), 'and with the camera texture unit');
  assert.match(probe, /fenceSync\(/, 'with WebGL 2 the page does not wait for the graphics card');
  const app = web('app.js');
  assert.ok(app.indexOf('aids.frame(') > app.indexOf('S.vf.draw('), 'the aids look at the picture after it was drawn');
});
