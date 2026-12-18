// 生活与技能动作（纯数据 + 手里的工具）：每个动作几帧、身体蹲 / 站 / 坐、两只手放哪、拿什么。
// 手的位置写成 [参照点, dx, dy]：参照点是 layout 里的 sh 肩 / chest 胸 / waist 腰 / crotch 胯 / ankle 踝 / hy 头；
//   侧面 dx 往前为正；正面 dx 往这只手自己那一侧为正（负数就是伸到身体中线另一边）；null = 自然下垂。
// S / F 是侧面 / 正面每帧的 [主手, 副手]；ang / fang 是每帧工具朝向（弧度，0 朝前 / 朝主手外侧，-π/2 朝上）。
// 加一个动作：在 ACTS 里写一行，需要新工具时在 TOOLS 里加一种画法，再到 catalog.js 的 ACTION_POSES 里让技能指向它。
import { cel, limbPath } from './paint.js';

const UP = -Math.PI / 2, DN = Math.PI / 2;

export const ACTS = {
  sit: { n: 1, body: 'sit', S: [[['crotch', 3.3, -0.4], ['crotch', 2.8, -0.4]]], F: [[['crotch', 1.55, 0.1], ['crotch', 1.55, 0.1]]] },
  gather: { n: 2, body: 'squat', lean: [0.3], S: [[['ankle', 3.9, -0.7], ['crotch', 3.3, -0.9]], [['ankle', 3.9, -2.4], ['crotch', 3.3, -0.9]]], F: [[['ankle', 1.0, -0.8], ['ankle', 1.0, -2.5]], [['ankle', 1.0, -2.5], ['ankle', 1.0, -0.8]]] },
  sickle: { n: 2, body: 'squat', lean: [0.25, 0.32], tool: 'sickle', ang: [UP + 0.3, 0.5], fang: [-1.2, 2.4],
    S: [[['ankle', 2.6, -3.4], ['ankle', 4.0, -2.0]], [['ankle', 4.4, -1.0], ['ankle', 4.0, -2.2]]], F: [[['ankle', 2.4, -3.4], ['ankle', 0.4, -2.2]], [['ankle', 0.2, -1.2], ['ankle', 0.4, -2.4]]] },
  chop: { n: 2, lean: [-0.08, 0.22], bob: [0, 0.25], tool: 'axe', ang: [-2.3, 0.7], fang: [-1.9, 1.6],
    S: [[['sh', 0.8, -5.4], ['sh', 0.4, -4.6]], [['waist', 4.4, 0.4], ['waist', 3.6, 0.1]]], F: [[['sh', 1.0, -6.2], ['sh', 0.2, -6.0]], [['waist', 1.0, 1.4], ['waist', 0.2, 0.9]]] },
  fish: { n: 4, lean: [-0.06, 0.1, 0.04, 0.04], tool: 'rod', ang: [-2.1, -0.5, -0.6, -0.6], fang: [-1.9, -0.9, -0.75, -0.75],
    S: [[['sh', -0.6, -3.2], ['chest', 0.6, 0]], [['chest', 2.8, -1.0], ['waist', 2.2, 0.3]], [['waist', 3.0, -0.6], ['waist', 2.2, 0.3]]], F: [[['sh', 1.6, -3.0], ['waist', 0.6, 0.4]], [['chest', 1.6, 0], ['waist', 0.4, 0.4]], [['waist', 1.4, -0.4], ['waist', 0.4, 0.4]]] },
  stir: { n: 2, lean: [0.08], tool: 'ladle', ang: [1.4, 1.2], fang: [1.75, 1.5],
    S: [[['waist', 3.8, -0.4], ['waist', 3.6, 0.6]], [['waist', 4.6, 0.3], ['waist', 3.6, 0.6]]], F: [[['waist', 0.9, -0.3], ['waist', 1.4, 0.5]], [['waist', 1.9, 0.1], ['waist', 1.4, 0.5]]] },
  weave: { n: 2, lean: [0.06], tool: 'shuttle', ang: [0, 0], fang: [0, 0],
    S: [[['chest', 4.0, 0.8], ['chest', 3.4, 1.8]], [['chest', 3.5, 1.7], ['chest', 4.1, 0.9]]], F: [[['chest', 2.0, 1.0], ['chest', 0.2, 1.3]], [['chest', -0.6, 1.2], ['chest', 1.8, 1.0]]] },
  saw: { n: 2, lean: [0.15], tool: 'saw', ang: [0.35, 0.35], fang: [1.9, 1.9],
    S: [[['waist', 2.4, -0.4], ['waist', 4.2, 0.8]], [['waist', 4.8, 0.2], ['waist', 4.2, 0.8]]], F: [[['waist', 1.6, -0.6], ['waist', 1.2, 0.6]], [['waist', 1.6, 0.8], ['waist', 1.2, 0.6]]] },
  craft: { n: 2, lean: [0.02, 0.12], bob: [0, 0.15], tool: 'hammer', ang: [-1.9, 0.1], fang: [-1.5, 1.0],
    S: [[['sh', 2.7, -2.3], ['waist', 3.9, 0.1]], [['waist', 4.3, 0.4], ['waist', 3.9, 0.1]]], F: [[['sh', 2.5, -2.1], ['waist', 1.3, 0.2]], [['waist', 1.7, 0.4], ['waist', 1.3, 0.2]]] },
  hoe: { n: 2, lean: [-0.04, 0.2], bob: [0, 0.2], tool: 'hoe', ang: [-2.2, 1.15], fang: [-1.75, 1.5],
    S: [[['sh', 1.2, -4.2], ['chest', 1.6, -0.2]], [['waist', 3.6, 1.2], ['waist', 2.4, 0.2]]], F: [[['sh', 1.0, -6.0], ['chest', 0.2, -0.4]], [['waist', 0.8, 1.6], ['waist', 0.2, 0.4]]] },
  mortar: { n: 2, lean: [0.1], tool: 'pestle', ang: [1.35, 1.6], fang: [1.4, 1.7],
    S: [[['waist', 3.0, -1.0], ['waist', 3.2, 0.6]], [['waist', 3.5, -0.3], ['waist', 3.2, 0.6]]], F: [[['waist', 0.5, -0.9], ['waist', 0.8, 0.5]], [['waist', 1.0, -0.3], ['waist', 0.8, 0.5]]] },
  read: { n: 2, lean: [0.05], bob: [0, 0.05], tool: 'book', ang: [0, -0.1], fang: [0, 0],
    S: [[['chest', 3.2, 0.6], ['chest', 2.7, 0.8]], [['chest', 3.2, 0.4], ['chest', 2.7, 0.8]]], F: [[['chest', 0.9, 0.8], ['chest', 0.9, 0.8]], [['chest', 0.7, 0.7], ['chest', 0.9, 0.8]]] },
  pour: { n: 2, tool: 'jug', ang: [0, -0.7], fang: [0, -0.6],
    S: [[['chest', 3.4, 0.2], ['waist', 3.6, 0.2]], [['chest', 3.8, -0.6], ['waist', 3.6, 0.2]]], F: [[['chest', 1.6, 0.4], ['waist', 0.8, 0.4]], [['chest', 1.2, -0.2], ['waist', 0.8, 0.4]]] },
  play: { n: 2, tool: 'lute', ang: [-0.5, -0.5], fang: [3.5, 3.5],
    S: [[['waist', 2.4, -0.5], ['chest', 4.2, -1.4]], [['waist', 2.6, 0.2], ['chest', 4.2, -1.4]]], F: [[['waist', 0.8, -0.3], ['chest', 2.4, -1.0]], [['waist', 1.0, 0.3], ['chest', 2.4, -1.0]]] },
  throw: { n: 2, lean: [-0.1, 0.18], tool: 'orb', ang: [0, 0], fang: [0, 0],
    S: [[['sh', -1.6, -2.4], ['chest', 2.6, 0]], [['sh', 4.4, -0.6], ['waist', 1.0, 0.8]]], F: [[['sh', 2.4, -2.8], ['chest', 1.2, 0.4]], [['chest', 1.0, -1.6], null]] },
  ring: { n: 2, tool: 'bell', ang: [0, 0.35], fang: [0, 0.35],
    S: [[['sh', 3.4, -4.8], null], [['sh', 4.0, -4.2], null]], F: [[['sh', 2.8, -4.4], null], [['sh', 3.0, -3.8], null]] },
  drink: { n: 2, tool: 'cup', ang: [-0.5, 0], fang: [0, 0],
    S: [[['hy', 1.9, 1.9], null], [['chest', 2.4, 0.6], ['waist', 2.2, 0.2]]], F: [[['hy', 0.9, 2.3], ['waist', 0.8, 0.2]], [['chest', 1.2, 0.8], ['waist', 0.8, 0.2]]] },
  offer: { n: 1, lean: [0.06], tool: 'cup', ang: [0], fang: [0], S: [[['chest', 4.6, 0.4], null]], F: [[['chest', 1.4, 1.6], null]] },
  talk: { n: 2, S: [[['chest', 3.2, -1.2], null], [['chest', 3.6, 0.2], null]], F: [[['chest', 2.6, -0.8], null], [['chest', 2.2, 0.4], ['waist', 1.6, 0]]] },
  pray: { n: 1, lean: [0.04], S: [[['chest', 2.1, 0.2], ['chest', 2.0, 0.3]]], F: [[['chest', 0.25, 0.4], ['chest', 0.25, 0.4]]] },
  raise: { n: 2, lean: [-0.06], bob: [0, -0.15], tool: 'lantern', ang: [0, 0], fang: [0, 0],
    S: [[['sh', 1.6, -5.0], ['sh', 1.2, -4.8]], [['sh', 2.2, -5.5], ['sh', 1.8, -5.3]]], F: [[['sh', 1.1, -6.2], ['sh', 1.1, -6.2]], [['sh', 0.9, -6.4], ['sh', 0.9, -6.4]]] },
  slash: { n: 2, lean: [-0.08, 0.22], bob: [0, 0.2], tool: 'sword', ang: [-2.2, 0.35], fang: [-1.7, 1.2],
    S: [[['sh', -0.4, -4.4], ['chest', 2.0, 0.4]], [['waist', 4.6, 0], ['waist', 1.2, 0.6]]], F: [[['sh', 2.2, -4.0], ['chest', 1.0, 0.4]], [['waist', -0.8, 0.8], null]] },
  cast: { n: 2, lean: [0.06, 0.12], tool: 'orb', ang: [0, 0], fang: [0, 0],
    S: [[['chest', 3.6, -0.4], ['chest', 3.3, 0.3]], [['chest', 4.6, -0.6], ['chest', 4.2, 0.1]]], F: [[['chest', 0.9, -0.2], ['chest', 0.9, 0.2]], [['chest', 0.6, -0.6], ['chest', 0.6, -0.2]]] },
  guard: { n: 1, lean: [-0.04], S: [[['chest', 2.6, -1.6], ['chest', 2.9, -0.5]]], F: [[['chest', 0.3, -1.4], ['chest', 0.3, -0.6]]] },
  // ---- 驱影（docs/design/combat-life.md）：手里的家伙（look.weapon：斧 / 镰 / 竿）就是武器，tool: 'weapon' 按外观换画法 ----
  // 战斗待机：微微下蹲、身子前探，双手把家伙斜举在胸前
  ready: { n: 2, lean: [0.08, 0.1], bob: [0.5, 0.75], tool: 'weapon', ang: [-0.95, -0.85], fang: [-1.25, -1.15],
    S: [[['chest', 3.0, 0.7], ['chest', 2.0, 1.4]], [['chest', 3.1, 0.95], ['chest', 2.1, 1.6]]], F: [[['chest', 1.6, 1.1], ['chest', -0.4, 1.6]], [['chest', 1.6, 1.3], ['chest', -0.4, 1.8]]] },
  // 蓄力：身子后仰、重心压低，家伙高举过头往后拉满（微微发抖）
  charge: { n: 2, lean: [-0.13, -0.16], bob: [0.9, 1.1], tool: 'weapon', ang: [-2.45, -2.55], fang: [-2.0, -2.1],
    S: [[['sh', -0.9, -4.5], ['sh', 0.1, -4.0]], [['sh', -1.1, -4.7], ['sh', -0.1, -4.2]]], F: [[['sh', 1.3, -5.0], ['sh', -0.5, -4.7]], [['sh', 1.2, -5.2], ['sh', -0.6, -4.9]]] },
  // 重击落下：整个人扑出去，家伙砸到脚前的地上
  smash: { n: 2, lean: [0.2, 0.34], bob: [0.6, 1.7], tool: 'weapon', ang: [-0.4, 0.95], fang: [-0.3, 1.45],
    S: [[['chest', 4.4, -1.2], ['chest', 3.4, -0.4]], [['waist', 4.9, 1.2], ['waist', 3.8, 0.6]]], F: [[['chest', 1.4, -0.6], ['chest', 0.2, -0.2]], [['waist', 1.0, 1.6], ['waist', 0.0, 1.2]]] },
  // 举起防御：家伙横在脸前当盾；第二帧被震得往后一仰
  block: { n: 2, lean: [-0.02, -0.14], bob: [0.4, 0.2], tool: 'weapon', ang: [-1.45, -1.7], fang: [-0.1, -0.25],
    S: [[['chest', 2.9, -2.2], ['chest', 2.6, -0.4]], [['chest', 2.2, -2.5], ['chest', 2.0, -0.7]]], F: [[['chest', 1.8, -2.0], ['chest', 1.6, -2.1]], [['chest', 1.6, -2.4], ['chest', 1.4, -2.5]]] },
  // 反击预备：沉腰站定，家伙收在身侧、刃口朝前，另一只手护在胸前
  counter: { n: 2, lean: [0.04, 0.06], bob: [1.3, 1.45], tool: 'weapon', ang: [-0.25, -0.2], fang: [0.35, 0.4],
    S: [[['waist', 0.6, -0.2], ['chest', 2.6, -0.8]], [['waist', 0.5, -0.1], ['chest', 2.7, -0.7]]], F: [[['waist', 1.9, -0.3], ['chest', 0.6, -0.6]], [['waist', 1.9, -0.2], ['chest', 0.6, -0.5]]] },
  // 回刺：一步踏出，家伙笔直刺向前方
  riposte: { n: 2, lean: [0.18, 0.28], bob: [0.8, 0.5], tool: 'weapon', ang: [-0.1, 0.0], fang: [0.1, 0.0],
    S: [[['chest', 4.2, -0.3], ['chest', 2.8, 0.4]], [['chest', 5.3, -0.1], ['chest', 3.6, 0.3]]], F: [[['chest', 2.2, -0.2], ['chest', 0.4, 0.4]], [['chest', 2.8, 0.0], ['chest', 0.8, 0.5]]] },
  // 闪避翻滚：抱膝缩成一团往外滚
  dodge: { n: 2, body: 'squat', lean: [0.4, 0.55], bob: [4.2, 5.0], S: [[['crotch', 3.2, -0.8], ['crotch', 2.8, -0.6]], [['crotch', 2.8, -0.4], ['crotch', 2.4, -0.2]]], F: [[['crotch', 1.4, -0.6], ['crotch', 1.4, -0.6]], [['crotch', 1.1, -0.3], ['crotch', 1.1, -0.3]]] },
  // 受击后仰：上身被打得往后一折，两手甩开
  hit: { n: 1, lean: [-0.24], bob: [0.4], S: [[['sh', -1.4, -0.6], ['sh', 1.6, -0.2]]], F: [[['sh', 2.6, -1.4], ['sh', 2.6, -1.4]]] },
  // 昏倒：手脚松下来（objects.js 把这一帧放倒在地上、头顶转星星）
  faint: { n: 1, bob: [0.2], S: [[['waist', 0.8, 2.2], ['waist', -0.4, 2.2]]], F: [[['waist', 0.6, 2.4], ['waist', 0.6, 2.4]]] },
  // 旋风（战斗第二阶段）：四向抡转，家伙横扫一圈（frame 循环就是转）
  spin: { n: 4, lean: [0.12, 0.18, 0.12, 0.18], bob: [0.8, 1.4, 0.8, 1.4], tool: 'weapon', ang: [-2.2, -0.4, 1.4, 3.0], fang: [-1.8, 0.2, 1.8, 3.2],
    S: [[['sh', -0.6, -3.8], ['chest', 2.0, 0.2]], [['chest', 4.6, -0.6], ['waist', 1.4, 0.6]], [['waist', 4.2, 1.0], ['chest', 1.6, 0.4]], [['sh', -1.2, -2.8], ['chest', 2.2, 0.2]]],
    F: [[['sh', 2.4, -4.0], ['chest', 0.4, 0.4]], [['chest', 2.6, -0.2], null], [['waist', -1.0, 1.0], ['chest', 0.6, 0.4]], [['sh', 1.6, -3.2], ['chest', 0.8, 0.2]]] },
  // 倒地 / 站不稳（被重击或旋风打趴）：趴在地上，和昏倒的差别是不起星星、会很快爬起来
  down: { n: 1, body: 'squat', lean: [0.55], bob: [0.1], S: [[['waist', 4.2, 1.6], ['waist', 3.6, 1.8]]], F: [[['waist', 0.2, 2.2], ['waist', 0.2, 2.2]]] },
  sew: { n: 2, lean: [0.06], tool: 'needle', ang: [UP, UP], fang: [UP, UP],
    S: [[['chest', 3.0, 0.9], ['chest', 3.3, 1.1]], [['chest', 2.6, -1.4], ['chest', 3.3, 1.1]]], F: [[['chest', 0.8, 0.8], ['chest', 0.6, 1.0]], [['chest', 1.7, -0.8], ['chest', 0.6, 1.0]]] },
};

// ---------------------------------------------------------------- 工具
const WOOD = '#8a5a34', STEEL = '#9aa1ad';
const at = (p, a, d) => [p[0] + Math.cos(a) * d, p[1] + Math.sin(a) * d];
const stick = (g, a, b, w, hex = WOOD) => cel(g, limbPath([a, b], [w, w]), hex, { sh: 0.15, line: 0.08 });
const poly = (pts) => (g) => { g.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) g.lineTo(p[0], p[1]); g.closePath(); };
const oval = (x, y, rx, ry, r = 0) => (g) => g.ellipse(x, y, rx, ry, r, 0, Math.PI * 2);
const line = (g, pts, w, hex) => { g.strokeStyle = hex; g.lineWidth = w; g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) g.lineTo(p[0], p[1]); g.stroke(); };

/**
 * 敲砍类工具的几何（纯函数，测试用它检查朝向）：h 握手处、a 柄的朝向。动作里 a 随帧增大 = 顺时针挥下去，
 * 所以刃朝挥动的前方 fwd = a + 90°，头在柄的远端；返回 { end 柄端, tail 柄尾, head 头的多边形, edge 刃口两个端点, fwd }。
 * 手在身体另一侧（镜像）的画法见 drawTool：整个工具水平翻过来画，这里永远是不翻的
 */
const STRIKERS = {
  axe: { len: 4.8, back: 1.0, size: 2.0, t: 1.1, t2: 2.4 },
  hoe: { len: 5.2, back: 1.6, size: 1.8, t: 0.8, t2: 1.2 },
  sickle: { len: 1.3, back: 0.4, size: 1.9, t: 0.9, t2: 0.4 },
};
export function strikerGeo(kind, h, a) {
  const K = STRIKERS[kind], fwd = a + DN, end = at(h, a, K.len);
  const far = (d) => at(at(end, a, d), fwd, K.size);
  const head = [at(end, a, K.t / 2), far(K.t2 / 2), far(-K.t2 / 2), at(end, a, -K.t / 2)];
  return { end, tail: at(h, a, -K.back), head, edge: [head[1], head[2]], fwd };
}
export const STRIKER_KINDS = Object.keys(STRIKERS);

/** 工具画法：h 主手、o 副手、a 朝向、f 帧、L 身体布局（都是不翻转的朝向，翻转由 drawTool 处理） */
const TOOLS = {
  axe(g, { h, a }) {
    const G = strikerGeo('axe', h, a);
    stick(g, G.tail, G.end, 0.24);
    cel(g, poly(G.head), STEEL, { sh: 0.25, hi: 0.15, line: 0.1 });
    line(g, G.edge, 0.2, '#e8edf3'); // 刃口一道亮边
  },
  hammer(g, { h, a }) { const e = at(h, a, 2.6), n = a + DN; stick(g, at(h, a, -0.5), e, 0.22); cel(g, poly([at(at(e, n, 1.0), a, 0.6), at(at(e, n, 1.0), a, -0.6), at(at(e, n, -1.0), a, -0.6), at(at(e, n, -1.0), a, 0.6)]), STEEL, { sh: 0.25, hi: 0.12, line: 0.1 }); },
  sickle(g, { h, a }) {
    const G = strikerGeo('sickle', h, a), e = G.end, n = G.fwd; stick(g, G.tail, e, 0.22);
    cel(g, (p) => { const t = at(at(e, a, 0.9), n, 1.9); const c1 = at(at(e, a, 2.2), n, 0.5), c2 = at(at(e, a, 1.4), n, 0.6); p.moveTo(e[0], e[1]); p.quadraticCurveTo(c1[0], c1[1], t[0], t[1]); p.quadraticCurveTo(c2[0], c2[1], at(e, n, 0.3)[0], at(e, n, 0.3)[1]); p.closePath(); }, STEEL, { sh: 0.2, hi: 0.2, line: 0.08 });
  },
  sword(g, { h, a }) {
    const n = a + DN, base = at(h, a, 0.5), tip = at(h, a, 6.2);
    stick(g, at(h, a, -0.9), base, 0.2, '#5a3a22');
    cel(g, poly([at(base, n, 0.9), at(base, n, -0.9), at(at(base, n, -0.9), a, 0.35), at(at(base, n, 0.9), a, 0.35)]), '#d9a441', { sh: 0.2, line: 0.08 }); // 护手
    cel(g, poly([at(at(base, a, 0.35), n, 0.38), tip, at(at(base, a, 0.35), n, -0.38)]), '#dfe5ee', { sh: 0.25, hi: 0.15, line: 0.08 });
  },
  rod(g, { h, a, f, L }) {
    const tip = at(h, a, 7.4); line(g, [at(h, a, -1.2), tip], 0.26, '#6b4a2e');
    if (f < 2) return;
    const b = [tip[0] + (L.side ? 2.2 : 1.2), L.ankle - 0.5 + (f === 3 ? 0.35 : 0)];
    g.strokeStyle = 'rgba(240,240,240,0.85)'; g.lineWidth = 0.1; g.beginPath(); g.moveTo(tip[0], tip[1]); g.quadraticCurveTo(b[0], tip[1] + 2, b[0], b[1]); g.stroke();
    cel(g, oval(b[0], b[1], 0.42, 0.42), '#e0483e', { sh: 0.2, hi: 0.2, line: 0.08 });
    if (f === 3) line(g, [[b[0] - 1.1, b[1] + 0.5], [b[0] + 1.1, b[1] + 0.5]], 0.12, 'rgba(180,220,255,0.9)');
  },
  ladle(g, { h, a }) { const e = at(h, a, 3.0); stick(g, at(h, a, -0.6), e, 0.17, '#a07040'); cel(g, oval(...at(e, a, 0.4), 0.65, 0.42), STEEL, { sh: 0.3, hi: 0.15, line: 0.08 }); },
  shuttle(g, { h, o }) { line(g, [h, o], 0.1, '#e8d7b0'); cel(g, oval(h[0], h[1], 1.15, 0.38), '#c9a46a', { sh: 0.3, hi: 0.15, line: 0.08 }); },
  saw(g, { h, a }) {
    const n = a + DN; // 齿朝下 cel(g, oval(h[0], h[1], 0.5, 0.6, a), WOOD, { sh: 0.2, line: 0.08 });
    cel(g, poly([at(h, n, -0.25), at(at(h, a, 5.0), n, -0.25), at(at(h, a, 5.0), n, 0.35), at(at(h, a, 0.4), n, 0.75)]), STEEL, { sh: 0.2, hi: 0.15, line: 0.08 });
  },
  hoe(g, { h, a }) { const G = strikerGeo('hoe', h, a); stick(g, G.tail, G.end, 0.22); cel(g, poly(G.head), STEEL, { sh: 0.25, hi: 0.12, line: 0.1 }); line(g, G.edge, 0.18, '#e8edf3'); },
  pestle(g, { h, a, o }) {
    cel(g, (p) => { p.moveTo(o[0] - 1.4, o[1] - 0.3); p.lineTo(o[0] + 1.4, o[1] - 0.3); p.quadraticCurveTo(o[0] + 1.3, o[1] + 1.4, o[0], o[1] + 1.4); p.quadraticCurveTo(o[0] - 1.3, o[1] + 1.4, o[0] - 1.4, o[1] - 0.3); p.closePath(); }, '#b8b0a4', { sh: 0.35, hi: 0.12, line: 0.1 });
    stick(g, at(h, a, -0.3), at(h, a, 2.0), 0.3, '#ddd5c6');
  },
  book(g, { h, o, a, L }) {
    const m = [(h[0] + o[0]) / 2, (h[1] + o[1]) / 2 - 0.4];
    if (L.side) { cel(g, poly([at(at(m, a, 0.9), a - DN, 1.3), at(at(m, a, -0.9), a - DN, 1.3), at(m, a, -0.9), at(m, a, 0.9)]), '#7a3e3e', { sh: 0.2, line: 0.08 }); return; }
    cel(g, poly([[m[0], m[1] + 0.3], [m[0] - 1.6, m[1] - 0.1], [m[0] - 1.6, m[1] - 1.9], [m[0], m[1] - 1.5]]), '#f4efe4', { sh: 0.3, line: 0.08, lineColor: '#7a3e3e' });
    cel(g, poly([[m[0], m[1] + 0.3], [m[0] + 1.6, m[1] - 0.1], [m[0] + 1.6, m[1] - 1.9], [m[0], m[1] - 1.5]]), '#f4efe4', { sh: 0.15, line: 0.08, lineColor: '#7a3e3e' });
  },
  jug(g, { h, a, o }) {
    cel(g, poly([[o[0] - 0.5, o[1] - 0.9], [o[0] + 0.5, o[1] - 0.9], [o[0] + 0.4, o[1] + 0.1], [o[0] - 0.4, o[1] + 0.1]]), '#f4efe4', { sh: 0.3, line: 0.08 });
    cel(g, poly([at(at(h, a, 1.2), a - DN, 0.6), at(at(h, a, 2.0), a - DN, 0.9), at(h, a - DN, 0.6)]), '#b8734a', { sh: 0.2, line: 0.08 });
    cel(g, oval(h[0], h[1] - 0.2, 1.0, 1.15, a), '#c98a5a', { sh: 0.35, hi: 0.15, line: 0.1 });
    if (a < -0.3) line(g, [at(at(h, a, 2.0), a - DN, 0.9), [o[0], o[1] - 1.0]], 0.14, 'rgba(200,120,90,0.8)');
  },
  lute(g, { h, o }) {
    stick(g, h, o, 0.26, '#5a3a22');
    const b = [h[0] + (o[0] - h[0]) * -0.05, h[1] + 0.4], r = Math.atan2(o[1] - h[1], o[0] - h[0]);
    cel(g, oval(b[0], b[1], 1.6, 1.25, r), '#b07a40', { sh: 0.35, hi: 0.18, line: 0.1 });
    cel(g, oval(b[0], b[1], 0.35, 0.35), '#3a2616', { sh: 0, line: 0 });
  },
  orb(g, { h, f }) {
    const r = f ? 0.65 : 0.85;
    g.fillStyle = 'rgba(255,240,140,0.35)'; g.beginPath(); g.arc(h[0], h[1] - 0.3, r * 1.9, 0, Math.PI * 2); g.fill();
    cel(g, oval(h[0], h[1] - 0.3, r, r), '#fff3a0', { sh: 0.1, hi: 0.3, line: 0.06, lineColor: '#d9b84a' });
  },
  bell(g, { h, a }) {
    // 手提着铃，铃口朝下，随挥动左右晃（a 是晃的角度）
    const d = DN + (a ? 0.45 : -0.45), top = at(h, d, 0.9), mid = at(h, d, 1.9), lip = at(h, d, 2.8), n = d + DN;
    stick(g, h, top, 0.14, '#5a3a22');
    cel(g, poly([at(top, n, 0.5), at(mid, n, 0.85), at(lip, n, 1.35), at(lip, n, -1.35), at(mid, n, -0.85), at(top, n, -0.5)]), '#d9a441', { sh: 0.3, hi: 0.2, line: 0.1 });
    cel(g, oval(...at(lip, d, 0.35), 0.35, 0.35), '#8a5a1a', { sh: 0, line: 0 });
  },
  cup(g, { h }) { cel(g, poly([[h[0] - 0.6, h[1] - 1.1], [h[0] + 0.6, h[1] - 1.1], [h[0] + 0.45, h[1] + 0.1], [h[0] - 0.45, h[1] + 0.1]]), '#f4efe4', { sh: 0.3, hi: 0.1, line: 0.08 }); },
  lantern(g, { h, o }) {
    const m = [(h[0] + o[0]) / 2, Math.min(h[1], o[1]) - 1.7];
    g.fillStyle = 'rgba(255,200,110,0.3)'; g.beginPath(); g.arc(m[0], m[1], 2.6, 0, Math.PI * 2); g.fill();
    cel(g, oval(m[0], m[1], 1.3, 1.5), '#f2a24a', { sh: 0.25, hi: 0.35, line: 0.1, lineColor: '#9a4a2a' });
    cel(g, poly([[m[0] - 0.8, m[1] - 1.7], [m[0] + 0.8, m[1] - 1.7], [m[0] + 0.8, m[1] - 1.2], [m[0] - 0.8, m[1] - 1.2]]), '#5a3a22', { sh: 0, line: 0.06 });
  },
  needle(g, { h, o, a }) {
    cel(g, poly([[o[0] - 1.1, o[1] - 0.6], [o[0] + 0.9, o[1] - 0.9], [o[0] + 1.1, o[1] + 0.8], [o[0] - 0.9, o[1] + 0.9]]), '#e8d7b0', { sh: 0.3, line: 0.08 });
    line(g, [at(h, a, -0.2), at(h, a, 1.0)], 0.12, '#d0d4da');
    g.strokeStyle = '#c94f3d'; g.lineWidth = 0.08; g.beginPath(); g.moveTo(...at(h, a, 0.9)); g.quadraticCurveTo(h[0] + 1.2, h[1], o[0], o[1]); g.stroke();
  },
};

/** 画主手里的工具：mirror = 主手在画面左边（正面的左手 / 背面的右手），整个工具以握手处为轴水平翻过来画 */
export function drawTool(g, kind, { h, o, a, f, L, mirror = false, weapon = null }) {
  // 驱影的动作：手里拿的是外观里的家伙（斧 / 镰 / 竿），没写就是斧头
  if (kind === 'weapon') kind = WEAPON_TOOLS.includes(weapon) ? weapon : 'axe';
  if (!TOOLS[kind]) return;
  if (!mirror) return TOOLS[kind](g, { h, o, a, f, L });
  g.save(); g.translate(h[0], 0); g.scale(-1, 1); g.translate(-h[0], 0);
  TOOLS[kind](g, { h, o: [2 * h[0] - o[0], o[1]], a: Math.PI - a, f, L });
  g.restore();
}
/** 当武器用的工具（look.weapon） */
export const WEAPON_TOOLS = ['axe', 'sickle', 'rod'];
export const TOOL_KINDS = [...Object.keys(TOOLS), 'weapon'];
