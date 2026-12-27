// Walks choosing several photos in the album and doing one thing to all of them, in a headless Chrome:
// a LUT with its 数量, 粘贴设置, 停下, 撤销, 留用, downloads, deleting; then the same inside a made-up
// app shell (window.PaidaoNative) whose gallery is watched. The photos are the test chart, so every
// finished photo can be compared with what it has to be. Exit code 1 on a failure.
//   npm run walk:batch [-- --shots <dir>] [-- --url <url>]
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openApp, checks, off, through } from './chart-camera.mjs';
import { makeFixtures, LOOK_FN } from './e2e-fixtures.mjs';
const dir = mkdtempSync(join(tmpdir(), 'paidao-batch-')), files = await makeFixtures(join(dir, 'files'));
const { check, crashed, end } = checks();

/** Seven items, newest first: 0 plain, 1 cropped and brighter, 2 with a border, 3 straightened with 锁定裁剪 on, 4 with a mended spot, 5 a video, 6 a photo from before originals were kept. */
const fill = (page, more = {}) => page.evaluate(async (extra) => {
  const [{ addItem, listItems }, { canvasBlob, thumbOf }, { newEdit }] = await Promise.all([import('./album.js'), import('./files.js'), import('./core/lredit.js')]);
  for (const x of await listItems()) await (await import('./album.js')).deleteItem(x.id);
  const t = Date.now(), cam = window.__camera, edits = [null, { s: { Exposure2012: 0.4 }, crop: { cx: 0.5, cy: 0.4, w: 0.9, h: 0.7, angle: 0, rot: 0, flipH: false, aspect: 'free' } },
    { frame: { type: 'even', size: 40 } }, { s: { PerspectiveVertical: 20, CropConstrainToWarp: 1 }, crop: { cx: 0.5, cy: 0.5, w: 0.6, h: 0.6, angle: 0, rot: 0, flipH: false, aspect: 'original' } }, { spots: [{ id: 'a', x: 0.5, y: 0.8, r: 0.04 }] }];
  for (let i = 0; i < 7; i++) {
    const c = document.createElement('canvas'), w = 1280, h = 960; c.width = w; c.height = h;
    const g = c.getContext('2d'); g.drawImage(cam, 0, 0, w, h);
    const raw = await canvasBlob(c, 'image/jpeg', 0.95), common = { created: t - i * 6e4, thumb: await thumbOf(c, w, h), name: `shot-${i}.jpg`, ...extra[i] };
    if (i === 5) {
      const rec = new MediaRecorder(c.captureStream(25), { mimeType: 'video/webm' }), parts = [];
      rec.ondataavailable = (e) => parts.push(e.data); rec.start();
      for (let k = 0; k < 15; k++) { g.fillRect(k * 20, 900, 20, 20); await new Promise((ok) => setTimeout(ok, 40)); }
      await new Promise((ok) => { rec.onstop = ok; rec.stop(); });
      await addItem({ ...common, type: 'video', blob: new Blob(parts, { type: 'video/webm' }), mime: 'video/webm', name: 'clip.webm', seconds: 1 });
    } else if (i === 6) await addItem({ ...common, type: 'photo', blob: raw, preset: 'mono', mime: 'image/jpeg' });
    else await addItem({ ...common, type: 'photo', raw, blob: raw, preset: 'natural', mime: 'image/jpeg', w, h, ...(edits[i] ? { edit: newEdit(edits[i]), edited: true } : {}) });
  }
}, more);

try {
  // ======== in the browser ========
  const app = await openApp({ port: 34100, init: () => { window.__down = []; const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) window.__down.push(this.download); else click.call(this); }; } });
  try {
    const { page, errors, read, text, toast, clearToast, settle, load, slide, shot, idOf } = app;
    const card = (i) => page.locator('.aitem').nth(i), go = () => page.click('#album .ed-sheet .btn.solid');
    const tool = async (id, sheet = true) => { await page.click(`[data-batch=${id}]`); if (sheet) await page.waitForSelector('#album .ed-sheet'); };
    const count = () => text('.batch-head [role=status]'), chosen = () => page.locator('.aitem.chosen').count();
    const album = async () => { await page.evaluate(() => { if (!document.getElementById('album').classList.contains('active')) document.getElementById('open-album').click(); }); await page.waitForSelector('.aitem'); await settle(300); };
    const choose = async (...list) => { await page.click('#a-select'); for (const i of list) await card(i).click(); };
    /** What the album keeps: the edit, the size and the patches of a finished photo, and whether it is what the editor's arithmetic makes of the original. */
    const kept = (i, redo = false) => page.evaluate(async ([n, again]) => {
      const it = (await (await import('./album.js')).listItems())[n], b = await createImageBitmap(it.type === 'photo' ? it.blob : it.thumb), c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
      c.width = b.width; c.height = b.height; g.drawImage(b, 0, 0);
      const at = Array.from({ length: 8 }, (_, k) => [...g.getImageData(Math.floor(((k + 0.5) / 8) * b.width), Math.floor(0.2 * b.height), 1, 1).data.slice(0, 3)]);
      let far = null;
      if (again) {
        const { printPhoto } = await import('./editor-view.js'), { newEdit } = await import('./core/lredit.js'), raw = await createImageBitmap(it.raw), p = printPhoto(raw, newEdit(it.edit)), a = g.getImageData(0, 0, c.width, c.height).data, x = p.getContext('2d').getImageData(0, 0, p.width, p.height).data;
        far = p.width === b.width && p.height === b.height ? 0 : Infinity;
        if (!far) { for (let k = 0; k < a.length; k += 4) far += Math.abs(a[k] - x[k]) + Math.abs(a[k + 1] - x[k + 1]) + Math.abs(a[k + 2] - x[k + 2]); far /= (a.length / 4) * 3; }
      }
      return { id: it.id, type: it.type, edit: it.edit || null, edited: !!it.edited, stale: !!it.stale, flag: it.flag || '', w: b.width, h: b.height, at, far, bytes: it.blob.size, keys: Object.keys(it).sort().join() };
    }, [i, redo]);
    const all = async (redo) => { const out = []; for (let i = 0; i < 7; i++) out.push(await kept(i, redo && i < 5)); return out; };

    await load();
    await page.evaluate(() => document.querySelector('#filters .add').click());
    await page.setInputFiles('#looks-file', files['Swap RB.cube']); await toast(/已导入/); await settle(300);
    const swap = await idOf('Swap RB');
    await fill(page); await album();

    // ---------- choosing ----------
    const paper = await page.evaluate(() => {
      const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const back = lum(getComputedStyle(document.body).backgroundColor);
      return Math.min(...[...document.querySelectorAll('#album button, #album label, #album p')].filter((e) => e.offsetWidth).map((e) => { const l = lum(getComputedStyle(e).color); return (Math.max(l, back) + 0.05) / (Math.min(l, back) + 0.05); }));
    });
    check(paper >= 2.4, `everything written on the album page can be read (contrast at least ${paper.toFixed(1)})`);
    await page.click('#a-select');
    check(await page.locator('.batchbar').isVisible() && await page.locator('.batch-tools button:disabled').count() === 6, '选择 brings the bar; nothing can be done to nothing');
    await card(0).click(); await card(2).click();
    check(await count() === '已选 2 个' && await chosen() === 2 && await page.locator('#album').isVisible(), 'a tap chooses a photo and does not open it');
    await card(2).click(); check(await chosen() === 1, 'another tap takes it off');
    await page.click('.batch-head button >> nth=0'); check(await count() === '已选 7 个' && await page.locator('.batch-head button').first().textContent() === '全不选', '全选');
    await shot('batch-chosen');
    await page.click('.batch-head button >> nth=0'); check(await chosen() === 0, '全不选');
    for (const i of [0, 1]) await card(i).click();
    await tool('pick', false); await settle(500);
    check((await kept(0)).flag === 'pick' && (await kept(1)).flag === 'pick' && (await kept(2)).flag === '' && await chosen() === 2, '留用 on both, and they stay chosen');
    await card(2).click(); await page.locator('.tabs.picks [role=tab]', { hasText: '留用' }).click();
    check(await count() === '已选 2 个', 'what 留用 hides is no longer chosen');
    await tool('pick', false); await settle(500);
    check((await kept(0)).flag === '' && await page.locator('.aitem:visible').count() === 0 && await count() === '点照片和视频来选', 'when all of them have it, it is taken off');
    await page.locator('.tabs.picks [role=tab]', { hasText: '全部' }).click();
    await page.click('.batch-head button >> nth=1'); check(await page.locator('.batchbar').isHidden(), '完成');
    // press and hold
    const box = await card(1).boundingBox(), cdp = await app.ctx.newCDPSession(page), touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    await touch('touchStart', [{ x: box.x + 60, y: box.y + 60 }]); await settle(700); await touch('touchEnd', []); await settle(300);
    check(await count() === '已选 1 个' && await card(1).evaluate((e) => e.classList.contains('chosen')), 'press and hold a photo: choosing begins with it');
    await page.keyboard.press('Escape'); check(await page.locator('.batchbar').isHidden(), 'Esc');
    await page.click('#a-select'); check(await page.evaluate(() => window.__paidaoBack()) && await page.locator('.batchbar').isHidden() && await page.locator('#album').isVisible(), "Android's back button ends choosing, not the album");
    await page.click('#a-collage'); await page.evaluate(() => document.getElementById('a-select').click());
    check(await page.locator('.pickbar').isHidden() && await page.locator('.batchbar').isVisible(), 'choosing and picking for a 拼图 do not mix');
    await page.keyboard.press('Escape');

    // ---------- a LUT on everything ----------
    const before = await all();
    await page.click('#a-select'); await page.click('.batch-head button >> nth=0'); await tool('filter');
    check(/1 段视频和 1 张没有原片的旧照片不会变/.test(await text('#album .ed-sheet-note')), 'the sheet says what cannot be changed');
    check(await page.locator('#album .ed-sheet .btn.solid').isDisabled() && await page.locator('#album .ed-sheet .ed-slider').isHidden(), 'nothing to do until a filter is chosen');
    await settle(1200); await page.evaluate((id) => document.querySelector(`#album .filmstrip [data-preset="${id}"]`).click(), swap); await settle(900);
    const seen = () => page.evaluate(() => { const c = document.querySelector('.batch-show canvas'), g = c.getContext('2d'); return Array.from({ length: 8 }, (_, k) => [...g.getImageData(Math.floor(((k + 0.5) / 8) * c.width), Math.floor(0.2 * c.height), 1, 1).data.slice(0, 3)]); });
    const want = through(before[0].at, LOOK_FN.swap), half = before[0].at.map((p, k) => p.map((v, c) => Math.round((v + want[k][c]) / 2)));
    check(off(await seen(), want) <= 8, `the first photos show the LUT before anything is done (${off(await seen(), want)})`);
    await shot('batch-filter');
    await slide('#album .ed-sheet .ed-slider', 'Shift+ArrowLeft', 5); await settle(700);
    check(off(await seen(), half) <= 8, `数量 50: half of it (${off(await seen(), half)})`);
    await clearToast(); await go(); check(/已给 5 张照片套上「Swap RB」/.test(await toast(/已给|停下|打不开/)), 'done, and said so');
    await settle(400);
    let now = await all(true);
    check(off(now[0].at, half) <= 8, `the finished photo has it (${off(now[0].at, half)})`);
    check(now.slice(0, 5).every((x) => x.edit.look?.name === 'Swap RB' && x.edit.look.amount === 0.5 && x.edited && !x.stale), 'all five keep it as numbers');
    check(now.slice(0, 5).every((x) => x.far < 1.6), `every one is the photo the editor would make (${now.slice(0, 5).map((x) => x.far.toFixed(2)).join(' ')})`);
    check(now[1].w === before[1].edit.crop.w * 1280 && now[1].h === before[1].edit.crop.h * 960 && !('Exposure2012' in now[1].edit.s), 'the crop stays, the colours are those of the LUT');
    check(!!now[2].edit.frame && now[2].w > 1280 && now[4].edit.spots.length === 1 && now[3].edit.s.PerspectiveVertical === 20, 'border, mended spot and 几何 stay');
    check(JSON.stringify([now[5], now[6]]) === JSON.stringify([before[5], before[6]]), 'the video and the old photo are as they were');
    check(await chosen() === 7 && await page.locator('.aitem .ebadge').count() === 5, 'the album shows it at once, and the photos stay chosen');
    await shot('batch-done');

    // ---------- 撤销 ----------
    await page.click('#toast button'); await toast(/已恢复/); await settle(300);
    now = await all();
    check(now.every((x, i) => x.keys === before[i].keys && x.bytes === before[i].bytes && JSON.stringify([x.at, x.edit, x.edited]) === JSON.stringify([before[i].at, before[i].edit, before[i].edited])), '撤销: every one as it was');
    // a browser that has lost the old pictures by then (the iPhone's): they are made again
    await page.keyboard.press('Escape'); await choose(0, 1); await tool('filter'); await settle(600);
    await page.evaluate((id) => document.querySelector(`#album .filmstrip [data-preset="${id}"]`).click(), swap); await clearToast(); await go(); await toast(/已给 2/);
    await page.evaluate(() => { const real = Blob.prototype.slice; Blob.prototype.slice = function () { return { arrayBuffer: () => Promise.reject(new Error('gone')) }; }; window.__slice = () => { Blob.prototype.slice = real; }; });
    await page.click('#toast button'); await toast(/已恢复/); await page.evaluate(() => window.__slice()); await settle(300);
    now = [await kept(0, true), await kept(1, true)];
    check(off(now[0].at, before[0].at) <= 8 && !now[0].edited && now[0].edit.look === null && now[1].edit.s.Exposure2012 === 0.4 && now[1].far < 1.6 && now[1].w === 1152 && now[1].h === 672, `撤销 without the old pictures: made again from the originals (${off(now[0].at, before[0].at)}, ${now[1].far?.toFixed(2)})`);

    // ---------- 粘贴设置 ----------
    await page.keyboard.press('Escape'); await page.evaluate(() => localStorage.removeItem('paidao.editclip'));
    await choose(0); await clearToast(); await tool('paste', false);
    check(/还没有复制过设置/.test(await toast(/复制过/)), '粘贴设置 with nothing copied says how to copy');
    await page.keyboard.press('Escape');
    await card(1).click(); await page.waitForSelector('#edit.active .ed-canvas'); await settle(700);
    await page.click('[data-act=more]'); await page.locator('#edit .ed-sheet-item', { hasText: '复制设置' }).click(); await page.locator('#edit .ed-sheet .btn', { hasText: '复制' }).click(); await settle(200);
    await page.click('[data-act=back]'); await page.waitForSelector('#album.active'); await settle(400);
    await choose(0, 2, 3); await tool('paste'); await settle(900);
    check(/会换掉这些照片的：.*(光|颜色)/.test(await text('#album .ed-sheet-note')), 'the sheet says which settings');
    await shot('batch-paste'); await clearToast(); await go();
    check(/已把设置粘贴到 3 张照片/.test(await toast(/已把|停下/)), 'pasted');
    now = await all(true);
    check([0, 2, 3].every((i) => now[i].edit.s.Exposure2012 === 0.4 && now[i].far < 1.6) && !!now[2].edit.frame && now[0].w === 1280, `into all three, crop and border left alone (${[0, 2, 3].map((i) => now[i].far.toFixed(2)).join(' ')})`);

    // ---------- 停下 ----------
    const was = await all();
    await page.keyboard.press('Escape'); await choose(0, 1, 2, 3, 4); await tool('filter'); await settle(500);
    await page.evaluate(() => document.querySelector('#album .filmstrip [data-preset=mono]').click()); await clearToast();
    await go(); await page.waitForFunction(() => /第 2 张/.test(document.querySelector('#album .ed-sheet')?.textContent)); await shot('batch-running'); await page.locator('#album .ed-sheet .btn', { hasText: '停下' }).click();
    const said = await toast(/停下了/); await settle(300);
    now = await all();
    const done = now.filter((x, i) => x.edit?.profile === 'mono' && was[i].edit?.profile !== 'mono').length;
    check(said.startsWith(`停下了：5 张里做好了 ${done} 张`) && done >= 1 && done < 5, `停下: ${said.replace('撤销', '')}`);
    await page.click('#toast button'); await toast(/已恢复/); await settle(300);
    now = await all();
    check(now.every((x, i) => JSON.stringify([x.at, x.edit]) === JSON.stringify([was[i].at, was[i].edit])), 'and what was done can be taken back');

    // ---------- 存到手机 ----------
    await page.keyboard.press('Escape'); await choose(0, 5, 6); await clearToast(); await tool('save', false);
    check(/已下载 3 个/.test(await toast(/已下载/)), 'three files go out');
    const down = await page.evaluate(() => window.__down.splice(0));
    check(down.length === 3 && /^shot-0-edit-.*\.jpg$/.test(down[0]) && down[1] === 'clip.webm' && down[2] === 'shot-6.jpg', `under their names, an edited one under its own (${down.join(', ')})`);

    // ---------- 删除 ----------
    const stored = () => page.evaluate(() => new Promise((ok) => { const r = indexedDB.open('paidao'); r.onsuccess = () => { const q = r.result.transaction('album').objectStore('album').count(); q.onsuccess = () => { ok(q.result); r.result.close(); }; }; }));
    await tool('trash'); check(/删除 3 个/.test(await text('#album .ed-sheet h2')), '删除 asks first');
    await page.locator('#album .ed-sheet .btn', { hasText: '取消' }).click(); check(await page.locator('.aitem').count() === 7 && await chosen() === 3, '取消: nothing happens');
    await clearToast(); await tool('trash'); await go();
    const gone = await toast(/已删除/); await settle(300);
    check(/已删除 3 个/.test(gone) && await page.locator('.aitem').count() === 4 && await page.locator('.batchbar').isHidden(), 'the three are gone, and choosing is over');
    check(await stored() === 7, '(their pictures are still in the store: a browser may lose the ones in memory)');
    await page.click('#toast button'); await toast(/已恢复/); await settle(300);
    check(await page.locator('.aitem').count() === 7 && JSON.stringify((await all()).map((x) => [x.id, x.at])) === JSON.stringify(now.map((x) => [x.id, x.at])), '撤销 brings all three back, in their places');
    await choose(0, 1); await clearToast(); await tool('trash'); await go(); await toast(/已删除 2 个/);
    await page.reload(); await settle(1500); await album();
    check(await page.locator('.aitem').count() === 5, 'the app closed right after deleting: they do not come back');
    check(await stored() === 7, 'they lie in 最近删除');
    await page.evaluate(() => { const g = JSON.parse(localStorage.getItem('paidao.gone')); for (const id in g) g[id] -= 31 * 864e5; localStorage.setItem('paidao.gone', JSON.stringify(g)); });
    await page.reload(); await settle(1500);
    check(await stored() === 5, 'and the first start after 30 days deletes them for good');

    // ---------- other screens ----------
    await album();
    for (const [w, h] of [[360, 640], [844, 390], [1280, 800]]) {
      await page.setViewportSize({ width: w, height: h }); await settle(300);
      if (await page.locator('.batchbar').isHidden()) await choose(0, 1);
      const bar = await page.evaluate(() => { const r = document.querySelector('.batchbar').getBoundingClientRect(), b = [...document.querySelectorAll('.batchbar button')].map((e) => e.getBoundingClientRect()); return r.bottom <= innerHeight + 1 && b.every((x) => x.left >= 0 && x.right <= innerWidth && x.bottom <= innerHeight + 1) && document.documentElement.scrollWidth <= innerWidth; });
      await tool('filter'); await settle(900);
      const sheet = await page.evaluate(() => { const p = document.querySelector('#album .ed-sheet-panel'), b = [...p.querySelectorAll('.btn')].at(-1); b.scrollIntoView({ block: 'end' }); const r = b.getBoundingClientRect(), s = document.querySelector('.batch-show canvas').getBoundingClientRect(); return r.bottom <= innerHeight + 1 && r.right <= innerWidth && s.width > 20 && p.scrollWidth <= p.clientWidth + 1; });
      check(bar && sheet, `the bar and the sheet fit ${w} × ${h}`);
      await shot(`batch-${w}`); await page.keyboard.press('Escape');
    }
    check(!errors.length, `no errors in the page${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  } finally { await app.close(); }

  // ======== in the Android app ========
  const shell = await openApp({ port: 34200, init: () => {
    const G = window.__gallery = { files: {}, open: {}, n: 0, trashed: [], back: [] };
    const bridge = {
      info: () => '{"versionName":"1.0.200","versionCode":200}', cameras: () => '[]',
      saveBegin: (name) => { const id = `f${++G.n}`; G.open[id] = name; return id; }, saveChunk: () => true, saveAbort: () => {},
      saveEnd: (id) => { const uri = `content://media/${id}`; G.files[uri] = G.open[id]; return uri; },
      galleryTrash: (uri, on) => { if (!(uri in G.files)) return 'gone'; (on ? G.trashed : G.back).push(uri); return on ? 'trashed' : 'restored'; }, galleryFind: () => '',
    };
    window.PaidaoNative = new Proxy(bridge, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' ? () => '' : undefined) });
  } });
  try {
    const { page, errors, text, toast, clearToast, settle } = shell;
    const tool = async (id, sheet = true) => { await page.click(`[data-batch=${id}]`); if (sheet) await page.waitForSelector('#album .ed-sheet'); }, go = () => page.click('#album .ed-sheet .btn.solid'), uris = () => page.evaluate(async () => (await (await import('./album.js')).listItems()).map((x) => x.galleryUri || ''));
    await page.goto(shell.base); await settle(1500);
    await page.evaluate(() => { for (let i = 0; i < 4; i++) window.__gallery.files[`content://old/${i}`] = `shot-${i}.jpg`; });
    await fill(page, { 0: { galleryUri: 'content://old/0' }, 1: { imported: true, edited: false }, 2: { galleryUri: null, galleryUris: ['content://old/2'] }, 3: { galleryUri: 'content://old/3' } });
    await page.evaluate(() => document.getElementById('open-album').click()); await page.waitForSelector('.aitem'); await settle(300);
    await page.click('#a-select'); for (const i of [0, 1, 2, 3]) await page.locator('.aitem').nth(i).click();
    await clearToast(); await tool('save', false);
    check(/2 个存进了手机相册/.test(await toast(/存进了/)), `in the app: only what is not in the gallery goes there (${await text('#toast')})`);
    let u = await uris();
    check(u[0] === 'content://old/0' && /media/.test(u[2]) && u[3] === 'content://old/3', 'and its place is kept');
    await tool('filter'); await settle(500); await page.evaluate(() => document.querySelector('#album .filmstrip [data-preset=mono]').click()); await clearToast(); await go(); await toast(/已给 4/); await settle(300);
    u = await uris();
    check(u.slice(0, 4).every((x) => x === ''), 'a changed photo is no longer the one in the gallery');
    await page.click('#toast button'); await toast(/已恢复/); await settle(300);
    check((await uris())[0] === 'content://old/0', '撤销: it is again');
    await clearToast(); await tool('trash'); check(/手机相册里的那份也一起删掉/.test(await text('#album .ed-sheet-note')), '删除 says that the gallery is meant too');
    await go(); await toast(/已删除 4 个/); await settle(300);
    const gone = await page.evaluate(() => window.__gallery.trashed.slice());
    check(['content://old/0', 'content://old/2', 'content://old/3'].every((x) => gone.includes(x)), `their copies go to the phone's bin (${gone.length})`);
    await page.click('#toast button'); await toast(/已恢复/); await settle(300);
    check(await page.locator('.aitem').count() === 7 && await page.evaluate(() => window.__gallery.back.length) === gone.length, '撤销 takes them out again');
    check(!errors.length, `no errors in the app either${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  } finally { await shell.close(); }
} catch (e) { crashed(e); } finally { rmSync(dir, { recursive: true, force: true }); }
end();
