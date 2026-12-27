import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SCENE_GROUPS, sceneById, secsName, secsLeft, lapseFrames, lapseSecs, nextTime, nightSplit, nightStep, NIGHT_START,
  sceneSettings, skyLift, moonLit, moonHint, SceneClock, COUNTDOWN,
} from '../core/scenes.js';

const all = Object.values(sceneById);
const PHONE = { ev: { min: -2, max: 2 }, shutter: { min: 1 / 12000, max: 1 }, iso: { min: 50, max: 3200 }, wb: { min: 2850, max: 7500 }, focus: { min: 0.1, max: 1000 } };

test('the scenes: unique ids, short lines, a default among the choices', () => {
  assert.equal(all.length, SCENE_GROUPS.reduce((n, g) => n + g.scenes.length, 0));
  for (const s of all) {
    assert.ok(s.times.includes(s.secs), `${s.id}: default length`);
    assert.ok(s.name.length <= 4, `${s.id}: the name fits its button`);
    assert.ok(s.tips.length >= 3 && s.guide.length >= 3, s.id);
    for (const t of s.tips) assert.ok(t.length <= 16 && !/[。；]/.test(t), `${s.id}: ${t}`);
    for (const g of s.guide) assert.ok(g.endsWith('。') && g.length <= 40, `${s.id}: ${g}`);
    if (s.way === 'lapse') for (const t of s.times) assert.ok(lapseSecs(s, t) >= 2 && lapseSecs(s, t) <= 30 && s.blend <= s.every, `${s.id} ${t}`);
  }
});

test('what the words promise is what comes out', () => {
  const said = { starlapse: 12, clouds: 10, sun: 12, traffic: 10, slow: 6 };
  for (const [id, secs] of Object.entries(said)) {
    const s = sceneById[id];
    assert.equal(lapseSecs(s, s.secs), secs, id);
    assert.ok([...s.tips, ...s.guide].some((x) => x.includes(`${secs} 秒`)), id);
  }
});

test('times in words', () => {
  assert.deepEqual([4, 60, 1200, 3600, 7200].map(secsName), ['4 秒', '1 分钟', '20 分钟', '1 小时', '2 小时']);
  assert.deepEqual([0, 3.2, 99, 100, 1200, 3600].map(secsLeft), ['0', '4', '99', '1:40', '20:00', '1:00h']);
  assert.equal(nextTime(sceneById.silk, 8), 2);
});

test('the camera at night: a long exposure before a high ISO, inside what it can do', () => {
  const n = nightSplit(NIGHT_START, PHONE);
  assert.equal(n.shutter, 1); assert.equal(n.iso, 400); assert.equal(n.max, 3200);
  const s = nightSplit(400, { shutter: { min: 0.001, max: 0.1 }, iso: { min: 50, max: 3200 } });
  assert.equal(s.shutter, 0.1); assert.equal(s.iso, 3200); assert.equal(s.max, 320);
  assert.ok(nightSplit(10, PHONE).shutter < 0.2);
  const set = sceneSettings(sceneById.sky, 400, PHONE);
  assert.deepEqual(set, { ev: null, shutter: 1, iso: 400, wb: 4000, focus: 1000 });
  assert.deepEqual(sceneSettings(sceneById.sky, 400, {}), { ev: null, shutter: null, iso: null, wb: null, focus: null }, 'a camera that cannot is left alone');
  assert.equal(sceneSettings(sceneById.light, 0, PHONE).ev, -1);
  assert.equal(sceneSettings(sceneById.silk, 0, PHONE).shutter, null);
});

test('metering at night comes to rest, from a bright street to a black sky', () => {
  for (const light of [0.00002, 0.0002, 0.002, 0.02, 0.2]) {
    let p = NIGHT_START, last, steps = 0;
    const see = (x) => Math.min(1, (x * light) ** (1 / 2.2));
    do { last = p; p = nightStep(p, { mid: see(p), high: see(p * 1.5) }, 3200); steps++; } while (p !== last && steps < 30);
    assert.ok(steps < 12, `light ${light}: ${steps} steps`);
    assert.ok(see(p) <= 0.5 && (see(p) >= 0.05 || p === 3200), `light ${light}: ${see(p)} at ${p}`);
  }
});

test('brightening: more frames allow more, a bright sky gets none, other scenes none', () => {
  assert.deepEqual(skyLift(0.01, 30, 1), { black: 0, gain: 1 });
  assert.ok(skyLift(0.001, 1, 10).gain < skyLift(0.001, 30, 10).gain);
  assert.ok(skyLift(0.001, 900, 4).gain <= 4);
  assert.equal(skyLift(0.2, 100, 10).gain, 1);
  assert.ok(Number.isFinite(skyLift(0, 0, 4).gain));
});

test('the moon: full and new on known days', () => {
  assert.ok(moonLit(Date.UTC(2025, 0, 13, 22)) > 0.98, 'full moon 13 January 2025');
  assert.ok(moonLit(Date.UTC(2025, 0, 29, 12)) < 0.02, 'new moon 29 January 2025');
  assert.match(moonHint(new Date(Date.UTC(2025, 0, 29, 12))), /很适合/);
});

test('the clock of a photo: countdown, run, over', () => {
  const c = new SceneClock(sceneById.silk, 4);
  assert.equal(c.update(0).phase, 'idle');
  c.start(1000);
  assert.equal(c.update(1500).phase, 'count'); assert.equal(c.update(1500).stack, false);
  const t0 = 1000 + COUNTDOWN * 1000;
  assert.equal(c.update(t0 + 1).began, true);
  assert.equal(c.update(t0 + 2000).over, false);
  assert.equal(c.update(t0 + 4001).over, true);
});

test('the clock of a 延时: the right number of pictures, none lost to a slow phone', () => {
  for (const step of [16, 90, 400]) {
    const s = sceneById.traffic, c = new SceneClock(s, 120);
    c.start(0);
    let shots = 0, t = COUNTDOWN * 1000;
    for (; t < 200000; t += step) { const r = c.update(t); if (r.shot) shots++; if (r.over) break; }
    assert.ok(Math.abs(shots - lapseFrames(s, 120)) <= 1, `${step} ms a frame: ${shots}`);
  }
  // the phone froze for ten seconds: it goes on, without a burst of pictures to catch up
  const c = new SceneClock(sceneById.traffic, 120); c.start(0); c.update(3000);
  assert.equal(c.update(3600).shot, true); assert.equal(c.update(13700).shot, true); assert.equal(c.update(13716).shot, false);
});
