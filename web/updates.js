// The published site: the build writes its id into <meta name="build"> and version.json.
// A newer build is put in when it cannot interrupt anything: when the phone comes back to
// the app, or right away on a screen other than the camera.
// In the Android app, PackStore downloads new versions itself and calls __paidaoPackReady.
import { isNative } from './native.js';

/**
 * @param {{quiet:()=>boolean, toast:(t:string)=>void}} h quiet: nothing would be interrupted now
 * @returns {{ready:boolean, check:()=>Promise<void>}} ready: a new version waits to be put in
 */
export function watchUpdates({ quiet, toast }) {
  const BUILD = document.querySelector('meta[name="build"]')?.content || '';
  const U = { ready: false, check };
  async function check() {
    if (!BUILD && !U.ready) return;
    if (isNative && !U.ready) return;
    if (!U.ready) {
      try {
        const u = `version.json?t=${Date.now()}`;
        const r = await fetch(u, { cache: 'no-store' });
        const j = r.ok ? await r.json() : null;
        U.ready = !!(j?.build && j.build !== BUILD);
      } catch { return; }
    }
    if (U.ready && quiet()) {
      toast('有新版本，正在更新…');
      setTimeout(() => location.reload(), 600);
    }
  }
  window.__paidaoPackReady = () => { U.ready = true; check(); };
  setInterval(check, 5 * 60 * 1000);
  addEventListener('pageshow', (e) => { if (e.persisted) check(); });
  check();
  return U;
}
