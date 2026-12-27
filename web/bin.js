// 最近删除: what was deleted in the last 30 days, with its original. A tap brings a photo or video back
// into the album (and into the phone's gallery); 全部删掉 lets go of all of them now.
import { daysLeft, BIN_DAYS } from './core/series.js';
import { binItems, binCount, deleteItem } from './album.js';
import { restoreItems } from './gallery.js';
import { el } from './editor-panels.js';
import { Sheets } from './sheet.js';

const B = { h: null, ui: {}, urls: [], sheets: null, busy: false };

/** @param {object} h {show(view), toast} from web/app.js */
export function initBin(h) {
  B.h = h;
  const root = document.getElementById('bin'), u = B.ui;
  u.note = root.querySelector('#bin-note');
  u.grid = root.querySelector('#bin-grid');
  u.tools = root.querySelector('#bin-tools');
  B.sheets = new Sheets(root);
  root.querySelector('#bin-all').onclick = () => back(null);
  root.querySelector('#bin-clear').onclick = () => B.sheets.open({ title: `现在就删掉这 ${binCount()} 个？`, note: '连原图一起删，删掉就找不回来了。', actions: [{ label: '取消' }, { label: '删掉', solid: true, act: clear }] });
}
/** The row in the album that leads here; hidden while nothing is deleted. */
export function paintBinRow() {
  const row = document.getElementById('a-bin'), n = binCount();
  row.hidden = !n; row.querySelector('small').textContent = String(n);
}
/** Android's back button. @returns {boolean} */
export function binBack() { if (!B.sheets?.up) return false; B.sheets.close(); return true; }

export async function openBin() {
  B.h.show('bin');
  const list = await binItems().catch(() => []);
  for (const u of B.urls) URL.revokeObjectURL(u);
  B.urls = list.map(({ item }) => (item.thumb ? URL.createObjectURL(item.thumb) : ''));
  B.ui.note.textContent = list.length ? `删掉的放 ${BIN_DAYS} 天，到期自动清掉；手机空间不够时，最早删的会提前清掉。点一张放回相册。` : '这里是空的。';
  B.ui.tools.hidden = !list.length;
  B.ui.grid.replaceChildren(...list.map(({ item, when }, i) => {
    const n = daysLeft(when), left = n > 1 ? `还有 ${n} 天` : '今天清掉';
    return el('button', { class: 'aitem', 'data-id': item.id, 'aria-label': `放回相册，${left}`, onclick: () => back([item.id]) },
      el('div', { class: 'img', style: B.urls[i] ? `background-image:url(${B.urls[i]})` : '' }, item.type === 'video' ? el('span', { class: 'vbadge' }, '视频') : null), el('div', { class: 'cap' }, el('span', {}, left)));
  }));
}
async function back(ids) {
  if (B.busy) return;
  B.busy = true;
  try {
    ids ||= (await binItems()).map((b) => b.item.id);
    await restoreItems(ids);
    B.h.toast(ids.length > 1 ? `${ids.length} 个都放回相册了` : '已放回相册');
  } catch (e) { console.error(e); B.h.toast('没放回去：手机空间可能不够了'); }
  B.busy = false;
  await openBin();
}
async function clear() {
  try { for (const { item } of await binItems()) await deleteItem(item.id); B.h.toast('已清空'); } catch (e) { console.error(e); B.h.toast('没清掉，再试一次'); }
  await openBin();
}
