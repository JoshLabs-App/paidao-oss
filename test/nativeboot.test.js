// 热更新试运行：页面报「启动正常」时要带上自己加载的那个包的编号，
// 哪怕这时原生那边已经又下好了一个新包。
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('bootHealthy reports the bundle this page was loaded from, not the one that arrived later', async () => {
  let current = 'bundle-A';
  const reported = [];
  globalThis.window = { PaidaoNative: {
    saveBegin() {}, info: () => JSON.stringify({ versionCode: 250, bundleId: current }),
    bootHealthy: (id) => reported.push(id), setBars() {},
  } };
  const native = await import('../web/native.js');
  current = 'bundle-B'; // a new bundle was downloaded while this page was still starting
  native.bootHealthy();
  assert.deepEqual(reported, ['bundle-A']);
  delete globalThis.window;
});
