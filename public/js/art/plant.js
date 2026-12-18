// 植物：种子驱动的分枝生长（L-system 式的递归分叉 + 管道模型的枝粗），叶子是一团团「叶簇」。
// 画法是日式动画背景（洛奇提尔科内尔那种圆滚滚的树）：叶簇是带扇贝边的色块，
// 暗部 → 中间色 → 亮部三层平涂、硬边，不点杂乱的笔触；线条是同色系深色。
import { rng } from './rng.js';
import { ramp, tone, rgba, jitter, mixHex } from './color.js';
import { makeCanvas, shadeFill, outline, ellipsePath } from './paint.js';
import { TREE_SPECIES } from './catalog.js';

/** 树的画布（逻辑尺寸）与树根在画布里的位置；渲染器按树根对齐到格子 */
export const TREE_W = 104, TREE_H = 120, BASE_X = 52, BASE_Y = 108;
const RES = 2;

/** 递归长枝：返回枝段（画树干）和枝梢（挂叶簇） */
function grow(r, sp) {
  const segs = [], tips = [];
  const P = {
    round: { trunk: 30, spread: 0.5, depth: 3, shrink: 0.7, lift: 0 },
    wide: { trunk: 22, spread: 0.78, depth: 3, shrink: 0.74, lift: 0.1 },
    tall: { trunk: 36, spread: 0.32, depth: 3, shrink: 0.72, lift: 0 },
    droop: { trunk: 30, spread: 0.62, depth: 2, shrink: 0.78, lift: -0.25 },
    tiers: { trunk: 70, spread: 0, depth: 0, shrink: 0, lift: 0 },
  }[sp.crown];
  const k = sp.size * (0.9 + r() * 0.2);
  const branch = (x, y, a, len, w, d) => {
    const bend = (r() - 0.5) * 0.35;
    const ex = x + Math.cos(a) * len, ey = y + Math.sin(a) * len;
    const cx = (x + ex) / 2 + Math.cos(a + Math.PI / 2) * len * bend * 0.4, cy = (y + ey) / 2 + Math.sin(a + Math.PI / 2) * len * bend * 0.4;
    segs.push({ x, y, cx, cy, ex, ey, w0: w, w1: w * 0.72 });
    if (d <= 0) { tips.push([ex, ey, len]); return; }
    const n = d === P.depth ? 3 : r() < 0.4 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0 : i / (n - 1) - 0.5;
      const na = a + t * P.spread * 2 + (r() - 0.5) * 0.3 + P.lift * Math.sign(t || 1);
      branch(ex, ey, na, len * P.shrink * (0.85 + r() * 0.3), w * 0.66, d - 1);
    }
  };
  branch(BASE_X, BASE_Y, -Math.PI / 2 + (r() - 0.5) * 0.12, P.trunk * k * 0.75, 7.5 * sp.size, P.depth);
  return { segs, tips, k, P };
}

function drawSegs(g, segs, bark) {
  const R = ramp(bark);
  for (const s of segs) {
    // 一段渐细的枝：两条边各自走一条二次曲线
    const a = Math.atan2(s.ey - s.y, s.ex - s.x) + Math.PI / 2;
    const nx = Math.cos(a), ny = Math.sin(a);
    g.beginPath();
    g.moveTo(s.x + nx * s.w0 / 2, s.y + ny * s.w0 / 2);
    g.quadraticCurveTo(s.cx + nx * (s.w0 + s.w1) / 4, s.cy + ny * (s.w0 + s.w1) / 4, s.ex + nx * s.w1 / 2, s.ey + ny * s.w1 / 2);
    g.lineTo(s.ex - nx * s.w1 / 2, s.ey - ny * s.w1 / 2);
    g.quadraticCurveTo(s.cx - nx * (s.w0 + s.w1) / 4, s.cy - ny * (s.w0 + s.w1) / 4, s.x - nx * s.w0 / 2, s.y - ny * s.w0 / 2);
    g.closePath();
    g.fillStyle = R.shadow; g.fill();
    // 受光的左半边：同一段枝、右边线往里收（赛璐璐的硬边明暗）
    g.beginPath();
    g.moveTo(s.x + nx * s.w0 / 2, s.y + ny * s.w0 / 2);
    g.quadraticCurveTo(s.cx + nx * (s.w0 + s.w1) / 4, s.cy + ny * (s.w0 + s.w1) / 4, s.ex + nx * s.w1 / 2, s.ey + ny * s.w1 / 2);
    g.lineTo(s.ex - nx * s.w1 * 0.05, s.ey - ny * s.w1 * 0.05);
    g.quadraticCurveTo(s.cx - nx * (s.w0 + s.w1) * 0.02, s.cy - ny * (s.w0 + s.w1) * 0.02, s.x - nx * s.w0 * 0.1, s.y - ny * s.w0 * 0.1);
    g.closePath();
    g.fillStyle = R.base; g.fill();
  }
}

/** 一团叶簇：若干个重叠的圆（puff），返回圆心列表 */
function cluster(r, x, y, rad) {
  // 少而大的叶团（动画背景里圆滚滚的树冠），不是一堆碎泡泡
  const puffs = [[x, y, rad * 0.82]];
  const n = 3 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + r() * 0.8, d = rad * (0.4 + r() * 0.3);
    puffs.push([x + Math.cos(a) * d, y + Math.sin(a) * d * 0.8, rad * (0.5 + r() * 0.22)]);
  }
  return puffs;
}

/** 叶簇上色：暗部垫底 → 中间色往左上挪 → 亮部扇贝边 → 几笔叶簇的分界线（都是硬边平涂） */
function paintFoliage(g, r, puffs, sp, box) {
  const leaf = jitter(sp.leaf, (r() - 0.5) * 10, (r() - 0.5) * 0.05);
  const L = ramp(leaf);
  const [x0, y0, x1, y1] = box;
  const litOf = (x, y) => ((x - x0) / (x1 - x0)) * 0.6 + (y - y0) / (y1 - y0);
  const fillPuffs = (list, dx, dy, k, color) => { g.fillStyle = color; g.beginPath(); for (const [x, y, rr] of list) { g.moveTo(x + dx * rr + rr * k, y + dy * rr); g.arc(x + dx * rr, y + dy * rr, rr * k, 0, Math.PI * 2); } g.fill(); };
  fillPuffs(puffs, 0.06, 0.12, 1.0, mixHex(L.deep, '#2a3a5a', 0.15));
  fillPuffs(puffs, 0, 0, 0.94, L.shadow);
  const lit = puffs.filter(([x, y]) => litOf(x, y) < 1.0);
  fillPuffs(lit, -0.16, -0.2, 0.8, L.base);
  const top = lit.filter(([x, y]) => litOf(x, y) < 0.62);
  fillPuffs(top, -0.3, -0.38, 0.5, L.light);
  // 叶簇的分界：每团叶子下沿一笔弧线（动画背景里常见的简写）
  g.strokeStyle = rgba(L.deep, 0.55); g.lineWidth = 0.7; g.lineCap = 'round';
  for (const [x, y, rr] of puffs) {
    if (r() < 0.45) continue;
    g.beginPath(); g.arc(x - rr * 0.1, y - rr * 0.15, rr * 0.62, Math.PI * 0.2, Math.PI * 0.75); g.stroke();
  }
  // 少量小高光叶（亮部里几片尖叶）
  g.fillStyle = rgba(L.glint, 0.85);
  for (const [x, y, rr] of top) {
    if (r() < 0.5) continue;
    const px = x - rr * 0.45, py = y - rr * 0.5;
    g.beginPath(); g.moveTo(px - 1.6, py + 0.6); g.quadraticCurveTo(px, py - 1.2, px + 1.6, py + 0.2); g.quadraticCurveTo(px, py - 0.1, px - 1.6, py + 0.6); g.fill();
  }
  if (sp.bloom) {
    const B = ramp(sp.bloom);
    for (const [x, y, rr] of puffs) for (let i = 0; i < rr * 1.1; i++) {
      const a = r() * Math.PI * 2, d = rr * Math.sqrt(r()) * 0.9;
      const px = x + Math.cos(a) * d, py = y + Math.sin(a) * d;
      const litK = (px - x0) / (x1 - x0) * 0.6 + (py - y0) / (y1 - y0);
      g.fillStyle = litK < 0.7 ? B.glint : litK < 1 ? B.light : B.base;
      if (i > rr * 0.6) continue; // 花比以前少、更干净
      ellipsePath(g, px, py, 1.4, 1.2); g.fill();
    }
  }
  if (sp.fruit) for (let i = 0; i < 6; i++) {
    const [x, y, rr] = puffs[Math.floor(r() * puffs.length)];
    const px = x + (r() - 0.5) * rr, py = y + (r() - 0.3) * rr;
    ellipsePath(g, px, py, 1.6, 1.6); shadeFill(g, sp.fruit, [px - 2, py - 2, px + 2, py + 2]);
    g.fillStyle = 'rgba(255,255,255,.7)'; ellipsePath(g, px - 0.5, py - 0.6, 0.45, 0.45); g.fill();
  }
}

function drawPine(g, r, sp, k) {
  const L = ramp(jitter(sp.leaf, (r() - 0.5) * 8, (r() - 0.5) * 0.04));
  const tiers = 5, top = BASE_Y - 72 * k, bottom = BASE_Y - 14;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1); // 0 = 顶层
    const y1 = top + (bottom - top) * (0.22 + t * 0.78), y0 = y1 - (16 + t * 6) * k;
    const half = (6 + t * 22) * k;
    const teeth = 5 + i;
    const edge = [];
    for (let j = 0; j <= teeth; j++) { const u = j / teeth; edge.push([BASE_X - half + u * half * 2, y1 + (j % 2 ? 2.5 : -1) + Math.sin(u * Math.PI) * 2.5]); }
    const path = () => { g.beginPath(); g.moveTo(BASE_X + (r() - 0.5), y0 - 3); for (const p of edge.slice().reverse()) g.lineTo(p[0], p[1]); g.closePath(); };
    path();
    g.fillStyle = L.shadow; g.fill();
    g.save(); g.clip();
    g.fillStyle = L.base; g.beginPath(); g.moveTo(BASE_X - half - 2, y0 - 4); g.lineTo(BASE_X + half * 0.25, y0 - 4); g.lineTo(BASE_X - half * 0.1, y1 + 4); g.lineTo(BASE_X - half - 2, y1 + 4); g.fill();
    g.fillStyle = L.light; g.beginPath(); g.moveTo(BASE_X - half - 2, y0 - 4); g.lineTo(BASE_X - half * 0.1, y0 - 4); g.lineTo(BASE_X - half * 0.55, y1 - 2); g.lineTo(BASE_X - half - 2, y1 - 2); g.fill();
    g.restore();
    // 下沿的暗边 + 针叶笔触
    g.strokeStyle = rgba(L.deep, 0.6); g.lineWidth = 1.2; g.beginPath(); for (const [j, p] of edge.entries()) j ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]); g.stroke();

  }
}

/** 一棵树：{ trunk, canopy }（两张图分开，树冠可以随风摆而树干不动），逻辑尺寸 TREE_W×TREE_H，RES 倍栅格化 */
/**
 * variant：奇幻地貌的树木变体（只在带 biomes 的 layout-v1 地图上用）：
 *   autumn 金秋：叶子换成金黄 / 橙 / 赭红，阔叶树树干换成白桦的灰白树皮与深色横纹
 *   forest 森林：叶子更深更沉
 */
export function buildTree(kind, v = 0, variant = null) {
  const list = TREE_SPECIES[kind] || TREE_SPECIES.oak;
  let sp = list[Math.floor(v * list.length) % list.length];
  if (variant === 'autumn' && kind !== 'pine') {
    const warm = ['#e0a52e', '#d98a2b', '#c9682c', '#d9b43c'][Math.floor(v * 4) % 4];
    sp = { ...sp, leaf: warm, bloom: undefined, fruit: undefined, trunk: kind === 'oak' ? '#d8d2c4' : sp.trunk, birch: kind === 'oak' };
  } else if (variant === 'forest') {
    sp = { ...sp, leaf: mixHex(sp.leaf, '#1f4a2c', 0.35) };
  }
  const r = rng(Math.floor(v * 1e6) + kind.length * 7919);
  const trunk = makeCanvas(TREE_W * RES, TREE_H * RES), canopy = makeCanvas(TREE_W * RES, TREE_H * RES);
  const tg = trunk.getContext('2d'), cg = canopy.getContext('2d');
  tg.scale(RES, RES); cg.scale(RES, RES);
  const { segs, tips, k } = grow(r, sp);
  // 树根的阴影与根脚
  if (sp.crown === 'tiers') {
    drawSegs(tg, [{ x: BASE_X, y: BASE_Y, cx: BASE_X, cy: BASE_Y - 30, ex: BASE_X, ey: BASE_Y - 40, w0: 6.5, w1: 4 }], sp.trunk);
    drawPine(cg, r, sp, k * sp.size);
  } else {
    drawSegs(tg, segs, sp.trunk);
    if (sp.birch) {
      // 白桦树皮：树干上几道深色横纹
      tg.fillStyle = 'rgba(50,42,38,.7)';
      for (const s of segs.slice(0, 3)) for (let k = 0.2; k < 0.9; k += 0.22) {
        const mx = s.x + (s.ex - s.x) * k, my = s.y + (s.ey - s.y) * k, ww = s.w0 * (1 - k * 0.3);
        tg.fillRect(mx - ww * 0.35, my, ww * (0.35 + r() * 0.3), 1.1);
      }
    }
    const puffs = [];
    for (const [x, y, len] of tips) puffs.push(...cluster(r, x, y - 2, (sp.crown === 'droop' ? 10 : 12.5) + len * 0.3));
    const xs = puffs.map((p) => p[0]), ys = puffs.map((p) => p[1]);
    const box = [Math.min(...xs) - 10, Math.min(...ys) - 10, Math.max(...xs) + 10, Math.max(...ys) + 10];
    paintFoliage(cg, r, puffs, sp, box);
    if (sp.crown === 'droop') {
      // 垂枝：从叶簇底部垂下的细柳条
      const L = ramp(sp.leaf);
      for (let i = 0; i < 26; i++) {
        const [x, y, rr] = puffs[Math.floor(r() * puffs.length)];
        const len = 10 + r() * 16;
        cg.strokeStyle = i % 3 ? rgba(L.base, 0.9) : rgba(L.light, 0.9); cg.lineWidth = 1.1; cg.lineCap = 'round';
        cg.beginPath(); cg.moveTo(x, y + rr * 0.3); cg.quadraticCurveTo(x + (r() - 0.5) * 6, y + len * 0.6, x + (r() - 0.5) * 4, y + rr * 0.3 + len); cg.stroke();
      }
    }
  }
  outline(trunk, RES * 0.6);
  // 树根的投影最后垫在下面（不描线）
  tg.globalCompositeOperation = 'destination-over'; tg.fillStyle = 'rgba(40,50,90,.28)'; ellipsePath(tg, BASE_X + 2, BASE_Y, 11, 3); tg.fill(); tg.globalCompositeOperation = 'source-over';
  outline(canopy, RES * 0.6);
  return { trunk, canopy, res: RES };
}

/** 灌木（32×32 逻辑尺寸）：一团矮叶簇，偶尔开花 */
export function buildBush(v = 0) {
  const r = rng(Math.floor(v * 1e6) + 17);
  const c = makeCanvas(32 * RES * 1.5, 32 * RES * 1.5), g = c.getContext('2d');
  g.scale(RES * 1.5, RES * 1.5);
  g.translate(-0, 0);
  const puffs = cluster(r, 16, 18, 10);
  const sp = { leaf: r() < 0.5 ? '#4f8f44' : '#5d9a4a', bloom: v > 0.75 ? '#f58fa8' : v > 0.5 ? '#f8f4ea' : null };
  paintFoliage(g, r, puffs.map(([x, y, rr]) => [x, Math.min(y, 22), rr]), sp, [4, 6, 28, 30]);
  outline(c, RES * 0.75);
  return c;
}

/** 生活采集点上的小植物（32×32 逻辑尺寸）：草药 / 花圃 / 苎麻 */
export function buildHerb(def, v = 0, empty = false) {
  const r = rng(Math.floor(v * 1e5) + def.length * 131 + (empty ? 7 : 0));
  const K = 3;
  const c = makeCanvas(32 * K, 32 * K), g = c.getContext('2d');
  g.scale(K, K);
  g.lineCap = 'round';
  const leaf = (x, y, a, len, w, color) => {
    g.save(); g.translate(x, y); g.rotate(a);
    g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(len * 0.5, -w, len, 0); g.quadraticCurveTo(len * 0.5, w, 0, 0); g.closePath();
    shadeFill(g, color, [0, -w, len, w], { line: 0.35, ink: 0.5 });
    g.strokeStyle = rgba(tone(color, 0.5), 0.6); g.lineWidth = 0.35; g.beginPath(); g.moveTo(0.5, 0); g.lineTo(len * 0.85, 0); g.stroke();
    g.restore();
  };
  if (def === 'herb_patch') {
    const n = empty ? 3 : 9;
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (i / (n - 1 || 1) - 0.5) * 2.6 + (r() - 0.5) * 0.3;
      leaf(16 + (r() - 0.5) * 3, 24, a, empty ? 4 : 7 + r() * 4, empty ? 1.2 : 2.2, empty ? '#7a8a4a' : i % 2 ? '#4f9446' : '#5fae52');
    }
    if (!empty) for (let i = 0; i < 3; i++) { g.fillStyle = 'rgba(250,255,240,.9)'; ellipsePath(g, 11 + r() * 10, 13 + r() * 6, 0.6, 0.6); g.fill(); }
  } else if (def === 'flower_bed') {
    for (let i = 0; i < 5; i++) {
      const x = 7 + i * 4.5 + (r() - 0.5) * 2, h = 6 + r() * 6;
      g.strokeStyle = '#4f8a3e'; g.lineWidth = 0.9; g.beginPath(); g.moveTo(x, 25); g.quadraticCurveTo(x + (r() - 0.5) * 3, 25 - h / 2, x, 25 - h); g.stroke();
      leaf(x, 22, -Math.PI / 2 - 0.8, 3.5, 1.2, '#5a9a46');
      if (empty) continue;
      const col = r.pick(['#f2d16b', '#f0a3b5', '#f7f0e0', '#e88b5a', '#b8a0e8']);
      for (let p = 0; p < 5; p++) { const a = (p / 5) * Math.PI * 2 + r(); ellipsePath(g, x + Math.cos(a) * 1.3, 25 - h + Math.sin(a) * 1.3, 1.2, 0.9, a); shadeFill(g, col, [x - 2, 25 - h - 2, x + 2, 25 - h + 2]); }
      ellipsePath(g, x, 25 - h, 0.7, 0.7); g.fillStyle = '#c77a2a'; g.fill();
    }
  } else if (def === 'ramie_field') {
    for (let i = 0; i < 4; i++) {
      const x = 8 + i * 5.3, h = empty ? 3 : 12 + r() * 5;
      g.strokeStyle = empty ? '#8a8a4a' : '#6f9a45'; g.lineWidth = 1.1; g.beginPath(); g.moveTo(x, 25); g.lineTo(x + (r() - 0.5) * 1.5, 25 - h); g.stroke();
      if (empty) continue;
      for (let j = 0; j < 3; j++) { const y = 25 - h * (0.35 + j * 0.25); leaf(x, y, -Math.PI / 2 + (j % 2 ? 0.9 : -0.9), 4.5 - j * 0.8, 1.6, '#7fae55'); }
    }
  }
  outline(c, 1.4);
  g.globalCompositeOperation = 'destination-over'; g.fillStyle = 'rgba(40,50,60,.22)'; ellipsePath(g, 16, 25, 9, 2.4); g.fill();
  return c;
}
