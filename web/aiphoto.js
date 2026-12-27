// AI 修图: sends one photo to the app's own service (worker/api.js) and gets one back. This is the
// only file in the app that sends a picture anywhere, and only after the user tapped a template
// (or wrote what to change) and agreed once (web/makeover.js asks). The JPEG is drawn anew, so place and time are not in it.
import { aiSize } from './core/index.js';
import { canvasBlob } from './files.js';
import { isNative } from './native.js';

const API = `${isNative ? 'https://pd.joshlabs.app' : ''}/api/ai-photo`; // the Android app runs its own copy of the pages
const OK_KEY = 'paidao.aiok';
export const aiAgreed = () => { try { return localStorage.getItem(OK_KEY) === '1'; } catch { return false; } };
export const aiAgree = () => { try { localStorage.setItem(OK_KEY, '1'); } catch { /* asks again next time */ } };

/** The part of the photo that is sent, at the size it is sent. */
export function aiInput(src) {
  const { w, h } = aiSize(src.width, src.height), k = Math.max(w / src.width, h / src.height);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, (w - src.width * k) / 2, (h - src.height * k) / 2, src.width * k, src.height * k);
  return c;
}

/** fetch that gives up after ms, or when the caller stops it. */
async function ask(url, ms, init = {}, stop = null) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms), end = () => c.abort();
  stop?.addEventListener('abort', end);
  try { return await fetch(url, { ...init, signal: c.signal }); } finally { clearTimeout(t); stop?.removeEventListener('abort', end); }
}

/** How many pictures are left today, or null when it cannot be asked. */
export async function aiLeft() {
  try { const r = await ask(API, 8000); return r.ok ? (await r.json()).left : null; } catch { return null; }
}

/** @returns {Promise<Blob>} the finished picture. Throws an Error whose message is a code for core's aiError. */
export async function aiMake(canvas, template, stop, wish = '') {
  const photo = await canvasBlob(canvas, 'image/jpeg', 0.92);
  let body = photo;
  if (wish) { body = new FormData(); body.append('photo', photo); body.append('wish', wish); } // in the body, never in the address
  const send = () => ask(`${API}?t=${template}`, 90000, { method: 'POST', ...(wish ? {} : { headers: { 'Content-Type': 'image/jpeg' } }), body }, stop);
  let r;
  try {
    r = await send();
    // The website lets one address make about 300 requests in 10 seconds, then answers 429 with a page of
    // its own for 10 seconds (the service's own 429 is JSON). The photo never arrived: wait, send it again.
    if (r.status === 429 && !/json/.test(r.headers.get('content-type') || '')) {
      await new Promise((ok) => setTimeout(ok, Math.min(15, (+r.headers.get('retry-after') || 10) + 1) * 1000));
      if (stop.aborted) throw new Error('stopped');
      r = await send();
    }
  } catch (e) { throw new Error(stop.aborted ? 'stopped' : e.name === 'AbortError' ? 'busy' : 'offline'); }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'busy');
  return r.blob();
}
