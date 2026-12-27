import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { fileKind, xmpProfile, readTableFile, notALook, baseName, addBeside } from '../core/lutfile.js';
import { bakeLut3d, serializeCube, lutSampler } from '../core/lut.js';
import { buildProfileXmp, carriedProfile, encodeRgbTable, parseXmp } from '../core/xmp.js';
import { textToBytes } from '../core/bytes.js';
import { zipStore } from '../core/zip.js';
import { sampleProfile, profileTable } from '../core/lutprofile.js';
import { lookPoint } from '../core/lrlook.js';
import { parseLrPreset } from '../core/lrpreset.js';
import { newEdit, withValues, toXmp } from '../core/lredit.js';

const film = (r, g, b, o) => { o[0] = 0.04 + 0.96 * r ** 0.85; o[1] = 0.03 + 0.9 * g; o[2] = 0.06 + 0.8 * (0.7 * b + 0.3 * g) ** 1.1; };
/** The table gives the same colours as a LUT (or as a function, for ones a grid holds exactly). */
const near = (table, ref, tol, n = 400) => {
  const fn = typeof ref === 'function' ? ref : lutSampler(ref);
  let seed = 9, worst = 0;
  const r = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
  const o = [0, 0, 0], e = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const c = [r(), r(), r()];
    fn(...c, e); sampleProfile(table, ...c, o);
    for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(o[k] - Math.min(1, Math.max(0, e[k]))));
  }
  assert.ok(worst < tol, `worst difference ${worst} (allowed ${tol})`);
};
/** A preset whose crs:Look carries (or only names) its profile. */
const presetWithLook = (lookAttrs, params = '') => `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
 <rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" crs:PresetType="Normal" crs:Contrast2012="+15" crs:HasSettings="True">
  <crs:Name><rdf:Alt><rdf:li xml:lang="x-default">Autumn</rdf:li></rdf:Alt></crs:Name>
  <crs:Look><rdf:Description ${lookAttrs}>
   <crs:Group><rdf:Alt><rdf:li xml:lang="x-default">Film Pack</rdf:li></rdf:Alt></crs:Group>
   ${params}
  </rdf:Description></crs:Look>
 </rdf:Description></rdf:RDF></x:xmpmeta>`;

test('what a file is: by its first bytes, by its text, and only then by its name', () => {
  const cube = textToBytes(serializeCube(bakeLut3d(5, film), { title: 'x' }));
  assert.equal(fileKind('a.cube', cube), 'cube');
  assert.equal(fileKind('document:1234', cube), 'cube', 'no extension: the text says so');
  assert.equal(fileKind('a.txt', cube), 'cube');
  const dl = textToBytes(`0 64 128 192 256 320 384 448 512 576 640 704 768 832 896 960 1023\n${Array.from({ length: 30 }, (_, i) => `${i} ${i * 2} ${i * 3}`).join('\n')}\n`);
  assert.equal(fileKind('grade.3dl', dl), '3dl');
  assert.equal(fileKind('grade', dl), '3dl');
  assert.equal(fileKind('p.xmp', textToBytes('<?xpacket begin=""?><x:xmpmeta xmlns:x="adobe:ns:meta/"></x:xmpmeta>')), 'xmp');
  assert.equal(fileKind('weird.cube', textToBytes('<x:xmpmeta xmlns:x="adobe:ns:meta/">')), 'xmp', 'content beats a wrong extension');
  assert.equal(fileKind('old.lrtemplate', textToBytes('s = {\n id = "x",\n}')), 'lrtemplate');
  assert.equal(fileKind('pack.bin', zipStore([{ name: 'a.cube', data: cube }])), 'zip');
  assert.equal(fileKind('x', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])), 'png');
  assert.equal(fileKind('x', new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0])), 'jpeg');
  assert.equal(fileKind('x.dng', new Uint8Array([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0])), 'tiff');
  assert.equal(fileKind('x.dng', new Uint8Array([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8])), 'tiff');
  assert.equal(fileKind('notes.txt', textToBytes('hello there\nthis is a text file\n')), null);
  assert.equal(fileKind('empty.cube', new Uint8Array(0)), null);
  assert.equal(baseName('C:\\LUTs\\Film Look.CUBE'), 'Film Look');
  assert.equal(baseName('pack/sub/Teal.xmp'), 'Teal');
});

test('.cube and .3dl files become tables named after the file', () => {
  const cube = readTableFile('cube', textToBytes(serializeCube(bakeLut3d(17, film), { title: 'Inside title' })), 'My Film.cube');
  assert.equal(cube.own, true);
  assert.equal(cube.name, 'My Film');
  assert.equal(cube.table.n, 17);
  near(cube.table, bakeLut3d(17, film), 2e-5);
  assert.equal(readTableFile('cube', textToBytes(serializeCube(bakeLut3d(5, film), { title: 'Inside title' })), '').name, 'Inside title', 'no file name: the title in the file');
  const rows = ['0 64 128 192 256 320 384 448 512 576 640 704 768 832 896 960 1023'];
  for (let r = 0; r < 17; r++) for (let g = 0; g < 17; g++) for (let b = 0; b < 17; b++) rows.push(`${Math.round((1 - r / 16) * 1023)} ${Math.round(g / 16 * 1023)} ${Math.round(b / 16 * 1023)}`);
  const dl = readTableFile('3dl', textToBytes(rows.join('\n')), 'neg.3dl');
  assert.equal(dl.name, 'neg');
  near(dl.table, (r, g, b, o) => { o[0] = 1 - r; o[1] = g; o[2] = b; }, 0.002);
  assert.throws(() => readTableFile('cube', textToBytes('LUT_3D_SIZE 4\n0 0 0\n'), 'broken.cube'), (e) => e.name === 'LutError');
});

test('a Lightroom profile file gives its table; its own tone curve is worked in before the table', async () => {
  const lut = bakeLut3d(32, film);
  const xmp = await buildProfileXmp({ name: 'Kodak 2383', group: 'Film', lut });
  const p = xmpProfile(xmp, 'file name');
  assert.equal(p.own, true);
  assert.equal(p.name, 'Kodak 2383');
  assert.equal(p.group, 'Film');
  assert.equal(p.table.n, 32);
  assert.deepEqual(p.notes, []);
  near(p.table, lut, 5e-5);
  assert.equal(readTableFile('xmp', textToBytes(xmp), 'x.xmp').name, 'Kodak 2383');

  // the same profile with a tone curve of its own (most of Adobe's creative profiles have one)
  const curved = xmp.replace('</crs:Group>', '</crs:Group>\n   <crs:ToneCurvePV2012><rdf:Seq><rdf:li>0, 40</rdf:li><rdf:li>255, 215</rdf:li></rdf:Seq></crs:ToneCurvePV2012>');
  assert.notEqual(curved, xmp);
  const c = xmpProfile(curved);
  assert.equal(c.table.n, 33, 'baked onto the engine\'s grid');
  const o = [0, 0, 0], want = [0, 0, 0];
  lookPoint({ settings: {}, curves: { ToneCurvePV2012: [[0, 40], [255, 215]] }, look: null })(0.5, 0.25, 0.75, want);
  sampleProfile(profileTable(lut), ...want, want);
  sampleProfile(c.table, 0.5, 0.25, 0.75, o);
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(o[k] - want[k]) < 1e-4, `curve first, then the table (${o} vs ${want})`);
  sampleProfile(c.table, 0, 0, 0, o);
  const lifted = [0, 0, 0];
  film(40 / 255, 40 / 255, 40 / 255, lifted);
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(o[k] - lifted[k]) < 0.012, `black is lifted to 40 before the table (${o} vs ${lifted})`);

  // a black-and-white profile: grey first, then the table; what a table cannot hold is handed over as sliders
  const bw = xmpProfile(xmp.replace('crs:ConvertToGrayscale="False"', 'crs:ConvertToGrayscale="True" crs:PostCropVignetteAmount="-30" crs:GrainAmount="20"'));
  sampleProfile(bw.table, 1, 0, 0, o);
  const grey = [0, 0, 0];
  lookPoint({ settings: { Mono: 1 }, curves: {}, look: null })(1, 0, 0, grey); // the engine's own black and white
  assert.ok(Math.abs(grey[0] - grey[2]) < 0.01 && grey[0] < 0.7, `red is grey first (${grey})`);
  film(grey[0], grey[0], grey[0], grey);
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(o[k] - grey[k]) < 0.02, `red goes grey, then through the table (${o} vs ${grey})`);
  assert.deepEqual(bw.beside, { PostCropVignetteAmount: -30, GrainAmount: 20 });
  assert.deepEqual(bw.notes, []);
  assert.deepEqual(p.beside, {});

  // a profile that names a table it does not have is broken
  assert.throws(() => xmpProfile(xmp.replace(/crs:Table_[0-9A-F]+="[^"]*"/, '')), (e) => e.name === 'XmpError');
  // a packet inside a binary file (.dng)
  const dng = Buffer.concat([Buffer.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0]), Buffer.alloc(64), Buffer.from(xmp, 'utf8'), Buffer.alloc(32)]);
  assert.equal(readTableFile('tiff', new Uint8Array(dng), 'carrier.dng').name, 'Kodak 2383');
  assert.equal(readTableFile('tiff', new Uint8Array([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 2, 3]), 'photo.dng'), null);
});

test('a profile as its maker set it: 100 may be part of the table, and what no table can hold goes along as sliders', async () => {
  const lut = bakeLut3d(32, film), own = { Clarity2012: 12, Sharpness: 40, SharpenRadius: 1.4, PostCropVignetteAmount: -18, PostCropVignetteFeather: 80, GrainAmount: 15, GrainSize: 40 };
  const text = await buildProfileXmp({ name: 'Dusk', lut, amount: 0.6, settings: { ...own, Exposure2012: 0.4, GrainFrequency: 50, LuminanceNoiseReductionDetail: 70 } });
  const p = xmpProfile(text), c = [0.4, 0.3, 0.6], o = [0, 0, 0], v = [0, 0, 0], full = [0, 0, 0];
  sampleProfile(p.table, ...c, o);
  lookPoint({ settings: { Exposure2012: 0.4 }, curves: {}, look: null })(...c, v); // its own 曝光度 first, as a photo's
  sampleProfile(profileTable(lut), ...v, full);
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(o[k] - (v[k] + 0.6 * (full[k] - v[k]))) < 3e-3, `60 % of the table (${o} vs ${v} → ${full})`);
  assert.deepEqual(p.beside, own, 'numbers that say nothing (a usual value, the shape of something that is off) are left out');
  assert.notEqual(text.match(/crs:UUID="(\w+)"/)[1], (await buildProfileXmp({ name: 'Dusk', lut })).match(/crs:UUID="(\w+)"/)[1]);
  // a preset that uses the profile at half strength: both sets of sliders count, as in Lightroom
  assert.deepEqual(addBeside({ Contrast2012: 10, Clarity2012: 20, GrainAmount: 0, GrainSize: 25, PostCropVignetteAmount: -95, PostCropVignetteFeather: 30 }, p.beside, 0.5),
    { Contrast2012: 10, Clarity2012: 26, Sharpness: 20, SharpenRadius: 1.4, SharpenDetail: 25, SharpenEdgeMasking: 0, GrainAmount: 8, GrainSize: 40, GrainFrequency: 50, PostCropVignetteAmount: -100, PostCropVignetteFeather: 30 });
  assert.deepEqual(addBeside({ Contrast2012: 10 }), { Contrast2012: 10 });
  // light leaks and the like are masks: said, not drawn
  assert.match(xmpProfile(text.replace('</crs:Group>', '</crs:Group><crs:CircularGradientBasedCorrections><rdf:Seq><rdf:li>x</rdf:li></rdf:Seq></crs:CircularGradientBasedCorrections>')).notes.join(), /蒙版/);
});

test('a preset that carries its profile gives the profile by name; one that only names it gives nothing', async () => {
  const lut = bakeLut3d(32, film), enc = await encodeRgbTable(lut);
  const carrying = presetWithLook('crs:Name="Portra 400" crs:Amount="0.700000" crs:UUID="0123456789ABCDEF0123456789ABCDEF" crs:SupportsAmount="true"',
    `<crs:Parameters><rdf:Description crs:Version="15.0" crs:ProcessVersion="11.0" crs:ConvertToGrayscale="False" crs:RGBTable="${enc.fingerprint}" crs:Table_${enc.fingerprint}="${enc.text}"/></crs:Parameters>`);
  const p = xmpProfile(carrying, 'autumn');
  assert.equal(p.own, false);
  assert.equal(p.name, 'Portra 400');
  assert.equal(p.group, 'Film Pack');
  near(p.table, lut, 5e-5);
  // the preset reader takes the same file as a preset that points at that profile
  const preset = parseLrPreset(carrying, 'autumn.xmp');
  assert.equal(preset.ok, true);
  assert.equal(preset.name, 'Autumn');
  assert.deepEqual(preset.look, { name: 'Portra 400', amount: 0.7 });
  assert.equal(preset.settings.Contrast2012, 15);

  // Adobe's own profiles are never copied into a preset: only their name and a fingerprint
  const pointing = presetWithLook('crs:Name="Adobe Color" crs:Amount="1.000000" crs:UUID="B952C231111CD8E0ECCF14B86BAA7077"',
    '<crs:Parameters><rdf:Description crs:Version="15.0" crs:LookTable="E1095149FDB39D7A057BAB208837E2E1"/></crs:Parameters>');
  assert.equal(xmpProfile(pointing), null);
  assert.equal(xmpProfile(presetWithLook('crs:Name="Modern 08" crs:Amount="1"')), null);
  assert.equal(readTableFile('xmp', textToBytes(presetWithLook('crs:Name="Modern 08"')), 'm.xmp'), null);
  // a plain preset has no table either
  assert.equal(xmpProfile('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" crs:Exposure2012="+1.00"/></rdf:RDF></x:xmpmeta>'), null);
});

test('a preset made in 拍到 takes its LUT along: read back it is the same look, and the profile is the one of the LUT\'s own file', async () => {
  const lut = bakeLut3d(33, film), edit = { ...withValues(newEdit(), { Exposure2012: 0.35, Shadows2012: 20 }), look: { name: 'Film & Co', amount: 0.6 } };
  const text = toXmp(edit, 'Evening', await carriedProfile({ name: 'Film & Co', lut }));
  const preset = parseLrPreset(text, 'x.xmp');
  assert.ok(preset.ok);
  assert.equal(preset.name, 'Evening');
  assert.deepEqual(preset.look, { name: 'Film & Co', amount: 0.6 });
  assert.equal(preset.settings.Exposure2012, 0.35);
  assert.equal(preset.settings.Shadows2012, 20);
  const p = xmpProfile(text);
  assert.equal(p.own, false, 'a preset, not a profile');
  assert.equal(p.name, 'Film & Co'); assert.equal(p.group, '拍到');
  near(p.table, film, 0.006);
  // Lightroom tells profiles apart by their id: the preset's is the one the LUT has when it is exported by itself
  const own = parseXmp(await buildProfileXmp({ name: 'Film & Co', lut })).props, look = parseXmp(text).props.Look;
  assert.equal(look.UUID, own.UUID); assert.equal(look.Parameters.RGBTable, own.RGBTable);
  assert.ok(!/Stubbed/.test(text), 'nothing is missing from it');
  // without the table it only names the profile, as before
  const named = toXmp(edit, 'Evening');
  assert.equal(xmpProfile(named), null);
  assert.match(named, /crs:Stubbed="true"/);
});

test('files that are neither a LUT nor a preset are named for what they are', () => {
  assert.match(notALook('camera.dcp', new Uint8Array(8)), /相机校准/);
  assert.match(notALook('screen.icc', new Uint8Array(8)), /ICC/);
  assert.match(notALook('grade.look', new Uint8Array(8)), /\.look/);
  assert.match(notALook('pack.rar', new Uint8Array(8)), /\.zip/);
  assert.match(notALook('readme.txt', new Uint8Array(8)), /说明文档/);
  assert.match(notALook('catalog.lrcat', textToBytes('SQLite format 3\0')), /目录/);
  assert.equal(notALook('thing.xyz', new Uint8Array(8)), '');
  assert.ok(zlib); // (node's zlib is what core/bytes.js is checked against elsewhere)
});

test('an edit as one LUT: the filter under the sliders, the sliders and the profile; what a table cannot hold is named', async () => {
  const { editLut, editLutLoss } = await import('../core/lutfile.js');
  const { newEdit, withValue } = await import('../core/lredit.js');
  const { renderEdit } = await import('../core/lrextra.js');
  const { addProfile, removeProfile, profileId } = await import('../core/lutprofile.js');
  const t = profileTable(bakeLut3d(33, film)), id = profileId(t.n, t.data);
  addProfile({ id, name: 'Film X', ...t });
  try {
    // a 拍到 filter (暖阳: warmth, contrast, a vignette), exposure, and the profile at 60%
    const edit = withValue(newEdit({ profile: 'warm', look: { name: 'Film X', amount: 0.6 } }), 'Exposure2012', 0.4);
    const lut = editLut(edit, 'x'), table = profileTable(lut);
    assert.equal(lut.size, 33);
    // the centre of a picture (no vignette there) comes out as the table says
    const w = 41, h = 41, o = [0, 0, 0];
    let worst = 0, sum = 0, n = 0;
    for (const c of [[200, 120, 60], [30, 60, 90], [128, 128, 128], [250, 240, 10], [5, 5, 5], [94, 139, 28], [60, 90, 200]]) {
      const px = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < px.length; i += 4) { px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = 255; }
      renderEdit(px, w, h, edit);
      const mid = ((h >> 1) * w + (w >> 1)) * 4;
      sampleProfile(table, c[0] / 255, c[1] / 255, c[2] / 255, o);
      for (let k = 0; k < 3; k++) { const d = Math.abs(o[k] * 255 - px[mid + k]); worst = Math.max(worst, d); sum += d; n++; }
    }
    // (a colour the filter clips to 0 or 255 lands between grid points: 33 steps cannot hold that corner)
    assert.ok(worst <= 5 && sum / n < 1.2, `the photo's colours and the exported table agree (worst ${worst}, mean ${sum / n})`);
    assert.match(editLutLoss(edit), /晕影/);
    assert.doesNotMatch(editLutLoss(edit), /颗粒|蒙版|高光/);
    assert.equal(editLutLoss(newEdit({ look: { name: 'Film X', amount: 1 } })), '');
    assert.equal(editLutLoss(withValue(newEdit(), 'Shadows2012', 40)), '', '阴影 is colour by colour: it is in the table');
    assert.match(editLutLoss(withValue(newEdit(), 'GrainAmount', 30)), /颗粒/);
    assert.match(editLutLoss(withValue(newEdit(), 'Sharpness', 40)), /锐化/);
    // without a 拍到 filter the table is the look's own
    const plain = editLut(newEdit({ look: { name: 'Film X', amount: 1 } }));
    assert.deepEqual(profileTable(plain).data.length, t.data.length);
    near(profileTable(plain), bakeLut3d(33, film), 5e-5);
    // half of the 拍到 filter (数量 50) is halfway between the photo and the filter
    const at = (e) => { const c = [0, 0, 0]; sampleProfile(profileTable(editLut(e)), 0.5, 0.25, 0.75, c); return c; };
    const full = at(newEdit({ profile: 'warm' })), half = at(newEdit({ profile: 'warm', s: { ProfileAmount: 50 } })), none = at(newEdit({ profile: 'warm', s: { ProfileAmount: 0 } }));
    [0.5, 0.25, 0.75].forEach((v, k) => { assert.ok(Math.abs(none[k] - v) < 1e-4); assert.ok(Math.abs(half[k] - (v + full[k]) / 2) < 1e-4); });
    // sliders that bend to the picture: the table is the one for this photo
    const dark = { q: new Float32Array(129).map((_, i) => -9 + i * 5 / 128) }, bright = { q: new Float32Array(129).map((_, i) => -4 + i * 4 / 128) };
    const lift = withValue(newEdit(), 'Shadows2012', 70), a = [0, 0, 0], b = [0, 0, 0];
    sampleProfile(profileTable(editLut(lift, '', dark)), 0.1, 0.1, 0.1, a); sampleProfile(profileTable(editLut(lift, '', bright)), 0.1, 0.1, 0.1, b);
    assert.ok(Math.abs(a[0] - b[0]) > 0.005, `a dark photo and a bright one get different tables (${a[0]} ${b[0]})`);
  } finally { removeProfile(id); }
});
