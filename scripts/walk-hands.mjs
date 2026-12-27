// Walks 快门 (声音 / 手势 / 自动 / 笑容拍照, the sounds, 静音) in a headless Chrome. The camera shows one of the example
// photos (web/samples/) and the microphone is made-up noise with claps, so the real models and the
// real sound path decide. Needs the internet for the models. Exit code 1 on a failure.
//   npm run walk:hands [-- --shots <dir>] [-- --url <url>]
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
let base = arg('--url'), server = null;
if (!base) {
  const port = 35800 + Math.floor(Math.random() * 90);
  server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url))], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  base = `http://localhost:${port}/`;
  await new Promise((ok) => setTimeout(ok, 800));
}
const fails = [];
const check = (ok, what) => { console.log(ok ? '  ok  ' : '  FAIL', what); if (!ok) fails.push(what); };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await ctx.addInitScript(() => {
    const T = window.__t = { image: null, mics: 0, deny: false, plays: 0 };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...a) { if (!this.loop) T.plays++; return start.apply(this, a); };
    const c = document.createElement('canvas'); c.width = 1080; c.height = 1440;
    const g = c.getContext('2d');
    let n = 0;
    setInterval(() => {
      g.fillStyle = '#777'; g.fillRect(0, 0, 1080, 1440);
      if (T.image) g.drawImage(T.image, 0, 0, 1080, 1440);
      g.fillStyle = n++ % 2 ? '#000' : '#fff'; g.fillRect(0, 0, 2, 2); // so that every frame is new
    }, 40);
    T.show = async (u) => { if (!u) { T.image = null; return; } const i = new Image(); i.src = u; await i.decode(); T.image = i; };
    navigator.mediaDevices.getUserMedia = async (want) => {
      if (want.video) return c.captureStream(25);
      if (T.deny) throw new DOMException('no', 'NotAllowedError');
      const a = new AudioContext(), noise = a.createBufferSource(), room = a.createGain(), dest = a.createMediaStreamDestination();
      const b = a.createBuffer(1, a.sampleRate, a.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      noise.buffer = b; noise.loop = true; room.gain.value = 0.002;
      noise.connect(room).connect(dest); noise.start();
      T.mics++;
      T.clap = (v = 0.6, s = 0.08) => { room.gain.setValueAtTime(v, a.currentTime); room.gain.setValueAtTime(0.002, a.currentTime + s); };
      const tr = dest.stream.getAudioTracks()[0], stop = tr.stop.bind(tr);
      tr.stop = () => { T.mics--; stop(); };
      return dest.stream;
    };
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const open = async () => { await page.goto(base); await page.waitForFunction(() => document.getElementById('video')?.videoWidth > 0, null, { timeout: 15000 }); };
  const photos = () => page.evaluate(async () => (await (await import('./album.js')).listItems()).length);
  const show = (name) => page.evaluate((u) => window.__t.show(u), name && `samples/${name}.jpg`);
  const text = (sel) => page.evaluate((s) => document.querySelector(s).textContent, sel);
  const flip = async (what, word) => {
    await page.click('#cam-hands');
    await page.click(`.switch:has([data-hands=${what}])`);
    // the model is fetched when the switch goes on: first 已打开, then 加载, and 已打开 again once it really works
    if (word && what !== 'sound') await page.waitForFunction(() => document.getElementById('hands-note').textContent.includes('加载'), null, { timeout: 5000 });
    if (word) await page.waitForFunction((w) => document.getElementById('hands-note').textContent.includes(w), word, { timeout: 60000 });
    if (out) { await page.waitForTimeout(500); await page.screenshot({ path: join(out, `sheet-${what}.png`) }); }
    await page.click('#hands-close');
  };
  const counting = (n) => page.waitForFunction((x) => !document.getElementById('count').hidden && document.getElementById('count').textContent === x, String(n), { timeout: 6000 }).then(() => true, () => false);
  /** Wait for a photo, at most ms (how long it takes to get into the album depends on the computer). True when exactly one has come. */
  const came = async (n, ms = 9000) => { for (const t0 = Date.now(); await photos() === n && Date.now() - t0 < ms;) await page.waitForTimeout(80); return await photos() === n + 1; };
  /** How many photos are added within ms. */
  const added = async (ms) => { const a = await photos(); await page.waitForTimeout(ms); return (await photos()) - a; };

  await open();
  check(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, '390: no sideways overflow');
  check(!(await page.evaluate(() => document.getElementById('cam-hands').classList.contains('on'))) && await page.evaluate(() => window.__t.mics) === 0, 'all off at first: the microphone stays closed');

  console.log('点画面');
  const pic = await page.locator('#stage').boundingBox(), px = pic.x + pic.width / 2, py = pic.y + pic.height / 2;
  let t0 = await photos();
  await page.mouse.click(px, py); await page.waitForTimeout(1500);
  check(await photos() === t0 + 1, 'a tap on the picture: one photo');
  t0 = await photos();
  await page.mouse.move(px - 60, py); await page.mouse.down(); await page.mouse.move(px + 60, py, { steps: 6 }); await page.mouse.up();
  check(await added(1200) === 0, 'a drag across the picture: no photo');
  // real fingers, through the browser's own touch handling
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, ...pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  t0 = await photos();
  await touch('touchStart', [px, py]); await touch('touchEnd'); await page.waitForTimeout(1500);
  check(await photos() === t0 + 1, 'a finger tap: one photo');
  const chosen = () => page.evaluate(() => JSON.stringify([...document.querySelectorAll('#filters .on')].map((b) => b.textContent)));
  const f0 = await chosen();
  await touch('touchStart', [px + 60, py]); for (const d of [30, 0, -30, -60]) await touch('touchMove', [px + d, py]); await touch('touchEnd');
  check(await added(1200) === 0 && await chosen() !== f0, 'a swipe: the next filter, no photo');
  await touch('touchStart', [px - 30, py]); await touch('touchStart', [px - 30, py], [px + 30, py]); await touch('touchMove', [px - 60, py], [px + 60, py]); await touch('touchEnd');
  check(await added(1200) === 0, 'a pinch: no photo');
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  for (const m of ['video', 'star']) {
    await page.click(`#modes [data-mode=${m}]`); await page.waitForTimeout(400);
    const b = await page.locator('#stage').boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    check(await added(1200) === 0 && !(await page.isVisible('#rec-time')) && !(await page.evaluate(() => document.getElementById('camera').classList.contains('scene-run'))), `${m}: a tap on the picture starts nothing`);
  }
  await page.click('#modes [data-mode=photo]');
  await page.waitForTimeout(400);

  console.log('声音');
  await flip('sound', '已打开');
  await page.waitForTimeout(1600);
  check(await page.evaluate(() => window.__t.mics) === 1, 'the microphone is open');
  let n = await photos();
  await page.evaluate(() => window.__t.clap());
  check(await counting(2) && await counting(1), 'a clap: counts 2, 1');
  if (out) await page.screenshot({ path: join(out, 'count.png') });
  check(await came(n), 'one photo');
  check(await added(3500) === 0, 'the shutter sound and the beeps do not set it off again');
  await page.evaluate(() => window.__t.clap(0.012, 0.4));
  check(await added(3000) === 0, 'soft noise does nothing');
  await page.click('#modes [data-mode=video]');
  await page.waitForTimeout(300);
  check(await page.evaluate(() => window.__t.mics) === 0 && !(await page.isVisible('#cam-hands')), 'video: microphone let go, button hidden');
  await page.click('#modes [data-mode=photo]');
  await page.waitForTimeout(1600);
  await page.evaluate(() => window.__t.clap());
  await counting(2);
  n = await photos();
  await page.click('#shutter');
  await page.waitForTimeout(3500);
  check(await photos() === n + 1, 'the shutter during the countdown: taken at once, only one photo');
  await flip('sound');
  check(await page.evaluate(() => window.__t.mics) === 0, 'off: microphone closed');

  console.log('手势');
  await show('pocket');
  await flip('gesture', '已打开');
  check(await added(3000) === 0, 'somebody without a hand sign: nothing');
  n = await photos();
  await show('peace');
  check(await counting(3), 'V sign: counts from 3');
  check(await came(n), 'one photo');
  check(await added(4500) === 0, 'the hand stays up: no second photo');
  await show('pocket'); await page.waitForTimeout(1200); await show('peace');
  check(await counting(3), 'hand down and up again: counts again');
  await page.click('#cam-modules'); await page.click('#modules [data-module=pose]'); // leave the camera in the middle of it
  check(await added(4000) === 0, 'leaving the camera cancels the countdown');
  await page.click('#gallery .nav-back');
  await flip('gesture');

  console.log('自动');
  await show(null);
  await flip('auto', '已打开');
  check(await added(3000) === 0, 'nobody in the picture: nothing');
  n = await photos();
  await show('peace');
  check(await came(n), 'looking at the camera and still: one photo');
  check(await added(5000) === 0, 'the same pose is not taken again');
  n = await photos();
  await show('look-back'); await page.waitForTimeout(2000);
  await show('peace'); await came(n);
  check(await photos() - n >= 1, 'turned away and back: a new photo');
  if (out) await page.screenshot({ path: join(out, 'camera.png') });

  await show(null); await flip('auto');

  console.log('笑容');
  await show('peace');
  await flip('smile', '已打开');
  check(await added(3000) === 0, 'looking at the camera without a smile: nothing');
  n = await photos();
  await show('selfie-tilt');
  check(await came(n), 'a smile: one photo');
  check(await added(4000) === 0, 'still the same smile: no second photo');
  await flip('smile');
  await show(null); await flip('auto', '已打开');
  n = await photos();
  await show('both-hips');
  check(await came(n), 'somebody further away, head to knees: found by the closer look, one photo');
  n = await photos();
  await show('selfie-tilt');
  check(await came(n), 'then comes near, smiling: a new photo');
  await show(null);

  console.log('快门声');
  await page.click('#cam-hands');
  const plays = () => page.evaluate(() => window.__t.plays);
  const ids = await page.evaluate(() => [...document.querySelectorAll('#hands-sounds button')].map((b) => b.dataset.shutter));
  let p0 = await plays();
  for (const id of ids) { await page.click(`[data-shutter=${id}]`); await page.waitForTimeout(80); }
  check(ids.length === 13 && await plays() === p0 + 12, 'a tap plays each of the 12 sounds, 静音 plays nothing');
  if (out) { await page.waitForTimeout(400); await page.screenshot({ path: join(out, 'sounds.png') }); }
  check(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, 'sheet: no sideways overflow');
  await page.click('#hands-close');
  p0 = await plays(); n = await photos();
  await page.click('#shutter');
  check(await came(n) && await plays() === p0, '静音: the photo is taken without a sound');

  await page.evaluate(() => { window.__t.deny = true; });
  await page.click('#cam-hands'); await page.click('.switch:has([data-hands=sound])');
  await page.waitForFunction(() => document.getElementById('hands-note').textContent.includes('用不了麦克风'));
  check(!(await page.isChecked('[data-hands=sound]')), 'microphone refused: says so, the switch goes back');
  check(await page.evaluate(() => window.__paidaoBack()) && !(await page.isVisible('#hands')), 'the back button closes the sheet');
  await page.reload();
  check(await page.evaluate(() => new Promise((ok) => setTimeout(() => ok(document.getElementById('cam-hands').classList.contains('on')), 1000))), 'remembered after a reload');
  check(await page.evaluate(() => document.querySelector('[data-shutter=silent]').classList.contains('on')), '静音 is remembered too');
  check(!errors.length, `no page errors ${errors.join(' | ')}`);
  console.log(await text('#hands-title'), fails.length ? `FAILED ${fails.length}: ${fails.join('; ')}` : 'ALL OK');
  if (fails.length) process.exitCode = 1;
} catch (e) {
  console.log('WALK ERROR', e.message.split('\n').slice(0, 6).join('\n'));
  process.exitCode = 1;
} finally { await browser.close(); server?.kill(); }
