// 视频修图 (core/lrvideo.js): what of an edit a video can show, and 剪辑 (the kept part of a clip).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  videoEdit, videoEdited, trimRange, clipSeconds, moveTrim, timeText, MIN_CLIP, VIDEO_TOOLS, VIDEO_TABS, VIDEO_OFF,
  clipEdited, clipExported, clipRestored, recordedSeconds, videoSize, WIDTH_STEP,
} from '../core/lrvideo.js';
import {
  newEdit, withValue, withTrim, withProfile, withCrop, editKey, sameEdit, isEdited, groupEdited, resetGroup, resetAdjustments, resetAll,
  copySettings, pasteSettings, COPY_GROUPS, GROUPS, applyPreset, presetOn, cleanTrim, toXmp, EditHistory,
} from '../core/lredit.js';
import { prepKey } from '../core/lrextra.js';
import { blurKey } from '../core/lrblur.js';

const SHAPE = { w: 2, h: 2, rle: 'AAQ=' };

test('a video keeps the colour of an edit and drops what cannot be drawn for every frame', () => {
  const full = newEdit({
    profile: 'film', s: { Exposure2012: 0.6, Saturation: 12, Dehaze: 20, Texture: 40, Clarity2012: -30, GrainAmount: 25, PostCropVignetteAmount: -20, Sharpness: 80, DefringePurpleAmount: 6, PerspectiveVertical: 15, ProfileAmount: 150 },
    curves: { ToneCurvePV2012: [[0, 0], [128, 140], [255, 255]] }, look: { name: 'Adobe Color', amount: 1 },
    crop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5, rot: 0, angle: 3, flipH: false, flipV: false },
    masks: [{ id: 'm1', type: 'radial', cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.2, s: { Exposure2012: 1 } }],
    spots: [{ x: 0.2, y: 0.2, r: 0.05 }], blur: { amount: 40, g: SHAPE }, trim: { from: 1, to: 4 },
    texts: [{ id: 't1', words: '你好' }], frame: { type: 'even' },
  });
  const v = videoEdit(full);
  assert.deepEqual(v.s, { Exposure2012: 0.6, Saturation: 12, Dehaze: 20, GrainAmount: 25, PostCropVignetteAmount: -20 });
  for (const k of VIDEO_OFF) assert.equal(k in v.s, false);
  assert.equal(v.profile, 'natural');
  assert.deepEqual(v.look, { name: 'Adobe Color', amount: 1 });
  assert.deepEqual(v.curves, full.curves);
  assert.deepEqual(v.trim, { from: 1, to: 4 });
  assert.equal(v.masks.length + v.spots.length + v.portrait.length, 0);
  assert.equal(v.blur, undefined);
  assert.equal(v.texts, undefined);
  assert.equal(v.frame, undefined);
  assert.equal(groupEdited(v, 'crop'), false);
  // nothing left that has to be worked out on the processor for each frame
  assert.equal(prepKey(v), '');
  assert.equal(blurKey(v), '');
  // an edit a video can show as it is comes back as the same object
  assert.equal(videoEdit(v), v);
  const plain = withValue(newEdit(), 'Contrast2012', 20);
  assert.equal(videoEdit(plain), plain);
});

test('only what a video can show counts as an edit of the clip', () => {
  assert.equal(videoEdited(newEdit()), false);
  assert.equal(videoEdited(newEdit({ profile: 'film' })), false);
  assert.equal(videoEdited(withValue(newEdit(), 'Sharpness', 90)), false);
  assert.equal(videoEdited(withValue(newEdit(), 'Texture', 30)), false);
  assert.equal(videoEdited(withValue(newEdit(), 'Exposure2012', 0.3)), true);
  assert.equal(videoEdited(withTrim(newEdit(), { from: 0, to: 3 })), true);
  assert.deepEqual(VIDEO_TOOLS, ['presets', 'trim', 'edit']);
  for (const id of VIDEO_TABS) assert.ok(GROUPS.some((g) => g.id === id));
});

test('剪辑 is part of the edit: kept in its text, by 撤销, by presets and by pasted settings, never copied', () => {
  const e = withTrim(withValue(newEdit(), 'Exposure2012', 0.4), { from: 1.234, to: 5.678 });
  assert.deepEqual(e.trim, { from: 1.23, to: 5.68 });
  assert.notEqual(editKey(e), editKey(withTrim(e, null)));
  assert.notEqual(editKey(e), editKey(withTrim(e, { from: 1.23, to: 5 })));
  assert.equal(sameEdit(e, newEdit(JSON.parse(JSON.stringify(e)))), true); // survives being stored with the item
  assert.equal(groupEdited(e, 'trim'), true);
  assert.equal(isEdited(withTrim(newEdit(), { from: 0, to: 2 })), true);
  // 撤销 / 重做
  const h = new EditHistory(newEdit());
  h.push(e, '剪辑');
  assert.equal(h.undo().edit.trim, undefined);
  assert.deepEqual(h.redo().edit.trim, { from: 1.23, to: 5.68 });
  // a preset changes the colours, not the cut
  const preset = { id: 'p1', settings: { Contrast2012: 30 } };
  const on = applyPreset(e, preset);
  assert.deepEqual(on.trim, e.trim);
  assert.equal(presetOn(on, [preset])?.id, 'p1'); // and is still recognised as that preset
  // pasting another photo's settings leaves this clip's cut alone; a copy never carries one
  assert.equal(COPY_GROUPS.some((g) => g.id === 'trim'), false);
  const clip = copySettings(withTrim(withValue(newEdit(), 'Saturation', 25), { from: 2, to: 3 }), COPY_GROUPS.map((g) => g.id));
  assert.equal('trim' in clip, false);
  const pasted = pasteSettings(e, clip);
  assert.deepEqual(pasted.trim, e.trim);
  assert.equal(pasted.s.Saturation, 25);
  // 复位
  assert.deepEqual(resetAdjustments(e).trim, e.trim);
  assert.deepEqual(resetAdjustments(e).s, {});
  assert.equal(resetGroup(e, 'trim').trim, undefined);
  assert.equal(resetGroup(e, 'light').trim.from, 1.23);
  assert.equal(resetAll().trim, undefined);
  // other changes keep it, a preset file never gets it
  assert.deepEqual(withValue(e, 'Shadows2012', 10).trim, e.trim);
  assert.deepEqual(withProfile(e, 'film').trim, e.trim);
  assert.deepEqual(withCrop(e, { ...e.crop, rot: 1 }).trim, e.trim);
  assert.equal(/trim/i.test(toXmp(e, 'x')), false);
});

test('a 剪辑 that makes no sense is no 剪辑', () => {
  for (const t of [null, undefined, {}, { from: 2, to: 2 }, { from: 3, to: 1 }, { from: -1, to: 4 }, { from: 'a', to: 3 }, { from: 0, to: Infinity }, { from: 1.001, to: 1.004 }]) {
    assert.equal(cleanTrim(t), null);
    assert.equal(newEdit({ trim: t }).trim, undefined);
  }
  assert.deepEqual(cleanTrim({ from: '1.5', to: 4 }), { from: 1.5, to: 4 });
});

test('the kept part is always inside the clip and never shorter than the shortest piece', () => {
  assert.deepEqual(trimRange(newEdit(), 12.4), [0, 12.4]);
  assert.deepEqual(trimRange(withTrim(newEdit(), { from: 2, to: 9 }), 12.4), [2, 9]);
  // stored for a longer clip than this one turns out to be
  assert.deepEqual(trimRange(withTrim(newEdit(), { from: 2, to: 30 }), 12.4), [2, 12.4]);
  assert.deepEqual(trimRange(withTrim(newEdit(), { from: 20, to: 30 }), 12.4), [12.4 - MIN_CLIP, 12.4]);
  // a clip shorter than the shortest piece is kept whole
  assert.deepEqual(trimRange(withTrim(newEdit(), { from: 0.1, to: 0.2 }), 0.3), [0, 0.3]);
  assert.deepEqual(trimRange(newEdit(), NaN), [0, 0]);
  assert.equal(clipSeconds(withTrim(newEdit(), { from: 2, to: 9 }), 12.4), 7);
  assert.equal(clipSeconds(newEdit(), 12.4), 12.4);
});

test('moving one end leaves the other, stops before the piece gets too short, and both ends back means no 剪辑', () => {
  const d = 10;
  let e = moveTrim(newEdit(), d, 'from', 2.5);
  assert.deepEqual(e.trim, { from: 2.5, to: 10 });
  e = moveTrim(e, d, 'to', 7);
  assert.deepEqual(e.trim, { from: 2.5, to: 7 });
  // the start cannot pass the end, the end cannot pass the start
  assert.deepEqual(moveTrim(e, d, 'from', 9).trim, { from: 7 - MIN_CLIP, to: 7 });
  assert.deepEqual(moveTrim(e, d, 'to', 0).trim, { from: 2.5, to: 2.5 + MIN_CLIP });
  // outside the clip
  assert.deepEqual(moveTrim(e, d, 'from', -3).trim, { from: 0, to: 7 });
  assert.deepEqual(moveTrim(e, d, 'to', 99).trim, { from: 2.5, to: 10 });
  // both ends at the ends of the clip again: the whole clip, and nothing is left of the edit
  const whole = moveTrim(moveTrim(e, d, 'from', 0), d, 'to', 10);
  assert.equal(whole.trim, undefined);
  assert.equal(isEdited(whole), false);
  // a clip whose length is not a round number still gets back to "whole"
  assert.equal(moveTrim(moveTrim(newEdit(), 7.3349, 'to', 5), 7.3349, 'to', 7.3349).trim, undefined);
  // the colours of the edit are not touched
  assert.equal(moveTrim(withValue(newEdit(), 'Exposure2012', 1), d, 'to', 4).s.Exposure2012, 1);
});

test('times read like a player\'s', () => {
  assert.equal(timeText(0), '0:00');
  assert.equal(timeText(7.9), '0:07');
  assert.equal(timeText(59.999999), '0:59');
  assert.equal(timeText(60), '1:00');
  assert.equal(timeText(723), '12:03');
  assert.equal(timeText(7.36, true), '0:07.3');
  assert.equal(timeText(69.96, true), '1:09.9');
  assert.equal(timeText(0.3, true), '0:00.3'); // not 0:00.2
  assert.equal(timeText(-4), '0:00');
  assert.equal(timeText(NaN), '0:00');
});

test('the album\'s item: an edit shortens what it shows, an export sits in front of the recording, no edit puts the recording back', () => {
  const recording = { size: 1 }, exported = { size: 2 }, again = { size: 3 };
  const item = { id: 4, type: 'video', blob: recording, mime: 'video/mp4', name: 'paidao-2026-12-23T10-00-00.mp4', seconds: 12.44, flag: 'pick' };
  assert.equal(recordedSeconds(item), 12.44);
  const edit = withTrim(withValue(newEdit(), 'Exposure2012', 0.5), { from: 2, to: 9.26 });
  clipEdited(item, edit, 12.44);
  assert.equal(item.seconds, 7.3);
  assert.equal(item.blob, recording); // nothing but numbers so far
  assert.equal('raw' in item, false);
  assert.equal(recordedSeconds(item), 12.44);
  clipEdited(item, withTrim(edit, { from: 2, to: 5 }), 12.44); // the recording's own facts are noted once
  assert.deepEqual(item.clip, { seconds: 12.44, mime: 'video/mp4', name: 'paidao-2026-12-23T10-00-00.mp4' });
  assert.equal(item.seconds, 3);
  // exported on a browser that records another kind of file
  clipExported(item, { blob: exported, mime: 'video/webm' });
  assert.deepEqual([item.blob, item.raw, item.mime, item.name], [exported, recording, 'video/webm', 'paidao-2026-12-23T10-00-00.webm']);
  // a second export replaces the first, never the recording
  clipExported(item, { blob: again, mime: 'video/mp4' });
  assert.deepEqual([item.blob, item.raw, item.mime, item.name], [again, recording, 'video/mp4', 'paidao-2026-12-23T10-00-00.mp4']);
  // the edit is taken off again
  clipRestored(item);
  assert.deepEqual(item, { id: 4, type: 'video', blob: recording, mime: 'video/mp4', name: 'paidao-2026-12-23T10-00-00.mp4', seconds: 12.44, flag: 'pick' });
  // exported without ever having been left (no clipEdited before)
  const b = { blob: recording, mime: 'video/webm', name: 'a.webm', seconds: 4 };
  clipExported(b, { blob: exported, mime: 'video/webm' });
  assert.deepEqual([b.blob, b.raw, b.name, b.clip.seconds], [exported, recording, 'a.webm', 4]);
  assert.deepEqual(clipRestored(b), { blob: recording, mime: 'video/webm', name: 'a.webm', seconds: 4 });
  assert.deepEqual(clipRestored({ blob: recording, seconds: 4 }), { blob: recording, seconds: 4 }); // nothing to put back
  assert.equal(recordedSeconds(null), 0);
});

test('a video is drawn at a width the graphics card reads back quickly', () => {
  // already such a width: its own size
  assert.deepEqual(videoSize(1280, 720), { w: 1280, h: 720 });
  assert.deepEqual(videoSize(1920, 1080), { w: 1920, h: 1080 });
  assert.deepEqual(videoSize(640, 480), { w: 640, h: 480 });
  // upright recordings: the nearest such width, the height with it (even)
  assert.deepEqual(videoSize(1440, 1920), { w: 1408, h: 1878 });
  assert.deepEqual(videoSize(1080, 1920), { w: 1024, h: 1820 });
  assert.deepEqual(videoSize(720, 1280), { w: 768, h: 1366 }); // a little larger rather than a ninth smaller
  assert.deepEqual(videoSize(480, 640), { w: 512, h: 682 });
  // larger than the editor draws: as a photo would be, then the width
  assert.deepEqual(videoSize(3840, 2160), { w: 2048, h: 1152 });
  assert.deepEqual(videoSize(2160, 3840), { w: 1152, h: 2048 });
  assert.deepEqual(videoSize(1500, 2048), { w: 1408, h: 1922 }); // 1536 would be 2097 long
  assert.deepEqual(videoSize(4000, 3000, 1024), { w: 1024, h: 768 });
  // the camera's viewfinder (core/lens.js makes it 1280 long): 3:4, 9:16, 1:1, a tall screen's 全屏
  assert.deepEqual(videoSize(960, 1280, Infinity), { w: 1024, h: 1366 });
  assert.deepEqual(videoSize(720, 1280, Infinity), { w: 768, h: 1366 });
  assert.deepEqual(videoSize(1280, 1280, Infinity), { w: 1280, h: 1280 });
  assert.deepEqual(videoSize(592, 1280, Infinity), { w: 640, h: 1384 });
  // very small ones are at least one step wide
  assert.deepEqual(videoSize(40, 100), { w: 128, h: 320 });
  for (const [w, h] of [[1440, 1920], [1080, 1920], [720, 1280], [886, 1920], [1920, 886], [360, 640], [1079, 1919], [2048, 2048], [3000, 4000]]) {
    const s = videoSize(w, h);
    assert.equal(s.w % WIDTH_STEP, 0, `${w}×${h}`);
    assert.equal(s.h % 2, 0, `${w}×${h}`);
    assert.ok(Math.max(s.w, s.h) <= 2048 + 1, `${w}×${h} → ${s.w}×${s.h}`);
    assert.ok(Math.abs(s.w / s.h - w / h) < 0.004 * (w / h) + 0.002, `${w}×${h} keeps its shape (${s.w}×${s.h})`);
    assert.ok(s.w / w < 1.13 && (Math.max(w, h) > 2048 || s.w / w > 0.87 || w < 512), `${w}×${h} → ${s.w} wide`);
  }
});
