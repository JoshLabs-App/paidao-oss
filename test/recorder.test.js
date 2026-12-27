// Recording and handing over (web/recorder.js, web/native.js): what a recorder that gives up has is kept,
// and a video goes to the phone's gallery a part at a time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
// (the website has core/ inside web/: scripts/serve.mjs and the build put it there)
register(`data:text/javascript,${encodeURIComponent("export const resolve = (name, from, next) => next(name.startsWith('./core/') && /\\/web\\/[^/]*$/.test(from.parentURL || '') ? '.' + name : name, from);")}`);
const { Recorder } = await import('../web/recorder.js');

/** As much of the browser's recorder as is used here. `die()` = it ends by itself. */
class FakeMediaRecorder {
  static isTypeSupported = (t) => t.startsWith('video/webm');
  static made = [];
  constructor(stream, o) { this.mimeType = o.mimeType; this.state = 'inactive'; FakeMediaRecorder.made.push(this); }
  start() { this.state = 'recording'; }
  pause() { this.state = 'paused'; }
  resume() { this.state = 'recording'; }
  feed(text) { this.ondataavailable({ data: new Blob([text]) }); }
  stop() { if (this.state === 'inactive') throw new Error('InvalidStateError'); this.die('end'); }
  die(last = '') { this.state = 'inactive'; queueMicrotask(() => { if (last) this.feed(last); this.onstop(); }); }
}
const canvas = () => { const track = { stop() { track.stopped = true; } }; return { track, captureStream: () => ({ getTracks: () => [track], addTrack() {} }) }; };
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
globalThis.MediaRecorder = FakeMediaRecorder;

test('a recording is what came until 停止, and as long as it ran', async () => {
  const r = new Recorder(), c = canvas();
  assert.equal(r.seconds, 0, 'nothing yet');
  await r.start(c, { audio: false, ended: () => assert.fail('it was asked to stop') });
  const m = FakeMediaRecorder.made.at(-1);
  m.feed('one '); await pause(60);
  r.hold(); const held = r.seconds; await pause(60);
  assert.equal(r.seconds, held, 'a wait is not in the file'); r.go(); await pause(40);
  const out = await r.stop();
  assert.equal(await out.blob.text(), 'one end');
  assert.ok(out.seconds >= 0.09 && out.seconds < 0.16, `${out.seconds} s`);
  assert.ok(!r.broken && c.track.stopped);
  assert.equal(await r.stop(), null, 'there is nothing more to fetch');
});

test('a recorder that ends by itself says so, and what it has is there', async () => {
  let told = 0;
  const r = new Recorder(), c = canvas();
  await r.start(c, { audio: false, ended: () => { told++; } });
  const m = FakeMediaRecorder.made.at(-1);
  m.feed('one '); m.feed('two'); await pause(50); m.die(); await pause(60);
  assert.ok(told === 1 && r.broken);
  const long = r.seconds; await pause(30);
  assert.equal(r.seconds, long, 'the clock stands still');
  const out = await r.stop();
  assert.equal(await out.blob.text(), 'one two');
  assert.ok(out.seconds >= 0.04 && out.seconds < 0.1 && c.track.stopped, `${out.seconds} s`);
});

test('a recorder that gave nothing at all leaves nothing', async () => {
  const r = new Recorder();
  await r.start(canvas(), { audio: false });
  FakeMediaRecorder.made.at(-1).die(); await pause(5);
  assert.equal(await r.stop(), null);
});

test('a video goes to the phone whole and in order, and never all at once into memory', async () => {
  const files = {}; let open = '';
  globalThis.window = { PaidaoNative: { info: () => '{}', saveBegin: (name) => { open = name; files[name] = []; return 'id'; }, saveChunk: (id, b) => { files[open].push(Buffer.from(b, 'base64')); return true; }, saveEnd: () => 'content://1', saveAbort() {} } };
  const { saveToGallery } = await import('../web/native.js?hand-over');
  const bytes = new Uint8Array(15e6 + 7); for (let i = 0; i < bytes.length; i += 1) bytes[i] = (i * 31 + (i >> 9)) & 255;
  let most = 0;
  const seen = (blob) => { const cut = blob.slice.bind(blob), read = blob.arrayBuffer.bind(blob); blob.slice = (...a) => seen(cut(...a)); blob.arrayBuffer = () => { most = Math.max(most, blob.size); return read(); }; return blob; };
  assert.equal(await saveToGallery(seen(new Blob([bytes])), 'long.mp4', 'video/mp4'), 'content://1');
  assert.ok(Buffer.compare(Buffer.concat(files['long.mp4']), Buffer.from(bytes)) === 0, 'every byte');
  assert.ok(most <= 6.5e6, `${most} bytes at a time`);
  delete globalThis.window;
});
