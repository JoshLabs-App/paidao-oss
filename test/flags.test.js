// 留用 / 排除 (core/flags.js): the flag on an album item, the album's filters and their counts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLAGS, FILTERS, flagOf, toggleFlag, withFlag, passes, countFlags, filterItems } from '../core/flags.js';

const ALBUM = [
  { id: 8, flag: 'pick' }, { id: 7 }, { id: 6, flag: 'reject' }, { id: 5, flag: 'pick' },
  { id: 4 }, { id: 3, flag: 'star' }, { id: 2, flag: 'pick' }, { id: 1 },
];
const ids = (items) => items.map((it) => it.id);

test('an item is 留用, 排除, or not flagged; anything else stored there counts as not flagged', () => {
  assert.deepEqual(FLAGS.map((f) => f.id), ['pick', 'reject']);
  assert.equal(flagOf({ flag: 'pick' }), 'pick');
  assert.equal(flagOf({ flag: 'reject' }), 'reject');
  for (const it of [{}, { flag: '' }, { flag: 'star' }, { flag: 1 }, null, undefined]) assert.equal(flagOf(it), '');
});

test('tapping a flag puts it on, tapping the same one again takes it off, the other one replaces it', () => {
  assert.equal(toggleFlag('', 'pick'), 'pick');
  assert.equal(toggleFlag('pick', 'pick'), '');
  assert.equal(toggleFlag('pick', 'reject'), 'reject');
  assert.equal(toggleFlag('reject', 'reject'), '');
});

test('the flag is written on the item itself, and taking it off leaves no key behind', () => {
  const it = { id: 3, name: 'a.jpg' };
  assert.equal(withFlag(it, 'pick'), it);
  assert.deepEqual(it, { id: 3, name: 'a.jpg', flag: 'pick' });
  withFlag(it, 'reject');
  assert.equal(it.flag, 'reject');
  withFlag(it, '');
  assert.deepEqual(it, { id: 3, name: 'a.jpg' });
  assert.equal('flag' in withFlag({ id: 1, flag: 'pick' }, 'nonsense'), false);
});

test('the counts on the row of filters add up to the whole album', () => {
  const n = countFlags(ALBUM);
  assert.deepEqual(n, { all: 8, pick: 3, none: 4, reject: 1 });
  assert.equal(n.pick + n.none + n.reject, n.all);
  assert.deepEqual(countFlags([]), { all: 0, pick: 0, none: 0, reject: 0 });
  assert.deepEqual(FILTERS.map((f) => f.id), ['all', 'pick', 'none', 'reject']);
});

test('a filter leaves its own items in the album\'s order, and each item is under exactly one of the three', () => {
  assert.deepEqual(ids(filterItems(ALBUM, 'all')), [8, 7, 6, 5, 4, 3, 2, 1]);
  assert.deepEqual(ids(filterItems(ALBUM, 'pick')), [8, 5, 2]);
  assert.deepEqual(ids(filterItems(ALBUM, 'none')), [7, 4, 3, 1]);
  assert.deepEqual(ids(filterItems(ALBUM, 'reject')), [6]);
  for (const it of ALBUM) assert.equal(['pick', 'none', 'reject'].filter((f) => passes(it, f)).length, 1);
  // a filter nobody knows hides nothing
  assert.deepEqual(ids(filterItems(ALBUM, 'whatever')), ids(ALBUM));
});

test('the photo on screen stays in the row even after it was flagged out of the filter', () => {
  // opened under 未标, then flagged 留用: 上一张 / 下一张 still start from it
  const album = ALBUM.map((it) => ({ ...it }));
  const open = album.find((it) => it.id === 4);
  withFlag(open, 'pick');
  assert.deepEqual(ids(filterItems(album, 'none')), [7, 3, 1]);
  assert.deepEqual(ids(filterItems(album, 'none', 4)), [7, 4, 3, 1]);
  // an id that is not in the album adds nothing
  assert.deepEqual(ids(filterItems(album, 'reject', 99)), [6]);
});
