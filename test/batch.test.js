// 批量 (core/batch.js): what each photo's edit becomes, which photos the worker can make, and what is said.
import test from 'node:test';
import assert from 'node:assert/strict';
import { batchEdit, plainEdit, sortOut, leftOut, batchSaid } from '../core/batch.js';
import { newEdit, applyPreset, copySettings, copyGroups, lockCrop, valueOf, sameEdit, withCrop, COPY_GROUPS } from '../core/lredit.js';
import { DEFAULT_CROP } from '../core/lrgeom.js';
import { warpOf, cropShowsPhoto } from '../core/lrwarp.js';
import { presetOp, filterEdit } from '../core/lrtune.js';
import { addLook, removeLook } from '../core/color.js';

const crop = { ...DEFAULT_CROP, cx: 0.4, w: 0.5, h: 0.5, aspect: 'free' };
const spot = [{ id: 'a', x: 0.5, y: 0.5, r: 0.05 }];

test('a filter on a photo is what tapping it in the editor makes; what belongs to the photo stays', () => {
  const own = newEdit({ s: { Exposure2012: 1, Texture: 20 }, crop, spots: spot });
  const to = batchEdit(own, { filter: 'mono' });
  assert.ok(sameEdit(to, applyPreset(own, presetOp('mono'))));
  assert.equal(to.profile, 'mono');
  assert.deepEqual([to.crop.w, to.spots.length, valueOf(to, 'Exposure2012')], [0.5, 1, 0]);
  assert.equal(batchEdit(own, null), own, 'nothing chosen changes nothing');
  assert.equal(batchEdit(own, { edit: to }), to, '撤销 gives this very edit');
});

test('数量: a setting for a filter of 拍到, the strength of a LUT, the sliders of a preset', () => {
  const bare = newEdit();
  assert.equal(valueOf(batchEdit(bare, { filter: 'mono', amount: 40 }), 'ProfileAmount'), 40);
  assert.ok(!('ProfileAmount' in batchEdit(bare, { filter: 'mono', amount: 100 }).s), '100 is not written down');
  addLook('t-lut', { name: 'T', lut: true, settings: {}, curves: {}, look: { name: 'T', amount: 1 } });
  addLook('t-pre', { name: 'P', settings: { Exposure2012: 1, Contrast2012: 40 }, curves: {}, look: null });
  try {
    assert.equal(batchEdit(bare, { filter: 't-lut', amount: 50 }).look.amount, 0.5);
    const half = batchEdit(bare, { filter: 't-pre', amount: 50 });
    assert.deepEqual([valueOf(half, 'Exposure2012'), valueOf(half, 'Contrast2012'), half.pre], [0.5, 20, { id: 't-pre', amount: 50 }], 'and the editor can go on from there');
    assert.ok(sameEdit(batchEdit(bare, { filter: 't-pre' }), filterEdit('t-pre')));
  } finally { removeLook('t-lut'); removeLook('t-pre'); }
  assert.ok(sameEdit(batchEdit(newEdit({ s: { Exposure2012: 1 }, profile: 'mono' }), { filter: 'natural' }), bare), '原色 takes all colours off');
});

test('粘贴设置 replaces the copied groups and no others', () => {
  const from = newEdit({ s: { Exposure2012: 0.7, Texture: 30 }, crop, profile: 'mono' });
  const clip = copySettings(from, ['light']), own = newEdit({ s: { Vibrance: 25, Exposure2012: -1 }, spots: spot });
  const to = batchEdit(own, { clip });
  assert.deepEqual([valueOf(to, 'Exposure2012'), valueOf(to, 'Vibrance'), to.spots.length, to.profile, to.crop.w], [0.7, 25, 1, 'natural', 1]);
  assert.deepEqual(copyGroups(clip), [COPY_GROUPS.find((g) => g.id === 'light').name]);
  assert.deepEqual([copyGroups(null), copyGroups({})], [[], []]);
});

test('the worker makes crops, colours and masks; what the page has to draw it is not given', () => {
  const words = [{ id: 't', words: '拍到', x: 0.5, y: 0.5 }];
  for (const e of [{}, { crop }, { s: { Texture: 40, Exposure2012: 1, CropConstrainToWarp: 1 } }, { profile: 'mono' }]) assert.equal(plainEdit(newEdit(e)), true, JSON.stringify(e));
  for (const e of [{ spots: spot }, { texts: words }, { frame: { type: 'even' } }, { s: { PerspectiveVertical: 10 } }, { s: { LensManualDistortionAmount: 5 } }, { s: { AutoLateralCA: 1 } }]) assert.equal(plainEdit(newEdit(e)), false, JSON.stringify(e));
});

test('锁定裁剪 holds for each photo in its own shape', () => {
  const tilt = { PerspectiveVertical: 40, CropConstrainToWarp: 1 };
  for (const [w, h] of [[1200, 1600], [1600, 900]]) {
    const from = newEdit(), to = lockCrop(from, newEdit({ s: tilt }), w, h), wp = warpOf(to, w, h);
    assert.ok(to.crop.w < 1 && cropShowsPhoto(to.crop, w, h, wp), `${w} × ${h} shows none of the white`);
    assert.equal(lockCrop(to, to, w, h), to, 'and is left alone when nothing changed');
  }
  const free = newEdit({ s: { PerspectiveVertical: 40 } });
  assert.equal(lockCrop(newEdit(), free, 1200, 1600), free, 'not without 锁定裁剪');
  const small = withCrop(newEdit({ s: tilt }), { ...DEFAULT_CROP, w: 0.3, h: 0.3 });
  assert.equal(lockCrop(newEdit({ s: tilt }), small, 1200, 1600).crop.w, 0.3, 'a crop that shows no white stays');
});

test('what cannot be changed is counted and named', () => {
  const photo = { type: 'photo', raw: {} }, old = { type: 'photo' }, video = { type: 'video', raw: {} }, s = sortOut([photo, video, old, photo, video]);
  assert.deepEqual([s.photos.length, s.videos, s.old], [2, 2, 1]);
  assert.equal(leftOut(s), '2 段视频和 1 张没有原片的旧照片不会变');
  assert.equal(leftOut(sortOut([video])), '1 段视频不会变');
  assert.equal(leftOut(sortOut([photo])), '');
});

test('what is said at the end', () => {
  const said = '已给 {n} 张照片套上「黑白」';
  assert.equal(batchSaid(said, { all: 4, done: 4 }), '已给 4 张照片套上「黑白」');
  assert.equal(batchSaid(said, { all: 4, done: 3, bad: 1 }), '已给 3 张照片套上「黑白」，另有 1 张打不开');
  assert.equal(batchSaid(said, { all: 2, done: 0, bad: 2 }), '一张都没做成：2 张打不开');
  assert.equal(batchSaid(said, { all: 9, done: 4 }), '停下了：9 张里做好了 4 张');
  assert.equal(batchSaid(said, { all: 9, done: 4, full: true }), '手机空间不够了：9 张里做好了 4 张');
});
