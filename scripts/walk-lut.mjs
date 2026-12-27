// Walks the LUTs in a headless Chrome: every kind of file the app takes is really imported through
// the 导入 sheet, and the colours are measured where the user sees them: in the viewfinder, on the
// filter strip, in the saved photo, in a recorded video and in the editor. The camera is a made-up
// one that shows a chart whose colours are known. Exit code 1 on a failure.
//   npm run walk:lut [-- --shots <dir>] [-- --url <url>]
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openApp, checks, off, through, PATCH } from './chart-camera.mjs';
import { makeFixtures, LOOK_FN } from './e2e-fixtures.mjs';
import { parseCube, lutSampler } from '../core/lut.js';
import { readTableFile } from '../core/lutfile.js';
import { sampleProfile } from '../core/lutprofile.js';
const dir = mkdtempSync(join(tmpdir(), 'paidao-lut-'));
const files = await makeFixtures(join(dir, 'files'));
const { check, crashed, end } = checks();
const app = await openApp({ port: 36200 });
try {
  const { page, errors, read, text, toast, names, idOf, settle, load, slide, shot, wanted } = app;
  await load();
  const openSheet = async () => { if (await page.evaluate(() => document.getElementById('looks').hidden)) await page.evaluate(() => document.querySelector('#filters .add').click()); };
  const give = async (...list) => { await openSheet(); await page.evaluate(() => { document.getElementById('toast').textContent = ''; }); await page.setInputFiles('#looks-file', list.map((n) => files[n])); };
  const pick = async (name) => { const id = await idOf(name); await page.evaluate((i) => { const b = document.querySelector(`#filters [data-preset="${i}"]`); if (!b.classList.contains('on')) b.click(); }, id); await settle(); return id; }; // (a tap on the one in use opens 调色)

  const plain = await read('live');
  if (process.env.DEBUG) console.log(JSON.stringify({ plain, raw: PATCH }));
  check(off(plain, PATCH) <= 8, `the made-up camera shows the chart (${off(plain, PATCH)})`);

  // ---------- one .cube ----------
  await openSheet(); await settle(200); await shot('lut-sheet');
  check(/LUT/.test(await text('#looks-title')) && /\.cube/.test(await text('#looks .fine')), 'the sheet says which files it takes');
  await give('Swap RB.cube');
  check(/已导入「Swap RB」/.test(await toast(/已导入/)), 'a .cube is imported');
  check(await page.evaluate(() => document.getElementById('looks').hidden), 'the sheet closes by itself');
  await settle(600);
  const swap = await idOf('Swap RB');
  check(await page.evaluate((i) => document.querySelector(`#filters [data-preset="${i}"]`)?.classList.contains('on'), swap), 'and is the filter in use');
  check((await page.evaluate(() => [...document.querySelectorAll('#filters .fam')].map((e) => e.textContent))).includes('LUT'), 'the strip has a group LUT');
  let live = await read('live');
  check(off(live, through(plain, LOOK_FN.swap)) <= 3, `the viewfinder shows what the file says (${off(live, through(plain, LOOK_FN.swap))})`);
  await page.waitForFunction((i) => { const c = document.querySelector(`#filters [data-preset="${i}"] canvas`); return c && c.getContext('2d').getImageData(48, 10, 1, 1).data[3] > 0; }, swap, { timeout: 8000 }).catch(() => {});
  await settle(3200); // the tiles take a new picture every few seconds
  const tile = await page.evaluate((i) => { const at = (id) => [...document.querySelector(`#filters [data-preset="${id}"] canvas`).getContext('2d').getImageData(40, 24, 1, 1).data.slice(0, 3)]; return [at('natural'), at(i)]; }, swap);
  check(Math.abs(tile[0][0] - tile[1][2]) <= 4 && Math.abs(tile[0][2] - tile[1][0]) <= 4, `its small picture is made with it too (${tile.join(' → ')})`);
  await shot('lut-camera');

  // ---------- the photo ----------
  await page.click('#shutter'); await toast(/照片已/); await settle(500);
  const raw = await read('raw'), photo = await read('photo');
  check(off(photo, through(raw, LOOK_FN.swap)) <= 8, `the photo has it, the original does not (${off(photo, through(raw, LOOK_FN.swap))})`);
  check(off(photo, live) <= 8, `photo and viewfinder agree (${off(photo, live)})`);

  // ---------- the editor opens it with the LUT on ----------
  await page.click('#cam-last'); await page.waitForSelector('#edit.active .ed-canvas'); await settle(900);
  const editor = await read('editor');
  check(off(editor, photo) <= 8, `the editor shows the same (${off(editor, photo)})`);
  await page.click('[data-tool=presets]'); await settle(500);
  check(await page.evaluate(() => [...document.querySelectorAll('.ed-presethead [role=tab]')].some((b) => b.textContent === 'LUT' && b.classList.contains('on'))), '预设 opens at the LUTs');
  check(await page.evaluate((i) => document.querySelector(`.ed-strip [data-preset="${i}"]`)?.classList.contains('on'), swap), 'the LUT is the one that is on');
  await shot('lut-editor-presets');
  await slide('.ed-amount [data-key=preset-amount]', 'Shift+ArrowLeft', 5); await settle(400);
  const half = await read('editor');
  const mid = raw.map((p, i) => p && p.map((v, c) => (v + photo[i][c]) / 2));
  check(await text('.ed-amount .ed-slider-val') === '50' && off(half, mid) <= 8, `数量 50 is halfway (${off(half, mid)})`);

  // 编辑 → 配置文件: a LUT over sliders, which stay
  await page.click('[data-tool=edit]'); await settle(300);
  await slide('.ed-body [data-key=Exposure2012]', 'Shift+ArrowRight', 2); await settle(300);
  await page.click('.ed-tabs [data-tab=profile]'); await settle(700);
  check(await page.evaluate(() => [...document.querySelectorAll('.ed-body .ed-kicker')].some((e) => /^LUT/.test(e.textContent))), '配置文件 has the LUTs');
  await page.evaluate(() => document.querySelector('.ed-body [data-preset=no-lut]').click()); await settle(400);
  const bright = await read('editor');
  check(off(bright, raw) > 15, 'the slider alone brightens the photo');
  await page.evaluate((i) => document.querySelector(`.ed-body [data-preset="${i}"]`).click(), swap); await settle(400);
  check(off(await read('editor'), through(bright, LOOK_FN.swap)) <= 4, `slider first, then the LUT (${off(await read('editor'), through(bright, LOOK_FN.swap))})`);
  await page.evaluate(() => { document.querySelector('.ed-body .ed-kicker:last-of-type')?.scrollIntoView(); });
  await shot('lut-editor-profile');

  // ---------- 存成 LUT: the edit as one table, into the strip and as a file ----------
  const edited = await read('editor');
  await page.click('[data-act=more]'); await settle(200);
  await page.evaluate(() => [...document.querySelectorAll('.ed-sheet-item')].find((b) => /存成 LUT/.test(b.textContent)).click()); await settle(200);
  await shot('lut-save-as');
  await page.fill('.ed-input', '我的调色');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }).catch(() => null), page.evaluate(() => [...document.querySelectorAll('.ed-sheet .btn')].find((b) => /导出 .cube/.test(b.textContent)).click())]);
  if (dl) {
    const path = join(dir, 'export.cube'); await dl.saveAs(path);
    const cube = parseCube(readFileSync(path, 'utf8'));
    check(/我的调色.*\.cube$/.test(dl.suggestedFilename()) && cube.size === 33, `导出 .cube: ${dl.suggestedFilename()}, ${cube.size} points`);
    check(off(edited, through(raw, lutSampler(cube))) <= 6, `any program that reads .cube gets the same colours (${off(edited, through(raw, lutSampler(cube)))})`);
  } else check(false, 'the .cube is downloaded');
  await page.click('[data-act=more]'); await settle(200);
  await page.evaluate(() => [...document.querySelectorAll('.ed-sheet-item')].find((b) => /存成 LUT/.test(b.textContent)).click()); await settle(200);
  await page.fill('.ed-input', '我的调色'); await page.keyboard.press('Enter');
  check(/已存成 LUT「我的调色」/.test(await toast(/已存成 LUT/)), 'and it is kept as a filter');

  // back to the camera: the new one is in the strip and does the same live
  await page.click('[data-act=back]'); await page.waitForSelector('#camera.active'); await settle(1500);
  const mine = await pick('我的调色');
  live = await read('live');
  check(!!mine && off(live, edited) <= 8, `the camera draws with it (${off(live, edited)})`);

  // ---------- every other kind of file ----------
  await give('Warm.3dl'); await toast(/已导入「Warm」/); await settle(500);
  check(off(await read('live'), through(plain, LOOK_FN.warm)) <= 4, `.3dl (${off(await read('live'), through(plain, LOOK_FN.warm))})`);
  await give('Grey Hald.png'); await toast(/已导入「Grey Hald」/); await settle(500);
  check(off(await read('live'), through(plain, LOOK_FN.grey)) <= 4, `a HaldCLUT picture (${off(await read('live'), through(plain, LOOK_FN.grey))})`);
  // a preset that only names its profile: the user is told, and it connects by itself once the profile is there
  await give('Teal Half.xmp');
  check(/Teal Profile.*导入/.test(await toast(/Teal Half/)), 'a preset whose profile is missing says which one it needs');
  await settle(500);
  check(off(await read('live'), plain) <= 4, 'and draws nothing meanwhile');
  await give('Teal Profile.xmp'); await toast(/已导入「Teal Profile」/); await settle(600);
  const teal = readTableFile('xmp', new Uint8Array(readFileSync(files['Teal Profile.xmp'])), 'Teal Profile.xmp').table;
  const tealFn = (r, g, b, o) => sampleProfile(teal, r, g, b, o);
  check(off(await read('live'), through(plain, tealFn)) <= 4, `a Lightroom profile (${off(await read('live'), through(plain, tealFn))})`);
  await pick('Teal Half');
  const tealHalf = through(plain, tealFn).map((p, i) => p && p.map((v, c) => (v + plain[i][c]) / 2));
  check(off(await read('live'), tealHalf) <= 4, `the preset now has it, at its 50% (${off(await read('live'), tealHalf)})`);
  // a profile with more to it than a table: its own 「100」, a vignette, 纹理
  await give('Dusk Profile.xmp'); await toast(/已导入「Dusk Profile」/); await settle(600);
  const duskId = await idOf('Dusk Profile'), carried = await page.evaluate(async (i) => (await import('./core/color.js')).PRESETS[i].lr.settings, duskId);
  check(carried.PostCropVignetteAmount === -70 && carried.PostCropVignetteMidpoint === 20 && carried.Texture === 30, `a profile's vignette and 纹理 come along as sliders (${JSON.stringify(carried)})`);
  const table = await wanted({ look: { name: 'Teal Profile', amount: 0.6 } }), all = await wanted({ s: carried, look: { name: 'Teal Profile', amount: 0.6 } });
  live = await read('live');
  check(off(live, all) <= 5 && off(all, table) > 30, `and the viewfinder shows them, over 60 % of the table as its maker said (${off(live, all)}; without the vignette ${off(live, table)})`);
  await shot('lut-dusk');
  const again = await page.evaluate(async (i) => { const f = await (await import('./lutstore.js')).keptLutFile(i, 'xmp'), p = (await import('./core/lutfile.js')).xmpProfile(await f.blob.text()); return { file: f.name, beside: p.beside }; }, duskId);
  check(again.file === 'Dusk Profile.xmp' && JSON.stringify(again.beside) === JSON.stringify(carried), 'and they are in the Lightroom profile it is exported as');
  await give('Comma Teal.cube', 'Mesh Warm.3dl', 'Bright Fade.xmp', 'Old Style.lrtemplate', 'Mobile Preset.dng');
  const many = await toast(/已导入 /);
  check(/已导入 3 个预设、2 个 LUT/.test(many), `five at once: ${many}`);
  await give('Pack.zip');
  const pack = await toast(/已导入/); await settle(400);
  const inStrip = await names();
  check(/已导入 1 个预设、1 个 LUT/.test(pack) && ['In Zip Preset', 'In Zip Swap'].every((n) => inStrip.includes(n)), `a .zip is opened: ${pack}`);
  await give('Swap RB.cube');
  check(/已经在滤镜里/.test(await toast(/已经在滤镜里/)), 'the same file again is not added twice');
  await give('Broken.cube', 'Not A Look.txt'); await page.waitForFunction(() => /Broken/.test(document.getElementById('looks-note').textContent)); await settle(200);
  const why = await text('#looks-note');
  check(/Broken\.cube：.+/.test(why) && /Not A Look\.txt：.+说明文档/.test(why), `unreadable files are named with the reason: ${why.replace(/\n/g, ' | ')}`);
  await shot('lut-sheet-list');
  await page.click('#looks-close');

  // ---------- a video ----------
  await pick('Swap RB');
  await page.click('#modes [data-mode=video]'); await settle(200);
  await page.click('#shutter'); await settle(1800); await page.click('#shutter'); await toast(/视频已/); await settle(300);
  const film = await read('video');
  check(off(film, through(plain, LOOK_FN.swap)) <= 26, `a recording has the LUT in it (${off(film, through(plain, LOOK_FN.swap))})`);
  await page.click('#modes [data-mode=photo]');

  // ---------- after a restart ----------
  const before = (await names()).length;
  await load(); await settle(900);
  check((await names()).length === before, `all are still there after a restart (${before})`);
  check(await page.evaluate((i) => document.querySelector(`#filters [data-preset="${i}"]`)?.classList.contains('on'), swap), 'with the last one still in use');
  check(off(await read('live'), through(plain, LOOK_FN.swap)) <= 3, 'and drawn');

  // ---------- deleting: the photo made with it keeps its look ----------
  await openSheet(); await settle(200);
  const del = async (name) => { const b = page.locator('#looks-list li', { has: page.locator('span', { hasText: new RegExp(`^${name}$`) }) }).locator('button'); await b.click(); await b.click(); };
  await del('Swap RB'); await settle(300);
  await page.click('#looks-close');
  check(!(await names()).includes('Swap RB'), 'deleted from the filters');
  check(off(await read('live'), through(plain, LOOK_FN.swap)) > 20, 'the camera goes to another filter');
  await page.waitForTimeout(6000); // longer than the wait before unused tables are let go
  await page.click('[id=cam-last]'); await page.waitForSelector('#edit.active, #result.active');
  if (await page.evaluate(() => document.getElementById('result').classList.contains('active'))) await page.keyboard.press('ArrowRight'); // the video is the newest: on to the photo
  await page.waitForSelector('#edit.active .ed-canvas'); await settle(1200);
  check(off(await read('editor'), edited) <= 8, `the photo edited with it still opens the way it was (${off(await read('editor'), edited)})`);

  // ---------- a preset with a LUT goes to another phone ----------
  await page.click('[data-tool=presets]'); await settle(500);
  const tile2 = `.ed-strip [data-preset="${await idOf('Teal Half')}"]`;
  for (const n of await page.evaluate(() => [...document.querySelectorAll('.ed-presethead [role=tab]')].map((b) => b.textContent))) {
    if (await page.locator(tile2).count()) break;
    await page.evaluate((t) => [...document.querySelectorAll('.ed-presethead [role=tab]')].find((b) => b.textContent === t).click(), n); await settle(300);
  }
  await page.locator(tile2).scrollIntoViewIfNeeded();
  const at = await page.locator(tile2).boundingBox();
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2); await page.mouse.down(); await page.waitForTimeout(700); await page.mouse.up(); await settle(300);
  const [sent] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }).catch(() => null), page.click('button:has-text("导出预设文件")')]);
  check(!!sent && sent.suggestedFilename() === 'Teal Half.xmp', `长按 → 导出预设文件: ${sent?.suggestedFilename()}`);
  if (sent) {
    const file = join(dir, 'sent.xmp'); await sent.saveAs(file);
    const inside = readTableFile('xmp', new Uint8Array(readFileSync(file)), 'sent.xmp');
    check(inside && !inside.own && inside.name === 'Teal Profile', `the file has its LUT inside (${inside?.name}, ${Math.round(readFileSync(file).length / 1024)} KB)`);
    const other = await openApp({ port: 36300 });
    try {
      await other.load();
      const there = await other.read('live');
      await other.page.evaluate(() => document.querySelector('#filters .add').click());
      await other.page.setInputFiles('#looks-file', file);
      const said = await other.toast(/已导入/); await other.settle(700);
      check(/已导入「Teal Half」/.test(said) && !/导入.*配置文件|还没有/.test(said), `another phone takes it and misses nothing: ${said}`);
      const want = through(there, tealFn).map((p, i) => p && p.map((v, c) => (v + there[i][c]) / 2)), got = await other.read('live');
      check(off(got, want) <= 5, `and shows the same colours (${off(got, want)})`);
      check(!other.errors.length, `no errors there ${other.errors.slice(0, 3).join(' | ')}`);
    } finally { await other.close(); }
  }
  check(!errors.length, `no errors on the page ${errors.slice(0, 3).join(' | ')}`);
} catch (e) { crashed(e); } finally {
  await app.close(); rmSync(dir, { recursive: true, force: true });
}
end();
