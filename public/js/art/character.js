// 捏人：像《洛奇》(Mabinogi) 的角色创建那样，用一组可替换的部件拼出一个人——
//   后发 → 腿与靴 → 衣服 → 手臂 → 脖子与脸 → 五官 → 前发（刘海、鬓发、呆毛）→ 配饰
// 画风是日式动画的「美少女 / 美少年」：约 6.2 头身、四肢修长、大而精致的眼睛（虹膜渐变 + 两点高光）、
// 一缕一缕带「天使环」高光的头发；上色用赛璐璐（平涂 + 硬边阴影 + 亮边），线条是同色系的深色（彩色线稿）。
// 每个部件都是矢量路径，按 RES 倍栅格化进缓存：4 方向 × 姿势（站、走 6 帧、跑 6 帧、坐、采集、制作），用到才画。
// 没指定的部件（眼型、衣服、靴子、呆毛……）由种子决定：同一个人永远是同一张脸。
import { rng, hashStr } from './rng.js';
import { tone, rgba, mixHex } from './color.js';
import { makeCanvas, cel, celRamp, clipped, glow, outline, limbPath } from './paint.js';
import { ACTS, drawTool } from './acts.js';
import { HAIR_STYLES, EYE_STYLES, OUTFITS, BUILDS, EYE_COLORS, DEFAULT_WEIGHTS, OUTFIT_SHAPES } from './catalog.js';

/** 人物精灵的逻辑尺寸：比旧的 20×27 高一截，好放下 6 头身的修长身材（脚底在 y≈32.4） */
export const SPR_W = 20, SPR_H = 34;
/** 栅格化倍数：逻辑 1 格 = RES 个真实像素 */
export const RES = 5;

const FEM_HAIR = new Set(['long', 'bob', 'ponytail', 'twin', 'bun', 'braid']);

/** 把外观（可能缺项）补全成一份完整的「配方」。纯函数，Node 里也能测。 */
export function resolveLook(look = {}, seed = '') {
  const r = rng(hashStr(`${seed}|${look.skin || ''}|${look.hair || ''}`));
  const acc = new Set(Array.isArray(look.acc) ? look.acc : []);
  const pick = (k, list) => (Object.hasOwn(list, look[k]) ? look[k] : r.weighted(DEFAULT_WEIGHTS[k]));
  const eyes = pick('eyes', EYE_STYLES);
  const outfit = pick('outfit', OUTFITS);
  const shoes = r.weighted(DEFAULT_WEIGHTS.shoes);
  const seedTrim = r.pick(DEFAULT_WEIGHTS.trim); // 先照常抽一次，后面的部件不受染色影响
  const trim = /^#[0-9a-f]{6}$/i.test(look.trim || '') ? look.trim : seedTrim; // 染坊染过的镶边色
  const eyeColor = r.pick(EYE_COLORS);
  const hairStyle = Object.hasOwn(HAIR_STYLES, look.hairStyle) ? look.hairStyle : 'short';
  const boots = r() < 0.6;
  const ahoge = r() < 0.3;
  const fem = !acc.has('beard') && (outfit === 'dress' || acc.has('qipao') || FEM_HAIR.has(hairStyle));
  // 洛奇式的暖色粉彩：衣服底色朝奶油色靠一点
  const shirt = mixHex(look.shirt || '#4a90d9', '#fff2e0', 0.14);
  return {
    skin: look.skin || '#f3cfb3', hair: look.hair || '#3a2a1a', hairStyle,
    shirt, pants: mixHex(look.pants || '#4a4a5a', '#f0e0d0', 0.08),
    eyes, outfit, shoes, trim, eyeColor, boots, ahoge, fem,
    build: Object.hasOwn(BUILDS, look.build) ? look.build : 'normal',
    acc,
    weapon: ['axe', 'sickle', 'rod'].includes(look.weapon) ? look.weapon : null, // 驱影时手里的家伙
    fringe: r() * 1000, // 刘海的起伏也随种子
    blush: 0.3 + r() * 0.3,
  };
}

/** 体型 → 关键点（逻辑坐标）。头长约 4.9，全身约 6.2 个头 */
export function layout(S, dir) {
  const b = S.build, fem = S.fem;
  const up = b === 'tall' ? 1.0 : 0; // 高挑：腿更长（上半身整体上移）
  const wide = b === 'stout' ? 1.22 : 1;
  const foot = 32.4, ankle = 31.4;
  const crotch = 17.6 - up;
  const L = {
    cx: 10, foot, ankle, crotch, knee: (crotch + ankle) / 2 - 0.3,
    hip: crotch - 1.5, waist: crotch - 4.1, chest: crotch - 6.6, sh: crotch - 8.6,
    neck: crotch - 9.55, chin: crotch - 9.95, hy: crotch - 12.75, hr: 2.3, top: crotch - 15.1,
    // 匀称一点：肩、腰、胯都加宽，四肢加粗，避免游戏缩放时像竹竿
    shw: (fem ? 2.75 : 3.2) * wide,
    ww: (fem ? 1.95 : 2.25) * wide,
    hw: (fem ? 2.55 : 2.45) * wide,
    lw: (fem ? 1.2 : 1.28) * Math.sqrt(wide),
    ey: 0,
    side: dir === 'right', back: dir === 'up', wide, fem,
  };
  L.ey = L.hy + 0.45; // 眼睛在头顶到下巴的正中间略下
  return L;
}

// ---------------------------------------------------------------- 小工具
const skinRamp = (S) => ({ base: S.skin, shadow: mixHex(tone(S.skin, -0.12), '#d87a80', 0.25), line: mixHex(tone(S.skin, -0.5), '#8a4a3a', 0.35) });
const skinCel = (g, S, path, o = {}) => { const k = skinRamp(S); return cel(g, path, S.skin, { shadow: k.shadow, lineColor: k.line, sh: 0.4, line: 0.1, ...o }); };
const hairR = (S) => ({ ...celRamp(S.hair), band: tone(S.hair, 0.55) });

/** 一缕头发：从发根到发梢的尖叶形（bend 是中段往旁边弯多少） */
function lockPath(x0, y0, x1, y1, w, bend = 0) {
  return (g) => {
    const dx = x1 - x0, dy = y1 - y0, d = Math.hypot(dx, dy) || 1;
    const nx = -dy / d, ny = dx / d;
    const mx = (x0 + x1) / 2 + nx * bend, my = (y0 + y1) / 2 + ny * bend;
    g.moveTo(x0 - nx * w, y0 - ny * w);
    g.quadraticCurveTo(mx - nx * w * 0.7, my - ny * w * 0.7, x1, y1);
    g.quadraticCurveTo(mx + nx * w * 0.7, my + ny * w * 0.7, x0 + nx * w, y0 + ny * w);
    g.closePath();
  };
}
const ell = (x, y, rx, ry, rot = 0) => (g) => { g.moveTo(x + rx * Math.cos(rot), y + rx * Math.sin(rot)); g.ellipse(x, y, Math.max(0.01, rx), Math.max(0.01, ry), rot, 0, Math.PI * 2); };
const many = (...ps) => (g) => { for (const p of ps) p(g); };

// ---------------------------------------------------------------- 动作（姿势 × 帧）
/** 每种姿势的帧数：站立、走路 6 帧、跑步 6 帧，加上 acts.js 里的生活 / 技能动作（坐、采集、伐木、钓鱼……） */
export const POSES = { stand: 1, walk: 6, run: 6, ...Object.fromEntries(Object.entries(ACTS).map(([k, a]) => [k, a.n])) };
const pick = (arr, f) => (arr ? arr[f % arr.length] : undefined);

/** 姿势 → 动作参数：步伐的相位、上身下沉 bob、前倾 lean；生活动作带上 act（手的位置、工具）和帧号 f */
export function motion(pose, i = 0, dir = 'down') {
  const n = POSES[pose] || 1, p = ((i % n) / n) * Math.PI * 2, side = dir === 'right' || dir === 'left';
  const s = Math.abs(Math.sin(p));
  if (pose === 'walk') return { kind: 'step', p, amp: 1.9, lift: 0.85, bob: 0.12 - 0.32 * (1 - s), lean: side ? 0.03 : 0, arm: 0.5, bend: 0.25 };
  if (pose === 'run') return { kind: 'step', p, amp: 2.7, lift: 1.7, bob: 0.3 - 0.75 * s, lean: side ? 0.16 : 0, arm: 0.85, bend: 1.45, run: true };
  const act = ACTS[pose];
  if (!act) return { kind: 'stand', bob: 0, lean: 0 };
  const f = i % n, body = act.body || 'stand';
  return { kind: body, act, f, bob: pick(act.bob, f) ?? (body === 'squat' ? 5.4 : body === 'sit' ? 5.6 : 0), lean: side ? pick(act.lean, f) || 0 : 0 };
}

/** 上半身按动作下沉：胯以上的关键点整体下移 bob（脚踝、脚底不动） */
function poseLayout(L, M) {
  const d = M.bob, P = { ...L, M };
  for (const k of ['crotch', 'hip', 'waist', 'chest', 'sh', 'neck', 'chin', 'hy', 'top', 'ey']) P[k] = L[k] + d;
  P.knee = M.kind === 'sit' ? P.crotch + 1.5 : M.kind === 'squat' ? P.crotch + 0.4 : (P.crotch + L.ankle) / 2 - 0.3;
  // 前倾绕腰转：给手臂换算肩膀位置用
  P.pivot = [L.cx, P.waist];
  return P;
}
const rot = (L, [x, y]) => { const a = L.M.lean; if (!a) return [x, y]; const [px, py] = L.pivot, c = Math.cos(a), s = Math.sin(a); return [px + (x - px) * c - (y - py) * s, py + (x - px) * s + (y - py) * c]; };
const lerp2 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
/** 两节肢体的简易 IK：肩 s、手 h、上臂 a、前臂 b，肘往 side（±1）那边弯 */
function ik(s, h, a, b, side) {
  let dx = h[0] - s[0], dy = h[1] - s[1];
  const d = Math.min(a + b - 0.05, Math.hypot(dx, dy) || 0.01);
  const u = Math.atan2(dy, dx), al = Math.acos(Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d))));
  const e = [s[0] + Math.cos(u + side * al) * a, s[1] + Math.sin(u + side * al) * a];
  const hh = [s[0] + Math.cos(u) * d, s[1] + Math.sin(u) * d];
  return [s, e, hh];
}

// ---------------------------------------------------------------- 腿与靴
/** 一条腿的髋、膝、踝（逻辑坐标） */
function legPoints(L, k, dir) {
  const M = L.M, { cx, crotch, knee, ankle } = L;
  if (dir === 'right') {
    const hx = cx - 0.1, top = [hx, crotch - 1.4];
    if (M.kind === 'sit') { const kn = [hx + 4.6, crotch + 0.3 - (k < 0 ? 0.15 : 0)], an = [hx + 4.7 - (k < 0 ? 0.7 : 0), ankle]; return [top, [hx + 1.5, crotch + 0.55], kn, lerp2(kn, an, 0.5), an]; }
    if (M.kind === 'squat') { const kn = [hx + 3.1 + k * 0.3, crotch - 0.5], an = [hx + 1.0 + k * 0.6, ankle]; return [top, [hx + 1.2, crotch + 0.4], kn, lerp2(kn, an, 0.5), an]; }
    let sw = 0, lift = 0;
    if (M.kind === 'step') { const ph = M.p + (k > 0 ? 0 : Math.PI); sw = Math.sin(ph) * M.amp; lift = Math.max(0, Math.cos(ph)) * M.lift; }
    const kn = [hx + sw * 0.5 + 0.3 + lift * 0.55, knee - lift * 0.4];
    return [top, [hx + sw * 0.2, crotch + 0.8], kn, lerp2(kn, [hx + sw, ankle - lift], 0.5), [hx + sw, ankle - lift - (sw > 0 ? 0.15 : 0)]];
  }
  const x = cx + k * (L.lw - 0.08), top = [x, crotch - 1.4];
  if (M.kind === 'sit') { const kn = [cx + k * 1.35, crotch + 1.5], an = [cx + k * 1.2, ankle]; return [top, [x, crotch + 0.4], kn, lerp2(kn, an, 0.45), an]; }
  if (M.kind === 'squat') { const kn = [cx + k * 2.3, crotch + 0.4], an = [cx + k * 1.35, ankle]; return [top, [x + k * 0.4, crotch + 0.3], kn, lerp2(kn, an, 0.45), an]; }
  let lift = 0;
  if (M.kind === 'step') lift = Math.max(0, Math.sin(M.p + (k > 0 ? Math.PI : 0))) * M.lift * 0.75;
  return [top, [x, crotch + 0.6], [cx + k * 0.95, knee - lift * 0.4], [cx + k * 0.95, knee + 2.2 - lift * 0.6], [cx + k * 0.9, ankle - lift]];
}

/** 正面坐 / 蹲：朝镜头的膝盖（盖在下摆上面，一看就是坐着） */
function drawKnees(g, S, L, dir) {
  if (['robe', 'dress'].includes(S.outfit) || S.acc.has('qipao')) {
    // 长裙 / 长袍：膝盖把布料顶起两个圆包，中间一道深褶，下摆一圈镶边
    const col = S.shirt, R = celRamp(col);
    const kn = [-1, 1].map((k) => legPoints(L, k, dir)[2]);
    for (const p of kn) cel(g, ell(p[0], p[1] - 0.15, L.lw + 0.45, L.lw * 0.95), col, { sh: 0.4, hi: 0.22 });
    g.strokeStyle = R.deep; g.lineWidth = 0.22; g.lineCap = 'round';
    g.beginPath(); g.moveTo(L.cx, kn[0][1] - 1.2); g.quadraticCurveTo(L.cx + 0.1, kn[0][1] + 0.4, L.cx, hemY(L, 'calf') - 0.1); g.stroke();
    return;
  }
  for (const k of [-1, 1]) { const kn = legPoints(L, k, dir)[2]; cel(g, ell(kn[0], kn[1] - 0.2, L.lw + 0.1, L.lw * 0.85), S.pants, { sh: 0.3, hi: 0.12 }); }
}

function drawLegs(g, S, L, dir) {
  const { cx, crotch } = L;
  const longSkirt = ['robe'].includes(S.outfit);
  const legColor = S.fem && !['vest', 'tunic', 'jacket'].includes(S.outfit) ? mixHex(S.pants, S.skin, 0.25) : S.pants;
  const one = (P, near) => {
    const W = [L.lw + 0.12, L.lw, 0.78, 0.82, 0.55];
    cel(g, limbPath(P, W), near ? legColor : tone(legColor, -0.12), { sh: 0.45 });
    // 靴子：膝下到脚踝，翻边一圈
    const a = P[4];
    if (S.boots) {
      const k0 = P[2], k1 = P[3];
      const top = lerp2(k0, k1, 0.7);
      cel(g, limbPath([top, k1, a], [0.92, 0.9, 0.62]), S.shoes, { sh: 0.4, hi: 0.15 });
      cel(g, ell(top[0], top[1] + 0.15, 0.98, 0.35), tone(S.shoes, 0.18), { sh: 0.12, line: 0.1 });
    }
    // 鞋头
    if (dir === 'right') cel(g, ell(a[0] + 0.5, a[1] + 0.58, 1.1, 0.55), S.shoes, { sh: 0.25, hi: 0.12 });
    else if (dir === 'down') cel(g, ell(a[0], a[1] + 0.65, 0.68, 0.58), S.shoes, { sh: 0.25, hi: 0.12 });
    else cel(g, ell(a[0], a[1] + 0.5, 0.65, 0.5), S.shoes, { sh: 0.2 });
  };
  for (const k of [-1, 1]) one(legPoints(L, k, dir), dir === 'right' ? k === 1 : dir === 'up' ? k === -1 : k === 1);
  if (longSkirt) return;
  // 胯部（裤子或衬裙），把两条腿接起来
  const hp = (g2) => { g2.moveTo(cx - L.hw, L.hip - 0.8); g2.lineTo(cx + L.hw, L.hip - 0.8); g2.quadraticCurveTo(cx + L.hw + 0.25, crotch + 0.15, cx + 0.35, crotch + 0.9); g2.lineTo(cx - 0.35, crotch + 0.9); g2.quadraticCurveTo(cx - L.hw - 0.25, crotch + 0.15, cx - L.hw, L.hip - 0.8); g2.closePath(); };
  if (!L.side) cel(g, hp, legColor, { sh: 0.4 });
}

// ---------------------------------------------------------------- 衣服
function hemY(L, hem) {
  // 正面坐着：短下摆搭在大腿上，膝盖露出来
  if ((L.M?.kind === 'sit' || L.M?.kind === 'squat') && !L.side && (hem === 'hip' || hem === 'thigh')) return L.crotch + 0.9;
  // 正面坐 / 蹲的长裙、长袍：布料搭在膝盖上、垂到膝下一点，小腿和鞋露出来（不然看着像站着矮了一截）
  if ((L.M?.kind === 'sit' || L.M?.kind === 'squat') && !L.side) return L.knee + (L.M.kind === 'sit' ? 1.5 : 1.1);
  return hem === 'hip' ? L.hip + 1.0 : hem === 'thigh' ? L.crotch + 2.6 : hem === 'knee' ? L.knee : hem === 'calf' ? L.knee + 3.4 : L.ankle - 0.5;
}
function shapeOf(S) {
  if (S.acc.has('qipao')) return { hem: 'calf', flare: 0.5, sleeve: 'short', neck: 'mandarin', slit: true };
  return OUTFIT_SHAPES[S.outfit] || OUTFIT_SHAPES.tunic;
}

function torsoPath(L, hem, flare) {
  const { cx, sh, waist, hip, neck } = L;
  if (L.side) {
    const f = flare * 0.55, front = cx + 1.45 * L.wide, back = cx - 1.55 * L.wide;
    return (g) => {
      g.moveTo(cx - 0.3, neck + 0.2);
      g.quadraticCurveTo(back - 0.1, sh + 0.2, back, sh + 1.6);
      g.quadraticCurveTo(back + 0.25, waist - 0.8, back + 0.25, waist);
      g.quadraticCurveTo(back - 0.15, hip, back - f, hem);
      g.quadraticCurveTo(cx, hem + 0.5, front + f, hem);
      g.quadraticCurveTo(front + 0.15, hip, front - 0.2, waist);
      g.quadraticCurveTo(front + (L.fem ? 0.45 : 0.15), L.chest, front, sh + 1.0);
      g.quadraticCurveTo(front - 0.2, sh + 0.1, cx + 0.5, neck + 0.2);
      g.closePath();
    };
  }
  const { shw, ww, hw } = L;
  return (g) => {
    g.moveTo(cx - 0.8, neck + 0.15);
    g.quadraticCurveTo(cx - shw + 0.5, sh - 0.1, cx - shw, sh + 0.9);
    g.quadraticCurveTo(cx - shw + 0.3, sh + 2.4, cx - ww, waist);
    g.quadraticCurveTo(cx - hw - 0.1, hip - 0.6, cx - hw - flare * 0.4, hip + 0.4);
    g.quadraticCurveTo(cx - hw - flare * 0.8, (hip + hem) / 2, cx - hw - flare, hem);
    g.quadraticCurveTo(cx, hem + 0.7, cx + hw + flare, hem);
    g.quadraticCurveTo(cx + hw + flare * 0.8, (hip + hem) / 2, cx + hw + flare * 0.4, hip + 0.4);
    g.quadraticCurveTo(cx + hw + 0.1, hip - 0.6, cx + ww, waist);
    g.quadraticCurveTo(cx + shw - 0.3, sh + 2.4, cx + shw, sh + 0.9);
    g.quadraticCurveTo(cx + shw - 0.5, sh - 0.1, cx + 0.8, neck + 0.15);
    g.closePath();
  };
}

function drawCape(g, S, L, dir) {
  const col = mixHex(S.shirt, '#3a2a4a', 0.45);
  const { cx, sh } = L;
  const bot = L.knee + 0.6;
  if (dir === 'up') {
    cel(g, (g2) => { g2.moveTo(cx - L.shw - 0.2, sh + 0.4); g2.quadraticCurveTo(cx, sh - 0.8, cx + L.shw + 0.2, sh + 0.4); g2.quadraticCurveTo(cx + L.shw + 1.6, (sh + bot) / 2, cx + L.shw + 1.9, bot); g2.quadraticCurveTo(cx, bot + 0.9, cx - L.shw - 1.9, bot); g2.quadraticCurveTo(cx - L.shw - 1.6, (sh + bot) / 2, cx - L.shw - 0.2, sh + 0.4); g2.closePath(); }, col, { sh: 0.9, hi: 0.2 });
    g.strokeStyle = rgba(celRamp(col).shadow, 0.9); g.lineWidth = 0.18;
    for (const k of [-1.6, 0, 1.6]) { g.beginPath(); g.moveTo(cx + k * 0.5, sh + 2); g.quadraticCurveTo(cx + k * 0.9, (sh + bot) / 2, cx + k * 1.3, bot); g.stroke(); }
  } else if (dir === 'right') {
    cel(g, (g2) => { g2.moveTo(cx + 0.3, sh); g2.quadraticCurveTo(cx - 2.2, sh + 1, cx - 3.2, bot); g2.quadraticCurveTo(cx - 1.4, bot + 0.6, cx - 0.2, bot - 0.4); g2.quadraticCurveTo(cx - 0.8, L.waist, cx + 0.3, sh); g2.closePath(); }, col, { sh: 0.6 });
  } else {
    // 正面：斗篷在身后，只从两肩外沿露出来
    cel(g, (g2) => { g2.moveTo(cx - L.shw + 0.3, sh); g2.lineTo(cx + L.shw - 0.3, sh); g2.quadraticCurveTo(cx + L.shw + 1.7, (sh + bot) / 2, cx + L.shw + 1.6, bot); g2.lineTo(cx - L.shw - 1.6, bot); g2.quadraticCurveTo(cx - L.shw - 1.7, (sh + bot) / 2, cx - L.shw + 0.3, sh); g2.closePath(); }, tone(col, -0.12), { sh: 0.5 });
  }
}

function drawTorso(g, S, L, dir) {
  const shape = shapeOf(S);
  const hem = hemY(L, shape.hem);
  const T = celRamp(S.trim);
  const main = shape.vest ? mixHex(S.trim, '#fbf3e4', 0.65) : S.shirt; // 皮背心里面是浅色衬衣
  const path = torsoPath(L, hem, shape.flare);
  const R = cel(g, path, main, { sh: L.side ? 0.6 : 0.85, hi: 0.18 });
  const { cx, sh, waist, hip } = L;
  clipped(g, () => { g.beginPath(); path(g); }, () => {
    g.lineCap = 'round';
    // 布褶：几道硬边的阴影线（裙摆多、上衣少）
    g.strokeStyle = R.shadow; g.lineWidth = 0.2;
    const folds = hem - hip > 4 ? (L.side ? [-0.4, 0.9] : [-1.6, -0.4, 0.8, 1.9]) : L.side ? [0.3] : [-0.9, 0.9];
    for (const k of folds) { g.beginPath(); g.moveTo(cx + k * 0.7, Math.max(waist + 0.4, hip - 1)); g.quadraticCurveTo(cx + k * 0.95, (hip + hem) / 2, cx + k * 1.2, hem); g.stroke(); }
    // 胸下 / 腰上的阴影（美少女的胸线）
    if (!L.back && L.fem) {
      g.fillStyle = rgba(R.shadow, 0.9);
      if (L.side) { g.beginPath(); g.moveTo(cx + 0.2, L.chest + 0.7); g.quadraticCurveTo(cx + 1.4, L.chest + 1.2, cx + 1.8, L.chest + 0.4); g.quadraticCurveTo(cx + 1.2, L.chest + 0.75, cx + 0.2, L.chest + 0.7); g.fill(); }
      else for (const k of [-1, 1]) { g.beginPath(); g.moveTo(cx + k * 0.15, L.chest + 0.75); g.quadraticCurveTo(cx + k * 1.0, L.chest + 1.25, cx + k * 1.85, L.chest + 0.5); g.quadraticCurveTo(cx + k * 1.0, L.chest + 0.85, cx + k * 0.15, L.chest + 0.75); g.fill(); }
    }
    // 下摆一道镶边
    g.strokeStyle = T.base; g.lineWidth = 0.42;
    g.beginPath(); g.moveTo(cx - L.hw - shape.flare - 1, hem - 0.25); g.quadraticCurveTo(cx, hem + 0.45, cx + L.hw + shape.flare + 1, hem - 0.25); g.stroke();
    if (shape.slit && !L.back) { g.strokeStyle = R.line; g.lineWidth = 0.14; g.beginPath(); g.moveTo(cx + L.hw * 0.7, hem); g.lineTo(cx + L.hw * 0.62, L.knee - 0.5); g.stroke(); }
  });
  // 皮背心：两片前襟 + 系带
  if (shape.vest) {
    const vc = mixHex(S.shirt, '#6b4a30', 0.35);
    const vp = L.side
      ? (g2) => { g2.moveTo(cx - 1.2, sh + 0.4); g2.lineTo(cx + 0.9, sh + 0.6); g2.quadraticCurveTo(cx + 1.6, L.chest, cx + 1.1, hip + 0.9); g2.lineTo(cx - 1.25, hip + 0.9); g2.closePath(); }
      : L.back
        ? (g2) => { g2.moveTo(cx - L.shw + 0.4, sh + 0.3); g2.lineTo(cx + L.shw - 0.4, sh + 0.3); g2.quadraticCurveTo(cx + L.ww + 0.3, waist, cx + L.hw, hip + 1); g2.lineTo(cx - L.hw, hip + 1); g2.quadraticCurveTo(cx - L.ww - 0.3, waist, cx - L.shw + 0.4, sh + 0.3); g2.closePath(); }
        : (g2) => { for (const k of [-1, 1]) { g2.moveTo(cx + k * 0.35, L.chest - 0.6); g2.lineTo(cx + k * 1.0, sh + 0.2); g2.lineTo(cx + k * (L.shw - 0.35), sh + 0.5); g2.quadraticCurveTo(cx + k * (L.ww + 0.3), waist, cx + k * L.hw, hip + 1); g2.lineTo(cx + k * 0.3, hip + 1); g2.closePath(); } };
    cel(g, vp, vc, { sh: 0.6, hi: 0.15 });
    if (!L.back && !L.side) { g.strokeStyle = T.light; g.lineWidth = 0.14; for (let y = L.chest - 0.2; y < waist + 1; y += 0.9) { g.beginPath(); g.moveTo(cx - 0.4, y); g.lineTo(cx + 0.4, y + 0.45); g.moveTo(cx + 0.4, y); g.lineTo(cx - 0.4, y + 0.45); g.stroke(); } }
  }
  if (shape.bodice && !L.side) {
    // 长裙：束腰的胸衣，前面交叉系带
    const bc = mixHex(S.shirt, '#3a2a40', 0.3);
    cel(g, (g2) => { g2.moveTo(cx - L.ww - 0.25, L.chest + 0.6); g2.lineTo(cx + L.ww + 0.25, L.chest + 0.6); g2.lineTo(cx + L.ww + 0.1, waist + 0.6); g2.quadraticCurveTo(cx, waist + 1.5, cx - L.ww - 0.1, waist + 0.6); g2.closePath(); }, bc, { sh: 0.4, hi: 0.12 });
    if (!L.back) { g.strokeStyle = T.light; g.lineWidth = 0.13; for (let y = L.chest + 0.9; y < waist + 0.6; y += 0.7) { g.beginPath(); g.moveTo(cx - 0.35, y); g.lineTo(cx + 0.35, y + 0.35); g.moveTo(cx + 0.35, y); g.lineTo(cx - 0.35, y + 0.35); g.stroke(); } }
  }
  if (S.acc.has('coat')) {
    const cc = '#7a5a48';
    const cp = L.side
      ? (g2) => { g2.moveTo(cx - 1.5, sh + 0.2); g2.lineTo(cx + 0.9, sh + 0.3); g2.quadraticCurveTo(cx + 1.7, L.chest, cx + 1.4, L.knee); g2.lineTo(cx - 1.9, L.knee); g2.closePath(); }
      : L.back ? torsoPath(L, L.knee, 0.8)
        : (g2) => { for (const k of [-1, 1]) { g2.moveTo(cx + k * 0.7, sh - 0.1); g2.lineTo(cx + k * (L.shw - 0.2), sh + 0.6); g2.quadraticCurveTo(cx + k * (L.ww + 0.5), waist, cx + k * (L.hw + 0.9), L.knee); g2.lineTo(cx + k * 0.9, L.knee); g2.quadraticCurveTo(cx + k * 0.7, waist, cx + k * 0.25, L.chest); g2.closePath(); } };
    cel(g, cp, cc, { sh: 0.7, hi: 0.15 });
  }
  if (S.acc.has('apron') && !L.back) {
    const ap = L.side
      ? (g2) => { g2.moveTo(cx + 0.9, waist); g2.lineTo(cx + 1.5, waist); g2.quadraticCurveTo(cx + 1.9, L.knee - 1, cx + 1.7, L.knee); g2.lineTo(cx + 0.7, L.knee); g2.closePath(); }
      : (g2) => { g2.moveTo(cx - 1.3, L.chest); g2.lineTo(cx + 1.3, L.chest); g2.lineTo(cx + 1.4, waist); g2.quadraticCurveTo(cx + 2.0, L.knee - 1, cx + 1.9, L.knee); g2.quadraticCurveTo(cx, L.knee + 0.5, cx - 1.9, L.knee); g2.quadraticCurveTo(cx - 2.0, L.knee - 1, cx - 1.4, waist); g2.closePath(); };
    cel(g, ap, '#f7f1e6', { sh: 0.45 });
  }
  // 腰带 / 腰封
  if (shape.belt || shape.sash) {
    const bc = shape.sash ? S.trim : '#5a3a28';
    const bw = shape.sash ? 0.75 : 0.5;
    const half = L.side ? 1.35 * L.wide : L.ww + 0.08;
    cel(g, (g2) => { g2.moveTo(cx - half, waist - bw / 2); g2.quadraticCurveTo(cx, waist + 0.15 - bw / 2, cx + half, waist - bw / 2); g2.lineTo(cx + half, waist + bw / 2); g2.quadraticCurveTo(cx, waist + 0.15 + bw / 2, cx - half, waist + bw / 2); g2.closePath(); }, bc, { sh: 0.18, line: 0.1 });
    if (!L.back) {
      const bx = L.side ? cx + 0.9 : cx;
      if (shape.sash) { cel(g, lockPath(bx + 0.3, waist + 0.2, bx + 0.6, waist + 2.6, 0.32, 0.2), bc, { sh: 0.15, line: 0.1 }); cel(g, lockPath(bx - 0.2, waist + 0.2, bx - 0.5, waist + 2.2, 0.3, -0.2), bc, { sh: 0.15, line: 0.1 }); }
      else { cel(g, ell(bx, waist, 0.42, 0.36), '#e2bf5e', { sh: 0.12, line: 0.1 }); }
    }
  }
  if (L.back) return;
  // 领口
  const nk = shape.neck;
  if (L.side) {
    g.strokeStyle = T.base; g.lineWidth = 0.35; g.beginPath(); g.moveTo(cx - 0.3, L.neck + 0.4); g.quadraticCurveTo(cx + 0.6, sh + 0.6, cx + 1.1, sh + 0.2); g.stroke();
  } else if (nk === 'v') {
    skinCel(g, S, (g2) => { g2.moveTo(cx - 0.75, L.neck + 0.2); g2.lineTo(cx + 0.75, L.neck + 0.2); g2.lineTo(cx, sh + 1.6); g2.closePath(); }, { sh: 0.2, line: 0 });
    g.strokeStyle = T.base; g.lineWidth = 0.32; g.beginPath(); g.moveTo(cx - 0.85, L.neck + 0.2); g.lineTo(cx, sh + 1.7); g.lineTo(cx + 0.85, L.neck + 0.2); g.stroke();
  } else if (nk === 'cross') {
    g.strokeStyle = T.base; g.lineWidth = 0.42;
    g.beginPath(); g.moveTo(cx - 0.8, L.neck + 0.2); g.lineTo(cx + 0.9, waist - 0.4); g.stroke();
    g.beginPath(); g.moveTo(cx + 0.8, L.neck + 0.2); g.lineTo(cx + 0.1, sh + 1.2); g.stroke();
  } else if (nk === 'square') {
    skinCel(g, S, (g2) => { g2.moveTo(cx - 1.25, sh + 0.1); g2.lineTo(cx + 1.25, sh + 0.1); g2.lineTo(cx + 1.05, sh + 1.25); g2.quadraticCurveTo(cx, sh + 1.5, cx - 1.05, sh + 1.25); g2.closePath(); }, { sh: 0.2, line: 0 });
    g.strokeStyle = T.base; g.lineWidth = 0.3; g.beginPath(); g.moveTo(cx - 1.3, sh + 0.1); g.lineTo(cx - 1.1, sh + 1.3); g.quadraticCurveTo(cx, sh + 1.55, cx + 1.1, sh + 1.3); g.lineTo(cx + 1.3, sh + 0.1); g.stroke();
  } else if (nk === 'mandarin') {
    cel(g, (g2) => { g2.moveTo(cx - 0.7, L.neck); g2.lineTo(cx + 0.7, L.neck); g2.lineTo(cx + 0.75, L.neck + 0.75); g2.lineTo(cx - 0.75, L.neck + 0.75); g2.closePath(); }, S.trim, { sh: 0.15, line: 0.1 });
    g.strokeStyle = T.base; g.lineWidth = 0.3; g.beginPath(); g.moveTo(cx, L.neck + 0.8); g.quadraticCurveTo(cx + 1.3, sh + 0.6, cx + 1.6, sh + 1.8); g.stroke();
  } else {
    g.strokeStyle = T.base; g.lineWidth = 0.32; g.beginPath(); g.moveTo(cx - 0.85, L.neck + 0.25); g.quadraticCurveTo(cx, sh + 0.75, cx + 0.85, L.neck + 0.25); g.stroke();
  }
  if (shape.cape) { // 斗篷的领扣
    for (const k of [-1, 1]) cel(g, lockPath(cx + k * (L.shw - 0.3), sh + 0.1, cx + k * 0.5, sh + 0.8, 0.35, 0), mixHex(S.shirt, '#3a2a4a', 0.45), { sh: 0.15, line: 0.1 });
    cel(g, ell(cx, sh + 0.85, 0.4, 0.4), '#e2bf5e', { sh: 0.12, line: 0.1, hi: 0.1 });
  }
}

// ---------------------------------------------------------------- 手臂
const UPPER = 3.7, FORE = 3.55;
/** 一条手臂的肩、肘、手（按动作；侧面时肩膀跟着上身前倾） */
function armPoints(L, k, dir) {
  const M = L.M, { cx, sh, waist, crotch } = L;
  const main = L.side ? k > 0 : (dir === 'up' ? -k : k) > 0; // 主手：侧面是近处那只，正面是画面里的右手（背面时在左边）
  const t = M.act && pick(L.side ? M.act.S : M.act.F, M.f)?.[main ? 0 : 1];
  const s0 = L.side ? rot(L, [cx + 0.1 * k, sh + 0.7]) : [cx + k * (L.shw - 0.55), sh + 0.7];
  if (t) return ik(s0, [cx + t[1] * (L.side ? 1 : k), L[t[0]] + t[2]], UPPER, FORE, L.side ? 1 : -k);
  if (L.side) {
    let th = 0.05, bend = 0.1;
    if (M.kind === 'step') { th = -Math.sin(M.p + (k > 0 ? 0 : Math.PI)) * M.arm; bend = M.bend + Math.max(0, th) * 0.5; }
    const e = [s0[0] + Math.sin(th) * UPPER, s0[1] + Math.cos(th) * UPPER];
    return [s0, e, [e[0] + Math.sin(th + bend) * FORE, e[1] + Math.cos(th + bend) * FORE]];
  }
  const ox = L.shw - 0.55;
  if (M.run) { const sw = Math.sin(M.p + (k > 0 ? 0 : Math.PI)); return ik(s0, [cx + k * (ox - 0.2 - Math.max(0, sw) * 0.9), waist + 0.9 - sw * 1.1], UPPER, FORE, -k); }
  const sw = M.kind === 'step' ? Math.sin(M.p + (k > 0 ? 0 : Math.PI)) * 0.25 : 0;
  return [s0, [cx + k * (ox + 0.3), waist - 0.2 - Math.abs(sw)], [cx + k * (ox + 0.35) + sw * k * 0.3, crotch - 0.5 - Math.abs(sw) * 1.2]];
}

function drawArm(g, S, L, k, dir) {
  const shape = shapeOf(S);
  const P = armPoints(L, k, dir);
  const W = [0.86, 0.66, 0.5].map((w) => w * Math.sqrt(L.wide));
  const far = L.side && k < 0;
  const skin = far ? tone(S.skin, -0.08) : S.skin;
  const shirt = shape.vest ? mixHex(S.trim, '#fbf3e4', 0.65) : S.shirt;
  const col = far ? tone(shirt, -0.1) : shirt;
  const T = celRamp(S.trim);
  const sl = shape.sleeve;
  const h = P[2], h0 = P[1];
  const sleeved = sl === 'long' || sl === 'wide';
  const wW = sl === 'wide' ? [0.98, 0.92, 1.12] : [0.95, 0.76, 0.64];
  const end = lerp2(h0, h, sl === 'wide' ? 0.9 : 0.84);
  // 正面干活时手臂横在同色的衣服前面：先在衣服上投一道手臂的影子（只落在衣服里），袖子再用更深的线描边——手臂和身体分得开
  const front = !L.side && dir !== 'up';
  if (front && L.M.act) {
    const tp = torsoPath(L, hemY(L, shape.hem), shape.flare);
    clipped(g, () => { g.beginPath(); tp(g); }, () => {
      g.save(); g.translate(0.35 * k, 0.45); g.beginPath(); (sleeved ? limbPath([P[0], P[1], end], wW) : limbPath(P, W))(g); g.fillStyle = rgba(celRamp(shirt).deep, 0.45); g.fill(); g.restore();
    });
  }
  skinCel(g, S, limbPath(P, W), { sh: 0.3 });
  const hx = h[0] + (h[0] - h0[0]) * 0.12, hy = h[1] + (h[1] - h0[1]) * 0.12;
  const hand = () => cel(g, ell(hx, hy, 0.56, 0.64), skin, { sh: 0.18, shadow: skinRamp(S).shadow, lineColor: skinRamp(S).line, line: 0.14 });
  if (sleeved) {
    cel(g, limbPath([P[0], P[1], end], wW), col, { sh: 0.35, hi: 0.12, ...(front && L.M.act ? { line: 0.2, lineColor: celRamp(shirt).line } : {}) });
    // 袖口：镶边色的一圈（比衣服深 / 浅，手腕一眼就找得到）
    const fx = h[0] - h0[0], fy = h[1] - h0[1], fd = Math.hypot(fx, fy) || 1, nx = -fy / fd, ny = fx / fd;
    g.strokeStyle = T.base; g.lineWidth = 0.42; g.beginPath(); g.moveTo(end[0] - nx * wW[2], end[1] - ny * wW[2]); g.lineTo(end[0] + nx * wW[2], end[1] + ny * wW[2]); g.stroke();
    hand(); // 手画在袖口外面，不被袖子盖住
  } else if (sl === 'puff') {
    hand();
    cel(g, ell(P[0][0] + k * 0.1, P[0][1] + 0.5, 1.12, 1.18), col, { sh: 0.35, hi: 0.15 });
    g.strokeStyle = T.base; g.lineWidth = 0.28; g.beginPath(); g.ellipse(P[0][0] + k * 0.1, P[0][1] + 0.5, 1.12, 1.18, 0, Math.PI * 0.2, Math.PI * 0.8); g.stroke();
  } else {
    hand();
    const mid = lerp2(P[0], P[1], 0.62);
    cel(g, limbPath([P[0], mid], [0.98, 0.8]), col, { sh: 0.3, hi: 0.12 });
  }
  // 主手里的工具（acts.js）：正面背过身时主手在左边，朝向跟着镜像
  const act = L.M.act;
  if (act?.tool && (L.side ? k > 0 : (dir === 'up' ? -k : k) > 0)) {
    const a = pick(L.side ? act.ang : act.fang, L.M.f) || 0;
    drawTool(g, act.tool, { h, o: armPoints(L, -k, dir)[2], a, f: L.M.f, L, mirror: !L.side && k < 0, weapon: S.weapon });
  }
}

// ---------------------------------------------------------------- 头与脸
function facePath(L) {
  const { cx, hy, hr, chin } = L;
  if (L.side) {
    const fx = cx + hr - 0.05;
    return (g) => {
      g.moveTo(cx - 0.2, chin - 0.6);
      g.quadraticCurveTo(cx - hr - 0.2, hy + 1.2, cx - hr, hy);
      g.arc(cx, hy, hr, Math.PI, Math.PI * 1.85);
      g.quadraticCurveTo(fx + 0.15, hy - 0.4, fx + 0.05, hy + 0.6); // 额头到眉骨
      g.quadraticCurveTo(fx + 0.15, hy + 1.1, fx + 0.38, hy + 1.45); // 小鼻尖
      g.lineTo(fx + 0.08, hy + 1.65);
      g.quadraticCurveTo(fx + 0.18, hy + 1.9, fx + 0.05, hy + 2.15);
      g.quadraticCurveTo(fx, chin - 0.2, fx - 0.55, chin);
      g.quadraticCurveTo(cx + 0.8, chin - 0.05, cx - 0.2, chin - 0.6);
      g.closePath();
    };
  }
  return (g) => {
    g.moveTo(cx - hr, hy);
    g.arc(cx, hy, hr, Math.PI, 0);
    g.bezierCurveTo(cx + hr, hy + 1.25, cx + hr * 0.78, chin - 1.1, cx + 0.95, chin - 0.4);
    g.quadraticCurveTo(cx + 0.35, chin + 0.04, cx, chin + 0.06);
    g.quadraticCurveTo(cx - 0.35, chin + 0.04, cx - 0.95, chin - 0.4);
    g.bezierCurveTo(cx - hr * 0.78, chin - 1.1, cx - hr, hy + 1.25, cx - hr, hy);
    g.closePath();
  };
}

function drawHead(g, S, L) {
  const { cx, hy, hr, chin, sh } = L;
  // 脖子：下巴下面一块硬边阴影
  const nx = L.side ? cx + 0.2 : cx;
  const neck = (g2) => { g2.moveTo(nx - 0.65, chin - 0.8); g2.lineTo(nx + 0.65, chin - 0.8); g2.lineTo(nx + 0.75, sh + 0.5); g2.lineTo(nx - 0.75, sh + 0.5); g2.closePath(); };
  skinCel(g, S, neck, { sh: 0.25, line: 0 });
  clipped(g, () => { g.beginPath(); neck(g); }, () => { g.fillStyle = skinRamp(S).shadow; g.beginPath(); g.moveTo(nx - 1, chin - 0.8); g.lineTo(nx + 1, chin - 0.8); g.lineTo(nx + 1, chin + 0.35); g.quadraticCurveTo(nx, chin + 0.75, nx - 1, chin + 0.35); g.fill(); });
  // 耳朵
  if (L.side) skinCel(g, S, ell(cx - 0.25, hy + 0.75, 0.42, 0.6), { sh: 0.15 });
  else if (!L.back) for (const k of [-1, 1]) skinCel(g, S, ell(cx + k * (hr - 0.05), hy + 0.75, 0.32, 0.55), { sh: 0.12 });
  skinCel(g, S, facePath(L), { sh: L.back ? 0.5 : 0.28 });
}

function drawEye(g, S, x, y, s, st, w0 = 1) {
  // s = 1 右眼（屏幕右边）/ -1 左眼；外眼角在 x + s*w
  const fem = S.fem;
  const w = (st === 'almond' ? 0.66 : 0.6) * w0, h = st === 'almond' ? 0.56 : st === 'sleepy' ? 0.5 : 0.7;
  const ic = celRamp(S.eyeColor);
  const lash = mixHex(tone(S.hair, -0.62), '#2a1622', 0.55);
  g.lineCap = 'round'; g.lineJoin = 'round';
  if (st === 'smile') {
    // 笑眯眯：两道弯弯的上眼线
    g.strokeStyle = lash; g.lineWidth = 0.26;
    g.beginPath(); g.moveTo(x - s * w * 0.9, y + 0.15); g.quadraticCurveTo(x, y - 0.55, x + s * w, y + 0.1); g.stroke();
    if (fem) { g.lineWidth = 0.14; g.beginPath(); g.moveTo(x + s * w, y + 0.1); g.lineTo(x + s * (w + 0.22), y - 0.08); g.stroke(); }
    return;
  }
  const tilt = st === 'almond' ? -0.14 : 0;
  const sclera = (g2) => { g2.moveTo(x - s * w * 0.95, y - h * 0.25); g2.quadraticCurveTo(x, y - h * 1.15, x + s * w, y - h * 0.45 + tilt); g2.quadraticCurveTo(x + s * w * 0.9, y + h * 0.75, x, y + h * 0.85); g2.quadraticCurveTo(x - s * w * 0.85, y + h * 0.7, x - s * w * 0.95, y - h * 0.25); g2.closePath(); };
  g.beginPath(); sclera(g); g.fillStyle = '#fffaf4'; g.fill();
  clipped(g, () => { g.beginPath(); sclera(g); }, () => {
    const ix = x + s * 0.05, iy = y + 0.08, irx = w * 0.72, iry = h * 0.95;
    const gr = g.createLinearGradient(0, iy - iry, 0, iy + iry);
    gr.addColorStop(0, ic.deep); gr.addColorStop(0.45, ic.base); gr.addColorStop(1, tone(S.eyeColor, 0.45));
    g.fillStyle = gr; g.beginPath(); g.ellipse(ix, iy, irx, iry, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = ic.deep; g.lineWidth = 0.08; g.stroke();
    g.fillStyle = mixHex(ic.deep, '#140a12', 0.5); g.beginPath(); g.ellipse(ix, iy + 0.02, irx * 0.42, iry * 0.5, 0, 0, Math.PI * 2); g.fill();
    // 上眼睑的投影
    g.fillStyle = rgba(ic.deep, 0.35); g.fillRect(x - 2, y - h * 1.3, 4, h * (st === 'sleepy' ? 1.0 : 0.6));
    // 两点高光（亮眼再加一颗星）
    g.fillStyle = '#ffffff';
    g.beginPath(); g.ellipse(ix - s * 0.12 - 0.08, iy - iry * 0.42, irx * 0.36, iry * 0.3, -0.4, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(ix + s * 0.16, iy + iry * 0.42, irx * 0.18, 0, Math.PI * 2); g.fill();
    if (st === 'bright') { g.globalAlpha = 0.85; g.beginPath(); g.arc(ix + s * 0.22, iy - iry * 0.05, irx * 0.12, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1; }
  });
  // 上睫毛：粗、外眼角上翘（美少女再加一道翘睫毛）
  const topY = st === 'sleepy' ? y - h * 0.15 : y - h * 0.95;
  g.strokeStyle = lash; g.lineWidth = fem ? 0.28 : 0.22;
  g.beginPath(); g.moveTo(x - s * w * 1.0, y - h * 0.2); g.quadraticCurveTo(x - s * w * 0.2, topY - 0.12, x + s * w * 1.02, y - h * 0.4 + tilt); g.stroke();
  if (fem) { g.lineWidth = 0.13; g.beginPath(); g.moveTo(x + s * w * 0.95, y - h * 0.42 + tilt); g.lineTo(x + s * (w + 0.26), y - h * 0.8 + tilt); g.stroke(); }
  // 下睫毛：一小笔
  g.strokeStyle = rgba(lash, 0.55); g.lineWidth = 0.09;
  g.beginPath(); g.moveTo(x + s * w * 0.15, y + h * 0.85); g.quadraticCurveTo(x + s * w * 0.65, y + h * 0.75, x + s * w * 0.9, y + h * 0.35); g.stroke();
}

function drawFace(g, S, L) {
  if (L.back) return;
  const { cx, hy, ey, chin } = L;
  const sk = skinRamp(S);
  const brow = mixHex(tone(S.hair, -0.35), '#3a2230', 0.3);
  g.lineCap = 'round';
  if (L.side) {
    const ex = cx + L.hr - 0.75;
    drawEye(g, S, ex, ey, 1, S.eyes, 0.62);
    g.strokeStyle = brow; g.lineWidth = S.fem ? 0.12 : 0.18;
    g.beginPath(); g.moveTo(ex - 0.45, ey - 1.05); g.quadraticCurveTo(ex, ey - 1.3, ex + 0.45, ey - 1.1); g.stroke();
    glow(g, ex - 0.35, ey + 0.85, 0.65, 0.4, '#ff8f9a', S.blush);
    g.strokeStyle = '#b05a58'; g.lineWidth = 0.12; g.beginPath(); g.moveTo(cx + L.hr - 0.05, chin - 0.75); g.lineTo(cx + L.hr - 0.35, chin - 0.68); g.stroke();
    return;
  }
  for (const s of [-1, 1]) {
    const ex = cx + s * 1.02;
    drawEye(g, S, ex, ey, s, S.eyes);
    // 眉毛：细长（少年平一点、粗一点）
    g.strokeStyle = brow; g.lineWidth = S.fem ? 0.12 : 0.18;
    g.beginPath(); g.moveTo(ex - s * 0.45, ey - 1.05); g.quadraticCurveTo(ex + s * 0.05, ey - (S.fem ? 1.32 : 1.22), ex + s * 0.6, ey - 1.05); g.stroke();
    // 腮红 + 三笔斜线（日系的害羞红晕）
    glow(g, cx + s * 1.3, ey + 0.95, 0.75, 0.42, '#ff8f9a', S.blush);
    if (S.fem) { g.strokeStyle = rgba('#e4707e', 0.55); g.lineWidth = 0.07; for (let i = 0; i < 3; i++) { const bx = cx + s * (1.0 + i * 0.25); g.beginPath(); g.moveTo(bx + 0.1, ey + 0.8); g.lineTo(bx - 0.08, ey + 1.08); g.stroke(); } }
  }
  // 鼻子：一小笔阴影；嘴：小小一笔
  g.strokeStyle = sk.line; g.lineWidth = 0.1;
  g.beginPath(); g.moveTo(cx + 0.12, ey + 0.95); g.lineTo(cx + 0.02, ey + 1.18); g.stroke();
  const my = chin - 0.72;
  if (S.eyes === 'smile' || S.eyes === 'bright') {
    g.fillStyle = '#a8464c'; g.beginPath(); g.moveTo(cx - 0.32, my - 0.05); g.quadraticCurveTo(cx, my + 0.45, cx + 0.32, my - 0.05); g.closePath(); g.fill();
  } else {
    g.strokeStyle = '#a8524f'; g.lineWidth = 0.13; g.beginPath(); g.moveTo(cx - 0.28, my); g.quadraticCurveTo(cx, my + 0.12, cx + 0.28, my - 0.02); g.stroke();
  }
}

// ---------------------------------------------------------------- 头发
const SIDE_TIP = { short: 1.7, long: 6.6, bob: 2.6, ponytail: 2.2, twin: 2.4, bun: 2.0, braid: 2.4, messy: 2.4, spiky: 1.4, buzz: 0 };
const BACK_TIP = { short: 2.8, long: 9.5, bob: 3.0, ponytail: 2.6, twin: 2.6, bun: 2.4, braid: 2.6, messy: 3.2, spiky: 2.6, buzz: 2.0 };

/** 后发：正面 / 侧面时在身体后面，背面时盖在身体上 */
function drawHairBack(g, S, L, dir) {
  const st = S.hairStyle, { cx, hy, hr, top } = L;
  const H = hairR(S);
  const r = rng(hashStr(`${S.fringe}|back`));
  const hc = (p, o = {}) => cel(g, p, S.hair, { sh: 0.5, hi: 0.12, ...o });
  const tie = (x, y) => cel(g, ell(x, y, 0.42, 0.32), S.trim, { sh: 0.12, line: 0.1 });
  if (st !== 'buzz') {
    // 发量：一圈到 BACK_TIP 的发片（长发的发梢一缕缕散开）
    const tipY = L.chin - 2.6 + BACK_TIP[st];
    const spread = st === 'long' ? 1.4 : st === 'bob' ? 1.1 : 0.5;
    const span = L.side ? [cx - hr + 0.2, cx + 0.2] : [cx - hr + 0.35, cx + hr - 0.35];
    const n = st === 'long' ? 7 : 5;
    const locks = [];
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1), x = span[0] + (span[1] - span[0]) * t;
      const out = L.side ? -0.4 - (1 - t) * spread * 0.6 : (t - 0.5) * 2 * spread * 0.7;
      locks.push(lockPath(x, hy - 0.2, x + out, tipY + r.range(-0.6, 0.4) - (st === 'bob' ? Math.abs(t - 0.5) * 1.0 : 0), st === 'long' ? 0.95 : 0.85, r.range(-0.3, 0.3)));
    }
    hc(many(ell(L.side ? cx - 0.4 : cx, hy - 0.2, hr + 0.45, hr + 0.4), ...locks), { sh: L.back ? 0.6 : 0.45, hi: 0, shadow: L.back ? undefined : H.shadow });
  }
  if (st === 'ponytail' && dir !== 'down') {
    const x0 = L.side ? cx - hr + 0.3 : cx, y0 = hy - 0.9;
    hc(lockPath(x0, y0, x0 - (L.side ? 1.6 : 0), L.sh + 4.2, 1.0, L.side ? -0.8 : 0.3));
    tie(x0, y0);
  }
  if (st === 'twin') {
    for (const k of L.side ? [-1] : [-1, 1]) {
      const x0 = L.side ? cx - 0.4 : cx + k * (hr + 0.1), y0 = top + 1.2;
      hc(lockPath(x0, y0, x0 + k * 1.0 + (L.side ? -0.8 : 0), L.waist + 1.6, 0.95, k * 0.6));
      tie(x0, y0);
    }
  }
  if (st === 'bun') {
    const x = L.side ? cx - hr + 0.6 : cx, y = L.back ? hy - 0.8 : top + 0.25;
    hc(ell(x, y, 1.25, 1.1), { hi: 0.2 });
    g.strokeStyle = '#d9b45a'; g.lineWidth = 0.18; g.beginPath(); g.moveTo(x - 1.7, y + 0.6); g.lineTo(x + 1.6, y - 0.5); g.stroke();
  }
  if (st === 'braid' && dir !== 'down') {
    const x0 = L.side ? cx - hr + 0.6 : cx;
    for (let i = 0; i < 6; i++) { const y = L.chin + 0.3 + i * 1.05; hc(ell(x0 - (L.side ? i * 0.12 : 0), y, 0.62 - i * 0.04, 0.6), { sh: 0.25, line: 0.1 }); }
    tie(x0 - (L.side ? 0.7 : 0), L.chin + 6.6);
  }
}

/** 前发：发顶 + 刘海 + 鬓发 + 天使环高光 + 呆毛 */
function drawHairFront(g, S, L, dir) {
  const st = S.hairStyle, { cx, hy, hr, top } = L;
  const H = hairR(S);
  const r = rng(hashStr(`${S.fringe}|front`));
  const parts = [];
  const capR = hr + (st === 'buzz' ? 0.12 : 0.38);
  // 发顶：盖住头顶的一块（背面盖满）
  if (L.back) parts.push(ell(cx, hy - 0.05, capR, capR + 0.05));
  else if (L.side) parts.push((g2) => { g2.moveTo(cx + hr + 0.1, hy - 0.2); g2.arc(cx - 0.1, hy, capR, -0.15, Math.PI * 1.05, true); g2.quadraticCurveTo(cx - hr - 0.2, hy + 1.4, cx - 0.7, hy + 1.6); g2.quadraticCurveTo(cx - 0.4, hy - 0.4, cx + 0.6, hy - 0.9); g2.closePath(); });
  else parts.push((g2) => { g2.moveTo(cx - capR, hy + 0.3); g2.arc(cx, hy - 0.05, capR, Math.PI * 1.02, -0.02); g2.quadraticCurveTo(cx + capR * 0.6, hy - 1.4, cx, hy - 1.5); g2.quadraticCurveTo(cx - capR * 0.6, hy - 1.4, cx - capR, hy + 0.3); g2.closePath(); });
  if (st !== 'buzz' && !L.back) {
    // 刘海：一缕一缕的尖发片，发梢高低随种子
    const n = st === 'messy' ? 7 : st === 'spiky' ? 5 : st === 'bob' ? 6 : 6;
    const x0 = L.side ? cx + 0.1 : cx - hr + 0.45, x1 = L.side ? cx + hr - 0.2 : cx + hr - 0.45;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, x = x0 + (x1 - x0) * t;
      const edge = L.side ? t : Math.sin(t * Math.PI);
      const len = st === 'bob' ? 0.4 : st === 'spiky' ? -0.1 : 0.15 + r.range(-0.2, 0.3);
      const tipY = hy - 0.45 + len + (1 - edge) * 0.8;
      const lean = L.side ? 0.5 : (t - 0.5) * 1.3 + r.range(-0.2, 0.2);
      parts.push(lockPath(x, hy - 1.7, x + lean, tipY, 0.62, r.range(-0.15, 0.15)));
    }
    // 鬓发（脸两侧垂下来的两缕）
    const tip = SIDE_TIP[st];
    if (tip) {
      for (const k of L.side ? [1] : [-1, 1]) {
        const sx = L.side ? cx + 0.55 : cx + k * (hr - 0.15);
        const ty = L.chin - 2.6 + tip;
        parts.push(lockPath(sx, hy - 1.0, sx + (L.side ? 0.25 : k * (st === 'long' ? 0.35 : 0.1)), ty, 0.5, k * 0.15));
      }
    }
  }
  // 刺头 / 乱发：头顶炸开的发尖
  if (st === 'spiky' || st === 'messy') {
    const m = st === 'spiky' ? 6 : 4;
    for (let i = 0; i < m; i++) {
      const a = Math.PI * (1.05 + (i / (m - 1)) * 0.9) + r.range(-0.15, 0.15);
      const rr = capR + (st === 'spiky' ? 1.1 : 0.4) + r.range(-0.2, 0.25);
      parts.push(lockPath(cx + Math.cos(a) * (capR - 0.9), hy + Math.sin(a) * (capR - 0.9), cx + Math.cos(a) * rr, hy - 0.05 + Math.sin(a) * rr, st === 'spiky' ? 0.65 : 0.5, st === 'spiky' ? 0 : 0.3));
    }
  }
  if (S.ahoge && st !== 'buzz') {
    parts.push((g2) => { g2.moveTo(cx - 0.15, top + 0.35); g2.quadraticCurveTo(cx + 0.1, top - 1.1, cx + 0.95, top - 1.0); g2.quadraticCurveTo(cx + 0.25, top - 0.7, cx + 0.25, top + 0.35); g2.closePath(); });
  }
  const path = many(...parts);
  cel(g, path, S.hair, { sh: L.back ? 0.65 : 0.4 });
  // 天使环：头顶一圈锯齿边的高光
  clipped(g, () => { g.beginPath(); path(g); }, () => {
    // 一弯月牙形的光带，下沿是细碎的锯齿（发丝的高光）
    const oy = hy - 0.05, R1 = capR * 0.86, R0 = capR * 0.62;
    const a0 = Math.PI * (L.side ? 1.05 : 1.12), a1 = Math.PI * (L.side ? 1.75 : 1.88), n = 14;
    g.fillStyle = rgba(H.band, 0.8);
    g.beginPath();
    for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; g[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * R1, oy + Math.sin(a) * R1 * 0.95); }
    for (let i = n; i >= 0; i--) { const a = a0 + ((a1 - a0) * i) / n; const rr = R0 + (i % 2 ? 0.28 : 0) - Math.sin((i / n) * Math.PI) * 0.05; g.lineTo(cx + Math.cos(a) * rr, oy + Math.sin(a) * rr * 0.95); }
    g.closePath(); g.fill();
    // 发片之间的分缝线
    if (!L.back) { g.strokeStyle = rgba(H.deep, 0.7); g.lineWidth = 0.1; for (let i = 1; i < 5; i++) { const x = cx - hr + (2 * hr * i) / 5; g.beginPath(); g.moveTo(x, hy - 1.3); g.quadraticCurveTo(x + 0.2, hy - 0.4, x + (i - 2.5) * 0.12, hy + 0.2); g.stroke(); } }
  });
  if (st === 'braid' && dir === 'down') {
    // 麻花辫搭在左肩前
    for (let i = 0; i < 6; i++) { const t = i / 5; const x = cx - hr + 0.2 + t * 0.4, y = L.chin - 0.4 + i * 1.0; cel(g, ell(x, y, 0.58 - t * 0.1, 0.56), S.hair, { sh: 0.22, line: 0.1 }); }
    cel(g, ell(cx - hr + 0.6, L.chin + 5.3, 0.4, 0.3), S.trim, { sh: 0.12, line: 0.1 });
  }
}

/** 刘海在额头上的投影（画在脸上、五官之前） */
function hairShadowOnFace(g, S, L) {
  if (L.back || S.hairStyle === 'buzz') return;
  const { cx, hy, hr } = L;
  clipped(g, () => { g.beginPath(); facePath(L)(g); }, () => {
    g.fillStyle = skinRamp(S).shadow;
    g.beginPath();
    const x0 = L.side ? cx : cx - hr - 0.2, x1 = cx + hr + 0.4;
    g.moveTo(x0, hy - 2); g.lineTo(x1, hy - 2);
    const n = 6;
    for (let i = n; i >= 0; i--) { const x = x0 + ((x1 - x0) * i) / n; g.lineTo(x, hy - 0.15 + (i % 2 ? 0.3 : 0)); }
    g.closePath(); g.fill();
  });
}

// ---------------------------------------------------------------- 配饰
function drawAccessories(g, S, L, dir) {
  const { cx, hy, hr, ey, chin, top } = L;
  const side = L.side;
  if (S.acc.has('beard') && !L.back) {
    const bc = tone(S.hair, -0.05);
    if (side) cel(g, (g2) => { g2.moveTo(cx + 0.2, hy + 1.4); g2.quadraticCurveTo(cx + 0.8, chin + 0.2, cx + hr - 0.5, chin + 0.25); g2.quadraticCurveTo(cx + hr + 0.1, chin - 0.3, cx + hr - 0.1, chin - 0.55); g2.quadraticCurveTo(cx + 1.0, chin - 0.5, cx + 0.2, hy + 1.4); g2.closePath(); }, bc, { sh: 0.2, line: 0.1 });
    else cel(g, (g2) => { g2.moveTo(cx - hr + 0.15, hy + 1.2); g2.quadraticCurveTo(cx - 1.4, chin + 0.1, cx, chin + 0.45); g2.quadraticCurveTo(cx + 1.4, chin + 0.1, cx + hr - 0.15, hy + 1.2); g2.quadraticCurveTo(cx + 1.3, chin - 0.5, cx + 0.5, chin - 0.45); g2.quadraticCurveTo(cx, chin - 0.2, cx - 0.5, chin - 0.45); g2.quadraticCurveTo(cx - 1.3, chin - 0.5, cx - hr + 0.15, hy + 1.2); g2.closePath(); }, bc, { sh: 0.2, line: 0.1 });
  }
  if (S.acc.has('glasses') && !L.back) {
    g.strokeStyle = '#4a3040'; g.lineWidth = 0.12;
    for (const x of side ? [cx + hr - 0.75] : [cx - 1.02, cx + 1.02]) {
      g.beginPath(); g.ellipse(x, ey + 0.05, side ? 0.45 : 0.72, 0.62, 0, 0, Math.PI * 2); g.fillStyle = 'rgba(210,235,255,.18)'; g.fill(); g.stroke();
      g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 0.1; g.beginPath(); g.arc(x, ey + 0.05, 0.45, Math.PI * 1.15, Math.PI * 1.45); g.stroke();
      g.strokeStyle = '#4a3040'; g.lineWidth = 0.12;
    }
    g.beginPath(); if (side) { g.moveTo(cx + hr - 1.2, ey); g.lineTo(cx - 0.2, ey + 0.2); } else { g.moveTo(cx - 0.3, ey - 0.05); g.lineTo(cx + 0.3, ey - 0.05); } g.stroke();
  }
  if (S.acc.has('earring') && !L.back) {
    for (const x of side ? [cx - 0.25] : [cx - hr + 0.02, cx + hr - 0.02]) cel(g, ell(x, hy + 1.45, 0.2, 0.24), '#f2c94c', { sh: 0.06, line: 0.06 });
  }
  if (S.acc.has('hairpin')) {
    const x = side ? cx + 0.9 : cx + 1.45, y = hy - 1.25;
    for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; cel(g, ell(x + Math.cos(a) * 0.32, y + Math.sin(a) * 0.32, 0.26, 0.26), '#f59ab5', { sh: 0.06, line: 0.06 }); }
    cel(g, ell(x, y, 0.18, 0.18), '#ffe27a', { sh: 0, line: 0.05 });
  }
  if (S.acc.has('strawhat')) {
    const y = hy - 1.3;
    cel(g, ell(cx + (side ? 0.3 : 0), y + 0.35, hr + 1.9, 0.75), '#ecca7a', { sh: 0.2, hi: 0.1 });
    cel(g, (g2) => { g2.moveTo(cx - 1.9, y + 0.25); g2.bezierCurveTo(cx - 1.9, y - 2.2, cx + 1.9, y - 2.2, cx + 1.9, y + 0.25); g2.closePath(); }, '#f0d088', { sh: 0.35, hi: 0.12 });
    cel(g, (g2) => { g2.rect(cx - 1.9, y - 0.45, 3.8, 0.55); }, '#c0453a', { sh: 0.12, line: 0.08 });
  }
  if (S.acc.has('cap')) {
    // 洛奇风的软毡帽：歪戴，帽尖朝后，插一根羽毛
    const y = top + 0.9;
    cel(g, (g2) => { g2.moveTo(cx - hr - 0.45, y + 0.9); g2.bezierCurveTo(cx - hr, y - 1.8, cx + hr + 0.6, y - 1.9, cx + hr + 0.5, y + 0.7); g2.quadraticCurveTo(cx, y + 1.4, cx - hr - 0.45, y + 0.9); g2.closePath(); }, '#5a7a4a', { sh: 0.4, hi: 0.12 });
    cel(g, (g2) => { g2.moveTo(cx - hr - 0.5, y + 0.85); g2.quadraticCurveTo(cx, y + 1.55, cx + hr + 0.55, y + 0.65); g2.lineTo(cx + hr + 0.5, y + 1.05); g2.quadraticCurveTo(cx, y + 1.95, cx - hr - 0.45, y + 1.25); g2.closePath(); }, '#7a5a3a', { sh: 0.12, line: 0.08 });
    cel(g, lockPath(cx + hr - 0.3, y + 0.3, cx + hr + 1.2, y - 1.8, 0.32, 0.3), '#e0453a', { sh: 0.12, line: 0.08 });
  }
}

// ---------------------------------------------------------------- 组装
/** 在逻辑坐标里画一个人（g 已经缩放好）：pose ∈ POSES，i 是这个姿势的第几帧 */
export function drawCharacter(g, S, dir, pose = 'stand', i = 0) {
  if (typeof pose === 'number') { i = pose ? (pose === 1 ? 1 : 4) : 0; pose = pose ? 'walk' : 'stand'; } // 旧的 0/1/2 帧号
  const L = poseLayout(layout(S, dir), motion(pose, i, dir));
  g.save();
  if (S.build === 'short') { g.translate(L.cx, L.foot); g.scale(0.92, 0.92); g.translate(-L.cx, -L.foot); }
  g.lineJoin = 'round'; g.lineCap = 'round';
  const shape = shapeOf(S);
  // 上半身（躯干、头、头发、斗篷）绕腰前倾；手臂自己按前倾后的肩膀算
  const up = (fn) => { if (!L.M.lean) return fn(); g.save(); g.translate(...L.pivot); g.rotate(L.M.lean); g.translate(-L.pivot[0], -L.pivot[1]); fn(); g.restore(); };
  const arm = (k) => drawArm(g, S, L, k, dir);
  if (dir === 'up') {
    drawLegs(g, S, L, dir);
    arm(-1); arm(1);
    up(() => { drawTorso(g, S, L, dir); drawHead(g, S, L); drawHairBack(g, S, L, dir); drawHairFront(g, S, L, dir); if (shape.cape) drawCape(g, S, L, dir); drawAccessories(g, S, L, dir); });
  } else if (dir === 'right') {
    up(() => { drawHairBack(g, S, L, dir); if (shape.cape) drawCape(g, S, L, dir); });
    arm(-1);
    drawLegs(g, S, L, dir);
    up(() => { drawTorso(g, S, L, dir); drawHead(g, S, L); hairShadowOnFace(g, S, L); drawFace(g, S, L); drawHairFront(g, S, L, dir); });
    arm(1);
    up(() => drawAccessories(g, S, L, dir));
  } else {
    up(() => { drawHairBack(g, S, L, dir); if (shape.cape) drawCape(g, S, L, dir); });
    drawLegs(g, S, L, dir);
    up(() => drawTorso(g, S, L, dir));
    if (L.M.kind === 'sit' || L.M.kind === 'squat') drawKnees(g, S, L, dir);
    arm(-1); arm(1);
    up(() => { drawHead(g, S, L); hairShadowOnFace(g, S, L); drawFace(g, S, L); drawHairFront(g, S, L, dir); drawAccessories(g, S, L, dir); });
  }
  g.restore();
}

/** 生活 / 技能动作的帧四周留白（举过头顶的斧头、伸出去的鱼竿）：px 左右、py 上方；画的时候按 py 对齐脚底与名牌 */
const PAD_X = 4, PAD_Y = 5;
function frameCanvas(S, dir, pose, i, res = RES) {
  const [px, py] = ACTS[pose] ? [PAD_X, PAD_Y] : [0, 0];
  const c = makeCanvas((SPR_W + px * 2) * res, (SPR_H + py) * res);
  const g = c.getContext('2d');
  g.scale(res, res);
  g.translate(px, py);
  drawCharacter(g, S, dir, pose, i);
  outline(c, res * 0.22);
  c.lw = SPR_W + px * 2; c.lh = SPR_H + py; c.py = py;
  return c;
}
function mirror(src) {
  const c = makeCanvas(src.width, src.height);
  const g = c.getContext('2d');
  g.translate(src.width, 0); g.scale(-1, 1); g.drawImage(src, 0, 0);
  c.lw = src.lw; c.lh = src.lh; c.py = src.py;
  return c;
}

// 每帧的生成预算：一帧画面里最多花这么多毫秒去生成新的动作帧，超了就先用站姿顶上，下一帧再补（避免一群人同时起步时卡顿）
let deadline = Infinity;
const nowMs = () => (globalThis.performance ? performance.now() : Date.now());
/** 渲染循环每帧开头调用：给这一帧 ms 毫秒的生成预算（不调用就不限，测试 / 预览页一次画完） */
export function artBudget(ms) { deadline = nowMs() + ms; }

/**
 * 返回一个人的精灵：frame(pose, dir, i) 按需生成并缓存每个姿势的每一帧（向左由向右镜像）。
 * 一开始只画 3 张站姿；走路、跑步、坐、采集、制作的帧第一次用到时才画。
 * 兼容旧接口：down / up / right / left 是 [站, 迈左脚, 迈右脚]。
 */
export function buildCharacter(look, seed = '') {
  const S = resolveLook(look, seed);
  const cache = new Map();
  const get = (pose, dir, i, force) => {
    const key = `${pose}:${dir}:${i}`;
    let c = cache.get(key);
    if (c) return c;
    if (!force && nowMs() > deadline) return null;
    if (dir === 'left') { const r = get(pose, 'right', i, force); if (!r) return null; c = mirror(r); }
    else c = frameCanvas(S, dir, pose, i);
    cache.set(key, c);
    return c;
  };
  const spr = {
    spec: S,
    frame(pose = 'stand', dir = 'down', i = 0) {
      if (!POSES[pose]) pose = 'stand';
      if (!['down', 'up', 'right', 'left'].includes(dir)) dir = 'down';
      const n = POSES[pose];
      i = ((Math.floor(i) % n) + n) % n;
      return get(pose, dir, i, false) || get('stand', dir, 0, true);
    },
    get built() { return cache.size; },
  };
  for (const dir of ['down', 'up', 'right', 'left']) {
    get('stand', dir, 0, true);
    Object.defineProperty(spr, dir, { get: () => [get('stand', dir, 0, true), get('walk', dir, 1, true), get('walk', dir, 4, true)], enumerable: false });
  }
  return spr;
}

/** 头像（圆形）与半身像（方框）：直接用矢量画法放大重画，而不是把小精灵放大 */
function framedHead(look, seed, bg, size, { round, crop }) {
  const S = resolveLook(look, seed);
  const c = makeCanvas(size, size);
  const g = c.getContext('2d');
  const L = layout(S, 'down');
  if (round) {
    const gr = g.createLinearGradient(0, 0, 0, size);
    gr.addColorStop(0, tone(bg, 0.45)); gr.addColorStop(1, tone(bg, 0.05));
    g.fillStyle = gr; g.beginPath(); g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2); g.fill();
    g.save(); g.beginPath(); g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2); g.clip();
  } else {
    g.fillStyle = '#f6eedf'; g.fillRect(0, 0, size, size);
    glow(g, size / 2, size * 0.6, size * 0.55, size * 0.55, tone(bg, 0.35), 0.55);
    g.save();
  }
  const k = size / crop;
  const fig = makeCanvas(size, size), fg = fig.getContext('2d');
  const sk = S.build === 'short' ? 0.92 : 1;
  // 短身材在 drawCharacter 里以脚底为中心缩小：头的位置要跟着换算
  const hy = L.foot - (L.foot - L.hy) * sk;
  fg.translate(size / 2 - L.cx * k, round ? size * 0.5 - (hy + 0.6 * sk) * k : size * 0.4 - hy * k);
  fg.scale(k, k);
  drawCharacter(fg, S, 'down', 'stand', 0);
  outline(fig, Math.max(1, k * 0.12));
  g.drawImage(fig, 0, 0);
  g.restore();
  return c.toDataURL();
}
export const makePortrait = (look, seed, bg, size = 96) => framedHead(look, seed, bg, size, { round: true, crop: 7.4 });
export const makeBust = (look, seed, bg, size = 136) => framedHead(look, seed, bg, size, { round: false, crop: 12 });
