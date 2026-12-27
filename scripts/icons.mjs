// Renders the app icons (web/icons/*.png) from web/icon.svg, the camera mark.
// Needs Chrome; Playwright is found like in the walks:  node scripts/icons.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';

const lib = await import(pathToFileURL(join(homedir(), 'bin/flow-test-lib.mjs')).href);
const { chromium } = await import(pathToFileURL(lib.findPlaywright()).href);
const mark = (await readFile(new URL('../web/icon.svg', import.meta.url), 'utf8')).match(/<g id="mark">.*<\/g>/s)[0];

// scale: 1 = as in icon.svg; smaller where the system crops the square to a circle
const page = (size, scale, bg = '#0d0d0c') => `<!doctype html><html><body style="margin:0;background:transparent">
<div style="width:${size}px;height:${size}px;background:${bg};display:grid;place-items:center;overflow:hidden">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size * scale}" height="${size * scale}">${mark}</svg></div></body></html>`;

const browser = await chromium.launch({ channel: 'chrome' });
const p = await browser.newPage();
const RES = '../android/app/src/main/res/';
const DENSITY = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const jobs = [
  ['../web/icons/icon-192.png', 192, 1], ['../web/icons/icon-512.png', 512, 1],
  ['../web/icons/maskable-512.png', 512, 0.92], ['../web/icons/apple-touch-icon.png', 180, 1],
  ['../ios/Paidao/Assets.xcassets/AppIcon.appiconset/icon-1024.png', 1024, 1],
];
// Android: legacy square icon (48dp) and the adaptive icon's transparent foreground (108dp,
// artwork inside the 66dp safe circle)
for (const [d, k] of Object.entries(DENSITY)) {
  jobs.push([`${RES}mipmap-${d}/ic_launcher.png`, 48 * k, 1]);
  jobs.push([`${RES}mipmap-${d}/ic_launcher_foreground.png`, 108 * k, 0.76, 'transparent']);
}
const { mkdir } = await import('node:fs/promises');
for (const [path, size, scale, bg] of jobs) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(page(size, scale, bg));
  const url = new URL(path, import.meta.url);
  await mkdir(new URL('.', url), { recursive: true });
  await writeFile(url, await p.screenshot({ clip: { x: 0, y: 0, width: size, height: size }, omitBackground: bg === 'transparent' }));
  console.log('wrote', path.replace(/^\.\.\//, ''));
}
await browser.close();
