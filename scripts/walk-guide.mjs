// Walks the three entries (拍什么 / 运镜 / 摆姿势) like a person would, in a headless Chrome with a fake camera and made-up
// tilt readings: tap 美食's 短片 and shoot its 5 shots (each take stops by itself and is saved),
// angle and crooked-phone corrections, jumping between shots, photo templates ticked off, a
// classic move shot twice, a room held level, an interview answer without a clock, a wedding
// shot out of order with ticks that survive a reload, a pose still coaching, and no sideways
// overflow at 390 and 1280 px. Exit code 1 on a failure.
//
//   npm run walk                      starts its own dev server
//   npm run walk -- --shots <dir>     also saves screenshots there
//   npm run walk -- --url <url>       walk a server that is already running (e.g. the built dist/)
//
// Needs Chrome and Playwright (found the way ~/bin/flow-test-lib.mjs finds it). The 404s it
// prints for /vendor/* are normal: the pose model is not bundled in a dev checkout.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';
const lib = await import(pathToFileURL(join(homedir(), 'bin/flow-test-lib.mjs')).href);
const { chromium } = await import(pathToFileURL(lib.findPlaywright()).href);
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const out = arg('--shots');
if (out) mkdirSync(out, { recursive: true });
const shot = (page, name, opt = {}) => (out ? page.waitForTimeout(700).then(() => page.screenshot({ path: join(out, name), ...opt })) : null);
let base = arg('--url'), server = null;
if (!base) {
  const port = 35300 + Math.floor(Math.random() * 90);
  server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url))], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  base = `http://localhost:${port}/`;
  await new Promise((ok) => setTimeout(ok, 800));
}
const log = (...a) => console.log(...a);
const fails = [];
const check = (ok, what) => { log(ok ? '  ok  ' : '  FAIL', what); if (!ok) fails.push(what); };

const browser = await chromium.launch({ channel: 'chrome', headless: true,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['camera', 'microphone'] });
  // headless Chrome never answers a microphone request: hand the app a silent track instead
  await ctx.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (c) => (c?.audio && !c.video ? Promise.resolve(new AudioContext().createMediaStreamDestination().stream) : real(c));
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  ctx.on('response', (r) => { if (r.status() === 404) errors.push('404 ' + r.url()); });
  /** Made-up sensor readings: beta 90 = upright and level, 45 = pointing 45° down, 5 = lying flat. */
  const tilt = (beta, roll = 0, flat = false) => page.evaluate(([b, r, f]) => {
    window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta: b, gamma: 0 }));
    const rad = (r * Math.PI) / 180, ev = new Event('devicemotion');
    ev.accelerationIncludingGravity = f ? { x: 0, y: 0.8, z: 9.7 } : { x: 9.8 * Math.sin(rad), y: 9.8 * Math.cos(rad), z: 0.5 };
    window.dispatchEvent(ev);
  }, [beta, roll, flat]);
  const overflow = (p = page) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  const text = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent.trim() ?? null, sel);
  const count = (sel) => page.evaluate((s) => document.querySelectorAll(s).length, sel);
  const cls = () => page.evaluate(() => document.getElementById('camera').className);
  const warn = (on, ms = 6000) => page.waitForFunction((w) => document.getElementById('tip').classList.contains('warn') === w, on, { timeout: ms });
  const camera = (sel) => page.waitForFunction((s) => document.getElementById('camera').matches(s) && document.getElementById('video')?.videoWidth > 0, sel, { timeout: 15000 });
  const recording = (on, ms = 12000) => page.waitForFunction((w) => document.getElementById('camera').classList.contains('recording') === w, on, { timeout: ms });
  const toastHas = (word) => page.waitForFunction((w) => document.getElementById('toast').textContent.includes(w), word, { timeout: 8000 });
  const album = () => page.evaluate(async () => (await (await import('./album.js')).listItems())
    .map((it) => ({ type: it.type, guide: it.guide, shot: it.shot, seconds: it.seconds && +it.seconds.toFixed(1), size: it.blob?.size })));
  const library = async (tabNo) => {
    if (await page.evaluate(() => document.getElementById('camera').classList.contains('active'))) {
      if (await page.evaluate(() => document.getElementById('camera').classList.contains('guided'))) await page.click('#cam-close');
      await page.click('#cam-modules'); await page.click('#modules [data-module=pose]');
    } else if (!(await page.evaluate(() => document.getElementById('gallery').classList.contains('active')))) await page.click('#detail .nav-back');
    await page.waitForSelector('#gallery.active');
    await page.click(`#shelves button:nth-child(${tabNo})`);
  };

  await page.goto(base);
  await page.waitForFunction(() => document.getElementById('video')?.videoWidth > 0, null, { timeout: 15000 });
  log('1 camera opened'); check(await overflow() <= 0, 'camera 390: no sideways overflow');
  const wheel = (dy) => page.evaluate((d) => document.getElementById('stage').dispatchEvent(new WheelEvent('wheel', { deltaY: d, cancelable: true })), dy);
  const stop = () => text('#zooms .on');
  const z0 = await stop(); await wheel(-120); const z1 = await stop(); await wheel(120);
  check(z1 !== z0 && (await stop()) === z0, `the wheel zooms the picture in and back (${z0} → ${z1} → ${await stop()})`);
  check((await text('#zooms')).startsWith('24mm'), `the lens buttons are focal lengths (${await text('#zooms')})`);
  // the filter strip: every tile on screen shows the picture with its own filter; tapping and swiping choose
  const tiles = () => page.evaluate(() => [...document.querySelectorAll('#filters canvas')].slice(0, 5).map((c) => { const d = c.getContext('2d').getImageData(0, 0, 96, 96).data; let n = 0; for (let i = 0; i < d.length; i += 4) n += d[i] + 2 * d[i + 1] + 3 * d[i + 2]; return d[3] ? n : 0; }));
  const chosen = () => page.evaluate(() => document.querySelector('#filters .on')?.dataset.preset);
  await page.evaluate(() => { document.getElementById('filters').scrollLeft = 0; });
  await page.waitForTimeout(4000);
  const t5 = await tiles();
  check(t5.every(Boolean) && new Set(t5).size >= 4, `the filter tiles are pictures, each with its own filter (${t5.join(' ')})`);
  await page.click('#filters [data-preset=lr-josh]');
  check(await chosen() === 'lr-josh', 'tapping a tile chooses that filter');
  const swipe = (dx) => page.evaluate((d) => {
    const s = document.getElementById('stage'), t = (x) => new Touch({ identifier: 1, target: s, clientX: x, clientY: 300 });
    s.dispatchEvent(new TouchEvent('touchstart', { touches: [t(200)], changedTouches: [t(200)] }));
    s.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [t(200 + d)] }));
  }, dx);
  await swipe(-90); const c1 = await chosen(); await swipe(90); const c2 = await chosen(); await swipe(-20);
  check(c1 === 'lr-josh-1' && c2 === 'lr-josh' && await chosen() === 'lr-josh', `swiping the picture steps to the next filter and back (${c1}, ${c2})`);
  check(await page.evaluate(() => { const s = document.getElementById('stage'), m = document.getElementById('mat'); return s.offsetWidth > 100 && s.offsetWidth <= m.clientWidth && s.offsetHeight <= m.clientHeight; }), 'the picture fits inside its mat');

  await page.click('#cam-modules'); await page.click('#modules [data-module=pose]');
  await page.waitForSelector('#gallery.active');
  const row = (sel) => page.evaluate((q) => [...document.querySelectorAll(q)].map((b) => b.textContent + (b.classList.contains('on') ? '*' : '')), sel);
  const shown = (sel) => page.evaluate((q) => { const el = document.querySelector(q); return !!el && !el.hidden && el.offsetHeight > 0; }, sel);
  const cards = await row('#grid .plate b');
  log('2 library entries:', (await row('#shelves button')).join(' | ')); log('  cards:', cards.join(' | '));
  check((await row('#shelves button')).join() === '拍什么*,运镜,摆姿势', 'three big entries, 拍什么 is open first');
  check(!(await shown('#cats')), 'the pose categories are not shown under 拍什么');
  check(cards.slice(0, 10).join() === '美食,风光,旅行,亲子,展厅,家居,房子,产品,人物采访,婚礼', 'the ten subjects JOSHUA named come first');
  check(await count('#grid .plate .acts button') === 10 * 2 + 4, 'every subject has its 照片 / 短片 buttons');
  check(await overflow() <= 0, 'library 390: no sideways overflow');
  await shot(page, 'lib-390.png');
  await page.click('#shelves button:nth-child(3)');
  const cats = await row('#cats button');
  check(await shown('#cats') && cats.length === 4 && cats[0].endsWith('*'), `摆姿势 shows its four categories (${cats.join(' | ')})`);
  const standing = (await row('#grid .plate b')).join();
  check(await count('#grid .plate') > 0 && await count('#grid .plate .acts') === 0, 'poses, without shoot buttons');
  await page.click('#cats button:nth-child(2)');
  check((await row('#grid .plate b')).join() !== standing && (await row('#cats button'))[1].endsWith('*'), 'the second category shows other poses');
  check(await overflow() <= 0, 'poses 390: no sideways overflow');
  await shot(page, 'poses-390.png');
  await page.click('#cats button:nth-child(1)');
  await page.click('#shelves button:nth-child(1)');

  // ---- tap 短片 on 美食: straight into the camera, no page to read first ----
  await page.click('#grid .plate:nth-child(1) .acts button:nth-child(2)');
  await camera('.active.plan.film.many');
  log('3 美食 短片 → camera at once:', await cls(), ' ratio:', await text('#cam-ratio'));
  check((await cls()).includes('video-mode'), 'video mode is on');
  check(!(await shown('#shotstrip')), 'a film shot in sequence has no shot strip');
  check(await overflow() <= 0, 'film camera 390: no sideways overflow');

  // beta that puts the phone inside each shot's angle: high45, top, eye, high45, eye
  const POSE = [{ beta: 45 }, { beta: 5, flat: true }, { beta: 88 }, { beta: 45 }, { beta: 88 }];
  const WANT = [2, 3, 3, 4, 3];
  // every line the camera shows since the shot number last changed, written down in the page: a shot's own line gives
  // way to a correction after 2 s, and on a busy computer the walk itself may look later than that
  await page.evaluate(() => {
    const no = document.getElementById('cam-no'), tip = document.getElementById('tip');
    let shot = no.textContent;
    window.__lines = [tip.textContent];
    new MutationObserver(() => {
      if (no.textContent !== shot) { shot = no.textContent; window.__lines = []; }
      if (window.__lines.at(-1) !== tip.textContent) window.__lines.push(tip.textContent);
    }).observe(document.getElementById('camera'), { subtree: true, childList: true, characterData: true });
  });
  for (let i = 0; i < 5; i++) {
    const first = await (await page.waitForFunction((n) => document.getElementById('cam-no').textContent === `${n}/5` && window.__lines[0], i + 1, { timeout: 8000 })).jsonValue();
    const head = `${await text('#cam-no')} ${await text('#cam-name')} [${await text('#tip-label')}]`;
    if (i === 1) { // still held at 45° from shot 1: the correction must come up after the shot's own line
      await warn(true);
      log(`  shot 2 first line: “${first}” → correction: “${await text('#tip')}”`);
      check(first === '手机放平，像盖章往下降', 'shot 2 shows its own line first');
      check((await text('#tip')) === '手机放平，镜头朝正下', 'shot 2 asks to lay the phone flat');
    }
    await tilt(POSE[i].beta, 0, POSE[i].flat);
    await warn(false);
    const tip = await text('#tip');
    await page.click('#shutter');
    await recording(true, 5000);
    const t1 = Date.now();
    await page.waitForTimeout(900);
    const mid = await text('#score');
    if (i === 1 && out) await page.screenshot({ path: join(out, 'film-shot2-390.png') });
    if (i === 3) { // tilt the phone sideways during the take: a text correction, no voice
      await tilt(45, 14);
      await warn(true, 3000);
      log(`  shot 4 mid-take, phone tilted 14°: “${await text('#tip')}”`);
      check((await text('#tip')) === '手机拿正，别歪着', 'shot 4 warns about a crooked phone in text');
      await tilt(45, 0);
    }
    await recording(false);
    const took = (Date.now() - t1) / 1000;
    await toastHas(`第 ${i + 1} 镜`);
    log(`4.${i + 1} ${head} tip “${tip}” | countdown at 0.9s: ${mid} | stopped by itself after ${took.toFixed(1)}s`);
    check(Math.abs(took - WANT[i]) < 0.8, `shot ${i + 1} stops at ${WANT[i]}s (${took.toFixed(1)}s)`);
  }
  await page.waitForFunction(() => document.getElementById('cam-no').textContent === '拍完', null, { timeout: 8000 });
  log('5 finished:', await text('#cam-no'), await text('#cam-name'), '/', await text('#tip'));
  await shot(page, 'film-done-390.png');
  let items = await album();
  check(items.length === 5 && items.every((it) => it.type === 'video' && it.guide === 'food' && it.size > 1000), '5 clips saved, each marked 美食');
  check([1, 2, 3, 4, 5].every((n) => items.some((it) => it.shot === n)), 'clips are numbered 1–5');

  // ---- back by hand; the small drawing opens the page, where every shot is ticked ----
  await page.click('#cam-prev'); await page.click('#cam-prev'); await page.click('#cam-prev');
  check((await text('#cam-no')) === '3/5' && await count('#cam-no .tick') === 1, 'arrows jump to shot 3, which shows its tick');
  await page.click('#cam-thumb');
  await page.waitForSelector('#detail.active');
  log('6 page:', await text('#d-name'), '| cells', await count('#d-body .cells > *'), '| lists', await count('#d-body .shotlist'), '| ticked', await count('#d-body .shotlist .done'));
  check(await count('#d-body .shotlist') === 2 && await count('#d-body .shotlist .done') === 5, 'the page lists photo templates and the film, 5 shots ticked');
  check(await overflow() <= 0, 'detail 390: no sideways overflow');
  await shot(page, 'detail-390.png', { fullPage: true });

  // ---- photo templates: one at a time, ticked when shot, corrected by angle ----
  await page.click('#d-actions button:has-text("照片")');
  await camera('.active.plan.many:not(.film)');
  await tilt(88); // held level: 主菜 wants 45° down
  await warn(true);
  check((await text('#tip')) === '镜头再往下压一点', 'a photo template corrects the angle');
  await page.evaluate(() => { const ev = new Event('devicemotion'); ev.accelerationIncludingGravity = { x: 9.7, y: 0.6, z: 0.8 }; window.dispatchEvent(ev); });
  await warn(false, 3000);
  check(true, 'phone on its side: no angle correction (the reading means nothing there)');
  await tilt(45);
  await page.waitForTimeout(800);
  log('7 photo template:', await text('#cam-no'), await text('#cam-name'), `[${await text('#tip-label')}]`, '“' + (await text('#tip')) + '”', 'ratio', await text('#cam-ratio'));
  check((await text('#cam-no')) === '1/4' && (await text('#cam-name')) === '主菜' && !(await cls()).includes('video-mode'), 'photo templates: 1/4 主菜, photo mode');
  check(await shown('#shotstrip') && await count('#shotstrip button') === 4 && await count('#shotstrip .on') === 1, 'photo templates are a list: a strip of 4, the first one up');
  await page.click('#shutter');
  await page.waitForFunction(() => document.querySelector('#cam-no .tick'), null, { timeout: 8000 });
  for (let i = 0; i < 40 && (items = await album())[0].type !== 'photo'; i++) await page.waitForTimeout(200); // (ticked at once; into the album a moment later)
  check(items[0].type === 'photo' && items[0].guide === 'food' && items[0].shot === 1, `photo saved as 美食 template 1 and ticked (${JSON.stringify(items[0])})`);
  check(await page.evaluate(() => document.querySelector('#shotstrip button').classList.contains('done')), 'the strip ticks template 1');
  await page.click('#cam-next');
  check((await text('#cam-no')) === '2/4' && (await text('#cam-name')) === '整桌' && await count('#cam-no .tick') === 0, 'next template: 2/4 整桌, not ticked');
  await shot(page, 'photo-390.png');
  await page.click('#cam-close');
  await page.waitForTimeout(300);
  check(!/plan|film|guided/.test(await cls()) && (await text('#cam-ratio')) === '1:1', 'plain camera again, picture shape restored');

  // ---- a classic move: tap the plate, shoot, and shoot again ----
  await library(2);
  const moves = await page.evaluate(() => [...document.querySelectorAll('#grid .plate b')].map((b) => b.textContent));
  log('8 moves:', moves.join(' | '));
  check(moves.length === 13, '13 classic moves');
  check(await overflow() <= 0, 'moves 390: no sideways overflow');
  await shot(page, 'moves-390.png');
  await page.click('#grid .plate:nth-child(2) .open');
  await camera('.active.plan.film:not(.many)');
  log('  推近:', await text('#cam-no'), await text('#cam-name'), `[${await text('#tip-label')}]`, '“' + (await text('#tip')) + '”');
  check((await text('#cam-no')) === '运镜' && (await text('#tip-label')) === '平视 · 推近 · 4 秒', 'a move goes straight to the camera: 平视 · 推近 · 4 秒');
  check(!(await shown('#shotstrip')), 'a single move has no shot strip');
  await tilt(88);
  for (let k = 0; k < 2; k++) {
    await page.click('#shutter');
    await recording(true, 5000);
    const t1 = Date.now();
    await recording(false);
    const took = (Date.now() - t1) / 1000;
    check(Math.abs(took - 4) < 0.8, `take ${k + 1} of 推近 stops at 4s (${took.toFixed(1)}s)`);
    await page.waitForTimeout(600);
  }
  check((await text('#cam-no')) === '运镜' && await count('#cam-no .tick') === 1, 'still on the move, ticked, ready for another take');
  check(await page.evaluate(() => document.querySelector('#camera .cam-title').offsetHeight) < 30, 'the tick sits in the title line, it does not wrap it');
  await shot(page, 'move-390.png');

  // ---- a room: straight verticals first ----
  await library(1);
  await page.click('#grid .plate:nth-child(7) .acts button:nth-child(2)');
  await camera('.active.plan.film.many');
  log('9 房子:', await text('#cam-no'), await text('#cam-name'), `[${await text('#tip-label')}]`);
  check((await text('#cam-no')) === '1/7' && (await text('#tip-label')) === '端平 · 不动 · 3 秒', 'a house is 7 shots, the first one held level');
  await tilt(80); await warn(true);
  check((await text('#tip')) === '镜头别往下俯，端平', 'pointing 10° down: 镜头别往下俯，端平');
  await tilt(90); await warn(false); await tilt(97); await warn(true);
  check((await text('#tip')) === '镜头别往上仰，端平', 'pointing 7° up: 镜头别往上仰，端平');
  await tilt(90); await warn(false); await tilt(90, 5); await warn(true);
  check((await text('#tip')) === '手机拿正，别歪着', 'leaning 5°: 手机拿正，别歪着');
  await tilt(90); await warn(false);
  await shot(page, 'house-390.png');

  // ---- an interview: the answer is not timed, the cutaways are ----
  await library(1);
  await page.click('#grid .plate:nth-child(9) .acts button:nth-child(2)');
  await camera('.active.plan.film.many.open');
  check((await text('#cam-name')) === '正面采访' && (await text('#tip-label')) === '端平 · 不动 · 不限时', 'interview: 正面采访, 不限时');
  await tilt(90);
  await page.click('#shutter');
  await recording(true, 5000);
  await page.waitForTimeout(2600);
  check((await cls()).includes('recording') && (await text('#score')) === '', 'still recording after 2.6s, no countdown');
  await page.click('#shutter');
  await recording(false);
  await toastHas('第 1 镜');
  await page.waitForFunction(() => document.getElementById('cam-no').textContent === '2/5');
  check(!(await cls()).includes(' open') && (await text('#tip-label')).endsWith('4 秒'), 'then the first cutaway, timed: ' + (await text('#tip-label')));

  // ---- a wedding: any shot, in any order, ticks that survive a reload ----
  await library(1);
  await page.click('#grid .plate:nth-child(10) .open');
  await page.waitForSelector('#detail.active');
  const parts = await page.evaluate(() => [...document.querySelectorAll('#d-body .shotlist:last-of-type .part')].map((x) => x.textContent));
  log('10 婚礼 sections:', parts.join(' | '));
  check(parts.length === 7, 'the wedding film is listed in 7 sections');
  await shot(page, 'wedding-390.png', { fullPage: true });
  await page.click('#d-body .shotlist:last-of-type [data-shot="8"]');
  await camera('.active.plan.film.many.open');
  check((await text('#cam-no')) === '9/15' && (await text('#cam-name')) === '交换戒指', 'picked from the list: 9/15 交换戒指');
  const fits = () => page.evaluate(() => { const r = (id) => document.getElementById(id).getBoundingClientRect(); const st = r('stage'), sp = r('shotstrip'), on = document.querySelector('#shotstrip .on').getBoundingClientRect();
    return st.bottom <= sp.top + 1 && sp.left >= 0 && sp.right <= innerWidth && on.left >= 0 && on.right <= innerWidth && st.width > 150; });
  check(await count('#shotstrip button') === 15 && await fits(), 'the wedding strip has 15 shots, sits under the picture, and shot 9 is in view');
  check(await overflow() <= 0, 'wedding camera 390: no sideways overflow');
  await page.click('#shotstrip button:nth-child(14)');
  check((await text('#cam-no')) === '14/15' && await fits(), 'a tap on the strip jumps to shot 14');
  await page.click('#shotstrip button:nth-child(9)');
  await shot(page, 'wedding-cam-390.png');
  await tilt(88);
  await page.click('#shutter'); await recording(true, 5000);
  await page.waitForTimeout(1600);
  await page.click('#shutter'); await recording(false);
  await toastHas('第 9 镜');
  await page.waitForFunction(() => document.getElementById('cam-no').textContent === '10/15');
  check(await page.evaluate(() => document.querySelector('#shotstrip button:nth-child(9)').classList.contains('done') && document.querySelectorAll('#shotstrip .done').length === 1), 'the strip ticks shot 9 only');
  await page.reload();
  await page.waitForFunction(() => document.getElementById('video')?.videoWidth > 0, null, { timeout: 15000 });
  await library(1);
  await page.click('#grid .plate:nth-child(10) .open');
  await page.waitForSelector('#detail.active');
  check(await count('#d-body .shotlist:last-of-type .done') === 1, 'after a reload 交换戒指 is still ticked');
  await page.click('#d-body .reset');
  await page.waitForTimeout(200);
  check(await count('#d-body .shotlist .done') === 0, '清空打勾 clears the ticks');

  // ---- a pose still coaches as before (the model may not load offline: only the screen is checked) ----
  await library(3);
  await page.click('#grid .plate:nth-child(1) .open');
  await page.waitForSelector('#detail.active');
  const poseActs = await page.evaluate(() => [...document.querySelectorAll('#d-actions button')].map((b) => b.textContent));
  log('11 pose page:', await text('#d-name'), '| actions:', poseActs.join(' | '));
  check(poseActs.length === 2, 'pose keeps its two buttons');
  await page.click('#d-actions button:nth-child(2)');
  await page.waitForFunction(() => document.getElementById('camera').matches('.active.guided:not(.plan)'));
  log('   pose camera:', await text('#cam-no'), await text('#cam-name'), await cls());

  // ---- 1280 ----
  const wide = await ctx.newPage();
  await wide.setViewportSize({ width: 1280, height: 800 });
  await wide.goto(base);
  await wide.waitForFunction(() => document.getElementById('video')?.videoWidth > 0, null, { timeout: 15000 });
  check(await overflow(wide) <= 0, 'camera 1280: no sideways overflow');
  await wide.click('#cam-modules'); await wide.click('#modules [data-module=pose]'); await wide.waitForSelector('#gallery.active');
  await wide.click('#shelves button:nth-child(3)');
  check(await overflow(wide) <= 0, 'poses 1280: no sideways overflow');
  await wide.click('#shelves button:nth-child(2)');
  check(await overflow(wide) <= 0, 'moves 1280: no sideways overflow');
  await wide.click('#shelves button:nth-child(1)');
  check(await overflow(wide) <= 0, 'library 1280: no sideways overflow');
  await shot(wide, 'lib-1280.png');
  await wide.click('#grid .plate:nth-child(10) .open'); await wide.waitForSelector('#detail.active');
  check(await overflow(wide) <= 0, 'detail 1280: no sideways overflow');
  await shot(wide, 'detail-1280.png', { fullPage: true });
  await wide.click('#d-actions button:has-text("短片")');
  await wide.waitForFunction(() => document.getElementById('camera').matches('.active.plan.film'));
  await wide.waitForTimeout(500);
  check(await overflow(wide) <= 0 && await wide.evaluate(() => !document.getElementById('shotstrip').hidden), 'film camera 1280 (with the strip): no sideways overflow');
  await shot(wide, 'film-1280.png');

  log('errors:', errors.length ? errors.join('\n  ') : 'none');
  log(fails.length ? `FAILED ${fails.length}: ${fails.join('; ')}` : 'ALL OK');
  if (fails.length) process.exitCode = 1;
} catch (e) {
  console.log('WALK ERROR', e.message.split('\n').slice(0, 6).join('\n'));
  process.exitCode = 1;
} finally { await browser.close(); server?.kill(); }
