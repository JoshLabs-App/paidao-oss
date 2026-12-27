// Pose + face detection with MediaPipe Tasks (runs on the phone; frames never leave it),
// and the people in a still photo for the editor's 选择主体 mask (findPeople).
// The build copies the library and models next to the app (vendor/). When they are
// missing (plain dev server, or the phone app: its hot-update pack leaves vendor/ out), it falls back to the public CDN
// copy of the library, which only runs after its SHA-256 matches (web/verified.js).

import { fetchVerifiedBlobUrl } from './verified.js';

const VERSION = '0.10.14';
const LOCAL = new URL('./vendor/mediapipe/', import.meta.url).href;
const CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/`;
// SHA-256 of the exact files of @mediapipe/tasks-vision@VERSION (jsdelivr and unpkg agree). The copy that
// is loaded from the CDN runs with the page's powers, so it only runs when it matches. Change VERSION => change these.
const CDN_SHA256 = {
  'vision_bundle.mjs': 'e77f281f9619150d937023c355bae170e9120e3b9e43f1e23a2a7bee07197669',
  'wasm/vision_wasm_internal.js': '9440cf0cc0cea21800e31581ec32aeedcc5fbf9df4509796bbc7d3f99e52ab9c',
  'wasm/vision_wasm_internal.wasm': 'f82a8e6c05e08a44cc9f9e7ec5f845935bcbb1b1500ebe8c2f4812fb4e2917dc',
  'wasm/vision_wasm_nosimd_internal.js': 'abe9b6fbeaf86fcb53a5edce3926c82ccb0619e18fed4d9d9ce561ee7f55e054',
  'wasm/vision_wasm_nosimd_internal.wasm': '38b61feab2fd7934e05cbe9f68baa308978a5e3b7f85c1913bb8ae89b8ef8b97',
};
const MODELS = {
  pose: ['./vendor/models/pose_landmarker_lite.task',
    'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'],
  face: ['./vendor/models/face_landmarker.task',
    'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'],
  hand: ['./vendor/models/gesture_recognizer.task',
    'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task'],
  person: ['./vendor/models/selfie_multiclass_256x256.tflite',
    'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite'],
};

/**
 * The first address that really has the file. A host that answers every unknown path with its
 * start page (200, text/html: the website's single-page fallback) does not have it.
 */
export async function firstThatLoads(urls) {
  for (const u of urls) {
    try { const r = await fetch(u, { method: 'HEAD' }); if (r.ok && !/html/i.test(r.headers.get('content-type') || '')) return u; } catch { /* try next */ }
  }
  return urls[urls.length - 1];
}

/**
 * A model as bytes, kept on the phone for good. The public host lets a browser keep them for an hour only,
 * and the largest is 16 MB: without this, 证件照 fetched it again every time.
 * Asked for again while it is still coming in, the same download goes on.
 * @param {(got:number, all:number) => void} [progress] bytes so far; not called when it is already here
 */
const coming = new Map();
function modelBytes(urls, progress) {
  let one = coming.get(urls);
  if (!one) {
    one = { hear: new Set() };
    one.bytes = fetchModel(urls, (n, all) => { for (const f of one.hear) f(n, all); }).finally(() => coming.delete(urls));
    coming.set(urls, one);
  }
  if (progress) one.hear.add(progress);
  return one.bytes;
}
async function isKept(urls) {
  try { const store = await caches.open('paidao-models'); for (const one of urls) if (await store.match(one)) return true; } catch { /* no store */ }
  return false;
}
async function fetchModel(urls, progress) {
  let store = null;
  try { store = await caches.open('paidao-models'); } catch { /* private mode: fetched each time */ }
  for (const one of urls) { const hit = await store?.match(one).catch(() => null); if (hit) return new Uint8Array(await hit.arrayBuffer()); }
  const u = await firstThatLoads(urls), r = await fetch(u); // a plain GET of a model file
  if (!r.ok) throw new Error(`model ${r.status}`);
  const all = +r.headers.get('content-length') || 0, parts = [];
  let got = 0;
  for (const from = r.body.getReader(); ;) {
    const { done, value } = await from.read();
    if (done) break;
    parts.push(value); got += value.length; progress(got, all);
  }
  if (all && !r.headers.get('content-encoding') && got !== all) throw new Error('model cut short');
  const blob = new Blob(parts);
  await store?.put(u, new Response(blob)).catch(() => {}); // no room: works, but is fetched again
  return new Uint8Array(await blob.arrayBuffer());
}

async function create(Task, fileset, opts) {
  try { return await Task.createFromOptions(fileset, { ...opts, baseOptions: { ...opts.baseOptions, delegate: 'GPU' } }); }
  catch { return Task.createFromOptions(fileset, { ...opts, baseOptions: { ...opts.baseOptions, delegate: 'CPU' } }); }
}

/** The CDN copy, run only when every file matches CDN_SHA256 (the library, and whichever wasm pair the phone needs). */
export async function loadVisionFromCdn(opts) {
  const vision = await import(await fetchVerifiedBlobUrl(CDN + 'vision_bundle.mjs', CDN_SHA256['vision_bundle.mjs'], 'text/javascript', opts));
  const fileset = await vision.FilesetResolver.forVisionTasks(CDN + 'wasm');
  const rel = (u) => String(u).slice(CDN.length); // 'wasm/vision_wasm_internal.js'
  for (const [key, type] of [['wasmLoaderPath', 'text/javascript'], ['wasmBinaryPath', 'application/wasm']]) {
    const sha = CDN_SHA256[rel(fileset[key])];
    if (!sha) throw new Error(`no checksum for ${fileset[key]}`);
    fileset[key] = await fetchVerifiedBlobUrl(fileset[key], sha, type, opts);
  }
  return { vision, fileset };
}

async function loadVision() {
  let vision, base;
  try { vision = await import(LOCAL + 'vision_bundle.mjs'); base = LOCAL; }
  catch { return loadVisionFromCdn(); }
  return { vision, fileset: await vision.FilesetResolver.forVisionTasks(base + 'wasm') };
}

/**
 * The people in one still picture (选择主体 in the editor): the pose model also tells which
 * pixels belong to each person it finds, so no other model is needed. Runs on the CPU (one
 * picture does not need the GPU, and the editor's own WebGL view is left alone) and is closed
 * again afterwards.
 * @param {HTMLCanvasElement|ImageBitmap} image keep it small (about 1000 px): the answer is as large as the picture
 * @returns {Promise<{w:number, h:number, data:Float32Array}[]>} one soft picture a person (0..1 a pixel); [] = nobody
 */
export async function findPeople(image, max = 4) {
  const { vision, fileset } = await loadVision();
  const pose = await vision.PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: await firstThatLoads(MODELS.pose), delegate: 'CPU' }, runningMode: 'IMAGE', numPoses: max,
    outputSegmentationMasks: true, minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5,
  });
  try {
    const r = pose.detect(image);
    return (r.segmentationMasks || []).map((m) => { const one = { w: m.width, h: m.height, data: m.getAsFloat32Array().slice() }; m.close(); return one; });
  } finally { pose.close(); }
}

/**
 * The faces in one still picture (人像 in the editor). The model only sees faces that fill a good part of the
 * picture, so the photo is also gone through in overlapping squares, smaller ones when the larger show nobody.
 * CPU, and closed again afterwards, like findPeople.
 * @param {ImageBitmap} bmp the photo  @returns {Promise<{x:number, y:number}[][]>} 478 points a face, as fractions of the photo
 */
export async function findFaces(bmp, max = 8) {
  const { vision, fileset } = await loadVision(), W = bmp.width, H = bmp.height, found = [];
  const task = await vision.FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: await firstThatLoads(MODELS.face), delegate: 'CPU' }, runningMode: 'IMAGE', numFaces: max,
    minFaceDetectionConfidence: 0.55, minFacePresenceConfidence: 0.55,
  });
  const small = document.createElement('canvas'), sk = Math.min(1, 2048 / Math.max(W, H)); // plenty to find a face in
  small.width = Math.round(W * sk); small.height = Math.round(H * sk);
  small.getContext('2d', { willReadFrequently: true }).drawImage(bmp, 0, 0, small.width, small.height);
  const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
  const look = (x, y, w, h) => {
    const k = Math.min(sk, 640 / Math.max(w, h));
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    g.drawImage(small, x * sk, y * sk, w * sk, h * sk, 0, 0, c.width, c.height);
    for (const f of task.detect(c).faceLandmarks) {
      const pts = f.map((p) => ({ x: (x + p.x * w) / W, y: (y + p.y * h) / H })), xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
      const a = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), pts };
      if ((a.x1 - a.x0) * W < 48) continue; // too few pixels to retouch
      const cx = (a.x0 + a.x1) / 2, cy = (a.y0 + a.y1) / 2;
      if (!found.some((b) => (cx > b.x0 && cx < b.x1 && cy > b.y0 && cy < b.y1) || ((b.x0 + b.x1) / 2 > a.x0 && (b.x0 + b.x1) / 2 < a.x1 && (b.y0 + b.y1) / 2 > a.y0 && (b.y0 + b.y1) / 2 < a.y1))) found.push(a);
    }
  };
  const squares = async (side) => {
    const nx = Math.max(1, Math.ceil((W - side) / (side * 0.6)) + 1), ny = Math.max(1, Math.ceil((H - side) / (side * 0.6)) + 1);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      look(nx > 1 ? (W - side) * i / (nx - 1) : 0, ny > 1 ? (H - side) * j / (ny - 1) : 0, side, side);
      await new Promise((ok) => setTimeout(ok)); // let the page breathe
    }
  };
  try {
    look(0, 0, W, H);
    const short = Math.min(W, H);
    await squares(short * 0.6);
    if (!found.length) await squares(short * 0.34);
    return found.slice(0, max).map((f) => f.pts);
  } finally { task.close(); }
}

/** For the hints of 选片 (web/keep.js): faces and how closed their eyes are, one still picture after another. read() → [{points, shapes}] */
export async function createFaceReader(max = 4) {
  const { vision, fileset } = await loadVision();
  const task = await vision.FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: await firstThatLoads(MODELS.face), delegate: 'CPU' }, runningMode: 'IMAGE', numFaces: max, outputFaceBlendshapes: true,
  });
  return {
    read(picture) { const r = task.detect(picture); return r.faceLandmarks.map((points, i) => ({ points, shapes: r.faceBlendshapes?.[i]?.categories || [] })); },
    close: () => task.close(),
  };
}

/**
 * For 证件照 (web/idphoto.js): the faces in a still picture, and how much each pixel belongs to a
 * person, hair included. On the CPU, like findPeople.
 */
export async function createPortraitReader(progress) {
  const got = { face: [0, 3.8e6], person: [0, 16.4e6] }, tell = (what, size) => (n, all) => { got[what] = [n, all || size]; const v = Object.values(got); progress?.(Math.min(1, v.reduce((a, x) => a + x[0], 0) / v.reduce((a, x) => a + x[1], 0))); };
  const [{ vision, fileset }, ...loaded] = await Promise.all([loadVision(), modelBytes(MODELS.face, tell('face', 3.8e6)), modelBytes(MODELS.person, tell('person', 16.4e6))]);
  // read again from the phone each time; held here only where the phone does not keep them (private mode, no room), or they would be fetched twice
  const held = new Map();
  for (const [i, urls] of [MODELS.face, MODELS.person].entries()) if (!await isKept(urls)) held.set(urls, loaded[i]);
  // Each model is opened, used and closed before the next: both at once filled the memory of a 4 GB phone (Pixel XL, 2026-12-23).
  const once = async (Task, urls, opts, use) => {
    const task = await Task.createFromOptions(fileset, { baseOptions: { modelAssetBuffer: held.get(urls) || await modelBytes(urls), delegate: 'CPU' }, runningMode: 'IMAGE', ...opts });
    try { return await use(task); } finally { task.close(); }
  };
  return {
    faces: (image) => once(vision.FaceLandmarker, MODELS.face, { numFaces: 4, outputFaceBlendshapes: true }, (t) => { const r = t.detect(image); return r.faceLandmarks.map((points, i) => ({ points, shapes: r.faceBlendshapes?.[i]?.categories || [] })); }),
    /** @param {(look: (image) => {w, h, data}) => T} use may look at several pictures @returns {Promise<T>} */
    person: (use) => once(vision.ImageSegmenter, MODELS.person, { outputConfidenceMasks: true, outputCategoryMask: false }, (t) => use((image) => {
      const r = t.segment(image), m = r.confidenceMasks[0]; // the first class is "background"
      const one = { w: m.width, h: m.height, data: m.getAsFloat32Array().map((v) => 1 - v) };
      r.close?.();
      return one;
    })),
  };
}

/** Faces for 自动拍照 (web/handsfree.js). read() → [{points, shapes}] */
export async function createFaceWatcher(max = 6) {
  const { vision, fileset } = await loadVision();
  const task = await create(vision.FaceLandmarker, fileset, {
    baseOptions: { modelAssetPath: await firstThatLoads(MODELS.face) }, runningMode: 'VIDEO', numFaces: max, outputFaceBlendshapes: true,
  });
  return {
    read(picture, t) {
      const r = task.detectForVideo(picture, t);
      return r.faceLandmarks.map((points, i) => ({ points, shapes: r.faceBlendshapes?.[i]?.categories || [] }));
    },
    close: () => task.close(),
  };
}

/** Hand signs for 手势拍照 (web/handsfree.js). read() → the names of the signs in the picture */
export async function createHandWatcher(names, max = 2) {
  const { vision, fileset } = await loadVision();
  const task = await create(vision.GestureRecognizer, fileset, {
    baseOptions: { modelAssetPath: await firstThatLoads(MODELS.hand) }, runningMode: 'VIDEO', numHands: max,
    cannedGesturesClassifierOptions: { scoreThreshold: 0.55, categoryAllowlist: names },
  });
  return {
    read: (picture, t) => task.recognizeForVideo(picture, t).gestures.map((g) => g[0]?.categoryName).filter((n) => names.includes(n)),
    close: () => task.close(),
  };
}

export async function createDetector({ numPoses = 1 } = {}) {
  const { vision, fileset } = await loadVision();
  const [poseModel, faceModel] = await Promise.all([firstThatLoads(MODELS.pose), firstThatLoads(MODELS.face)]);
  const pose = await create(vision.PoseLandmarker, fileset, {
    baseOptions: { modelAssetPath: poseModel }, runningMode: 'VIDEO', numPoses,
    minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
  });
  let face = null;
  try {
    face = await create(vision.FaceLandmarker, fileset, {
      baseOptions: { modelAssetPath: faceModel }, runningMode: 'VIDEO', numFaces: numPoses,
      outputFaceBlendshapes: true,
    });
  } catch { face = null; } // blink check is optional

  let frame = 0, eyesOpen = null, lastTs = -1;
  return {
    async setNumPoses(n) {
      await pose.setOptions({ numPoses: n });
      if (face) await face.setOptions({ numFaces: n });
    },
    /** @returns {{landmarks: Array, eyesOpen: boolean|null}} */
    detect(video, nowMs) {
      const ts = Math.max(Math.round(nowMs), lastTs + 1);
      lastTs = ts;
      const r = pose.detectForVideo(video, ts);
      if (face && frame++ % 2 === 0) {
        const fr = face.detectForVideo(video, ts);
        const shapes = fr.faceBlendshapes || [];
        if (!shapes.length) eyesOpen = null;
        else eyesOpen = shapes.every((s) => {
          const get = (n) => s.categories.find((c) => c.categoryName === n)?.score ?? 0;
          return Math.max(get('eyeBlinkLeft'), get('eyeBlinkRight')) < 0.45;
        });
      }
      return { landmarks: r.landmarks || [], eyesOpen };
    },
    close() { pose.close(); face?.close(); },
  };
}
