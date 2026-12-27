import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newEdit, applyPreset, presetAt, presetOn, matchingPreset, PRESET_AMOUNT, editKey, withValue } from '../core/lredit.js';
import { renderEdit } from '../core/lrextra.js';
import { wbToNeutral, neutralOf, autoWb } from '../core/lrwbpick.js';

const drawn = (rgb, s) => { const px = new Uint8ClampedArray([...rgb, 255]); renderEdit(px, 1, 1, newEdit({ s })); return [px[0], px[1], px[2]]; };
const spread = (c) => Math.max(...c) - Math.min(...c);

// ---------- 白平衡: 吸管 and 自动 ----------
test('吸管: the colour under the finger is drawn grey, whatever its tint', () => {
  for (const c of [[150, 140, 120], [120, 140, 170], [200, 180, 190], [90, 110, 90], [40, 30, 25]]) {
    const wb = wbToNeutral(c);
    assert.ok(wb, `an answer for ${c}`);
    assert.ok(Number.isInteger(wb.IncrementalTemperature) && Number.isInteger(wb.IncrementalTint), 'whole slider steps');
    assert.ok(Math.abs(wb.IncrementalTemperature) <= 100 && Math.abs(wb.IncrementalTint) <= 100, 'inside the sliders');
    assert.ok(spread(drawn(c, wb)) <= 3, `${c} drawn ${drawn(c, wb)} with ${JSON.stringify(wb)}`);
    assert.ok(spread(drawn(c, wb)) < spread(drawn(c, {})), 'less tint than before');
  }
});
test('吸管: a warm colour is cooled and a cold one warmed; grey needs nothing; black and burnt-out white give no answer', () => {
  assert.ok(wbToNeutral([170, 150, 120]).IncrementalTemperature < 0, 'too warm → 色温 down');
  assert.ok(wbToNeutral([120, 150, 175]).IncrementalTemperature > 0, 'too cold → 色温 up');
  assert.ok(wbToNeutral([150, 130, 150]).IncrementalTint < 0, 'too magenta → 色调 towards green');
  assert.deepEqual(wbToNeutral([128, 128, 128]), { IncrementalTemperature: 0, IncrementalTint: 0 });
  assert.equal(wbToNeutral([4, 4, 4]), null);
  assert.equal(wbToNeutral([255, 255, 253]), null);
});
test('吸管: a strong tint is taken as far as the sliders go, and never past them', () => {
  const wb = wbToNeutral([230, 110, 40]);
  assert.ok(wb.IncrementalTemperature >= -100 && wb.IncrementalTemperature < -60, JSON.stringify(wb));
  assert.ok(spread(drawn([230, 110, 40], wb)) < spread([230, 110, 40]) / 2);
});
function picture(cast) { // greys from dark to light, a white card, a few strong colours
  const px = new Uint8ClampedArray(4 * 600);
  for (let i = 0; i < 600; i++) {
    const g = 50 + (i % 30) * 6, c = i % 9 === 0 ? [210, 40, 30] : i % 11 === 0 ? [30, 60, 200] : i % 13 === 0 ? [236, 236, 236] : [g, g, g];
    px.set([Math.min(255, c[0] * cast[0]), Math.min(255, c[1] * cast[1]), Math.min(255, c[2] * cast[2]), 255], i * 4);
  }
  return px;
}
test('自动白平衡: a tinted picture is pulled back towards grey, an untinted one is left alone, nothing to go by gives null', () => {
  const warm = picture([1.1, 1, 0.8]), wb = autoWb(warm);
  assert.ok(wb.IncrementalTemperature < -5, JSON.stringify(wb));
  const grey = neutralOf(warm);
  assert.ok(grey[0] > grey[1] && grey[1] > grey[2], `the picture's own tint: ${grey}`);
  assert.ok(spread(drawn(grey, wb)) < spread(grey), 'less tint afterwards');
  const cold = autoWb(picture([0.85, 1, 1.12]));
  assert.ok(cold.IncrementalTemperature > 5, JSON.stringify(cold));
  const none = autoWb(picture([1, 1, 1]));
  assert.ok(Math.abs(none.IncrementalTemperature) <= 2 && Math.abs(none.IncrementalTint) <= 2, JSON.stringify(none));
  assert.equal(autoWb(new Uint8ClampedArray(4 * 50)), null, 'a black picture');
  assert.equal(neutralOf(new Uint8ClampedArray(4 * 50).fill(255)), null, 'a burnt-out picture');
});

// ---------- 预设的「数量」 ----------
const P = { id: 'p1', settings: { Exposure2012: 0.5, Contrast2012: 40, Saturation: -30, SplitToningShadowHue: 220, SplitToningShadowSaturation: 20, SharpenRadius: 1.4, Sharpness: 40, HueAdjustmentRed: 10 }, curves: { ToneCurvePV2012: [[0, 20], [128, 140], [255, 235]] }, look: { name: 'L', amount: 0.6 } };
const FILTER = { id: 'film', profile: 'film' };
test('数量: 100 is the preset itself, 0 takes its strength away, 200 doubles it; what is not a strength stays', () => {
  assert.equal(presetAt(P, 100), P);
  const half = presetAt(P, 50), twice = presetAt(P, 200), none = presetAt(P, 0);
  assert.deepEqual([half.settings.Exposure2012, half.settings.Contrast2012, half.settings.Saturation, half.settings.SplitToningShadowSaturation, half.settings.Sharpness, half.settings.HueAdjustmentRed], [0.25, 20, -15, 10, 20, 5]);
  assert.deepEqual([twice.settings.Exposure2012, twice.settings.Contrast2012, twice.settings.Saturation], [1, 80, -60]);
  assert.deepEqual([none.settings.Exposure2012, none.settings.Contrast2012, none.settings.Saturation], [0, 0, 0]);
  for (const at of [half, twice, none]) assert.deepEqual([at.settings.SplitToningShadowHue, at.settings.SharpenRadius], [220, 1.4], 'a hue and a radius are not strengths');
  assert.deepEqual(half.curves.ToneCurvePV2012, [[0, 10], [128, 134], [255, 245]]);
  assert.deepEqual(none.curves.ToneCurvePV2012, [[0, 0], [128, 128], [255, 255]]);
  assert.deepEqual(twice.curves.ToneCurvePV2012, [[0, 40], [128, 152], [255, 215]]);
  assert.ok(Math.abs(half.look.amount - 0.3) < 1e-9 && Math.abs(twice.look.amount - 1.2) < 1e-9);
  assert.equal(presetAt(FILTER, 50), FILTER, '拍到\'s own filters have no 数量');
});
test('数量 stays inside the sliders and the model', () => {
  const big = presetAt({ id: 'b', settings: { Exposure2012: 4, Contrast2012: 80, Sharpness: 100 }, look: { name: 'L', amount: 1.5 } }, 200);
  assert.deepEqual([big.settings.Exposure2012, big.settings.Contrast2012, big.settings.Sharpness, big.look.amount], [5, 100, 150, 2]);
  assert.deepEqual(presetAt(P, 500).settings, presetAt(P, PRESET_AMOUNT.max).settings);
  assert.deepEqual(presetAt(P, -20).settings, presetAt(P, 0).settings);
  assert.deepEqual(newEdit({ pre: { id: 'x' } }).pre, undefined, 'a note without a number is dropped');
});
test('presetOn: the preset and its 数量 are found again, also at 0, until a colour setting is changed by hand', () => {
  const list = [{ id: 'natural', profile: 'natural' }, FILTER, P];
  const photo = newEdit({ crop: { w: 0.5, h: 0.5 }, masks: [{ type: 'radial' }] });
  assert.equal(presetOn(photo, list).id, 'natural');
  for (const amount of [100, 150, 37, 0, 200]) {
    const e = applyPreset(photo, P, amount);
    assert.deepEqual(presetOn(e, list), { id: 'p1', amount }, `at ${amount}`);
    assert.deepEqual(presetOn(newEdit(JSON.parse(JSON.stringify(e))), list), { id: 'p1', amount }, `at ${amount}, after being stored`);
    assert.deepEqual([e.crop.w, e.masks.length], [0.5, 1], 'the crop and the masks stay');
  }
  assert.equal(applyPreset(photo, P, 100).pre, undefined, 'nothing to note at 100');
  assert.equal(matchingPreset(applyPreset(photo, P, 150), list), null, 'not the preset as it was made');
  const e = applyPreset(photo, P, 150);
  assert.equal(editKey(e), editKey(newEdit({ ...e, pre: null })), 'the note changes no pixel');
  assert.equal(presetOn(withValue(e, 'Vibrance', 12), list), null, 'changed by hand');
  assert.deepEqual(presetOn(withValue(e, 'Sharpness', 5), list), { id: 'p1', amount: 150 }, '细节 belongs to the photo');
  assert.deepEqual(presetOn(applyPreset(e, FILTER), list), { id: 'film', amount: 100 }, 'another preset takes its place');
  assert.equal(presetOn(e, [FILTER]), null, 'the preset was deleted');
});
