// The phone's own camera in the Android app (NativeCamera.kt). A page inside an app may open a
// camera but not zoom it, so the telephoto lenses are out of its reach. The app opens the back
// camera that changes lenses by itself and sends the frames over as H.264; here they are
// decoded into an ordinary video track, so the rest of the app does not know the difference.
import { nativeCameras } from './native.js';
import { nativeProTrack, sensorPoint } from './core/nativepro.js';

const port = typeof window !== 'undefined' ? window.PaidaoCam : undefined;
const usable = !!port && typeof VideoDecoder === 'function' && typeof MediaStreamTrackGenerator === 'function'
  && typeof VideoFrame === 'function' && 'rotation' in VideoFrame.prototype;
const send = (m) => port.postMessage(JSON.stringify(m));

/** The back camera that changes lenses by itself ({id, lenses…}), or null. */
export const multiCamera = () => (usable && nativeCameras().find((c) => c.facing === 'environment' && c.lenses?.length > 1)) || null;

let gen = 0, live = null, closed = Promise.resolve(), onClosed = null;
if (usable) {
  port.onmessage = ({ data }) => {
    if (typeof data !== 'string') { live?.frame(data); return; }
    const m = JSON.parse(data);
    if (m.t === 'closed') { onClosed?.(); onClosed = null; }
    else if (m.gen === live?.gen) live.told(m);
  };
}
/** Resolves once the app has let go of the camera, so the page may open another one. */
export const nativeClosed = () => closed;

const PHOTO = 2; // in a binary message, where a frame says whether it is a key frame
let hard = true; // ask for the phone's own decoder: where that cannot be had, the browser refuses instead of taking its other one

/**
 * Open it. Rejects when it does not deliver a picture within 6 s ('permission': not allowed yet).
 * `pro` stands in for the track where the camera is set by hand (相机「专业」, core/nativepro.js). What an
 * app from before it does not have is missing: `still` (a photo at full size), `setTorch`, `point` (focus and
 * meter at a place of the picture, 0..1; null = by itself).
 * @param {{id:string, zoom?:number, fps?:number, still?:boolean}} want
 * @returns {Promise<{track:MediaStreamTrack, min:number, max:number, setZoom:(z:number)=>void, close:()=>void, pro:object, fps:number,
 *   still?:()=>Promise<Blob>, setTorch?:(on:boolean)=>void, point?:(at:{x:number,y:number}|null, lock?:boolean)=>void}>}
 */
export async function openNativeCamera({ id, zoom = 1, fps = 30, still = false }) {
  await closed;
  const me = { gen: ++gen };
  const photos = new Map(); // seq -> who waits for that photo
  const track = new MediaStreamTrackGenerator({ kind: 'video' });
  const writer = track.writable.getWriter();
  let decoder = null, info = null, waitKey = true, over = false, pro = null, seen = false;
  const close = () => {
    if (over) return;
    over = true;
    if (live === me) live = null;
    pro?.close();
    for (const p of photos.values()) p.no(new Error('camera closed'));
    photos.clear();
    track.stop();
    writer.abort().catch(() => {});
    if (decoder && decoder.state !== 'closed') decoder.close();
    // the app answers at once; the timer is for an app that cannot
    closed = new Promise((ok) => { onClosed = ok; setTimeout(ok, 1500); });
    send({ cmd: 'close' });
  };
  let seq = 0;
  const tell = (m) => { if (!over) send(m); };
  const photo = () => new Promise((ok, no) => { if (over || !info.still) { no(new Error('not opened for photos')); return; } photos.set(++seq, { ok, no }); send({ cmd: 'still', seq }); });
  const taken = (n) => { const p = photos.get(n); photos.delete(n); return p; };
  return new Promise((ok, no) => {
    const stop = (e) => { clearTimeout(timer); close(); no(e); };
    const timer = setTimeout(() => stop(new Error('no picture')), 6000);
    me.told = (m) => {
      if (m.t === 'opened') { info = m; pro = nativeProTrack(m.pro, send); }
      else if (m.t === 'now' || m.t === 'pro') pro?.told(m);
      else if (m.t === 'still') taken(m.seq)?.no(new Error(m.msg));
      else if (m.t === 'error') stop(new Error(m.msg)); // after the start: the track ends
    };
    const start = (key) => {
      decoder = new VideoDecoder({
        output: (f) => {
          seen = true;
          if (over) { f.close(); return; }
          writer.write(f).catch(() => f.close());
          clearTimeout(timer);
          const can = info.can || {};
          ok({
            track, min: info.min, max: info.max, setZoom: (z) => tell({ cmd: 'zoom', zoom: z }), close, pro, fps: can.fps || 30,
            ...(can.still ? { still: photo } : {}),
            ...(can.torch ? { setTorch: (on) => tell({ cmd: 'torch', on: !!on }) } : {}),
            ...(can.point ? { point: (at, lock = false) => tell({ cmd: 'point', ...(at ? { ...sensorPoint(at, info.rotation), lock } : {}) }) } : {}),
          });
        },
        error: (e) => { console.warn('camera decoder', e); if (!seen) hard = false; decoder = null; waitKey = true; if (!over) send({ cmd: 'key' }); },
      });
      decoder.configure({ codec: codecOf(key), optimizeForLatency: true, rotation: info.rotation, ...(hard ? { hardwareAcceleration: 'prefer-hardware' } : {}) });
    };
    me.frame = (buf) => {
      const head = new DataView(buf, 0, 16), key = head.getInt32(4) === 1;
      if (head.getInt32(4) === PHOTO) { if (head.getInt32(0) === me.gen) taken(head.getFloat64(8))?.ok(new Blob([new Uint8Array(buf, 16)], { type: 'image/jpeg' })); return; }
      if (over || head.getInt32(0) !== me.gen || !info) { if (key && !info) send({ cmd: 'key' }); return; }
      if (decoder?.decodeQueueSize > 6 && !key) { waitKey = true; send({ cmd: 'key' }); return; } // fell behind: skip ahead
      if (waitKey && !key) return;
      const data = new Uint8Array(buf, 16);
      if (!decoder) start(data);
      waitKey = false;
      decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: head.getFloat64(8), data }));
    };
    live = me;
    send({ cmd: 'open', gen: me.gen, id, zoom, fps, still });
  });
}

/** "avc1.PPCCLL" from the parameter set (NAL type 7) at the start of a key frame. */
function codecOf(d) {
  for (let i = 0; i + 6 < Math.min(d.length, 200); i++) {
    if (d[i] === 0 && d[i + 1] === 0 && d[i + 2] === 1 && (d[i + 3] & 31) === 7) return `avc1.${[...d.subarray(i + 4, i + 7)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  }
  return 'avc1.640032';
}
