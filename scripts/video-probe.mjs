// 用途：视频修图两条检查（电脑上的 walk-video.mjs、真机上的 device-video.mjs）共用的「在页面里跑」的部分：造测试视频、看修图页画面、把一段视频回放量一遍。
// Shared by walk-video.mjs (headless Chrome) and device-video.mjs (the app on a real phone): the
// parts that run inside the page. Each function is sent to the page as text, so it may use nothing
// from outside itself.

/**
 * Records a test clip with the app's own recorder (so it is the kind of file the camera page makes)
 * and puts it into the album. The left half is grey; the right half says which part of the clip it
 * is (red until 2 s, green until 4 s, then blue); a white square runs along the bottom. With `tone`
 * a 440 Hz tone is its sound.
 * @param {{w?:number, h?:number, seconds?:number, tone?:boolean, name?:string}} [o]
 * @returns {Promise<{id:number, mime:string, size:number, seconds:number, name:string, toned:boolean}>}
 */
export async function makeClip({ w = 1280, h = 720, seconds = 6.3, tone = true, name = 'clip' } = {}) {
  const { addItem } = await import('./album.js'), { thumbOf } = await import('./files.js'), { Recorder } = await import('./recorder.js');
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'), t0 = performance.now();
  const frame = () => {
    const t = (performance.now() - t0) / 1000;
    g.fillStyle = '#808080'; g.fillRect(0, 0, w / 2, h);
    g.fillStyle = t < 2 ? '#c03030' : t < 4 ? '#30a040' : '#3040c0'; g.fillRect(w / 2, 0, w / 2, h);
    g.fillStyle = '#fff'; g.fillRect(w * 0.03 + (t * w * 0.14) % (w * 0.86), h * 0.78, h * 0.125, h * 0.125);
  };
  frame();
  const timer = setInterval(frame, 33);
  let ac = null, osc = null, sound = null;
  if (tone) {
    ac = new AudioContext();
    // a page nobody has touched yet may not make sound: ask, but do not wait for ever
    if (ac.state !== 'running') await Promise.race([ac.resume(), new Promise((r) => setTimeout(r, 800))]);
    osc = ac.createOscillator();
    const gain = ac.createGain(), dest = ac.createMediaStreamDestination();
    osc.frequency.value = 440; gain.gain.value = 0.2; osc.connect(gain); gain.connect(dest); osc.start();
    sound = dest.stream.getAudioTracks();
  }
  const toned = ac?.state === 'running', rec = new Recorder();
  await rec.start(c, { audio: false, sound });
  await new Promise((r) => setTimeout(r, seconds * 1000));
  const out = await rec.stop();
  clearInterval(timer); osc?.stop(); await ac?.close();
  const file = `${name}.${out.mime.includes('mp4') ? 'mp4' : 'webm'}`;
  const id = await addItem({ type: 'video', created: Date.now(), blob: out.blob, thumb: await thumbOf(c, w, h), mime: out.mime, name: file, seconds });
  return { id, mime: out.mime, size: out.blob.size, seconds, name: file, toned };
}

/** What the editor's picture shows: the grey of the left half, which part of the clip the right half says it is, and its size. */
export function look() {
  const c = document.querySelector('.ed-canvas'), t = document.createElement('canvas'); t.width = 2; t.height = 1;
  const g = t.getContext('2d', { willReadFrequently: true });
  g.drawImage(c, c.width * 0.2, c.height * 0.3, 1, 1, 0, 0, 1, 1); g.drawImage(c, c.width * 0.8, c.height * 0.3, 1, 1, 1, 0, 1, 1);
  const d = g.getImageData(0, 0, 2, 1).data, [r, gg, b] = [d[4], d[5], d[6]];
  return { grey: d[0], part: r > gg && r > b ? 'red' : gg > b ? 'green' : 'blue', size: `${c.width}x${c.height}` };
}

/** What the album holds of a video (`id`, or without one the newest video). */
export async function itemFacts(id) {
  const all = await (await import('./album.js')).listItems(), v = id ? all.find((x) => x.id === id) : all.find((x) => x.type === 'video');
  return v ? {
    id: v.id, seconds: v.seconds, edited: !!v.edited, stale: !!v.stale, blob: v.blob.size, raw: v.raw ? v.raw.size : 0, clip: v.clip ? v.clip.seconds : 0,
    trim: v.edit?.trim ? `${v.edit.trim.from}-${v.edit.trim.to}` : '', name: v.name, mime: v.mime, exposure: v.edit?.s?.Exposure2012 || 0,
    gallery: v.galleryUri || '', copies: (v.galleryUris || []).length,
  } : null;
}

/**
 * Plays the file of a video item (`id`, or the newest video) and measures it: how long and how
 * large it is, what its picture shows near the start and near the end, how loud its sound is
 * (0 = silent, -1 = no sound that can be read), and whether the file says its tracks' lengths right.
 */
export async function playedBack(id) {
  const all = await (await import('./album.js')).listItems(), v = id ? all.find((x) => x.id === id) : all.find((x) => x.type === 'video');
  const el = document.createElement('video'); el.muted = true; el.src = URL.createObjectURL(v.blob);
  const once = (n) => new Promise((ok) => { el.addEventListener(n, ok, { once: true }); setTimeout(ok, 4000); });
  await once('loadedmetadata');
  if (!Number.isFinite(el.duration)) { el.currentTime = 1e7; await once('seeked'); }
  const dur = el.duration, t = document.createElement('canvas'); t.width = 2; t.height = 1;
  const g = t.getContext('2d', { willReadFrequently: true });
  const at = async (s) => {
    el.currentTime = s; await once('seeked');
    g.drawImage(el, el.videoWidth * 0.2, el.videoHeight * 0.3, 1, 1, 0, 0, 1, 1); g.drawImage(el, el.videoWidth * 0.8, el.videoHeight * 0.3, 1, 1, 1, 0, 1, 1);
    const p = g.getImageData(0, 0, 2, 1).data;
    return { grey: p[0], part: p[4] > p[5] && p[4] > p[6] ? 'red' : p[5] > p[6] ? 'green' : 'blue' };
  };
  const a = await at(0.3), b = await at(dur - 0.3);
  let loud = 0;
  try {
    const ac = new AudioContext(), buf = await ac.decodeAudioData(await v.blob.arrayBuffer()), ch = buf.getChannelData(0);
    let sum = 0; for (let i = 0; i < ch.length; i++) sum += ch[i] * ch[i];
    loud = Math.sqrt(sum / ch.length); await ac.close();
  } catch { loud = -1; }
  URL.revokeObjectURL(el.src);
  // does the file itself say how long its tracks are (a phone's gallery reads that, core/mp4fix.js)? true = nothing to put right
  const lengths = v.mime !== 'video/mp4' || (await (await import('./core/mp4fix.js')).mp4WithLengths(v.blob)) === v.blob;
  return { dur, w: el.videoWidth, h: el.videoHeight, a, b, loud, kb: Math.round(v.blob.size / 1024), mime: v.mime, lengths };
}
