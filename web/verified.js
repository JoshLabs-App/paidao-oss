// Code that is loaded from a public CDN is checked against a SHA-256 written down here before
// it runs: the page and this code have the same powers (the camera, the phone's album), so a
// swapped file on the CDN must not be executed. Wrong bytes or no way to check = no code.

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** SHA-256 (hex) of some bytes. Needs crypto.subtle (https or localhost). */
export async function sha256Hex(bytes, subtle = globalThis.crypto?.subtle) {
  if (!subtle) throw new Error('cannot check the download: no crypto.subtle (open the app over https)');
  return hex(await subtle.digest('SHA-256', bytes));
}

/**
 * Downloads a file and returns its bytes only when it is exactly the file with the expected hash.
 * @param {string} url  @param {string} sha256 expected, lower-case hex
 */
export async function fetchVerifiedBytes(url, sha256, { fetchFn = globalThis.fetch.bind(globalThis), subtle } = {}) {
  const r = await fetchFn(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  const bytes = await r.arrayBuffer();
  const got = await sha256Hex(bytes, subtle);
  if (got !== sha256) throw new Error(`${url}: content does not match the expected SHA-256 (got ${got.slice(0, 12)}…), not running it`);
  return bytes;
}

/** Same, but handed back as a blob: address (what import() / script loading / WebAssembly fetch can use). */
export async function fetchVerifiedBlobUrl(url, sha256, type, opts) {
  return URL.createObjectURL(new Blob([await fetchVerifiedBytes(url, sha256, opts)], { type }));
}
