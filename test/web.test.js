import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as core from '../core/index.js';

const web = new URL('../web/', import.meta.url);
const read = (f) => readFileSync(new URL(f, web), 'utf8');
const html = read('index.html');

test('every element the app looks up exists in index.html', () => {
  for (const f of readdirSync(web).filter((f) => f.endsWith('.js'))) {
    for (const [, id] of read(f).matchAll(/\$\('([\w-]+)'\)/g)) assert.match(html, new RegExp(`id="${id}"`), `${f}: #${id}`);
  }
});

test('names the web app imports from core all exist', () => {
  for (const f of readdirSync(web).filter((f) => f.endsWith('.js'))) {
    for (const [, names] of read(f).matchAll(/import \{([^}]+)\} from '\.\/core\/index\.js'/g)) {
      for (const n of names.split(',').map((s) => s.trim()).filter(Boolean)) assert.ok(n in core, `${f}: ${n}`);
    }
  }
});

test('the web app sends no camera frames anywhere, except the one photo of AI 修图', () => {
  const ai = read('aiphoto.js');
  assert.match(ai, /\/api\/ai-photo`; /, 'AI 修图 only talks to the app\'s own service');
  assert.equal([...ai.matchAll(/\bfetch\(/g)].length, 1); assert.equal([...ai.matchAll(/\bask\(`?\$?\{?API\b/g)].length, 2);
  const page = read('makeover.js');
  assert.ok(page.indexOf('if (!aiAgreed())') > 0 && page.indexOf('if (!aiAgreed())') < page.indexOf('await aiMake('), 'asks before the first photo is sent');
  assert.equal([...page.matchAll(/aiMake\(/g)].length, 1);
  for (const f of readdirSync(web).filter((f) => f.endsWith('.js') && f !== 'aiphoto.js')) {
    assert.ok(f === 'makeover.js' || !/aiMake/.test(read(f)), `${f}: only the makeover page sends a photo`);
    const src = read(f);
    assert.doesNotMatch(src, /XMLHttpRequest|sendBeacon|WebSocket|method:\s*'POST'/, f);
    // only model files (detector.js), the app's own version.json (update check) and the
    // built-in Lightroom presets (presets/, plain GETs of the app's own files) are fetched
    for (const [, url] of src.matchAll(/fetch\(([^,)]+)/g)) assert.match(url, /^(u|phonePic\((x\.)?id)$/, `${f}: only model files, version.json, presets/ and the phone's own photos are fetched`);
    for (const [, u] of src.matchAll(/const u = `([^`]*)`/g)) assert.match(u, /^(version\.json\?|presets\/)/, `${f}: ${u}`);
  }
  // 手机相册: that address is answered inside the app (PackScheme.swift, MainActivity.kt) and never leaves the phone; a browser never asks for it
  assert.match(read('native.js'), /phonePic = \(id, size\) => `\$\{location\.origin\}\/phone\/pic\?id=/);
  assert.match(read('phone.js'), /if \(!canBrowsePhone\) return;/);
});

test('a website that answers a missing model file with its start page is not taken for having the model', async () => {
  // pd.joshlabs.app answers unknown paths with index.html and 200; before 2026-12-22 the page then
  // tried to read that as the pose model, and 参考姿势 and 选择主体 never loaded on the website
  const { firstThatLoads } = await import('../web/detector.js');
  const answers = { page: [true, 'text/html; charset=utf-8'], model: [true, 'application/octet-stream'], untyped: [true, null], missing: [false, 'text/plain'] };
  const real = globalThis.fetch, asked = [];
  globalThis.fetch = async (u, o) => { asked.push(o?.method); if (!answers[u]) throw new Error('offline'); return { ok: answers[u][0], headers: { get: () => answers[u][1] } }; };
  try {
    assert.equal(await firstThatLoads(['page', 'model']), 'model', 'a start page is not a model');
    assert.equal(await firstThatLoads(['model', 'page']), 'model', 'a real file on the site itself wins');
    assert.equal(await firstThatLoads(['missing', 'untyped', 'model']), 'untyped', 'a 404 is skipped; a file without a type is a file');
    assert.equal(await firstThatLoads(['missing', 'nowhere', 'page']), 'page', 'nothing answers properly: the last address is tried anyway');
    assert.ok(asked.every((m) => m === 'HEAD'), 'only asked whether it is there: nothing is downloaded twice');
  } finally { globalThis.fetch = real; }
});

test('built-in Lightroom presets: every file is listed once, parses and compiles', () => {
  const dir = new URL('presets/', web);
  const { presets } = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8'));
  const onDisk = readdirSync(dir).filter((f) => f !== 'index.json').sort();
  assert.deepEqual(presets.map((p) => p.file).sort(), onDisk, 'presets/index.json lists exactly the files in web/presets');
  assert.equal(new Set(presets.map((p) => p.id)).size, presets.length, 'ids are unique');
  for (const p of presets) {
    assert.match(p.id, /^[\w-]+$/, `${p.id}: the id ends up in file names`);
    const parsed = core.parseLrPreset(readFileSync(new URL(p.file, dir), 'utf8'), p.file);
    assert.ok(parsed.ok, `${p.file}: ${parsed.error}`);
    assert.ok(parsed.name, `${p.file} has a name`);
    const look = core.lookOf({ lr: parsed });
    assert.equal(look.lut.length, look.n ** 3 * 3, `${p.file} compiles to a colour table`);
  }
});

test('the viewfinder draws Lightroom presets with the look shader from core', () => {
  const vf = read('viewfinder.js');
  for (const n of ['LOOK_GLSL', 'lookLutTexture', 'lookUniforms', 'lookBaseSize', 'lookOf']) assert.match(vf, new RegExp(`\\b${n}\\b`), n);
  // the uniforms the viewfinder sets are the ones the shader chunk declares
  for (const n of ['u_lr_lut', 'u_lr_base', 'u_lr_n', 'u_lr_p']) {
    assert.match(core.LOOK_GLSL, new RegExp(`\\b${n}\\b`), `${n} in LOOK_GLSL`);
    assert.match(vf, new RegExp(`'${n}'`), `${n} looked up in viewfinder.js`);
  }
});

test('an Android app without a file chooser is told to update, not given a dead button', async () => {
  const load = async (native, tag) => {
    globalThis.window = native ? { PaidaoNative: native } : {};
    try { return await import(`../web/native.js?${tag}`); } finally { delete globalThis.window; }
  };
  const app = (code) => ({ saveBegin() {}, info: () => JSON.stringify({ versionCode: code }) });
  assert.equal((await load(null, 'browser')).canPickFiles(), true);
  assert.equal((await load(app(108), 'v108')).canPickFiles(), false);
  assert.equal((await load(app(109), 'v109')).canPickFiles(), true);
  assert.equal((await load({ say() {} }, 'first')).canPickFiles(), false, 'the very first shell');
  assert.match(read('looks.js'), /if \(!canPickFiles\(\)\)/);
});

test('the iPhone app: files go to the share sheet, and the page may use its AI service', async () => {
  const load = async (native, tag) => {
    globalThis.window = { PaidaoNative: native };
    try { return await import(`../web/native.js?${tag}`); } finally { delete globalThis.window; }
  };
  const got = [], base = { saveBegin: (n) => { got.push(n); return 'id'; }, saveChunk: (id, d) => { got.push(atob(d)); return true; }, saveAbort() { got.push('abort'); } };
  const ios = await load({ ...base, info: () => '{"platform":"ios","versionCode":228}', shareEnd: () => true }, 'ios');
  await ios.shareFile(new Blob(['abc']), 'a.xmp');
  assert.deepEqual(got, ['a.xmp', 'abc']);
  assert.equal(ios.galleryName, '手机相册');
  const droid = await load({ ...base, info: () => '{"versionCode":228}' }, 'droid');
  assert.equal(droid.shareFile, null, 'the Android app shares its gallery entry');
  assert.match(droid.galleryName, /DCIM/);
  assert.equal(droid.downloadFile, null, 'an older Android app cannot keep a file that is not a picture');
  assert.equal(ios.downloadFile, null);
  const swift = readFileSync(new URL('../ios/Paidao/PackScheme.swift', import.meta.url), 'utf8');
  const origin = /entry = URL\(string: "(paidao:\/\/\w+)\//.exec(swift)[1];
  assert.ok(readFileSync(new URL('../worker/api.js', import.meta.url), 'utf8').includes(`'${origin}'`), 'worker/api.js knows the origin');
});

test('the Android app keeps an exported preset in the phone\'s downloads, not in its gallery', async () => {
  const got = [];
  globalThis.window = { PaidaoNative: {
    info: () => '{"versionCode":242}', saveBegin: () => { got.push('gallery'); return 'g'; }, downloadBegin: (n) => { got.push(`download ${n}`); return n === 'full.xmp' ? '' : 'd'; },
    saveChunk: (id, d) => { got.push(`${id}:${atob(d)}`); return true; }, saveEnd: (id) => { got.push(`end ${id}`); return 'content://downloads/1'; }, saveAbort: (id) => got.push(`abort ${id}`),
  } };
  let droid;
  try { droid = await import('../web/native.js?download'); } finally { delete globalThis.window; }
  assert.equal(await droid.downloadFile(new Blob(['<x/>'], { type: 'application/rdf+xml' }), '暖调.xmp'), 'content://downloads/1');
  assert.deepEqual(got, ['download 暖调.xmp', 'd:<x/>', 'end d']);
  await assert.rejects(droid.downloadFile(new Blob(['<x/>']), 'full.xmp'), /refused/); // the phone would not take it
  // the editor's 导出预设文件 is offered wherever there is a way to keep the file, and the page says where it went
  const app = read('app.js'), kt = readFileSync(new URL('../android/app/src/main/java/app/joshlabs/paidao/MainActivity.kt', import.meta.url), 'utf8');
  assert.match(app, /saveFile: isNative \? shareFile \|\| \(downloadFile && /);
  assert.match(app, /下载 \/ 拍到/);
  assert.match(kt, /fun downloadBegin\(name: String\)/);
  assert.match(kt, /RELATIVE_PATH, "Download\/拍到"/);
});

test('imported presets keep only numbers on the phone', () => {
  const looks = read('looks.js');
  assert.match(looks, /localStorage\.setItem\(KEY/);
  assert.doesNotMatch(looks, /indexedDB|FormData|navigator\.share/, 'the picked file is parsed and dropped');
});

test('imported LUTs stay on the phone: their tables are kept in a database of their own', () => {
  const store = read('lutstore.js');
  assert.match(store, /indexedDB\.open\(DB, 1\)/);
  assert.match(store, /DB = 'paidao-luts'/, 'not the album\'s database: an import cannot disturb the photos');
  assert.doesNotMatch(store, /fetch\(|FormData|navigator\.share|https?:/, 'nothing is sent anywhere');
  // the thumbnails are drawn in a worker, which has its own list of tables: the page has to hand them over
  assert.match(read('filters.js'), /profiles/); assert.match(read('filters-worker.js'), /addProfile/);
  // a photo is only coloured once the tables are in memory
  assert.match(read('darkroom.js'), /await lutsReady/); assert.match(read('editor.js'), /await lutsReady/);
});
