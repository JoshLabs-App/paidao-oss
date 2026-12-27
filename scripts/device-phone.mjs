// 用途：真机 / 模拟器上查「手机相册」：外壳列出手机里的照片、给小图大图和原片（含 HEIC、超大、转了方向的）。只读，不动手机里的照片。
//   node scripts/device-phone.mjs [--serial <adb serial>] [--count 12]     (a debug build, open and allowed to see all photos)
import { arg, check, note, done, connect, device } from './device-lib.mjs';
const { page, close } = await connect(), count = Number(arg('--count')) || 12;
console.log(device());
try {
  const r = await page(`(async () => {
    const n = await import('./native.js'), { itemFromFile } = await import('./import.js');
    const access = n.phoneAccess(), t0 = performance.now(), list = n.phoneList('', 0, 5000), ms = Math.round(performance.now() - t0), out = [];
    for (const x of list.slice(0, ${count})) {
      const o = { id: x.id };
      try {
        const size = async (s) => { const t = performance.now(), b = await createImageBitmap(await (await fetch(n.phonePic(x.id, s))).blob()); return [b.width, b.height, Math.round(performance.now() - t)]; };
        o.small = await size(360); o.large = await size(1600);
        const t = performance.now(), f = await n.loadPhone(x.id, x.t), it = await itemFromFile(f);
        Object.assign(o, { was: f.name.split('.').pop(), type: f.type, w: it.w, h: it.h, exif: Object.keys(it.exif || {}).length, ms: Math.round(performance.now() - t), shape: Math.abs(it.w / it.h - o.large[0] / o.large[1]) < 0.02 });
      } catch (e) { o.error = String(e); }
      out.push(o);
    }
    return { access, n: list.length, ms, sorted: list.every((x, i) => !i || x.t <= list[i - 1].t), albums: n.phoneAlbums(), missing: (await fetch(n.phonePic('99999999', 360))).status, out };
  })()`);
  check(r.access === 'all', `may see: ${r.access}`);
  check(r.n > 0 && r.sorted, `${r.n} photos, newest first, listed in ${r.ms} ms`);
  note(`${r.albums.length} folders, ${r.albums.reduce((n, a) => n + a.n, 0)} photos in them`);
  check(r.albums.every((a) => a.name && a.n > 0), 'every folder has a name');
  check(r.missing === 404, 'a photo that is not there');
  for (const o of r.out) check(!o.error && o.type === 'image/jpeg' && o.shape && Math.max(o.w, o.h) <= 4096, JSON.stringify(o));
} finally { close(); }
done();
