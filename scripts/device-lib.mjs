// 用途：真机 / 模拟器检查脚本（device-*.mjs）共用的部分：通过 adb 连上 App 里的网页（调试版）或手机 Chrome 里的网页，在页面里执行代码。
// Shared by the device-*.mjs checks: reaches the page inside the app's debug build (or a tab of
// Chrome on the phone) over adb and runs expressions in it. No dependencies: adb and Node ≥ 22.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

export const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
export const flag = (name) => process.argv.includes(name);
export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
export const PKG = 'app.joshlabs.paidao';
/** The port on this computer through which the page is reached (`--port`); connect() moves on when another program has it. */
export let PORT = Number(arg('--port')) || 9333;

const serial = arg('--serial');
const sdk = `${process.env.ANDROID_HOME || `${process.env.HOME}/Library/Android/sdk`}/platform-tools/adb`;
export const adb = (...a) => execFileSync(existsSync(sdk) ? sdk : 'adb', [...(serial ? ['-s', serial] : []), ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

let failed = 0;
export const check = (ok, what) => { console.log(`${ok ? '  ok  ' : '  FAIL'} ${what}`); if (!ok) failed++; };
export const note = (what) => console.log(`  --   ${what}`);
export const done = () => { console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0); };

/**
 * The page to work in: the app's own (a debug build), or with `chrome` the tab of Chrome on the
 * phone that shows the site. → {page(expression), close()}; `page` waits for a promise.
 */
export async function connect({ chrome = false, port = PORT } = {}) {
  let socket;
  if (chrome) socket = 'chrome_devtools_remote';
  else {
    const pid = adb('shell', 'pidof', PKG);
    if (!pid) throw new Error(`${PKG} is not running on the device`);
    socket = `webview_devtools_remote_${pid}`;
  }
  for (let n = 0; ; n++, port++) {
    try { adb('forward', `tcp:${port}`, `localabstract:${socket}`); break; } catch (e) { if (n >= 8 || !/in use/i.test(`${e.stderr || ''}${e.message}`)) throw e; }
  }
  PORT = port;
  // (an app that is being restarted by someone else answers nothing: give up instead of waiting for ever)
  const targets = await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(8000) }).then((r) => r.json()).catch(() => []);
  const target = targets.find((t) => t.type === 'page' && (chrome ? /pd\.joshlabs\.app/.test(t.url) : /index\.html/.test(t.url)));
  if (!target) throw new Error(chrome ? 'no tab of Chrome shows pd.joshlabs.app' : 'no page to inspect: is this a debug build?');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('cannot reach the page')); setTimeout(() => no(new Error('the page does not answer')), 8000); });
  let id = 0;
  const pending = new Map();
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  async function page(expression) {
    const n = ++id;
    const m = await new Promise((ok, no) => { pending.set(n, ok); setTimeout(() => { if (pending.delete(n)) no(new Error('the page did not answer in 90 s')); }, 90000).unref(); ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); });
    if (m.error || m.result?.exceptionDetails) throw new Error(JSON.stringify(m.error || m.result.exceptionDetails.exception?.description || m.result.exceptionDetails));
    return m.result.result.value;
  }
  return { page, url: target.url, close() { ws.close(); try { adb('forward', '--remove', `tcp:${port}`); } catch { /* already gone */ } } };
}

export const device = () => `${adb('shell', 'getprop', 'ro.product.model')}, Android ${adb('shell', 'getprop', 'ro.build.version.release')}`;
