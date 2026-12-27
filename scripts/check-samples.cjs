// Check that each example photo really shows its template's pose: run MediaPipe Pose on the
// photo in headless Chromium and score it with the same code the camera uses (Coach).
//   node scripts/serve.mjs &   # serves web/ and core/ at http://localhost:8080
//   node scripts/check-samples.cjs [--json] [image-dir] [id ...]
// image-dir defaults to web/samples; files are <id>.jpg. Needs Playwright with Chromium and
// network access to the MediaPipe CDN.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const asJson = args[0] === '--json' ? (args.shift(), true) : false;
const dir = args[0] && fs.existsSync(args[0]) && fs.statSync(args[0]).isDirectory()
  ? args.shift() : path.join(__dirname, '..', 'web', 'samples');
const only = args;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('http://localhost:8080/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    const V = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/';
    const vision = await import(V + 'vision_bundle.mjs');
    const fileset = await vision.FilesetResolver.forVisionTasks(V + 'wasm');
    window.__pose = await vision.PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task', delegate: 'CPU' },
      runningMode: 'IMAGE', numPoses: 2, minPoseDetectionConfidence: 0.4,
    });
    window.__core = await import('/core/index.js');
  });
  const ids = only.length ? only : fs.readdirSync(dir).filter((f) => f.endsWith('.jpg')).map((f) => f.slice(0, -4)).sort();
  const out = [];
  for (const id of ids) {
    const file = path.join(dir, id + '.jpg');
    const tplId = id; // candidates may be named <id>-<suffix>.jpg; the page strips the suffix if needed
    const b64 = fs.readFileSync(file).toString('base64');
    const r = await page.evaluate(async ({ tplId, b64 }) => {
      const C = window.__core;
      const t = C.byId[tplId] || C.byId[tplId.replace(/-[a-z0-9]+$/, '')];
      if (!t) return { error: 'no template' };
      const img = new Image();
      img.src = 'data:image/jpeg;base64,' + b64;
      await img.decode();
      const res = window.__pose.detect(img);
      let people = (res.landmarks || []).map((l) => C.fromMediaPipe(l, img.width, img.height));
      if (people.length < t.people) return { score: null, pass: false, note: `found ${people.length} people` };
      const size = (kp) => Math.abs(kp.lShoulder.x - kp.rShoulder.x) + Math.abs(kp.lShoulder.y - kp.lHip.y);
      people = C.orderPeople(people.sort((a, b) => size(b) - size(a)).slice(0, t.people));
      const coach = new C.Coach(t, { width: img.width, height: img.height, mode: 'helper' });
      const feats = people.map(C.extractFeatures);
      const pose = t.people === 1 ? coach._scoreOne(feats[0]) : coach._scorePair(feats);
      const worst = (pose.items || pose.rs?.flatMap((x) => x.items) || [])
        .filter((it) => !it.missing && it.e > 0).sort((a, b) => b.w * b.e - a.w * a.e).slice(0, 3)
        .map((it) => `${it.f} ${Math.round(it.actual)}/${Math.round(it.target)}`);
      // The pose this photo shows, in the template's own left/right (undoing a mirrored match),
      // as template pose fields. Only features the detector could read reliably are given.
      const asPose = (f, mirrored) => {
        const v = mirrored ? C.mirrorValues(f.values) : f.values;
        const rel = mirrored ? C.mirrorMap(f.rel) : f.rel;
        const ok = (k) => v[k] != null && rel[k] >= 0.5;
        const r = (x) => Math.round(x);
        const p = { seg: {} };
        if (ok('bodyTurn')) p.turn = r(v.bodyTurn);
        if (ok('torsoLean')) p.lean = r(v.torsoLean);
        const head = {};
        if (ok('headYaw')) head.yaw = r(v.headYaw);
        if (ok('headPitch')) head.pitch = r(v.headPitch);
        if (ok('headRoll')) head.roll = r(v.headRoll);
        if (Object.keys(head).length) p.head = head;
        for (const k of C.LIMB_FEATURES) if (ok(k)) p.seg[k] = r(v[k]);
        return p;
      };
      let fit;
      if (t.people === 1) fit = asPose(feats[0], pose.mirrored);
      else if (pose.mirrored) fit = [asPose(feats[1], true), asPose(feats[0], true)];
      else fit = [asPose(feats[0], false), asPose(feats[1], false)];
      return { score: pose.score, pass: pose.pass, tip: pose.tip?.text || null, worst, mirrored: pose.mirrored, fit, gap: pose.gap, coverage: pose.coverage, missingKey: pose.missingKey, missing: (pose.items || []).filter((i) => i.missing).map((i) => i.f) };
    }, { tplId, b64 });
    out.push({ id, ...r });
    if (!asJson) console.log(`${r.pass ? 'PASS' : 'FAIL'} ${String(r.score ?? '-').padStart(3)} ${id.padEnd(16)} ${r.tip || r.note || r.error || ''} ${r.worst ? r.worst.join(', ') : ''}`);
  }
  if (asJson) console.log(JSON.stringify(out));
  else console.log(`${out.filter((r) => r.pass).length}/${out.length} pass`);
  await browser.close();
})();
