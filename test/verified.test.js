// 识别库从公共 CDN 下载后，内容必须和写死的 SHA-256 一致才会执行。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sha256Hex, fetchVerifiedBytes } from '../web/verified.js';

const bytes = new TextEncoder().encode('export const x = 1;');
const good = await sha256Hex(bytes);
const serve = (body, ok = true) => async () => ({ ok, status: ok ? 200 : 404, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) });

test('sha256Hex matches the known value', async () => {
  assert.equal(await sha256Hex(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
test('the expected file passes, a swapped or truncated file is refused', async () => {
  assert.equal((await fetchVerifiedBytes('u', good, { fetchFn: serve(bytes) })).byteLength, bytes.length);
  await assert.rejects(fetchVerifiedBytes('u', good, { fetchFn: serve(new TextEncoder().encode('export const x = 2;')) }), /does not match/);
  await assert.rejects(fetchVerifiedBytes('u', good, { fetchFn: serve(bytes.slice(0, 5)) }), /does not match/);
  await assert.rejects(fetchVerifiedBytes('u', good, { fetchFn: serve(bytes, false) }), /HTTP 404/);
});
test('without crypto.subtle nothing runs (fails closed)', async () => {
  await assert.rejects(fetchVerifiedBytes('u', good, { fetchFn: serve(bytes), subtle: null }), /crypto\.subtle/);
});
test('detector.js: the CDN copy goes through the check, versions are pinned', () => {
  const src = readFileSync(new URL('../web/detector.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /import\(CDN/, 'no direct import from the CDN');
  assert.doesNotMatch(src, /\/latest\//, 'no unpinned model address');
  assert.match(src, /CDN_SHA256/);
  for (const f of ['vision_bundle.mjs', 'wasm/vision_wasm_internal.js', 'wasm/vision_wasm_internal.wasm', 'wasm/vision_wasm_nosimd_internal.js', 'wasm/vision_wasm_nosimd_internal.wasm']) assert.ok(src.includes(`'${f}': '`), f);
});
