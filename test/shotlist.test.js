import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guideById, ANGLES } from '../core/templates/guides.js';
import { classicById } from '../core/templates/moves.js';
import { ShotRunner, planFor, shotSpec, SHOT_SAY, SHOT_DEFAULTS } from '../core/shotlist.js';

const FOOD = () => planFor(guideById.food, 'film');
const LEVEL = { pitchDown: 0, roll: 0 };
// the angle each shot wants, so a walk-through shows no corrections
const right = (shot) => ({ pitchDown: (ANGLES[shot.angle].range[0] + ANGLES[shot.angle].range[1]) / 2, roll: 0 });

/** Run frames at 30 per second from t0 for ms; returns the last result and the new time. */
function run(r, t0, ms, device, each) {
  let res, t = t0;
  for (; t <= t0 + ms; t += 33) { res = r.update({ t, device: typeof device === 'function' ? device(r.shot) : device }); each?.(res, t); if (res.stop) break; }
  return { res, t };
}

test('a film plan has one entry per shot; a photo plan is one still shot whose lines take turns', () => {
  const film = FOOD();
  assert.equal(film.kind, 'film');
  assert.equal(film.shots.length, 5);
  assert.equal(film.ratio, '9:16');
  assert.equal(film.secs, film.shots.reduce((s, x) => s + x.secs, 0));
  assert.deepEqual(film.shots[1].lines, ['手机放平，像盖章往下降']);
  const photo = planFor(guideById.coffee, 'photo');
  assert.equal(photo.kind, 'photo');
  assert.equal(photo.shots.length, 1);
  assert.equal(photo.shots[0].secs, 0);
  assert.deepEqual(photo.shots[0].lines, [guideById.coffee.stand, guideById.coffee.light, guideById.coffee.compose, guideById.coffee.hold]);
  // a subject without a film gives its photo plan whatever is asked
  assert.equal(planFor(guideById.pet, 'film').kind, 'photo');
});

test('shots in words', () => {
  const film = FOOD();
  assert.equal(shotSpec(film.shots[1]), '正俯拍 · 下降 · 3 秒');
  assert.equal(shotSpec(film.shots[0]), '斜 45° 俯拍 · 不动 · 2 秒');
  assert.equal(shotSpec(planFor(guideById.travel, 'photo').shots[0]), '平视');
});

test('the food film: five takes, each stops by itself after its seconds, then the next shot comes up', () => {
  const r = new ShotRunner(FOOD());
  let t = 1000;
  const taken = [];
  for (let i = 0; i < 5; i++) {
    let res = r.update({ t, device: right(r.shot) });
    assert.equal(res.phase, 'ready');
    assert.equal(res.index, i);
    assert.equal(res.total, 5);
    assert.equal(res.progress, 0);
    assert.equal(res.tip.text, r.plan.shots[i].tip);
    assert.ok(r.start(t));
    const secs = r.shot.secs;
    let last = -1;
    const out = run(r, t, secs * 1000 + 500, right, (x) => {
      if (!x.stop) { assert.equal(x.phase, 'rolling'); assert.ok(x.progress >= last && x.progress < 1); last = x.progress; }
    });
    res = out.res;
    assert.ok(res.stop, `shot ${i + 1} stops by itself`);
    assert.equal(res.taken, i);
    assert.ok(Math.abs((out.t - t) / 1000 - secs) < 0.05, `shot ${i + 1} ran ${(out.t - t) / 1000}s, wanted ${secs}s`);
    taken.push((out.t - t) / 1000);
    t = out.t + 700; // the person walks to the next spot
  }
  assert.ok(Math.abs(taken.reduce((a, b) => a + b, 0) - 15) < 0.2);
  const end = r.update({ t, device: LEVEL });
  assert.equal(end.phase, 'finished');
  assert.deepEqual(end.done, [true, true, true, true, true]);
  assert.equal(end.tip.text, SHOT_SAY.finished);
  assert.equal(end.angleOk, null, 'nothing is checked once it is all shot');
  // pressing the shutter again starts over from the first shot
  assert.ok(r.start(t));
  assert.equal(r.index, 0);
  assert.equal(r.phase, 'rolling');
  assert.deepEqual(r.done, [false, false, false, false, false]);
});

test('remaining seconds count down during a take', () => {
  const r = new ShotRunner(FOOD());
  r.goto(3); // 动作, 4 seconds
  r.update({ t: 0 });
  r.start(0);
  assert.equal(r.update({ t: 1000 }).remain, 3);
  const half = r.update({ t: 2000 });
  assert.equal(half.elapsed, 2);
  assert.equal(half.progress, 0.5);
  const done = r.update({ t: 4000 });
  assert.equal(done.progress, 1);
  assert.equal(done.remain, 0);
  assert.ok(done.stop);
  assert.equal(done.index, 4, 'the result already shows the next shot');
});

test('angle: a correction shows after a moment, goes away when fixed, and does not flicker at the edge', () => {
  const r = new ShotRunner(FOOD());
  r.goto(1); // 主菜全貌: straight down, 70–90°
  // a shot that just came up shows its own line first, even when the phone is held wrong
  let res = r.update({ t: 0, device: { pitchDown: 30, roll: null } });
  assert.equal(res.angleOk, false);
  assert.equal(res.tip.text, '手机放平，像盖章往下降');
  res = run(r, 33, SHOT_DEFAULTS.introMs - 100, { pitchDown: 30, roll: null }).res;
  assert.ok(!res.tip.warn);
  // then the correction
  res = run(r, SHOT_DEFAULTS.introMs, 1000, { pitchDown: 30, roll: null }).res;
  assert.equal(res.tip.text, ANGLES.top.under);
  assert.ok(res.tip.warn);
  // flat now, but the line only changes once that has lasted
  res = r.update({ t: 4000, device: { pitchDown: 82, roll: null } });
  assert.equal(res.angleOk, true);
  assert.equal(res.tip.text, ANGLES.top.under);
  res = r.update({ t: 4000 + SHOT_DEFAULTS.stableTipMs, device: { pitchDown: 82, roll: null } });
  assert.equal(res.tip.text, '手机放平，像盖章往下降');
  assert.ok(!res.tip.warn);
  // a little under the range is still fine once it was right…
  res = run(r, 5000, 1000, { pitchDown: 67, roll: null }).res;
  assert.equal(res.angleOk, true);
  // …well under is not
  res = run(r, 6100, 1000, { pitchDown: 55, roll: null }).res;
  assert.equal(res.angleOk, false);
  assert.equal(res.tip.text, ANGLES.top.under);
  // coming from the wrong side there is no slack
  const fresh = new ShotRunner(FOOD());
  fresh.goto(1);
  assert.equal(fresh.update({ t: 0, device: { pitchDown: 67, roll: null } }).angleOk, false);
});

test('angle: both directions for a 45° shot, and looking up', () => {
  const r = new ShotRunner(FOOD()); // shot 1: 斜 45°, 25–65°
  assert.equal(run(r, 0, 3000, { pitchDown: 5, roll: 0 }).res.tip.text, ANGLES.high45.under);
  const r2 = new ShotRunner(FOOD());
  assert.equal(run(r2, 0, 3000, { pitchDown: 85, roll: null }).res.tip.text, ANGLES.high45.over);
  const person = new ShotRunner(planFor(guideById.person, 'film'));
  person.goto(4); // 定格: 仰拍
  assert.equal(run(person, 0, 3000, { pitchDown: 10, roll: 0 }).res.tip.text, ANGLES.low.over);
  const person2 = new ShotRunner(planFor(guideById.person, 'film'));
  person2.goto(4);
  assert.equal(person2.update({ t: 0, device: { pitchDown: -25, roll: 0 } }).angleOk, true);
});

test('held crooked: said for upright shots, ignored when the phone lies flat', () => {
  const r = new ShotRunner(FOOD());
  r.goto(4); // 收尾: 平视
  let res = run(r, 0, 3000, { pitchDown: 0, roll: 12 }).res;
  assert.equal(res.levelOk, false);
  assert.equal(res.tip.text, SHOT_SAY.level);
  res = run(r, 3100, 800, { pitchDown: 0, roll: 2 }).res;
  assert.equal(res.levelOk, true);
  assert.equal(res.tip.text, '慢慢拉远，留下第一口');
  // a wrong angle is said before a crooked phone
  res = run(r, 4000, 800, { pitchDown: 60, roll: 12 }).res;
  assert.equal(res.tip.text, ANGLES.eye.over);
  const top = new ShotRunner(FOOD());
  top.goto(1);
  res = top.update({ t: 0, device: { pitchDown: 85, roll: 30 } });
  assert.equal(res.levelOk, null);
  assert.ok(!res.tip.warn);
});

test('no sensors (a desktop, or permission refused): no corrections, the timer still runs', () => {
  const r = new ShotRunner(FOOD());
  for (const device of [undefined, null, { pitchDown: null, roll: null }]) {
    const res = r.update({ t: 0, device });
    assert.equal(res.angleOk, null);
    assert.equal(res.levelOk, null);
    assert.ok(!res.tip.warn);
  }
  r.start(0);
  assert.ok(run(r, 0, 3000, undefined).res.stop);
});

test('a tilt changes the angle on purpose: checked before the take, not during it', () => {
  const plan = { id: 'x', kind: 'film', name: 'x', secs: 3, shots: [{ name: '上摇', angle: 'eye', lens: '1', move: 'tilt', secs: 3, lines: ['从下到上慢慢摇'] }] };
  const r = new ShotRunner(plan);
  assert.equal(run(r, 0, 3000, { pitchDown: 50, roll: 0 }).res.tip.text, ANGLES.eye.over);
  r.start(3100);
  const res = run(r, 3133, 1000, { pitchDown: -40, roll: 0 }).res;
  assert.equal(res.angleOk, null);
  assert.ok(!res.tip.warn);
});

test('stopping by hand: too short is shot again, long enough counts and moves on', () => {
  const r = new ShotRunner(FOOD());
  r.goto(3); // 4 seconds
  r.update({ t: 0 });
  r.start(0);
  let out = r.stop(1500);
  assert.deepEqual(out, { index: 3, kept: false, finished: false });
  assert.equal(r.index, 3);
  assert.equal(r.phase, 'ready');
  let res = r.update({ t: 1600 });
  assert.equal(res.tip.text, SHOT_SAY.short);
  assert.deepEqual(res.done, [false, false, false, false, false]);
  res = r.update({ t: 1600 + SHOT_DEFAULTS.noteMs });
  assert.equal(res.tip.text, '手机别动，让筷子动');
  r.start(5000);
  out = r.stop(7200);
  assert.deepEqual(out, { index: 3, kept: true, finished: false });
  assert.equal(r.index, 4);
  assert.equal(r.stop(8000), null, 'nothing to stop between takes');
});

test('jumping by hand: any shot can be redone, but not in the middle of a take', () => {
  const r = new ShotRunner(FOOD());
  assert.ok(r.goto(2));
  assert.equal(r.index, 2);
  r.update({ t: 0 });
  r.start(0);
  assert.equal(r.goto(0), false);
  assert.equal(r.index, 2);
  run(r, 0, 4000);
  // after shot 3 the next one without a take is shot 4, then 5, then round to 1 and 2
  assert.equal(r.index, 3);
  let t = 10000;
  for (const want of [4, 0, 1]) {
    r.update({ t }); r.start(t);
    t = run(r, t, 5000).t + 100;
    assert.equal(r.index, want);
    assert.equal(r.phase, 'ready');
  }
  r.goto(99);
  assert.equal(r.index, 4, 'out of range clamps to the last shot');
  r.goto(-5);
  assert.equal(r.index, 0);
  // shot 1 again (a retake), then the one still missing is shot 2
  r.update({ t }); r.start(t);
  t = run(r, t, 5000).t + 100;
  assert.equal(r.index, 1);
  r.update({ t }); r.start(t);
  assert.equal(run(r, t, 5000).res.phase, 'finished');
});

test('speech: each line once, never during a take; corrections are repeated', () => {
  const r = new ShotRunner(FOOD());
  const said = [];
  let t = 0;
  for (; t < 9000; t += 33) { const res = r.update({ t, device: right(r.shot) }); if (res.speak) said.push(res.speak); }
  assert.deepEqual(said, ['站起来，拍下整张桌子'], 'a line is not repeated while nothing changes');
  r.start(t);
  for (let res; !(res = r.update({ t, device: { pitchDown: 85, roll: 20 } })).stop || res.speak; t += 33) assert.equal(res.speak, null, 'silent during a take, the frame that ends it included');
  t += 33;
  // next shot, held wrong: the correction is said, and said again after a while
  const warned = [];
  const t0 = t;
  for (; t < t0 + 16000; t += 33) { const res = r.update({ t, device: { pitchDown: 20, roll: null } }); if (res.speak) warned.push(res.speak); }
  assert.equal(warned[0], '手机放平，像盖章往下降', 'the new shot is read out first');
  assert.ok(warned.length >= 3 && warned.slice(1).every((w) => w === ANGLES.top.under), JSON.stringify(warned));
});

test('a correction that appears during a take buzzes once', () => {
  const r = new ShotRunner(FOOD());
  r.goto(3);
  r.update({ t: 0, device: right(r.shot) });
  r.start(0);
  let buzz = 0;
  for (let t = 33; t < 1000; t += 33) buzz += r.update({ t, device: right(r.shot) }).buzz ? 1 : 0;
  assert.equal(buzz, 0);
  for (let t = 1000; t < 3000; t += 33) buzz += r.update({ t, device: { pitchDown: 85, roll: null } }).buzz ? 1 : 0;
  assert.equal(buzz, 1);
});

test('a photo subject: nothing to time, its lines rotate, the angle is still checked', () => {
  const r = new ShotRunner(planFor(guideById.coffee, 'photo'));
  assert.equal(r.start(0), false);
  const flat = { pitchDown: 85, roll: null };
  const lines = planFor(guideById.coffee, 'photo').shots[0].lines;
  assert.equal(r.update({ t: 0, device: flat }).tip.text, lines[0]);
  assert.equal(r.update({ t: SHOT_DEFAULTS.rotateMs + 10, device: flat }).tip.text, lines[1]);
  assert.equal(r.update({ t: SHOT_DEFAULTS.rotateMs * 4 + 10, device: flat }).tip.text, lines[0]);
  const res = run(r, 30000, 1000, { pitchDown: 20, roll: null }).res;
  assert.equal(res.tip.text, ANGLES.top.under);
  assert.equal(r.update({ t: 0 + 1, device: { pitchDown: 20, roll: null } }).phase, 'ready');
  assert.equal(res.phase, 'ready');
  assert.equal(res.progress, 0);
});

test('photo templates: a list shot in any order, ticked off, and the template stays up', () => {
  const g = guideById.product;
  const plan = planFor(g, 'photo');
  assert.equal(plan.kind, 'photo');
  assert.equal(plan.free, true);
  assert.deepEqual(plan.shots.map((x) => x.name), ['主图', '45° 质感', '细节特写', '使用场景']);
  assert.deepEqual(plan.shots[1].lines, [g.photos[1].tip, g.light, g.compose, g.hold]);
  const r = new ShotRunner(plan);
  assert.equal(r.start(0), false); // nothing to time
  assert.equal(r.shoot(), true);
  assert.equal(r.shoot(), true); // a second picture of the same template
  assert.equal(r.index, 0);
  assert.deepEqual(r.taken, [0]);
  r.goto(2); r.shoot();
  assert.deepEqual(r.taken, [0, 2]);
  assert.equal(r.update({ t: 0, device: LEVEL }).phase, 'ready');
  // a film is not ticked off by shoot()
  assert.equal(new ShotRunner(FOOD()).shoot(), false);
});

test('an open take (an interview answer) runs until it is stopped by hand', () => {
  const plan = planFor(guideById.interview, 'film');
  assert.equal(plan.free, true);
  assert.equal(plan.shots[0].secs, 0);
  assert.equal(shotSpec(plan.shots[0]), '端平 · 不动 · 不限时');
  const r = new ShotRunner(plan);
  assert.equal(r.update({ t: 0, device: LEVEL }).open, true);
  assert.equal(r.start(1000), true);
  const long = r.update({ t: 1000 + 95_000, device: LEVEL });
  assert.equal(long.stop, false);
  assert.equal(long.phase, 'rolling');
  assert.equal(Math.round(long.elapsed), 95);
  assert.deepEqual(r.stop(1000 + 96_000), { index: 0, kept: true, finished: false });
  assert.equal(r.index, 1); // the first cutaway comes up, and that one is timed
  assert.equal(r.update({ t: 100_000, device: LEVEL }).open, false);
  // an open take stopped at once does not count
  r.goto(0); r.done.fill(false);
  r.start(200_000);
  assert.equal(r.stop(200_400).kept, false);
  assert.equal(r.update({ t: 200_500, device: LEVEL }).tip.text, SHOT_SAY.short);
});

test('a classic move is one take after another: it never runs out', () => {
  const r = new ShotRunner(planFor(classicById['mv-push'], 'film'));
  assert.equal(r.total, 1);
  for (let k = 0; k < 2; k++) {
    const t0 = k * 20_000;
    assert.equal(r.start(t0), true);
    const { res } = run(r, t0, 6000, right);
    assert.equal(res.stop, true);
    assert.equal(Math.round((res.t - t0) / 1000), 4);
    assert.equal(res.phase, 'ready');
    assert.equal(res.index, 0);
    assert.deepEqual(r.taken, [0]);
  }
});

test('everything shot: a free list keeps its ticks and redoes the shot that is up, a sequence starts over', () => {
  const all = (plan) => plan.shots.map((_, i) => i);
  const free = planFor(guideById.family, 'film');
  const a = new ShotRunner(free, {}, all(free).slice(1)); // ticks restored from an earlier visit
  assert.deepEqual(a.taken, [1, 2, 3, 4]);
  a.start(0);
  assert.equal(run(a, 0, 5000, right).res.phase, 'finished');
  a.goto(2);
  assert.equal(a.start(10_000), true);
  assert.equal(a.index, 2);
  assert.deepEqual(a.taken, all(free));
  const seq = new ShotRunner(FOOD(), {}, [0, 1, 2, 3]);
  seq.goto(4); seq.start(0);
  assert.equal(run(seq, 0, 5000, right).res.phase, 'finished');
  assert.equal(seq.start(10_000), true);
  assert.equal(seq.index, 0);
  assert.deepEqual(seq.taken, []);
});

test('rooms are held level: a tighter angle and a straighter phone than elsewhere', () => {
  const r = new ShotRunner(planFor(guideById.house, 'film'));
  assert.equal(r.shot.angle, 'level');
  const at = (device, t0) => run(r, t0, SHOT_DEFAULTS.introMs + 1500, device).res;
  assert.equal(at({ pitchDown: 8, roll: 0 }, 0).tip.text, ANGLES.level.over);
  assert.equal(at({ pitchDown: -8, roll: 0 }, 10_000).tip.text, ANGLES.level.under);
  assert.equal(at({ pitchDown: 2, roll: 1 }, 20_000).tip.warn, false);
  // once level, a little slack, but less than for other shots
  assert.equal(at({ pitchDown: 5.5, roll: 1 }, 30_000).tip.warn, false);
  assert.equal(at({ pitchDown: 7, roll: 1 }, 40_000).tip.text, ANGLES.level.over);
  assert.equal(at({ pitchDown: 0, roll: 5 }, 50_000).tip.text, SHOT_SAY.level);
  // the same lean passes for an ordinary eye-level shot
  const food = new ShotRunner(FOOD());
  food.goto(2);
  assert.equal(run(food, 0, SHOT_DEFAULTS.introMs + 1500, { pitchDown: 0, roll: 5 }).res.tip.warn, false);
});
