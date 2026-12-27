// The histogram as the app draws it, over a photo in the editor and over the viewfinder.
const COLOURS = [['r', '#b8402e'], ['g', '#3f8f4a'], ['b', '#3a62b4']];

/** @param {HTMLCanvasElement} c 256 wide @param {{r:ArrayLike<number>, g:ArrayLike<number>, b:ArrayLike<number>}|null} hg core/lrextra.js histogramOf; null = empty */
export function drawHistogram(c, hg) {
  const g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  if (!hg) return;
  let max = 1;
  for (const [k] of COLOURS) for (let i = 2; i < 254; i++) max = Math.max(max, hg[k][i]);
  g.globalCompositeOperation = 'lighter';
  for (const [k, colour] of COLOURS) {
    g.fillStyle = colour;
    g.beginPath(); g.moveTo(0, c.height);
    for (let i = 0; i < 256; i++) g.lineTo(i, c.height - Math.min(1, hg[k][i] / max) * (c.height - 4));
    g.lineTo(255, c.height); g.fill();
  }
  g.globalCompositeOperation = 'source-over';
}
