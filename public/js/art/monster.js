// 怪物与异界生物（docs/design/adventure.md §4.1）：和人物同一套画法（赛璐璐平涂 + 彩色线稿），按 look 用部件拼出来——
//   体型 bodyPlan 决定骨架（史莱姆、四足兽、鸟、虫、哥布林、树人、石像、骷髅、蛇、眼魔、幽影、影犬、守望者），
//   配色 palette、花纹 pattern 照 look；角、耳朵、冠羽、尾巴、苔藓……这些小部件由 look 的种子决定（同一种怪永远长一样，换个配色就换一只）。
// 每种外观生成一次并缓存：3 个方向 × 4 帧（0 待机、1/2 走路、3 出手），向左由向右镜像。逻辑尺寸 24×24，按 RES 倍栅格化。
import { rng, hashStr } from './rng.js';
import { tone, mixHex, rgba } from './color.js';
import { makeCanvas, cel, outline, limbPath, glow } from './paint.js';

export const MON_W = 24, MON_H = 24;
const RES = 4;
const G = 22.3; // 地面（脚底）
/** 所有体型（服务端 adventure-spec 的 MONSTER_PLANS 同一份） */
export const MONSTER_PLANS = ['wisp', 'hound', 'warden', 'blob', 'beast', 'bird', 'insect', 'humanoid', 'treant', 'golem', 'skeleton', 'serpent', 'eye'];
const DEFAULTS = {
  blob: ['#6ac6d8', '#bff2ff', '#1a2a3a'], beast: ['#7a6a5a', '#c8b8a0', '#ffd84a'], bird: ['#5a4a6a', '#e0a040', '#ffe85a'],
  insect: ['#6a5a3a', '#c89040', '#ff4a3a'], humanoid: ['#6a7a4a', '#c8a050', '#ffffff'], treant: ['#5a4630', '#6aa04a', '#ffd84a'],
  golem: ['#6a6670', '#ff7a3a', '#ffd84a'], skeleton: ['#e8e0cc', '#a89878', '#5ae0ff'], serpent: ['#4a7a4a', '#c8d060', '#ffe85a'], eye: ['#e8dcec', '#8a3aff', '#2a1040'],
  wisp: ['#3a2f6b', '#8f7bff', '#f5e663'], hound: ['#2e2850', '#8f7bff', '#f5e663'], warden: ['#3a2f6b', '#8f7bff', '#f5e663'],
};

/** look → 统一的配色：{ body, accent, eyes, glow }（兼容异界生物的 body / glow / eyes 写法） */
export function paletteOf(look) {
  const d = DEFAULTS[look.bodyPlan] || DEFAULTS.humanoid;
  const p = look.palette || {};
  return { body: p.body || look.body || d[0], accent: p.accent || look.glow || d[1], eyes: p.eyes || look.eyes || d[2], glow: p.glow || look.glow || p.accent || d[1] };
}

/** 由 look 决定的小部件（纯函数，Node 里也能测） */
export function monsterParts(look) {
  const r = rng(hashStr(`mon|${JSON.stringify(look)}`));
  return {
    horns: r() < 0.4 ? r.int(1, 2) : 0, // 0 无、1 一对短角、2 一对弯角
    ears: r.pick(['point', 'round', 'long']),
    crest: r() < 0.6,
    tail: r.pick(['bushy', 'thin', 'stub']),
    eyes4: r() < 0.3, // 四只眼（虫、眼魔的小眼）
    moss: r() < 0.5,
    shards: r() < 0.45,
    helmet: r() < 0.4,
    hood: r() < 0.5,
    flowers: r() < 0.45,
    puffs: r.int(4, 6),
    tentacles: r.int(4, 6),
    crown: r() < 0.25,
    drop: r() < 0.55,
    wobble: r.range(-0.6, 0.6),
  };
}

// ---------------------------------------------------------------- 画笔
const E = (x, y, rx, ry, rot = 0) => (g) => { g.moveTo(x + rx * Math.cos(rot), y + rx * Math.sin(rot)); g.ellipse(x, y, Math.max(0.01, rx), Math.max(0.01, ry), rot, 0, Math.PI * 2); };
const poly = (...pts) => (g) => { g.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]); g.closePath(); };
const many = (...ps) => (g) => { for (const p of ps) p(g); };
/** 尖叶形（一缕毛、一根羽毛、一条触手） */
const leaf = (x0, y0, x1, y1, w, bend = 0) => (g) => {
  const dx = x1 - x0, dy = y1 - y0, d = Math.hypot(dx, dy) || 1, nx = -dy / d, ny = dx / d;
  const mx = (x0 + x1) / 2 + nx * bend, my = (y0 + y1) / 2 + ny * bend;
  g.moveTo(x0 - nx * w, y0 - ny * w);
  g.quadraticCurveTo(mx - nx * w * 0.7, my - ny * w * 0.7, x1, y1);
  g.quadraticCurveTo(mx + nx * w * 0.7, my + ny * w * 0.7, x0 + nx * w, y0 + ny * w);
  g.closePath();
};
const C = (g, path, hex, o = {}) => cel(g, path, hex, { sh: 0.5, line: 0.12, ...o });
/** 动画眼睛：一块发光的眼色 + 一点白高光 */
function eye(g, P, x, y, rx = 0.9, ry = 1.1) {
  C(g, E(x, y, rx, ry), P.eyes, { sh: 0.25 * ry, line: 0.1 });
  g.fillStyle = '#ffffff'; g.beginPath(); g.ellipse(x - rx * 0.3, y - ry * 0.38, rx * 0.36, ry * 0.3, 0, 0, Math.PI * 2); g.fill();
}
const step = (f) => (f === 1 ? 1 : f === 2 ? -1 : 0);

// ---------------------------------------------------------------- 各体型
// 每个函数画一帧：ctx = { g, P, V, dir, f, side, back, pat }，pat(path, box) 在身体上铺花纹
const PLANS = {
  blob({ g, P, V, f, side, back, pat }) {
    const sq = step(f), lunge = f === 3 ? 1.8 : 0;
    const w = 8 + sq * 0.8 + (f === 3 ? 0.6 : 0), h = 8.6 - sq * 0.9 + (f === 3 ? 0.8 : 0), cx = 12 + (side ? lunge : 0), b = G;
    const body = (g2) => { g2.moveTo(cx - w, b - 0.4); g2.bezierCurveTo(cx - w - 0.4, b - h * 0.8, cx - w * 0.4, b - h * 1.22, cx + V.wobble, b - h * 1.2); g2.bezierCurveTo(cx + w * 0.4, b - h * 1.22, cx + w + 0.4, b - h * 0.8, cx + w, b - 0.4); g2.quadraticCurveTo(cx, b + 0.7, cx - w, b - 0.4); g2.closePath(); };
    C(g, body, P.body, { sh: 1.1, hi: 0.45, line: 0.14 });
    pat(body, [cx - w, b - h * 1.2, cx + w, b]);
    if (V.drop) C(g, leaf(cx + V.wobble, b - h * 1.15, cx + V.wobble + 1.2, b - h * 1.15 - 2.6, 0.9, 0.6), P.body, { sh: 0.4, hi: 0.2 });
    if (V.crown) C(g, poly(cx - 2.4, b - h * 1.1, cx - 2.6, b - h * 1.1 - 2.4, cx - 1.2, b - h * 1.1 - 1.2, cx, b - h * 1.1 - 2.8, cx + 1.2, b - h * 1.1 - 1.2, cx + 2.6, b - h * 1.1 - 2.4, cx + 2.4, b - h * 1.1), '#f0c94a', { sh: 0.5, hi: 0.2 });
    // 果冻的反光
    g.fillStyle = 'rgba(255,255,255,.75)'; g.beginPath(); g.ellipse(cx - w * 0.45, b - h * 0.82, 1.6, 0.9, -0.6, 0, Math.PI * 2); g.fill();
    g.fillStyle = rgba(P.accent, 0.6); g.beginPath(); g.ellipse(cx - w * 0.2, b - h * 0.95, 2.6, 0.8, -0.2, 0, Math.PI * 2); g.fill();
    if (back) return;
    const ey = b - h * 0.55;
    if (side) { eye(g, P, cx + w * 0.5, ey, 0.9, 1.3); eye(g, P, cx + w * 0.05, ey, 0.75, 1.2); }
    else { eye(g, P, cx - 2.6, ey, 1.05, 1.4); eye(g, P, cx + 2.6, ey, 1.05, 1.4); }
    const mx = side ? cx + w * 0.35 : cx;
    if (f === 3) C(g, E(mx, ey + 2.4, 1.4, 1.1), tone(P.body, -0.6), { sh: 0, line: 0.1 });
    else { g.strokeStyle = tone(P.body, -0.55); g.lineWidth = 0.28; g.beginPath(); g.arc(mx, ey + 1.6, 0.9, 0.3, Math.PI - 0.3); g.stroke(); }
  },

  beast(ctx) { quadruped(ctx, false); },
  hound(ctx) { quadruped(ctx, true); },

  bird({ g, P, V, f, side, back, pat }) {
    const flap = f === 1 ? -0.9 : f === 2 ? 0.5 : f === 3 ? -1.3 : 0, bob = f === 1 ? -0.8 : f === 3 ? -0.6 : 0;
    const cx = side ? 11.5 : 12, cy = 13.2 + bob, lunge = side && f === 3 ? 1.2 : 0;
    // 腿
    for (const k of side ? [0] : [-1, 1]) C(g, limbPath([[cx + k * 1.3, cy + 3.4], [cx + k * 1.4, G - 0.3]], [0.35, 0.3]), P.accent, { sh: 0.1, line: 0.08 });
    // 尾羽
    if (side) for (let i = 0; i < 3; i++) C(g, leaf(cx - 3, cy + 1.5, cx - 7.5, cy + 0.5 + i * 1.6, 0.9, 0.3), tone(P.body, -0.15), { sh: 0.3 });
    else if (back) for (let i = -1; i <= 1; i++) C(g, leaf(cx, cy + 2.5, cx + i * 2, cy + 7.5, 0.9), tone(P.body, -0.15), { sh: 0.3 });
    // 远侧翅膀
    const wing = (k, near) => {
      const sx = cx + k * 3, sy = cy - 1;
      const tip = [sx + k * 5.5, sy - 2.5 + flap * 4], tip2 = [sx + k * 4.5, sy + 2 + flap * 2.5];
      C(g, many(leaf(sx, sy, tip[0], tip[1], 1.8, k * 0.8), leaf(sx, sy + 0.8, tip2[0], tip2[1], 1.5, k * 0.5)), near ? tone(P.body, -0.1) : tone(P.body, -0.25), { sh: 0.5 });
    };
    if (!side) wing(-1, back);
    const body = E(cx, cy, side ? 4.6 : 4.2, 4.4);
    C(g, body, P.body, { sh: 0.9, hi: 0.3 });
    pat(body, [cx - 4.4, cy - 4.4, cx + 4.4, cy + 4.4]);
    if (!back) C(g, E(side ? cx + 1.4 : cx, cy + 1.2, side ? 2.4 : 2.6, 2.6), mixHex(P.accent, '#fff4e0', 0.45), { sh: 0.4, line: 0.08 });
    // 头
    const hx = side ? cx + 3.6 + lunge : cx, hy = cy - 4.4;
    C(g, E(hx, hy, 3, 2.8), P.body, { sh: 0.6, hi: 0.25 });
    if (V.crest) for (let i = 0; i < 3; i++) C(g, leaf(hx - (side ? 1 : 0) + (side ? 0 : (i - 1) * 0.9), hy - 2.4, hx - (side ? 2.5 + i : (1 - i) * 1.6), hy - 5.2 + i * 0.4, 0.55, 0.3), P.accent, { sh: 0.2 });
    if (side) { wing(1, true); C(g, poly(hx + 2.4, hy - 0.6, hx + 5.2 + (f === 3 ? 0.6 : 0), hy + 0.3, hx + 2.4, hy + 1.1), P.accent, { sh: 0.3 }); eye(g, P, hx + 1, hy - 0.4, 0.7, 0.9); }
    else if (!back) { wing(1, false); C(g, poly(hx - 1, hy + 0.7, hx + 1, hy + 0.7, hx, hy + 2.6 + (f === 3 ? 0.6 : 0)), P.accent, { sh: 0.3 }); eye(g, P, hx - 1.3, hy - 0.4, 0.7, 0.9); eye(g, P, hx + 1.3, hy - 0.4, 0.7, 0.9); }
    else wing(1, true);
  },

  insect({ g, P, V, f, side, back, pat }) {
    const s = step(f), lunge = f === 3 ? 1.5 : 0, dark = tone(P.body, -0.35);
    const leg = (x0, y0, x1, kx) => { g.strokeStyle = dark; g.lineWidth = 0.55; g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(x0 + kx, y0 - 2.2, x1, G - 0.2); g.stroke(); };
    if (side) {
      [[8, -1], [11.5, 1], [14.5, -1]].forEach(([x, k]) => leg(x, 16, x + 1.6 + k * s * 0.9, 1));
      const ab = E(7.2, 14.8, 5, 3.8, -0.1);
      C(g, ab, P.body, { sh: 0.9, hi: 0.3 });
      pat(ab, [2.2, 11, 12.2, 18.6]);
      if (V.crest) C(g, leaf(9.5, 11.6, 3.5, 13.2, 1.6, -0.8), rgba('#e8f4ff', 0.6), { sh: 0, line: 0.08 }); // 薄翅
      C(g, E(13.3, 14.6, 2.6, 2.4), tone(P.body, 0.08), { sh: 0.6 });
      const hx = 16.8 + lunge;
      C(g, E(hx, 14, 2.3, 2.1), P.body, { sh: 0.5 });
      if (V.horns) C(g, leaf(hx + 0.5, 12.4, hx + 3.5, 9.2, 0.7, 0.6), P.accent, { sh: 0.3 });
      g.strokeStyle = P.accent; g.lineWidth = 0.35; g.beginPath(); g.moveTo(hx, 12.2); g.quadraticCurveTo(hx + 1, 8.5, hx + 3.2, 8.2); g.stroke();
      C(g, leaf(hx + 1.6, 15, hx + 3.6 + (f === 3 ? 0.8 : 0), 16.2, 0.45, 0.4), P.accent, { sh: 0.1 });
      eye(g, P, hx + 0.9, 13.4, 0.6, 0.7);
      return;
    }
    for (const k of [-1, 1]) [12, 14.5, 17].forEach((y, i) => leg(12 + k * 4.5, y, 12 + k * (7.5 + (i - 1) * 0.6) + (i % 2 ? s : -s) * 0.6, k * 1.2));
    const body = E(12, 15.2, 5.8, 5);
    C(g, body, P.body, { sh: 1, hi: 0.35 });
    pat(body, [6.2, 10.2, 17.8, 20.2]);
    if (back) { g.strokeStyle = tone(P.body, -0.45); g.lineWidth = 0.3; g.beginPath(); g.moveTo(12, 10.5); g.lineTo(12, 20); g.stroke(); return; }
    const hy = 10.2 - (f === 3 ? 0.6 : 0);
    C(g, E(12, hy, 3.3, 2.8), tone(P.body, 0.1), { sh: 0.6, hi: 0.2 });
    for (const k of [-1, 1]) { g.strokeStyle = P.accent; g.lineWidth = 0.35; g.beginPath(); g.moveTo(12 + k * 1.2, hy - 2.2); g.quadraticCurveTo(12 + k * 2, hy - 5.5, 12 + k * 4.4, hy - 5.8); g.stroke(); }
    for (const k of [-1, 1]) C(g, leaf(12 + k * 1.6, hy + 2, 12 + k * (0.5 - (f === 3 ? 0.8 : 0)), hy + 4.2, 0.45, k * 0.4), P.accent, { sh: 0.1 });
    eye(g, P, 10.7, hy - 0.3, 0.75, 0.9); eye(g, P, 13.3, hy - 0.3, 0.75, 0.9);
    if (V.eyes4) { eye(g, P, 9.6, hy - 1.5, 0.4, 0.5); eye(g, P, 14.4, hy - 1.5, 0.4, 0.5); }
  },

  humanoid({ g, P, V, f, side, back, pat }) {
    const s = step(f), dark = tone(P.body, -0.25), cloth = mixHex(P.accent, '#5a4030', 0.35), cx = 12;
    const atk = f === 3;
    // 腿
    for (const k of [-1, 1]) {
      const sw = side ? s * k * 1.3 : 0, lift = !side && s === k ? 0.5 : 0;
      C(g, limbPath([[cx + (side ? 0 : k * 1.2), 15.5], [cx + (side ? sw * 0.5 : k * 1.3), 18.5 - lift], [cx + (side ? sw : k * 1.3), G - 0.6 - lift]], [0.9, 0.8, 0.7]), k > 0 ? P.body : dark, { sh: 0.3 });
      C(g, E(cx + (side ? sw + 0.4 : k * 1.3), G - 0.4 - lift, side ? 1.1 : 0.8, 0.6), '#5a4030', { sh: 0.2 });
    }
    const arm = (k, near) => {
      const sx = cx + (side ? 0.2 * k : k * 2.6), sy = 11;
      const raise = atk && near;
      const hand = raise ? (side ? [cx + 3.8, 6.5] : [cx + k * 3.6, 7]) : [sx + (side ? -s * k * 1.2 : k * 0.6), 15.6];
      C(g, limbPath([[sx, sy], [(sx + hand[0]) / 2 + (side ? 0 : k * 0.5), (sy + hand[1]) / 2], hand], [0.75, 0.6, 0.55]), near ? P.body : dark, { sh: 0.3 });
      if (near) { // 木棒
        const c0 = raise ? [hand[0] - 0.6, hand[1] + 0.6] : [hand[0], hand[1] - 0.5], c1 = raise ? [hand[0] + (side ? 3.6 : k * 2.4), hand[1] - 3.4] : [hand[0] + (side ? 2.4 : k * 0.8), hand[1] + 3.4];
        C(g, limbPath([c0, c1], [0.4, 0.85]), '#8a5a34', { sh: 0.3, line: 0.1 });
      }
      C(g, E(hand[0], hand[1], 0.6, 0.6), P.body, { sh: 0.15 });
    };
    if (side) arm(-1, false);
    const torso = (g2) => { g2.moveTo(cx - 2.6, 10.6); g2.lineTo(cx + 2.6, 10.6); g2.quadraticCurveTo(cx + 3.4, 14, cx + 3.1, 16.4); g2.lineTo(cx - 3.1, 16.4); g2.quadraticCurveTo(cx - 3.4, 14, cx - 2.6, 10.6); g2.closePath(); };
    C(g, torso, cloth, { sh: 0.8, hi: 0.2 });
    pat(torso, [cx - 3.2, 10.6, cx + 3.2, 16.4]);
    C(g, poly(cx - 3.1, 14.2, cx + 3.1, 14.2, cx + 3.1, 15, cx - 3.1, 15), '#6a4a2a', { sh: 0, line: 0.08 });
    if (!side) { arm(-1, back); arm(1, !back); }
    // 头：大耳朵
    const hx = side ? cx + 0.6 : cx, hy = 7.2 - (atk ? 0.3 : 0);
    for (const k of side ? [-1] : [-1, 1]) {
      const long = V.ears === 'long' ? 1.6 : 0;
      C(g, leaf(hx + k * 2.4, hy, hx + k * (5 + long), hy - 1.6 - long * 0.5, 0.95, -k * 0.3), P.body, { sh: 0.4 });
    }
    C(g, E(hx, hy, 3.3, 3.1), P.body, { sh: 0.7, hi: 0.25 });
    if (V.horns) for (const k of side ? [1] : [-1, 1]) C(g, leaf(hx + k * 1.4, hy - 2.4, hx + k * 2.4, hy - 5, 0.55, k * 0.6), '#e8dcc0', { sh: 0.3 });
    if (V.hood) C(g, (g2) => { g2.moveTo(hx - 3.5, hy + 0.2); g2.bezierCurveTo(hx - 3.8, hy - 4.6, hx + 3.8, hy - 4.6, hx + 3.5, hy + 0.2); g2.quadraticCurveTo(hx, hy - 2.4, hx - 3.5, hy + 0.2); g2.closePath(); }, cloth, { sh: 0.5 });
    if (back) return;
    if (side) { eye(g, P, hx + 1.8, hy + 0.2, 0.6, 0.8); C(g, E(hx + 3, hy + 1, 0.7, 0.6), tone(P.body, 0.05), { sh: 0.2 }); }
    else { eye(g, P, hx - 1.3, hy + 0.2, 0.7, 0.85); eye(g, P, hx + 1.3, hy + 0.2, 0.7, 0.85); }
    g.strokeStyle = tone(P.body, -0.55); g.lineWidth = 0.25; g.beginPath(); g.moveTo(hx - 0.8 + (side ? 1.8 : 0), hy + 1.9); g.lineTo(hx + 0.8 + (side ? 1.8 : 0), hy + 1.9 + (atk ? 0.5 : 0)); g.stroke();
    if (side) arm(1, true);
  },

  treant({ g, P, V, f, side, back, pat }) {
    const sway = step(f) * 0.7, atk = f === 3, bark = P.body, leafC = P.accent, cx = 12;
    // 根脚
    for (const k of [-1, 1]) C(g, leaf(cx + k * 2, 18.5, cx + k * 4.8 + (k === step(f) ? 0.6 : 0), G - 0.2, 1.3, k * 0.4), tone(bark, -0.12), { sh: 0.4 });
    // 枝条手臂
    for (const k of side ? [1] : [-1, 1]) {
      const up = atk && (side || k > 0) ? -5 : 0;
      C(g, limbPath([[cx + k * 2.5, 12], [cx + k * 5, 11 + up * 0.5], [cx + k * 6.4, 8.5 + up]], [1.1, 0.8, 0.45]), bark, { sh: 0.4 });
      C(g, leaf(cx + k * 6.2, 9 + up, cx + k * 7.8, 6.8 + up, 0.9, 0.3), leafC, { sh: 0.3 });
    }
    const trunk = (g2) => { g2.moveTo(cx - 3.2, G - 1); g2.quadraticCurveTo(cx - 3.8, 13, cx - 2.6 + sway * 0.3, 7); g2.lineTo(cx + 2.6 + sway * 0.3, 7); g2.quadraticCurveTo(cx + 3.8, 13, cx + 3.2, G - 1); g2.quadraticCurveTo(cx, G - 0.2, cx - 3.2, G - 1); g2.closePath(); };
    C(g, trunk, bark, { sh: 1.1, hi: 0.2 });
    pat(trunk, [cx - 3.6, 7, cx + 3.6, G - 1]);
    g.strokeStyle = tone(bark, -0.35); g.lineWidth = 0.28;
    for (const x of [-1.6, 0.4, 1.8]) { g.beginPath(); g.moveTo(cx + x, 8.5); g.quadraticCurveTo(cx + x + 0.5, 13, cx + x - 0.2, 20); g.stroke(); }
    // 脸：树洞眼睛
    if (!back) {
      const fx = side ? cx + 1.6 : cx;
      for (const k of side ? [0] : [-1, 1]) { C(g, E(fx + k * 1.5, 11.5, 0.9, 1.1), tone(bark, -0.6), { sh: 0, line: 0.1 }); g.fillStyle = P.eyes; g.beginPath(); g.arc(fx + k * 1.5, 11.6, 0.42, 0, Math.PI * 2); g.fill(); }
      C(g, E(fx, 14.6, atk ? 1.3 : 1, atk ? 1 : 0.45), tone(bark, -0.6), { sh: 0, line: 0.1 });
    }
    // 树冠：几团扁平三色的叶簇
    const r = rng(hashStr(`treant|${V.puffs}|${leafC}`));
    for (let i = 0; i < V.puffs; i++) {
      const a = Math.PI * (1.05 + (i / (V.puffs - 1)) * 0.9), px = cx + Math.cos(a) * 5 + sway, py = 6.2 + Math.sin(a) * 3.2;
      C(g, E(px, py, 2.6 + r() * 0.8, 2.3 + r() * 0.5), i % 2 ? leafC : tone(leafC, -0.08), { sh: 0.9, hi: 0.3 });
    }
    C(g, E(cx + sway, 3.6, 3.4, 2.6), tone(leafC, 0.06), { sh: 0.9, hi: 0.35 });
    if (V.flowers) for (let i = 0; i < 4; i++) { g.fillStyle = i % 2 ? '#ffd0e0' : '#fff2a8'; g.beginPath(); g.arc(cx - 4 + i * 2.7 + sway, 4 + (i % 2) * 2.3, 0.55, 0, Math.PI * 2); g.fill(); }
  },

  golem({ g, P, V, f, side, back, pat }) {
    const s = step(f), smash = f === 3 ? 2.6 : 0, stone = P.body, dark = tone(stone, -0.22), cx = 12;
    for (const k of [-1, 1]) C(g, poly(cx + k * 1.2, 16.5, cx + k * 4.2, 16.5, cx + k * 4.4 + (side ? s * k : 0), G - (s === k ? 0.6 : 0), cx + k * 1.1 + (side ? s * k : 0), G - (s === k ? 0.6 : 0)), dark, { sh: 0.6 });
    const torso = poly(cx - 5.2, 7.5, cx + 5.2, 7.5, cx + 4.4, 17, cx - 4.4, 17);
    C(g, torso, stone, { sh: 1.4, hi: 0.3, line: 0.14 });
    pat(torso, [cx - 5, 7.5, cx + 5, 17]);
    // 符文
    g.strokeStyle = P.accent; g.lineWidth = 0.55; g.beginPath(); g.moveTo(cx, 9.5); g.lineTo(cx, 14.5); g.moveTo(cx - 2, 12); g.lineTo(cx + 2, 12); g.stroke();
    glow(g, cx, 12, 3, 3, rgba(P.accent, 0.5), 0.8);
    if (V.moss) C(g, (g2) => { g2.moveTo(cx - 5.2, 7.6); g2.lineTo(cx + 1, 7.6); g2.quadraticCurveTo(cx - 0.5, 9.4, cx - 2.2, 8.6); g2.quadraticCurveTo(cx - 4, 10, cx - 4.9, 9.2); g2.closePath(); }, '#6a9a4a', { sh: 0.3, line: 0.08 });
    // 头
    const hx = side ? cx + 1.2 : cx;
    C(g, poly(hx - 2.4, 3.2, hx + 2.4, 3, hx + 2.7, 7.6, hx - 2.7, 7.6), tone(stone, 0.05), { sh: 0.8, hi: 0.2 });
    if (!back) { if (side) eye(g, P, hx + 1.4, 5.2, 0.6, 0.5); else { eye(g, P, hx - 1.1, 5.3, 0.6, 0.5); eye(g, P, hx + 1.1, 5.3, 0.6, 0.5); } }
    // 手臂：大石块
    for (const k of side ? [1] : [-1, 1]) {
      const y = 8 + smash, x = cx + k * (side ? 1.5 : 6.3);
      C(g, E(x, 8.4, 2.3, 2), dark, { sh: 0.6, hi: 0.15 });
      C(g, poly(x - 1.6, 9.8, x + 1.6, 9.8, x + 1.9 + (side ? 1.5 : 0), 14.5 + smash, x - 1.9 + (side ? 1.5 : 0), 14.5 + smash), stone, { sh: 0.7 });
      C(g, E(x + (side ? 1.6 : 0), 15.6 + smash * 0.9, 2.2, 1.8), dark, { sh: 0.6, hi: 0.15 });
      if (V.shards) C(g, poly(x - 0.6, 7, x, 3.8 + y * 0, x + 0.8, 7), P.glow, { sh: 0.3, hi: 0.2 });
    }
  },

  skeleton({ g, P, V, f, side, back }) {
    const s = step(f), bone = P.body, dark = tone(bone, -0.3), atk = f === 3, cx = 12;
    const B = (pts, w = 0.45, c = bone) => C(g, limbPath(pts, pts.map(() => w)), c, { sh: 0.15, line: 0.12 });
    for (const k of [-1, 1]) { const sw = side ? s * k * 1.3 : 0; B([[cx + (side ? 0 : k * 1), 15.2], [cx + (side ? sw * 0.5 + 0.3 : k * 1.1), 18.6], [cx + (side ? sw : k * 1.1), G - 0.6]]); C(g, E(cx + (side ? sw + 0.4 : k * 1.1), G - 0.4, 0.8, 0.45), dark, { sh: 0.1 }); }
    C(g, E(cx, 15, 2, 0.9), bone, { sh: 0.3 }); // 骨盆
    B([[cx, 9.6], [cx, 15]], 0.35);
    for (let i = 0; i < 3; i++) { const y = 10.6 + i * 1.3, w = 2.4 - i * 0.3; C(g, (g2) => { g2.moveTo(cx - w, y + 0.6); g2.quadraticCurveTo(cx, y - 0.5, cx + w, y + 0.6); g2.quadraticCurveTo(cx, y + 0.1, cx - w, y + 0.6); g2.closePath(); }, bone, { sh: 0, line: 0.1 }); }
    for (const k of side ? [1] : [-1, 1]) {
      const raise = atk && (side || k > 0);
      const sx = cx + (side ? 0.2 : k * 2.3), hand = raise ? [cx + (side ? 3.4 : k * 3.2), 5.4] : [sx + (side ? -s * 1 : k * 0.5), 15.2];
      B([[sx, 10], [(sx + hand[0]) / 2 + (side ? 0 : k * 0.6), (10 + hand[1]) / 2], hand], 0.38);
      if (side || k > 0) { // 锈剑
        const t0 = raise ? [hand[0], hand[1] + 0.3] : [hand[0], hand[1] - 0.2], t1 = raise ? [hand[0] + (side ? 3.4 : k * 1.4), hand[1] - 4.6] : [hand[0] + (side ? 3.2 : k * 0.6), hand[1] + 4.2];
        C(g, limbPath([t0, t1], [0.5, 0.25]), mixHex(P.accent, '#c8ccd4', 0.5), { sh: 0.2, hi: 0.15, line: 0.1 });
        C(g, limbPath([[t0[0] - 0.9, t0[1]], [t0[0] + 0.9, t0[1]]], [0.25, 0.25]), '#7a5a3a', { sh: 0, line: 0.08 });
      }
    }
    // 头骨
    const hx = side ? cx + 0.7 : cx;
    C(g, E(hx, 6.1, 2.9, 2.7), bone, { sh: 0.6, hi: 0.25 });
    C(g, poly(hx - 1.6 + (side ? 1 : 0), 7.6, hx + 1.6 + (side ? 1 : 0), 7.6, hx + 1.3 + (side ? 1 : 0), 9.2 + (atk ? 0.4 : 0), hx - 1.3 + (side ? 1 : 0), 9.2 + (atk ? 0.4 : 0)), bone, { sh: 0.25, line: 0.1 });
    if (V.helmet) C(g, (g2) => { g2.moveTo(hx - 3.1, 6.2); g2.bezierCurveTo(hx - 3.2, 2.2, hx + 3.2, 2.2, hx + 3.1, 6.2); g2.lineTo(hx - 3.1, 6.2); g2.closePath(); }, '#8a7a6a', { sh: 0.6, hi: 0.2 });
    if (back) return;
    for (const x of side ? [1.6] : [-1.1, 1.1]) { C(g, E(hx + x, 6.6, 0.8, 0.85), '#1e1822', { sh: 0, line: 0.06 }); g.fillStyle = P.eyes; g.beginPath(); g.arc(hx + x, 6.7, 0.35, 0, Math.PI * 2); g.fill(); }
  },

  serpent({ g, P, V, f, side, back, pat }) {
    const sw = step(f) * 0.6, strike = f === 3 ? 2.2 : 0, belly = P.accent, cx = 12;
    const coil1 = E(cx, 19.6, 8, 2.8), coil2 = E(cx + 0.4, 17, 6, 2.4);
    C(g, coil1, P.body, { sh: 0.8, hi: 0.25 }); pat(coil1, [cx - 8, 16.8, cx + 8, 22.4]);
    C(g, coil2, tone(P.body, 0.06), { sh: 0.7, hi: 0.25 }); pat(coil2, [cx - 5.6, 14.6, cx + 6.4, 19.4]);
    const nx = (side ? cx + 1.5 + strike : cx) + sw, hy = 6.2 - strike * 0.6;
    const hx = side ? nx + 2 + strike * 0.6 : nx;
    const neck = [[cx + (side ? -1 : 0), 16.4], [nx - (side ? 0.6 : 0), 11.5], [hx - (side ? 1.2 : 0), hy + 1.6]];
    C(g, limbPath(neck, [2, 1.6, 1.4]), P.body, { sh: 0.6, hi: 0.2 });
    if (!back) C(g, limbPath(neck.map(([x, y]) => [x + (side ? 0.9 : 0), y]), [0.9, 0.75, 0.6]), belly, { sh: 0.2, line: 0.08 });
    if (V.hood && !side) C(g, (g2) => { g2.moveTo(hx, hy - 1.6); g2.bezierCurveTo(hx - 5, hy - 0.4, hx - 4.6, hy + 5, hx - 1, hy + 5.4); g2.lineTo(hx + 1, hy + 5.4); g2.bezierCurveTo(hx + 4.6, hy + 5, hx + 5, hy - 0.4, hx, hy - 1.6); g2.closePath(); }, tone(P.body, -0.1), { sh: 0.6 });
    C(g, E(hx, hy, side ? 3.2 : 2.6, 2.1), P.body, { sh: 0.6, hi: 0.25 });
    if (V.horns) for (const k of side ? [-1] : [-1, 1]) C(g, leaf(hx + k * 1.2, hy - 1.5, hx + k * 2.4 - (side ? 1 : 0), hy - 4, 0.45, k * 0.5), '#e8dcc0', { sh: 0.2 });
    if (back) return;
    if (side) { eye(g, P, hx + 0.8, hy - 0.5, 0.6, 0.7); if (f === 3) { g.strokeStyle = '#ff4a6a'; g.lineWidth = 0.3; g.beginPath(); g.moveTo(hx + 3, hy + 0.6); g.lineTo(hx + 4.8, hy + 0.9); g.lineTo(hx + 5.4, hy + 0.3); g.moveTo(hx + 4.8, hy + 0.9); g.lineTo(hx + 5.4, hy + 1.5); g.stroke(); } }
    else { eye(g, P, hx - 1.1, hy - 0.3, 0.6, 0.7); eye(g, P, hx + 1.1, hy - 0.3, 0.6, 0.7); if (f === 3) { g.strokeStyle = '#ff4a6a'; g.lineWidth = 0.3; g.beginPath(); g.moveTo(hx, hy + 1.6); g.lineTo(hx, hy + 3.4); g.stroke(); } }
  },

  eye({ g, P, V, f, side, back, pat }) {
    const bob = f === 1 ? -0.8 : f === 2 ? 0.6 : 0, open = f === 3 ? 1 : 0, cx = 12, cy = 9.8 + bob;
    const tc = tone(P.accent, -0.25);
    for (let i = 0; i < V.tentacles; i++) {
      const x = cx - 4 + (i / (V.tentacles - 1)) * 8, wav = Math.sin(i * 1.7 + f * 1.4) * 1.2;
      C(g, leaf(x, cy + 4.5, x + wav + (x - cx) * 0.25, G - 1.2 - (i % 2) * 1.4, 0.75, wav * 0.6), tc, { sh: 0.3 });
    }
    if (V.shards) for (let i = 0; i < 5; i++) { const a = Math.PI * (1.1 + i * 0.2); C(g, leaf(cx + Math.cos(a) * 6, cy + Math.sin(a) * 6, cx + Math.cos(a) * 8.6, cy + Math.sin(a) * 8.6, 0.6), tone(P.body, -0.25), { sh: 0.2 }); }
    const ball = E(cx, cy, 6.8, 6.6);
    C(g, ball, P.body, { sh: 1.2, hi: 0.4 });
    pat(ball, [cx - 6.8, cy - 6.6, cx + 6.8, cy + 6.6]);
    if (back) { g.strokeStyle = rgba(tone(P.accent, -0.2), 0.6); g.lineWidth = 0.3; for (const a of [0.5, 1.3, 2.2]) { g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * 6, cy - Math.sin(a) * 5); g.stroke(); } return; }
    const ix = side ? cx + 2.8 : cx, ir = 3.3 + open * 0.6;
    C(g, E(ix, cy + 0.2, side ? ir * 0.75 : ir, ir), P.accent, { sh: 0.6, line: 0.12 });
    C(g, E(ix + (side ? 0.4 : 0), cy + 0.2, (side ? 0.9 : 1.3) * (1 - open * 0.3), 1.7 + open * 0.4), P.eyes, { sh: 0, line: 0 });
    g.fillStyle = '#fff'; g.beginPath(); g.ellipse(ix - 1.2, cy - 1.3, 0.9, 0.7, -0.4, 0, Math.PI * 2); g.fill();
    // 上眼睑
    if (!open) C(g, (g2) => { g2.moveTo(cx - 6.6, cy - 1.4); g2.bezierCurveTo(cx - 5, cy - 7.4, cx + 5, cy - 7.4, cx + 6.6, cy - 1.4); g2.quadraticCurveTo(cx, cy - 4, cx - 6.6, cy - 1.4); g2.closePath(); }, tone(P.body, -0.18), { sh: 0.4 });
    if (V.eyes4) for (const k of [-1, 1]) { C(g, E(cx + k * 5.2, cy + 3.8, 1, 1), P.accent, { sh: 0.2 }); g.fillStyle = P.eyes; g.beginPath(); g.arc(cx + k * 5.2, cy + 3.8, 0.45, 0, Math.PI * 2); g.fill(); }
  },

  wisp({ g, P, f, side, back, pat }) {
    const bob = f === 1 ? -0.8 : f === 2 ? 0.8 : 0, cx = 12, cy = 9 + bob;
    glow(g, cx, cy + 2, 9, 9, rgba(P.glow, 0.45));
    const tail = [0, 1, 2].map((i) => Math.sin(f * 1.3 + i * 2) * 1.2);
    const body = (g2) => {
      g2.moveTo(cx - 5.2, cy + 1);
      g2.bezierCurveTo(cx - 5.6, cy - 6.2, cx + 5.6, cy - 6.2, cx + 5.2, cy + 1);
      g2.quadraticCurveTo(cx + 4.6, cy + 6, cx + 2.6 + tail[0], cy + 9.6);
      g2.quadraticCurveTo(cx + 1.6, cy + 7.4, cx + tail[1], cy + 11);
      g2.quadraticCurveTo(cx - 1.4, cy + 7.6, cx - 2.8 + tail[2], cy + 10.2);
      g2.quadraticCurveTo(cx - 4.8, cy + 6, cx - 5.2, cy + 1);
      g2.closePath();
    };
    C(g, body, P.body, { sh: 0.9, hi: 0.5, line: 0.14 });
    pat(body, [cx - 5.4, cy - 5, cx + 5.4, cy + 10]);
    g.fillStyle = rgba(tone(P.glow, 0.3), 0.8); g.beginPath(); g.ellipse(cx - 2.2, cy - 2.6, 1.6, 0.9, -0.5, 0, Math.PI * 2); g.fill();
    if (back) return;
    const ex = side ? [cx + 1.4, cx + 3.8] : [cx - 1.9, cx + 1.9];
    for (const x of ex) eye(g, P, x, cy - 0.4, 0.75, 1.1);
  },

  warden({ g, P, V, f, side, back, pat }) {
    const sway = step(f) * 0.6, atk = f === 3, cx = 12;
    // 新月
    C(g, (g2) => { g2.arc(cx, 2.7, 1.9, Math.PI * 0.15, Math.PI * 0.85, true); g2.arc(cx, 1.8, 1.6, Math.PI * 0.8, Math.PI * 0.2, false); g2.closePath(); }, P.glow, { sh: 0.2, line: 0.08 });
    glow(g, cx, 2.2, 3.2, 3.2, rgba(P.glow, 0.5));
    // 法杖（在前手）
    const staff = () => {
      const sx = side ? cx + 3.6 + (atk ? 1.6 : 0) : cx + 5, top = atk ? 3.2 : 5.5;
      C(g, limbPath([[sx, G - 0.5 - (atk ? 2 : 0)], [sx + (atk && side ? 1.2 : 0), top]], [0.32, 0.32]), '#5a4a6a', { sh: 0.1, line: 0.08 });
      C(g, poly(sx + (atk && side ? 1.2 : 0), top - 2.4, sx + 0.9 + (atk && side ? 1.2 : 0), top - 0.6, sx + (atk && side ? 1.2 : 0), top + 0.6, sx - 0.9 + (atk && side ? 1.2 : 0), top - 0.6), P.glow, { sh: 0.3, hi: 0.25 });
      glow(g, sx + (atk && side ? 1.2 : 0), top - 0.8, atk ? 3.6 : 2.4, atk ? 3.6 : 2.4, rgba(P.glow, 0.55));
    };
    if (back) staff();
    const robe = (g2) => { g2.moveTo(cx - 2.6, 6.5); g2.lineTo(cx + 2.6, 6.5); g2.quadraticCurveTo(cx + 4.2, 13, cx + 5.4 + sway, G - 0.4); g2.quadraticCurveTo(cx, G + 0.4, cx - 5.4 + sway, G - 0.4); g2.quadraticCurveTo(cx - 4.2, 13, cx - 2.6, 6.5); g2.closePath(); };
    C(g, robe, P.body, { sh: 1.2, hi: 0.25 });
    pat(robe, [cx - 5, 6.5, cx + 5, G]);
    g.strokeStyle = P.glow; g.lineWidth = 0.35; g.beginPath(); g.moveTo(cx - 5.2 + sway, G - 1.2); g.quadraticCurveTo(cx, G - 0.4, cx + 5.2 + sway, G - 1.2); g.stroke();
    if (!back) C(g, limbPath([[cx, 7.5], [cx + sway * 0.5, G - 1]], [0.5, 0.8]), tone(P.body, 0.22), { sh: 0.2, line: 0.08 });
    // 兜帽
    const hx = side ? cx + 0.8 : cx;
    C(g, (g2) => { g2.moveTo(hx - 3.4, 8.2); g2.bezierCurveTo(hx - 3.8, 2.4, hx + 3.8, 2.4, hx + 3.4, 8.2); g2.quadraticCurveTo(hx, 9.2, hx - 3.4, 8.2); g2.closePath(); }, tone(P.body, -0.08), { sh: 0.7, hi: 0.2 });
    if (!back) {
      const fx = side ? hx + 1.2 : hx;
      C(g, E(fx, 6.2, side ? 1.6 : 2.2, 1.9), '#120c22', { sh: 0, line: 0.06 });
      for (const x of side ? [fx + 0.6] : [fx - 0.9, fx + 0.9]) { g.fillStyle = P.eyes; g.beginPath(); g.ellipse(x, 6.3, 0.45, 0.3, 0, 0, Math.PI * 2); g.fill(); }
      staff();
    }
  },
};

/** 四足兽与影犬：侧面是横着的身体 + 四条腿 + 尾巴 + 带吻部的头；正面是胸口 + 前腿 + 头 */
function quadruped({ g, P, V, f, side, back, pat }, lean) {
  const s = step(f), lunge = f === 3 ? 1.6 : 0, dark = tone(P.body, -0.22), mane = lean ? tone(P.body, -0.25) : P.accent;
  const bw = lean ? 5.6 : 6.4, bh = lean ? 3 : 3.7;
  const legW = lean ? [0.85, 0.65, 0.55] : [1.1, 0.85, 0.7];
  if (side) {
    const leg = (x, k, far) => { const sw = s * k * 1.2; C(g, limbPath([[x, 14.5], [x + sw * 0.5 + 0.2, 18.4], [x + sw, G - 0.4]], legW), far ? dark : P.body, { sh: 0.3 }); C(g, E(x + sw + 0.4, G - 0.3, 0.9, 0.45), tone(P.body, -0.4), { sh: 0 }); };
    leg(6.8, -1, true); leg(15, 1, true);
    // 尾巴
    const tail = V.tail === 'bushy' ? leaf(6, 13, 1.2, 9.4 - s * 0.6, 1.5, -0.8) : V.tail === 'thin' ? leaf(6, 13, 1.6, 11 - s * 0.6, 0.6, -0.8) : leaf(6, 13, 3.8, 12, 1, -0.3);
    C(g, tail, lean ? P.body : mane, { sh: 0.4 });
    const body = E(10.8, 14.6, bw, bh, -0.05);
    C(g, body, P.body, { sh: 1, hi: 0.3 });
    pat(body, [10.8 - bw, 14.6 - bh, 10.8 + bw, 14.6 + bh]);
    if (!lean) C(g, E(11, 16.6, 4.2, 1.4), mixHex(P.accent, '#fff4e0', 0.3), { sh: 0.2, line: 0.08 });
    leg(8.6, 1, false); leg(16.4, -1, false);
    const hx = 17.6 + lunge, hy = 10.2 - (f === 3 ? 0.4 : 0);
    // 鬃毛 / 脖子
    C(g, leaf(14.4, 14, hx - 0.4, hy - 0.4, lean ? 1.9 : 2.4, -0.4), lean ? P.body : mane, { sh: 0.5 });
    const ear = (x, y) => V.ears === 'round' && !lean ? E(x, y, 0.9, 0.9) : leaf(x, y + 1.2, x - 0.6 + (lean ? 0.2 : 0), y - (V.ears === 'long' || lean ? 2.4 : 1.4), 0.8, 0.2);
    C(g, ear(hx - 1.6, hy - 2.2), dark, { sh: 0.3 });
    C(g, E(hx, hy, 3, 2.6), P.body, { sh: 0.6, hi: 0.25 });
    C(g, ear(hx - 0.4, hy - 2.4), P.body, { sh: 0.3 });
    if (V.horns) C(g, leaf(hx - 0.2, hy - 1.6, hx - 2.4 - V.horns, hy - 4.6, 0.6, 1), '#ece0c4', { sh: 0.3 });
    C(g, E(hx + 2.6, hy + 1.1, 2, 1.3 + (f === 3 ? 0.3 : 0)), lean ? P.body : mixHex(P.accent, '#fff4e0', 0.25), { sh: 0.4 });
    C(g, E(hx + 4.4, hy + 0.6, 0.55, 0.45), '#2a1e1e', { sh: 0, line: 0.06 });
    if (f === 3) { C(g, E(hx + 3, hy + 2.3, 1.4, 0.6), '#5a1e24', { sh: 0, line: 0.08 }); g.fillStyle = '#fff'; g.fillRect(hx + 2.4, hy + 1.8, 0.4, 0.6); g.fillRect(hx + 3.6, hy + 1.8, 0.4, 0.6); }
    eye(g, P, hx + 0.9, hy - 0.4, 0.55, 0.7);
    return;
  }
  // 正面 / 背面
  const lift = f === 3 ? -0.6 : 0;
  for (const k of [-1, 1]) C(g, limbPath([[12 + k * 3.4, 15], [12 + k * 3.5, 19], [12 + k * 3.4, G - 0.4 - (s === k ? 0.5 : 0)]], legW), dark, { sh: 0.3 });
  const body = E(12, 15.2, bw * 0.78, 4.4);
  C(g, body, P.body, { sh: 1, hi: 0.3 });
  pat(body, [12 - bw * 0.78, 10.8, 12 + bw * 0.78, 19.6]);
  for (const k of [-1, 1]) { C(g, limbPath([[12 + k * 1.8, 16], [12 + k * 1.9, 19.4], [12 + k * 1.9, G - 0.4 - (s === -k ? 0.5 : 0)]], legW), P.body, { sh: 0.3 }); C(g, E(12 + k * 1.9, G - 0.3, 0.9, 0.5), tone(P.body, -0.4), { sh: 0 }); }
  if (back) { C(g, (V.tail === 'thin' ? leaf(12, 13, 12.6, 7.6, 0.6, 0.5) : leaf(12, 13.5, 12.4, 7.4, 1.4, 0.6)), lean ? P.body : mane, { sh: 0.4 }); }
  if (!back && !lean) C(g, E(12, 13.6, 2.8, 2.6), mixHex(P.accent, '#fff4e0', 0.3), { sh: 0.3, line: 0.08 });
  const hy = 9 + lift;
  for (const k of [-1, 1]) {
    const ex = 12 + k * 2.3;
    C(g, V.ears === 'round' && !lean ? E(ex, hy - 2.6, 1, 1) : leaf(ex, hy - 1.6, ex + k * 0.7, hy - (V.ears === 'long' || lean ? 5.2 : 4.2), 0.95, -k * 0.2), dark, { sh: 0.3 });
    if (V.horns) C(g, leaf(12 + k * 1.2, hy - 2.2, 12 + k * (3 + V.horns), hy - 5.2, 0.55, -k * 0.8), '#ece0c4', { sh: 0.3 });
  }
  C(g, E(12, hy, 3.4, 3), P.body, { sh: 0.7, hi: 0.25 });
  if (back) return;
  C(g, E(12, hy + 1.6, 1.9, 1.3 + (f === 3 ? 0.4 : 0)), lean ? tone(P.body, 0.1) : mixHex(P.accent, '#fff4e0', 0.25), { sh: 0.3 });
  C(g, E(12, hy + 0.9, 0.6, 0.45), '#2a1e1e', { sh: 0, line: 0.06 });
  if (f === 3) { C(g, E(12, hy + 2.3, 1.2, 0.5), '#5a1e24', { sh: 0, line: 0.08 }); }
  eye(g, P, 10.6, hy - 0.6, 0.65, 0.8); eye(g, P, 13.4, hy - 0.6, 0.65, 0.8);
}

// ---------------------------------------------------------------- 花纹
function painterOf(g, kind, col, glowCol, seed) {
  return (path, [x0, y0, x1, y1]) => {
    if (!kind || kind === 'plain') return;
    const r = rng(seed + x0 * 7 + y0);
    const w = x1 - x0, h = y1 - y0;
    if (kind === 'crystal') { // 背上冒出几根晶体（不裁剪）
      for (let i = 0; i < 3; i++) { const x = x0 + w * (0.3 + i * 0.2), y = y0 + h * 0.12, hh = 2 + r() * 1.6; C(g, poly(x - 0.7, y + 0.6, x, y - hh, x + 0.7, y + 0.6), glowCol, { sh: 0.3, hi: 0.2, line: 0.1 }); }
      return;
    }
    g.save(); g.beginPath(); path(g); g.clip();
    if (kind === 'spots') { g.fillStyle = col; for (let i = 0; i < 6; i++) { g.beginPath(); g.ellipse(x0 + r() * w, y0 + r() * h, 0.6 + r() * 0.7, 0.5 + r() * 0.5, 0, 0, Math.PI * 2); g.fill(); } }
    if (kind === 'stripes') { g.fillStyle = col; for (let x = x0 + 1; x < x1; x += 2.6) { g.beginPath(); g.moveTo(x, y0 - 1); g.lineTo(x + 1.1, y0 - 1); g.lineTo(x + 0.2, y1 + 1); g.lineTo(x - 0.9, y1 + 1); g.closePath(); g.fill(); } }
    if (kind === 'bone') { g.strokeStyle = col; g.lineWidth = 0.4; for (let y = y0 + 1.2; y < y1; y += 1.6) { g.beginPath(); g.moveTo(x0, y); g.quadraticCurveTo((x0 + x1) / 2, y - 0.8, x1, y); g.stroke(); } }
    if (kind === 'ember') for (let i = 0; i < 9; i++) { g.fillStyle = i % 2 ? '#ffd84a' : '#ff6a2a'; g.beginPath(); g.arc(x0 + r() * w, y0 + r() * h, 0.3 + r() * 0.35, 0, Math.PI * 2); g.fill(); }
    g.restore();
  };
}

function frameCanvas(plan, P, V, look, dir, f) {
  const c = makeCanvas(MON_W * RES, MON_H * RES);
  const g = c.getContext('2d');
  g.scale(RES, RES);
  g.lineJoin = 'round'; g.lineCap = 'round';
  const patCol = look.pattern === 'bone' ? tone(P.body, 0.25) : look.pattern === 'stripes' ? tone(P.body, -0.3) : mixHex(P.accent, P.body, 0.25);
  const pat = painterOf(g, look.pattern, patCol, P.glow, hashStr(look.bodyPlan || ''));
  plan({ g, P, V, dir, f, side: dir === 'right', back: dir === 'up', pat });
  outline(c, RES * 0.26);
  c.lw = MON_W; c.lh = MON_H;
  return c;
}

/** 生成一套怪物精灵：{ down: [4 帧], up, right, left, palette } */
export function buildMonster(look = {}) {
  const plan = PLANS[look.bodyPlan] || PLANS.humanoid;
  const P = paletteOf(look), V = monsterParts(look);
  const res = { palette: P, parts: V };
  for (const dir of ['down', 'up', 'right']) res[dir] = [0, 1, 2, 3].map((f) => frameCanvas(plan, P, V, look, dir, f));
  res.left = res.right.map((src) => {
    const c = makeCanvas(src.width, src.height);
    const g = c.getContext('2d');
    g.translate(src.width, 0); g.scale(-1, 1); g.drawImage(src, 0, 0);
    c.lw = MON_W; c.lh = MON_H;
    return c;
  });
  return res;
}
