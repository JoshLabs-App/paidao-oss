// 用途：真机检查脚本共用的「真手指」。按页面上元素的位置发真的点按和拖动（adb input）、按安卓的键、截图、进相册；
// 以及：测试期间让免按快门安静，结束后把设置原样写回。device-video.mjs 和 device-editor.mjs 都用它。
// Real fingers for the checks on a phone: taps and drags where an element is on the screen, the
// Android keys, screenshots. Nothing here knows what is being checked.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sleep, check, note, adb, PKG, PORT } from './device-lib.mjs';

const HANDS_OFF = { sound: false, gesture: false, smile: false, auto: false };

/**
 * @param page   the page of the app, from connect() in device-lib.mjs
 * @param serial the phone (adb), '' = the only one
 * @param shots  a directory for screenshots, '' = none are taken
 */
export async function fingers({ page, serial = '', shots = '', port = PORT }) {
  const q = (s) => JSON.stringify(s);
  /** Run a function in the page with these arguments. */
  const run = (fn, ...a) => page(`(${fn})(${a.map((x) => (x === undefined ? 'undefined' : JSON.stringify(x))).join()})`);
  // where the page is on the screen: its points → the screen's pixels
  const where = JSON.parse((await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => /index\.html/.test(t.url)).description);
  const dpr = where.width / await page('innerWidth');
  const px = (x, y) => [String(Math.round(where.screenX + x * dpr)), String(Math.round(where.screenY + y * dpr))];
  const found = (sel, text) => `[...document.querySelectorAll(${q(sel)})].find((x) => !${q(text)} || x.textContent.includes(${q(text)}))`;
  const rect = (sel, text = '') => page(`(() => { const e = ${found(sel, text)}; if (!e) return null; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; })()`);
  const front = () => /mCurrentFocus=.*/.exec(adb('shell', 'dumpsys', 'window'))?.[0] || '';
  /** Before a finger goes down: the app must be the one in front. A call or another app that came up gets no taps meant for this one. */
  // (For a moment, while a window changes, the phone may say that nothing is in front: look again before giving up.)
  const mine = () => {
    let f = front();
    for (let i = 0; i < 6 && /mCurrentFocus=null/.test(f); i++) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300); f = front(); }
    if (!f.includes(PKG)) throw new Error(`拍到不在最前面（${f}），停下：不往别的应用里点`);
  };
  /** A real tap in the middle of an element (`text`: the one among them that says it). */
  async function tap(sel, { text = '', pause = 700 } = {}) {
    // Bring it where a finger can reach it: a panel that scrolls may cut it off, a row of tabs may have it off to the side,
    // and in an album with many photos it may sit at the bottom edge, under the phone's own gesture bar.
    if (await page(`(() => { const e = ${found(sel, text)}; if (!e) return false; const at = () => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, [x0, y0] = at(); e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); let [x, y] = at(); if (!(y > 60 && y < innerHeight - 60 && x > 16 && x < innerWidth - 16)) { e.scrollIntoView({ block: 'center', inline: 'center' }); [x, y] = at(); } return x !== x0 || y !== y0; })()`)) await sleep(400);
    const r = await rect(sel, text);
    if (!r) throw new Error(`not on the screen: ${sel} ${text}`);
    mine();
    adb('shell', 'input', 'tap', ...px(r.x + r.w / 2, r.y + r.h / 2));
    await sleep(pause);
  }
  /** A real tap at a point of the page. */
  const tapAt = async (x, y, pause = 500) => { mine(); adb('shell', 'input', 'tap', ...px(x, y)); await sleep(pause); };
  /** A real drag, in page points. It returns when the finger is up. */
  const swipe = (x0, y0, x1, y1, ms = 700) => { mine(); adb('shell', 'input', 'swipe', ...px(x0, y0), ...px(x1, y1), String(ms)); };
  const key = async (code, pause = 800) => { adb('shell', 'input', 'keyevent', String(code)); await sleep(pause); };
  const text = (sel) => page(`document.querySelector(${q(sel)})?.textContent ?? ''`);
  const until = async (expr, ms = 15000) => { for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(250)) if (await page(expr)) return true; return false; };
  const view = () => page(`[...document.querySelectorAll('.view.active')].map((e) => e.id).join()`);
  const shot = (name) => { if (shots) writeFileSync(join(shots, `${name}.png`), execFileSync('adb', [...(serial ? ['-s', serial] : []), 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 27 })); };
  const openAlbum = async () => { await page(`document.getElementById('open-album').click()`); if (!(await until(`document.getElementById('album').classList.contains('active')`, 8000))) throw new Error('the album does not open'); await sleep(500); };

  // 免按快门（声音、手势、笑容、自动拍照）开着的手机，App 一停在相机页就会自己拍照，拍进主人的相册。
  // 测试期间关掉，结束后把设置原样写回（一个字不差），并且不把 App 留在相机页。
  let prefs0 = null; // the phone's settings as they were, when this run changed them
  const reloaded = async (album) => {
    await page('location.reload()').catch(() => {});
    await sleep(500);
    const there = album ? `(() => { const b = document.getElementById('open-album'), a = document.getElementById('album'); if (!b || !a) return false; if (!a.classList.contains('active')) b.click(); return a.classList.contains('active'); })()` : `document.readyState === 'complete' && !!document.getElementById('open-album')`;
    if (!(await until(there, 20000))) throw new Error('the page does not come back after a reload');
    await sleep(1000);
  };
  /** Turn 免按快门 off for the run. `again`: what the page loses in the reload and needs set up again. */
  async function quiet(again = async () => {}) {
    const raw = await page(`localStorage.getItem('paidao.prefs')`), p = JSON.parse(raw || '{}');
    const on = Object.entries(p.hands || {}).filter(([, v]) => v).map(([k]) => k);
    if (!on.length) return;
    prefs0 = raw;
    await page(`localStorage.setItem('paidao.prefs', ${q(JSON.stringify({ ...p, hands: HANDS_OFF }))})`);
    await reloaded(false);
    await again();
    note(`这台手机的免按快门开着（${on.join('、')}）：测试期间先关掉，结束后原样恢复`);
  }
  /** Put the settings back as they were, and leave the app in the background. Call it in `finally`. */
  async function loud() {
    if (prefs0 === null) return;
    try {
      await page(`localStorage.setItem('paidao.prefs', ${q(prefs0)})`);
      await reloaded(true); // straight to the album: on the camera it would start taking photos again
      check(await page(`localStorage.getItem('paidao.prefs')`) === prefs0, '免按快门的设置和测试前一模一样');
      await key(3); // HOME: the app is not left in front on the camera
      note('App 已退到后台（留在相机页它会自己拍照）');
    } catch (e) { check(false, `免按快门的设置没能恢复：${e.message}（原来的设置：${prefs0}）`); }
  }
  return { q, run, dpr, rect, tap, tapAt, swipe, key, text, until, view, front, shot, openAlbum, quiet, loud };
}
