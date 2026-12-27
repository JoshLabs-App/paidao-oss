import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NATIVE_WB, nativeProCaps, nativeProCommand, nativeProSettings, nativeProTrack, sensorPoint } from '../core/nativepro.js';
import { PRO_KEYS, proControls, proConstraints, proLabel, proAuto, proStart, proAt, proPos, proSteps, proRefused, ProCamera } from '../core/procam.js';
import * as core from '../core/index.js';

// what NativeCamera.kt reports for a phone's back camera: the phone's own numbers
const PHONE = {
  manual: true, ae: [0, 1, 2, 3], af: [0, 1, 3, 4], awb: [0, 1, 2, 3, 4, 5, 6, 7, 8],
  ev: { min: -20, max: 20, step: 0.1 }, time: { min: 83333, max: 30e9 }, iso: { min: 50, max: 3200 },
  near: 10, calibration: 1,
};
const by = (p) => Object.fromEntries(proControls(nativeProCaps(p)).map((c) => [c.key, c]));
const command = (p, state, now) => nativeProCommand(p, proConstraints(proControls(nativeProCaps(p)), { ...proAuto(), ...state }), now);
const AUTO = { time: 0, iso: 0, ev: 0, awb: 1, focus: -1 };

/** NativeCamera.kt's side of the talk, as far as the page can tell. */
function fakeApp(p, { slow = 0, refuse = false, silent = false } = {}) {
  const app = { got: [], track: null, busy: 0, overlap: false };
  const post = (m) => {
    app.got.push(m);
    if (silent) return;
    app.overlap ||= app.busy > 0; app.busy++;
    setTimeout(() => {
      app.busy--;
      if (refuse) { app.track.told({ t: 'pro', seq: m.seq, ok: false, msg: 'refused' }); return; }
      const exp = m.time > 0 && m.iso > 0 && !!p.manual;
      if (exp) app.track.told({ t: 'now', time: m.time, iso: m.iso, focus: m.focus >= 0 ? m.focus : 2 });
      app.track.told({ t: 'pro', seq: m.seq, ok: true, exp, awb: p.awb.includes(m.awb) ? m.awb : 1, focus: m.focus >= 0 && !!p.manual });
    }, slow);
  };
  app.track = nativeProTrack(p, post, 80);
  return app;
}

test('the app\'s camera offers the same five items as a browser\'s, and core exports the lot', () => {
  assert.deepEqual(Object.keys(by(PHONE)), PRO_KEYS);
  assert.equal(core.nativeProCaps, nativeProCaps);
  assert.equal(core.nativeProTrack, nativeProTrack);
  const c = by(PHONE);
  assert.deepEqual([c.ev.min, c.ev.max, +c.ev.step.toFixed(3)], [-2, 2, 0.1]);
  assert.equal(proLabel(c.shutter, c.shutter.stops[0]), '1/12000'); // the camera's own fastest
  assert.equal(c.shutter.stops.at(-1), 1); // never slower than a second: the photo is a frame of the viewfinder
  assert.deepEqual([c.iso.stops[0], c.iso.stops.at(-1)], [50, 3200]);
  assert.equal(c.focus.metres, true);
  assert.equal(proLabel(c.focus, proAt(c.focus, 0)), '10 厘米');
  assert.equal(proLabel(c.focus, proAt(c.focus, 1)), '无限远');
});

test('white balance is the phone\'s own settings, shown by name', () => {
  const wb = by(PHONE).wb;
  assert.deepEqual(wb.stops.map((v) => proLabel(wb, v)), ['白炽灯', '荧光灯', '日光', '阴天', '阴影']);
  assert.equal(proSteps(wb), 4);
  assert.equal(proLabel(wb, null), '自动');
  assert.equal(proLabel(wb, proStart(wb, {})), '日光'); // where it starts when taken off automatic
  assert.equal(proLabel(wb, proAt(wb, 0)), '白炽灯');
  assert.equal(proPos(wb, 7500), 1);
  // a phone without some of them offers the rest; with one or none there is nothing to choose
  assert.deepEqual(by({ ...PHONE, awb: [1, 5, 6] }).wb.stops, [5500, 6500]);
  assert.equal(by({ ...PHONE, awb: [1, 5] }).wb, undefined);
  assert.equal(by({ ...PHONE, awb: [2, 3, 5, 6] }).wb, undefined); // could not go back to automatic
  assert.equal(new Set(NATIVE_WB.map((x) => x.mode)).size, NATIVE_WB.length);
});

test('what the phone cannot do by hand is not offered', () => {
  assert.deepEqual(nativeProCaps(undefined), {});
  assert.deepEqual(nativeProCaps(null), {});
  assert.deepEqual(proControls(nativeProCaps({})), []);
  // a camera without manual control of the sensor: exposure compensation and white balance are left
  assert.deepEqual(Object.keys(by({ ...PHONE, manual: false })), ['ev', 'wb']);
  assert.deepEqual(Object.keys(by({ ...PHONE, ae: [1, 2, 3] })), ['ev', 'wb', 'focus']); // the exposure cannot be switched off automatic
  assert.deepEqual(Object.keys(by({ ...PHONE, time: undefined })), ['ev', 'wb', 'focus']);
  assert.deepEqual(Object.keys(by({ ...PHONE, near: 0 })), ['ev', 'shutter', 'iso', 'wb']); // a fixed lens
  assert.deepEqual(Object.keys(by({ ...PHONE, af: [0] })), ['ev', 'shutter', 'iso', 'wb']); // could not focus by itself again
  assert.deepEqual(Object.keys(by({ ...PHONE, ev: { min: 0, max: 0, step: 0.1 } })), ['shutter', 'iso', 'wb', 'focus']);
  assert.deepEqual(Object.keys(by({ ...PHONE, ev: { min: -20, max: 20, step: 0 } })), ['shutter', 'iso', 'wb', 'focus']);
});

test('a focus scale that is not in dioptres is a bare scale, nearest first', () => {
  const p = { ...PHONE, calibration: 0 }, f = by(p).focus;
  assert.equal(f.metres, false);
  assert.equal(proLabel(f, 0), '0');
  assert.equal(proLabel(f, 100), '100');
  assert.equal(command(p, { focus: 0 }).focus, 10);
  assert.equal(command(p, { focus: 100 }).focus, 0);
  assert.equal(command(p, { focus: 25 }).focus, 7.5);
  assert.equal(nativeProSettings(p, { focus: 7.5 }, { focus: true }).focusDistance, 25);
});

test('what is sent to the app: the phone\'s own numbers, and always the whole state', () => {
  assert.deepEqual(command(PHONE, {}), AUTO);
  assert.deepEqual(command(PHONE, { shutter: 1 / 250, iso: 400 }), { ...AUTO, time: 4000000, iso: 400 });
  assert.deepEqual(command(PHONE, { ev: 0.7 }), { ...AUTO, ev: 7 });
  assert.deepEqual(command(PHONE, { ev: -2 }), { ...AUTO, ev: -20 });
  assert.deepEqual(command(PHONE, { wb: 6500 }), { ...AUTO, awb: 6 });
  assert.deepEqual(command(PHONE, { focus: 0.5 }), { ...AUTO, focus: 2 });
  assert.deepEqual(command(PHONE, { focus: 1000 }), { ...AUTO, focus: 0 }); // infinity
  assert.deepEqual(command(PHONE, { shutter: 1 / 60, iso: 100, ev: 1, wb: 2850, focus: 0.1 }), { time: 16666667, iso: 100, ev: 10, awb: 2, focus: 10 });
  // a sixth of a stop per step (other phones)
  assert.deepEqual(command({ ...PHONE, ev: { min: -18, max: 18, step: 1 / 6 } }, { ev: 1 }), { ...AUTO, ev: 6 });
});

test('values handed over by something else are kept inside what the phone can do', () => {
  assert.deepEqual(nativeProCommand(PHONE, [{ exposureMode: 'manual', exposureTime: 1e9, iso: 1e6 }]), { ...AUTO, time: 30e9, iso: 3200 });
  assert.deepEqual(nativeProCommand(PHONE, [{ exposureMode: 'manual', exposureTime: 0.0001, iso: 1 }]), { ...AUTO, time: 83333, iso: 50 });
  assert.deepEqual(nativeProCommand(PHONE, [{ exposureCompensation: 9 }]), { ...AUTO, ev: 20 });
  assert.deepEqual(nativeProCommand(PHONE, [{ focusMode: 'manual', focusDistance: 0.01 }]), { ...AUTO, focus: 10 });
  assert.deepEqual(nativeProCommand(PHONE, [{ whiteBalanceMode: 'manual', colorTemperature: 5200 }]), { ...AUTO, awb: 5 }); // the nearest setting
  // only half of the exposure given: the other half is what the camera is using; without that it stays automatic
  assert.deepEqual(nativeProCommand(PHONE, [{ exposureMode: 'manual', iso: 800 }], { time: 8000000, iso: 200 }), { ...AUTO, time: 8000000, iso: 800 });
  assert.deepEqual(nativeProCommand(PHONE, [{ exposureMode: 'manual', iso: 800 }]), AUTO);
  // a phone that cannot, an app that says nothing, no sets at all
  assert.deepEqual(nativeProCommand({ ...PHONE, manual: false }, [{ exposureMode: 'manual', exposureTime: 40, iso: 100 }, { focusMode: 'manual', focusDistance: 1 }]), AUTO);
  assert.deepEqual(nativeProCommand(undefined, [{ exposureMode: 'manual', exposureTime: 40, iso: 100 }]), AUTO);
  assert.deepEqual(nativeProCommand(PHONE, undefined), AUTO);
});

test('what the camera is doing: the app\'s answer says what is by hand, its reports give the numbers', () => {
  assert.deepEqual(nativeProSettings(undefined), {});
  assert.deepEqual(nativeProSettings(PHONE), { exposureMode: 'continuous', whiteBalanceMode: 'continuous', focusMode: 'continuous' });
  const s = nativeProSettings(PHONE, { time: 10000000, iso: 320, focus: 2.5 }, { exp: true, awb: 5, focus: true });
  assert.deepEqual(s, { exposureMode: 'manual', exposureTime: 100, iso: 320, whiteBalanceMode: 'manual', colorTemperature: 5500, focusMode: 'manual', focusDistance: 0.4 });
  assert.equal(nativeProSettings(PHONE, { focus: 0 }).focusDistance >= 50, true);
  // 快门速度 and 感光度 start from what the camera is using
  const c = by(PHONE);
  assert.equal(proLabel(c.shutter, proStart(c.shutter, s)), '1/100');
  assert.equal(proStart(c.iso, s), 320);
  assert.equal(proLabel(c.focus, proStart(c.focus, s)), '40 厘米');
  // an app that leaves something on automatic is believed
  const controls = proControls(nativeProCaps(PHONE)), want = { ...proAuto(), shutter: 1 / 100, iso: 320, wb: 5500, focus: 1 };
  assert.deepEqual(proRefused(controls, want, nativeProSettings(PHONE, {}, { exp: false, awb: 1, focus: false })), ['shutter', 'iso', 'wb', 'focus']);
  assert.deepEqual(proRefused(controls, want, nativeProSettings(PHONE, {}, { exp: true, awb: 5, focus: true })), []);
});

test('ProCamera drives the app\'s camera like a browser\'s: nothing sent until touched, then the whole state', async () => {
  const app = fakeApp(PHONE), cam = new ProCamera();
  await cam.attach(app.track);
  assert.equal(cam.supported, true);
  assert.deepEqual(app.got, []);
  app.track.told({ t: 'now', time: 20000000, iso: 250, focus: 1 });
  assert.equal(await cam.set('iso', 800), true);
  assert.deepEqual(app.got.map(({ cmd, seq, ...m }) => [cmd, seq, m]), [['pro', 1, { ...AUTO, time: 20000000, iso: 800 }]]); // the shutter is pinned at what the camera was using
  assert.equal(proLabel(cam.control('shutter'), cam.state.shutter), '1/50');
  assert.equal(await cam.set('wb', 6500), true);
  assert.equal(await cam.set('focus', 1000), true);
  assert.deepEqual({ ...app.got.at(-1), cmd: 0, seq: 0 }, { cmd: 0, seq: 0, time: 20000000, iso: 800, ev: 0, awb: 6, focus: 0 });
  assert.equal(await cam.reset(), true);
  assert.deepEqual({ ...app.got.at(-1), cmd: 0, seq: 0 }, { cmd: 0, seq: 0, ...AUTO });
  assert.equal(cam.manual, false);
});

test('ProCamera: a slow app gets one command at a time, the latest last', async () => {
  const app = fakeApp(PHONE, { slow: 15 }), cam = new ProCamera();
  await cam.attach(app.track);
  const all = [1 / 30, 1 / 60, 1 / 125, 1 / 250, 1 / 500].map((v) => cam.set('shutter', v));
  await Promise.all(all);
  assert.equal(app.overlap, false);
  assert.ok(app.got.length <= 3, `${app.got.length} commands`);
  assert.equal(app.got.at(-1).time, 2000000);
});

test('ProCamera: an app that refuses, or does not answer, leaves nothing half set', async () => {
  for (const o of [{ refuse: true }, { silent: true }]) {
    const app = fakeApp(PHONE, o), cam = new ProCamera(), why = [];
    cam.onChange = (w) => { if (w) why.push(w); };
    await cam.attach(app.track);
    assert.equal(await cam.set('focus', 0.3), false);
    assert.equal(cam.manual, false);
    assert.deepEqual(why, [{ failed: true }]);
    assert.deepEqual({ ...app.got.at(-1), cmd: 0, seq: 0 }, { cmd: 0, seq: 0, ...AUTO }); // told to go back to automatic
  }
});

test('ProCamera: a phone without manual exposure only gets what it can do, and says so itself', async () => {
  const p = { ...PHONE, manual: false }, app = fakeApp(p), cam = new ProCamera();
  await cam.attach(app.track);
  assert.deepEqual(cam.controls.map((c) => c.key), ['ev', 'wb']);
  await cam.set('ev', -1);
  assert.deepEqual({ ...app.got.at(-1), cmd: 0, seq: 0 }, { cmd: 0, seq: 0, ...AUTO, ev: -10 });
});

test('an app from before 专业 has no controls; a closed camera is left alone and loses nothing', async () => {
  const old = nativeProTrack(undefined, () => assert.fail('nothing to send'));
  const cam = new ProCamera();
  await cam.attach(old);
  assert.equal(cam.supported, false);

  const app = fakeApp(PHONE, { silent: true });
  await cam.attach(app.track);
  const sent = cam.set('iso', 400); // on its way when the camera is closed (the user turns to the front camera)
  await null; await null;
  app.track.close();
  assert.equal(await sent, true);
  assert.equal(cam.state.iso, 400); // still set: the next camera gets it
  assert.deepEqual(app.track.getSettings(), {});
  const n = app.got.length;
  await app.track.applyConstraints({ advanced: [{ exposureCompensation: 1 }] });
  assert.equal(app.got.length, n);
  const next = fakeApp(PHONE);
  await cam.attach(next.track);
  assert.equal(next.got.at(-1).iso, 400);
});

test('a place in the upright picture, as the sensor has it', () => {
  // the sensor's upper left corner is the upright picture's upper right one when that is turned by 90 degrees
  assert.deepEqual(sensorPoint({ x: 1, y: 0 }, 90), { x: 0, y: 0 });
  assert.deepEqual(sensorPoint({ x: 1, y: 1 }, 90), { x: 1, y: 0 });
  assert.deepEqual(sensorPoint({ x: 0.25, y: 0.5 }, 90), { x: 0.5, y: 0.75 });
  assert.deepEqual(sensorPoint({ x: 0, y: 1 }, 270), { x: 0, y: 0 });
  assert.deepEqual(sensorPoint({ x: 0.25, y: 0.5 }, 180), { x: 0.75, y: 0.5 });
  assert.deepEqual(sensorPoint({ x: 0.25, y: 0.5 }, 0), { x: 0.25, y: 0.5 });
  assert.deepEqual(sensorPoint({ x: 0.25, y: 0.5 }, undefined), { x: 0.25, y: 0.5 });
  for (const turn of [0, 90, 180, 270]) { // turned by the sensor's angle the place is where it was tapped
    const p = sensorPoint({ x: 0.2, y: 0.7 }, turn), a = turn * Math.PI / 180, x = p.x - 0.5, y = p.y - 0.5;
    assert.ok(Math.abs(x * Math.cos(a) - y * Math.sin(a) + 0.5 - 0.2) < 1e-9 && Math.abs(x * Math.sin(a) + y * Math.cos(a) + 0.5 - 0.7) < 1e-9, String(turn));
  }
});
test('what lens the app is using goes into a photo\'s data', () => {
  const s = nativeProSettings(PHONE, { time: 1e7, iso: 100, f: 1.7, mm: 6.3 });
  assert.equal(s.aperture, 1.7); assert.equal(s.focalLength, 6.3);
  assert.ok(!('aperture' in nativeProSettings(PHONE, { time: 1e7, iso: 100 })), 'an older app says nothing of it');
});
