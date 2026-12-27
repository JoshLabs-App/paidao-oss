// 发布守卫：旧工作区、没提交的改动、线上版本不在历史里，都必须拦下。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { judge, gather } from '../scripts/release-guard.mjs';

const sh = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function repo() {
  const base = mkdtempSync(join(tmpdir(), 'guard-'));
  const origin = join(base, 'origin.git');
  const w = join(base, 'w');
  sh(base, 'init', '-q', '--bare', '-b', 'main', origin);
  sh(base, 'clone', '-q', origin, w);
  sh(w, 'config', 'user.email', 't@t'); sh(w, 'config', 'user.name', 't');
  const commit = (n) => { writeFileSync(join(w, 'f.txt'), n); sh(w, 'add', '.'); sh(w, 'commit', '-q', '-m', n); return sh(w, 'rev-parse', 'HEAD'); };
  return { base, w, commit };
}

test('judge: clean, up to date, contains live -> no problems', () => {
  assert.deepEqual(judge({ dirty: false, headContainsOriginMain: true, liveCommit: 'abc', liveKnownLocally: true, headContainsLive: true }), []);
  assert.deepEqual(judge({ dirty: false, headContainsOriginMain: true, liveCommit: null, liveKnownLocally: true, headContainsLive: true }), []);
});
test('judge: every kind of bad state is a problem', () => {
  const ok = { dirty: false, headContainsOriginMain: true, liveCommit: 'abcdef1234567', liveKnownLocally: true, headContainsLive: true };
  assert.equal(judge({ ...ok, dirty: true }).length, 1);
  assert.equal(judge({ ...ok, headContainsOriginMain: false }).length, 1);
  assert.equal(judge({ ...ok, headContainsLive: false }).length, 1);
  assert.equal(judge({ ...ok, liveKnownLocally: false, headContainsLive: false }).length, 1);
  assert.equal(judge({ ...ok, liveReadable: false }).length, 1);
  assert.equal(judge({ ...ok, originMainKnown: false, headContainsOriginMain: false }).length, 1);
});

test('gather: a checkout behind origin/main, or behind the live commit, is stopped', async () => {
  const { base, w, commit } = repo();
  try {
    const c1 = commit('1');
    sh(w, 'push', '-q', 'origin', 'main');
    const c2 = commit('2');
    sh(w, 'push', '-q', 'origin', 'main');
    // up to date, live built from c1
    let g = await gather(w, async () => ({ commit: c1 }));
    assert.deepEqual(judge(g), []);
    // old checkout: go back to c1 while origin/main is c2
    sh(w, 'checkout', '-q', c1);
    g = await gather(w, async () => ({ commit: c2 }));
    const msgs = judge(g).join('|');
    assert.match(msgs, /origin\/main/);
    assert.match(msgs, /线上版本/);
    // dirty tracked file
    sh(w, 'checkout', '-q', 'main');
    writeFileSync(join(w, 'f.txt'), 'changed');
    assert.match(judge(await gather(w, async () => ({ commit: c2 }))).join('|'), /没提交/);
    sh(w, 'checkout', '-q', '--', 'f.txt');
    // live site unreachable / commit unknown locally
    assert.match(judge(await gather(w, async () => { throw new Error('offline'); })).join('|'), /读不到线上/);
    assert.match(judge(await gather(w, async () => ({ commit: 'deadbeef'.repeat(5) }))).join('|'), /本地没有/);
    // a commit ahead of origin/main (publish-android.sh commits latest.json first) is fine
    const c3 = commit('3');
    assert.deepEqual(judge(await gather(w, async () => ({ commit: c2 }))), []);
    assert.notEqual(c3, c2);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('build.mjs writes the commit into version.json; both deploy scripts call the guard', async () => {
  const { readFile } = await import('node:fs/promises');
  assert.match(await readFile(new URL('../scripts/build.mjs', import.meta.url), 'utf8'), /rev-parse', 'HEAD'/);
  for (const f of ['deploy-site.sh', 'publish-android.sh']) assert.match(await readFile(new URL(`../scripts/${f}`, import.meta.url), 'utf8'), /release-guard\.mjs/);
});
