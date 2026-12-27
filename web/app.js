// 拍到 web prototype: opens as a plain camera (photo or video, lenses and zoom, live filter);
// every shot is saved automatically to the album. A reference is optional: 模块 opens the
// library (web/library.js). A pose turns on live coaching, a subject from 拍什么 its shot-by-shot
// guidance (web/shots.js), until ✕ goes back to plain shooting.
import {
  Coach, templateSvg, fromMediaPipe, PRESETS, VERSION,
  pinPreset, pickLenses, zoomStops, stopForLens, splitZoom, cropRect, cropLandmarks,
  frameSize, RATIOS, RATIO_ORDER, ratioName, minZoom, maxZoom, currentMm, knownMm, lensKey, lensesOf, groupById,
} from './core/index.js';
import { initLibrary, renderLibrary, openEntry, poseNo } from './library.js';
import { ShotMode } from './shots.js';
import { createFilterStrip } from './filters.js';
import { fitStage, matShape, pinchZoom, swipeStep, tapStage } from './stage.js';
import { steadyTaps } from './steady.js';
import { stamp, canvasBlob, thumbOf, download, IOS } from './files.js';
import { createDetector } from './detector.js';
import { openCamera, closeCamera, listCameras, setHardwareZoom, opensForStills, canPoint, pointAt } from './camera.js';
import { startSensors, readSensors, readHold } from './sensors.js';
import { say, unlockSpeech, setVoice, voiceOn, hush, silent } from './speech.js';
import { isNative, nativeInfo, galleryName, shareFile, downloadFile, keepScreenOn, shutterKeys, setBars, setBusy, bootHealthy, nativeCameras } from './native.js';
import { drawOverlay } from './render.js';
import { initCollage, collageBack, collageBusy, stopPicking } from './collage.js';
import { initBatch, batchBack, batchBusy, batchDrawn, batchLooks, batchPicked, stopBatch, chooseItems } from './batch.js';
import { initEditor, editorBack, editorBusy } from './editor.js';
import { videoSize } from './core/lrvideo.js';
import { initMakeover, openMakeover, makeoverBack, makeoverBusy } from './makeover.js';
import { initModules, modulesOpen, modulesBack, modulesWait, photoTaken } from './modules.js';
import { initImport, importBusy } from './import.js';
import { Viewfinder } from './viewfinder.js';
import { Recorder, videoSupported } from './recorder.js';
import { initViewer } from './viewer.js';
import { drawAlbum, showWholeAlbum } from './flags.js';
import { addShot } from './gallery.js';
import { seriesOf } from './series.js';
import { initKeep, openKeep, keepBack, keepBusy } from './keep.js';
import { initPhone, phoneBack, phoneBusy, phoneDrawn, phoneAway, backToPhone } from './phone.js';
import { initBin, openBin, binBack, paintBinRow } from './bin.js';
import { addItem, getItem, listItems, lastItem, keepAlbum } from './album.js';
import { HandsFree } from './handsfree.js';
import { ProPanel } from './procam.js';
import { prefs, savePrefs } from './prefs.js';
import { SceneMode } from './scenes.js';
import { watchUpdates } from './updates.js';
import { initLooks, loadBuiltinLooks, openLooks, closeLooks, looksOpen } from './looks.js';
import { TunePanel } from './tune.js';
import { Aids } from './aids.js';
import { CamSettings } from './camset.js';
import { Shooter } from './shoot.js';
import { TapFocus } from './focus.js';
import { smallView } from './cutout.js';
import { VIDEO_SIZES, videoRate, shotTurn } from './core/drive.js';

const $ = (id) => document.getElementById(id);
// line drawings: bone on the dark viewfinder
const BONE = { body: '#efebe3', limbL: '#efebe3', limbR: '#a8a296', head: '#efebe3', mark: '#e0553f' };

const S = {
  view: 'camera', tpl: null, guided: false, plan: null, scene: null, before: null, mode: 'helper', facing: prefs.facing,
  detector: null, detectorPeople: 0, coach: null,
  camOn: false, coaching: false, armed: true, lastVideoTime: -1, camToken: 0,
  capture: 'photo', preset: prefs.filter,
  track: null, hwZoom: null, mainHw: null, inside: [], lenses: { main: null, ultra: null, tele: null, extra: [] },
  lens: 'main', deviceId: null, zoom: 1, digital: 1, hwApplied: null, hwPending: null,
  out: { w: 1280, h: 720 }, shape: { w: 1280, h: 720 }, rect: { x: 0, y: 0, w: 1, h: 1 },
  vf: null, pile: null, rec: null, recording: false, writing: 0, fps: 30,
  item: null, viewerFrom: 'album', urls: [], thumbsAt: 0,
};

// ---------- views ----------
function show(view) {
  if (view === 'camera') S.albumAt = 0; else if (S.view === 'album' && view !== 'album') S.albumAt = scrollY; // back from a photo: where one was
  S.view = view;
  for (const el of document.querySelectorAll('.view')) el.classList.toggle('active', el.id === view);
  window.scrollTo(0, 0);
  setBars(['camera', 'result', 'edit', 'make', 'collage', 'keep', 'phone'].includes(view));
  keepScreenOn(view === 'camera'); shutterKeys(view === 'camera');
  if (view === 'camera') showWholeAlbum(); // a filter picked in the album lasts until the camera is back
  if (view !== 'album') stopBatch();
}
function toast(text, ms = 2200, act = null) { // act = [name, what it does]: a button in the message
  const t = $('toast');
  if (!text) { t.classList.remove('on'); return; }
  t.textContent = text; t.classList.add('on');
  if (act) { const b = document.createElement('button'); b.textContent = act[0]; b.onclick = () => { t.classList.remove('on'); act[1](); }; t.append(b); }
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), ms);
}
document.addEventListener('click', async (e) => {
  const go = e.target.closest('[data-go]');
  if (!go) return;
  if (go.dataset.go === 'camera') return enterCamera();
  await leaveTo(go.dataset.go);
});
async function leaveTo(view) {
  if (S.view === 'camera') await stopCamera();
  if (view === 'album') return openAlbum();
  show(view);
}
// Phones only allow speech and motion sensors after a tap.
document.addEventListener('pointerdown', () => { unlockSpeech(); startSensors(); }, { once: true });

$('open-album').onclick = () => leaveTo('album');

// ---------- camera: tip, score, mirror ----------
function setTip(text, good = false) {
  const p = $('tip');
  p.textContent = text;
  p.classList.toggle('good', good);
}
function setScore(score, pass) {
  $('score').textContent = score == null ? '–' : String(score);
  const ring = $('ring');
  ring.style.strokeDashoffset = String(295.3 * (1 - (score ?? 0) / 100));
  ring.classList.toggle('pass', !!pass);
}
function mirrored() { return S.facing === 'user'; }
/** Is a selfie kept the way it is seen? Else the canvas has it the right way round and only its picture on the screen is mirrored. */
const keptMirrored = () => mirrored() && prefs.photo.mirror;
function applyMirror() {
  $('overlay').classList.toggle('mirror', mirrored());
  $('cam-thumb').classList.toggle('mirror', mirrored());
  for (const id of ['view', 'marks']) $(id).classList.toggle('mirror', mirrored() && !keptMirrored());
}
function newCoach() {
  if (!posing()) { S.coach = null; return; }
  S.coach = new Coach(S.tpl, {
    mode: S.mode, width: S.out.w, height: S.out.h,
    mirroredPreview: mirrored(), mirroredOutput: keptMirrored(),
  });
  S.thumbMirrored = undefined;
}
function speak(text) { if (!S.recording) say(text); } // the microphone would record the voice

// ---------- camera: plain, with a reference pose, or following a subject from 拍什么 ----------
/** Turn on coaching with a pose from the library. */
function usePose(tpl, mode) {
  leavePlan(); leaveScene();
  S.tpl = tpl; S.guided = true; S.mode = mode;
  S.facing = mode === 'selfie' ? 'user' : 'environment';
  enterCamera();
}
/** Follow a template: a subject's photos or film (starting with shot `at`), or a classic move. */
function useGuide(guide, kind, at) {
  leaveScene();
  S.guided = false; S.coaching = false; S.coach = null;
  S.before ||= { ratio: prefs.ratio, capture: S.capture };
  S.plan = new ShotMode(guide, kind, at, { speak, stop: stopRecording, lens: useLens });
  prefs.ratio = S.plan.plan.ratio;
  S.capture = S.plan.film && videoSupported() ? 'video' : 'photo';
  S.facing = 'environment';
  if (S.plan.film) toast(S.plan.plan.shots.some((x) => !x.secs) ? '按一下开拍，不限时的镜头再按一下停' : '按一下开拍，到秒数自动停', 3200);
  enterCamera();
}
/** Leave a subject: picture shape and photo / video go back to what they were. */
function leavePlan() {
  if (!S.plan) return;
  S.plan.leave(); S.plan = null;
  if (S.before && !S.recording) { prefs.ratio = S.before.ratio; S.capture = S.before.capture; }
  S.before = null;
}
/** 星空 / 延时 / 流动: the camera set up for it (web/scenes.js). A colour picture of the whole sensor, until it is left. */
async function useScene(group) {
  if (S.scene?.group === group) return;
  if (guided() && !S.scene) exitReference();
  modulesBack(); // a module that waits for a photo would take this one
  S.before ||= { ratio: prefs.ratio, capture: 'photo' };
  prefs.ratio = '3:4'; S.capture = 'photo'; S.scene = scenes;
  if (PRESETS[S.preset]?.mono) S.preset = 'natural'; // not kept: the filter chosen for plain photos comes back
  $('camera').classList.add('guided');
  setScore(null); scenes.enter(group); shooter.lamp();
  renderRatio(); renderModes(); renderFilters();
  if (S.facing === 'user') await openLens({ facing: 'environment', deviceId: null, zoom: 1 }); else fitCapture(false);
}
function leaveScene() {
  if (!S.scene) return;
  S.scene = S.pile = null; scenes.leave(); shooter.lamp();
  prefs.ratio = S.before.ratio; S.before = null; S.preset = prefs.filter;
}
/** Back to a plain camera, keeping the camera that is in use. */
function exitReference() {
  const scene = !!S.scene;
  leaveScene(); leavePlan();
  S.guided = false;
  S.coaching = false;
  S.coach = null;
  hush();
  $('camera').classList.remove('guided');
  clearOverlay();
  setTip('');
  setScore(null);
  savePrefs(); renderRatio(); renderModes(); renderFilters();
  fitCapture(); // 照片 / 视频 may be another one again
  toast(scene ? '已回到普通拍照' : '已退出参考，现在是普通拍照');
}
const posing = () => S.guided && !!S.tpl;
const guided = () => posing() || !!S.plan || !!S.scene;
/** 'pose:<id>' / 'guide:<id>' of the reference in use, for the library. */
const refKey = () => (S.plan ? S.plan.key : posing() ? `pose:${S.tpl.id}` : null);
/** What a shot was taken with: a pose, or a subject (and which shot of its film). */
const refMeta = (take) => (S.scene ? { scene: S.scene.scene.id } : S.plan ? { guide: S.plan.guide.id, ...take } : posing() ? { template: S.tpl.id } : {});
function clearOverlay() { const c = $('overlay'); c.getContext('2d').clearRect(0, 0, c.width, c.height); }

/** Show the camera and open the stream; coach only when a reference pose is on. */
async function enterCamera() {
  if (S.view === 'camera' && S.camOn) await stopCamera();
  keepAlbum();
  S.armed = true;
  S.vf ||= new Viewfinder($('view'));
  $('cam-tune').hidden = !S.vf.gl; // without the graphics card the sliders could not be seen
  S.vf.clear(); aids.clear();
  show('camera');
  const g = guided();
  $('camera').classList.toggle('guided', g);
  clearOverlay();
  setTip(g ? '正在打开相机…' : ''); setScore(null);
  if (S.plan) S.plan.paint(false);
  else if (S.scene) S.scene.paint();
  else if (g) {
    $('cam-thumb').innerHTML = templateSvg(S.tpl, { colors: BONE, pad: 30 });
    $('cam-no').textContent = poseNo(S.tpl);
    $('cam-name').textContent = S.tpl.name;
  }
  renderRatio();
  renderFilters(); renderModes(); refreshLast();
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    setTip(`手机浏览器只允许在 https 网址或本机 localhost 上用相机。现在的地址是 ${location.origin}，请换成 https 地址打开。`);
    return;
  }
  const ok = await openLens({ facing: S.facing, deviceId: null, zoom: 1 });
  if (!ok) return;
  S.camOn = true;
  requestAnimationFrame(loop);
  if (S.plan) S.plan.paint(); // the lenses are known now: switch to this shot's
  else if (S.scene) S.scene.ready();
  else if (g) await ensureDetector();
}

async function ensureDetector() {
  if (S.detector && S.detectorPeople === S.tpl.people) { startCoaching(); return; }
  setTip('第一次使用要加载识别模型，稍等几秒…');
  try {
    if (S.detector) await S.detector.setNumPoses(S.tpl.people);
    else S.detector = await createDetector({ numPoses: S.tpl.people });
    S.detectorPeople = S.tpl.people;
  } catch (e) {
    console.error(e);
    if (posing()) setTip('识别模型加载失败，可以先直接拍。检查网络后重新打开会再试。');
    return;
  }
  if (S.camOn && posing()) startCoaching();
}
function startCoaching() {
  if (!posing()) return;
  S.coaching = true;
  setTip(S.tpl.steps[0]);
}

/** Open one camera. Returns false when the camera could not be opened. `chosen`: this lens is wanted, whatever a scene would take. */
async function openLens({ facing, deviceId, zoom, chosen = false }) {
  const token = ++S.camToken;
  const v = $('video');
  focus.forget(); closeCamera(v);
  let cam;
  try {
    cam = await openCamera(v, { facing, deviceId, fps: S.fps = wantedFps(), still: S.still = prefs.photo.full });
  } catch (e) {
    if (token === S.camToken) { setTip('打不开相机。请允许使用相机，然后点一下画面再试。'); S.camFailed = true; }
    return false;
  }
  if (token !== S.camToken) return false; // a newer switch won
  S.camFailed = false;
  S.track = cam.track;
  S.pro = cam.pro;
  pro.attach(cam.pro); // 专业: only shows on a camera that can be set by hand
  S.facing = cam.facing === 'environment' ? 'environment' : 'user';
  prefs.facing = S.facing; savePrefs();
  S.deviceId = cam.deviceId;
  S.hwZoom = cam.hwZoom;
  S.hwApplied = null;
  S.lenses = cam.multi ? lensesOf(cam.multi) : pickLenses(await listCameras(), S.facing, nativeCameras());
  S.inside = cam.multi?.lenses || []; // the lenses this camera changes between by itself while zooming
  S.lens = lensKey(S.lenses, deviceId || cam.deviceId);
  if (S.lens === 'main') S.mainHw = cam.hwZoom;
  if (!S.recording) sizeOutput();
  applyMirror();
  newCoach();
  setZoom(zoom);
  shooter.lamp(); camset.paint();
  if (S.scene && S.camOn) S.scene.ready(chosen);
  S.thumbsAt = performance.now() - 2300; // new thumbnails once the exposure has settled
  return true;
}

function setZoom(z) {
  const lo = minZoom(S.hwZoom), hi = maxZoom(S.hwZoom);
  S.zoom = Math.min(Math.max(z, lo), hi);
  focus.clear(); // the place is another one now
  const sp = splitZoom(S.zoom, S.hwZoom);
  S.digital = sp.digital;
  if (sp.hw != null && sp.hw !== S.hwApplied) {
    S.hwApplied = sp.hw;
    // one constraint change at a time; keep only the newest while one is running
    if (S.hwPending) S.hwPending.next = sp.hw;
    else {
      S.hwPending = { next: null };
      const run = async (val) => {
        await setHardwareZoom(S.track, val);
        const nxt = S.hwPending?.next;
        if (nxt != null && S.hwPending) { S.hwPending.next = null; return run(nxt); }
        S.hwPending = null;
      };
      run(sp.hw);
    }
  }
  renderZooms();
}

const zoomList = () => zoomStops(S.lenses, S.mainHw ?? (S.lens === 'main' ? S.hwZoom : null), S.inside);
/** Switch to the lens a shot asks for (拍什么); nothing to do when it is already on. */
function useLens(lens) {
  const st = stopForLens(zoomList(), lens);
  if (S.camOn && st && (st.lens !== S.lens || Math.abs(st.zoom - S.zoom) > 0.05)) chooseStop(st);
}
function renderZooms() {
  const box = $('zooms');
  const stops = zoomList();
  // active stop: the lens in use, zoom closest from below
  let active = null;
  for (const st of stops) if (st.lens === S.lens && st.zoom <= S.zoom + 0.05 && (!active || st.zoom > active.zoom)) active = st;
  box.innerHTML = '';
  for (const st of stops) {
    const b = document.createElement('button');
    const on = st === active;
    const exact = on && Math.abs(st.zoom - S.zoom) < 0.05;
    const mm = on && !exact ? currentMm(S.lenses, S.lens, S.zoom) : st.mm;
    b.textContent = mm ? `${mm}${on ? 'mm' : ''}` : st.label;
    b.className = `${on ? 'on' : ''}${st.real ? ' real' : ''}`;
    b.onclick = () => chooseStop(st);
    box.append(b);
  }
}

async function chooseStop(st) {
  if (st.lens === S.lens) { setZoom(st.zoom); return; }
  setTip('正在切换镜头…');
  const ok = await openLens({ facing: S.facing, deviceId: st.deviceId, zoom: st.zoom, chosen: true });
  if (!ok) { toast('这个镜头打不开'); await openLens({ facing: S.facing, deviceId: null, zoom: 1 }); }
  setTip(S.coaching ? S.tpl.steps[0] : '');
}

// ---------- camera: picture shape and the mat around it ----------
/** A phone on its side (the apps stay upright, a browser turns the page): its camera's picture lies on its side too, so 3:4 is 4:3 now. A pose or a subject's shot is drawn upright. */
const LYING = matchMedia('(orientation: landscape) and (max-height: 500px)');
const lying = () => LYING.matches && !posing() && !S.plan;
/** What is in the viewfinder becomes a video: one that is recorded, or 延时. */
const filming = () => S.capture === 'video' || S.scene?.scene?.way === 'lapse';
/** Output size from the camera frame and the chosen shape; the stage takes exactly that shape. */
function sizeOutput() {
  const v = $('video'), r = prefs.ratio;
  if (!v.videoWidth) return;
  if (S.lying !== lying()) { S.lying = lying(); S.fullShape = null; renderRatio(); }
  // The shape that was chosen (photos are cut to exactly this), and the size the viewfinder is drawn and recorded
  // at: its width a multiple of 128. 录像 reads every frame back from the graphics card, and some cards do that
  // quickly for such a width only (Pixel XL: 3:4 at 960 wide recorded 4 frames a second and froze the viewfinder).
  S.shape = frameSize(v.videoWidth, v.videoHeight, r === 'full' ? screenShape() : S.lying ? 1 / RATIOS[r] : r, VIDEO_SIZES[filming() ? prefs.video.size : 720]);
  S.out = videoSize(S.shape.w, S.shape.h, Infinity);
  S.vf.resize(S.out.w, S.out.h);
  layoutStage();
}
const layoutStage = () => fitStage($('mat'), $('stage'), S.out);
/** What is being made keeps the size it began with. */
const sizeKept = () => S.recording || !!S.scene?.running;
/** 全屏: the shape of the space the picture can fill, as it is without the 调色 panel. */
const screenShape = () => { if (!S.fullShape || !tune.shown) S.fullShape = matShape($('mat')); return S.fullShape; };
addEventListener('resize', () => {
  if (S.view !== 'camera') return;
  if (!sizeKept() && ((prefs.ratio === 'full' && !tune.shown) || S.lying !== lying())) { sizeOutput(); newCoach(); } else layoutStage();
});
$('video').addEventListener('resize', () => { if (S.camOn && !sizeKept()) { sizeOutput(); newCoach(); } }); // the browser has turned the camera's picture as well
function renderRatio() {
  $('cam-ratio').textContent = ratioName(prefs.ratio, lying());
  $('camera').dataset.ratio = prefs.ratio;
}
$('cam-ratio').onclick = () => {
  if (S.recording) { toast('录像时不能换画幅'); return; }
  prefs.ratio = RATIO_ORDER[(RATIO_ORDER.indexOf(prefs.ratio) + 1) % RATIO_ORDER.length];
  savePrefs();
  renderRatio();
  sizeOutput();
  newCoach();
  toast(`画幅 ${ratioName(prefs.ratio, lying())}`, 900);
};

pinchZoom($('stage'), { zoom: () => S.zoom, set: (z) => { if (!S.scene?.running) setZoom(z); }, on: () => S.camOn });

async function stopCamera() {
  shooter.stop();
  if (S.recording) await stopRecording();
  if (S.scene) await S.scene.cut(); // what it has so far is kept
  S.camOn = false; S.coaching = false;
  hands.stop();
  S.camToken++;
  closeCamera($('video'));
  hush();
}

// ---------- camera: filters (choose before shooting; long-press moves one to the front) ----------
const source = () => { const v = $('video'); return S.camOn && v.readyState >= 2 && v.videoWidth ? { src: S.pile || v, w: v.videoWidth, h: v.videoHeight, rect: S.rect, mirror: mirrored() } : null; };
const filters = createFilterStrip($('filters'), { source, pick: chooseFilter, hold: pinToFront, add: openLooks, adjust: () => { if (S.vf?.gl) tune.open(); }, edit: (id) => tune.of(id) });
function renderFilters() { filters.render({ pinned: prefs.pinned, rec: posing() ? S.tpl.preset : S.plan?.plan.preset, on: S.preset }); tune.refresh(); }
function chooseFilter(id) { S.preset = prefs.filter = id; savePrefs(); renderFilters(); toast(PRESETS[id].name, 900); }
// 调色: every slider of the editor on the filter in use, while the camera runs (web/tune.js)
const tune = new TunePanel({
  prefs, save: savePrefs, toast, filter: () => S.preset, pick: chooseFilter, importLook: openLooks, source,
  changed: (id) => filters.retune(id), layout: () => layoutStage(), recording: () => S.recording,
});
swipeStep($('stage'), (by) => { if (S.camOn && !S.scene?.running) chooseFilter(filters.neighbour(by)); });
// ---------- Lightroom presets: the built-in ones arrive after start, imported ones come and go ----------
function looksChanged() {
  if (!PRESETS[S.preset]) S.preset = 'mono';
  renderFilters(); batchLooks();
}
initLooks({ changed: looksChanged, picked: (id) => batchPicked(id) || chooseFilter(id), toast, removed: (id) => tune.forget(id), tuned: () => Object.values(prefs.tunes) });
loadBuiltinLooks().then(looksChanged).then(() => shooter.catchUp()).catch((e) => console.error(e)); // (a photo left over from last time may have been taken with one of them)
/** Long-press = move this filter to the very front. Long-press others in turn to set the whole order. */
function pinToFront(id) {
  prefs.pinned = pinPreset(prefs.pinned, id);
  toast(`「${PRESETS[id].name}」已置前`);
  navigator.vibrate?.(15);
  savePrefs();
  renderFilters();
  filters.toStart();
}

// ---------- camera: photo / video mode ----------
steadyTaps(document.querySelector('.cam-ui'), { shutter: $('shutter'), free: '#tune' });
function renderModes() {
  for (const b of $('modes').querySelectorAll('button')) b.classList.toggle('on', b.dataset.mode === (S.scene?.group ?? S.capture));
  $('camera').classList.toggle('video-mode', S.capture === 'video');
  $('shutter').setAttribute('aria-label', S.capture === 'video' ? (S.recording ? '停止录像' : '开始录像') : '拍照');
}
$('modes').onclick = (e) => {
  const b = e.target.closest('[data-mode]');
  if (!b || S.recording || S.scene?.running) return;
  if (b.dataset.mode === 'video' && !videoSupported()) { toast('这个浏览器不支持录像'); return; }
  shooter.stop();
  if (groupById[b.dataset.mode]) { useScene(b.dataset.mode); return; }
  if (S.scene) exitReference();
  S.capture = b.dataset.mode;
  renderModes(); fitCapture();
  toast(S.capture === 'video' ? '视频：按红色按钮开始录，再按一下停止' : posing() ? '照片：摆对了自动拍，也可以点画面拍' : '照片：点画面就拍');
};

const wantedFps = () => (S.capture === 'video' ? camset.fits().fps : 30);
/** Photo or video, another size or speed of the video, 全分辨率: the camera and the viewfinder follow. */
function fitCapture(chosen = true) {
  if (!S.camOn || S.recording) return;
  if (wantedFps() !== S.fps || (opensForStills(S.track) && S.still !== prefs.photo.full)) openLens({ facing: S.facing, deviceId: S.deviceId, zoom: S.zoom, chosen }); else { sizeOutput(); newCoach(); S.scene?.ready(chosen); }
}

// ---------- camera: the frame loop ----------
function loop() {
  if (!S.camOn) return;
  const v = $('video');
  if (v.readyState >= 2 && v.videoWidth) {
    S.rect = cropRect(v.videoWidth, v.videoHeight, S.shape.w, S.shape.h, S.digital);
    const t = performance.now();
    S.pile = S.scene?.frame(t, v) || null; // the frames put together so far, in place of the camera's
    if (!S.scene?.same) { S.vf.draw(S.pile || v, v.videoWidth, v.videoHeight, { rect: S.rect, mirror: keptMirrored(), ...tune.view() }); S.scene?.drawn(); aids.frame(t); }
    if (S.coaching && S.coach && S.detector && v.currentTime !== S.lastVideoTime) {
      S.lastVideoTime = v.currentTime;
      coachFrame(v);
    }
  }
  hands.frame(v, S.rect);
  const now = performance.now();
  shooter.frame(now);
  // the pose model needs the phone's full attention, so the thumbnails keep their first picture then
  if (now - S.thumbsAt > (S.coaching || sizeKept() ? 1e9 : 2500)) { S.thumbsAt = now; filters.refresh(); }
  S.plan?.frame(now, readSensors(S.facing));
  if (S.recording) $('rec-time').textContent = clock(S.rec.seconds);
  requestAnimationFrame(loop);
}
const clock = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function coachFrame(v) {
  const now = performance.now();
  const { landmarks, eyesOpen } = S.detector.detect(v, now);
  const people = landmarks.map((lm) => fromMediaPipe(cropLandmarks(lm, S.rect), S.out.w, S.out.h));
  const res = S.coach.update({ people, t: now, device: readSensors(S.facing), eyesOpen });
  drawOverlay($('overlay'), { vw: S.out.w, vh: S.out.h }, res, S.tpl, { mirroredPreview: mirrored() });
  if (res.mirrored !== S.thumbMirrored) {
    S.thumbMirrored = res.mirrored;
    $('cam-thumb').innerHTML = templateSvg(S.tpl, { mirrored: res.mirrored, colors: BONE, pad: 30 });
  }
  setScore(res.displayScore, res.pass);
  // after an automatic shot, wait until the pose is let go before shooting again
  if (!S.armed && res.phase !== 'hold' && res.phase !== 'captured') S.armed = true;
  const autoShot = res.capture && prefs.auto && S.armed && S.capture === 'photo' && !shooter.grabbing && !shooter.run && !hands.waiting;
  if (res.tip) setTip(res.tip.text, false);
  else if (res.phase === 'hold') setTip(S.armed || S.capture === 'video' ? '很好，保持住' : '拍好了，已保存。换个姿势再来', true);
  if (res.speak && (!res.capture || (autoShot && !silent()))) speak(res.speak);
  if (autoShot) { S.armed = false; shooter.shoot(); }
}

// ---------- buttons ----------
$('cam-close').onclick = () => { if (!S.scene?.back()) exitReference(); };
$('cam-thumb').onclick = () => { if (guided()) openEntry(refKey()); };
$('cam-prev').onclick = () => S.plan?.step(-1);
$('cam-next').onclick = () => S.plan?.step(1);
const focus = new TapFocus({
  stage: $('stage'), mark: $('focus-mark'), can: () => S.camOn && !tune.shown && !S.scene && canPoint(S.track), tap: () => S.capture === 'video', say: toast,
  aim: (at, lock) => pointAt(S.track, at && { x: S.rect.x + at.x * S.rect.w, y: S.rect.y + at.y * S.rect.h }, lock), // (a back camera: never mirrored)
});
// a tap on the picture takes the photo (2026-12-23 JOSHUA); video and scenes keep to the shutter, so a stray touch cannot stop them.
// With 调色 open the picture is for comparing and the 吸管.
tapStage($('stage'), () => {
  if (S.view !== 'camera') return;
  if (S.camFailed) enterCamera();
  else if (photoLive() && !tune.shown && !focus.held) { shooter.held = false; shooter.press(); }
});
/** A key as the shutter: the Android app's volume keys, the space bar at a computer, a button on a stick (Enter). Held it is 连拍, as on the screen. */
function shutterKey(down) {
  if (S.view !== 'camera' || document.querySelector('.sheet:not([hidden])')) return false;
  if (!down) { shooter.up(); $('shutter').click(); } else if (S.capture === 'photo') shooter.down();
  return true;
}
window.__paidaoShutter = shutterKey;
for (const n of ['keydown', 'keyup']) addEventListener(n, (e) => { if ((e.key === ' ' || e.key === 'Enter') && e.target === document.body && !e.repeat && shutterKey(n === 'keydown')) e.preventDefault(); });
$('cam-voice').onclick = (e) => { setVoice(!voiceOn()); prefs.voice = voiceOn(); savePrefs(); e.currentTarget.classList.toggle('off', !voiceOn()); toast(voiceOn() ? '语音提示已打开' : '语音提示已关闭'); };
const photoLive = () => S.camOn && S.view === 'camera' && S.capture === 'photo' && !S.scene && !S.recording;
/** The camera in use, as the shutter needs to know it. */
const camera = () => ({ track: S.track, pro: S.pro, front: mirrored(), recording: S.recording, scene: !!S.scene, video: $('video'), rect: S.rect, digital: S.digital, mm: knownMm(S.lenses, S.lens, S.zoom) });
const shooter = new Shooter({
  prefs, save: savePrefs, toast, live: photoLive, hands: () => hands,
  camera: () => S.track?.readyState === 'live' && camera(),
  look: () => ({ preset: S.preset, shot: tune.of(S.preset) }), meta: () => refMeta(S.plan?.photo()),
  out: (item) => stow(item, '照片'), fresh: (item) => refreshLast(item), single: modulesWait, done: (item) => { if (S.view === 'camera') photoTaken(item); },
  choose: async (id) => { if (S.view === 'camera') await stopCamera(); openKeep(id, S.view === 'camera' ? 'camera' : 'album'); },
});
// 快门 (声音 / 手势 / 笑容 / 自动): with a reference pose, 自动 is the coach's own shutter (prefs.auto)
const hands = new HandsFree({
  prefs, save: savePrefs, toast, posing, shoot: () => shooter.go(), live: () => photoLive() && !modulesOpen(), busy: () => shooter.grabbing || !!shooter.run,
  drive: () => !!(prefs.drive.timer || prefs.drive.every),
});
const pro = new ProPanel({ toast, reopen: () => S.camOn && !S.recording && (openLens({ facing: S.facing, deviceId: S.deviceId, zoom: S.zoom }), true) });
const scenes = new SceneMode({
  toast, speak, cam: pro.cam, lend: (on) => pro.lend(on), lens: useLens, prefs, save: savePrefs, view: () => $('view'), fit: () => { if (S.camOn) sizeOutput(); },
  turn: () => shotTurn(readHold()?.turn || 0, mirrored(), keptMirrored()), rate: () => videoRate({ ...prefs.video, fps: 30 }),
  photo: (pile, how) => shooter.pile({ ...camera(), pile, ...how }), video: (out, thumb, what) => saveVideo(out, thumb, what, refMeta()),
});
const aids = new Aids({ prefs, front: mirrored, finder: () => S.vf });
const camset = new CamSettings({ prefs, save: savePrefs, finder: () => S.vf, track: () => S.track, aids: () => aids.paint(), photo: () => { applyMirror(); shooter.missed = null; fitCapture(); }, video: fitCapture });
$('cam-flip').onclick = async () => {
  if (!S.camOn) return;
  if (S.scene) { toast('这个模式用后置摄像头'); return; }
  const ok = await openLens({ facing: S.facing === 'user' ? 'environment' : 'user', deviceId: null, zoom: 1 });
  if (!ok) { setTip('切换摄像头失败'); await openLens({ facing: S.facing, deviceId: null, zoom: 1 }); }
  else toast(S.facing === 'user' ? '前置摄像头' : '后置摄像头', 900);
};
$('shutter').onclick = () => {
  if (!S.camOn) return;
  if (S.scene) { tune.close(); S.scene.press(); }
  else if (S.capture === 'video') { if (S.recording) stopRecording(); else startRecording(); }
  else shooter.press();
};
$('cam-last').onclick = async () => {
  shooter.stop(); await shooter.kept();
  const it = await lastItem();
  if (!it) return leaveTo('album');
  await stopCamera();
  openViewer(it, 'camera');
};

// ---------- saved automatically ----------
/** Into the phone's gallery (in the apps) or its downloads. @returns {Promise<string>} what to say about it */
async function stow(item, what) {
  if (isNative) { // straight into the phone's gallery (DCIM/拍到)
    try { await addShot(item); return `${what}已存进手机相册`; } catch (e) { console.error(e); return `${what}已自动保存到相册（存进手机相册失败）`; }
  }
  if (prefs.autoDownload) { download(item.blob, item.name); return `${what}已自动保存到相册，并下载到手机`; }
  return `${what}已自动保存到相册`;
}
async function afterSave(item, what) { toast(await stow(item, what)); refreshLast(item); }

async function refreshLast(item) {
  item ||= await lastItem().catch(() => null);
  const b = $('cam-last');
  for (const u of S.lastUrl ? [S.lastUrl] : []) URL.revokeObjectURL(u);
  S.lastUrl = item?.thumb ? URL.createObjectURL(item.thumb) : null;
  b.style.backgroundImage = S.lastUrl ? `url(${S.lastUrl})` : '';
  b.classList.toggle('empty', !S.lastUrl);
  if (item) { b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
}

/** From a tap: the share sheet where there is one (iPhone: “存储图像/存储视频”), else a download. */
async function saveToPhone(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e?.name === 'AbortError') return; }
  }
  download(blob, name);
  toast('已下载');
}

// ---------- video ----------
async function startRecording() {
  if (S.recording || !videoSupported()) return;
  hush();
  S.rec = new Recorder();
  const set = camset.fits();
  try {
    const { withSound } = await S.rec.start($('view'), { audio: set.sound, fps: set.fps, rate: videoRate(set), ended: () => stopRecording(true) });
    if (!withSound && set.sound) toast('没有麦克风权限，录的视频没有声音');
  } catch (e) {
    console.error(e);
    toast('这个浏览器录不了像');
    S.rec = null;
    return;
  }
  S.recording = true;
  // held on its side now: the video is shown upright, however it is held later (a WebM cannot say so)
  if (S.rec.mime === 'video/mp4') S.rec.turn = shotTurn(readHold()?.turn || 0, mirrored(), keptMirrored());
  S.plan?.began(performance.now());
  S.recThumb = canvasBlob(smallView($('view'), S.rec.turn), 'image/jpeg', 0.8);
  shooter.lamp();
  $('camera').classList.add('recording');
  $('rec-time').hidden = false; $('rec-time').textContent = '00:00';
  renderModes();
}

/** @param {boolean} [broke] the recorder has given up by itself: what it has is kept, and it is said */
async function stopRecording(broke = false) {
  if (!S.recording) return;
  S.recording = false; S.writing++;
  const take = S.plan?.ended(performance.now()); // which shot of a film this clip is
  // the next take may begin while this one is still being written
  const rec = S.rec, thumb = S.recThumb;
  S.rec = null;
  $('camera').classList.remove('recording');
  $('rec-time').hidden = true;
  renderModes(); shooter.lamp();
  const meta = refMeta(take);
  try {
    const out = await rec.stop();
    fitCapture();
    if (!out && broke) toast('没录成：这台手机的录像停掉了');
    else await saveVideo(out, thumb, broke ? `录像中断了，录到的 ${clock(out.seconds)} ` : take ? `第 ${take.shot} 镜` : '视频', meta);
  } finally { S.writing--; }
}
async function saveVideo(out, thumb, what, meta) {
  if (!out) { toast('视频太短，没有保存'); return; }
  const ext = out.mime.includes('mp4') ? 'mp4' : 'webm';
  const item = { type: 'video', created: Date.now(), blob: out.blob, thumb: await thumb, mime: out.mime, name: `paidao-${stamp()}.${ext}`, ...meta, seconds: out.seconds };
  try {
    item.id = await addItem(item);
    await afterSave(item, what);
  } catch (e) {
    console.error(e);
    download(out.blob, item.name);
    toast('相册空间不够，视频已直接下载');
  }
}

// ---------- one photo or video ----------
const leavePhoto = (item, from) => { if (from === 'camera') { enterCamera(); refreshLast(); } else if (from === 'phone') backToPhone(); else openAlbum().then(() => item && document.querySelector(`#a-grid [data-id="${item.id}"]`)?.scrollIntoView({ block: 'nearest' })); }; // (turned to another one meanwhile)
const photoOpen = () => editorBusy() || makeoverBusy() || collageBusy() || batchBusy() || keepBusy() || phoneBusy() || modulesOpen();
initMakeover({ show, toast, saved: afterSave, closed: leavePhoto });
initModules({ toast, library: () => { renderLibrary(); leaveTo('gallery'); }, album: () => leaveTo('album'), ready: () => { if (S.recording) stopRecording(); S.capture = 'photo'; renderModes(); fitCapture(); }, leaveCamera: stopCamera, makeover: openMakeover });
initEditor({
  show, toast, canvasBlob, thumbOf,
  share: (item) => shareItem(item), shareName: isNative ? '分享' : '存到手机',
  saveFile: isNative ? shareFile || (downloadFile && ((blob, name) => downloadFile(blob, name).then(() => toast('已存到手机的「下载 / 拍到」文件夹', 3200), () => toast('没存成，再试一次')))) : saveToPhone,
  closed: leavePhoto, makeover: openMakeover, choose: (id) => openKeep(id, 'album', true), turn: (...a) => turnTo(...a), removed: (...a) => removeItem(...a),
});
const ready = (item) => shooter.ready(item);
const { openViewer, turnTo, shareItem, removeItem } = initViewer({ state: S, show, toast, clock, ready, camera: enterCamera, album: openAlbum, last: refreshLast, saveToPhone, choose: (id) => openKeep(id, 'album', true) });
initCollage({ show, toast, ready, saved: afterSave, done: (item) => openViewer(item, 'album'), back: () => openAlbum() });
initBatch({
  toast, ready, develop: (item, edit) => shooter.room.finish({ raw: item.raw, preset: item.preset, shot: edit }),
  redraw: async () => { refreshLast(); if (S.view === 'album') await openAlbum(); }, remove: (items) => removeItem(items, null, 'album'), importLook: openLooks, pinned: () => prefs.pinned,
});
initKeep({ show, toast, ready, remove: (...a) => removeItem(...a), closed: leavePhoto.bind(null, null) });
initBin({ show, toast });
initPhone({ show, toast, album: () => openAlbum(), open: (item) => openViewer(item, 'phone'), choose: (ids) => { showWholeAlbum(); openAlbum().then(() => chooseItems(ids)); } });

// ---------- album ----------
async function openAlbum() {
  stopPicking();
  const at = S.view === 'album' ? scrollY : S.albumAt || 0; // drawn again, or back from a photo: it stays where it was
  show('album');
  $('a-auto').checked = !!prefs.autoDownload;
  $('a-auto').closest('.switch').hidden = isNative;
  $('a-raw').checked = prefs.keepRaw !== false;
  $('a-raw').closest('.switch').hidden = !isNative && !prefs.autoDownload;
  paintBinRow();
  $('a-note').textContent = isNative
    ? `拍到的照片和视频会自动存进${galleryName}，这里也留一份，可以换滤镜。`
    : IOS
    ? 'iPhone 的浏览器不允许网页自动存进系统相册。拍到的都会自动存在这里，点开后按「存到手机」放进手机相册。'
    : '拍到的照片和视频都会自动存在这里（只在这台手机上）。';
  for (const u of S.urls) URL.revokeObjectURL(u);
  S.urls = [];
  const items = await listItems().catch(() => []);
  // photos of one scene lie on one card; when finding them takes a while (the first time, many photos) the album shows first
  const finding = seriesOf(items).catch((e) => { console.error(e); return []; });
  const series = await Promise.race([finding, new Promise((ok) => setTimeout(ok, 400, null))]);
  if (!series) finding.then((s) => { if (s.length && S.view === 'album' && !batchBusy() && !collageBusy()) openAlbum(); });
  $('a-empty').hidden = items.length > 0;
  drawAlbum($('a-grid'), items, { urls: S.urls, clock, open: async (id) => openViewer(await getItem(id), 'album'), shown: batchDrawn, series: series || [], openSeries: (id) => openKeep(id, 'album') });
  if (at) scrollTo(0, at);
  await phoneDrawn();
}
$('a-auto').onchange = (e) => {
  prefs.autoDownload = e.target.checked;
  savePrefs();
  $('a-raw').closest('.switch').hidden = !prefs.autoDownload;
  toast(prefs.autoDownload ? '拍完会自动下载到手机' : '只自动存在应用相册里');
};

$('a-raw').onchange = (e) => {
  prefs.keepRaw = e.target.checked;
  savePrefs();
  toast(prefs.keepRaw ? '留用的照片，会另存一份没加滤镜的原图' : '原图只留在应用相册里');
};
$('a-bin').onclick = openBin;

// ---------- start ----------
const app = nativeInfo();
$('ver').textContent = `v${VERSION}` + (app ? ` · App ${app.versionName}` : '');
// offer the Android app on Android phones that are not in it yet
if (!isNative && /Android/i.test(navigator.userAgent)) $('get-app').hidden = false;
initLibrary({ prefs, save: savePrefs, current: refKey, go: leaveTo, usePose, useGuide });
initImport({ toast, done: () => { showWholeAlbum(); phoneAway(); if (S.view === 'album') openAlbum(); refreshLast(); } });
if (!prefs.voice) setVoice(false);
$('cam-voice').classList.toggle('off', !voiceOn());
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { if (S.view === 'camera') await stopCamera(); return; }
  // back in the app: a waiting update goes in now (the camera reopens anyway)
  if (updates.ready && !working() && !photoOpen()) { location.reload(); return; }
  if (S.view === 'camera') enterCamera();
  updates.check();
});
enterCamera();

// ---------- updates ----------
/** Something is on its way into the album: not a moment to load the page again. */
const working = () => S.recording || S.writing > 0 || shooter.busy || !!S.scene?.running || importBusy();
// The dev server reloads the page when files change, but waits while this says busy.
window.__paidaoBusy = () => working() || photoOpen();
const updates = watchUpdates({ quiet: () => S.view !== 'camera' && !working() && !photoOpen(), toast });
setInterval(() => setBusy(working() || S.view === 'camera'), 1000);
// Android back button: step back through the app's own screens; false = leave the app.
window.__paidaoBack = () => {
  if (looksOpen()) { closeLooks(); return true; }
  if (hands.close() || camset.close() || (modulesOpen() && modulesBack()) || shooter.stop()) return true;
  if (S.view === 'camera') { if (tune.back() || modulesBack() || S.scene?.back()) return true; if (!guided()) return false; exitReference(); return true; }
  if (S.view === 'result') { $('r-back').click(); return true; }
  if (S.view === 'detail') { show('gallery'); return true; }
  if (keepBack() || phoneBack()) return true;
  if (S.view === 'bin') { if (!binBack()) openAlbum(); return true; }
  if (S.view === 'edit') return editorBack();
  if (S.view === 'make') return makeoverBack();
  if (collageBack() || batchBack()) return true;
  if (S.view === 'gallery' || S.view === 'album') { enterCamera(); return true; }
  return false;
};
// installable app (Android: 「安装应用」 / 添加到主屏幕) and offline start; the Android app has
// its own offline copy (PackStore), so no service worker there
if (!isNative && 'serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
bootHealthy();
