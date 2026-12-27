// 文字 (core/lrtype.js), 边框 (core/lrframe.js) and 拼图 (core/collage.js): the arithmetic, and how an edit carries them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanTexts, newText, textWith, layoutText, letterPx, sizeOf, drawTexts, isLight, MAX_TEXTS, MAX_LETTERS } from '../core/lrtype.js';
import { cleanFrame, frameLayout, frameScale, drawFrame, FRAMES, FRAME_AREA, MAX_CAPTION } from '../core/lrframe.js';
import { COLLAGE_MIN, COLLAGE_MAX, layoutsFor, newCollage, collageLayout, cellSource, moveSpot, cleanSpot, cellAt } from '../core/collage.js';
import { newEdit, editKey, sameEdit, isEdited, withTexts, withFrame, applyPreset, matchingPreset, copySettings, pasteSettings, resetAll, resetAdjustments, COPY_GROUPS, COPY_DEFAULT } from '../core/lredit.js';

const measure = (px) => (s) => [...s].reduce((a, c) => a + (c.charCodeAt(0) > 255 ? 1 : 0.5) * px, 0);
const T = (words, more) => newText([], words, more);

test('texts are tidied: empty ones dropped, numbers kept in range, ids their own', () => {
  assert.deepEqual(cleanTexts([null, { id: 'a', words: '  \n ' }, 3]), []);
  const t = T(' 你好  世界 \r\n第二行\n\n', { size: 900, x: -3, turn: 'x', font: 'nope', colour: 'red' });
  assert.deepEqual([t.words, t.size, t.x, t.turn, t.font, t.colour, t.align], [' 你好 世界 \n第二行', 100, 0, 0, 'serif', '#ffffff', 'center']);
  assert.equal([...T('好'.repeat(500)).words].length, MAX_LETTERS);
  assert.equal(newText([t], 'b').id, 't2');
  assert.equal(cleanTexts(Array.from({ length: 30 }, (_, i) => ({ id: `${i}`, words: 'x' }))).length, MAX_TEXTS);
  assert.ok(cleanTexts([t])[0] === t && textWith(t, { bold: true }).bold);
});

test('size and letter height lead back to each other', () => {
  for (const s of [1, 10, 30, 77, 100]) assert.ok(Math.abs(sizeOf(letterPx(s, 1080), 1080) - s) < 1e-6);
  assert.ok(letterPx(30, 2000) === 2 * letterPx(30, 1000), 'the same share of any picture');
});

test('lines are set left, in the middle or right; 字距 spreads them', () => {
  const at = (align, gap = 0) => layoutText(T('你好世界\n好', { align, gap }), 10, measure(10));
  const [l, c, r] = ['left', 'center', 'right'].map((a) => at(a).bits[1].x);
  assert.deepEqual([l, c, r], [-15, 0, 15]);
  assert.deepEqual([at('left').w, at('left').h, at('left').bits.length], [40, 27, 2]);
  const wide = at('left', 50);
  assert.deepEqual([wide.w, wide.bits.length], [55, 5]);
});

test('竖排: columns from right to left, brackets on their side, everything inside its box', () => {
  const l = layoutText(T('「春天」\n来了。', { upright: true }), 10, measure(10));
  assert.ok(l.bits[0].x > l.bits.at(-2).x && l.bits[0].turn && !l.bits[1].turn && l.bits[1].y > l.bits[0].y);
  for (const b of l.bits) assert.ok(Math.abs(b.x) <= l.w / 2 + 2 && Math.abs(b.y) <= l.h / 2 + 5, JSON.stringify(b));
});

test('what is behind or around a text is the opposite of its colour', () => {
  assert.ok(isLight('#ffffff') && isLight('#f2c94c') && !isLight('#161514') && !isLight('#c23b2b'));
  const calls = [], ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : k === 'measureText' ? (s) => ({ width: s.length * 10 }) : (...a) => calls.push([k, ...a, o.fillStyle])), set: (o, k, v) => { o[k] = v; return true; } });
  drawTexts(ctx, [T('a', { style: 'plate', x: 0.25, y: 0.75 })], 400, 200);
  assert.deepEqual(calls.find((c) => c[0] === 'translate').slice(1, 3), [100, 150]);
  assert.equal(calls.find((c) => c[0] === 'fillRect').at(-1), '#161514'); assert.equal(calls.find((c) => c[0] === 'fillText').at(-1), '#ffffff');
});

test('borders: the photo is never made smaller, sits inside, and the shapes are right', () => {
  assert.deepEqual(frameLayout(null, 300, 200), { W: 300, H: 200, x: 0, y: 0, foot: 0 });
  assert.equal(cleanFrame({ type: 'nope' }), null);
  for (const type of FRAMES.map((f) => f.id)) for (const size of [0, 30, 100]) for (const [w, h] of [[4000, 3000], [3000, 4000], [2000, 2000], [4096, 1000]]) {
    const l = frameLayout(cleanFrame({ type, size }), w, h);
    assert.ok(l.x >= 0 && l.y >= 0 && l.x + w <= l.W && l.y + h + l.foot === l.H && Math.abs(l.W - w - 2 * l.x) <= 1, `${type} ${size}`);
    if (type === 'square') assert.equal(l.W, l.H);
    if (type === 'tall') assert.ok(Math.abs(l.W / l.H - 0.75) < 0.001);
    if (type === 'even') assert.equal(l.x, l.y);
    if (type === 'instant') assert.ok(l.foot > 2 * l.y);
    const k = frameScale(l); assert.ok(l.W * l.H * k * k <= FRAME_AREA * 1.0001 && k <= 1);
  }
  const f = cleanFrame({ type: 'instant', caption: `  a \n b${'c'.repeat(99)}`, colour: 'x', size: null });
  assert.deepEqual([[...f.caption].length, f.caption.slice(0, 3), f.colour, f.size], [MAX_CAPTION, 'a b', 'white', 30]);
  let font = '';
  drawFrame({ save() {}, restore() {}, fillRect() {}, fillText() {}, measureText: () => ({ width: 5000 }), set font(v) { font = v; }, get font() { return font; } }, f, frameLayout(f, 1000, 1000), null);
  assert.ok(parseFloat(font.slice(4)) < 20, `a long caption is made to fit: ${font}`);
});

test('an edit carries both; older edits keep their text; presets, 复位 and 粘贴 treat them as part of the layout', () => {
  const e = withFrame(withTexts(newEdit(), [T('你好')]), { type: 'square' }), p = { id: 'a', settings: { Contrast2012: 30 } };
  assert.ok(isEdited(e) && sameEdit(e, newEdit(JSON.parse(JSON.stringify(e)))) && !editKey(newEdit({ s: { Texture: 3 } })).includes('texts'));
  assert.ok(!sameEdit(e, withFrame(e, null)) && !sameEdit(e, withTexts(e, [])));
  assert.deepEqual(Object.keys(withFrame(withTexts(e, []), null)), Object.keys(newEdit()));
  const on = applyPreset(e, p);
  assert.ok(on.texts.length === 1 && on.frame.type === 'square' && matchingPreset(on, [p]) === 'a');
  assert.ok(resetAdjustments(on).texts && resetAdjustments(on).frame && !resetAll().frame);
  assert.ok(!COPY_DEFAULT.includes('texts') && !COPY_DEFAULT.includes('frame'));
  const all = pasteSettings(newEdit(), copySettings(e, COPY_GROUPS.map((g) => g.id)));
  assert.ok(all.texts[0].words === '你好' && all.frame.type === 'square');
  assert.equal(pasteSettings(e, copySettings(newEdit(), ['light'])).texts.length, 1, 'pasting colours leaves the words');
  assert.equal(pasteSettings(e, copySettings(newEdit(), ['texts'])).texts, undefined, 'pasting "no words" takes them off');
});

test('拼图: every layout covers the sheet once, with the same gap everywhere', () => {
  for (let n = COLLAGE_MIN; n <= COLLAGE_MAX; n++) {
    const list = layoutsFor(n), aspects = Array(n).fill(0.75);
    assert.ok(list.length >= 4 && list.at(-1).id === 'long', `${n}`);
    for (const { id, cells } of list) {
      if (cells) assert.ok(cells.length === n && Math.abs(cells.reduce((a, c) => a + c[2] * c[3], 0) - 1) < 1e-9, id);
      const flush = collageLayout({ ...newCollage(n), layout: id, gap: 0 }, aspects), l = collageLayout({ ...newCollage(n), layout: id, gap: 50 }, aspects);
      const hits = (lay, x, y) => lay.cells.filter((c) => x >= c.x && y >= c.y && x < c.x + c.w && y < c.y + c.h).length;
      for (let y = 0.5; y < 40; y++) for (let x = 0.5; x < 40; x++) { assert.equal(hits(flush, Math.floor(x / 40 * flush.W), Math.floor(y / 40 * flush.H)), 1, `${id} at ${x}, ${y}`); assert.ok(hits(l, x / 40 * l.W, y / 40 * l.H) <= 1); }
      const g = Math.min(...l.cells.map((c) => c.x));
      assert.ok(l.W * l.H <= 16.1e6 && Math.abs(l.W - Math.max(...l.cells.map((c) => c.x + c.w)) - g) <= 1 && Math.abs(Math.min(...l.cells.map((c) => c.y)) - g) <= 1, id);
    }
  }
});

test('长图 keeps the shape of every photo and stays a size phones can draw', () => {
  const aspects = [0.75, 1.5, 1, 0.5625, 0.5625, 0.5625, 0.5625, 0.5625, 0.4], l = collageLayout({ ...newCollage(9), layout: 'long' }, aspects);
  l.cells.forEach((c, i) => assert.ok(Math.abs(c.w / c.h / aspects[i] - 1) < 0.01, `${i}`));
  assert.ok(l.H <= 15001 && l.W * l.H <= 16.1e6 && l.cells.every((c, i) => !i || c.y >= l.cells[i - 1].y + l.cells[i - 1].h));
});

test('a photo fills its cell, follows the finger, and never shows past its edge', () => {
  const cell = { x: 0, y: 0, w: 300, h: 300 }, s0 = cellSource(600, 400, cell, cleanSpot());
  assert.deepEqual([s0.sx, s0.sy, s0.sw, s0.sh], [100, 0, 400, 400]);
  const right = moveSpot(600, 400, cell, cleanSpot(), 30, 50), s1 = cellSource(600, 400, cell, right);
  assert.ok(Math.abs(s0.sx - s1.sx - 40) < 1e-9 && s1.sy === 0, '30 pixels of the sheet are 40 of the photo');
  const end = cellSource(600, 400, cell, moveSpot(600, 400, cell, right, 9999, 0));
  assert.equal(end.sx, 0);
  const near = cellSource(600, 400, cell, moveSpot(600, 400, cell, right, 0, 0, 2));
  assert.ok(Math.abs(near.sw - 200) < 1e-9 && Math.abs(near.sx + near.sw / 2 - (s1.sx + s1.sw / 2)) < 1e-6, 'enlarged about the middle');
  const lay = collageLayout(newCollage(2), [1, 1]);
  assert.deepEqual([cellAt(lay.cells, lay.W * 0.25, 500), cellAt(lay.cells, lay.W * 0.75, 500), cellAt(lay.cells, 0, 0)], [0, 1, -1]);
});
