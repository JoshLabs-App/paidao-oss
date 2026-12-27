// What each AI 修图 template asks for. The phone sends only a template id (core/aiphoto.js has the
// names it shows). 自己写 (ownPrompt) is the one that takes the user's words, after worker/wish.js has read them.
const KEEP = 'This is a photo retouching job, not a new picture. Keep exactly the same people with the same faces, facial features, expressions, age, skin tone, body shape, hair, pose, clothes and hands. Keep the same framing, camera angle and position of everything unless told otherwise. Do not add text, borders or watermarks. The result must look like a real photograph with natural skin texture.';

export const PROMPTS = {
  enhance: 'Professionally retouch this photo: balance the exposure, open up dark shadows, recover bright areas, correct the white balance, remove noise and haze, make it crisp and clear with natural colours.',
  portrait: 'Make this look like it was taken with an 85 mm portrait lens at a wide aperture: the background softly out of focus, gentle bright light on the face, natural skin tones. Keep the overall brightness of the photo; do not darken it.',
  golden: 'Relight this photo as if taken in the golden hour before sunset: warm low sun, soft rim light on hair and shoulders, long soft shadows. Keep faces bright and clearly lit with natural skin tones; the warmth is gentle, not orange everywhere. Keep the place itself the same.',
  night: 'Restore this photo taken in low light: brighten it naturally, remove noise and colour blotches, keep lamps and signs from blowing out, keep the night mood.',
  clean: 'Remove distracting things from the background of this photo: passers-by, rubbish, cables, clutter and stray objects. Fill in the places with what would naturally be behind them. Leave the main subject untouched.',
  sky: 'Replace only the sky in this photo with a clear blue sky with a few soft white clouds, and match the light on the rest of the photo to it. If no sky can be seen, only make the light brighter and clearer.',
  studio: 'Replace the background of this photo with a plain seamless light grey photo studio backdrop with soft studio lighting on the subject. Keep the subject the same.',
  food: 'Retouch this photo like a food magazine: soft side light from a window, fresh appetising colours, crisp texture, clean table and softly blurred background. Keep the same dishes, the same portions and the same arrangement.',
  product: 'Turn this into a clean product photo for an online shop: the same object with exactly the same shape, colours, labels and lettering, on a plain white background with soft studio light and a gentle shadow under it.',
};
export const promptFor = (id) => (Object.hasOwn(PROMPTS, id) ? `${PROMPTS[id]} ${KEEP}` : null);

/** 自己写: `edit` is what worker/wish.js made of the user's sentence, never the sentence itself. */
export const ownPrompt = (edit) => `Edit this photo: ${edit} Do only that. Everything the request does not mention stays exactly as it is: the same people with the same faces, facial features, age, body shape and pose, the same framing and camera angle. People stay fully and modestly dressed. Do not add text, borders or watermarks. Unless another style is asked for, the result must look like a real photograph with natural skin texture.`;
