import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PROFILE_MAX_N, profileKey, profilesVersion, profileById, profileNamed, profileList, freeProfileName, addProfile, removeProfile,
  profileTable, profileLut, profileId, sampleProfile, lutOf,
} from '../core/lutprofile.js';
import { bakeLut3d, identityLut, lutSampler, parseCube, serializeCube } from '../core/lut.js';
import { compileLook, applyLook, lookStats, lookPoint } from '../core/lrlook.js';
import { compileEdit, renderEdit } from '../core/lrextra.js';
import { newEdit, withValue, applyPreset, matchingPreset, copySettings, pasteSettings, toXmp, groupEdited, resetGroup } from '../core/lredit.js';
import { PRESETS, addLook, removeLook, lookOf, applyColor, presetOrder, grainNoise, warmLooks } from '../core/color.js';
import { LookFollower } from '../core/lrfollow.js';
import { parseLrPreset } from '../core/lrpreset.js';

const rnd = (seed) => () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
/** A look with some character: warmer, a lifted black point, a crossed blue channel. */
const film = (r, g, b, o) => { o[0] = 0.04 + 0.96 * r ** 0.85; o[1] = 0.03 + 0.9 * g; o[2] = 0.06 + 0.8 * (0.7 * b + 0.3 * g) ** 1.1; };
const invert = (r, g, b, o) => { o[0] = 1 - r; o[1] = 1 - g; o[2] = 1 - b; };
const keep = (name, fn, n = 33) => { const t = profileTable(bakeLut3d(n, fn)); return addProfile({ id: profileId(t.n, t.data), name, ...t }); };
const forget = () => { for (const p of profileList()) removeProfile(p.id); };
const neutral = () => compileLook({ settings: {}, curves: {}, look: null });
/** Nothing but a table, at some 数量. */
const alone = (name, amount) => compileLook({ settings: {}, curves: {}, look: { name, amount } });
/** The colour a compiled look gives one pixel. */
const through = (look, r, g, b) => { const px = new Uint8ClampedArray([r, g, b, 255]); applyLook(px, 1, 1, look); return [px[0], px[1], px[2]]; };

test('a table read from a file is kept on the 0..1 grid, at most 33 points per axis, to 16 bits', () => {
  const a = profileTable(bakeLut3d(33, film));
  assert.equal(a.n, 33);
  assert.equal(a.data.length, 33 ** 3 * 3);
  assert.ok(a.data instanceof Uint16Array);
  assert.equal(a.mono, false);
  const o = [0, 0, 0];
  film(1, 0.5, 0, o); // red is the fastest index: grid point (32, 16, 0)
  const at = ((0 * 33 + 16) * 33 + 32) * 3;
  for (let k = 0; k < 3; k++) assert.equal(a.data[at + k], Math.round(o[k] * 65535));

  assert.equal(profileTable(bakeLut3d(17, film)).n, 17, 'a small table is kept as it is');
  const big = profileTable(bakeLut3d(65, film));
  assert.equal(big.n, PROFILE_MAX_N, 'a large one is sampled down');
  for (let i = 0; i < a.data.length; i += 997) assert.ok(Math.abs(big.data[i] - a.data[i]) <= 1, 'every other point of 65 is a point of 33');

  // a 1D table (three curves) becomes a 3D one
  const curves = { kind: '1d', size: 5, data: new Float32Array([0, 0, 0, 0.5, 0.25, 0.25, 0.7, 0.5, 0.5, 0.9, 0.75, 0.75, 1, 1, 1]), min: [0, 0, 0], max: [1, 1, 1] };
  const c = profileTable(curves);
  assert.equal(c.n, 33);
  assert.deepEqual([...c.data.subarray(c.data.length - 3)], [65535, 65535, 65535]);
  assert.ok(Math.abs(sampleProfile({ ...c }, 0.25, 0.25, 0.25, [0, 0, 0])[0] - 0.5) < 1e-4);

  // a table whose inputs run from 0 to 2: brought onto 0..1 (the top half of the file is never reached)
  const wide = bakeLut3d(17, (r, g, b, out) => { out[0] = r; out[1] = g; out[2] = b; });
  wide.max = [2, 2, 2];
  const w = profileTable(wide);
  assert.ok(Math.abs(sampleProfile(w, 1, 1, 1, [0, 0, 0])[0] - 0.5) < 1e-3);

  // black and white tables are noticed; values outside 0..1 and broken numbers are brought in
  assert.equal(profileTable(bakeLut3d(9, (r, g, b, out) => { out[0] = out[1] = out[2] = 0.3 * r + 0.6 * g + 0.1 * b; })).mono, true);
  const odd = bakeLut3d(5, (r, g, b, out) => { out[0] = 1.5; out[1] = -0.5; out[2] = NaN; });
  assert.deepEqual([...profileTable(odd).data.subarray(0, 3)], [65535, 0, 0]);
});

test('reading a table: exact on its points, exact for straight-line colour changes, the same as the LUT reader in between', () => {
  const lut = bakeLut3d(33, film), p = profileTable(lut), o = [0, 0, 0], e = [0, 0, 0];
  film(8 / 32, 31 / 32, 3 / 32, e);
  sampleProfile(p, 8 / 32, 31 / 32, 3 / 32, o);
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(o[k] - e[k]) < 1e-5);
  // corners, including the last cell on every axis
  for (const c of [[0, 0, 0], [1, 1, 1], [1, 0, 1], [0, 1, 0]]) {
    film(...c, e); sampleProfile(p, ...c, o);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(o[k] - e[k]) < 1e-5, `corner ${c}`);
  }
  // inputs outside 0..1 read the nearest edge
  assert.deepEqual(sampleProfile(p, -3, 2, 0.5, [0, 0, 0]), sampleProfile(p, 0, 1, 0.5, [0, 0, 0]));

  const affine = (r, g, b, out) => { out[0] = 0.1 + 0.5 * r + 0.2 * g; out[1] = 0.8 * g + 0.1 * b; out[2] = 0.9 - 0.6 * b + 0.05 * r; };
  const pa = profileTable(bakeLut3d(9, affine)), r = rnd(11);
  const ref = lutSampler(lut);
  let worst = 0, worstRef = 0;
  for (let i = 0; i < 4000; i++) {
    const c = [r(), r(), r()];
    affine(...c, e); sampleProfile(pa, ...c, o);
    worst = Math.max(worst, Math.abs(o[0] - e[0]), Math.abs(o[1] - e[1]), Math.abs(o[2] - e[2]));
    ref(...c, e); sampleProfile(p, ...c, o);
    worstRef = Math.max(worstRef, Math.abs(o[0] - e[0]), Math.abs(o[1] - e[1]), Math.abs(o[2] - e[2]));
  }
  assert.ok(worst < 2e-5, `straight-line changes come out exactly (${worst})`);
  assert.ok(worstRef < 2e-5, `same answers as core/lut.js (${worstRef})`);
});

test('the list of tables: found by name whatever the letter case, one name per table', () => {
  forget();
  const v0 = profilesVersion();
  const a = keep('Kodak  2383', film);
  assert.equal(profileNamed('kodak 2383'), a);
  assert.equal(profileNamed(' KODAK 2383 '), a);
  assert.equal(profileById(a.id), a);
  assert.equal(profileKey('  A   b '), 'a b');
  assert.equal(profileNamed('Fuji'), null);
  assert.ok(profilesVersion() > v0, 'adding changes the version');
  // the same table again is the same entry; another table asking for the name gets a free one
  assert.equal(freeProfileName('Kodak 2383', a.id), 'Kodak 2383');
  assert.equal(freeProfileName('kodak 2383', 'other'), 'kodak 2383 2');
  keep('Kodak 2383 2', invert);
  assert.equal(freeProfileName('Kodak 2383', 'other'), 'Kodak 2383 3');
  assert.equal(freeProfileName('', 'x'), '未命名 LUT');
  assert.equal(profileList().length, 2);
  // same id again: replaced, also under a new name
  const again = addProfile({ ...a, name: 'Renamed' });
  assert.equal(profileList().length, 2);
  assert.equal(profileNamed('Kodak 2383'), null);
  assert.equal(profileNamed('renamed'), again);
  const v1 = profilesVersion();
  assert.equal(removeProfile(a.id), true);
  assert.equal(removeProfile(a.id), false);
  assert.equal(profileNamed('renamed'), null);
  assert.ok(profilesVersion() > v1);
  assert.throws(() => addProfile({ id: 'x', name: 'x', n: 40, data: new Uint16Array(40 ** 3 * 3) }), /profile table/);
  assert.throws(() => addProfile({ id: 'x', name: 'x', n: 3, data: new Uint16Array(5) }), /profile table/);
  forget();
});

test('the same table gets the same id, any other table another', () => {
  const a = profileTable(bakeLut3d(17, film)), b = profileTable(bakeLut3d(17, film));
  assert.equal(profileId(a.n, a.data), profileId(b.n, b.data));
  assert.match(profileId(a.n, a.data), /^lut-[0-9a-f]{16}$/);
  const more = profileId(a.n, a.data, '{"GrainAmount":20}');
  assert.match(more, /^lut-[0-9a-f]{16}$/);
  assert.notEqual(more, profileId(a.n, a.data), 'the same table with sliders beside it is another LUT');
  assert.notEqual(more, profileId(a.n, a.data, '{"GrainAmount":21}'));
  const c = profileTable(bakeLut3d(17, film));
  c.data[c.data.length - 1] ^= 1; // one step in the very last number
  assert.notEqual(profileId(a.n, a.data), profileId(c.n, c.data));
  const small = profileTable(bakeLut3d(16, film));
  assert.notEqual(profileId(a.n, a.data), profileId(small.n, small.data));
});

test('a LUT on its own comes out as its file says; 数量 goes from nothing to twice as strong', () => {
  forget();
  keep('Film', film);
  const look = alone('Film', 1), e = [0, 0, 0];
  let worst = 0, i = 0;
  for (let b = 0; b < 33; b++) for (let g = 0; g < 33; g++) for (let r = 0; r < 33; r++, i += 3) {
    film(r / 32, g / 32, b / 32, e);
    for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(look.lut[i + k] - Math.min(1, Math.max(0, e[k])) * 255));
  }
  assert.ok(worst <= 0.5 + 2e-3, `every point within rounding (${worst})`);
  assert.deepEqual(look.notes, [], 'a table that is there is not called an approximation');

  const id = neutral().lut, half = alone('Film', 0.5), twice = alone('Film', 2);
  assert.deepEqual(alone('Film', 0).lut, id, 'at 0 nothing changes');
  for (let j = 0; j < id.length; j += 211) {
    assert.ok(Math.abs(half.lut[j] - (id[j] + look.lut[j]) / 2) <= 1, 'at 50% halfway');
    const want = Math.min(255, Math.max(0, id[j] + 2 * (look.lut[j] - id[j])));
    assert.ok(Math.abs(twice.lut[j] - want) <= 1.5, 'at 200% twice the change, kept in range');
  }
  // out-of-range strengths are brought in, a missing one means "as made"
  assert.deepEqual(alone('Film', 9).lut, twice.lut);
  assert.deepEqual(alone('Film', -1).lut, id);
  assert.deepEqual(alone('Film', undefined).lut, look.lut);
  assert.deepEqual(alone('Film', 'x').lut, look.lut);
  // tables of another size are read in between their points
  forget();
  keep('Film', film, 17);
  const l17 = alone('Film', 1);
  let w17 = 0;
  for (let j = 0; j < id.length; j++) w17 = Math.max(w17, Math.abs(l17.lut[j] - look.lut[j]));
  assert.ok(w17 <= 2, `a 17-point table of the same look differs by at most a step or two (${w17})`);
  forget();
});

test('an edit that names a table is drawn with it: sliders first, the table last', () => {
  forget();
  keep('Film', film);
  const plain = newEdit({ look: { name: 'film', amount: 1 } });
  const look = compileEdit(plain), e = [0, 0, 0];
  const got = through(look, 128, 64, 191);
  film(128 / 255, 64 / 255, 191 / 255, e);
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(got[k] - e[k] * 255) <= 1.5, `LUT only: ${got} vs ${e.map((v) => v * 255)}`);

  // exposure +1, then the table: not the other way round
  const bright = withValue(plain, 'Exposure2012', 1);
  const only = compileEdit(withValue(newEdit(), 'Exposure2012', 1));
  const mid = through(only, 60, 60, 60);
  film(mid[0] / 255, mid[1] / 255, mid[2] / 255, e);
  const both = through(compileEdit(bright), 60, 60, 60);
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(both[k] - e[k] * 255) <= 2.5, `sliders then LUT: ${both} vs ${e.map((v) => v * 255)}`);

  // 色温 also comes before the table: with an inverting table a warm picture comes out cold
  keep('Negative', invert);
  const out = through(compileEdit(withValue(newEdit({ look: { name: 'Negative', amount: 1 } }), 'IncrementalTemperature', 60)), 128, 128, 128);
  assert.ok(out[2] > out[0] + 8, `warm, then inverted = cold: ${out}`);

  // 数量 is the edit's own number
  const soft = through(compileEdit(newEdit({ look: { name: 'Negative', amount: 0.5 } })), 200, 200, 200);
  for (const v of soft) assert.ok(Math.abs(v - 127.5) <= 1.5, `half of an inversion is grey: ${soft}`);
  assert.deepEqual(through(compileEdit(newEdit({ look: { name: 'Negative', amount: 0 } })), 200, 10, 90), [200, 10, 90]);

  // the photo and the live view read the same table
  const px = new Uint8ClampedArray(6 * 4 * 4), r = rnd(5);
  for (let i = 0; i < px.length; i++) px[i] = i % 4 === 3 ? 255 : Math.floor(r() * 256);
  const a = Uint8ClampedArray.from(px), b = Uint8ClampedArray.from(px);
  renderEdit(a, 6, 4, bright);
  applyLook(b, 6, 4, compileEdit(bright), grainNoise);
  assert.deepEqual(a, b);

  // a name there is no table for: the sliders alone, and the user is told what is missing
  const unknown = newEdit({ look: { name: 'Adobe Vivid', amount: 1 } });
  assert.deepEqual(compileEdit(unknown).lut, neutral().lut);
  assert.ok(compileEdit(unknown).notes.some((t) => t.includes('Adobe Vivid') && t.includes('导入')), 'and says so');
  // a table imported under the name of a profile 拍到 measured itself wins over the measurement
  const measured = compileEdit(newEdit({ look: { name: 'Modern 08', amount: 1 } })).lut;
  assert.notDeepEqual(measured, neutral().lut);
  keep('Modern 08', invert);
  assert.deepEqual(through(compileEdit(newEdit({ look: { name: 'Modern 08', amount: 1 } })), 0, 0, 0), [255, 255, 255]);
  forget();
});

test('with a vignette the table goes on after it, as Lightroom does with its own profiles', () => {
  forget();
  keep('Negative', invert);
  const w = 60, h = 40, px = new Uint8ClampedArray(w * h * 4).fill(200);
  const edit = withValue(newEdit({ look: { name: 'Negative', amount: 1 } }), 'PostCropVignetteAmount', -60);
  const look = compileEdit(edit);
  assert.ok(look.lut2, 'the table is kept apart from the sliders');
  assert.deepEqual(look.lut, compileEdit(withValue(newEdit(), 'PostCropVignetteAmount', -60)).lut);
  renderEdit(px, w, h, edit);
  const at = (x, y) => px[(y * w + x) * 4];
  assert.ok(Math.abs(at(30, 20) - 55) <= 2, `the middle is only inverted (${at(30, 20)})`);
  assert.ok(at(0, 0) > at(30, 20) + 40, 'the corners were darkened first, so inverted they are lighter');
  forget();
});

test('sliders that bend to the picture do so under a table too: photo, live view and photo page agree', () => {
  forget();
  keep('Film', film);
  const lr = { settings: { Highlights2012: -60, Shadows2012: 50, Contrast2012: 25 }, curves: {}, look: { name: 'Film', amount: 1 } };
  const w = 64, h = 48, src = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, v = 20 + (x / w) ** 2 * 90; src[i] = v + 10; src[i + 1] = v; src[i + 2] = v * 0.8; src[i + 3] = 255; }
  const stats = lookStats(src, w, h), base = compileLook(lr);
  assert.equal(base.adaptive, true);
  const photo = applyLook(Uint8ClampedArray.from(src), w, h, base);
  assert.deepEqual(applyLook(Uint8ClampedArray.from(src), w, h, compileLook(lr, stats)), photo);
  assert.deepEqual(renderEdit(Uint8ClampedArray.from(src), w, h, newEdit({ settings: lr.settings, look: lr.look }), { stats }), photo);
  // the camera's follower gets there too, a slice per frame
  const follow = new LookFollower();
  let look = base;
  for (let t = 0; t < 4000; t += 33) look = follow.step(base, t, () => ({ data: src, width: w, height: h }));
  const seen = applyLook(Uint8ClampedArray.from(src), w, h, look);
  let worst = 0;
  for (let i = 0; i < seen.length; i++) worst = Math.max(worst, Math.abs(seen[i] - photo[i]));
  assert.ok(worst <= 2, `viewfinder and photo differ by at most ${worst}`);
  forget();
});

test('in the camera a LUT is a filter like the others, and follows its table coming and going', () => {
  forget();
  const p = keep('Teal Orange', film);
  addLook(p.id, { name: p.name, settings: {}, curves: {}, look: { name: p.name, amount: 1 } }, { imported: true, lut: true });
  addLook('lru-test', { name: 'A preset', settings: { Exposure2012: 0.3 }, curves: {}, look: null }, { imported: true });
  try {
    assert.equal(PRESETS[p.id].lut, true);
    const order = presetOrder([]);
    assert.ok(order.indexOf('lru-test') < order.indexOf(p.id), 'imported presets, then LUTs');
    assert.ok(order.indexOf(p.id) < order.indexOf('mono'), 'before 拍到\'s own filters');
    const e = [0, 0, 0];
    film(200 / 255, 100 / 255, 50 / 255, e);
    const px = new Uint8ClampedArray([200, 100, 50, 255]);
    applyColor(px, 1, 1, p.id);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(px[k] - e[k] * 255) <= 1.5, `${[...px]}`);
    assert.equal(lookOf(p.id), lookOf(p.id), 'compiled once');
    const warm = warmLooks();
    let steps = 0;
    while (!warm.next().done) steps++;
    assert.ok(steps > 0, 'warming up works out the presets');

    // the table goes away (storage was cleared, say): the filter draws the picture as it is
    const before = lookOf(p.id);
    removeProfile(p.id);
    assert.notEqual(lookOf(p.id), before);
    assert.deepEqual(lookOf(p.id).lut, neutral().lut);
    // … and comes back
    addProfile(p);
    assert.deepEqual(lookOf(p.id).lut, before.lut);

    // the edit page opens such a photo with the same picture
    const edit = applyPreset(newEdit(), { settings: PRESETS[p.id].lr.settings, curves: PRESETS[p.id].lr.curves, look: PRESETS[p.id].lr.look });
    assert.deepEqual(edit.look, { name: 'Teal Orange', amount: 1 });
    assert.deepEqual(compileEdit(edit).lut, lookOf(p.id).lut);
    assert.equal(matchingPreset(edit, [{ id: 'x', settings: {}, curves: {}, look: { name: 'Teal Orange', amount: 1 } }]), 'x');
    assert.equal(groupEdited(edit, 'profile'), true);
    assert.equal(resetGroup(edit, 'profile').look, null);
    assert.deepEqual(pasteSettings(newEdit(), copySettings(edit, ['profile'])).look, edit.look, '复制设置 carries the profile');
    assert.match(toXmp(edit, 'x'), /<crs:Look>[\s\S]*crs:Name="Teal Orange"[\s\S]*<\/crs:Look>/);

    assert.equal(removeLook(p.id), true);
    assert.equal(PRESETS[p.id], undefined);
  } finally { removeLook(p.id); removeLook('lru-test'); forget(); }
});

test('a Lightroom preset that names a profile gets it as soon as the profile is there', () => {
  forget();
  const xmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" crs:PresetType="Normal" crs:Exposure2012="+0.20" crs:HasSettings="True">
   <crs:Name><rdf:Alt><rdf:li xml:lang="x-default">Summer</rdf:li></rdf:Alt></crs:Name>
   <crs:Look><rdf:Description crs:Name="Negative Film" crs:Amount="0.500000" crs:UUID="AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" crs:SupportsAmount="true"/></crs:Look>
  </rdf:Description></rdf:RDF></x:xmpmeta>`;
  const parsed = parseLrPreset(xmp, 'summer.xmp');
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.look, { name: 'Negative Film', amount: 0.5 });
  addLook('lru-summer', parsed, { imported: true });
  try {
    const without = lookOf('lru-summer');
    assert.deepEqual(without.lut, compileEdit({ s: { Exposure2012: 0.2 }, curves: {}, look: null }).lut);
    keep('negative film', invert); // the profile file is imported later, under a name that differs in letter case only
    const withIt = lookOf('lru-summer');
    assert.notDeepEqual(withIt.lut, without.lut);
    const mid = through(without, 128, 128, 128), out = through(withIt, 128, 128, 128);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(out[k] - 127.5) <= 2, `half-inverted is grey, whatever came in (${mid} → ${out})`);
  } finally { removeLook('lru-summer'); forget(); }
});

test('an edit goes out as a LUT file and reads back as the same colours', () => {
  forget();
  keep('Film', film);
  const edit = withValue(newEdit({ look: { name: 'Film', amount: 1 } }), 'Saturation', -30);
  const lut = lutOf(lookPoint({ settings: edit.s, curves: {}, look: edit.look }), 'My look');
  const back = profileTable(parseCube(serializeCube(lut, { title: lut.title })));
  assert.equal(back.n, 33);
  addProfile({ id: 'back', name: 'Back', ...back });
  const a = compileEdit(edit).lut, b = alone('Back', 1).lut;
  let worst = 0;
  for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
  assert.ok(worst <= 1, `the same picture, now from one table (${worst})`);
  // and a kept table as a LUT again
  const p = profileNamed('Film'), kept = profileLut(p), q = profileTable(kept);
  assert.equal(kept.size, 33);
  assert.equal(kept.title, 'Film');
  assert.deepEqual(q.data, p.data);
  assert.deepEqual(profileTable(identityLut(9)).mono, false);
  forget();
});
