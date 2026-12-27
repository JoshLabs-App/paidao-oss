// Walks the modules AI 修图 and 证件照 (web/modules.js, web/makeover.js) in a headless Chrome. The camera
// shows an example photo. AI 修图 gets a made-up answer unless --real is given (that uses the day's
// free allowance and needs a server with /api); 证件照 runs the real models (needs the internet).
//   npm run walk:makeover [-- --shots <dir>] [-- --url <url>] [-- --real]
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';
const lib = await import(pathToFileURL(join(homedir(), 'bin/flow-test-lib.mjs')).href);
const { chromium } = await import(pathToFileURL(lib.findPlaywright()).href);
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const out = arg('--shots'), real = process.argv.includes('--real');
if (out) mkdirSync(out, { recursive: true });
let base = arg('--url'), server = null;
if (!base) {
  const port = 36100 + Math.floor(Math.random() * 90);
  server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url))], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  base = `http://localhost:${port}/`;
  await new Promise((ok) => setTimeout(ok, 800));
}
const fails = [];
const check = (ok, what) => { console.log(ok ? '  ok  ' : '  FAIL', what); if (!ok) fails.push(what); };
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await ctx.addInitScript(() => {
    const c = document.createElement('canvas'); c.width = 1080; c.height = 1440;
    const g = c.getContext('2d'); let img = null, n = 0;
    window.__show = async (u, zoom = 1, dy = 0) => { const i = new Image(); i.src = u; await i.decode(); img = { i, zoom, dy }; };
    setInterval(() => { g.fillStyle = '#777'; g.fillRect(0, 0, 1080, 1440); if (img) g.drawImage(img.i, 540 - 540 * img.zoom, img.dy * 1440, 1080 * img.zoom, 1440 * img.zoom); g.fillStyle = n++ % 2 ? '#000' : '#fff'; g.fillRect(0, 0, 2, 2); }, 40);
    navigator.mediaDevices.getUserMedia = async () => c.captureStream(25);
  });
  const page = await ctx.newPage(), errors = [], sent = [];
  let answer = 200, limited = 0;
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('response', async (r) => { if (r.request().method() === 'POST' && r.status() === 429) limited++; if (r.request().method() === 'POST' && !r.ok()) console.log('  note', r.status(), await r.text().catch(() => '')); });
  page.on('requestfailed', (r) => { if (r.url().includes('/api/')) console.log('  note', r.method(), r.failure()?.errorText); });
  page.on('request', (r) => { if (r.method() === 'POST') sent.push(r.url()); });
  if (!real) await page.route('**/api/ai-photo**', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: { left: 15 } });
    if (answer === 'limit') { answer = 200; return r.fulfill({ status: 429, contentType: 'text/html', headers: { 'retry-after': '1' }, body: '<!doctype html>' }); }
    if (answer !== 200) return r.fulfill({ status: answer, json: { error: answer === 422 ? 'wish' : 'day' } });
    return setTimeout(() => r.fulfill({ contentType: 'image/jpeg', body: readFileSync(new URL('../web/samples/cheer.jpg', import.meta.url)) }), 500);
  });
  const shot = async (name) => { if (out) await page.screenshot({ path: join(out, `${name}.png`) }); };
  const text = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent || '', sel);
  const items = () => page.evaluate(async () => (await (await import('./album.js')).listItems()).map((i) => ({ name: i.name, w: i.w, h: i.h, size: i.blob.size, made: i.made })));
  const narrow = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const shoot = async () => { const n = (await items()).length; await page.click('#shutter'); await page.waitForFunction(async (k) => (await (await import('./album.js')).listItems()).length > k, n); };
  const module = async (id) => { await page.click('#cam-modules'); await page.click(`#modules [data-module=${id}]`); };

  await page.goto(base);
  await page.waitForFunction(() => document.getElementById('video')?.videoWidth > 0, null, { timeout: 15000 });
  await page.evaluate(() => window.__show('samples/peace.jpg'));
  await page.waitForTimeout(400);
  await shot('camera');
  await shoot(); await page.waitForTimeout(600);
  check(await page.isVisible('#camera') && !(await page.isVisible('#after')), 'a photo is only a photo: nothing is offered after it');

  console.log('模块');
  await page.click('#cam-modules'); await page.waitForTimeout(400); await shot('modules');
  check((await page.locator('#modules .mod-list b').allTextContents()).join() === '相册,姿势参考,AI 修图,证件照' && await narrow(), 'the album and three modules');
  await page.evaluate(() => window.__paidaoBack());
  check(!(await page.isVisible('#modules')) && await page.isVisible('#camera'), 'the back button closes them');
  await module('id'); await page.waitForSelector('.mod-recent img'); await page.waitForTimeout(400); await shot('module-photo');
  check(await narrow(), 'choosing a photo: no sideways overflow');
  await page.click('#modules [data-from=camera]');
  check(/证件照：拍一张/.test(await text('#after')) && await page.isVisible('#after'), '拍一张: the picture says what the next photo is for');
  await page.waitForTimeout(300); await shot('waiting');
  await page.click('#after button');
  check(!(await page.isVisible('#after')), 'tapped: taken back');
  await module('ai');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#modules [data-from=phone]')]);
  await chooser.setFiles(fileURLToPath(new URL('../web/samples/peace.jpg', import.meta.url)));
  await page.waitForSelector('#make.active .mk-strip');
  await page.waitForFunction(() => document.querySelector('.mk-photo').width > 10);
  check((await items()).length === 2, 'one from the phone: added to the album and opened');
  await page.evaluate(() => window.__paidaoBack()); await page.waitForSelector('#camera.active');
  await page.waitForFunction(() => document.getElementById('video').videoWidth > 0);

  console.log('AI 修图');
  await module('ai'); await page.click('.mod-recent button');
  await page.waitForSelector('#make.active .mk-strip');
  await page.waitForFunction(() => document.querySelector('.mk-photo').width > 10);
  check(await page.locator('.mk-strip button').count() === 10 && await narrow(), '自己写 and nine templates, no sideways overflow');
  check(await page.isDisabled('.mk-actions .solid'), 'nothing to save yet');
  await page.click('.mk-strip [data-t=golden]');
  await page.waitForSelector('#make .sheet'); await page.waitForTimeout(400); await shot('agree');
  await page.click('#make .sheet .line');
  check(!sent.length, 'refused: nothing is sent');
  await page.click('.mk-strip [data-t=golden]');
  await page.click('#make .sheet .solid');
  await page.waitForFunction(() => !document.querySelector('.mk-actions .solid').disabled, null, { timeout: 60000 });
  check(sent.length === 1 + limited && sent.every((u) => /t=golden$/.test(u)), 'agreed: one photo is sent');
  await page.waitForTimeout(300); await shot('ai');
  const pixel = () => page.evaluate(() => [...document.querySelector('.mk-photo').getContext('2d').getImageData(100, 100, 1, 1).data].join());
  const after = await pixel(), b = await page.locator('#make .mk-stage').boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
  const before = await pixel(); await page.mouse.up();
  check(before !== after && await pixel() === after, 'press and hold shows the photo before');
  await page.click('.mk-actions .solid');
  await page.waitForFunction(() => /修好的照片已/.test(document.getElementById('toast').textContent));
  let all = await items();
  check(all.length === 3 && all[0].made === 'AI' && !all[1].made, 'kept as a new photo, the first one stays');
  if (!real) {
    answer = 'limit';
    await page.click('.mk-strip [data-t=night]');
    await page.waitForFunction(() => document.querySelector('.mk-strip [data-t=night].on') && !document.querySelector('.mk-actions .solid').disabled, null, { timeout: 8000 });
    check(sent.length === 3, 'the website is busy for a moment: waits and sends it again by itself');
    answer = 429;
    await page.click('.mk-strip [data-t=sky]');
    await page.waitForFunction(() => /次数用完/.test(document.getElementById('toast').textContent));
    check(!(await page.isDisabled('.mk-actions .solid')), 'used up: says so, the finished picture is still there');
  }
  const before2 = sent.length;
  await page.click('.mk-strip [data-t=own]');
  await page.waitForSelector('.mk-wish'); await page.waitForTimeout(400); await shot('own-sheet');
  check(await narrow() && await page.isDisabled('.mk-top .solid'), '自己写: nothing to send yet');
  // Pixel XL, 2026-12-23: 411×691, the keyboard takes everything below 367
  const go = await page.locator('.mk-top .solid').boundingBox();
  check(go.y + go.height < 340, `the keyboard does not cover 开始改 (ends at ${Math.round(go.y + go.height)})`);
  await page.fill('.mk-wish', '写到一半');
  await page.evaluate(() => window.__paidaoBack());
  check(!(await page.locator('.mk-wish').count()) && sent.length === before2, 'the back button closes it, nothing is sent');
  await page.click('.mk-strip [data-t=own]');
  check(await page.inputValue('.mk-wish') === '写到一半', 'closed by accident: the words are still there');
  await page.click('.mk-ideas button'); check(await page.inputValue('.mk-wish') === '背景换成海边', 'an example fills the box');
  answer = 200;
  await page.fill('.mk-wish', '背景换成海边，傍晚'); await page.press('.mk-wish', 'Enter');
  await page.waitForFunction(() => document.querySelector('.mk-strip [data-t=own].on') && !document.querySelector('.mk-actions .solid').disabled, null, { timeout: 60000 });
  check(sent.length > before2 && /t=own$/.test(sent.at(-1)) && /「背景换成海边，傍晚」/.test(await text('.mk-panel .mk-note')), '自己写: sent, the sentence is shown and is not in the address');
  await page.waitForTimeout(300); await shot('own');
  await page.click('.mk-strip [data-t=own]');
  check(await page.inputValue('.mk-wish') === '背景换成海边，傍晚', 'tapped again: the sentence is there to change');
  if (!real) {
    answer = 422;
    await page.fill('.mk-wish', '不行的要求'); await page.click('.mk-top .solid');
    await page.waitForFunction(() => /换个说法/.test(document.getElementById('toast').textContent));
    check(/傍晚/.test(await text('.mk-panel .mk-note')) && !(await page.isDisabled('.mk-actions .solid')), 'refused: says so, the picture before is still there');
  } else await page.evaluate(() => window.__paidaoBack());
  check(await page.evaluate(() => window.__paidaoBusy()), 'no app update while the page is open');
  await page.evaluate(() => window.__paidaoBack());
  await page.waitForFunction(() => document.getElementById('camera').classList.contains('active') && document.getElementById('video').videoWidth > 0);
  check(true, 'back to the camera');

  console.log('one photo for the module, whatever the shutter is set to');
  const drive = async (key, value) => { await page.click('#cam-hands'); await page.click(`#hands [data-set=${key}] [data-value="${value}"]`); await page.click('#hands-close'); };
  await drive('every', 2); await module('ai'); await page.click('#modules [data-from=camera]');
  let had = (await items()).length;
  await page.click('#shutter'); await page.waitForSelector('#make.active .mk-strip'); await page.waitForTimeout(2600);
  check((await items()).length === had + 1, '间隔拍摄 on: one photo is taken and opened');
  await page.waitForFunction(() => /照片已自动保存/.test(document.getElementById('toast').textContent)); // its colours follow meanwhile
  check((await page.evaluate(async () => (await (await import('./album.js')).listItems())[0].stale)) === undefined, 'and it is finished while the module is open');
  await page.evaluate(() => window.__paidaoBack()); await page.waitForFunction(() => document.getElementById('camera').classList.contains('active') && document.getElementById('video').videoWidth > 0);
  await drive('every', 0); await module('ai'); await page.click('#modules [data-from=camera]'); had = (await items()).length;
  const b2 = await page.locator('#shutter').boundingBox();
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2); await page.mouse.down(); await page.waitForTimeout(1200);
  check((await items()).length === had, 'the shutter held: no 连拍');
  await page.mouse.up(); await page.waitForSelector('#make.active .mk-strip');
  check((await items()).length === had + 1, 'one when it is let go');
  await page.evaluate(() => window.__paidaoBack()); await page.waitForFunction(() => document.getElementById('camera').classList.contains('active') && document.getElementById('video').videoWidth > 0);
  await page.click('#modes [data-mode=video]'); await page.click('#shutter'); await page.waitForTimeout(1200); had = (await items()).length;
  await module('id'); await page.click('#modules [data-from=camera]'); await page.waitForFunction(async (k) => (await (await import('./album.js')).listItems()).length > k, had);
  check(!(await page.evaluate(() => document.getElementById('camera').classList.contains('recording') || document.getElementById('camera').classList.contains('video-mode'))), 'asked for while a video is recorded: the video ends and is kept, the next is a photo');
  await page.click('#after button');

  console.log('证件照');
  await page.evaluate(() => window.__show('samples/arms-crossed.jpg', 2, 0.12));
  await page.waitForTimeout(400);
  await module('id'); await page.click('#modules [data-from=camera]');
  await shoot(); await page.waitForSelector('#make.active');
  await page.waitForFunction(() => !document.querySelector('.mk-actions .solid').disabled, null, { timeout: 90000 });
  const size = () => page.evaluate(() => { const c = document.querySelector('.mk-photo'); return `${c.width}x${c.height}`; });
  const corner = () => page.evaluate(() => [...document.querySelector('.mk-photo').getContext('2d').getImageData(4, 4, 1, 1).data].slice(0, 3).join());
  await page.waitForTimeout(300); await shot('id');
  check(await size() === '295x413' && await corner() === '255,255,255' && await narrow(), '一寸: 295×413 on white');
  await page.click('[data-c=blue]');
  check(await corner() === '67,142,219', 'blue background');
  await shot('id-blue');
  await page.click('.mk-actions .line');
  await page.waitForFunction(() => /冲印排版/.test(document.getElementById('toast').textContent));
  await page.click('[data-g=cn]');
  check(await size() === '358x441' && await page.evaluate(() => document.querySelector('[data-c=own]').classList.contains('on')), '身份证: 358×441, its own background');
  await shot('id-cn');
  await page.click('[data-c=white]');
  check(/可能不被接受/.test(await text('.mk-panel .mk-note')), 'changed background on official papers: warns');
  await page.click('.mk-actions .solid');
  await page.waitForFunction(() => /证件照已/.test(document.getElementById('toast').textContent));
  all = await items();
  check(all[0].w === 358 && all[0].size <= 60000 && all[1].made === '排版' && all[1].w === 1800, `身份证 ${Math.round(all[0].size / 1000)} KB, the sheet is 6 inches`);
  await page.click('#make .ed-top .glyph');
  await page.waitForSelector('#camera.active');

  console.log('from the editor');
  await page.click('#cam-last'); await page.waitForSelector('#edit.active');
  check(await narrow() && await page.locator('.ed-tools button').count() === 9, 'nine tools fit');
  await page.waitForTimeout(500); await shot('editor');
  await page.click('.ed-tools [data-tool=ai]');
  await page.waitForSelector('#make.active'); await page.waitForFunction(() => document.querySelector('.mk-photo').width === 358);
  check(true, 'the editor hands its photo over');
  await page.setViewportSize({ width: 1280, height: 800 }); await page.waitForTimeout(400);
  check(await narrow(), '1280: no sideways overflow'); await shot('wide');
  check(!errors.length, `no page errors ${errors.join(' | ')}`);
  console.log(fails.length ? `FAILED ${fails.length}: ${fails.join('; ')}` : 'ALL OK');
  if (fails.length) process.exitCode = 1;
} catch (e) {
  console.log('WALK ERROR', e.message.split('\n').slice(0, 6).join('\n'));
  process.exitCode = 1;
} finally { await browser.close(); server?.kill(); }
