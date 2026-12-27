// 拍到 core — lenses and zoom. Pure functions: which camera is which, the focal lengths
// to offer (13 / 23 / 35 / 50 / 70 …, 35 mm equivalent), how a zoom splits into the camera's own (optical or
// sensor) zoom and digital crop, and how detector landmarks map into the cropped frame.

export const MAX_DIGITAL = 5; // digital crop beyond the camera's own zoom
export const MAX_ZOOM = 10;

/** Lens marks printed on real lenses; a computed focal length close to one is shown as that. */
const MARKS = [13, 16, 18, 20, 23, 24, 26, 28, 35, 48, 50, 52, 70, 77, 85, 100, 105, 120, 135, 200, 230, 240];
/** What a main camera is taken to be when the phone does not tell (most are 23–26). */
export const MAIN_MM = 24;
const ULTRA_MM = 13;
/** Steps offered between the main lens and the next one, cut out of the main lens' picture. */
const STEPS = [35, 50];

/** 35 mm equivalent of a lens: f = focal length, w × h = sensor size, all in mm. */
export function equivMm({ f, w, h }) {
  const mm = (f * Math.hypot(36, 24)) / Math.hypot(w, h);
  const near = MARKS.reduce((a, b) => (Math.abs(b - mm) < Math.abs(a - mm) ? b : a));
  return Math.abs(near - mm) / mm < 0.06 ? near : Math.round(mm);
}

/**
 * Guess what a camera is from its label. Labels differ by platform:
 * iOS Safari "Back Ultra Wide Camera", "Back Telephoto Camera", "Back Triple Camera", "Front Camera";
 * Android Chrome "camera2 0, facing back", inside an Android app "camera 0, facing back";
 * desktops "FaceTime HD Camera".
 * @param {string} label
 * @returns {{facing: 'user'|'environment'|null, kind: 'wide'|'ultra'|'tele'|'virtual'|'unknown'}}
 */
export function classifyLens(label = '') {
  const l = String(label).toLowerCase();
  const facing = /front|user|前置|selfie|facetime/.test(l) ? 'user'
    : /back|rear|environment|后置|world/.test(l) ? 'environment' : null;
  let kind = 'unknown';
  if (/dual|triple|双|三/.test(l)) kind = 'virtual'; // iOS multi-camera devices that switch by themselves
  else if (/ultra|超广/.test(l)) kind = 'ultra';
  else if (/tele|长焦/.test(l)) kind = 'tele';
  else if (/^(front|back|rear) camera$|^前置|^后置|camera2? [01]\b|facetime/.test(l)) kind = 'wide';
  return { facing, kind };
}
/** The phone's own number for a camera, from an Android label. */
const cameraNo = (label) => /camera2? (\d+)\b/.exec(String(label).toLowerCase())?.[1] ?? null;

/**
 * Sort the cameras on one side of the phone into main / ultra-wide / telephoto / others.
 * @param {{deviceId:string,label:string}[]} devices videoinput devices
 * @param {'user'|'environment'} facing
 * @param {{id:string,f:number,w:number,h:number}[]} [optics] the phone's cameras with their real
 *   optics, when the app can read them (web/native.js nativeCameras); then nothing is guessed
 *   and every camera carries its focal length `mm`
 */
export function pickLenses(devices, facing, optics = []) {
  const all = devices.map((d) => {
    const c = classifyLens(d.label), o = optics.find((x) => (x.label ? x.label === d.label : x.id === cameraNo(d.label)));
    if (!o) return { deviceId: d.deviceId, label: d.label, ...c };
    const mm = equivMm(o);
    return { deviceId: d.deviceId, label: d.label, ...c, mm, f: o.f, kind: mm < 20 ? 'ultra' : mm > 45 ? 'tele' : 'wide' };
  });
  // Cameras with no facing in the label: count them as the side asked for only when
  // nothing is labelled at all (desktop webcams).
  const labelled = all.some((d) => d.facing);
  const side = all.filter((d) => (labelled ? d.facing === facing : true) && d.kind !== 'virtual');
  const main = side.find((d) => d.kind === 'wide') || side.find((d) => d.kind === 'unknown') || null;
  const ultra = side.find((d) => d.kind === 'ultra') || null;
  const tele = side.find((d) => d.kind === 'tele') || null;
  // the same lens listed twice (a second entry that only cuts the picture tighter) counts once
  const extra = side.filter((d) => d !== main && d !== ultra && d !== tele && !(d.f && d.f === main?.f));
  return { main, ultra, tele, extra };
}

/**
 * The quick lens buttons above the shutter, by focal length (35 mm equivalent).
 * @param {ReturnType<typeof pickLenses>} lenses
 * @param {{min:number,max:number}|null} hw zoom range the main camera supports itself
 * @param {{f:number,w:number,h:number}[]} [inside] the lenses the main camera changes between by
 *   itself while zooming (web/camera.js: the Android app's own camera, the iPhone's camera of several lenses)
 * @returns {{id:string, lens:string, label:string, mm:number|null, real:boolean, deviceId:string|null, zoom:number}[]}
 *   lens = which camera ('main', 'ultra', 'tele', 'lens2' …); deviceId null = the side's
 *   default camera; zoom = zoom on that camera (1 = no zoom); real = a lens of its own, not a
 *   cut-out of the main lens' picture
 */
export function zoomStops(lenses, hw, inside = []) {
  const main = lenses.main?.deviceId ?? null, base = mainMm(lenses);
  const on = (id, mm, zoom, real) => ({ id, lens: 'main', label: String(mm), mm, real, deviceId: main, zoom });
  const other = (id, d, mm, name) => ({ id, lens: id, label: mm ? String(mm) : name, mm, real: true, deviceId: d.deviceId, zoom: 1 });
  const out = [on('z1', base, 1, true)];
  let next = Infinity; // the next real lens above the main one
  if (inside.length > 1 && hw) {
    // the camera's zoom is measured against its main lens: the one whose picture it shows at 1×
    const own = inside.reduce((a, b) => (Math.abs(equivMm(b) - base) < Math.abs(equivMm(a) - base) ? b : a));
    const ratio = (o) => (o.f / Math.hypot(o.w, o.h)) / (own.f / Math.hypot(own.w, own.h));
    let tele = 0;
    for (const o of [...inside].sort((a, b) => ratio(a) - ratio(b))) {
      const mm = equivMm(o), r = ratio(o);
      if (o === own || mm === base) continue;
      const zoom = Math.min(Math.max(Math.round(r * 10) / 10, hw.min), hw.max);
      if (Math.abs(zoom / r - 1) > 0.1) continue; // this camera cannot get there
      if (r < 1) out.unshift(on('ultra', mm, zoom, true));
      else { out.push(on(tele ? `tele${tele + 1}` : 'tele', mm, zoom, true)); tele++; next = Math.min(next, mm); }
    }
  } else {
    if (lenses.ultra) out.unshift(other('ultra', lenses.ultra, lenses.ultra.mm || ULTRA_MM));
    else if (hw && hw.min < 1) { const z = Math.max(hw.min, 0.5); out.unshift(on('ultra', Math.round(base * z), z, true)); }
    if (lenses.tele) { next = lenses.tele.mm || 70; out.push(other('tele', lenses.tele, lenses.tele.mm || null, '长焦')); }
    lenses.extra.forEach((d, i) => out.push(other(`lens${i + 2}`, d, d.mm || null, `镜头${i + 2}`)));
  }
  const at = out.findIndex((s) => s.id === 'z1') + 1;
  const steps = STEPS.filter((mm) => mm >= base * 1.25 && mm <= next * 0.85).map((mm) => on(mm === 50 ? 'z2' : `mm${mm}`, mm, mm / base, false));
  if (next === Infinity) steps.push(on('z3', 70, 70 / base, false));
  out.splice(at, 0, ...steps);
  return out;
}
/** The one back camera that holds all lenses (the Android app's own), in the shape pickLenses gives. */
export const lensesOf = (camera) => ({ main: { deviceId: null, label: '', facing: camera.facing, kind: 'wide', mm: equivMm(camera), f: camera.f }, ultra: null, tele: null, extra: [] });
/** Focal length of the main camera at 1×. */
export const mainMm = (lenses) => lenses.main?.mm || MAIN_MM;

/** The same for a photo's data: only when the phone itself said which lens this is, never a guess. */
export function knownMm(lenses, lens, zoom) {
  const d = lens === 'main' ? lenses.main : lens === 'ultra' ? lenses.ultra : lens === 'tele' ? lenses.tele : lenses.extra[Number(lens.slice(4)) - 2];
  return d?.mm ? Math.round(d.mm * zoom) : null;
}

/** Focal length on screen now, or null when this lens' focal length is not known. */
export function currentMm(lenses, lens, zoom) {
  const mm = lens === 'main' ? mainMm(lenses) : lens === 'ultra' ? lenses.ultra?.mm || ULTRA_MM
    : lens === 'tele' ? lenses.tele?.mm : lenses.extra[Number(lens.slice(4)) - 2]?.mm;
  return mm ? Math.round(mm * zoom) : null;
}

/** Which of pickLenses' cameras a deviceId is ('main' when unknown). */
export function lensKey(lenses, deviceId) {
  if (!deviceId) return 'main';
  if (lenses.ultra?.deviceId === deviceId) return 'ultra';
  if (lenses.tele?.deviceId === deviceId) return 'tele';
  const i = lenses.extra.findIndex((d) => d.deviceId === deviceId);
  return i >= 0 ? `lens${i + 2}` : 'main';
}

/**
 * Split a zoom into the camera's own zoom (when it has one) and a digital crop.
 * @param {number} target
 * @param {{min:number,max:number}|null} hw
 * @returns {{hw:number|null, digital:number}}
 */
export function splitZoom(target, hw) {
  if (hw) {
    const h = Math.min(Math.max(target, hw.min), hw.max);
    return { hw: h, digital: Math.min(Math.max(target / h, 1), MAX_DIGITAL) };
  }
  return { hw: null, digital: Math.min(Math.max(target, 1), MAX_DIGITAL) };
}

/** Largest zoom a camera can reach (its own zoom times the digital crop). */
export function maxZoom(hw) {
  return Math.min((hw?.max || 1) * MAX_DIGITAL, MAX_ZOOM);
}
/** Smallest zoom a camera can reach. */
export function minZoom(hw) {
  return hw ? Math.min(hw.min, 1) : 1;
}

/**
 * The part of the camera frame that ends up in the picture: centred, with the output's
 * aspect ratio (like object-fit: cover), shrunk by the digital zoom. Normalised 0..1.
 */
export function cropRect(srcW, srcH, outW, outH, digital = 1) {
  const s = Math.max(outW / srcW, outH / srcH);
  const w = Math.min(1, outW / s / srcW) / digital, h = Math.min(1, outH / s / srcH) / digital;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/**
 * Map detector landmarks (normalised to the camera frame) into the cropped frame,
 * so the coach and the overlay see what the photo will contain.
 */
export function cropLandmarks(landmarks, r) {
  if (r.x === 0 && r.y === 0 && r.w === 1 && r.h === 1) return landmarks;
  return landmarks.map((p) => ({ ...p, x: (p.x - r.x) / r.w, y: (p.y - r.y) / r.h, z: typeof p.z === 'number' ? p.z / r.w : p.z }));
}

/** Output size for the viewfinder / video: camera aspect, long side at most `long`. */
export function outputSize(vw, vh, long = 1280) {
  const k = Math.min(1, long / Math.max(vw, vh));
  return { w: Math.max(2, Math.round((vw * k) / 2) * 2), h: Math.max(2, Math.round((vh * k) / 2) * 2) };
}

/** Picture shapes offered in the camera (width : height, portrait first). */
export const RATIOS = { '1:1': 1, '3:4': 3 / 4, '9:16': 9 / 16 };
/** Shapes in the order the 画幅 button cycles through; 'full' = the shape of the screen. */
export const RATIO_ORDER = ['1:1', '3:4', '9:16', 'full'];
/** lying: the phone is on its side, and so is the shape. */
export const ratioName = (r, lying = false) => (r === 'full' ? '全屏' : lying ? r.split(':').reverse().join(':') : r);

/**
 * Output size for a picture shape: the largest crop of that shape inside the camera
 * frame, long side at most `long`. `ratio` is a name from RATIOS or a width/height number
 * (the app passes the screen's shape for 全屏). Unknown shapes use the camera's own shape.
 */
export function frameSize(vw, vh, ratio, long = 1280) {
  const r = typeof ratio === 'number' && ratio > 0 ? ratio : RATIOS[ratio];
  if (!r) return outputSize(vw, vh, long);
  let w = vw, h = vw / r;
  if (h > vh) { h = vh; w = vh * r; }
  return outputSize(w, h, long);
}
