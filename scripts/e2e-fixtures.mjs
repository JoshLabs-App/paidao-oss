// Files for the browser end-to-end run (scripts/walk-lut.mjs, walk-tune.mjs and walk-batch.mjs): a camera picture for
// Chromium's fake camera, one look file of every kind the app imports, and a photo to bring
// into the album. Everything is generated, so the run needs no downloads.
import zlib from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { bakeLut3d, serializeCube } from '../core/lut.js';
import { buildProfileXmp } from '../core/xmp.js';
import { zipStore } from '../core/zip.js';
import { textToBytes, crc32 } from '../core/bytes.js';

/** A PNG file from RGB bytes. */
export function png(w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(rgb.buffer, rgb.byteOffset + y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(new Uint8Array(body)) >>> 0, body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** The test chart: colour patches, a ramp, a blown-out block, and fine detail. */
export function chart(w, h) {
  const rgb = new Uint8Array(w * h * 3);
  const patches = [[200, 40, 40], [40, 170, 60], [40, 70, 200], [220, 200, 50], [40, 190, 200], [190, 60, 190], [224, 172, 140], [128, 128, 128]];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = x / w, v = y / h, o = (y * w + x) * 3;
    let c;
    if (v < 0.4) c = patches[Math.min(7, Math.floor(u * 8))]; // a row of colours
    else if (v < 0.6) { const g = Math.round(u * 255); c = [g, g, g]; } // black to white
    else if (v > 0.86) c = u < 0.5 ? [30, 40, 60] : [230, 210, 180]; // dark left, bright right (mirror test)
    else if (u < 0.25) c = [255, 255, 255]; // blown out (zebra, histogram)
    else if (u < 0.5) c = ((Math.floor(x / 6) + Math.floor(y / 6)) & 1) ? [235, 235, 235] : [20, 20, 20]; // fine detail (peaking)
    else if (u < 0.75) c = [Math.round(60 + 140 * (u - 0.5) * 4), 90, 60];
    else c = [30, 60, 120];
    rgb[o] = c[0]; rgb[o + 1] = c[1]; rgb[o + 2] = c[2];
  }
  return rgb;
}

/** A .y4m video (what Chromium's fake camera plays) of one still picture. */
export function y4m(w, h, rgb, frames = 3) {
  const Y = Buffer.alloc(w * h), U = Buffer.alloc((w >> 1) * (h >> 1)), V = Buffer.alloc((w >> 1) * (h >> 1));
  const lum = (r, g, b) => 16 + 0.257 * r + 0.504 * g + 0.098 * b;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 3; Y[y * w + x] = Math.round(lum(rgb[o], rgb[o + 1], rgb[o + 2])); }
  for (let y = 0; y < h >> 1; y++) for (let x = 0; x < w >> 1; x++) {
    let r = 0, g = 0, b = 0;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const o = ((y * 2 + dy) * w + x * 2 + dx) * 3; r += rgb[o] / 4; g += rgb[o + 1] / 4; b += rgb[o + 2] / 4; }
    U[y * (w >> 1) + x] = Math.round(128 - 0.148 * r - 0.291 * g + 0.439 * b);
    V[y * (w >> 1) + x] = Math.round(128 + 0.439 * r - 0.368 * g - 0.071 * b);
  }
  const parts = [Buffer.from(`YUV4MPEG2 W${w} H${h} F20:1 Ip A1:1 C420jpeg\n`)];
  for (let i = 0; i < frames; i++) parts.push(Buffer.from('FRAME\n'), Y, U, V);
  return Buffer.concat(parts);
}

const xmp = (attrs, inner = '') => `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Adobe XMP Core 7.0-c000 1.000000, 0000/00/00-00:00:00        ">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
${Object.entries(attrs).map(([k, v]) => `   crs:${k}="${v}"`).join('\n')}>
${inner}
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
const alt = (tag, v) => `   <crs:${tag}><rdf:Alt><rdf:li xml:lang="x-default">${v}</rdf:li></rdf:Alt></crs:${tag}>`;

/** What each look file does to a colour (the run checks the picture against these). */
export const LOOK_FN = {
  swap: (r, g, b, o) => { o[0] = b; o[1] = g; o[2] = r; },
  warm: (r, g, b, o) => { o[0] = Math.min(1, r * 1.1 + 0.05); o[1] = g; o[2] = b * 0.8; },
  grey: (r, g, b, o) => { o[0] = o[1] = o[2] = 0.3 * r + 0.6 * g + 0.1 * b; },
  teal: (r, g, b, o) => { o[0] = r * 0.8; o[1] = g; o[2] = Math.min(1, b * 1.15); },
};

/**
 * Write every fixture into `dir`.
 * @returns {Promise<Object<string,string>>} name → path
 */
export async function makeFixtures(dir) {
  await mkdir(dir, { recursive: true });
  const files = {};
  const put = async (name, data) => { files[name] = join(dir, name); await writeFile(files[name], data); };

  await put('camera.y4m', y4m(1280, 960, chart(1280, 960)));
  await put('photo.png', png(800, 600, chart(800, 600)));

  await put('Swap RB.cube', serializeCube(bakeLut3d(17, LOOK_FN.swap), { title: 'Swap RB' }));
  // .3dl: a grid line, then 10-bit integers with blue changing fastest
  const N = 9, grid = Array.from({ length: N }, (_, i) => Math.round((i / (N - 1)) * 1023)), lines = [grid.join(' ')], o = [0, 0, 0];
  for (let r = 0; r < N; r++) for (let g = 0; g < N; g++) for (let b = 0; b < N; b++) {
    LOOK_FN.warm(r / (N - 1), g / (N - 1), b / (N - 1), o);
    lines.push(o.map((v) => Math.round(Math.min(Math.max(v, 0), 1) * 1023)).join(' '));
  }
  await put('Warm.3dl', lines.join('\n') + '\n');
  // HaldCLUT level 6: 216 × 216 pixels, a 36³ table, red changing fastest
  const size = 36, hald = new Uint8Array(216 * 216 * 3);
  for (let i = 0; i < size ** 3; i++) {
    LOOK_FN.grey((i % size) / (size - 1), (Math.floor(i / size) % size) / (size - 1), Math.floor(i / (size * size)) / (size - 1), o);
    hald[i * 3] = Math.round(o[0] * 255); hald[i * 3 + 1] = Math.round(o[1] * 255); hald[i * 3 + 2] = Math.round(o[2] * 255);
  }
  await put('Grey Hald.png', png(216, 216, hald));
  const tealProfile = await buildProfileXmp({ name: 'Teal Profile', group: 'E2E', lut: bakeLut3d(32, LOOK_FN.teal) });
  await put('Teal Profile.xmp', tealProfile);
  // presets the way packs ship them: the profile is only named (UUID + name), its table is in
  // the profile's own file
  const uuidOf = (text) => /crs:UUID="([^"]+)"/.exec(text)[1];
  const pointer = (name, profile, uuid, amount, attrs = {}) => xmp({ PresetType: 'Normal', ProcessVersion: '11.0', HasSettings: 'True', ...attrs }, [
    alt('Name', name),
    `   <crs:Look><rdf:Description crs:Name="${profile}" crs:Amount="${amount.toFixed(6)}" crs:UUID="${uuid}" crs:SupportsAmount="true"/></crs:Look>`,
  ].join('\n'));
  await put('Teal Half.xmp', pointer('Teal Half', 'Teal Profile', uuidOf(tealProfile), 0.5));
  // a profile whose maker said that 100 is 60 % of the table, with a vignette and 纹理 of its own
  await put('Dusk Profile.xmp', await buildProfileXmp({ name: 'Dusk Profile', group: 'E2E', lut: bakeLut3d(32, LOOK_FN.teal), amount: 0.6, settings: { Texture: 30, PostCropVignetteAmount: -70, PostCropVignetteMidpoint: 20 } }));
  const filmBase = await buildProfileXmp({ name: 'Film Base', group: 'E2E', lut: bakeLut3d(32, LOOK_FN.warm) });
  await put('Film Base.xmp', filmBase);
  await put('Film Look.xmp', pointer('Film Look', 'Film Base', uuidOf(filmBase), 1, { Exposure2012: '+0.30' }));

  const preset = xmp({
    PresetType: 'Normal', ProcessVersion: '11.0', Exposure2012: '+0.50', Contrast2012: '+20', Saturation: '-30', Vibrance: '+10',
    GrainAmount: '25', PostCropVignetteAmount: '-20', SaturationAdjustmentGreen: '-40', SplitToningShadowHue: '220', SplitToningShadowSaturation: '15',
    HasSettings: 'True',
  }, [alt('Name', 'Bright Fade'), alt('Group', 'E2E Presets'), '   <crs:ToneCurvePV2012><rdf:Seq><rdf:li>0, 14</rdf:li><rdf:li>128, 130</rdf:li><rdf:li>255, 245</rdf:li></rdf:Seq></crs:ToneCurvePV2012>'].join('\n'));
  await put('Bright Fade.xmp', preset);
  await put('Old Style.lrtemplate', `s = {
	id = "0D1F0A5B-3C5E-4C0C-8E1B-0C2A1D3E4F5A",
	internalName = "Old Style",
	title = "Old Style",
	type = "Develop",
	value = {
		settings = {
			Contrast2012 = 25,
			ConvertToGrayscale = false,
			Exposure2012 = -0.25,
			SaturationAdjustmentGreen = -35,
			ToneCurvePV2012 = { 0, 20, 128, 125, 255, 250 },
		},
		uuid = "5A9C0E4F-0000-4D3B-9B3C-1234567890AB",
	},
	version = 0,
}
`);
  // a Lightroom mobile preset travels inside a .dng: the settings are in its XMP packet
  const junk = (n, seed) => { const b = Buffer.alloc(n); let s = seed; for (let i = 0; i < n; i++) { s = (s * 1103515245 + 12345) >>> 0; b[i] = (s >>> 16) & 255; } return b; };
  await put('Mobile Preset.dng', Buffer.concat([Buffer.from('II*\0'), junk(4000, 1), Buffer.from(preset.replace('+0.50', '-0.30')), junk(6000, 2)]));
  await put('Pack.zip', Buffer.from(zipStore([
    { name: 'Pack/luts/In Zip Swap.cube', data: textToBytes(serializeCube(bakeLut3d(9, LOOK_FN.swap), { title: 'In Zip Swap' })) },
    { name: 'Pack/presets/In Zip Preset.xmp', data: textToBytes(preset.replace('Bright Fade', 'In Zip Preset').replace('+0.50', '+0.20')) },
    { name: 'Pack/readme.txt', data: textToBytes('how to install') },
    { name: 'Pack/preview.jpg', data: new Uint8Array(junk(500, 3)) },
  ])));
  await put('Broken.cube', 'LUT_3D_SIZE 4\n0 0 0\n1 1 1\n');
  await put('Not A Look.txt', 'hello');

  // ---------------------------------------------------------------- files the way other programs write them
  // .3dl as Lustre / Nuke / Resolve write it: keyword lines first, 12-bit values, a trailer
  {
    const M = 9, mesh = Array.from({ length: M }, (_, i) => Math.round((i / (M - 1)) * 1023));
    const rows = ['#Tokens required by applications - do not edit', '3DMESH', 'Mesh 3 12', mesh.join(' ')];
    for (let r = 0; r < M; r++) for (let g = 0; g < M; g++) for (let b = 0; b < M; b++) {
      LOOK_FN.warm(r / (M - 1), g / (M - 1), b / (M - 1), o);
      rows.push(o.map((v) => Math.round(Math.min(Math.max(v, 0), 1) * 4095)).join(' '));
    }
    rows.push('', 'LUT8', 'gamma 1.0');
    await put('Mesh Warm.3dl', rows.join('\n') + '\n');
  }
  // a .cube from a computer set to a language that writes the decimal mark as a comma
  {
    const M = 9, rows = ['TITLE "Comma Teal"', 'LUT_3D_SIZE 9', 'DOMAIN_MIN 0,0 0,0 0,0', 'DOMAIN_MAX 1,0 1,0 1,0', ''];
    for (let b = 0; b < M; b++) for (let g = 0; g < M; g++) for (let r = 0; r < M; r++) {
      LOOK_FN.teal(r / (M - 1), g / (M - 1), b / (M - 1), o);
      rows.push(o.map((v) => v.toFixed(6).replace('.', ',')).join(' '));
    }
    await put('Comma Teal.cube', rows.join('\n') + '\n');
  }
  // a preset as Lightroom writes it after years of versions: today's names, and next to them
  // what the old process left behind (Lightroom itself no longer reads those)
  await put('Old And New.xmp', xmp({
    PresetType: 'Normal', ProcessVersion: '11.0', HasSettings: 'True',
    Exposure2012: '+0.50', Contrast2012: '+20', Highlights2012: '-30', Shadows2012: '+25', Whites2012: '+10', Blacks2012: '-5', Clarity2012: '+15',
    Exposure: '-1.00', Contrast: '25', Shadows: '5', Brightness: '50', FillLight: '40', HighlightRecovery: '60', Clarity: '-80',
  }, alt('Name', 'Old And New')));
  // a preset written by hand or by another tool: the names without Lightroom's "2012", the colour mix colour-first
  await put('Hand Made.xmp', xmp({
    PresetType: 'Normal', ProcessVersion: '11.0', HasSettings: 'True',
    Exposure: '+0.40', Contrast: '+10', Highlights: '-30', Shadows: '+20', Whites: '+15', Blacks: '-10', OrangeSaturation: '-25', AquaHue: '+10',
  }, alt('Name', 'Hand Made')));

  // ---------------------------------------------------------------- files that are not looks, or cannot be read
  // an ordinary picture that happens to have the size of a HaldCLUT (512 × 512): white, a dark disc, a red bar
  {
    const W = 512, logo = new Uint8Array(W * W * 3);
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const c = Math.hypot(x - 256, y - 220) < 150 ? [30, 30, 40] : y > 420 ? [220, 30, 30] : [255, 255, 255];
      logo.set(c, (y * W + x) * 3);
    }
    await put('Logo.png', png(W, W, logo));
  }
  await put('Bad Numbers.cube', 'LUT_3D_SIZE 2\n1e39 0 0\n' + '0 0 0\n'.repeat(7));
  // zips: an entry with a password, an entry packed with a method this app does not have, zips inside zips
  const patched = (entries, change) => {
    const zip = Buffer.from(zipStore(entries));
    let p = zip.readUInt32LE(zip.length - 22 + 16); // the central directory (zipStore writes no comment)
    for (let k = 0; k < entries.length; k++) {
      const c = change[entries[k].name];
      if (c?.flags) zip.writeUInt16LE(zip.readUInt16LE(p + 8) | c.flags, p + 8);
      if (c?.method) zip.writeUInt16LE(c.method, p + 10);
      p += 46 + zip.readUInt16LE(p + 28) + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
    }
    return zip;
  };
  const cubeBytes = (title, fn, n = 9) => textToBytes(serializeCube(bakeLut3d(n, fn), { title }));
  await put('Locked.zip', patched([
    { name: 'Locked/Secret.cube', data: cubeBytes('Secret', LOOK_FN.swap) },
    { name: 'Locked/readme.txt', data: textToBytes('password: 1234') },
  ], { 'Locked/Secret.cube': { flags: 1 } }));
  const inner = zipStore([{ name: 'inner/Inner Swap.cube', data: cubeBytes('Inner Swap', LOOK_FN.swap) }]);
  const deep = zipStore([{ name: 'deeper.zip', data: zipStore([{ name: 'Too Deep.cube', data: cubeBytes('Too Deep', LOOK_FN.teal) }]) }]);
  await put('Nested.zip', patched([
    { name: 'Nested/inner.zip', data: inner },
    { name: 'Nested/Odd.cube', data: cubeBytes('Odd', LOOK_FN.warm) },
    { name: 'Nested/deep.zip', data: deep },
    { name: 'Nested/preview.png', data: new Uint8Array(junk(300, 5)) },
  ], { 'Nested/Odd.cube': { method: 12 } }));
  // a big pack: more presets than one import takes
  const many = [];
  for (let i = 1; i <= 1010; i++) {
    const name = `P${String(i).padStart(4, '0')}`;
    many.push({ name: `Big Pack/${name}.xmp`, data: textToBytes(xmp({ PresetType: 'Normal', ProcessVersion: '11.0', HasSettings: 'True', Exposure2012: (i / 1000).toFixed(3), Saturation: String(-(i % 50)) }, alt('Name', name))) });
  }
  await put('Big Pack.zip', Buffer.from(zipStore(many)));
  return files;
}
