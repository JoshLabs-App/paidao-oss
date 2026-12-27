// The walks click faster than a hand. A press within half a second of the shutter is taken for a slip
// (web/steady.js), so page.click waits that long after '#shutter' before it goes for another button.
const REST = 650;
export function likeAHand(page) {
  const click = page.click.bind(page);
  let shot = 0;
  page.click = async (sel, ...o) => {
    const left = shot + REST - Date.now();
    if (sel !== '#shutter' && left > 0) await page.waitForTimeout(left);
    await click(sel, ...o);
    if (sel === '#shutter') shot = Date.now();
  };
  return page;
}
