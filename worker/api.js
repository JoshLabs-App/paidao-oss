// The one thing 拍到 does away from the phone: AI 修图. The app sends one photo and a template id
// after the user has tapped a template, gets one picture back, and nothing is stored or logged here.
//   GET  /api/ai-photo            → {left}       how many this address may still make today
//   POST /api/ai-photo?t=own      form {photo, wish} → JPEG: the user's own sentence, read by worker/wish.js first
//   POST /api/ai-photo?t=<id>     JPEG → JPEG    errors: {error} (codes are put into words by web/aiphoto.js)
// It runs on the free daily allowance of the account, so both limits below are counted (Quota).
import { DurableObject } from 'cloudflare:workers';
import { promptFor, ownPrompt } from './templates.js';
import { cleanWish, readWish } from './wish.js';

const MODEL = '@cf/black-forest-labs/flux-2-klein-4b';
export const PER_ADDRESS = 15, PER_DAY = 45; // pictures a day (UTC); one of 960×1280 takes about 190 of the 10,000 free units
export const REFUND_ADDRESS = 5, REFUND_DAY = 20; // pictures that failed after the service was asked: given back this often a day (they may still have cost allowance, so the refunds are capped)
export const READS_ADDRESS = 40, READS_DAY = 150; // sentences read a day: refused ones cost no picture, but not nothing (about 4 units each)
const MAX_BYTES = 3 * 1024 * 1024, MIN_SIDE = 256, MAX_SIDE = 1280;
const APPS = ['https://appassets.androidplatform.net', 'paidao://app']; // the pages inside the Android and iPhone apps

const today = () => new Date().toISOString().slice(0, 10);

/** Counts the pictures of a day. One object for everybody. Addresses are kept as a hash, for that day only. */
export class Quota extends DurableObject {
  constructor(state, env) {
    super(state, env);
    this.sql = state.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS used (day TEXT, who TEXT, n INTEGER, PRIMARY KEY (day, who))');
  }
  #n(day, who) { return this.sql.exec('SELECT n FROM used WHERE day = ? AND who = ?', day, who).toArray()[0]?.n || 0; }
  #add(day, who, d) { this.sql.exec('INSERT INTO used VALUES (?, ?, MAX(0, ?)) ON CONFLICT (day, who) DO UPDATE SET n = MAX(0, n + ?)', day, who, d, d); }
  left(day, who) { return Math.max(0, Math.min(PER_ADDRESS - this.#n(day, who), PER_DAY - this.#n(day, '*'))); }
  take(day, who) {
    this.sql.exec('DELETE FROM used WHERE day < ?', day);
    if (this.#n(day, '*') >= PER_DAY) return 'day';
    if (this.#n(day, who) >= PER_ADDRESS) return 'address';
    this.#add(day, who, 1); this.#add(day, '*', 1);
    return '';
  }
  /** May one more sentence be read? */
  read(day, who) {
    if (this.#n(day, 'read*') >= READS_DAY || this.#n(day, `read ${who}`) >= READS_ADDRESS) return false;
    this.#add(day, `read ${who}`, 1); this.#add(day, 'read*', 1);
    return true;
  }
  giveBack(day, who) { this.#add(day, who, -1); this.#add(day, '*', -1); }
  /** Give the count back for a picture the service failed on, but only a limited number of times a day: a request that is made to fail must not be free forever. */
  refund(day, who) {
    if (this.#n(day, 'refund*') >= REFUND_DAY || this.#n(day, `refund ${who}`) >= REFUND_ADDRESS) return false;
    this.#add(day, `refund ${who}`, 1); this.#add(day, 'refund*', 1);
    this.giveBack(day, who);
    return true;
  }
}

/** The address a limit is counted for: an IPv4 address as it is, an IPv6 address as its /64 network (one home or phone gets a whole /64, so a new suffix is not a new person). */
export function addressKey(ip) {
  const s = String(ip || '').trim().toLowerCase();
  if (!s.includes(':')) return s;
  const mapped = s.match(/^(?:0*:)+(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return mapped[1];
  let [head, tail = ''] = s.split('::');
  const part = (t) => (t ? t.split(':') : []);
  let h = part(head), t = part(tail);
  if (!s.includes('::')) t = [];
  const groups = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t].slice(0, 8);
  return 'v6:' + groups.slice(0, 4).map((g) => g.padStart(4, '0')).join(':');
}

async function hashed(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Width and height from a JPEG's own header, or null when it is not a JPEG. */
export function jpegSize(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: b[i + 5] << 8 | b[i + 6], w: b[i + 7] << 8 | b[i + 8] };
    i += 2 + (b[i + 2] << 8 | b[i + 3]);
  }
  return null;
}

const FULL = /neurons|allocation|4006/i, REFUSED = /flagged|nsfw|safety|3030/i; // what the service says when the day's allowance is gone, or it will not do this photo

async function makePicture(env, prompt, photo, size) {
  const form = new FormData();
  form.append('prompt', prompt);
  form.append('input_image_0', new Blob([photo], { type: 'image/jpeg' }));
  form.append('width', String(Math.round(size.w / 16) * 16));
  form.append('height', String(Math.round(size.h / 16) * 16));
  const packed = new Response(form);
  const out = await env.AI.run(MODEL, { multipart: { body: packed.body, contentType: packed.headers.get('content-type') } });
  if (!out?.image) throw new Error('no picture');
  return Uint8Array.from(atob(out.image), (c) => c.charCodeAt(0));
}

export async function api(req, env) {
  const url = new URL(req.url), origin = req.headers.get('Origin');
  const known = !origin || origin === url.origin || APPS.includes(origin);
  const headers = { 'Cache-Control': 'no-store', Vary: 'Origin', ...(origin && known ? { 'Access-Control-Allow-Origin': origin } : {}) };
  const fail = (status, error) => Response.json({ error }, { status, headers });
  if (url.pathname !== '/api/ai-photo') return fail(404, 'missing');
  if (!known) return fail(403, 'origin');
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...headers, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' } });

  const day = today(), who = await hashed(`${day}|${addressKey(req.headers.get('CF-Connecting-IP'))}`);
  const quota = env.QUOTA.get(env.QUOTA.idFromName('all'));
  if (req.method === 'GET') return Response.json({ left: await quota.left(day, who) }, { headers });
  if (req.method !== 'POST') return fail(405, 'method');

  const own = url.searchParams.get('t') === 'own';
  let prompt = own ? '' : promptFor(url.searchParams.get('t')), wish = null, photo;
  if (!own && !prompt) return fail(400, 'template');
  if (+req.headers.get('Content-Length') > MAX_BYTES + (own ? 2048 : 0)) return fail(413, 'size');
  if (own) {
    const form = await req.formData().catch(() => null), file = form?.get('photo');
    wish = cleanWish(form?.get('wish'));
    if (!wish) return fail(400, 'wish');
    if (!file?.arrayBuffer) return fail(400, 'photo');
    photo = new Uint8Array(await file.arrayBuffer());
  } else photo = new Uint8Array(await req.arrayBuffer());
  if (photo.length > MAX_BYTES) return fail(413, 'size');
  const size = jpegSize(photo);
  if (!size || Math.min(size.w, size.h) < MIN_SIDE || Math.max(size.w, size.h) > MAX_SIDE) return fail(400, 'photo');

  const full = await quota.take(day, who);
  if (full) return fail(429, full);
  let drawing = false; // true once the picture service has been asked
  try {
    if (own) {
      if (!(await quota.read(day, who))) { await quota.giveBack(day, who); return fail(429, 'address'); }
      const edit = await readWish(env, wish);
      if (!edit) { await quota.giveBack(day, who); return fail(422, 'wish'); }
      prompt = ownPrompt(edit);
    }
    drawing = true;
    const bytes = await makePicture(env, prompt, photo, size).catch((e) => {
      if (FULL.test(e) || REFUSED.test(e)) throw e;
      console.warn('ai-photo, second try', String(e).slice(0, 300));
      return makePicture(env, prompt, photo, size); // a hiccup: the user does not have to tap again
    });
    return new Response(bytes, { headers: { ...headers, 'Content-Type': bytes[0] === 0x89 ? 'image/png' : 'image/jpeg' } });
  } catch (e) {
    const text = String(e?.message || e);
    // "the day's allowance is gone", or an error before the picture service was asked, cost no picture: refund in full. A refusal or error from the picture service may have cost allowance: only a few refunds a day
    if (FULL.test(text) || !drawing) await quota.giveBack(day, who); else await quota.refund(day, who);
    console.error('ai-photo', text.slice(0, 300)); // the reason only, never the photo
    if (FULL.test(text)) return fail(429, 'day');
    if (REFUSED.test(text)) return fail(422, 'refused');
    return fail(502, 'busy');
  }
}
