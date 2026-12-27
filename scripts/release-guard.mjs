// 发布守卫：发布前确认「这份代码是从线上版本往前走的」，否则停下。
// Release guard: refuse to deploy from a stale checkout (one that lacks origin/main, lacks the
// commit the live site was built from, or has uncommitted changes). A stale checkout would
// silently roll every phone back (and drop worker/ and android/latest.json).
//   node scripts/release-guard.mjs            checks, exit 1 when it must stop
//   PAIDAO_FORCE_DEPLOY=1 or --force          prints the problems but lets the release go on
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const LIVE = 'https://pd.joshlabs.app/version.json';

// Pure decision: facts in, list of problems out (empty = fine). Easy to test.
export function judge({ dirty, headContainsOriginMain, liveCommit, liveKnownLocally, headContainsLive, originMainKnown = true, liveReadable = true }) {
  const problems = [];
  if (!originMainKnown) problems.push('找不到 origin/main：先 git fetch origin（或这不是正式仓库）');
  else if (!headContainsOriginMain) problems.push('当前提交不包含 origin/main：这是旧工作区，先 git rebase origin/main（或合并最新 main）再发布');
  if (dirty) problems.push('有没提交的改动：先提交（或还原）再发布，不然线上版本对不上任何一个提交');
  if (!liveReadable) problems.push('读不到线上 version.json，没法确认线上是哪一版：检查网络后重试');
  else if (liveCommit) {
    if (!liveKnownLocally) problems.push(`线上版本来自提交 ${liveCommit.slice(0, 10)}，本地没有这个提交：先 git fetch origin`);
    else if (!headContainsLive) problems.push(`当前提交不包含线上版本的提交 ${liveCommit.slice(0, 10)}：从这里发会把线上悄悄退回旧版`);
  }
  return problems;
}

const git = (args, cwd) => { try { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };
const isAncestor = (a, b, cwd) => git(['merge-base', '--is-ancestor', a, b], cwd) !== null;

export async function gather(cwd, fetchLive = defaultFetchLive) {
  git(['fetch', '--quiet', 'origin'], cwd);
  const originMainKnown = git(['rev-parse', '--verify', '--quiet', 'origin/main'], cwd) !== null;
  const dirty = (git(['status', '--porcelain', '--untracked-files=no'], cwd) ?? 'x') !== '';
  let liveCommit = null; let liveReadable = true;
  // the network can hiccup (and the machine can be overloaded): three tries before giving up
  for (let i = 0; i < 3; i++) {
    try { liveCommit = (await fetchLive()).commit || null; liveReadable = true; break; } catch { liveReadable = false; if (i < 2) await new Promise((r) => setTimeout(r, 2000)); }
  }
  const liveKnownLocally = !liveCommit || git(['cat-file', '-e', `${liveCommit}^{commit}`], cwd) !== null;
  return {
    dirty,
    originMainKnown,
    headContainsOriginMain: originMainKnown && isAncestor('origin/main', 'HEAD', cwd),
    liveCommit,
    liveReadable,
    liveKnownLocally,
    headContainsLive: !liveCommit || (liveKnownLocally && isAncestor(liveCommit, 'HEAD', cwd)),
  };
}

async function defaultFetchLive() {
  const r = await fetch(`${LIVE}?t=${Date.now()}`, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const problems = judge(await gather(root));
  if (!problems.length) { console.log('==> release guard: ok'); process.exit(0); }
  console.error('发布守卫拦下了这次发布：\n' + problems.map((p) => `  - ${p}`).join('\n'));
  if (process.argv.includes('--force') || process.env.PAIDAO_FORCE_DEPLOY === '1') { console.error('已加 --force / PAIDAO_FORCE_DEPLOY=1，照发。'); process.exit(0); }
  process.exit(1);
}
