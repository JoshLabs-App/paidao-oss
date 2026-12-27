import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EDIT_DEFAULTS, PANELS, GROUPS, COPY_DEFAULT, AUTO_KEYS, MIX_BANDS, MIX_KINDS, GRADE_RANGES, GRADE_SLIDERS, mixSlider, newEdit, valueOf, withValue, withValues, withCurve, withCrop, withProfile,
  editKey, sameEdit, isEdited, groupEdited, resetGroup, resetAdjustments, resetAll, EditHistory, copySettings, pasteSettings, applyPreset, matchingPreset, toXmp, autoTone, autoIsOn,
} from '../core/lredit.js';
import { DEFAULT_CROP, ASPECTS, normCrop, cropEdited, cropPixels, outputSize, aspectRatio, cropInside, isMaxCrop, withAngle, withAspect, rotate90, flipCrop, panCrop, resizeCrop } from '../core/lrgeom.js';
import { engineDraws, setEngineDraws, compileEdit, detailPlan, applyDetail, renderEdit, histogramOf } from '../core/lrextra.js';
import { parseLrPreset, LR_DEFAULTS } from '../core/lrpreset.js';
import { compileLook } from '../core/lrlook.js';
import { rng, facePoints } from './synth.js';
import { faceShape } from '../core/lrportrait.js';

const W = 3000, H = 4000; // an upright photo
const PTS = [[0, 0], [128, 150], [255, 255]];
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const sameCrop = (a, b, msg) => {
  for (const k of ['cx', 'cy', 'w', 'h', 'angle']) assert.ok(near(a[k], b[k]), `${msg} ${k}: ${a[k]} vs ${b[k]}`);
  assert.deepEqual([a.rot, a.flipH, a.aspect], [b.rot, b.flipH, b.aspect], msg);
};
const FULL = newEdit({ profile: 'film', s: { Exposure2012: 1, Saturation: 20, Texture: 30, Sharpness: 50, DefringePurpleAmount: 6, PerspectiveVertical: -20 }, curves: { ToneCurvePV2012: PTS }, look: { name: 'L', amount: 1 }, crop: { w: 0.5, h: 0.5 }, masks: [{ type: 'radial', v: { LocalExposure2012: 1 } }], spots: [{ x: 0.3, y: 0.3, sx: 0.6, sy: 0.6 }], portrait: [{ g: faceShape(facePoints()), v: { smooth: 40 } }], blur: { amount: 40, g: { w: 2, h: 2, rle: 'AAQ=' } } , texts: [{ id: 't1', words: '你好' }], frame: { type: 'even' }, trim: { from: 1, to: 4 } });

// ---------- core/lredit.js ----------
test('a new edit is neutral, and a value set back to its default leaves no trace', () => {
  const e = newEdit(), a = withValue(e, 'Exposure2012', 0.5), b = withValues(a, { Exposure2012: 0, Contrast2012: 0, GrainSize: 25 });
  assert.deepEqual(e, { profile: 'natural', s: {}, curves: {}, look: null, crop: { ...DEFAULT_CROP }, masks: [], spots: [], portrait: [] });
  assert.deepEqual([e.s, a.s, b.s], [{}, { Exposure2012: 0.5 }, {}], 'withValue and withValues must leave their input alone');
  assert.deepEqual([isEdited(e), isEdited(a), isEdited(b), sameEdit(b, e)], [false, true, false, true]);
  for (const k of Object.keys(EDIT_DEFAULTS)) assert.equal(valueOf(e, k), EDIT_DEFAULTS[k], k);
  assert.deepEqual([valueOf(a, 'Exposure2012'), valueOf(a, 'Contrast2012'), valueOf(a, 'GrainSize')], [0.5, 0, 25], 'valueOf: the set value, else the default');
  assert.deepEqual(withValues(e, { NoSuchSetting: 3, Contrast2012: 'abc' }).s, {});
  assert.deepEqual(withCurve(e, 'ToneCurvePV2012', [[0, 0], [128, 128], [255, 255]]).curves, {}, 'a straight curve is no curve');
  assert.deepEqual(withCurve(e, 'ToneCurvePV2012', [[255, 300], [0, -4.2], [128.4, 150.6]]).curves, { ToneCurvePV2012: [[0, 0], [128, 151], [255, 255]] });
});

test('editKey is the same for the same result built in another order, and differs with any change', () => {
  const a = withCurve(withValue(withValue(newEdit(), 'Exposure2012', 1), 'Contrast2012', 20), 'ToneCurvePV2012', PTS);
  const b = withValue(withValue(withCurve(newEdit(), 'ToneCurvePV2012', [PTS[2], PTS[0], PTS[1]]), 'Contrast2012', 20), 'Exposure2012', 1);
  assert.ok(editKey(a) === editKey(b) && sameEdit(a, b) && sameEdit(a, { ...a, s: { Contrast2012: 20, Exposure2012: 1 } }), 'the order things were set in does not count');
  assert.ok(sameEdit(a, newEdit(JSON.parse(JSON.stringify(a)))), 'an edit survives being saved as JSON');
  const changed = {
    value: withValue(a, 'Contrast2012', 21), curve: withCurve(a, 'ToneCurvePV2012', [[0, 0], [128, 151], [255, 255]]), channel: withCurve(a, 'ToneCurvePV2012Red', PTS),
    profile: withProfile(a, 'film'), crop: withCrop(a, { w: 0.5 }), look: newEdit({ ...a, look: { name: 'X', amount: 1 } }),
  };
  for (const [what, o] of Object.entries(changed)) assert.equal(sameEdit(a, o), false, what);
});

test('every setting is in exactly one group; a group reports and resets only its own changes', () => {
  const n = {}, key = editKey(FULL);
  for (const g of GROUPS) for (const k of g.keys) n[k] = (n[k] || 0) + 1;
  for (const k of Object.keys(EDIT_DEFAULTS)) assert.equal(n[k], 1, k);
  for (const g of GROUPS) {
    assert.deepEqual([groupEdited(FULL, g.id), groupEdited(newEdit(), g.id)], [true, false], g.id);
    const r = resetGroup(FULL, g.id);
    for (const o of GROUPS) assert.equal(groupEdited(r, o.id), o.id !== g.id, `after resetting ${g.id}: ${o.id}`);
  }
  const adj = resetAdjustments(FULL);
  assert.deepEqual([adj.crop, GROUPS.filter((g) => groupEdited(adj, g.id)).map((g) => g.id)], [FULL.crop, ['trim', 'crop', 'texts', 'frame']], 'resetAdjustments keeps the crop, the words, the border and a video\'s 剪辑, nothing else');
  assert.ok(sameEdit(resetAll(), newEdit()) && editKey(FULL) === key, 'resetAll is the neutral edit; the resets leave their input alone');
});

test('EditHistory walks back and forth, skips no-ops and drops the redo tail on a new step', () => {
  const e0 = newEdit(), e1 = withValue(e0, 'Exposure2012', 1), e2 = withValue(e1, 'Contrast2012', 20), e3 = withValue(e1, 'Saturation', -10);
  const h = new EditHistory(e0);
  assert.deepEqual([h.canUndo, h.canRedo, h.undo(), h.redo()], [false, false, null, null]);
  assert.ok(!h.push(newEdit(), 'nothing') && h.push(e1, 'exposure') && h.push(e2, 'contrast') && !h.push(withValue(e2, 'Contrast2012', 20), 'same again'));
  assert.deepEqual([h.current, h.canUndo, h.canRedo], [e2, true, false]);
  assert.deepEqual([h.undo(), h.canRedo, h.undo(), h.canUndo], [{ edit: e1, label: 'contrast' }, true, { edit: e0, label: 'exposure' }, false]);
  assert.deepEqual([h.redo(), h.redo(), h.canRedo], [{ edit: e1, label: 'exposure' }, { edit: e2, label: 'contrast' }, false]);
  assert.ok(h.undo() && h.push(e3, 'saturation'), 'a new step after an undo');
  assert.deepEqual([h.canRedo, h.redo(), h.current, h.undo().edit, h.opened], [false, null, e3, e1, e0]);
  const short = new EditHistory(e0, 3); // a full history forgets its oldest step, never the opening state
  for (let i = 1; i <= 5; i++) short.push(withValue(e0, 'Exposure2012', i), `step ${i}`);
  let steps = 0; while (short.undo()) steps++;
  assert.deepEqual([steps, short.current, short.opened], [2, e0, e0]);
});

test('copy and paste carry only the chosen groups', () => {
  const dst = newEdit({ profile: 'warm', s: { Exposure2012: -2, Contrast2012: 33, Saturation: -40, GrainAmount: 10 }, curves: { ToneCurvePV2012Red: PTS }, crop: { cx: 0.4, w: 0.6 } });
  const before = editKey(dst), light = pasteSettings(dst, copySettings(FULL, ['light'])), all = pasteSettings(dst, copySettings(FULL));
  assert.deepEqual(light.s, { Exposure2012: 1, Saturation: -40, GrainAmount: 10 }, 'light comes from the source (contrast back to 0), colour and effects stay');
  assert.deepEqual([light.curves, light.profile, light.look, light.crop], [FULL.curves, dst.profile, dst.look, dst.crop]);
  assert.ok(!COPY_DEFAULT.includes('crop') && !('crop' in copySettings(FULL)) && !COPY_DEFAULT.includes('geometry') && sameEdit(all, resetGroup(newEdit({ ...FULL, crop: dst.crop, masks: [], spots: [], portrait: [], blur: null, texts: [], frame: null, trim: null }), 'geometry')), 'by default: everything but what belongs to this one picture: the crop, 几何, 模糊, the masks, the mended spots, 人像, 文字 and 边框');
  assert.ok(sameEdit(pasteSettings(dst, copySettings(FULL, ['crop'])), withCrop(dst, FULL.crop)), 'the crop alone');
  assert.ok(sameEdit(pasteSettings(dst, JSON.parse(JSON.stringify(copySettings(FULL)))), all), 'the clipboard is plain data');
  assert.equal(pasteSettings(dst, copySettings(FULL, [])), dst, 'nothing copied, nothing pasted');
  assert.equal(editKey(dst), before, 'pasting changed its target');
});

test('applying a preset keeps the crop, and the preset is recognised until a slider moves', () => {
  const list = [{ id: 'film', profile: 'film' }, { id: 'punchy', settings: { Exposure2012: 0.5, Contrast2012: 10 }, curves: { ToneCurvePV2012: PTS }, look: null }];
  const base = newEdit({ s: { Shadows2012: 30 }, crop: { w: 0.5, h: 0.5 } });
  assert.equal(matchingPreset(base, list), null);
  for (const p of list) {
    const e = applyPreset(base, p);
    assert.deepEqual([matchingPreset(e, list), e.crop, valueOf(e, 'Shadows2012')], [p.id, base.crop, 0], p.id);
    assert.equal(matchingPreset(withValue(e, 'Contrast2012', 11), list), null, p.id);
  }
});

test('toXmp writes a Lightroom preset that parseLrPreset reads back', () => {
  const name = 'A<B & "C">';
  const e = newEdit({
    profile: 'film', look: { name: 'Vivid "2" <a&b>', amount: 0.8 }, crop: { w: 0.5, h: 0.5, angle: 5, rot: 1 },
    s: { Exposure2012: 0.35, Contrast2012: -20, Shadows2012: 40, IncrementalTemperature: 15, HueAdjustmentRed: -12, SplitToningShadowHue: 210, SplitToningShadowSaturation: 22,
      GrainAmount: 30, PostCropVignetteAmount: -25, ParametricShadowSplit: 30, Mono: 1 },
    curves: { ToneCurvePV2012: [[0, 10], [128, 140], [255, 250]], ToneCurvePV2012Blue: [[0, 0], [100, 80], [255, 255]] },
  });
  const xmp = toXmp(e, name), back = parseLrPreset(xmp), plain = toXmp(withValues(newEdit(), { Exposure2012: -1, Sharpness: 40 }));
  assert.deepEqual([back.ok, back.name, back.curves, back.look], [true, name, e.curves, e.look]);
  assert.ok(sameEdit(applyPreset(newEdit(), back), newEdit({ s: e.s, curves: e.curves, look: e.look })), 'every setting comes back; the profile and the crop are not in the file');
  assert.doesNotMatch(xmp, /crs:(HasCrop|Crop[A-Z]|Orientation)/);
  assert.match(xmp, /crs:WhiteBalance="Custom"[\s\S]*crs:Exposure2012="\+0\.35"[\s\S]*crs:Contrast2012="-20"/, 'numbers the way Lightroom writes them');
  assert.doesNotMatch(plain, /WhiteBalance|IncrementalTemperature|IncrementalTint/, 'white balance is left to the photo when untouched');
  assert.match(plain, /crs:Sharpness="40"/);
});

test('autoTone lifts a dark picture, pulls a bright one down and leaves an even one nearly alone', () => {
  const bell = (mid, sd) => Uint32Array.from({ length: 256 }, (_, i) => Math.round(1e5 * Math.exp(-((i - mid) ** 2) / (2 * sd * sd))));
  const dark = autoTone(bell(40, 20)), bright = autoTone(bell(215, 20)), even = autoTone(bell(117, 45));
  assert.ok(dark.Exposure2012 > 0.5 && dark.Shadows2012 > 0 && bright.Exposure2012 < -0.5 && bright.Highlights2012 < 0, JSON.stringify([dark, bright]));
  assert.ok(Math.abs(even.Exposure2012) <= 0.15 && ['Contrast2012', 'Highlights2012', 'Shadows2012', 'Whites2012', 'Blacks2012'].every((k) => Math.abs(even[k]) <= 15), JSON.stringify(even));
  const range = Object.fromEntries(PANELS.flatMap((p) => p.sliders).map((s) => [s.key, s]));
  for (const auto of [dark, bright, even]) for (const k of AUTO_KEYS) assert.ok(auto[k] >= range[k].min && auto[k] <= range[k].max, `${k}: ${auto[k]}`);
  assert.deepEqual([Object.keys(dark).sort(), autoTone(new Uint32Array(256))], [[...AUTO_KEYS].sort(), {}], 'AUTO_KEYS is what autoTone sets; an empty histogram suggests nothing');
  const on = withValues(newEdit(), dark);
  assert.deepEqual([autoIsOn(on, dark), autoIsOn(newEdit(), dark), autoIsOn(on, null)], [true, false, false]);
  for (const k of AUTO_KEYS) assert.equal(autoIsOn(withValue(on, k, valueOf(on, k) + 1), dark), false, k);
});

test('every slider has a default inside its range, and no panel slider appears twice', () => {
  const panel = PANELS.flatMap((p) => p.sliders), keys = panel.map((s) => s.key);
  assert.equal(new Set(keys).size, keys.length, 'a slider is in two panels');
  for (const s of panel) assert.ok(!s.sub || keys.includes(s.sub), `${s.key} hangs under ${s.sub}`);
  const mix = MIX_KINDS.flatMap((k) => MIX_BANDS.map((b) => mixSlider(k.id, b.id))), grade = GRADE_RANGES.flatMap((r) => [GRADE_SLIDERS.hue(r), GRADE_SLIDERS.sat(r), GRADE_SLIDERS.lum(r)]);
  const ok = (s) => s.key in EDIT_DEFAULTS && s.def === EDIT_DEFAULTS[s.key] && s.min < s.max && s.def >= s.min && s.def <= s.max;
  for (const s of [...panel, ...mix, ...grade, GRADE_SLIDERS.blending, GRADE_SLIDERS.balance]) assert.ok(ok(s), JSON.stringify(s));
});

// ---------- core/lrgeom.js ----------
test('normCrop fills in defaults and clamps; the default crop is not an edit', () => {
  assert.deepEqual([normCrop(), normCrop({ cx: 'x', angle: null })], [{ ...DEFAULT_CROP }, { ...DEFAULT_CROP }]);
  assert.deepEqual(normCrop({ cx: -1, cy: 2, w: 0, h: 9, angle: 80, rot: -1, flipH: 1, aspect: 'nope' }), { cx: 0, cy: 1, w: 0.02, h: 1, angle: 45, rot: 3, flipH: true, aspect: 'original' });
  assert.deepEqual([normCrop({ rot: 5 }).rot, normCrop({ aspect: '4:5' }).aspect, normCrop({ angle: -80 }).angle], [1, '4:5', -45]);
  assert.deepEqual([cropEdited(DEFAULT_CROP), cropEdited(normCrop({ aspect: '1:1' })), isEdited(newEdit({ crop: { aspect: '1:1' } }))], [false, false, false], 'choosing a shape alone is not an edit');
  for (const c of [{ w: 0.9 }, { cx: 0.4 }, { angle: 1 }, { rot: 1 }, { flipH: true }]) assert.equal(cropEdited(normCrop(c)), true, JSON.stringify(c));
});

test('sizes, quarter turns and flips', () => {
  const p = cropPixels(DEFAULT_CROP, W, H), turned = outputSize(rotate90(DEFAULT_CROP), W, H);
  assert.deepEqual([outputSize(DEFAULT_CROP, W, H), outputSize(DEFAULT_CROP, W, H, 2000)], [{ w: W, h: H, k: 1 }, { w: 1500, h: 2000, k: 0.5 }]);
  assert.deepEqual([p.W, p.H, p.cx, p.cy, turned.w, turned.h], [W, H, W / 2, H / 2, H, W]);
  const c = normCrop({ cx: 0.3, cy: 0.2, w: 0.4, h: 0.25, angle: 7, aspect: '4:5' });
  sameCrop(rotate90(c), { ...c, cx: 0.8, cy: 0.3, w: 0.25, h: 0.4, rot: 1, aspect: '5:4' }, 'clockwise: top left goes to top right');
  sameCrop(rotate90(c, -1), { ...c, cx: 0.2, cy: 0.7, w: 0.25, h: 0.4, rot: 3, aspect: '5:4' }, 'counter-clockwise: top left goes to bottom left');
  let r = c, d = DEFAULT_CROP;
  for (let i = 0; i < 4; i++) { r = rotate90(r); d = rotate90(d); }
  sameCrop(r, c, 'four quarter turns');
  assert.ok(sameEdit(newEdit({ crop: d }), newEdit()), 'four turns of the whole picture');
  sameCrop(flipCrop(c, 'h'), { ...c, cx: 0.7, angle: -7, flipH: true }, 'mirror');
  sameCrop(flipCrop(c, 'v'), { ...c, cy: 0.8, angle: -7, flipH: true, rot: 2 }, 'upside down');
  sameCrop(flipCrop(flipCrop(c, 'h'), 'v'), rotate90(rotate90(c)), 'a flip each way is a half turn');
  for (const axis of ['h', 'v']) for (const rot of [0, 1, 2, 3]) sameCrop(flipCrop(flipCrop({ ...c, rot }, axis), axis), { ...c, rot }, `flip ${axis} twice at rot ${rot}`);
});

test('withAspect gives the biggest crop of that shape, always inside the picture', () => {
  for (const start of [DEFAULT_CROP, normCrop({ cx: 0.1, cy: 0.9, w: 0.2, h: 0.2 }), withAngle(DEFAULT_CROP, 12, W, H), rotate90(DEFAULT_CROP)]) for (const a of ASPECTS) {
    const c = withAspect(start, a.id, W, H), px = cropPixels(c, W, H), ratio = aspectRatio(a.id, px.ow, px.oh);
    assert.ok(cropInside(c, W, H) && c.aspect === a.id, `${a.id} from ${JSON.stringify(start)}`);
    if (ratio) assert.ok(near(px.W / px.H, ratio), `${a.id}: ${px.W} x ${px.H}`);
  }
  const square = withAspect(DEFAULT_CROP, '1:1', W, H), out = outputSize(square, W, H);
  assert.deepEqual([out.w, out.h], [3000, 3000]);
  assert.deepEqual(withAspect(square, 'original', W, H), { ...DEFAULT_CROP });
  assert.deepEqual(withAspect(square, 'free', W, H), { ...square, aspect: 'free' });
});

test('withAngle keeps the crop inside: a full crop shrinks and grows back, a small one keeps its size', () => {
  for (const angle of [3.3, 10, -10, 45, -45]) {
    const c = withAngle(DEFAULT_CROP, angle, W, H), px = cropPixels(c, W, H), back = withAngle(c, 0, W, H);
    assert.ok(c.angle === angle && cropInside(c, W, H) && isMaxCrop(c, W, H), `angle ${angle}`);
    assert.ok(c.w < 1 && c.h < 1 && near(px.W / px.H, W / H) && !cropEdited(back), `angle ${angle}: ${c.w} x ${c.h}`);
    sameCrop(back, DEFAULT_CROP, `back from ${angle}`);
  }
  const small = normCrop({ w: 0.2, h: 0.2 }), corner = withAngle({ ...small, cx: 0.1, cy: 0.1 }, 30, W, H);
  assert.deepEqual([withAngle(DEFAULT_CROP, 80, W, H).angle, isMaxCrop(small, W, H)], [45, false]);
  sameCrop(withAngle(small, 30, W, H), { ...small, angle: 30 }, 'a small crop in the middle only turns');
  assert.ok(cropInside(corner, W, H) && near(corner.w, 0.2) && near(corner.h, 0.2) && corner.cx > 0.1 && corner.cy > 0.1, 'in a corner it moves in, same size');
});

test('panCrop moves the picture under the box and stops at the edge', () => {
  const small = normCrop({ w: 0.2, h: 0.2 }), p = panCrop(small, 60, -40, 0.2, W, H); // 60 screen px right at 0.2 screen px per picture px: the crop goes 300 px left
  assert.ok(near(p.cx, 0.5 - 300 / W) && near(p.cy, 0.5 + 200 / H), JSON.stringify(p));
  for (const from of [small, withAngle(small, 20, W, H)]) for (const [sx, sy] of [[1e6, 0], [-1e6, 0], [0, 1e6], [0, -1e6], [1e5, -1e5]]) {
    const q = panCrop(from, sx, sy, 0.2, W, H);
    assert.ok(cropInside(q, W, H), `${sx}, ${sy} at ${from.angle}`);
    assert.deepEqual([q.w, q.h, q.angle], [from.w, from.h, from.angle]);
  }
  assert.deepEqual(panCrop(DEFAULT_CROP, 500, 500, 1, W, H), { ...DEFAULT_CROP }, 'a full crop has nowhere to go');
});

test('resizeCrop keeps the opposite side, a minimum size, the shape, and stays inside the picture', () => {
  const min = Math.min(W, H) * 0.06, free = normCrop({ w: 0.5, h: 0.5, aspect: 'free' });
  const grown = resizeCrop(free, 1, 0, 300, 0, 1, W, H); // right handle, 300 px to the right
  assert.ok(near(grown.w * W, 1800, 1e-6) && grown.h === 0.5 && near((grown.cx - grown.w / 2) * W, 750, 1e-6), JSON.stringify(grown));
  const tiny = cropPixels(resizeCrop(free, 1, 1, -1e6, -1e6, 1, W, H), W, H);
  assert.ok(near(tiny.W, min, 1e-6) && near(tiny.H, min, 1e-6) && near(tiny.cx - tiny.W / 2, 750, 1e-6) && near(tiny.cy - tiny.H / 2, 1000, 1e-6), JSON.stringify(tiny));
  const fixed = [ // a square, and an upright 9:16 that is also straightened
    [{ ...withAspect(DEFAULT_CROP, '1:1', W, H), w: 0.5, h: 0.375 }, [[1, 1, 200, 0], [1, 0, -400, 0], [0, 1, 0, 300], [-1, -1, -5000, -5000], [1, 1, -1e6, -1e6], [0, 1, 0, -1e6]]],
    [{ ...withAspect(DEFAULT_CROP, '9:16', W, H), w: 0.3, h: 0.4, angle: 15 }, [[1, 1, 200, 0], [-1, 0, 300, 0], [0, -1, 0, -400], [1, 1, 5000, 5000], [1, 1, -1e6, -1e6], [1, 0, -1e6, 0]]],
  ];
  for (const [from, drags] of fixed) for (const [hx, hy, sx, sy] of drags) {
    const r = resizeCrop(from, hx, hy, sx, sy, 1, W, H), a = cropPixels(from, W, H), b = cropPixels(r, W, H), what = `${from.aspect} handle ${hx},${hy} by ${sx},${sy}`;
    assert.ok(near(b.W / b.H, a.W / a.H), `${what}: shape ${b.W} x ${b.H}`);
    assert.ok(cropInside(r, W, H) && b.W >= min - 1e-6 && b.H >= min - 1e-6, `${what}: outside or too small, ${b.W} x ${b.H}`);
    assert.notDeepEqual(r, from, `${what}: nothing moved`);
  }
});

// ---------- core/lrextra.js ----------
const GROUP_IDS = Object.keys(engineDraws());
const draws = (on, more = {}) => ({ ...Object.fromEntries(GROUP_IDS.map((k) => [k, on])), ...more });
const pretend = (d, fn) => { setEngineDraws(d); try { return fn(); } finally { setEngineDraws(); } }; // fn runs with the engine reported as drawing d
// 16 x 16 test picture: red rises to the right, green downwards, blue is mixed
const gradient = () => Uint8ClampedArray.from({ length: 16 * 16 * 4 }, (_, i) => { const x = (i >> 2) % 16, y = i >> 6; return [x * 17, y * 17, (x * 7 + y * 13) % 256, 255][i % 4]; });
const mean = (px, k) => { let s = 0; for (let i = k; i < px.length; i += 4) s += px[i]; return s / (px.length / 4); };
const variance = (px, k = 0) => { const m = mean(px, k); let s = 0; for (let i = k; i < px.length; i += 4) s += (px[i] - m) ** 2; return s / (px.length / 4); };
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const one = (rgb, edit) => [...renderEdit(Uint8ClampedArray.of(...rgb, 255), 1, 1, edit)].slice(0, 3);
const chroma = (c) => Math.max(...c) - Math.min(...c);
const engineLut = (e) => compileLook({ settings: { ...LR_DEFAULTS, ...e.s }, curves: e.curves, look: e.look }).lut;

test('engineDraws answers with booleans and setEngineDraws overrides it', () => {
  const real = engineDraws();
  assert.ok(GROUP_IDS.length > 0 && GROUP_IDS.every((k) => typeof real[k] === 'boolean'), JSON.stringify(real));
  pretend(draws(true), () => assert.deepEqual(engineDraws(), draws(true)));
  pretend(draws(false, { temp: true }), () => assert.deepEqual([engineDraws().temp, engineDraws().tint], [true, false]));
  assert.deepEqual(engineDraws(), real, 'the real answer comes back');
});

test('the neutral edit draws the picture as it is', () => {
  const px = gradient(), out = renderEdit(gradient(), 16, 16, newEdit());
  for (let i = 0; i < px.length; i++) assert.ok(Math.abs(out[i] - px[i]) <= 1, `byte ${i}: ${px[i]} -> ${out[i]}`);
  assert.ok(same(compileEdit(newEdit()).lut, engineLut(newEdit())), 'nothing is worked into the colour table');
});

test('stand-ins: temperature goes warm and cool, tint magenta and green, the colour mix greys one colour only', () => pretend(draws(false), () => {
  const shot = (key, v) => renderEdit(gradient(), 16, 16, withValue(newEdit(), key, v));
  const warmth = (v) => { const p = shot('IncrementalTemperature', v); return mean(p, 0) - mean(p, 2); };
  const green = (v) => { const p = shot('IncrementalTint', v); return mean(p, 1) - (mean(p, 0) + mean(p, 2)) / 2; };
  assert.ok(warmth(50) > warmth(0) + 5 && warmth(-50) < warmth(0) - 5, `warmth ${warmth(-50)} ${warmth(0)} ${warmth(50)}`);
  assert.ok(green(-50) > green(0) + 2 && green(50) < green(0) - 2, `green ${green(-50)} ${green(0)} ${green(50)}`);
  const noRed = withValue(newEdit(), 'SaturationAdjustmentRed', -100), red = [200, 40, 40], aqua = [40, 200, 200];
  assert.ok(chroma(one(red, noRed)) < 20, `red became ${one(red, noRed)}`);
  one(aqua, noRed).forEach((v, k) => assert.ok(Math.abs(v - aqua[k]) <= 2, `aqua became ${one(aqua, noRed)}`));
  const half = chroma(one([200, 80, 40], withValue(newEdit(), 'SaturationAdjustmentOrange', -100))); // a colour halfway between red and orange
  assert.ok(half > 40 && half < 120, `taking the orange out should about halve it: 160 -> ${half}`);
}));

test('a stand-in switches itself off once the engine draws that slider', () => {
  const cases = {
    temp: { IncrementalTemperature: 50 }, tint: { IncrementalTint: 50 }, hue: { HueAdjustmentRed: 60 }, sat: { SaturationAdjustmentRed: -100 }, lum: { LuminanceAdjustmentBlue: 60 },
    split: { SplitToningShadowHue: 240, SplitToningShadowSaturation: 80 }, grade: { ColorGradeMidtoneHue: 120, ColorGradeMidtoneSat: 60 }, dehaze: { Dehaze: 60 },
  };
  for (const [group, values] of Object.entries(cases)) {
    const e = withValues(newEdit(), values);
    pretend(draws(false), () => assert.ok(!same(compileEdit(e).lut, engineLut(e)), `${group}: the stand-in draws nothing`));
    pretend(draws(false, { [group]: true }), () => assert.ok(same(compileEdit(e).lut, engineLut(e)), `${group}: the stand-in still draws`));
  }
  for (const k of ['Texture', 'Clarity2012']) assert.deepEqual([detailPlan({ [k]: 50 }, draws(true)), !!detailPlan({ [k]: 50 }, draws(false))], [null, true], k);
});

test('applyDetail: sharpening steepens an edge, noise reduction calms a flat area, no settings no change', () => {
  const step = () => Uint8ClampedArray.from({ length: 24 * 8 * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i >> 2) % 24 < 12 ? 80 : 170)); // 24 x 8, dark left half, bright right half
  const row = (px) => Array.from({ length: 24 }, (_, x) => px[(4 * 24 + x) * 4]);
  const noise = (colour) => { // 32 x 32 mid grey with +-12 of noise, in the brightness or (colour) in red and blue only
    const r = rng(5), n = () => 128 + Math.round((r() - 0.5) * 24), grey = Array.from({ length: 32 * 32 }, n);
    return Uint8ClampedArray.from({ length: 32 * 32 * 4 }, (_, i) => (i % 4 === 3 ? 255 : !colour ? grey[i >> 2] : i % 4 === 1 ? 128 : n()));
  };
  const untouched = noise();
  assert.ok(applyDetail(untouched, 32, 32, {}) === untouched && same(untouched, noise()), 'no detail settings');
  assert.deepEqual(applyDetail(noise(), 32, 32, { SharpenRadius: 2, SharpenDetail: 80, LuminanceNoiseReductionDetail: 10 }), noise(), 'the sub-sliders alone do nothing');
  const soft = row(applyDetail(step(), 24, 8, { Sharpness: 40 })), sharp = row(applyDetail(step(), 24, 8, { Sharpness: 120 }));
  assert.ok(soft[12] - soft[11] > 90 && sharp[12] - sharp[11] > soft[12] - soft[11] && sharp[11] < 80 && sharp[12] > 170 && sharp[0] === 80 && sharp[23] === 170, `${soft.join(' ')} | ${sharp.join(' ')}`);
  const calm = applyDetail(noise(), 32, 32, { LuminanceSmoothing: 80 }), speckle = applyDetail(noise(true), 32, 32, { ColorNoiseReduction: 80 });
  assert.ok(variance(calm) < variance(noise()) * 0.5 && Math.abs(mean(calm, 0) - mean(noise(), 0)) < 1, `${variance(noise())} -> ${variance(calm)}`);
  assert.ok(variance(speckle, 0) < variance(noise(true), 0) * 0.5 && variance(speckle, 2) < variance(noise(true), 2) * 0.5, 'colour speckle');
  for (const px of [calm, speckle]) for (let i = 3; i < px.length; i += 4) assert.equal(px[i], 255);
});

test('histogramOf counts every pixel once per channel', () => {
  const h = histogramOf(gradient()), red = histogramOf(Uint8ClampedArray.of(255, 0, 0, 255));
  for (const k of ['r', 'g', 'b', 'l']) assert.deepEqual([h[k].length, h[k].reduce((a, b) => a + b, 0)], [256, 256], k);
  assert.deepEqual([red.r[255], red.g[0], red.b[0], red.l[54]], [1, 1, 1, 1]);
  assert.ok(autoTone(histogramOf(gradient().map((v, i) => (i % 4 === 3 ? v : v >> 3))).l).Exposure2012 > 0, 'a dark picture asks for more exposure');
});

test('renderEdit is repeatable, leaves the edit alone and draws the profile', () => {
  const s = { Exposure2012: 0.5, Shadows2012: 30, GrainAmount: 40, PostCropVignetteAmount: -30, Sharpness: 60, IncrementalTemperature: 20, SaturationAdjustmentRed: -30 };
  const e = newEdit({ profile: 'film', crop: { w: 0.5 }, curves: { ToneCurvePV2012: PTS }, s }), key = JSON.stringify(e), px = gradient(), a = renderEdit(px, 16, 16, e);
  assert.ok(a === px && !same(a, gradient()) && a.every((v, i) => i % 4 !== 3 || v === 255), 'drawn in place, changed, alpha kept');
  for (const opt of [{}, { look: compileEdit(e) }]) assert.deepEqual(renderEdit(gradient(), 16, 16, e, opt), a, 'the same again, also with a look compiled beforehand');
  assert.equal(JSON.stringify(e), key);
  assert.ok(chroma(one([200, 40, 90], newEdit({ profile: 'mono' }))) <= 2, 'the black-and-white filter gives grey');
});

// ---------- found while testing the editor by hand (2026-12-22) ----------
test('no slider setting turns bright areas black: the grey ramp never falls', () => {
  const sets = [
    { Exposure2012: 0.9, Contrast2012: 10, Whites2012: 30, Blacks2012: 75 }, { Exposure2012: 5, Whites2012: 100, Contrast2012: 100 },
    { Exposure2012: -5, Blacks2012: -100, Contrast2012: 100 }, { Whites2012: 100, Blacks2012: 100, Contrast2012: -100 }, { Whites2012: -100, Blacks2012: -100, Contrast2012: 55 },
  ];
  for (const s of sets) {
    const look = compileLook({ settings: { ...LR_DEFAULTS, ...s }, curves: {}, look: null }), n = look.n;
    let last = -1;
    for (let i = 0; i < n; i++) { const v = look.lut[(i + i * n + i * n * n) * 3]; assert.ok(v >= last, `${JSON.stringify(s)}: grey ${i} gives ${v} after ${last}`); last = v; }
  }
});

test('resizeCrop: no side under the minimum, a locked corner follows the finger either way, a free corner stops side by side', () => {
  const min = Math.min(W, H) * 0.06, px = (c) => cropPixels(c, W, H);
  const tall = { ...withAspect(DEFAULT_CROP, '9:16', W, H), w: 0.375, h: 0.5 };
  for (const [hx, hy] of [[0, 1], [0, -1], [1, 0], [1, 1]]) {
    const p = px(resizeCrop(tall, hx, hy, -1e6 * (hx || 1), -1e6 * (hy || 1), 1, W, H));
    assert.ok(p.W >= min - 0.01 && p.H >= min - 0.01 && near(p.W / p.H, 9 / 16, 1e-6), `handle ${hx},${hy}: ${p.W} x ${p.H}`);
  }
  const half = normCrop({ w: 0.5, h: 0.5 }); // 原始: the shape is locked
  const byY = px(resizeCrop(half, 1, 1, 0, 400, 1, W, H)), byX = px(resizeCrop(half, 1, 1, 300, 0, 1, W, H));
  assert.ok(near(byY.H, 2400, 0.01) && near(byY.W, 1800, 0.01), `dragging a corner down grows the box: ${byY.W} x ${byY.H}`);
  assert.ok(near(byX.W, 1800, 0.01) && near(byX.H, 2400, 0.01), `and so does dragging it sideways: ${byX.W} x ${byX.H}`);
  const free = { ...normCrop({ cx: 0.7, cy: 0.5, w: 0.5, h: 0.5 }), aspect: 'free' }; // its right side is 150 px from the edge
  const out = resizeCrop(free, 1, 1, 400, 300, 1, W, H), p = px(out);
  assert.ok(cropInside(out, W, H) && near(p.W, 1650, 0.5) && near(p.H, 2300, 0.5), `the right side stops at the edge, the bottom still follows: ${p.W} x ${p.H}`);
});

test('rounding: a nearly straight curve is no curve, turning there and back is the same edit, an empty crop is the whole picture', () => {
  const e = withCurve(newEdit(), 'ToneCurvePV2012', [[0, 0], [128, 128.3], [255, 255]]);
  assert.deepEqual([e.curves, isEdited(e), sameEdit(e, newEdit(e))], [{}, false, true]);
  const c = newEdit({ crop: { cx: 0.3, cy: 0.41, w: 0.37, h: 0.53 } });
  for (const back of [(k) => rotate90(rotate90(k, -1), 1), (k) => flipCrop(flipCrop(k, 'h'), 'h'), (k) => flipCrop(flipCrop(k, 'v'), 'v')]) assert.ok(sameEdit(withCrop(c, back(c.crop)), c));
  assert.deepEqual([normCrop(null), newEdit({ crop: null }).crop], [{ ...DEFAULT_CROP }, { ...DEFAULT_CROP }]);
});

test('a preset leaves 细节 alone unless it sets it, and still counts as that preset', () => {
  const sharp = withValues(newEdit(), { Sharpness: 40, LuminanceSmoothing: 25, Exposure2012: 1 });
  const p = { id: 'p', settings: { Contrast2012: 20 } }, q = { id: 'q', settings: { Contrast2012: 20, Sharpness: 70 } };
  const a = applyPreset(sharp, p), b = applyPreset(sharp, q);
  assert.deepEqual(a.s, { Sharpness: 40, LuminanceSmoothing: 25, Contrast2012: 20 }, 'the colour settings are replaced, the detail ones kept');
  assert.deepEqual(b.s, { LuminanceSmoothing: 25, Contrast2012: 20, Sharpness: 70 });
  assert.equal(matchingPreset(a, [p]), 'p');
  assert.equal(matchingPreset(withValue(a, 'Contrast2012', 21), [p]), null);
});

test('配置文件「数量」: how much of 拍到\'s own filter is laid on', async () => {
  const { applyProfile, profileOf, filterOf, profileKey, prepKey, renderEdit } = await import('../core/lrextra.js');
  const px = () => { const p = new Uint8ClampedArray(4 * 4 * 4); for (let i = 0; i < 16; i++) p.set([200 - i * 9, 90 + i * 5, 40 + i * 11, 255], i * 4); return p; };
  const film = newEdit({ profile: 'film' }), at = (v) => withValue(film, 'ProfileAmount', v);
  assert.equal(valueOf(film, 'ProfileAmount'), 100);
  assert.ok(!('ProfileAmount' in at(100).s) && at(60).s.ProfileAmount === 60, 'kept only when it is not 100');
  const plain = px(), full = applyProfile(px(), 4, 4, film), half = applyProfile(px(), 4, 4, at(50)), none = applyProfile(px(), 4, 4, at(0)), twice = applyProfile(px(), 4, 4, at(200));
  let moved = 0;
  for (let i = 0; i < plain.length; i++) {
    moved += Math.abs(full[i] - plain[i]);
    assert.ok(Math.abs(half[i] - (plain[i] + full[i]) / 2) <= 0.5, 'half way between the photo and the filter');
    assert.equal(twice[i], Math.min(255, Math.max(0, 2 * full[i] - plain[i])), 'twice as far, kept inside 0..255');
  }
  assert.ok(moved > 50, 'the filter does change this picture');
  assert.deepEqual([...none], [...plain]);
  assert.ok(profileOf(at(0)) === null && filterOf(at(0)) === 'film' && profileOf(at(30)) === 'film');
  assert.ok(profileKey(film) !== profileKey(at(99)) && prepKey(film) !== prepKey(at(99)) && profileKey(newEdit()) === '' && prepKey(at(0)) === '', 'the picture is worked out again when 数量 moves');
  assert.deepEqual([...renderEdit(px(), 4, 4, at(0))], [...renderEdit(px(), 4, 4, newEdit())], 'at 0 the finished photo is the one without a filter');
  // another filter starts at 100 again; a preset takes the 数量 away; it is copied with 配置文件 and never written to .xmp
  assert.ok(!('ProfileAmount' in withProfile(at(40), 'warm').s) && !('ProfileAmount' in applyPreset(at(40), { id: 'film', profile: 'film' }).s));
  assert.equal(pasteSettings(newEdit(), copySettings(at(40), ['profile'])).s.ProfileAmount, 40);
  assert.ok(groupEdited(at(40), 'profile') && !groupEdited(resetGroup(at(40), 'profile'), 'profile') && !toXmp(at(40)).includes('ProfileAmount'));
});
