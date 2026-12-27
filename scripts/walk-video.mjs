// Walks 视频修图 in a headless Chrome with real touches: a recorded clip opens in the editor, plays
// with a slider moved while it runs, gets its start and end cut off, is left and opened again,
// exported (the file is played back and measured: length, colours, sound), cancelled half way,
// exported again while the clip runs at half speed (a phone that cannot keep up), and reset to
// the recording. Exit code 1 on a failure.
//   npm run walk:video [-- --shots <dir>] [-- --url <url>]
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';
const lib = await import(pathToFileURL(join(homedir(), 'bin/flow-test-lib.mjs')).href);
const { chromium } = await import(pathToFileURL(lib.findPlaywright()).href);
import { makeClip, look as lookAt, itemFacts, playedBack } from './video-probe.mjs';
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const out = arg('--shots');
if (out) mkdirSync(out, { recursive: true });
let base = arg('--url'), server = null;
if (!base) {
  const port = 35700 + Math.floor(Math.random() * 90);
  server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url))], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  base = `http://localhost:${port}/`;
  await new Promise((ok) => setTimeout(ok, 800));
}
const fails = [];
const check = (ok, what) => { console.log(ok ? '  ok  ' : '  FAIL', what); if (!ok) fails.push(what); };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // the clip the editor plays is a <video> that is never on the page: remember it (window.__clip)
  // (with __sparse = n the page hears of every n-th frame only: a phone that leaves frames out); and count how often a frame of it is sent to the graphics card
  await page.addInitScript(() => {
    const told = HTMLVideoElement.prototype.requestVideoFrameCallback;
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (cb) {
      window.__clip = this;
      const pass = (now, about) => { if (window.__sparse && (window.__nth = (window.__nth || 0) + 1) % window.__sparse) told.call(this, pass); else cb(now, about); };
      return told.call(this, pass);
    };
    window.__sent = 0;
    for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) { if (!C) continue; const tex = C.prototype.texImage2D; C.prototype.texImage2D = function (...a) { if (a[a.length - 1] instanceof HTMLVideoElement) window.__sent++; return tex.apply(this, a); }; }
  });
  /** Open the site (again). The live site asks to slow down when pages come too fast: wait and ask again. */
  const load = async () => { for (let r = await page.goto(base); r?.status() === 429; r = await page.goto(base)) { console.log('  note the site asks to slow down (429), waiting'); await page.waitForTimeout(11000); } };
  await load();
  // A clip of about 6 s, 1280 × 720, with a tone (scripts/video-probe.mjs says what it shows). And one photo, older.
  const made = await page.evaluate(makeClip, { name: 'clip' });
  await page.evaluate(async () => {
    const { addItem } = await import('./album.js'), { canvasBlob, thumbOf } = await import('./files.js');
    const p = document.createElement('canvas'); p.width = 1080; p.height = 1440;
    const pg = p.getContext('2d'); pg.fillStyle = '#30a040'; pg.fillRect(0, 0, 1080, 1440);
    const jpg = await canvasBlob(p);
    await addItem({ type: 'photo', created: Date.now() - 1e4, raw: jpg, blob: jpg, thumb: await thumbOf(p, 1080, 1440), preset: 'natural', mime: 'image/jpeg', name: 'green.jpg' });
  });
  console.log(`录好的测试视频：${made.mime}，${Math.round(made.size / 1024)} KB`);

  const cdp = await ctx.newCDPSession(page);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const drag = async (x0, y0, x1, y1, { n = 8, ms = 16 } = {}) => {
    await touch('touchStart', [[x0, y0]]);
    for (let i = 1; i <= n; i++) { await touch('touchMove', [[x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n]]); await page.waitForTimeout(ms); }
    await touch('touchEnd', []);
  };
  const tap = async (x, y) => { await touch('touchStart', [[x, y]]); await touch('touchEnd', []); };
  const wait = (ms = 700) => page.waitForTimeout(ms);
  const shot = async (name) => { if (out) await page.screenshot({ path: join(out, `${name}.png`) }); };
  const look = () => page.evaluate(lookAt);
  const tools = () => page.evaluate(() => [...document.querySelectorAll('.ed-tools button')].map((b) => b.dataset.tool).join());
  const time = () => page.textContent('.ed-vtime');
  const keptLine = () => page.textContent('.ed-vkeptline');
  const facts = () => page.evaluate(itemFacts);
  /** x on the timeline for a time of the recording. */
  const trackX = async (t) => { const b = await page.locator('.ed-vline').boundingBox(), d = await page.evaluate(() => Number(document.querySelector('.ed-vtrack').getAttribute('aria-valuemax'))); return { x: b.x + b.width * t / d, y: b.y + b.height / 2, d }; };
  /** Drag an end of the kept part. `out` px: the finger lands that far outside the line (to the left when negative). */
  const moveEnd = async (fromT, toT, out = 0) => { const a = await trackX(fromT), b = await trackX(toT); await drag(a.x + out, a.y, b.x, b.y, { n: 10 }); await wait(500); };
  const openAlbum = async () => {
    await page.waitForSelector('#open-album', { state: 'attached' });
    await page.waitForFunction(() => { const a = document.getElementById('album'); if (!a.classList.contains('active')) document.getElementById('open-album').click(); return a.classList.contains('active'); }, null, { polling: 500, timeout: 30000 });
    await page.waitForSelector('.aitem'); await wait(300);
  };

  await load(); await wait(1500);
  console.log('打开');
  await openAlbum();
  await page.tap('.aitem'); await wait();
  check(await page.isVisible('#result') && await page.isVisible('#r-edit'), 'a video that was never edited opens in the viewer, with 编辑 beside 继续拍 and 存到手机');
  check(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, '390: the three buttons fit');
  await page.tap('#r-edit');
  await page.waitForSelector('.ed-vbar:not([hidden])', { timeout: 15000 }); await wait();
  check(await tools() === 'presets,trim,edit', `only 预设 / 剪辑 / 编辑 for a video (${await tools()})`);
  const first = await look();
  check(first.size === '1280x720' && first.part === 'red' && Math.abs(first.grey - 128) < 8, `the first frame is there, colours untouched (${JSON.stringify(first)})`);
  check(/^0:00 \/ 0:0[56]$/.test(await time()), `the clip knows how long it is (${await time()})`);
  check(await page.evaluate(() => document.getElementById('r-video').paused), 'the viewer\'s own player is quiet');

  console.log('播放和调色');
  await page.tap('.ed-vbar .glyph'); await wait(2700);
  const mid = await look();
  check(await page.getAttribute('.ed-vbar .glyph', 'aria-label') === '暂停' && mid.part === 'green', `it plays: after 2.7 s the picture is in the second part (${mid.part}, ${await time()})`);
  await page.tap('.ed-tools [data-tool=edit]'); await wait(400);
  check((await page.locator('#edit .ed-tabs [role=tab]').allTextContents()).join() === '亮度,颜色,效果,配置文件', `编辑 has 亮度 / 颜色 / 效果 / 配置文件 (${(await page.locator('#edit .ed-tabs [role=tab]').allTextContents()).join()})`);
  const tr = await page.locator('.ed-slider[data-key="Exposure2012"] .ed-track').boundingBox();
  await drag(tr.x + tr.width / 2, tr.y + tr.height / 2, tr.x + tr.width / 2 + 50, tr.y + tr.height / 2); await wait(300);
  const lit = await look(), t1 = await time();
  await wait(1200);
  check(lit.grey > 150 && await time() !== t1, `曝光 moved while it plays: the picture gets brighter and goes on playing (grey ${mid.grey} → ${lit.grey})`);
  await shot('video-edit-playing');
  await page.tap('.ed-vbar .glyph'); await wait(300);
  const t2 = await time(); await wait(600);
  check(await page.getAttribute('.ed-vbar .glyph', 'aria-label') === '播放' && await time() === t2, 'pause holds the frame');
  await page.tap('#edit .ed-tabs [data-tab=effects]'); await wait(300);
  const fx = await page.evaluate(() => [...document.querySelectorAll('#edit .ed-body .ed-slider')].map((s) => s.dataset.key));
  check(!fx.includes('Texture') && !fx.includes('Clarity2012') && fx.includes('Dehaze') && fx.includes('GrainAmount'), `效果 without 纹理 and 清晰度 (${fx.join()})`);
  await page.tap('[data-act=undo]'); await wait(400);
  const undone = await look();
  await page.tap('[data-act=redo]'); await wait(400);
  check(Math.abs(undone.grey - 128) < 8 && (await look()).grey > 150, `撤销 and 重做 repaint the frame that stands still (${undone.grey} → ${(await look()).grey})`);
  await page.tap('.ed-tools [data-tool=presets]'); await wait(500);
  check(!(await page.locator('.ed-presethead').textContent()).includes('滤镜'), 'no 拍到 filters among a video\'s presets');

  console.log('剪辑');
  await page.tap('.ed-tools [data-tool=trim]'); await wait(400);
  check(await page.isVisible('.ed-vend.from') && await page.isVisible('.ed-vend.to') && /保留整段/.test(await keptLine()), `剪辑 shows a handle at each end (${await keptLine()})`);
  await moveEnd(0, 2.5, -11);
  const cutA = await look();
  check(/保留 0:02\.[456] – /.test(await keptLine()) && cutA.part === 'green', `the start dragged to 2.5 s, taken 11px outside the line (a finger lands beside a handle as often as on it): the picture shows that frame (${await keptLine()}, ${cutA.part})`);
  const d = (await trackX(0)).d;
  await moveEnd(d, 4.5, 11);
  const cutB = await look();
  check(/– 0:04\.[456]，共 [12]\.\d 秒/.test(await keptLine()) && cutB.part === 'blue', `the end dragged to 4.5 s, taken from outside too (${await keptLine()}, ${cutB.part})`);
  await shot('video-trim');
  const at3 = await trackX(3.2); await tap(at3.x, at3.y); await wait(500);
  await page.tap('.ed-trim .ed-chips button:first-child'); await wait(400);
  check(/保留 0:03\.[123] – /.test(await keptLine()), `设为开头 at 3.2 s (${await keptLine()})`);
  await page.tap('[data-act=undo]'); await wait(400);
  check(/保留 0:02\.[456] – 0:04\.[456]/.test(await keptLine()), `撤销 gives the cut before (${await keptLine()})`);
  await page.tap('.ed-tools [data-tool=trim]'); await wait(400);
  check(/^0:00 \/ 0:0[12]$/.test(await time()) && !(await page.isVisible('.ed-vend.from')), `closed: the time counts inside the kept part (${await time()})`);
  await page.tap('.ed-vbar .glyph');
  const seen = new Set();
  for (let i = 0; i < 14; i++) { await wait(250); seen.add((await look()).part); }
  await page.tap('.ed-vbar .glyph'); await wait(300);
  check(!seen.has('red') && seen.has('green') && seen.has('blue'), `playing goes round inside the kept part only (${[...seen].join()})`);

  console.log('离开再打开');
  await page.tap('[data-act=back]'); await page.waitForSelector('#album.active'); await wait(500);
  const kept = await facts();
  check(kept.edited && kept.stale && kept.trim && !kept.raw && Math.abs(kept.seconds - 2) < 0.3 && Math.abs(kept.clip - 6.3) < 0.01 && kept.exposure > 0, `leaving keeps numbers only: no new file yet (${JSON.stringify(kept)})`);
  check(/00:02/.test(await page.textContent('.aitem .vbadge')) && await page.locator('.aitem').first().locator('.ebadge').count() === 1, `the album shows the kept length and the edit mark (${await page.textContent('.aitem .vbadge')})`);
  await shot('video-album');
  await page.tap('.aitem');
  await page.waitForSelector('.ed-vbar:not([hidden])', { timeout: 15000 }); await wait();
  const again = await look();
  check(await page.isVisible('#edit') && again.grey > 150 && again.part === 'green' && /^0:00 \/ 0:0[12]$/.test(await time()), `an edited video opens in the editor, as it was left (${JSON.stringify(again)}, ${await time()})`);

  console.log('导出');
  await page.tap('[data-act=share]'); await wait(600);
  check((await page.textContent('.ed-sheet h2')) === '正在导出视频', 'sharing an edited video exports it first');
  await shot('video-export');
  await page.waitForFunction(() => document.querySelector('.ed-sheet h2')?.textContent === '导出好了', null, { timeout: 20000 }).catch(() => {});
  check((await page.textContent('.ed-sheet h2').catch(() => '')) === '导出好了', 'the export finishes');
  await shot('video-export-done');
  const exported = await facts();
  check(!exported.stale && exported.raw === made.size && exported.blob > 0 && exported.blob !== exported.raw, `the new file sits in front, the recording is kept (${JSON.stringify(exported)})`);
  const file = await page.evaluate(playedBack);
  check(file.dur > 1.5 && file.dur < 2.7 && file.w === 1280 && file.h === 720, `the file is the kept part, about 2 s, full size (${file.dur.toFixed(2)} s, ${file.w}×${file.h})`);
  check(file.a.part === 'green' && file.b.part === 'blue' && file.a.grey > 150, `with the edit in the picture (${JSON.stringify(file.a)} … ${JSON.stringify(file.b)})`);
  check(file.loud > 0.02, `and the clip's sound (loudness ${file.loud.toFixed(3)})`);
  check(file.lengths, 'and the file says how long its tracks are (what a phone\'s gallery reads)');
  await page.tap('.ed-sheet .actions .btn.line'); await wait(300);
  await page.tap('[data-act=share]'); await wait(500);
  check(!(await page.isVisible('.ed-sheet')) && await page.isVisible('#edit'), 'sharing again does not export again');

  console.log('取消导出');
  await page.tap('.ed-tools [data-tool=edit]'); await wait(300);
  await page.tap('#edit .ed-tabs [data-tab=light]'); await wait(300);
  const tc = await page.locator('.ed-slider[data-key="Contrast2012"] .ed-track').boundingBox();
  await drag(tc.x + tc.width / 2, tc.y + tc.height / 2, tc.x + tc.width / 2 + 40, tc.y + tc.height / 2); await wait(300);
  await page.tap('[data-act=share]'); await wait(700);
  await page.tap('.ed-sheet .actions .btn'); await wait(900);
  const cancelled = await facts();
  check(!(await page.isVisible('.ed-sheet')) && cancelled.blob === exported.blob && cancelled.stale, `取消 half way: the last export and the edit both stay (${JSON.stringify(cancelled)})`);
  await page.tap('.ed-vbar .glyph'); await wait(600);
  check(await page.getAttribute('.ed-vbar .glyph', 'aria-label') === '暂停', 'and the clip plays again');
  await page.tap('.ed-vbar .glyph'); await wait(300);

  console.log('跟不上的手机');
  // a phone that cannot play and record at once: the clip runs at half speed while it is exported
  await page.evaluate(() => { window.__clip.playbackRate = 0.5; });
  const t0 = Date.now();
  await page.tap('[data-act=share]'); await wait(600);
  await page.waitForFunction(() => document.querySelector('.ed-sheet h2')?.textContent === '导出好了', null, { timeout: 30000 }).catch(() => {});
  const slow = (await page.textContent('.ed-sheet h2').catch(() => '')) === '导出好了' ? await page.evaluate(playedBack) : null, took = (Date.now() - t0) / 1000;
  await page.evaluate(() => { window.__clip.playbackRate = 1; });
  check(!!slow && took > 3.5 && slow.dur > 1.5 && slow.dur < 2.7 && slow.b.part === 'blue', `a clip that runs at half speed takes twice as long to export (${took.toFixed(1)} s) but the file is as long as the clip (${slow ? slow.dur.toFixed(2) : '-'} s)`);
  check(!!slow && !/跟不上/.test(await page.textContent('.ed-sheet .ed-sheet-note')), 'and nothing is said about the picture: no frame was left out');
  if (slow) { await page.tap('.ed-sheet .actions .btn.line'); await wait(300); }
  // a clip whose next frame is a long time coming is not drawn again and again meanwhile (that kept a slow phone busy with one and the same frame)
  await page.tap('.ed-vbar .glyph'); await wait(400);
  await page.evaluate(() => { window.__clip.playbackRate = 0.1; }); await wait(300);
  const sent0 = await page.evaluate(() => window.__sent); await wait(2000);
  const sent = await page.evaluate(() => window.__sent) - sent0;
  await page.evaluate(() => { window.__clip.playbackRate = 1; });
  check(sent >= 2 && sent <= 16, `a clip that shows a new frame three times a second is drawn that often, not sixty times (${sent} in 2 s)`);
  await page.tap('.ed-vbar .glyph'); await wait(300);
  // a phone that leaves frames out: the export is still made, and the app says that the picture is not smooth
  await page.tap('.ed-tools [data-tool=edit]'); await wait(300);
  await page.tap('#edit .ed-tabs [data-tab=light]'); await wait(300);
  const tr2 = await page.locator('.ed-slider[data-key="Contrast2012"] .ed-track').boundingBox();
  await drag(tr2.x + tr2.width / 2, tr2.y + tr2.height / 2, tr2.x + tr2.width / 2 - 30, tr2.y + tr2.height / 2); await wait(300);
  await page.evaluate(() => { window.__sparse = 9; });
  await page.tap('[data-act=share]'); await wait(600);
  await page.waitForFunction(() => document.querySelector('.ed-sheet h2')?.textContent === '导出好了', null, { timeout: 30000 }).catch(() => {});
  const roughNote = await page.textContent('.ed-sheet .ed-sheet-note').catch(() => ''), rough = await page.evaluate(playedBack);
  await page.evaluate(() => { window.__sparse = 0; });
  check(/跟不上/.test(roughNote) && rough.dur > 1.5 && rough.dur < 2.7, `when every ninth frame only gets through, the export is as long as the clip (${rough.dur.toFixed(2)} s) and the app says so: ${roughNote}`);
  await page.tap('.ed-sheet .actions .btn.line').catch(() => {}); await wait(300);

  console.log('复位');
  await page.tap('[data-act=more]'); await wait(300);
  await page.locator('.ed-sheet-item', { hasText: '复位' }).tap(); await wait(300);
  await page.locator('.ed-sheet-item', { hasText: '全部' }).tap(); await wait(500);
  check(/^0:0\d \/ 0:0[56]$/.test(await time()) && Math.abs((await look()).grey - 128) < 8, `复位全部: the whole clip, colours untouched (${await time()})`);
  await page.tap('[data-act=back]'); await page.waitForSelector('#album.active'); await wait(500);
  const back = await facts();
  check(!back.edited && !back.stale && !back.raw && !back.clip && back.blob === made.size && back.seconds === 6.3 && back.name === `clip.${made.mime.includes('mp4') ? 'mp4' : 'webm'}`, `the item is the recording again, the export is gone (${JSON.stringify(back)})`);
  check(await page.locator('.aitem').first().locator('.ebadge').count() === 0, 'no edit mark in the album');
  await page.tap('.aitem'); await wait();
  check(await page.isVisible('#result'), 'and it opens in the viewer again');
  await page.evaluate(() => window.__paidaoBack()); await wait(500);

  console.log('竖的视频');
  // An upright clip, 720 × 960. It is drawn and recorded 768 wide: a width some phones' graphics cards hand back quickly (videoSize, core/lrvideo.js).
  const tall = await page.evaluate(makeClip, { name: 'tall', w: 720, h: 960, seconds: 2.2, tone: false });
  await load(); await wait(1200); await openAlbum();
  await page.tap(`.aitem[data-id="${tall.id}"]`); await wait();
  await page.tap('#r-edit'); await page.waitForSelector('.ed-vbar:not([hidden])', { timeout: 15000 }); await wait();
  const tallLook = await look();
  const tallFits = await page.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(), c = r('.ed-canvas'), bar = r('.ed-vbar'); return { over: document.documentElement.scrollWidth - innerWidth, shape: +(c.width / c.height).toFixed(3), under: bar.top >= c.bottom - 1 }; });
  check(tallLook.size === '768x1024' && tallLook.part === 'red' && Math.abs(tallLook.grey - 128) < 10, `720 × 960 is drawn 768 × 1024, colours untouched (${JSON.stringify(tallLook)})`);
  check(tallFits.over <= 0 && tallFits.under && Math.abs(tallFits.shape - 0.75) < 0.01, `and keeps its shape on the page (${JSON.stringify(tallFits)})`);
  await page.tap('.ed-tools [data-tool=edit]'); await wait(300);
  await page.tap('#edit .ed-tabs [data-tab=light]'); await wait(300);
  const tt = await page.locator('.ed-slider[data-key="Exposure2012"] .ed-track').boundingBox();
  await drag(tt.x + tt.width / 2, tt.y + tt.height / 2, tt.x + tt.width / 2 + 50, tt.y + tt.height / 2); await wait(300);
  await page.tap('[data-act=share]'); await wait(600);
  await page.waitForFunction(() => document.querySelector('.ed-sheet h2')?.textContent === '导出好了', null, { timeout: 30000 }).catch(() => {});
  const tallFile = await page.evaluate(playedBack, tall.id);
  check(tallFile.w === 768 && tallFile.h === 1024 && tallFile.dur > 1.8 && tallFile.dur < 2.8 && tallFile.a.grey > 150 && tallFile.a.part === 'red' && tallFile.b.part === 'green', `its export is 768 × 1024 too, from its first colour to its last, with the edit (${tallFile.w}×${tallFile.h}, ${tallFile.dur.toFixed(2)} s, grey ${tallFile.a.grey}, ends ${tallFile.b.part})`);
  await page.tap('.ed-sheet .actions .btn.line').catch(() => {}); await wait(300);
  await page.evaluate(() => window.__paidaoBack()); await wait(600);
  await page.evaluate(async (id) => { await (await import('./album.js')).deleteItem(id); }, tall.id); // the album as it was, for what follows
  await load(); await wait(1200); await openAlbum();

  console.log('照片不受影响，宽屏');
  await page.locator('.aitem').nth(1).tap(); await wait(1200);
  check(await page.isVisible('#edit') && await tools() === 'presets,crop,edit,portrait,masks,heal,text,frame,ai' && !(await page.isVisible('.ed-vbar')), `a photo has its own tools and no timeline (${await tools()})`);
  await page.tap('.ed-tools [data-tool=edit]'); await wait(300);
  check((await page.locator('#edit .ed-tabs [role=tab]').count()) === 8, `and all of 编辑's tabs (${await page.locator('#edit .ed-tabs [role=tab]').count()})`);
  await page.evaluate(() => window.__paidaoBack()); await wait(200); await page.evaluate(() => window.__paidaoBack()); await wait(600);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.tap('.aitem'); await wait();
  await page.tap('#r-edit'); await page.waitForSelector('.ed-vbar:not([hidden])', { timeout: 15000 }); await wait();
  await page.tap('.ed-tools [data-tool=trim]'); await wait(400);
  const wide = await page.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const bar = r('.ed-vbar'), stage = r('.ed-stage'), panel = r('.ed-panel'); return { over: document.documentElement.scrollWidth - innerWidth, under: Math.abs(bar.top - stage.bottom) < 2, beside: bar.right <= panel.left + 1, barW: Math.round(bar.width) }; });
  check(wide.over <= 0 && wide.under && wide.beside, `1280: the timeline sits under the picture, beside the panel, nothing overflows (${JSON.stringify(wide)})`);
  await shot('video-wide');
  check(!errors.length, `no page errors ${errors.join(' | ')}`);
} finally { await browser.close(); server?.kill(); }
console.log(fails.length ? `${fails.length} failed` : 'all passed');
process.exit(fails.length ? 1 : 0);
