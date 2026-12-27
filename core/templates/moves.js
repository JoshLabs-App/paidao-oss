// 拍到 — 经典运镜: thirteen camera moves, each a template of its own. Tap one and shoot:
// a single take that stops by itself after its seconds, with one line on how to do it.
// The phone checks its angle, whether it is held straight and the seconds; whether the
// move itself was done well is not judged yet (second phase).
//
// Same rules as ./guides.js (scripts/check-guides.mjs): one move per template, every
// sentence at most 16 characters. `use` = when to reach for this move.
const one = (id, name, subject, use, shot) => ({
  id, name, subject, use,
  film: { name, ratio: '9:16', secs: shot.secs, shots: [{ name, ...shot }] },
});

export const CLASSICS = [
  one('mv-still', '定镜', 'person', '让画面里的东西自己动',
    { scale: 'medium', angle: 'eye', lens: '1', move: 'still', secs: 5, tip: '夹紧手肘，屏住呼吸不动' }),
  one('mv-push', '推近', 'person', '把人的注意力带到主角上',
    { scale: 'medium', angle: 'eye', lens: '1', move: 'push', secs: 4, tip: '小步往前走，越慢越好' }),
  one('mv-pull', '拉远', 'person', '从细节交代出整个环境',
    { scale: 'medium', angle: 'eye', lens: '1', move: 'pull', secs: 4, tip: '倒着小步走，先看好退路' }),
  one('mv-pan', '横摇', 'hill', '一眼装不下的大场面',
    { scale: 'wide', angle: 'eye', lens: '1', move: 'pan', secs: 5, tip: '脚不动，转腰从左到右' }),
  one('mv-tilt', '竖摇', 'house', '从脚下抬头，揭开高处',
    { scale: 'wide', angle: 'high45', lens: '1', move: 'tilt', secs: 4, tip: '手肘不动，从下到上慢抬' }),
  one('mv-slide', '横移', 'stand', '让前后景错开，有立体感',
    { scale: 'medium', angle: 'eye', lens: '1', move: 'slide', secs: 4, tip: '身体横着走，手机朝前' }),
  one('mv-follow', '跟拍', 'person', '带着观众和人一起走',
    { scale: 'medium', angle: 'eye', lens: '1', move: 'follow', secs: 5, tip: '跟在后面，和对方同速' }),
  one('mv-rise', '上升', 'box', '从近处的东西升到全景',
    { scale: 'medium', angle: 'eye', lens: '1', move: 'rise', secs: 4, tip: '从蹲着慢慢站起来' }),
  one('mv-drop', '下降', 'bowl', '从全景落到要看的东西',
    { scale: 'medium', angle: 'eye', lens: '1', move: 'drop', secs: 4, tip: '从站着慢慢蹲下去' }),
  one('mv-orbit', '环绕', 'person', '把主角从背景里拎出来',
    { scale: 'medium', angle: 'eye', lens: '1', move: 'orbit', secs: 5, tip: '绕着主角走，镜头一直对准' }),
  one('mv-reveal', '前景揭示', 'hill', '先挡住，再给人惊喜',
    { scale: 'wide', angle: 'eye', lens: '1', move: 'reveal', secs: 4, tip: '从遮挡物后面横移出来' }),
  one('mv-lowpush', '低角度前推', 'person', '贴着地面走，气势更足',
    { scale: 'wide', angle: 'low', lens: '0.5', move: 'push', secs: 4, tip: '手机贴近地面，慢慢往前推' }),
  one('mv-spin', '俯拍旋转', 'cup', '让桌上的东西转起来',
    { scale: 'medium', angle: 'top', lens: '1', move: 'spin', secs: 4, tip: '手机放平，像拧瓶盖慢慢转动' }),
];

export const classicById = Object.fromEntries(CLASSICS.map((c) => [c.id, c]));
