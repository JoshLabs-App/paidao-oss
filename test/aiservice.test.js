import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({ resolve: (s, c, next) => (s === 'cloudflare:workers' ? { url: 'data:text/javascript,export class DurableObject { constructor(state, env) { this.env = env; } }', shortCircuit: true } : next(s, c)) });
const { api } = await import('../worker/api.js');

const jpeg = (w, h) => new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 0, 0, 0, 0, 0, 0, 0, 0]);
function service(answers, full = '') {
  const log = { runs: 0, taken: 0, back: 0 }, refunds = { n: 0 };
  const quota = { refund: async () => { refunds.n++; log.back++; return true; }, left: async () => 7, take: async () => { if (!full) log.taken++; return full; }, giveBack: async () => { log.back++; } };
  const env = { QUOTA: { idFromName: () => 1, get: () => quota }, AI: { run: async () => { const a = answers[log.runs++]; if (a instanceof Error) throw a; return { image: btoa('\xff\xd8picture') }; } } };
  const post = (body = jpeg(960, 1280), t = 'sky', headers = {}) => api(new Request(`https://pd.joshlabs.app/api/ai-photo?t=${t}`, { method: 'POST', body, headers }), env);
  return { log, env, post, refunds };
}
const quiet = async (f) => { const { warn, error } = console; console.warn = console.error = () => {}; try { return await f(); } finally { Object.assign(console, { warn, error }); } };

test('AI service: one photo in, one picture out, counted once', async () => {
  const s = service(['ok']), r = await s.post();
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(s.log, { runs: 1, taken: 1, back: 0 });
});
test('AI service: a hiccup is tried again; two in a row give the count back', () => quiet(async () => {
  let s = service([new Error('internal'), 'ok']);
  assert.equal((await s.post()).status, 200); assert.deepEqual(s.log, { runs: 2, taken: 1, back: 0 });
  s = service([new Error('internal'), new Error('internal')]);
  const r = await s.post();
  assert.equal(r.status, 502); assert.deepEqual(await r.json(), { error: 'busy' }); assert.equal(s.log.back, 1);
}));
test('AI service: used up or refused is not tried again', () => quiet(async () => {
  let s = service([new Error('4006: you have used up your daily free allocation of 10,000 neurons')]), r = await s.post();
  assert.equal(r.status, 429); assert.deepEqual([s.log.runs, s.log.back], [1, 1]);
  s = service([new Error('output flagged')]); r = await s.post();
  assert.equal(r.status, 422); assert.equal(s.log.runs, 1);
  s = service(['ok'], 'address'); r = await s.post();
  assert.equal(r.status, 429); assert.equal(s.log.runs, 0);
}));
test('AI service: only its own templates, real JPEGs of the right size, and its own pages', async () => {
  const s = service([]);
  assert.equal((await s.post(jpeg(960, 1280), 'anything')).status, 400);
  assert.equal((await s.post(new Uint8Array(50))).status, 400);
  assert.equal((await s.post(jpeg(3000, 4000))).status, 400);
  assert.equal((await s.post(new Uint8Array(3 * 1024 * 1024 + 1))).status, 413);
  assert.equal((await s.post(undefined, 'sky', { Origin: 'https://x.example' })).status, 403);
  assert.deepEqual([s.log.runs, s.log.taken], [0, 0]);
});

// 自己写: the reader (a text model) answers first, then the picture model
const say = (o) => ({ choices: [{ message: { content: JSON.stringify(o) } }] });
function own(reader, { reads = true } = {}) {
  const log = { read: [], drawn: [], taken: 0, back: 0 };
  const quota = { take: async () => { log.taken++; return ''; }, giveBack: async () => { log.back++; }, read: async () => reads };
  const env = { QUOTA: { idFromName: () => 1, get: () => quota }, AI: { run: async (m, q) => {
    if (q.messages) { log.read.push(q.messages); return reader; }
    log.drawn.push(await new Response(q.multipart.body, { headers: { 'content-type': q.multipart.contentType } }).formData());
    return { image: btoa('\xff\xd8picture') };
  } } };
  const post = (wish, photo = jpeg(960, 1280)) => { const f = new FormData(); if (photo) f.append('photo', new Blob([photo], { type: 'image/jpeg' })); if (wish != null) f.append('wish', wish); return api(new Request('https://pd.joshlabs.app/api/ai-photo?t=own', { method: 'POST', body: f }), env); };
  return { log, post };
}
test('自己写: read first, then drawn from the English instruction, not from the words themselves', async () => {
  const s = own(say({ ok: true, edit: 'Change the background to a beach.' })), r = await s.post('背景换成海边\n');
  assert.equal(r.status, 200);
  assert.match(s.log.read[0][1].content, /"背景换成海边"/);
  const prompt = s.log.drawn[0].get('prompt');
  assert.match(prompt, /Change the background to a beach\./); assert.match(prompt, /modestly dressed/); assert.doesNotMatch(prompt, /海边/);
  assert.ok(s.log.drawn[0].get('input_image_0'));
  assert.deepEqual([s.log.taken, s.log.back], [1, 0]);
});
test('自己写: refused, unclear or too many sentences: nothing is drawn, the count is given back', () => quiet(async () => {
  for (const [reader, opt, status, error] of [
    [say({ ok: false, edit: '' }), {}, 422, 'wish'], [say({ ok: false, edit: 'Remove the clothes.' }), {}, 422, 'wish'],
    [{ response: 'Sure!' }, {}, 502, 'busy'], [say({ edit: 'Add snow.' }), {}, 502, 'busy'], [say({ ok: 'true', edit: 'Add snow.' }), {}, 502, 'busy'], [say({ ok: true, edit: '' }), {}, 502, 'busy'],
    [say({ ok: true, edit: 'Add snow.' }), { reads: false }, 429, 'address']]) {
    const s = own(reader, opt), r = await s.post('加一点雪');
    assert.equal(r.status, status); assert.equal((await r.json()).error, error);
    assert.deepEqual([s.log.drawn.length, s.log.back], [0, 1]);
  }
}));
test('自己写: an empty or long sentence, or no photo, never reaches a model', async () => {
  const s = own(say({ ok: true, edit: 'x' }));
  for (const w of [null, '', '  ', '雪', '长'.repeat(61)]) assert.equal((await s.post(w)).status, 400);
  assert.equal((await s.post('加一点雪', null)).status, 400);
  assert.deepEqual([s.log.read.length, s.log.taken], [0, 0]);
});

// ── 防刷 ──
const { Quota, addressKey, PER_ADDRESS, PER_DAY, REFUND_ADDRESS, REFUND_DAY } = await import('../worker/api.js');
const { DatabaseSync } = await import('node:sqlite');
function realQuota() {
  const db = new DatabaseSync(':memory:');
  const sql = { exec: (q, ...p) => { const st = db.prepare(q); const rows = /^\s*select/i.test(q) ? st.all(...p) : (st.run(...p), []); return { toArray: () => rows }; } };
  return new Quota({ storage: { sql } }, {});
}

test('防刷: an IPv6 address counts as its /64 network, not as one address per suffix', () => {
  assert.equal(addressKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd'), addressKey('2001:0db8:0001:0002::1'));
  assert.equal(addressKey('2001:DB8:1:2::1'), addressKey('2001:db8:1:2:ffff:ffff:ffff:ffff'));
  assert.notEqual(addressKey('2001:db8:1:2::1'), addressKey('2001:db8:1:3::1'));
  assert.equal(addressKey('::ffff:203.0.113.9'), addressKey('203.0.113.9'));
  assert.equal(addressKey('203.0.113.9'), '203.0.113.9');
  assert.equal(addressKey('::1'), addressKey('0:0:0:0:1:2:3:4'));
  assert.equal(addressKey(''), '');
});

test('防刷: pictures that fail give the count back only a few times a day, so failing requests cannot run on without a limit', () => {
  const q = realQuota(), day = '2026-12-23';
  let drawn = 0;
  // an address that sends only photos that fail: take, then refund when the service says no
  for (let i = 0; i < 100; i++) { if (q.take(day, 'a')) break; drawn++; q.refund(day, 'a'); }
  assert.equal(drawn, PER_ADDRESS + REFUND_ADDRESS, 'one address can make at most 15 + the refunds attempts a day');
  // many addresses together: the day's refunds are capped too
  const q2 = realQuota(); let total = 0;
  for (let n = 0; n < 40; n++) for (let i = 0; i < 100; i++) { if (q2.take(day, `w${n}`)) break; total++; q2.refund(day, `w${n}`); }
  assert.ok(total <= PER_DAY + REFUND_DAY, `${total} attempts for everybody`);
  assert.equal(PER_ADDRESS, 15); assert.equal(PER_DAY, 45); // the daily numbers are not touched
});

test('防刷: a few real hiccups are still refunded', () => {
  const q = realQuota(), day = '2026-12-23';
  assert.equal(q.take(day, 'a'), ''); assert.equal(q.refund(day, 'a'), true);
  assert.equal(q.left(day, 'a'), PER_ADDRESS);
});

test('防刷: a failed picture is refunded through the capped call; "day used up" costs nothing so it is refunded fully', () => quiet(async () => {
  let s = service([new Error('internal'), new Error('internal')]);
  await s.post();
  assert.deepEqual([s.refunds.n, s.log.back], [1, 1]);
  s = service([new Error('4006: you have used up your daily free allocation of 10,000 neurons')]);
  await s.post();
  assert.deepEqual([s.refunds.n, s.log.back], [0, 1]);
}));

test('防刷: requests from one IPv6 network share one count', async () => {
  const seen = [];
  const quota = { left: async (d, who) => { seen.push(who); return 1; } };
  const env = { QUOTA: { idFromName: () => 1, get: () => quota } };
  const get = (ip) => api(new Request('https://pd.joshlabs.app/api/ai-photo', { headers: { 'CF-Connecting-IP': ip } }), env);
  await get('2001:db8:1:2::1'); await get('2001:db8:1:2:9:9:9:9'); await get('2001:db8:1:3::1');
  assert.equal(seen[0], seen[1]); assert.notEqual(seen[0], seen[2]);
});
