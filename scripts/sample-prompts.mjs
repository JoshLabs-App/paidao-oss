// Prompts for the AI-generated example photos shown with each pose template (web/samples/<id>.jpg).
// Generated with Cloudflare Workers AI (@cf/black-forest-labs/flux-2-klein-9b, 768x1024); these are
// illustrations of the pose and the colour preset, not photos of real people.
// Most photos were generated with the template's stick figure as a reference image, then kept only
// if the app's own detector + coach judges them as that pose (scripts/check-samples.cjs). For poses
// where a good photo still read slightly off, the template's angles were fitted to the photo, so the
// photo, the stick figure and live judging all use the same numbers.

export const STYLE = {
  clear: 'bright airy clean tones, soft natural daylight, crisp and fresh',
  cream: 'soft creamy pastel tones, warm low-contrast light, gentle and dreamy',
  film: 'analog film photo look, muted colours, slight fade and grain, gentle vignette',
  japan: 'Japanese airy style, slightly overexposed, pale pastel low-contrast colours',
  warm: 'golden hour sunlight, warm glowing tones, long soft shadows',
  hk: 'Hong Kong retro film look, rich contrast, warm saturated colours',
};

const W = 'a young East Asian woman';
const M = 'a young East Asian man';

export const PROMPTS = {
  pocket: [`${W} in a white t-shirt and jeans standing casually on a quiet tree-lined street, her right hand pushed deep into the front pocket of her jeans so only the wrist shows, right elbow bent and pointing outward away from her body, left arm hanging loose, weight on her right leg, left knee slightly bent and relaxed, head tilted slightly, looking at the camera`, 'full'],
  'hand-hip': [`${W} in a summer dress standing on a sunny terrace, left hand on her waist with the elbow out leaving a gap between arm and body, right arm hanging naturally, body turned slightly sideways, face toward the camera`, 'full'],
  'both-hips': [`${M} in a casual shirt and chinos standing confidently in a plaza, both hands on his hips with elbows out, feet shoulder-width apart, chin slightly raised, facing the camera`, 'full'],
  'cross-legs': [`${W} in slim trousers standing in front of a plain wall, her legs clearly crossed: the left leg crosses over in front of the right leg and the left foot is planted on the outside of the right foot, both hands held behind her back, head tilted to one side, relaxed smile`, 'full'],
  hair: [`${W} with long hair in a park, right hand raised touching the hair behind her right ear, head tilted to the right, other arm relaxed`, 'knee'],
  'arms-crossed': [`${M} in a jacket standing on a city street, arms crossed over his chest, body turned slightly sideways, face turned back toward the camera, confident`, 'knee'],
  'look-back': [`${W} walking away along a seaside path, body turned sideways mid-step, looking back over her shoulder at the camera, shoulders relaxed, arms swinging naturally, candid moment`, 'full'],
  walk: [`${M} walking across a crosswalk seen from the side, taking a big stride, arms swinging naturally front and back, eyes looking ahead, candid street photo`, 'full'],
  cheer: [`${W} on a hilltop, both arms raised high in a V shape, feet apart, chin up, laughing joyfully`, 'full'],
  wall: [`${W} leaning her back against a colourful wall, body sideways, right foot bent back and pressed flat against the wall with the knee forward, face turned toward the camera`, 'full'],
  shade: [`${W} standing on a beach with her body facing the camera, right hand raised flat against her forehead shading her eyes, only her face turned to the left looking into the distance, chin slightly up`, 'full'],
  's-curve': [`${W} in a fitted dress standing with her body turned one third to the side, left knee bent inward toward the right leg creating an S-shaped curve, left hand resting on her thigh, head tilted`, 'full'],
  peace: [`${W} on a street, right hand raised next to her face making a V peace sign, head tilted to the right, other arm down, cute smile`, 'knee'],
  shy: [`${W} in a sundress standing in a garden, head bowed looking down at her toes, hands loosely clasped in front of her, knees slightly turned inward, shy smile`, 'full'],
  'open-arms': [`${W} standing in a wide meadow, both arms stretched out horizontally to the sides as if embracing the view, feet apart, chin up, eyes closed`, 'full'],
  'knee-up': [`${W} on a street, playfully lifting her left knee high with the lower leg hanging, both arms stretched out to the sides for balance, laughing at the camera`, 'full'],
  'step-chin': [`${M} sitting on outdoor stone steps, photographed from directly in front at knee height, knees together and pointing straight at the camera, right elbow resting on his knee with his chin on his right hand, head leaning slightly right`, 'full'],
  'chair-cross': [`${W} sitting on the edge of a wooden chair in a cafe, photographed from directly in front with her knees pointing at the camera, her right leg crossed high over her left knee with the right foot dangling in the air, both hands resting lightly on her knee, body turned slightly, looking at the camera`, 'full'],
  'cross-sit': [`${W} sitting cross-legged on green grass, knees open to the sides, hands resting on her knees, back straight, head slightly tilted, relaxed`, 'full'],
  'hug-knees': [`${W} sitting on the floor by a window, knees pulled up to her chest, both arms wrapped around her knees, face turned toward the camera, calm and gentle`, 'full'],
  'side-sit': [`${W} in a dress sitting on a picnic blanket in a mermaid side-sit: both knees bent and folded together, both feet tucked beside her left hip, no legs stretched out, right hand propped on the ground behind her, body leaning slightly right, head tilted left`, 'full'],
  'sit-look-back': [`${W} sitting on a chair photographed exactly from the side, feet flat on the floor, hands resting on her lap, head turned back over her shoulder to look at the camera`, 'full'],
  'sit-stretch': [`${M} sitting on a wooden pier, photographed exactly from the side at ground level, both legs stretched straight out flat and parallel to the ground, both hands propped on the ground behind him, leaning back, looking at the camera`, 'full'],
  'selfie-tilt': [`close-up selfie of ${W}, phone held slightly above eye level, head tilted to the left, face turned slightly, chin tucked a little, soft smile, head and shoulders only, the phone is not visible`, 'half'],
  'selfie-chin': [`close-up selfie of ${W} sitting at a cafe table, right elbow on the table and her chin resting on her right hand, head leaning right, eyes looking at the camera, head and shoulders only`, 'half'],
  'face-frame': [`upper-body portrait of ${W} from the waist up, both hands gently placed on her cheeks framing her face, both elbows bent and visible down by her chest, shoulders square to the camera, sweet smile`, 'half'],
  profile: [`side profile portrait of ${M}, body and face turned to one side looking into the distance, chin slightly raised, head and shoulders only, outdoors`, 'half'],
  'pair-lean': [`a young East Asian couple standing side by side facing the camera, shoulders touching, each with the inner arm around the other's waist and the outer arm hanging down, heads tilted toward each other until they touch, smiling at the camera, not hugging, from head to knees`, 'knee'],
  'pair-back': [`two young East Asian friends standing back to back, their backs and shoulders touching, one body facing left and the other facing right, seen from the side, both with arms crossed over their chests, heads turned toward the camera, cool confident expressions`, 'full'],
  'pair-hands': [`a young East Asian couple standing face to face holding both hands with arms extended, looking at each other and laughing`, 'full'],
};

const FRAME = {
  full: 'full-body photo from head to shoes, the whole body in frame with space above the head and below the feet',
  knee: 'photo from head to knees',
  half: 'portrait photo',
};

export function samplePrompt(id, preset) {
  const [scene, shot] = PROMPTS[id];
  return `${FRAME[shot]} of ${scene}. ${STYLE[preset] || STYLE.clear}. Realistic photograph, natural skin, natural hands, vertical composition, no text, no watermark.`;
}
