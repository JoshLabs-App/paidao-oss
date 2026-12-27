import { test } from 'node:test';
import assert from 'node:assert/strict';
import { downFromAngles, holdFromDown } from '../core/hold.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
const D = Math.PI / 180;
/** "Down" for a phone facing the user, turned clockwise by a degrees (0 = upright). */
const turned = (a) => [Math.sin(a * D), -Math.cos(a * D), 0];

test('"down" from the angles a browser reports', () => {
  const eq = (v, w) => assert.ok(v.every((x, i) => near(x, w[i])), `${v} ≠ ${w}`);
  eq(downFromAngles(90, 0), [0, -1, 0]); // held upright: down is towards the phone's bottom
  eq(downFromAngles(0, 0), [0, 0, -1]); // lying on a table, screen up: down is into the table
  eq(downFromAngles(0, 90), [1, 0, 0]); // right edge down
  eq(downFromAngles(0, -90), [-1, 0, 0]); // left edge down
  eq(downFromAngles(-90, 0), [0, 1, 0]); // upside down
  // on its side the angles jump when the screen leans a little the other way: the same "down"
  const a = downFromAngles(0, 80), b = downFromAngles(180, -80);
  assert.ok(near(a[0], b[0]) && near(a[1], b[1]) && near(a[2], -b[2]));
  for (const [beta, gamma] of [[37, 12], [-120, 80], [179, -89]]) assert.ok(near(Math.hypot(...downFromAngles(beta, gamma)), 1));
});

test('how the phone is held: straight, leaning, on its side', () => {
  let h = holdFromDown(turned(0));
  assert.deepEqual([h.flat, h.roll, h.tilt, h.turn], [false, 0, 0, 0]);
  assert.ok(near(h.pitchDown, 0));
  // leaning 10° clockwise: the level line shows it, the picture is not turned
  h = holdFromDown(turned(10));
  assert.ok(near(h.roll, 10) && near(h.tilt, 10) && h.turn === 0);
  h = holdFromDown(turned(-10));
  assert.ok(near(h.roll, 10) && near(h.tilt, -10) && h.turn === 0);
  // right edge down: turn the picture a quarter clockwise; the level line reads from that side
  h = holdFromDown(turned(90));
  assert.ok(h.turn === 90 && near(h.tilt, 0) && near(h.roll, 90));
  h = holdFromDown(turned(97));
  assert.ok(h.turn === 90 && near(h.tilt, 7));
  h = holdFromDown(turned(-90));
  assert.ok(h.turn === 270 && near(h.tilt, 0));
  // upside down is not turned on its head (see holdFromDown)
  assert.equal(holdFromDown(turned(180), 0, 90).turn, 0);
  // any length of "down" will do (the motion sensor gives m/s²)
  assert.equal(holdFromDown([9.6, -1, 0.5]).turn, 90);
});

test('the turn only changes when the phone is clearly there', () => {
  // from upright towards the right edge: stays 0 through the middle, 90 from 60° on
  let turn = 0;
  const seen = [];
  for (const a of [0, 20, 30, 40, 50, 59, 61, 75, 90]) { turn = holdFromDown(turned(a), 0, turn).turn; seen.push(turn); }
  assert.deepEqual(seen, [0, 0, 0, 0, 0, 0, 90, 90, 90]);
  // and back: stays 90 until 30°
  for (const a of [70, 59, 45, 31]) { turn = holdFromDown(turned(a), 0, turn).turn; assert.equal(turn, 90, `at ${a}`); }
  assert.equal(holdFromDown(turned(29), 0, turn).turn, 0);
  // lying flat says nothing: the last answer stays (a picture of the table keeps the way it was framed)
  const flat = holdFromDown(downFromAngles(10, 5), 0, 270);
  assert.deepEqual([flat.flat, flat.roll, flat.tilt, flat.turn], [true, null, null, 270]);
  assert.ok(flat.pitchDown > 75);
  // leaning over a table with the phone's top lower than its bottom: not turned upside down
  assert.equal(holdFromDown(downFromAngles(-40, 0), 0, 0).turn, 0);
});

test('how far the camera points down', () => {
  assert.ok(near(holdFromDown(downFromAngles(90, 0)).pitchDown, 0));
  assert.ok(near(holdFromDown(downFromAngles(60, 0)).pitchDown, 30)); // top tipped away: the camera looks down
  assert.ok(near(holdFromDown(downFromAngles(120, 0)).pitchDown, -30)); // tipped back: it looks up
  assert.ok(near(holdFromDown(downFromAngles(0, 0)).pitchDown, 90));
  // on its side the reading is the same
  assert.ok(near(holdFromDown(downFromAngles(0, 60)).pitchDown, 30));
});

test('a page that turned with the phone needs no turn', () => {
  // the phone's top is on the left and the page stands upright again (angle 90): its right edge is up
  let h = holdFromDown([-1, 0, 0], 90);
  assert.ok(h.turn === 0 && near(h.tilt, 0) && near(h.roll, 0));
  h = holdFromDown([1, 0, 0], 270);
  assert.ok(h.turn === 0 && near(h.tilt, 0));
  h = holdFromDown([0, 1, 0], 180);
  assert.ok(h.turn === 0 && near(h.tilt, 0));
  // leaning 10° clockwise from there shows on the level line with the same sign as upright
  const lean = (base) => [Math.sin((base + 10) * D), -Math.cos((base + 10) * D), 0];
  assert.ok(near(holdFromDown(lean(-90), 90).tilt, 10)); // phone turned anticlockwise (top on the left), then 10° clockwise
  assert.ok(near(holdFromDown(lean(90), 270).tilt, 10));
  // window.orientation gives -90 where screen.orientation gives 270
  assert.ok(near(holdFromDown(lean(90), -90).tilt, 10));
});
