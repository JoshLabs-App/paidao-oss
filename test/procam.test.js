import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRO_KEYS, PRO_NAMES, SLOWEST, proControls, proAt, proPos, proSteps, proSnap, proLabel, proAuto, proStart, proSet, proClear, proIdle, proCarry,
  proConstraints, proRefused, proStuck, proTook, ProCamera } from '../core/procam.js';
import * as core from '../core/index.js';

const MODES = ['continuous', 'manual'];
// a phone's back camera as Chrome on Android reports it (exposureTime in 100 µs, focus in metres)
const PHONE = {
  exposureMode: MODES, exposureTime: { min: 0.8, max: 300000, step: 0.1 }, iso: { min: 50, max: 3200, step: 1 },
  exposureCompensation: { min: -2, max: 2, step: 1 / 3 },
  whiteBalanceMode: MODES, colorTemperature: { min: 2850, max: 7500, step: 50 },
  focusMode: ['continuous', 'single-shot', 'manual'], focusDistance: { min: 0.1, max: 1e12, step: 0.01 },
  zoom: { min: 1, max: 8, step: 0.1 },
};
// a USB camera on a computer: no ISO, the focus is a bare scale, the exposure moves in whole 100 µs
const USB = {
  exposureMode: MODES, exposureTime: { min: 3, max: 2047, step: 1 }, exposureCompensation: { min: 0, max: 255, step: 1 },
  whiteBalanceMode: MODES, colorTemperature: { min: 2000, max: 6500, step: 1 },
  focusMode: MODES, focusDistance: { min: 0, max: 250, step: 5 },
};
const by = (caps) => Object.fromEntries(proControls(caps).map((c) => [c.key, c]));

test('a phone camera offers the five items, in Lightroom\'s order, each with a name', () => {
  assert.deepEqual(proControls(PHONE).map((c) => c.key), PRO_KEYS);
  for (const k of PRO_KEYS) assert.ok(PRO_NAMES[k]);
  assert.equal(core.proControls, proControls);
  assert.equal(core.ProCamera, ProCamera);
});

test('an item the camera cannot do is not offered; a camera that can do none has no 专业 mode', () => {
  assert.deepEqual(proControls({}), []);
  assert.deepEqual(proControls(undefined), []);
  assert.deepEqual(proControls({ zoom: { min: 1, max: 8 }, facingMode: ['environment'], width: { min: 1, max: 1920 } }), []); // the Android app's own camera, a laptop camera
  // a range but no way to switch between by hand and automatic: a slider that would not move
  assert.deepEqual(proControls({ exposureTime: PHONE.exposureTime, iso: PHONE.iso, colorTemperature: PHONE.colorTemperature, focusDistance: PHONE.focusDistance }), []);
  assert.deepEqual(proControls({ ...PHONE, exposureMode: ['manual'], whiteBalanceMode: ['continuous'], focusMode: ['manual'] }).map((c) => c.key), ['ev']); // could not go back to automatic
  // a range of one value is no range
  assert.deepEqual(proControls({ ...PHONE, iso: { min: 100, max: 100 }, exposureCompensation: { min: 0, max: 0, step: 0 } }).map((c) => c.key), ['shutter', 'wb', 'focus']);
  // an iPhone in Safari: white balance can be locked but not set to a temperature
  assert.deepEqual(proControls({ whiteBalanceMode: MODES, zoom: { min: 1, max: 5 }, torch: true }), []);
  assert.deepEqual(proControls(USB).map((c) => c.key), ['ev', 'shutter', 'wb', 'focus']);
});

test('what an item shows', () => {
  const c = by(PHONE);
  assert.equal(proLabel(c.shutter, 1 / 250), '1/250');
  assert.equal(proLabel(c.shutter, 1 / 8000), '1/8000');
  assert.equal(proLabel(c.shutter, 1 / 125), '1/125');
  assert.equal(proLabel(c.shutter, 1 / 12800), '1/12800');
  assert.equal(proLabel(c.shutter, 1 / 59.9), '1/60'); // the name on the dial
  assert.equal(proLabel(c.shutter, 0.5), '0.5 秒');
  assert.equal(proLabel(c.shutter, 1), '1 秒');
  assert.equal(proLabel(c.iso, 400), 'ISO 400');
  assert.equal(proLabel(c.wb, 5500), '5500K');
  assert.equal(proLabel(c.ev, 2 / 3), '+0.7');
  assert.equal(proLabel(c.ev, -4 / 3), '-1.3');
  assert.equal(proLabel(c.ev, 0), '0');
  assert.equal(proLabel(c.focus, 0.35), '35 厘米');
  assert.equal(proLabel(c.focus, 1.5), '1.5 米');
  assert.equal(proLabel(c.focus, 12), '12 米');
  assert.equal(proLabel(c.focus, 1e12), '无限远');
  for (const k of PRO_KEYS) assert.equal(proLabel(c[k], null), k === 'ev' ? '0' : '自动');
});

test('shutter and ISO move in the stops written on cameras, inside what the camera can do', () => {
  const c = by(PHONE);
  assert.ok(Math.abs(c.shutter.stops[0] - 0.8 / 1e4) < 1e-12); // the camera's shortest, 0.8 × 100 µs …
  assert.equal(proLabel(c.shutter, c.shutter.stops[0]), '1/12800'); // … which is the 1/12800 of the dial
  assert.equal(c.shutter.stops.at(-1), SLOWEST); // the camera could do 30 s, the viewfinder would freeze
  for (const s of [1 / 4000, 1 / 250, 1 / 60, 1 / 30, 0.5]) assert.ok(c.shutter.stops.some((v) => Math.abs(v / s - 1) < 0.02), `1/${1 / s}`);
  assert.deepEqual(c.iso.stops.slice(0, 4), [50, 64, 80, 100]);
  assert.equal(c.iso.stops.at(-1), 3200);
  for (const k of ['shutter', 'iso']) for (let i = 1; i < c[k].stops.length; i++) assert.ok(c[k].stops[i] > c[k].stops[i - 1], `${k} rises`);
  // a camera whose ends are not on a stop keeps its own ends
  const odd = by({ ...PHONE, iso: { min: 55, max: 1500, step: 1 } }).iso.stops;
  assert.equal(odd[0], 55); assert.equal(odd[1], 64); assert.equal(odd.at(-1), 1500); assert.equal(odd.at(-2), 1250);
});

test('a camera that moves in coarse steps shows what it really does, each value once', () => {
  const s = by(USB).shutter;
  const units = s.stops.map((v) => v * 1e4);
  for (const u of units) assert.ok(Math.abs(u - Math.round(u)) < 1e-6 && u > 2.999 && u < 2047.001, `${u} is a whole step in range`);
  assert.equal(new Set(units.map((u) => Math.round(u))).size, units.length);
  assert.equal(proLabel(s, s.stops[0]), '1/3300'); // 3 × 100 µs: not the 1/3200 of the dial
  assert.equal(proLabel(s, 4 / 1e4), '1/2500');
  // "from 0" means the shortest step, never an exposure of nothing
  const zero = by({ ...USB, exposureTime: { min: 0, max: 5000, step: 1 } }).shutter;
  assert.equal(zero.stops[0], 1 / 1e4);
  assert.ok(zero.stops.every((v) => v > 0));
});

test('slider position and value agree, and the ends are the ends', () => {
  for (const caps of [PHONE, USB]) {
    for (const c of proControls(caps)) {
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const v = proAt(c, t);
        assert.ok(Number.isFinite(v), `${c.key} ${t}`);
        assert.ok(Math.abs(proAt(c, proPos(c, v)) - v) <= Math.abs(v) * 1e-9 + 1e-9, `${c.key} ${t} round trip`);
      }
      assert.ok(proPos(c, proAt(c, 0)) < 1e-9 && Math.abs(proPos(c, proAt(c, 1)) - 1) < 1e-9, `${c.key} ends`);
      assert.equal(proAt(c, -3), proAt(c, 0)); assert.equal(proAt(c, 7), proAt(c, 1));
    }
  }
  const c = by(PHONE);
  assert.equal(proAt(c.ev, 0.5), 0); assert.equal(proAt(c.ev, 0), -2); assert.equal(proAt(c.ev, 1), 2);
  assert.ok(Math.abs(proAt(c.ev, 0.7) - 2 / 3) < 1e-6); // on the camera's own thirds
  assert.equal(proAt(c.wb, 0), 2850); assert.equal(proAt(c.wb, 0.5), 5150); assert.equal(proAt(c.wb, 1), 7500); // hundreds, counted from the camera's lowest
  assert.equal(proSnap(c.wb, 5512), 5550);
  assert.equal(proSnap(c.iso, 437), 400);
  assert.equal(proLabel(c.shutter, proSnap(c.shutter, 1 / 55)), '1/60');
});

test('a slider has as many steps as the item has values, and never an endless number', () => {
  const c = by(PHONE), u = by(USB);
  assert.equal(proSteps(c.shutter), c.shutter.stops.length - 1);
  assert.equal(proSteps(c.ev), 12); // thirds from -2 to +2
  assert.equal(proSteps(c.wb), 47);
  assert.equal(proSteps(c.focus), 200); // metres up to 10¹² in steps of 0.01 would be 10¹⁴
  assert.equal(proSteps(u.focus), 50);
  assert.equal(proSteps(u.ev), 255);
  assert.equal(proSteps({ key: 'wb', min: 2000, max: 9000, step: 1 }), 1000);
  assert.equal(proSteps({ key: 'ev', min: -1, max: 1, step: 0 }), 200);
  // one step of the slider is another value
  for (const k of [c.shutter, c.iso, c.ev, c.wb, c.focus, u.focus]) { const n = proSteps(k); assert.notEqual(proAt(k, 0.5), proAt(k, 0.5 + 1 / n), k.key); }
});

test('focus turns like a lens: half way is twice the nearest distance, the far end is infinity', () => {
  const f = by(PHONE).focus;
  assert.ok(f.metres);
  assert.equal(proAt(f, 0), 0.1);
  assert.ok(Math.abs(proAt(f, 0.5) - 0.2) < 1e-9);
  assert.ok(Math.abs(proAt(f, 0.9) - 1) < 1e-9);
  assert.equal(proLabel(f, proAt(f, 1)), '无限远');
  assert.equal(proPos(f, 1e12), 1); assert.equal(proPos(f, 80), 1);
  assert.equal(proSnap(f, 0.01), 0.1); // nearer than the lens can
  // a lens that stops at 5 m
  const near = by({ ...PHONE, focusDistance: { min: 0.08, max: 5, step: 0 } }).focus;
  assert.equal(proAt(near, 1), 5); assert.equal(proLabel(near, 5), '5 米');
  // a USB camera's scale is not metres: shown as 0–100, moved in its own steps
  const raw = by(USB).focus;
  assert.equal(raw.metres, false);
  assert.equal(proAt(raw, 0.5), 125); assert.equal(proLabel(raw, 125), '50'); assert.equal(proLabel(raw, 250), '100');
  assert.equal(proAt(raw, 0.51) % 5, 0);
});

test('what is handed to the camera: one set per switch, values it can take', () => {
  const c = proControls(PHONE);
  assert.deepEqual(proConstraints(c, proAuto()), [{ exposureMode: 'continuous' }, { exposureCompensation: 0 }, { whiteBalanceMode: 'continuous' }, { focusMode: 'continuous' }]);
  const s = { ev: 2 / 3, shutter: 1 / 250, iso: 400, wb: 5550, focus: 0.5 };
  const sets = proConstraints(c, s);
  assert.deepEqual(sets[0], { exposureMode: 'manual', exposureTime: 40, iso: 400 }); // 1/250 s = 40 × 100 µs
  assert.ok(Math.abs(sets[1].exposureCompensation - 2 / 3) < 1e-6);
  assert.deepEqual(sets[2], { whiteBalanceMode: 'manual', colorTemperature: 5550 });
  assert.deepEqual(sets[3], { focusMode: 'manual', focusDistance: 0.5 });
  // only what the camera has is mentioned
  assert.deepEqual(proConstraints(proControls(USB), proAuto()).map((x) => Object.keys(x)[0]), ['exposureMode', 'exposureCompensation', 'whiteBalanceMode', 'focusMode']);
  assert.deepEqual(proConstraints(proControls({ exposureCompensation: PHONE.exposureCompensation }), { ...proAuto(), ev: 1 }), [{ exposureCompensation: 1 }]);
  assert.deepEqual(proConstraints([], s), []);
  // every value is inside the camera's range, whatever the state says
  const wild = proConstraints(c, { ev: 9, shutter: 30, iso: 1e6, wb: 100, focus: 0.001 });
  assert.equal(wild[0].exposureTime, SLOWEST * 1e4); assert.equal(wild[0].iso, 3200); assert.equal(wild[1].exposureCompensation, 2);
  assert.equal(wild[2].colorTemperature, 2850); assert.equal(wild[3].focusDistance, 0.1);
});

test('shutter and ISO leave automatic together and come back together; the other items stand alone', () => {
  const c = proControls(PHONE);
  const now = { exposureTime: 100, iso: 320, colorTemperature: 4000, focusDistance: 2 }; // what the camera is using: 1/100 s
  let s = proSet(c, proAuto(), 'shutter', 1 / 250, now);
  assert.deepEqual(s, { ev: null, shutter: 1 / 250, iso: 320, wb: null, focus: null });
  assert.ok(proIdle(s, 'ev')); assert.ok(!proIdle(s, 'wb')); assert.ok(!proIdle(proAuto(), 'ev'));
  s = proSet(c, s, 'iso', 800, now);
  assert.equal(s.shutter, 1 / 250); assert.equal(s.iso, 800);
  s = proSet(c, s, 'wb', 6000, now);
  assert.deepEqual(proClear(s, 'iso'), { ev: null, shutter: null, iso: null, wb: 6050, focus: null });
  assert.deepEqual(proClear(s, 'wb'), { ev: null, shutter: 1 / 250, iso: 800, wb: null, focus: null });
  s = proSet(c, proAuto(), 'iso', 100, now);
  assert.equal(s.shutter, 1 / 100);
  // where an item starts: what the camera is using now, else a middling value
  const k = by(PHONE);
  assert.equal(proStart(k.wb, now), 4050); assert.equal(proStart(k.focus, now), 2);
  assert.equal(proLabel(k.shutter, proStart(k.shutter, {})), '1/60'); assert.equal(proStart(k.iso, {}), 200); assert.equal(proStart(k.wb, {}), 5550); assert.equal(proStart(k.focus, {}), 1);
  // 曝光 at 0 is automatic; an item the camera does not have, or a value that is no number, changes nothing
  assert.equal(proSet(c, { ...proAuto(), ev: 1 }, 'ev', 0).ev, null);
  const usb = proControls(USB), before = proAuto();
  assert.equal(proSet(usb, before, 'iso', 400), before);
  assert.equal(proSet(c, before, 'wb', NaN), before);
  assert.equal(proSet(usb, before, 'shutter', 1 / 100).iso, null); // no ISO to pin
});

test('settings carry over to another camera where it can do them', () => {
  const s = { ev: 1, shutter: 1 / 8000, iso: 3200, wb: 7000, focus: 0.3 };
  const front = proControls({ ...PHONE, iso: { min: 100, max: 1600, step: 1 }, exposureTime: { min: 2, max: 1000, step: 0.1 }, focusMode: ['continuous'], focusDistance: undefined });
  assert.deepEqual(proCarry(front, s, {}), { ev: 1, shutter: 1 / 5000, iso: 1600, wb: 7050, focus: null });
  assert.deepEqual(proCarry([], s, {}), proAuto());
  assert.deepEqual(proCarry(proControls(PHONE), proAuto(), {}), proAuto());
  // came from a camera without ISO: here the ISO is pinned too
  assert.equal(proCarry(proControls(PHONE), { ...proAuto(), shutter: 1 / 100 }, { iso: 640 }).iso, 640);
});

test('an item the camera reports it left on automatic is found', () => {
  const c = proControls(PHONE), s = { ev: 1, shutter: 1 / 250, iso: 400, wb: 5550, focus: 0.5 };
  assert.deepEqual(proRefused(c, s, { exposureMode: 'manual', whiteBalanceMode: 'manual', focusMode: 'manual' }), []);
  assert.deepEqual(proRefused(c, s, { exposureMode: 'continuous', whiteBalanceMode: 'manual', focusMode: 'continuous' }), ['shutter', 'iso', 'focus']);
  assert.deepEqual(proRefused(c, s, {}), []); // a browser that does not say is believed
  assert.deepEqual(proRefused(c, proAuto(), { exposureMode: 'continuous' }), []);
  // Chrome on Android calls an exposure set by hand 'none' (the camera's own metering is off): that is not a refusal
  assert.deepEqual(proRefused(c, s, { exposureMode: 'none', whiteBalanceMode: 'manual', focusMode: 'single-shot' }), ['focus']);
});

test('an item that stays set by hand after being told to go back is found, but only one we set ourselves', () => {
  const c = proControls(PHONE), auto = proAuto(), says = { exposureMode: 'continuous', whiteBalanceMode: 'manual', focusMode: 'continuous' };
  assert.deepEqual(proStuck(c, auto, says, new Set(['wb', 'iso'])), ['wb']);
  assert.deepEqual(proStuck(c, auto, says, new Set(['iso'])), []); // a camera that came like that is left alone
  assert.deepEqual(proStuck(c, { ...auto, wb: 5000 }, says, new Set(['wb'])), []); // still wanted by hand
  assert.deepEqual(proStuck(c, auto, { exposureMode: 'none' }, new Set(['shutter', 'iso'])), ['shutter', 'iso']);
  assert.deepEqual(proStuck(c, auto, {}, new Set(['wb'])), []); // a browser that does not say is believed
});

test('the white balance a camera reports is shown when it took another one; an exposure time read back is not trusted', () => {
  const c = proControls(PHONE), s = { ...proAuto(), wb: 5550, shutter: 1 / 250, iso: 400 };
  assert.equal(proTook(c, s, { whiteBalanceMode: 'manual', colorTemperature: 5000, exposureMode: 'none', exposureTime: 149 }).wb, 5000);
  assert.equal(proTook(c, s, { whiteBalanceMode: 'manual', colorTemperature: 5000, exposureTime: 149 }).shutter, 1 / 250);
  assert.equal(proTook(c, s, { whiteBalanceMode: 'manual', colorTemperature: 5550 }), s); // what was asked: nothing changes
  assert.equal(proTook(c, s, { whiteBalanceMode: 'manual', colorTemperature: 0 }), s);
  assert.equal(proTook(c, s, { whiteBalanceMode: 'manual', colorTemperature: 99999 }), s); // not a white balance of this camera
  assert.equal(proTook(c, s, { whiteBalanceMode: 'continuous', colorTemperature: 5000 }), s);
  assert.equal(proTook(c, proAuto(), { whiteBalanceMode: 'manual', colorTemperature: 5000 }).wb, null); // on automatic: nothing to show
  assert.equal(proLabel(c.find((x) => x.key === 'wb'), 5000), '5000K');
});

/** A camera that remembers what it was told, and says what it is doing. */
function fakeTrack(caps, { refuse = [], fail = 0, slow = 0 } = {}) {
  const t = {
    calls: [], now: { exposureMode: 'continuous', whiteBalanceMode: 'continuous', focusMode: 'continuous', exposureTime: 100, iso: 320 }, busy: 0, overlap: false,
    getCapabilities: () => caps, getSettings: () => ({ ...t.now }),
    async applyConstraints({ advanced }) {
      if (t.busy++) t.overlap = true;
      await new Promise((ok) => setTimeout(ok, slow));
      t.busy--;
      t.calls.push(advanced);
      if (fail-- > 0) throw new Error('OverconstrainedError');
      for (const set of advanced) if (!Object.keys(set).some((k) => refuse.includes(k))) Object.assign(t.now, set);
    },
  };
  return t;
}

test('ProCamera: nothing is sent to a camera that was never touched; a change is sent and reported', async () => {
  const seen = [], cam = new ProCamera({ onChange: (why) => seen.push(why) });
  assert.equal(cam.supported, false);
  const t = fakeTrack(PHONE);
  assert.equal(await cam.attach(t), true);
  assert.ok(cam.supported); assert.equal(cam.manual, false); assert.equal(t.calls.length, 0);
  assert.equal(cam.control('iso').key, 'iso'); assert.equal(cam.control('nope'), null);
  assert.equal(await cam.set('shutter', 1 / 500), true);
  assert.deepEqual(t.calls[0][0], { exposureMode: 'manual', exposureTime: 20, iso: 320 });
  assert.deepEqual(cam.state, { ev: null, shutter: 1 / 500, iso: 320, wb: null, focus: null });
  assert.ok(cam.manual);
  assert.equal(await cam.set('shutter', 1 / 510), true); // the same stop: nothing new to send
  assert.equal(t.calls.length, 1);
  await cam.auto('iso');
  assert.deepEqual(t.calls.at(-1)[0], { exposureMode: 'continuous' });
  await cam.set('wb', 3200); await cam.set('focus', 0.5); await cam.reset();
  assert.deepEqual(t.calls.at(-1), proConstraints(cam.controls, proAuto()));
  assert.equal(cam.manual, false);
  assert.ok(seen.length >= 6);
});

test('ProCamera: while the camera is busy only the latest setting waits, and two never go at once', async () => {
  const cam = new ProCamera(), t = fakeTrack(PHONE, { slow: 8 });
  await cam.attach(t);
  const all = [1 / 30, 1 / 60, 1 / 125, 1 / 250, 1 / 500, 1 / 1000].map((s) => cam.set('shutter', s));
  await Promise.all(all);
  assert.equal(t.overlap, false);
  assert.ok(t.calls.length <= 2, `${t.calls.length} calls for six quick changes`);
  assert.equal(t.calls.at(-1)[0].exposureTime, 10);
  assert.equal(t.now.exposureTime, 10);
});

test('ProCamera: a camera that refuses goes back to automatic instead of staying half set', async () => {
  const seen = [], cam = new ProCamera({ onChange: (why) => seen.push(why) }), t = fakeTrack(PHONE, { fail: 1 });
  await cam.attach(t);
  assert.equal(await cam.set('iso', 800), false);
  assert.deepEqual(cam.state, proAuto());
  assert.deepEqual(t.calls.at(-1), proConstraints(cam.controls, proAuto()));
  assert.ok(seen.some((w) => w?.failed));
  // refuses automatic as well: given up, not tried for ever
  const dead = fakeTrack(PHONE, { fail: 99 }), cam2 = new ProCamera();
  await cam2.attach(dead);
  assert.equal(await cam2.set('wb', 4000), false);
  assert.equal(dead.calls.length, 2);
  assert.equal(await cam2.set('wb', 4000), false); // and it can be tried again later
});

test('ProCamera: an item the camera silently leaves on automatic goes back to 自动', async () => {
  const seen = [], cam = new ProCamera({ onChange: (why) => seen.push(why) }), t = fakeTrack(PHONE, { refuse: ['focusMode'] });
  await cam.attach(t);
  assert.equal(await cam.set('wb', 4000), true);
  assert.equal(await cam.set('focus', 0.5), false);
  assert.equal(cam.state.focus, null); assert.equal(cam.state.wb, 4050);
  assert.deepEqual(seen.at(-1), { refused: ['focus'] });
});

/** Chrome on Android, as measured in a phone image (2026-12-23): an exposure set by hand reads back as 'none'; the white balance is one of a few, and once given it never goes back to the camera's own. */
function androidTrack(caps) {
  const t = fakeTrack(caps), apply = t.applyConstraints, own = [2850, 4250, 5000, 7000];
  let kept = 0;
  t.applyConstraints = async (c) => {
    await apply(c);
    if (t.now.exposureMode === 'manual') t.now.exposureMode = 'none';
    const k = Object.assign({}, ...c.advanced).colorTemperature;
    if (k > 0) kept = own.reduce((a, b) => (Math.abs(b - k) < Math.abs(a - k) ? b : a));
    if (kept) Object.assign(t.now, { whiteBalanceMode: 'manual', colorTemperature: kept });
  };
  return t;
}

test('ProCamera: on a phone\'s Chrome a shutter speed set by hand stays set (the camera calls it "none")', async () => {
  const seen = [], cam = new ProCamera({ onChange: (why) => seen.push(why) }), t = androidTrack(PHONE);
  await cam.attach(t);
  assert.equal(await cam.set('shutter', 1 / 250), true);
  assert.equal(t.now.exposureMode, 'none');
  assert.equal(cam.state.shutter, 1 / 250); assert.equal(cam.state.iso, 320);
  assert.ok(!seen.some((w) => w?.refused || w?.failed || w?.stuck));
  assert.equal(await cam.auto('shutter'), true); // and it goes back
  assert.equal(t.now.exposureMode, 'continuous');
  assert.ok(!seen.some((w) => w?.stuck));
});

test('ProCamera: on a phone\'s Chrome the white balance shows the one the camera took, and going back to 自动 asks for the camera to be opened anew', async () => {
  const seen = [], cam = new ProCamera({ onChange: (why) => seen.push(why) }), t = androidTrack(PHONE);
  await cam.attach(t);
  assert.equal(await cam.set('wb', 5550), true);
  assert.equal(cam.state.wb, 5000); // the camera's nearest
  assert.equal(await cam.set('iso', 800), true);
  assert.equal(cam.state.wb, 5000);
  const sent = t.calls.length;
  assert.equal(await cam.auto('wb'), false);
  assert.equal(t.calls.length, sent + 1); // it was told once, not over and over
  assert.deepEqual(seen.at(-1), { stuck: ['wb'] });
  assert.equal(cam.state.wb, null); assert.equal(cam.state.iso, 800);
  // the page opens the camera anew: the new one is told the rest, and is on automatic for the white balance
  const next = androidTrack(PHONE), before = seen.length;
  assert.equal(await cam.attach(next), true);
  assert.equal(next.now.whiteBalanceMode, 'continuous'); assert.equal(next.now.exposureMode, 'none'); assert.equal(next.now.iso, 800);
  assert.ok(!seen.slice(before).some((w) => w?.stuck || w?.refused || w?.failed));
  // …or cannot (recording): then the item shows what the camera holds, and nothing more is sent
  const cam2 = new ProCamera(), t2 = androidTrack(PHONE);
  await cam2.attach(t2);
  await cam2.set('wb', 4250); await cam2.auto('wb');
  const n = t2.calls.length;
  cam2.keep(['wb']);
  assert.equal(cam2.state.wb, 4250); assert.equal(t2.calls.length, n); assert.ok(cam2.manual);
});

test('ProCamera: an item the camera left on automatic is asked to be automatic too, so nothing stays set behind an 「自动」', async () => {
  const cam = new ProCamera(), t = fakeTrack(PHONE, { refuse: ['focusMode'] });
  await cam.attach(t);
  await cam.set('wb', 4000);
  assert.equal(await cam.set('focus', 0.5), false);
  assert.deepEqual(t.calls.at(-1), proConstraints(cam.controls, cam.state));
  assert.ok(t.calls.at(-1).some((s) => s.focusMode === 'continuous') && t.calls.at(-2).some((s) => s.focusMode === 'manual'));
});

test('ProCamera: another camera gets the settings it can do; one without controls gets nothing', async () => {
  const cam = new ProCamera(), back = fakeTrack(PHONE);
  await cam.attach(back);
  await cam.set('iso', 3200); await cam.set('focus', 0.3);
  const front = fakeTrack({ ...PHONE, iso: { min: 100, max: 1600, step: 1 }, focusMode: ['continuous'], focusDistance: undefined });
  assert.equal(await cam.attach(front), true);
  assert.equal(cam.state.iso, 1600); assert.equal(cam.state.focus, null);
  assert.equal(front.calls.length, 1);
  assert.equal(front.calls[0][0].iso, 1600);
  assert.ok(!front.calls[0].some((s) => 'focusMode' in s));
  // the Android app's own camera: a track that reports nothing
  const native = fakeTrack({});
  await cam.attach(native);
  assert.equal(cam.supported, false); assert.equal(cam.manual, false);
  await cam.set('iso', 400); await cam.reset();
  assert.equal(native.calls.length, 0);
  // a track that throws, or none
  await cam.attach({ getCapabilities() { throw new Error('gone'); }, applyConstraints: async () => {} });
  assert.equal(cam.supported, false);
  await cam.attach(null);
  assert.equal(cam.supported, false);
});
