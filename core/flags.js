// 留用 / 排除: going through a row of shots and keeping the good ones, like Lightroom's flags
// (旗标: picked, unflagged, rejected). An album item carries `flag: 'pick' | 'reject'`, or no
// `flag` at all while nobody has decided. The album can be narrowed to one of the three.

export const FLAGS = [{ id: 'pick', name: '留用' }, { id: 'reject', name: '排除' }];
/** What the album can be narrowed to, in the order of its row of filters. `none` = not flagged yet. */
export const FILTERS = [{ id: 'all', name: '全部' }, { id: 'pick', name: '留用' }, { id: 'none', name: '未标' }, { id: 'reject', name: '排除' }];

const known = (flag) => FLAGS.some((f) => f.id === flag);

/** 'pick', 'reject', or '' for an item nobody has flagged (anything else stored there counts as not flagged). */
export const flagOf = (item) => (known(item?.flag) ? item.flag : '');

/** Tapping the flag an item already has takes it off again. */
export const toggleFlag = (now, flag) => (now === flag ? '' : flag);

/** Put a flag on an item, or take it off (''): the same object, changed in place. */
export function withFlag(item, flag) {
  if (known(flag)) item.flag = flag; else delete item.flag;
  return item;
}

/** Does the album show this item under that filter? A filter nobody knows shows everything. */
export const passes = (item, filter) => filter === 'all' || !FILTERS.some((f) => f.id === filter) || (flagOf(item) || 'none') === filter;

/** How many items each filter would show: {all, pick, none, reject}. */
export function countFlags(items) {
  const n = { all: items.length, pick: 0, none: 0, reject: 0 };
  for (const it of items) n[flagOf(it) || 'none']++;
  return n;
}

/**
 * The items a filter leaves, in their order. `keep` = the id of an item that stays whatever its
 * flag: the one on screen, which may just have been flagged out of the filter it was opened under.
 */
export const filterItems = (items, filter, keep = null) => items.filter((it) => it.id === keep || passes(it, filter));
