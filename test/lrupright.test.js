// Upright: the tilt worked out from a picture's own lines (core/lrupright.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findLines, vanish, uprightOf, uprightFromGuides } from '../core/lrupright.js';
import { warpOf, warpPoint, unwarpPoint, cleanUpright } from '../core/lrwarp.js';
import { rng } from './synth.js';

const W = 480, H = 360;
/** A grey picture with dark lines on it; each line [x1, y1, x2, y2] in pixels. */
function picture(lines, { w = W, h = H, noise = 0, seed = 3 } = {}) {
  const px = new Uint8ClampedArray(w * h * 4), r = rng(seed);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let d = 1e9;
    for (const [x1, y1, x2, y2] of lines) {
      const vx = x2 - x1, vy = y2 - y1, t = Math.min(1, Math.max(0, ((x - x1) * vx + (y - y1) * vy) / (vx * vx + vy * vy)));
      d = Math.min(d, Math.hypot(x - x1 - t * vx, y - y1 - t * vy));
    }
    const v = 205 - 165 * Math.min(1, Math.max(0, 2.2 - d)) + (noise ? (r() - 0.5) * noise : 0);
    px.set([v, v, v, 255], (y * w + x) * 4);
  }
  return px;
}
/** What a camera held with this 几何 "the wrong way round" sees of straight lines on a wall: the lines of the photo, in pixels. */
function shot(s, wall, w = W, h = H) {
  const wp = warpOf({ s }, w, h);
  return wall.map(([x1, y1, x2, y2]) => { const a = warpPoint(wp, x1, y1), b = warpPoint(wp, x2, y2); return [a[0] * w, a[1] * h, b[0] * w, b[1] * h]; });
}
const WALL_V = [[0.2, 0.08, 0.2, 0.92], [0.4, 0.1, 0.4, 0.9], [0.6, 0.1, 0.6, 0.9], [0.8, 0.08, 0.8, 0.92]];
const WALL_H = [[0.1, 0.25, 0.9, 0.25], [0.12, 0.5, 0.88, 0.5], [0.1, 0.75, 0.9, 0.75]];
/** How far from upright (or level) the photo's lines come out under an Upright, in degrees: the worst of them. */
function lean(h8, lines, level = false, w = W, hh = H) {
  const wp = warpOf({ s: {}, up: cleanUpright({ mode: 'auto', h: h8 }) }, w, hh);
  let worst = 0;
  for (const [x1, y1, x2, y2] of lines) {
    const a = unwarpPoint(wp, x1 / w, y1 / hh), b = unwarpPoint(wp, x2 / w, y2 / hh), dx = (b[0] - a[0]) * w, dy = (b[1] - a[1]) * hh;
    worst = Math.max(worst, Math.abs(Math.atan2(level ? dy : dx, level ? dx : dy) * 180 / Math.PI) % 180);
  }
  return Math.min(worst, 180 - worst);
}
const plainLean = (lines, level = false) => lean([1, 0, 0, 0, 1, 0, 0, 0], lines, level);

test('findLines finds the straight edges of a picture, long ones first, and nothing in an empty one', () => {
  const lines = [[60, 40, 60, 320], [200, 30, 230, 330], [40, 180, 440, 200]], found = findLines(picture(lines), W, H);
  assert.ok(found.length >= 3 && found.length <= 12, `${found.length} lines`);
  assert.ok(found.every((s, i) => i === 0 || s.len <= found[i - 1].len));
  const R = Math.hypot(W, H) / 2, deg = (s) => Math.atan2(s.y2 - s.y1, s.x2 - s.x1) * 180 / Math.PI;
  for (const [x1, y1, x2, y2] of lines) {
    const want = ((Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI) + 180) % 180, mx = ((x1 + x2) / 2 - W / 2) / R, my = ((y1 + y2) / 2 - H / 2) / R;
    const hit = found.find((s) => Math.abs((((deg(s) + 180) % 180) - want + 90) % 180 - 90) < 0.7 && Math.hypot((s.x1 + s.x2) / 2 - mx, (s.y1 + s.y2) / 2 - my) < 0.06);
    assert.ok(hit && hit.len > Math.hypot(x2 - x1, y2 - y1) / R * 0.8, `the line ${[x1, y1, x2, y2]} at ${want.toFixed(1)}°`);
  }
  assert.deepEqual(findLines(picture([]), W, H), []);
  assert.ok(findLines(picture([], { noise: 30 }), W, H).length <= 1, 'noise is not lines');
});

test('vanish: the point a family of lines aims at; a line that does not belong is left out', () => {
  const seg = (x1, y1, x2, y2) => ({ x1, y1, x2, y2, len: Math.hypot(x2 - x1, y2 - y1) });
  const to = (px, py, x, y) => seg(x, y, x + (px - x) * 0.3, y + (py - y) * 0.3); // from (x, y) a bit of the way towards the point
  const p = vanish([to(0.1, -3, -0.6, 0.5), to(0.1, -3, -0.2, 0.5), to(0.1, -3, 0.3, 0.5), to(0.1, -3, 0.7, 0.4), seg(-0.5, 0.4, -0.3, -0.4)]);
  assert.ok(Math.abs(p.v[0] / p.v[2] - 0.1) < 0.02 && Math.abs(p.v[1] / p.v[2] + 3) < 0.05 && p.n === 4, JSON.stringify(p));
  const par = vanish([seg(-0.5, -0.5, -0.5, 0.5), seg(0, -0.4, 0, 0.4), seg(0.5, -0.5, 0.5, 0.5)]);
  assert.ok(Math.abs(par.v[2]) < 1e-6 && Math.abs(par.v[0]) < 1e-6 && par.n === 3, 'parallel lines meet infinitely far away');
  assert.equal(vanish([seg(0, 0, 0, 1)]), null);
});

test('垂直: a building shot from below comes out with upright walls', () => {
  for (const s of [{ PerspectiveVertical: 45 }, { PerspectiveVertical: 70, PerspectiveRotate: 4 }, { PerspectiveVertical: -35 }]) {
    const lines = shot(s, [...WALL_V, ...WALL_H]), walls = lines.slice(0, 4), h8 = uprightOf(findLines(picture(lines), W, H), 'vertical');
    assert.ok(h8 && h8.length === 8, `found for ${JSON.stringify(s)}`);
    assert.ok(plainLean(walls) > 3 && lean(h8, walls) < 0.5, `${JSON.stringify(s)}: ${plainLean(walls).toFixed(2)}° → ${lean(h8, walls).toFixed(2)}°`);
  }
  const noisy = shot({ PerspectiveVertical: 50 }, WALL_V), h8 = uprightOf(findLines(picture(noisy, { noise: 24 }), W, H), 'vertical');
  assert.ok(lean(h8, noisy) < 0.7, 'with noise in the picture too');
});

test('水平 only turns the picture; 自动 leaves a little of the lean; 完全 makes level lines level as well', () => {
  const turned = shot({ PerspectiveRotate: 6 }, [...WALL_V, ...WALL_H]), lv = uprightOf(findLines(picture(turned), W, H), 'level');
  assert.ok(lean(lv, turned.slice(0, 4)) < 0.4 && lean(lv, turned.slice(4), true) < 0.4);
  assert.ok(Math.abs(lv[6]) < 1e-9 && Math.abs(lv[7]) < 1e-9 && Math.abs(lv[0] - lv[4]) < 1e-9 && Math.abs(lv[1] + lv[3]) < 1e-9, 'a turn and nothing else');
  const up = shot({ PerspectiveVertical: 60, PerspectiveRotate: 3 }, [...WALL_V, ...WALL_H]), found = findLines(picture(up), W, H), walls = up.slice(0, 4);
  const level = uprightOf(found, 'level'), auto = uprightOf(found, 'auto'), vert = uprightOf(found, 'vertical');
  assert.ok(Math.abs(level[7]) < 1e-9 && lean(level, walls) > 2, '水平 does not take the lean out');
  assert.ok(lean(vert, walls) < 0.5 && lean(auto, walls) > lean(vert, walls) + 0.3 && lean(auto, walls) < plainLean(walls) * 0.4, `自动 ${lean(auto, walls).toFixed(2)}° between ${lean(vert, walls).toFixed(2)}° and ${plainLean(walls).toFixed(2)}°`);
  const both = shot({ PerspectiveVertical: 40, PerspectiveHorizontal: -45 }, [...WALL_V, ...WALL_H]), f2 = findLines(picture(both), W, H);
  const full = uprightOf(f2, 'full'), v2 = uprightOf(f2, 'vertical');
  assert.ok(lean(full, both.slice(0, 4)) < 0.6 && lean(full, both.slice(4), true) < 0.6, `完全: ${lean(full, both.slice(0, 4)).toFixed(2)}° and ${lean(full, both.slice(4), true).toFixed(2)}°`);
  assert.ok(lean(v2, both.slice(0, 4)) < 0.6 && lean(v2, both.slice(4), true) > 2, '垂直 leaves the level lines leaning');
  const lying = shot({ PerspectiveRotate: -5 }, WALL_H), flat = uprightOf(findLines(picture(lying), W, H), 'auto');
  assert.ok(flat && lean(flat, lying, true) < 0.4, 'nothing upright in the picture: 自动 goes by the level lines');
});

test('no lines, or lines that say nothing: no Upright', () => {
  for (const mode of ['auto', 'level', 'vertical', 'full']) assert.equal(uprightOf([], mode), null, mode);
  assert.equal(uprightOf(findLines(picture([[100, 100, 380, 260]]), W, H), 'vertical'), null, 'one slanted line');
  assert.equal(uprightOf(findLines(picture(shot({ PerspectiveRotate: 6 }, WALL_H)), W, H), 'vertical'), null, 'only level lines: nothing to make upright');
  const steep = [[100, 20, 180, 340], [380, 20, 300, 340]]; // meeting just below the picture: not a wall seen from below
  assert.equal(uprightOf(findLines(picture(steep), W, H), 'vertical'), null);
});

test('引导式: one line turns the picture, two take the lean out, and level guides do the same sideways', () => {
  const frac = ([x1, y1, x2, y2]) => [x1 / W, y1 / H, x2 / W, y2 / H], guided = (lines, look) => uprightFromGuides(lines.map(frac), W, H, look);
  assert.deepEqual(guided([]), [1, 0, 0, 0, 1, 0, 0, 0]);
  const one = [[200, 40, 230, 330]], h1 = guided(one);
  assert.ok(lean(h1, one) < 1e-4 && Math.abs(h1[6]) < 1e-12 && Math.abs(h1[7]) < 1e-12, 'one upright guide: a turn');
  const two = shot({ PerspectiveVertical: 55 }, WALL_V.slice(0, 2)).concat(shot({ PerspectiveVertical: 55 }, WALL_V.slice(3))), h2 = guided(two.slice(0, 2));
  assert.ok(plainLean(two) > 3 && lean(h2, two) < 1e-3, `two guides straighten the third wall too: ${lean(h2, two)}`);
  const both = shot({ PerspectiveVertical: 40, PerspectiveHorizontal: 30, PerspectiveRotate: 2 }, [WALL_V[0], WALL_V[3], WALL_H[0], WALL_H[2], WALL_V[1], WALL_H[1]]), h4 = guided(both.slice(0, 4));
  assert.ok(lean(h4, [both[0], both[1], both[4]]) < 1e-3 && lean(h4, [both[2], both[3], both[5]], true) < 1e-3, 'four guides: upright and level');
  const lvl = [[60, 200, 420, 215]], h5 = guided(lvl);
  assert.ok(lean(h5, lvl, true) < 1e-4, 'one level guide alone turns the picture');
  const mixed = [[240, 40, 250, 320], [60, 200, 420, 215]], h6 = guided(mixed);
  assert.ok(lean(h6, [mixed[0]]) < 1e-4 && lean(h6, [mixed[1]], true) < 1e-4, 'one of each: upright by a turn, level by a push');
  assert.equal(guided([[100, 20, 180, 340], [380, 20, 300, 340]]), null, 'two guides that meet inside the picture ask too much');
  const bent = guided(two.slice(0, 2), { s: { LensManualDistortionAmount: 50 } });
  assert.ok(bent && Math.abs(bent[7] - h2[7]) > 1e-4, 'with 扭曲度 on, the guides are read where the bend puts them');
});

test('Upright goes by the picture as it is looked at: quarter turns, mirror and 拉直 of the crop count', () => {
  // The same wall, photographed with the camera on its side: in the photo the walls lie flat and lean together to one side.
  const side = shot({ PerspectiveHorizontal: 50 }, [...WALL_H, ...WALL_V]), walls = side.slice(0, 3), found = findLines(picture(side), W, H);
  assert.ok(lean(uprightOf(found, 'vertical'), walls, true) > 2, 'read as it lies, the walls are level lines: 垂直 leaves them leaning');
  for (const crop of [{ rot: 1 }, { rot: 3 }, { rot: 1, flipH: true }]) {
    const h8 = uprightOf(found, 'vertical', { crop });
    assert.ok(h8 && plainLean(walls, true) > 2 && lean(h8, walls, true) < 0.5, `${JSON.stringify(crop)}: the walls come out parallel (${h8 && lean(h8, walls, true).toFixed(2)}°)`);
  }
  // 拉直 has turned the picture 5° on screen: 水平 turns it back so that it is level as seen.
  const straight = [...WALL_V, ...WALL_H].map(([x1, y1, x2, y2]) => [x1 * W, y1 * H, x2 * W, y2 * H]), f2 = findLines(picture(straight), W, H);
  const flat = uprightOf(f2, 'level'), turned = uprightOf(f2, 'level', { crop: { angle: 5 } });
  assert.ok(Math.abs(flat[1]) < 2e-3, 'nothing to do for a straight picture');
  assert.ok(Math.abs(Math.atan2(turned[3], turned[0]) * 180 / Math.PI) > 4.5 && Math.abs(Math.atan2(turned[3], turned[0]) * 180 / Math.PI) < 5.5, `turned back by the 拉直 angle: ${JSON.stringify(turned.slice(0, 4))}`);
  // a guide drawn along a wall of the sideways photo is an upright line as seen
  const g = uprightFromGuides([walls[0], walls[2]].map(([x1, y1, x2, y2]) => [x1 / W, y1 / H, x2 / W, y2 / H]), W, H, { crop: { rot: 1 } });
  assert.ok(g && lean(g, walls, true) < 1e-3, 'guides on a turned picture');
});
