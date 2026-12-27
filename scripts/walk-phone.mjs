// Walks 手机相册 in a headless Chrome inside a made-up app with 300 photos: the permission, months and
// folders, the large picture, a LUT-like filter in the editor and back, a photo only looked at, several at
// once, a photo that cannot be had; a browser and an older app do not offer it.
//   npm run walk:phone [-- --shots <dir>] [-- --url <url>]
import { readFileSync } from 'node:fs';
import { openApp, checks } from './chart-camera.mjs';
const { check, crashed, end } = checks();
const SAMPLES = ['walk', 'wall', 'selfie-chin'].map((f) => readFileSync(new URL(`../web/samples/${f}.jpg`, import.meta.url)));

function fakeApp(o) {
  const T = window.__app = { access: 'ask', answer: 'all', settings: 0, gone: 0 };
  const all = Array.from({ length: 300 }, (_, i) => ({ id: `A${i}/L0/001`, t: Date.UTC(2026, 11, 20, 12) - i * 6 * 36e5 }));
  const some = (a) => (a === 'wx' ? all.filter((_, i) => i % 3 === 1) : all).slice(T.gone);
  const app = {
    info: () => JSON.stringify({ platform: 'ios', versionName: '1.0.999', versionCode: 9999, bundleId: 'walk' }), cameras: () => '[]', saveBegin: () => '',
    ...(o.old ? {} : {
      phoneAccess: () => T.access, phoneAsk: () => setTimeout(() => { T.access = T.answer; window.__paidaoPhone(T.answer); }, 50), phoneSettings: () => { T.settings++; },
      phoneAlbums: () => JSON.stringify([{ id: 'cam', name: '相机', n: 300 }, { id: 'wx', name: '微信', n: 100 }]),
      phoneList: (a, from, n) => JSON.stringify(some(a).slice(from, from + n)),
    }),
  };
  window.PaidaoNative = new Proxy(app, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' && !k.startsWith('phone') ? () => '' : undefined) });
}
const open = async (o) => {
  const app = await openApp({ port: 36700, init: fakeApp, initArg: o }), asked = [];
  await app.page.route('**/phone/pic*', (r) => {
    const q = new URL(r.request().url()).searchParams, n = Number(q.get('id').slice(1).split('/')[0]);
    asked.push([n, q.get('s')]);
    return n === 7 ? r.fulfill({ status: 404, body: '' }) : r.fulfill({ contentType: 'image/jpeg', headers: { 'X-Name': encodeURIComponent(`照片 ${n}.HEIC`) }, body: SAMPLES[n % 3] });
  });
  await app.load();
  return Object.assign(app, { asked });
};
const album = (page) => page.evaluate(() => document.getElementById('open-album').click());
const items = (page) => page.evaluate(async () => (await (await import('./album.js')).listItems()).map((x) => ({ name: x.name, phoneId: x.phoneId, edited: !!x.edited, preset: x.preset })));

try {
  const app = await open({});
  try {
    const { page, settle, shot, text, toast, asked } = app, active = (id) => page.waitForSelector(`#${id}.active`);
    await page.click('#cam-last'); await active('album');
    await page.evaluate(() => window.__paidaoBack()); await active('camera');
    await page.click('#cam-modules'); await page.click('[data-module=album]'); await active('album');
    check((await page.locator('#a-where button').allTextContents()).join() === '拍到,手机相册', 'the album has two halves');
    await page.click('#a-where button:nth-child(2)'); await settle(300);
    await page.waitForSelector('.phone-note .btn'); const says = await text('.phone-note .btn');
    check(says === '允许访问手机相册' && !asked.length, `nothing is read before the owner agrees: ${says}, ${asked.length}`);
    await page.evaluate(() => { window.__app.answer = 'no'; });
    await page.click('.phone-note .btn'); await settle(300);
    await page.click('.phone-note .btn');
    check(await page.evaluate(() => window.__app.settings) === 1, 'turned down: the button leads to the settings');
    await page.evaluate(() => { window.__app.access = 'all'; document.dispatchEvent(new Event('visibilitychange')); }); await settle(700);
    check(await page.locator('.phone-note').isHidden() && await page.locator('.phone-grid .aitem').count() >= 120, 'allowed in the settings: the photos are there');
    check(await page.locator('#a-grid').isHidden() && await page.locator('#a-auto').isHidden(), 'the other half is put away');
    check(/^(今天|昨天|(\d+年)?\d+月\d+日 星期.)$/.test(await page.locator('.phone-grid .photo-day').first().textContent()), 'by day');
    await shot('grid');
    for (let i = 0; i < 12; i++) { await page.evaluate(() => scrollTo(0, document.body.scrollHeight)); await settle(120); }
    check(await page.locator('.phone-grid .aitem').count() === 300, 'scrolling brings all of them, each once');
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing sticks out sideways');
    await page.click('.folders button:nth-child(3)'); await settle(400);
    check(await page.locator('.phone-grid .aitem').count() === 100, 'a folder shows its own');
    await page.click('.folders button:nth-child(1)'); await settle(400);

    // ---------- one ----------
    await page.locator('.phone-grid .aitem').nth(4).click(); await active('phone'); await settle(500);
    check(await page.evaluate(() => document.querySelector('#phone canvas').width) > 100, 'the large picture');
    await shot('large');
    await page.keyboard.press('ArrowRight'); await settle(700); await page.keyboard.press('ArrowLeft'); await settle(700);
    check((await items(page)).length === 0, 'looking copies nothing');
    await page.click('#phone .btn.solid'); await active('edit'); await settle(1200);
    check((await items(page))[0]?.name === '照片 4.jpg', `a copy under its own name: ${JSON.stringify(await items(page))}`);
    await page.evaluate(() => window.__paidaoBack()); await active('phone'); await settle(500);
    check((await items(page)).length === 0, 'nothing done to it: the copy goes again');
    await page.click('#phone .btn.solid'); await active('edit'); await settle(1500);
    await page.evaluate(() => [...document.querySelectorAll('#edit button')].find((b) => b.textContent.trim() === '预设').click()); await settle(900);
    await shot('editor');
    await page.evaluate(() => { const b = [...document.querySelectorAll('#edit [data-preset], #edit .ed-preset')].filter((x) => x.offsetParent); (b[3] || b[1]).click(); }); await settle(800);
    for (let i = 0; i < 4 && !(await page.evaluate(() => document.getElementById('phone').classList.contains('active'))); i++) { await page.evaluate(() => window.__paidaoBack()); await settle(1200); }
    const kept = await items(page);
    check(kept.length === 1 && kept[0].edited && kept[0].phoneId === 'A4/L0/001', `edited: it stays: ${JSON.stringify(kept)}`);
    check(await text('#phone .btn.solid') === '接着修' && await text('#phone .keep-top small') === '已修过', 'and shows here the way it looks now');
    await shot('edited');
    await page.evaluate(() => window.__paidaoBack()); await active('album'); await settle(300);
    check(await page.locator('.phone-grid .ebadge').count() === 1, 'with a mark in the grid');

    // ---------- several ----------
    await page.click('#a-phone .album-add .btn'); 
    for (const i of [4, 5, 6, 7]) await page.locator('.phone-grid .aitem').nth(i).click();
    check(await text('.pickbar:not([hidden]) span') === '已选 4 张', 'four chosen');
    await shot('choose');
    await page.click('#a-phone .pickbar .solid'); await page.waitForSelector('#album:not(.phone-on) .batch-head'); await settle(1500);
    check((await items(page)).length === 3 && (await text('.batch-head span')) === '已选 3 个', `one was there, two copied, one could not be had: ${(await items(page)).length}`);
    check(await page.locator('#album .ed-sheet').first().isVisible(), 'the filters are open for them');
    await shot('batch');
    check(asked.every(([, s]) => ['0', '360', '1600'].includes(s)), 'only the three sizes the apps know');
  } finally { await app.close(); }

  for (const [what, o] of [['an older app', { old: true }]]) {
    const a = await open(o);
    try { await album(a.page); await a.settle(400); check(await a.page.locator('#a-where').isHidden() && await a.page.locator('#a-add').isVisible(), `${what}: not offered, the album is as before`); } finally { await a.close(); }
  }
  const b = await openApp({ port: 36700 });
  try { await b.load(); await album(b.page); await b.settle(400); check(await b.page.locator('#a-where').isHidden(), 'a browser: not offered'); } finally { await b.close(); }
} catch (e) { crashed(e); }
end();
