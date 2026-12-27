// 留用 / 排除 on screen (the rules are in core/flags.js): the two buttons under a single photo
// or video, and the album's grid with its row of filters (全部 / 留用 / 未标 / 排除).
// The filter picked in the album also decides which items 上一张 / 下一张 go through
// (web/pager.js), until the camera comes back: then the album shows everything again.
import { dayKey, dayName } from './core/days.js';
import { FLAGS, FILTERS, flagOf, toggleFlag, withFlag, passes, countFlags, filterItems } from './core/flags.js';
import { listItems, patchItem } from './album.js';
import { keepOriginal } from './gallery.js';
import { seriesOf } from './series.js';

const ICON = {
  pick: '<path d="M6 21V4"/><path class="fill" d="M6 4.5h13l-3.2 4.5 3.2 4.5H6z"/>',
  reject: '<path d="M6 21V4"/><path d="M6 4.5h13l-3.2 4.5 3.2 4.5H6"/><path d="M9.3 6.8l4.4 4.4M13.7 6.8l-4.4 4.4"/>',
};
/** The small flag of 留用 ('pick') or 排除 ('reject'). */
export const flagSvg = (id) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[id]}</svg>`;
/** The mark of a photo that was edited. */
export const EDITED = '<span class="ebadge" role="img" aria-label="已编辑"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="17" r="2"/></svg></span>';

let filter = 'all';

/** Back at the camera: the album shows everything again the next time it opens. */
export function showWholeAlbum() { filter = 'all'; }

/** The album's items the way it shows them now, newest first. `keep` = the id of the item on screen, which stays in whatever its flag. */
export async function shownItems(keep = null) { return filterItems(await listItems().catch(() => []), filter, keep); }

/**
 * The two buttons for the photo or video on screen: 留用 and 排除; tapping the one that is on takes
 * the flag off. On a keyboard: P, X, and U for no flag (Lightroom's keys), while the buttons show.
 * `item()` = the item on screen, or null; `toast(text)` says when it could not be stored.
 * A photo that is one of many of the same scene gets a third one, "10 张 · 去挑": `choose(id)` opens 选片 (web/keep.js).
 * @returns {{el: HTMLElement, show: (visible: boolean) => void}} call show() whenever another item comes or the buttons make way
 */
export function flagBar({ item, toast, choose }) {
  const bar = document.createElement('div');
  bar.className = 'flagbar'; bar.hidden = true;
  bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', '选片');
  const buttons = FLAGS.map((f) => {
    const b = document.createElement('button');
    b.className = 'ed-toggle'; b.dataset.flag = f.id;
    b.innerHTML = `${flagSvg(f.id)}<span>${f.name}</span>`;
    b.onclick = () => put(toggleFlag(flagOf(item()), f.id));
    bar.append(b);
    return b;
  });
  const many = document.createElement('button');
  many.className = 'ed-toggle many'; many.hidden = true;
  many.onclick = () => { if (item()) choose(item().id); };
  bar.append(many);
  let asked = 0;
  async function count() {
    const it = item(), mine = ++asked;
    many.hidden = true;
    if (!it || !choose) return;
    const mates = (await seriesOf(await listItems())).find((s) => s.some((x) => x.id === it.id));
    if (mine !== asked || !mates) return;
    many.textContent = `${mates.length} 张 · 去挑`; many.hidden = false;
  }
  const mark = () => {
    const now = flagOf(item());
    for (const b of buttons) { const on = b.dataset.flag === now; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
  };
  async function put(flag) {
    const it = item();
    if (!it || flagOf(it) === flag) return;
    const before = flagOf(it);
    withFlag(it, flag); mark(); // the item in memory too, so that a later save of it keeps the flag
    // only the flag is written, in one step: an edit being saved at the same moment is not overwritten
    try { await patchItem(it.id, (stored) => withFlag(stored, flag)); if (flag === 'pick') keepOriginal(it); }
    catch (e) { console.error(e); withFlag(it, before); mark(); toast?.('没标上：手机空间可能不够了'); }
  }
  addEventListener('keydown', (e) => {
    if (!bar.offsetParent || e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.('input, textarea, select')) return;
    const flag = { p: 'pick', x: 'reject', u: '' }[e.key.toLowerCase()];
    if (flag === undefined) return;
    e.preventDefault();
    put(flag);
  });
  return { el: bar, show(visible) { bar.hidden = !visible || !item(); mark(); if (!bar.hidden) count().catch((e) => console.error(e)); } };
}

let tabs = null, none = null; // the album's row of filters and its "nothing under this one" line, made on the first draw

/**
 * Draw the album: the row of filters with how many each one holds, and the grid, newest first.
 * A filter only hides cards, so picking another one costs nothing.
 * @param {HTMLElement} grid
 * @param {object[]} items the whole album, newest first
 * @param {{urls: string[], clock: (s: number) => string, open: (id: number) => void, shown: () => void}} on
 *   urls = the object URLs made here are added to it (the caller lets go of them); clock = "00:07" for a video's length;
 *   shown = the cards are there, or a filter has hidden others; series = photos of one scene, each newest first: while everything
 *   shows they lie on one card, and openSeries(id) opens them (choosing several spreads them out, see .under in styles.css)
 */
export function drawAlbum(grid, items, { urls, clock, open, shown: onShown, series = [], openSeries }) {
  if (!tabs) {
    tabs = document.createElement('div'); tabs.className = 'tabs picks';
    tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', '筛选');
    none = document.createElement('p'); none.className = 'fine pad empty-note'; none.textContent = '这一类里还没有作品。';
    grid.before(tabs); grid.after(none);
  }
  const cover = new Map(series.map((s) => [s[0].id, s.length])), under = new Set(series.flatMap((s) => s.slice(1).map((x) => x.id)));
  const two = (n) => String(n).padStart(2, '0');
  let day = 0;
  const days = [], laid = []; // the date over each day's photos
  const cards = items.map((it) => {
    const b = document.createElement('button'), flag = flagOf(it), d = new Date(it.created);
    const u = it.thumb ? URL.createObjectURL(it.thumb) : '';
    if (u) urls.push(u);
    b.dataset.id = it.id; b.dataset.type = it.type;
    b.setAttribute('aria-label', `${dayName(it.created)} ${two(d.getHours())}:${two(d.getMinutes())}，${it.type === 'video' ? '视频' : '照片'}`);
    if (day !== dayKey(it.created)) { day = dayKey(it.created); const h = document.createElement('h2'); h.className = 'photo-day'; h.textContent = dayName(it.created); days.push({ h, cards: [] }); laid.push(h); }
    days.at(-1).cards.push(b); laid.push(b);
    b.className = `aitem${flag === 'reject' ? ' reject' : ''}`;
    b.innerHTML = `<div class="img"${u ? ` style="background-image:url(${u})"` : ''}>`
      + (flag ? `<span class="fbadge" role="img" aria-label="${FLAGS.find((f) => f.id === flag).name}">${flagSvg(flag)}</span>` : '')
      + (it.type === 'video' ? `<span class="vbadge">视频 ${clock(it.seconds || 0)}</span>` : '')
      + (cover.has(it.id) ? `<span class="sbadge">${cover.get(it.id)} 张 · 去挑</span>` : '')
      + (it.edited ? EDITED : '') + '</div>';
    b.onclick = () => (b.classList.contains('stack') ? openSeries(it.id) : open(it.id));
    return b;
  });
  grid.replaceChildren(...laid);
  const n = countFlags(items);
  const narrow = () => {
    tabs.hidden = !items.length;
    tabs.replaceChildren(...FILTERS.map((f) => {
      const b = document.createElement('button'), on = f.id === filter;
      b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(on)); b.classList.toggle('on', on);
      b.innerHTML = `${f.name}<small>${n[f.id]}</small>`;
      b.onclick = () => { if (filter !== f.id) { filter = f.id; narrow(); } };
      return b;
    }));
    let shown = 0;
    items.forEach((it, i) => { const yes = passes(it, filter); cards[i].hidden = !yes; if (yes) shown++; cards[i].classList.toggle('stack', filter === 'all' && cover.has(it.id)); cards[i].classList.toggle('under', filter === 'all' && under.has(it.id)); });
    for (const x of days) x.h.hidden = x.cards.every((c) => c.hidden || c.classList.contains('under')); // (never all under: the cover of a series is newer, so maybe on the day after)
    none.hidden = shown > 0 || !items.length;
    onShown();
  };
  narrow();
}
