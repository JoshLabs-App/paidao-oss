// Walks 调色 on the camera page in a headless Chrome: every kind of setting is changed while the
// camera runs, and the viewfinder, the saved photo, the editor and a video are measured against
// what the colour engine says. The camera is a made-up one that shows a chart of known colours.
// Three walks that need nothing of each other run side by side. Exit code 1 on a failure.
//   npm run walk:tune [-- --shots <dir>] [-- --url <url>]
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openApp, checks, off, through, PATCH } from './chart-camera.mjs';
import { makeFixtures, LOOK_FN } from './e2e-fixtures.mjs';
const dir = mkdtempSync(join(tmpdir(), 'paidao-tune-'));
const files = await makeFixtures(join(dir, 'files'));
const { check, crashed, end } = checks();
// one of 拍到's own filters with dark corners, and one without (a LUT holds no vignette and no grain)
const FILM = 'film', FLAT = 'cream';

/** The app with the camera running, and what the walks do with the panel. */
async function tuneApp(port) {
  const app = await openApp({ port }), { page, settle } = app;
  await app.load();
  const click = (sel) => page.evaluate((s) => document.querySelector(s).click(), sel);
  const pick = async (id) => { await click(`#filters [data-preset="${id}"]`); await settle(500); };
  const tab = async (id) => { await click(`#tune .ed-tabs [data-tab="${id}"]`); await settle(150); };
  const value = (key) => page.evaluate((k) => document.querySelector(`#tune [data-key="${k}"] .ed-slider-val`)?.textContent ?? null, key);
  const tuned = (id) => page.evaluate((i) => document.querySelector(`#filters [data-preset="${i}"]`)?.classList.contains('tuned'), id);
  const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('paidao.prefs')).tunes || {});
  const box = (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, b: r.bottom, r: r.right }; }, sel);
  return { ...app, click, pick, tab, value, tuned, kept, box };
}
const halfOf = (a, b) => a.map((p, i) => p && b[i] && p.map((v, c) => (v + b[i][c]) / 2));
/** One walk: an app of its own, closed at the end. */
async function walk(port, steps) {
  const app = await tuneApp(port);
  try { await steps(app); check(!app.errors.length, `no errors on the page ${app.errors.slice(0, 3).join(' | ')}`); } catch (e) { crashed(e); } finally { await app.close(); }
}

/** 原色 with every kind of slider, and small phones. */
async function sliders({ page, read, toast, settle, slide, shot, click, tab, value, kept, wanted, box }) {
  const plain = await read('live');
  check(off(plain, PATCH) <= 8, `the made-up camera shows the chart (${off(plain, PATCH)})`);

  // ---------- opening it ----------
  const before = await box('#stage');
  await page.click('#cam-tune'); await settle(400);
  const stage = await box('#stage'), panel = await box('#tune'), shutter = await box('#shutter');
  check(stage.b <= panel.y + 1 && panel.b <= shutter.y + 1 && shutter.b <= 844 && stage.h > before.h * 0.6, `the picture, the panel and the shutter are all in view (picture ${Math.round(stage.h)} of ${Math.round(before.h)} high)`);
  check((await page.evaluate(() => [...document.querySelectorAll('#tune .ed-tabs button')].map((b) => b.textContent).join(' '))) === '自动 滤镜 亮度 颜色 效果', 'its tabs');
  await shot('tune-open');

  // ---------- 亮度: seen at once, like the photo will be ----------
  await tab('light');
  await slide('#tune [data-key=Exposure2012]', 'ArrowRight', 10); await settle(500); // ten steps of 0.05
  let want = await wanted({ s: { Exposure2012: 0.5 } }), live = await read('live');
  check(await value('Exposure2012') === '+0.50' && off(live, want) <= 3, `曝光 +0.50 in the viewfinder (${off(live, want)}; without it ${off(live, plain)})`);
  await slide('#tune [data-key=Contrast2012]', 'Shift+ArrowRight', 4); await slide('#tune [data-key=Highlights2012]', 'Shift+ArrowLeft', 6); await slide('#tune [data-key=Shadows2012]', 'Shift+ArrowRight', 5); await settle(1300);
  const toneEdit = { s: { Exposure2012: 0.5, Contrast2012: 40, Highlights2012: -60, Shadows2012: 50 } };
  want = await wanted(toneEdit); live = await read('live');
  check(off(live, want) <= 5, `对比度、高光、阴影, which bend to the picture (${off(live, want)})`);
  await shot('tune-light');

  // a finger on the slider: the picture follows before it is lifted, and keeps running
  const knob = await box('#tune [data-key=Exposure2012] .ed-thumb'), track = await box('#tune [data-key=Exposure2012] .ed-track');
  await page.evaluate(() => { window.__frames = 0; const f = () => { window.__frames++; requestAnimationFrame(f); }; f(); });
  await page.mouse.move(knob.x + knob.w / 2, track.y + track.h / 2); await page.mouse.down();
  const seen = new Set(), t0 = Date.now();
  for (let i = 1; i <= 24; i++) { await page.mouse.move(knob.x + knob.w / 2 - i * 5, track.y + track.h / 2); await page.waitForTimeout(30); if (i % 4 === 0) seen.add(JSON.stringify(await read('live'))); }
  const frames = await page.evaluate(() => window.__frames), secs = (Date.now() - t0) / 1000;
  await page.mouse.up(); await settle(1200);
  check(seen.size >= 5, `the picture followed the finger (${seen.size} of 6 looks were different, ${Math.round(frames / secs)} frames a second)`);
  const dragged = Number(await value('Exposure2012'));
  want = await wanted({ s: { ...toneEdit.s, Exposure2012: dragged } });
  check(dragged < 0 && off(await read('live'), want) <= 5, `and stays where it was let go (${dragged}: ${off(await read('live'), want)})`);
  const [kx, ky] = await page.evaluate(() => { const r = document.querySelector('#tune [data-key=Exposure2012] .ed-thumb').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  await page.mouse.click(kx, ky); await page.mouse.click(kx, ky); await settle(300);
  check(await value('Exposure2012') === '0.00', 'a double tap puts it back');

  // press and hold on the picture: without anything
  await page.mouse.move(stage.x + stage.w / 2, stage.y + stage.h / 2); await page.mouse.down(); await settle(700);
  check(off(await read('live'), plain) <= 3, `holding the picture shows it without the changes (${off(await read('live'), plain)})`);
  await page.mouse.up(); await settle(500);
  check(off(await read('live'), await wanted({ s: { Contrast2012: 40, Highlights2012: -60, Shadows2012: 50 } })) <= 5, 'and letting go brings them back');

  // ---------- 曲线, 混色, 分级 ----------
  await click('#tune [data-act], #tune .ed-body .ed-link'); await settle(200);
  const curve = await box('#tune .ed-curve');
  await page.mouse.move(curve.x + curve.w * 0.5, curve.y + curve.h * 0.5); await page.mouse.down(); await page.mouse.move(curve.x + curve.w * 0.5, curve.y + curve.h * 0.3, { steps: 4 }); await page.mouse.up(); await settle(700);
  await shot('tune-curve');
  const edits = await kept(), curves = edits.natural.curves;
  check(curves.ToneCurvePV2012?.length === 3 && off(await read('live'), await wanted(edits.natural)) <= 5, `a point on the curve (${JSON.stringify(curves.ToneCurvePV2012)}: ${off(await read('live'), await wanted(edits.natural))})`);
  check(await page.evaluate(() => window.__paidaoBack()) && await page.evaluate(() => !!document.querySelector('#tune .ed-tabs:not([hidden])')), 'the back button leaves the curve, not the panel');
  await click('[data-act=tune-reset]'); await settle(500);
  check(off(await read('live'), plain) <= 3 && !(await kept()).natural, '复位: as it came');
  await page.evaluate(() => document.querySelector('#toast button').click()); await settle(600);
  check((await kept()).natural?.curves?.ToneCurvePV2012?.length === 3, '撤销 brings it back');
  await click('[data-act=tune-reset]'); await settle(300);
  await tab('color');
  await page.evaluate(() => [...document.querySelectorAll('#tune .ed-link')].find((b) => /混色/.test(b.textContent)).click()); await settle(150);
  await slide('#tune [data-key=SaturationAdjustmentRed]', 'Shift+ArrowLeft', 10); await settle(500);
  live = await read('live'); want = await wanted({ s: { SaturationAdjustmentRed: -100 } });
  const chroma = (p) => Math.max(...p) - Math.min(...p);
  check(off(live, want) <= 4 && chroma(live.find((p, i) => i === 1 && p) || [0, 255, 0]) > 80, `混色: only red loses its colour (${off(live, want)})`);
  await shot('tune-mix');
  await page.evaluate(() => document.querySelector('#tune .ed-back').click()); await settle(100);
  await page.evaluate(() => [...document.querySelectorAll('#tune .ed-link')].find((b) => /分级/.test(b.textContent)).click()); await settle(150);
  await page.evaluate(() => document.querySelector('#tune .ed-wheel').scrollIntoView({ block: 'nearest' }));
  const wheel = await box('#tune .ed-wheel');
  await page.mouse.move(wheel.x + wheel.w / 2, wheel.y + wheel.h / 2); await page.mouse.down(); await page.mouse.move(wheel.x + wheel.w * 0.8, wheel.y + wheel.h * 0.35, { steps: 5 }); await page.mouse.up(); await settle(600);
  const graded = (await kept()).natural;
  check(off(await read('live'), await wanted(graded)) <= 4 && Object.keys(graded.s).some((k) => /Hue$/.test(k) && !/Adjustment/.test(k)), `颜色分级 (${off(await read('live'), await wanted(graded))})`);
  await shot('tune-grade');
  await page.evaluate(() => document.querySelector('#tune .ed-back').click());
  await click('[data-act=tune-reset]'); await settle(400);

  // ---------- 白平衡, 自动, 黑白 ----------
  await tab('color');
  await slide('#tune [data-key=IncrementalTemperature]', 'Shift+ArrowRight', 4); await settle(400);
  check(off(await read('live'), await wanted({ s: { IncrementalTemperature: 40 } })) <= 4, '色温');
  await page.evaluate(() => [...document.querySelectorAll('#tune .ed-chips button')].find((b) => b.textContent === '相机的').click()); await settle(200);
  await page.evaluate(() => { window.__light = 'sepia(.55)'; }); await settle(700); // a warm lamp
  const warm = await read('live'), cast = (p) => Math.abs(p[0] - p[2]);
  await page.click('#tune .ed-dropper'); await settle(100);
  const st = await box('#stage'), shape = st.w / st.h, wide = Math.min(1, shape / (4 / 3)), spot = 7; // the grey patch, if it is in the picture; else the yellow-green middle
  const at = (k) => ((k + 0.5) / 8 - (1 - wide) / 2) / wide;
  const greyIn = at(spot) < 0.97 ? spot : 4;
  await page.mouse.click(st.x + st.w * at(greyIn), st.y + st.h * 0.2); await settle(700);
  const neutral = await read('live');
  check(cast(warm[greyIn]) > 15 && cast(neutral[greyIn]) <= 6, `吸管: what was tapped is grey now (${warm[greyIn]} → ${neutral[greyIn]})`);
  await page.evaluate(() => { window.__light = 'none'; });
  await click('[data-act=tune-reset]'); await settle(600);
  await page.evaluate(() => { window.__light = 'brightness(.45)'; }); await settle(900);
  const dark = await read('live');
  await click('#tune [data-tab=auto]'); await settle(900);
  const lit = await read('live'), mean = (a) => a.flat().filter((v) => v != null).reduce((s, v) => s + v, 0);
  check(mean(lit) > mean(dark) * 1.2 && await page.evaluate(() => document.querySelector('#tune [data-tab=auto]').classList.contains('on')), '自动 lifts a dark picture');
  await click('#tune [data-tab=auto]'); await settle(500);
  check(off(await read('live'), dark) <= 3, 'pressed again: off');
  await page.evaluate(() => { window.__light = 'none'; }); await settle(500);
  await tab('color'); await click('#tune .ed-toggle'); await settle(500);
  check((await read('live')).every((p) => !p || chroma(p) <= 2), '黑白');
  await click('#tune .ed-toggle'); await settle(300);

  // ---------- 效果 ----------
  await tab('effects');
  check(await page.evaluate(() => !document.querySelector('#tune [data-key=Texture]') && !document.querySelector('#tune [data-key=Clarity2012]') && !!document.querySelector('#tune [data-key=Dehaze]')), 'only what can be drawn for every frame is offered');
  await slide('#tune [data-key=PostCropVignetteAmount]', 'Shift+ArrowLeft', 8); await slide('#tune [data-key=Dehaze]', 'Shift+ArrowRight', 3); await settle(1000);
  const effects = { s: { PostCropVignetteAmount: -80, Dehaze: 30 } };
  check(off(await read('live'), await wanted(effects)) <= 6, `晕影 and 去朦胧 (${off(await read('live'), await wanted(effects))})`);
  await shot('tune-effects');
  await click('[data-act=tune-reset]'); await settle(300);
  await page.click('[data-act=tune-done]'); await settle(300);
  check(!(await page.evaluate(() => document.getElementById('camera').classList.contains('tuning'))) && Math.abs((await box('#stage')).h - before.h) < 2, '完成 puts the camera page back');

  // ---------- small phones ----------
  for (const [w, h] of [[360, 640], [320, 568]]) {
    await page.setViewportSize({ width: w, height: h }); await settle(300);
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('#camera .cam-top:not([hidden]) button:not([hidden])')].every((b) => { const r = b.getBoundingClientRect(); return !r.width || (r.left >= 0 && r.right <= innerWidth); }));
    await page.click('#cam-tune'); await settle(350);
    const s = await box('#stage'), p = await box('#tune'), b = await box('#shutter');
    check(fits && s.h > h * 0.3 && s.b <= p.y + 1 && b.b <= h, `${w} × ${h}: everything fits (picture ${Math.round(s.w)} × ${Math.round(s.h)})`);
    await shot(`tune-${w}`);
    await page.click('[data-act=tune-done]'); await settle(200);
  }
}

/** One of 拍到's own filters: 数量, sliders over it, the photo, the editor, a restart, the front camera. */
async function ownFilter({ page, read, text, toast, clearToast, settle, load, slide, shot, click, pick, tab, value, tuned, kept, wanted }) {
  const plain = await read('live');
  // ---------- one of 拍到's own filters: 数量, and sliders on top ----------
  await pick(FILM);
  const asIs = await read('live');
  await click(`#filters [data-preset="${FILM}"]`); await settle(400);
  check(await page.evaluate(() => document.getElementById('camera').classList.contains('tuning')), 'a tap on the filter in use opens its settings');
  await tab('profile'); await shot('tune-filter');
  await slide('#tune [data-key=ProfileAmount]', 'Shift+ArrowLeft', 5); await settle(500);
  let live = await read('live');
  const halfway = halfOf(plain, asIs);
  check(await value('ProfileAmount') === '50' && off(live, halfway) <= 4, `数量 50 of 「${FILM}」 is halfway (${off(live, halfway)})`);
  await slide('#tune [data-key=ProfileAmount]', 'Shift+ArrowRight', 10); await tab('light'); await slide('#tune [data-key=Exposure2012]', 'ArrowRight', 6); await settle(700);
  const own = (await kept())[FILM];
  check(own.profile === FILM && own.s.ProfileAmount === 150 && off(await read('live'), await wanted(own)) <= 5, `150 and a slider on top (${off(await read('live'), await wanted(own))})`);

  // ---------- the photo and the editor ----------
  await clearToast(); await page.click('#shutter'); await toast(/照片已/); await settle(500);
  live = await read('live');
  const photo = await read('photo');
  check(off(photo, live) <= 8 && off(await read('raw'), plain) <= 8, `a photo taken with the panel open is what was seen (${off(photo, live)}), its original is untouched`);
  await page.click('#cam-last'); await page.waitForSelector('#edit.active .ed-canvas'); await settle(900);
  check(off(await read('editor'), photo) <= 8, `the editor opens it the same (${off(await read('editor'), photo)})`);
  await page.click('[data-tool=edit]'); await settle(300);
  check(await text('.ed-panel [data-key=Exposure2012] .ed-slider-val') === '+0.30', 'with the slider where it was');
  await page.evaluate(() => document.querySelector('.ed-panel .ed-tabs [data-tab=profile]').click()); await settle(500);
  check(await text('.ed-panel [data-key=ProfileAmount] .ed-slider-val') === '150', 'and the 数量 of the filter');
  await page.click('[data-act=back]'); await page.waitForSelector('#camera.active'); await settle(1500);

  // ---------- every filter keeps its own ----------
  await page.evaluate(() => { if (document.getElementById('camera').classList.contains('tuning')) document.querySelector('[data-act=tune-done]').click(); }); await settle(400);
  check(await tuned(FILM) && !(await tuned('natural')), 'a dot marks the filter that was changed');
  await pick('natural'); check(off(await read('live'), plain) <= 3, 'another filter is as it came');
  await pick(FILM); check(off(await read('live'), photo) <= 8, 'back: the changes are still there');
  await load(); check(off(await read('live'), photo) <= 8 && await page.evaluate(() => document.getElementById('cam-tune').classList.contains('on')), 'and after a restart');
  await settle(3000);
  const tile = await page.evaluate((i) => { const c = document.querySelector(`#filters [data-preset="${i}"] canvas`).getContext('2d'); return [...c.getImageData(40, 24, 1, 1).data.slice(0, 3)]; }, FILM);
  const tilePlain = await page.evaluate(() => [...document.querySelector('#filters [data-preset="natural"] canvas').getContext('2d').getImageData(40, 24, 1, 1).data.slice(0, 3)]);
  check(tile.some((v, c) => Math.abs(v - tilePlain[c]) > 8), 'its small picture shows them too');
  await shot('tune-strip');

  // ---------- the front camera is a mirror ----------
  await page.click('#cam-flip'); await toast(/前置/); await settle(1200);
  const flipped = await read('live'), mirrorOf = (a) => [...a].reverse();
  check(off(flipped, mirrorOf(photo)) <= 9, `the front camera is a mirror, with the same colours (${off(flipped, mirrorOf(photo))})`);
  await page.click('#cam-flip'); await toast(/后置/); await settle(1000);
}

/** A Lightroom preset and a LUT in the panel, 存为滤镜, a video. */
async function presets({ page, read, text, toast, clearToast, names, idOf, settle, slide, shot, click, pick, tab, value, tuned, kept, wanted }) {
  // ---------- a Lightroom preset: 数量 under a slider that was moved by hand ----------
  await page.evaluate(() => document.querySelector('#filters .add').click()); await page.setInputFiles('#looks-file', [files['Teal Profile.xmp'], files['Swap RB.cube'], files['Bright Fade.xmp']]);
  await toast(/已导入/); await settle(500);
  const fly = await page.evaluate(() => document.querySelector('#filters [data-preset^="lr-"]').dataset.preset);
  await pick(fly);
  const presetPlain = await read('live');
  await page.click('#cam-tune'); await settle(300); await tab('light');
  const expo = Number(await value('Exposure2012')), con = Number(await value('Contrast2012'));
  await slide('#tune [data-key=Whites2012]', 'Shift+ArrowRight', 2); const whites = await value('Whites2012');
  await tab('profile'); await slide('#tune [data-key=preset-amount]', 'Shift+ArrowLeft', 5); await settle(700); await shot('tune-preset');
  await tab('light');
  check(await value('Whites2012') === whites && Math.abs(Number(await value('Contrast2012')) - con / 2) <= 1 && Math.abs(Number(await value('Exposure2012')) - expo / 2) <= 0.01, `数量 50 halves what the preset set (对比度 ${con} → ${await value('Contrast2012')}), 白色 stays at ${whites}`);
  const half = (await kept())[fly];
  await settle(600);
  check(off(await read('live'), await wanted(half)) <= 6 && off(await read('live'), presetPlain) > 3, `in the viewfinder too (${off(await read('live'), await wanted(half))})`);

  // a LUT over it, chosen in the panel
  await tab('profile');
  const swap = await idOf('Swap RB');
  await page.evaluate((i) => document.querySelector(`#tune [data-preset="${i}"]`).click(), swap); await settle(700);
  const noLut = await wanted({ ...half, look: null });
  let live = await read('live');
  check(off(live, through(noLut, LOOK_FN.swap)) <= 8, `then a LUT goes over the sliders (${off(live, through(noLut, LOOK_FN.swap))})`);
  await shot('tune-lut');

  // ---------- 存为滤镜 ----------
  const mix = await read('live');
  await click('[data-act=tune-keep]'); await settle(200); await shot('tune-keep');
  await page.fill('#camera .ed-input', '我的配方'); await clearToast(); await page.keyboard.press('Enter');
  check(/已存成滤镜「我的配方」/.test(await toast(/已存成滤镜/)), '存为滤镜');
  await settle(900);
  const mine = await idOf('我的配方');
  check(mine?.startsWith('lru-') && await text('.tune-name') === '我的配方' && off(await read('live'), mix) <= 4, `the new filter is in use and looks the same (${off(await read('live'), mix)})`);
  check(!(await tuned(fly)) && !(await kept())[fly], 'the filter it was made from is as it came again');
  await tab('light'); check(await value('Whites2012') === whites, 'its sliders are still sliders');
  await page.click('[data-act=tune-done]'); await settle(300);
  await pick(FLAT); await page.click('#cam-tune'); await settle(300); await tab('light'); await slide('#tune [data-key=Contrast2012]', 'Shift+ArrowRight', 3); await settle(900);
  const over = await read('live');
  await click('[data-act=tune-keep]'); await settle(200);
  check(/颜色表/.test(await text('#camera .ed-sheet-note')), 'over one of 拍到\'s own filters it is a LUT, and the sheet says so');
  await page.fill('#camera .ed-input', '我的胶片'); await clearToast(); await page.keyboard.press('Enter'); await toast(/已存成滤镜/); await settle(900);
  check((await names()).includes('我的胶片') && off(await read('live'), over) <= 4, `the LUT of 「${FLAT}」 looks the same (${off(await read('live'), over)})`);
  await page.click('[data-act=tune-done]'); await settle(300);

  // ---------- what a preset has that the viewfinder cannot show ----------
  await pick('lr-city'); await clearToast(); await page.click('#shutter'); await toast(/照片已/); await settle(300);
  const crisp = await page.evaluate(async () => {
    const [{ renderEdit }, { applyColor }, { lookStats }, { filterEdit }, { listItems }] = await Promise.all(['core/lrextra.js', 'core/color.js', 'core/lrstats.js', 'core/lrtune.js', 'album.js'].map((f) => import(`./${f}`)));
    const it = (await listItems()).find((x) => x.type === 'photo'), W = it.w, H = it.h;
    const px = async (blob) => { const c = new OffscreenCanvas(W, H), g = c.getContext('2d'); g.drawImage(await createImageBitmap(blob), 0, 0); return g.getImageData(0, 0, W, H).data; };
    const photo = await px(it.blob), all = await px(it.raw), without = all.slice();
    renderEdit(all, W, H, filterEdit(it.preset), { stats: lookStats(all, W, H), photo: [W, H] });
    applyColor(without, W, H, it.preset);
    // how much of what 纹理 and 清晰度 change is in the photo: 1 = all of it, 0 = nothing (the noise of a JPEG has no part in either direction)
    let has = 0, whole = 0;
    for (let i = 0; i < all.length; i += 4) { const y = (p) => 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2], d = y(all) - y(without); whole += d * d; has += d * (y(photo) - y(without)); }
    return { preset: it.preset, stale: !!it.stale, share: has / whole };
  });
  check(crisp.preset === 'lr-city' && !crisp.stale && crisp.share > 0.85 && crisp.share < 1.15, `纹理 and 清晰度 of 「City」 are in the photo, as the editor draws them (${Math.round(crisp.share * 100)} %)`);

  // ---------- a video ----------
  await pick(fly); await page.click('#cam-tune'); await settle(300); await tab('light'); await slide('#tune [data-key=Exposure2012]', 'Shift+ArrowRight', 1); await settle(600);
  await page.click('[data-act=tune-done]'); await settle(300);
  live = await read('live');
  await page.click('#modes [data-mode=video]'); await settle(200);
  await page.click('#shutter'); await settle(1800); await page.click('#shutter'); await toast(/视频已/); await settle(300);
  check(off(await read('video'), live) <= 26, `a recording has it in it (${off(await read('video'), live)})`);
  await page.click('#modes [data-mode=photo]');
}

await Promise.all([walk(33000, sliders), walk(33100, ownFilter), walk(33200, presets)]);
rmSync(dir, { recursive: true, force: true });
end();
