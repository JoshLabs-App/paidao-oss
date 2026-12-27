// Walks 选片 in a headless Chrome: ten photos of one scene lie on one card, the large picture turns by
// swipe and by the row below at the same zoom, one is kept and nine go to 最近删除, 撤销, back out of
// there, 清空; then inside a made-up app shell, whose gallery is watched: the kept photo's original goes
// there too, the rest leaves it, and comes back. The photos are the pose samples, shifted, blurred.
//   npm run walk:keep [-- --shots <dir>] [-- --url <url>]
import { openApp, checks } from './chart-camera.mjs';
const { check, crashed, end } = checks();

/** Newest first: 3 of another scene (seconds before), then `n` of one scene a second apart, the one at `best` the sharpest, `soft` blurred; long before that a single one. */
const fill = (page, { n = 10, soft = [2, 6], more = {} } = {}) => page.evaluate(async ([count, blurred, extra]) => {
  const [{ addItem, listItems, deleteItem }, { canvasBlob, thumbOf }] = await Promise.all([import('./album.js'), import('./files.js')]);
  for (const x of await listItems()) await deleteItem(x.id);
  const t = Date.now() - 1e6, load = async (f) => { // the live site turns down too many requests at once: wait and ask again
    for (let i = 0; ; i++) {
      const r = await fetch(`samples/${f}.jpg`);
      if (r.ok) return createImageBitmap(await r.blob());
      if (i > 3) throw new Error(`samples/${f}.jpg: ${r.status}`);
      await new Promise((ok) => setTimeout(ok, 11000));
    }
  };
  const add = async (img, at, name, i, blur) => {
    const c = document.createElement('canvas'); c.width = 900; c.height = 1200;
    const g = c.getContext('2d');
    g.filter = `blur(${blur}px)`; // a phone moves a little from one to the next
    g.drawImage(img, -30 - 9 * (i % 3), -40 - 7 * (i % 4), 990, 1320);
    const raw = await canvasBlob(c, 'image/jpeg', 0.95);
    g.filter = 'grayscale(1)'; g.drawImage(c, 0, 0);
    return addItem({ type: 'photo', created: at, raw, blob: await canvasBlob(c), thumb: await thumbOf(c, 900, 1200), preset: 'mono', mime: 'image/jpeg', name, w: 900, h: 1200, exif: { model: 'test' }, ...(extra[name] || {}) });
  };
  const a = await load('selfie-chin'), b = await load('walk'), out = [];
  await add(await load('wall'), t - 9e5, 'single.jpg', 0, 0);
  for (let i = 0; i < count; i++) out.push(await add(a, t + i * 1000, `one-${i}.jpg`, i, blurred.includes(i) ? 9 : i === 3 ? 0 : 1.2));
  for (let i = 0; i < 3; i++) await add(b, t + count * 1000 + 2000 + i * 1000, `two-${i}.jpg`, i, 0.5);
  return out;
}, [n, soft, more]);

// the face model talks on the error channel, and a site without its own copy of it answers with the start page (web/detector.js then takes the public one)
const ours = (e) => !/^INFO:|MIME type of "text\/html"/.test(e);
// the live site answers only so many requests a minute, and every start asks for all files
const live = process.argv.includes('--url'), breath = () => new Promise((ok) => setTimeout(ok, live ? 22000 : 0));
const again = async (page) => { await breath(); await page.reload(); };
const helpers = ({ page, settle }) => ({
  album: async () => { await page.evaluate(() => { if (!document.getElementById('album').classList.contains('active')) document.getElementById('open-album').click(); }); await page.waitForSelector('.aitem'); await settle(500); },
  cards: () => page.evaluate(() => [...document.querySelectorAll('#a-grid .aitem')].filter((c) => c.offsetParent).map((c) => c.querySelector('.sbadge')?.offsetParent ? c.querySelector('.sbadge').textContent : '')),
  names: () => page.evaluate(async () => (await (await import('./album.js')).listItems()).map((x) => `${x.name}${x.flag ? `:${x.flag}` : ''}`)),
  marks: () => page.evaluate(() => [...document.querySelectorAll('.keep-strip button')].map((b) => b.lastChild.textContent)),
  measured: () => page.waitForFunction(() => [...document.querySelectorAll('.keep-strip button')].some((b) => b.lastChild.textContent === '推荐'), null, { timeout: 40000 }),
});

try {
  const app = await openApp({ port: 34500, prefs: { autoDownload: true }, init: () => { window.__down = []; const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) window.__down.push(this.download); else click.call(this); }; } });
  try {
    const { page, text, toast, clearToast, settle, load, shot } = app, { album, cards, names, marks, measured } = helpers(app);
    await load(); await fill(page); await album();
    check(JSON.stringify(await cards()) === '["3 张 · 去挑","10 张 · 去挑",""]', `one card a scene: ${await cards()}`);
    check(await page.locator('#a-bin').isHidden(), '最近删除 is not offered while it is empty');
    await shot('album');
    await page.click('#a-select'); check((await cards()).length === 14, 'choosing several: every photo can be reached');
    await page.click('.batch-head button:last-child'); await settle(200); check((await cards()).length === 3, 'and they lie on one card again');
    await page.click('.tabs.picks button:nth-child(3)'); await settle(100); check((await cards()).length === 14, '未标 shows them one by one');
    await page.click('.tabs.picks button:nth-child(1)');

    // ---------- the large picture ----------
    await page.locator('.stack').nth(1).click(); await page.waitForSelector('#keep.active .keep-strip button'); await settle(600);
    check(await text('.keep-top span[role=status]') === '1 / 10' && await text('.keep-top small') === '第 1 组，共 2 组', `${await text('.keep-top span[role=status]')} · ${await text('.keep-top small')}`);
    check(await page.locator('#keep .btn.solid').isDisabled(), 'nothing is kept yet: nothing can be taken away');
    await measured();
    const m = await marks();
    check(m[3] === '推荐' && m[2] === '糊' && m[6] === '糊' && m.filter(Boolean).length === 3, `hints: ${m.map((x) => x || '-').join(' ')}`);
    const box = await page.locator('#keep .r-media').boundingBox(), y = box.y + box.height / 2;
    await page.mouse.move(300, y); await page.mouse.down(); await page.mouse.move(180, y, { steps: 5 }); await page.mouse.move(60, y, { steps: 5 }); await page.mouse.up(); await settle(700);
    check(await text('.keep-top span[role=status]') === '2 / 10', 'a swipe goes to the next one');
    await page.mouse.move(120, y - 60); await page.mouse.wheel(0, -400); await page.mouse.wheel(0, -400); await page.mouse.wheel(0, -400); await settle(200);
    const at = () => page.evaluate(() => document.querySelector('.keep-photo').style.transform), z = await at();
    await page.locator('.keep-strip button').nth(3).click(); await settle(600);
    check(/scale\(1\.[3-9]/.test(z) && await at() === z && await text('.keep-top span[role=status]') === '4 / 10', `zoomed in it stays on the spot: ${z}`);
    check(await text('.keep-tag') === '推荐 · 最清楚', 'the suggested one says so');
    await page.click('#keep .btn.line'); await settle(100);
    check(await text('#keep .btn.solid') === '留 1 张，收走 9 张' && await text('#keep .btn.line') === '已留这张', await text('#keep .btn.solid'));
    await page.evaluate(() => document.dispatchEvent(new Event('x'))); await page.mouse.dblclick(200, y); await settle(500); await shot('keep');
    for (const [w, h] of [[360, 640], [844, 390], [1280, 800], [390, 844]]) {
      await page.setViewportSize({ width: w, height: h }); await settle(250);
      check(await page.evaluate(() => { const b = [...document.querySelectorAll('#keep .btn, #keep .keep-out, #keep .glyph:not(.pager-arrow)')].map((e) => e.getBoundingClientRect()), p = document.querySelector('#keep .r-media').getBoundingClientRect(); return b.every((r) => r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.top >= 0) && p.height > innerHeight * 0.4 && document.documentElement.scrollWidth <= innerWidth; }), `it fits ${w} × ${h}`);
    }

    // ---------- done, the next series, 撤销 ----------
    await clearToast(); await page.click('#keep .btn.solid');
    check(/留了 1 张，收走 9 张/.test(await toast(/收走/)), await text('#toast')); await settle(500);
    check(await text('.keep-top small') === '第 2 组，共 2 组' && await text('.keep-top span[role=status]') === '1 / 3', 'then comes the next series');
    check(JSON.stringify((await names()).filter((x) => /one/.test(x))) === '["one-3.jpg:pick"]', 'one is left, as 留用');
    check((await page.evaluate(() => window.__down)).join() === 'one-3-original.jpg', `its original is downloaded: ${await page.evaluate(() => window.__down)}`);
    await page.click('#toast button'); await toast(/已恢复/); await settle(600);
    check((await names()).filter((x) => /^one-\d.jpg$/.test(x)).length === 10 && await text('.keep-top span[role=status]') === '1 / 10', '撤销: all ten, to choose again');
    await page.click('.keep-out'); await settle(500);
    check(await text('.keep-top span[role=status]') === '1 / 9', '不算这一组: it is on its own');
    await page.click('#keep .btn.line'); await page.locator('.keep-strip button').nth(4).click(); await settle(400); await page.click('#keep .btn.line');
    check(await text('#keep .btn.solid') === '留 2 张，收走 7 张', 'two can be kept');
    await page.click('#keep .btn.solid'); await settle(800); await page.click('#keep .keep-top .glyph'); await settle(500);
    check(JSON.stringify(await cards()) === '["3 张 · 去挑","","","",""]', `back in the album: ${JSON.stringify(await cards())}`);
    await clearToast(); await shot('album-after');

    // ---------- 最近删除 ----------
    check(await text('#a-bin small') === '7', 'seven are in 最近删除');
    await again(page); await page.waitForFunction(() => document.getElementById('video').videoWidth > 0); await album();
    await page.click('#a-bin'); await settle(400); await shot('bin');
    check(await page.locator('#bin-grid .aitem').count() === 7 && await text('#bin-grid .cap') === '还有 30 天', 'they are still there after a restart, for 30 days');
    await page.locator('#bin-grid .aitem').first().click(); await toast(/已放回相册/); await settle(300);
    check(await page.locator('#bin-grid .aitem').count() === 6 && (await names()).length === 8, 'a tap brings one back');
    await page.evaluate(async () => { const g = JSON.parse(localStorage.getItem('paidao.gone')), id = Object.keys(g)[0]; g[id] -= 31 * 864e5; localStorage.setItem('paidao.gone', JSON.stringify(g)); });
    await again(page); await settle(1500);
    check(await page.evaluate(async () => (await (await import('./album.js')).binItems()).length) === 5, 'after 30 days it is gone for good');
    await album(); await page.click('#a-bin'); await settle(300); await page.click('#bin-clear'); await page.click('#bin .ed-sheet .btn.solid'); await toast(/已清空/); await settle(300);
    check(await page.locator('#bin-grid .aitem').count() === 0 && await page.locator('#bin-tools').isHidden(), '全部删掉 empties it');
    await page.click('#bin .nav-back'); await settle(400); check(await page.locator('#a-bin').isHidden() && (await names()).length === 8, 'the album is untouched');

    // ---------- 连拍, and straight on to choosing ----------
    await again(page); await page.waitForFunction(() => document.getElementById('video').videoWidth > 0); await settle(900); await clearToast();
    const sh = await page.locator('#shutter').boundingBox();
    await page.mouse.move(sh.x + sh.width / 2, sh.y + sh.height / 2); await page.mouse.down(); await settle(1600); await page.mouse.up();
    const burst = await toast(/都存好了/), n = Number(/连拍 (\d+)/.exec(burst)?.[1]);
    await page.click('#toast button'); await page.waitForSelector('#keep.active .keep-strip button'); await settle(500);
    check(n >= 3 && await page.locator('.keep-strip button').count() === n, `${burst}: all ${n} are there to choose from`);
    await page.evaluate(() => window.__paidaoBack()); await settle(900);
    check(await page.evaluate(() => document.getElementById('camera').classList.contains('active') && document.getElementById('video').videoWidth > 0), "Android's back button: the camera again");
    await page.click('#cam-last'); await page.waitForSelector('#edit .flagbar .many:not([hidden])'); await shot('many');
    check(await text('#edit .flagbar .many') === `${n} 张 · 去挑`, `under the photo just taken: ${await text('#edit .flagbar .many')}`);
    await page.click('#edit .flagbar .many'); await page.waitForSelector('#keep.active .keep-strip button'); await settle(500);
    check(await text('.keep-top span[role=status]') === `${n} / ${n}`, 'it goes to choosing, at this photo');
    await page.click('#keep .btn.line'); await page.click('#keep .btn.solid'); await toast(/收走/); await settle(600);
    check(await text('.keep-top span[role=status]') === '1 / 3', 'the series that still waits comes next');
    await page.click('#keep .keep-top .glyph'); await settle(500);
    check(await page.evaluate(() => document.getElementById('album').classList.contains('active')), '✕ ends in the album');
    const errors = app.errors.filter((e) => ours(e));
    check(!errors.length, `no errors in the page${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  } finally { await app.close(); }

  // ======== in the app ========
  for (const how of ['trashed', 'deleted']) { // a newer Android; the iPhone and Android 10, where nothing comes back out of the phone's bin
    const shell = await openApp({ port: how === 'trashed' ? 34600 : 34700, initArg: how, init: (kind) => {
      const G = window.__gallery = JSON.parse(localStorage.getItem('g') || '{"files":{},"bin":{},"n":0}'), open = {}, keep = () => localStorage.setItem('g', JSON.stringify(G));
      const bridge = {
        info: () => '{"versionName":"1.0.200","versionCode":200}', cameras: () => '[]',
        saveBegin: (name) => { const id = `f${++G.n}`; open[id] = name; return id; }, saveChunk: () => true, saveAbort: () => {},
        saveEnd: (id) => { const uri = `content://media/${id}`; G.files[uri] = open[id]; keep(); return uri; }, galleryFind: () => '',
        galleryTrash: (uri, on) => {
          if (on) { if (!G.files[uri]) return 'gone'; if (kind === 'trashed') G.bin[uri] = G.files[uri]; delete G.files[uri]; keep(); return kind; }
          if (!G.bin[uri]) return ''; G.files[uri] = G.bin[uri]; delete G.bin[uri]; keep(); return 'restored';
        },
      };
      window.PaidaoNative = new Proxy(bridge, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' ? () => '' : undefined) });
    } });
    try {
      const { page, text, toast, settle } = shell, { album, names } = helpers(shell), files = () => page.evaluate(() => Object.values(window.__gallery.files).sort().join());
      await breath(); await page.goto(shell.base); await settle(1500);
      const uri = (i) => `content://old/${i}`, more = Object.fromEntries([0, 1, 2, 3].map((i) => [`one-${i}.jpg`, { galleryUri: uri(i), galleryUris: [uri(i)] }]));
      await page.evaluate(() => { for (let i = 0; i < 4; i++) window.__gallery.files[`content://old/${i}`] = `one-${i}.jpg`; });
      await fill(page, { n: 4, soft: [], more }); await album();
      await page.locator('.stack').nth(1).click(); await page.waitForSelector('#keep.active'); await settle(600);
      await page.click('#keep .btn.line'); await page.click('#keep .btn.solid'); await toast(/收走 3 张/); await settle(500);
      check(await files() === 'one-0-original.jpg,one-0.jpg', `${how}: the kept one and its original are in the phone's gallery: ${await files()}`);
      await again(page); await settle(1500); await album(); await page.click('#a-bin'); await settle(300); await page.click('#bin-all'); await toast(/3 个都放回/); await settle(400);
      check(await files() === 'one-0-original.jpg,one-0.jpg,one-1.jpg,one-2.jpg,one-3.jpg' && (await names()).filter((x) => /one/.test(x)).length === 4, `${how}: all are back, there too: ${await files()}`);
      await page.click('#bin .nav-back'); await settle(500); await page.evaluate(() => { document.getElementById('a-raw').click(); }); await toast(/原图只留在/);
      check(await page.evaluate(() => JSON.parse(localStorage.getItem('paidao.prefs')).keepRaw) === false && !(await page.locator('#a-raw').evaluate((e) => e.closest('.switch').hidden)), `${how}: 同时存原图 can be turned off`);
      await page.evaluate(async () => { const { listItems } = await import('./album.js'), { keepOriginal } = await import('./gallery.js'); await keepOriginal((await listItems()).find((x) => x.name === 'one-1.jpg')); });
      check(!/one-1-original/.test(await files()), 'then no original goes out');
      const errors = shell.errors.filter((e) => ours(e));
      check(!errors.length, `no errors in the app${errors.length ? `: ${errors.join(' | ')}` : ''} ${await text('#none')}`);
    } finally { await shell.close(); }
  }
} catch (e) { crashed(e); }
end();
