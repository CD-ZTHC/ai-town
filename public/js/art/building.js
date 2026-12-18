// 房子：形状文法（shape grammar，CGA 的思路）——一栋房子按规则逐级拆分：
//   房子 → 投影 + 台基 + 墙面（材质） + 开间（门所在的一间 + 两边重复的窗） + 屋顶（形制） + 烟囱与装饰 + 招牌
// 每一级都从风格表（catalog.js 的 BUILDING_STYLES）里取「规则」，种子只做小幅抖动（瓦色、窗格、污渍的位置），
// 所以同一类建筑一眼认得出，但没有两栋完全一样。先画进独立的画布、整体描一圈墨线，再贴到底图上。
import { rng, hashStr } from './rng.js';
import { ramp, tone, rgba, jitter, mixHex } from './color.js';
import { makeCanvas, shadeFill, glow, outline, ellipsePath, cel } from './paint.js';
import { BUILDING_STYLES, WALL_COLORS } from './catalog.js';

const TS = 32;
const ROOF_ALIAS = { gable: 'gable', thatch: 'thatch', flat: 'flat', spire: 'spire', dome: 'dome', eave: 'eave', hip: 'hip' };

/** 风格表 + 世界包里写明的 style + 种子 → 这一栋的完整规则（纯函数） */
export function resolveBuilding(b) {
  const base = BUILDING_STYLES[b.kind] || BUILDING_STYLES._default;
  const st = b.style || {};
  const r = rng(hashStr(b.id || `${b.x},${b.y}`));
  const decor = new Set(st.decor ? st.decor : base.decor || []);
  const material = st.material ? (st.material === 'wood' && r() < 0.4 ? 'timber' : st.material) : base.material;
  return {
    kind: b.kind,
    material,
    roof: ROOF_ALIAS[st.roofShape] || base.roof,
    window: base.window === 'lattice' && r() < 0.25 ? 'round' : base.window,
    door: base.door,
    base: base.base,
    trim: base.trim,
    columns: !!base.columns,
    decor,
    // 世界包写明了 style 的建筑（layout-v1 生成的奇幻世界）走欧式奇幻的细节；云溪镇的建筑没有 style，画法不变
    fantasy: Boolean(b.style),
    wall: jitter(b.wall || WALL_COLORS[b.kind] || '#e8dcc4', (r() - 0.5) * 6, (r() - 0.5) * 0.03),
    roofC: jitter(b.roof || '#8a5a44', (r() - 0.5) * 8, (r() - 0.5) * 0.04),
    seed: r() * 1e6,
  };
}

/** 屋顶占整栋高度的比例 */
export function roofRatio(R, b) {
  return b.kind === 'library' ? 0.5 : R.roof === 'flat' ? 0.3 : R.roof === 'spire' ? 0.62 : R.roof === 'eave' ? 0.52 : 0.55;
}

/**
 * 在 g 上画一栋房子（g 是底图的上下文，已按超采样倍数缩放）。
 * out.windows / out.chimneys 收集夜里要亮的窗、要冒烟的烟囱（世界坐标）。
 */
export function paintBuilding(g, b, out, ss = 1) {
  const R = resolveBuilding(b);
  const X = b.x * TS, Y = b.y * TS, w = b.w * TS, h = b.h * TS;
  const padX = 24, padTop = 40, padBot = 14;
  const cw = w + padX * 2, ch = h + padTop + padBot;
  const c = makeCanvas(cw * ss, ch * ss);
  const q = c.getContext('2d');
  q.scale(ss, ss); q.translate(padX - X, padTop - Y);
  const r = rng(Math.floor(R.seed));
  const closed = b.state === 'closed' || b.state === 'damaged';
  const roofH = Math.round(h * roofRatio(R, b));
  const wy = Y + roofH - 4;
  const ctx = { q, b, R, r, X, Y, w, h, roofH, wy, closed, out };

  // 投影画在描边之外（直接画到底图上，软一些）
  g.save();
  g.fillStyle = 'rgba(40,50,90,.22)'; // 动画背景式的平涂投影（偏冷色）
  g.beginPath(); g.moveTo(X + w, Y + 16); g.lineTo(X + w + 14, Y + 26); g.lineTo(X + w + 14, Y + h + 8); g.lineTo(X + 10, Y + h + 8); g.lineTo(X, Y + h); g.lineTo(X + w, Y + h); g.fill();
  g.restore();

  paintWall(ctx);
  const doorX = b.door ? b.door.x * TS + TS / 2 : X + w / 2;
  paintWindows(ctx, doorX);
  const door = paintDoor(ctx, doorX);
  paintBase(ctx);
  paintRoof(ctx);
  paintDecor(ctx, doorX, door);
  outline(c, 1.2 * ss);
  g.drawImage(c, X - padX, Y - padTop, cw, ch);
  // 招牌画在描边之后（emoji 不描边）
  paintSign(g, ctx, doorX, door);
  return { roofH };
}

/** 废墟：高低不一的断墙（参差的上沿）、斜搭下来的屋梁、一堆瓦砾和几簇杂草；同样整体描线 */
export function paintRuin(g, b, ss = 1) {
  const X = b.x * TS, Y = b.y * TS, w = b.w * TS, h = b.h * TS;
  const pad = 10, c = makeCanvas((w + pad * 2) * ss, (h + pad * 2) * ss), q = c.getContext('2d');
  q.scale(ss, ss); q.translate(pad - X, pad - Y);
  q.lineJoin = 'round';
  const r = rng(hashStr(`ruin|${b.id || `${b.x},${b.y}`}`));
  const wall = tone(b.wall || '#e8dcc4', -0.12), roof = b.roof || '#8a6a4a';
  g.save(); g.fillStyle = 'rgba(40,50,90,.2)'; g.beginPath(); g.ellipse(X + w / 2 + 4, Y + h - 2, w / 2, 8, 0, 0, Math.PI * 2); g.fill(); g.restore();
  // 地基
  cel(q, (q2) => q2.roundRect(X + 2, Y + h * 0.55, w - 4, h * 0.45 - 2, 3), '#9c8a74', { sh: 2.5, line: 0.6 });
  // 断墙：每段的上沿是一条锯齿
  for (let i = 0, xx = X + 3; xx < X + w - 4; i++) {
    const sw = Math.min(10 + r() * 8, X + w - 3 - xx), hh = 10 + r() * h * 0.45, base = Y + h - 5;
    cel(q, (q2) => { q2.moveTo(xx, base); q2.lineTo(xx, base - hh); for (let k = 1; k <= 3; k++) q2.lineTo(xx + (sw * k) / 3, base - hh + (k % 2 ? r() * 5 : -r() * 3)); q2.lineTo(xx + sw, base); q2.closePath(); }, tone(wall, (r() - 0.5) * 0.12), { sh: 2.2, line: 0.6 });
    xx += sw + 1 + r() * 3;
  }
  // 塌下的屋顶梁
  q.save(); q.translate(X + w * 0.45, Y + h * 0.62); q.rotate(-0.35);
  cel(q, (q2) => q2.rect(-w * 0.3, -3, w * 0.6, 6), tone(roof, -0.2), { sh: 1.6, line: 0.6 });
  q.restore();
  // 瓦砾与杂草
  for (let i = 0; i < 14; i++) {
    const rx = X + 5 + r() * (w - 12), ry = Y + h * 0.62 + r() * (h * 0.32), s = 2 + r() * 2.5;
    cel(q, (q2) => q2.ellipse(rx, ry, s, s * 0.7, r(), 0, Math.PI * 2), i % 3 ? '#9a8e7e' : '#7f7466', { sh: s * 0.5, line: 0.5 });
  }
  for (let i = 0; i < 7; i++) {
    const gx = X + 4 + r() * (w - 8), gy = Y + h - 6 - r() * 10;
    q.fillStyle = i % 2 ? '#5a9640' : '#7fb85c';
    for (const k of [-1, 0, 1]) { q.beginPath(); q.moveTo(gx + k * 1.6 - 1, gy + 4); q.quadraticCurveTo(gx + k * 2, gy, gx + k * 3, gy - 3 - (k ? 0 : 2)); q.lineTo(gx + k * 1.6 + 1, gy + 4); q.fill(); }
  }
  outline(c, 1.1 * ss);
  g.drawImage(c, X - pad, Y - pad, w + pad * 2, h + pad * 2);
}

// ---------------------------------------------------------------- 墙面
function paintWall({ q, R, r, X, Y, w, h, wy, b }) {
  const wallH = Y + h - wy;
  const W = ramp(R.wall);
  q.beginPath(); q.rect(X + 2, wy, w - 4, wallH);
  q.fillStyle = W.base; q.fill();
  q.save(); q.beginPath(); q.rect(X + 2, wy, w - 4, wallH); q.clip();
  if (R.material === 'stone') {
    // 不规则的石块：每行高度、每块宽度都随种子
    for (let yy = wy, row = 0; yy < Y + h; row++) {
      const bh = 7 + r() * 3;
      for (let xx = X + 2 - (row % 2) * 6; xx < X + w; ) {
        const bw = 10 + r() * 8;
        q.beginPath(); q.roundRect(xx + 0.8, yy + 0.8, bw - 1.6, bh - 1.6, 2.5);
        shadeFill(q, jitter(R.wall, (r() - 0.5) * 10, (r() - 0.5) * 0.08), [xx, yy, xx + bw, yy + bh]);
        if (R.fantasy) {
          // 凿石的受光上沿与背光下沿，偶尔一道细裂纹
          q.fillStyle = 'rgba(255,250,235,.28)'; q.fillRect(xx + 2, yy + 1.2, Math.max(2, bw - 4), 1);
          q.fillStyle = 'rgba(40,35,50,.18)'; q.fillRect(xx + 2, yy + bh - 2, Math.max(2, bw - 4), 1);
          if (r() < 0.12) { q.strokeStyle = 'rgba(50,45,55,.35)'; q.lineWidth = 0.6; q.beginPath(); q.moveTo(xx + bw * 0.4, yy + 1.5); q.lineTo(xx + bw * 0.5, yy + bh * 0.5); q.lineTo(xx + bw * 0.42, yy + bh - 1.5); q.stroke(); }
        }
        xx += bw;
      }
      yy += bh;
    }
  } else if (R.material === 'brick') {
    for (let yy = wy, row = 0; yy < Y + h; yy += 5, row++) for (let xx = X + 2 - (row % 2) * 5; xx < X + w; xx += 10) {
      q.fillStyle = jitter(R.wall, (r() - 0.5) * 8, (r() - 0.5) * 0.07); q.fillRect(xx + 0.6, yy + 0.6, 8.8, 3.8);
    }
  } else if (R.material === 'wood') {
    for (let xx = X + 2, i = 0; xx < X + w; xx += 7, i++) {
      q.fillStyle = jitter(R.wall, (r() - 0.5) * 6, (r() - 0.5) * 0.06); q.fillRect(xx, wy, 6.4, wallH);
      q.strokeStyle = rgba(W.deep, 0.18); q.lineWidth = 0.6;
      for (let k = 0; k < 2; k++) { const gx = xx + 1.5 + r() * 3.5; q.beginPath(); q.moveTo(gx, wy); q.bezierCurveTo(gx + 1, wy + wallH * 0.3, gx - 1, wy + wallH * 0.7, gx, Y + h); q.stroke(); }
    }
    q.fillStyle = rgba(W.deep, 0.35); for (let xx = X + 8.4; xx < X + w; xx += 7) q.fillRect(xx, wy, 0.6, wallH);
  } else {
    // 粉墙：大块的水渍与墙根的潮痕（江南白墙最有味道的地方）
    // 粉墙：平涂，墙根一道浅浅的潮痕
    q.fillStyle = 'rgba(110,120,100,.16)'; q.fillRect(X, Y + h - 7, w, 7);
  }
  // layout-v1 世界包的木墙写的是 material: wood（只有一部分会被随机换成 timber），奇幻木墙同样加半木构框架
  if (R.material === 'timber' || (R.fantasy && R.material === 'wood')) {
    // 木构架：墙角立柱、腰梁、斜撑
    const T = R.trim;
    q.fillStyle = T;
    const posts = [X + 2, X + w - 7];
    for (let xx = X + 40; xx < X + w - 40; xx += 40) posts.push(xx);
    for (const px of posts) { q.beginPath(); q.rect(px, wy, 5, wallH); shadeFill(q, T, [px, wy, px + 5, Y + h]); }
    q.beginPath(); q.rect(X + 2, wy + wallH * 0.42, w - 4, 4); shadeFill(q, T, [X, wy, X + w, wy + 4]);
    q.strokeStyle = T; q.lineWidth = 3;
    for (let i = 0; i < posts.length - 1; i++) { const a = posts[i] + 5, z = posts[i + 1]; if (z - a < 20) continue; q.beginPath(); q.moveTo(a, wy + wallH * 0.42 + 4); q.lineTo(a + 12, Y + h - 6); q.stroke(); }
    if (R.fantasy) {
      // 半木构：檐下一道横梁、上下两段交错方向的斜撑、木梁上的木纹亮线
      q.fillStyle = T; q.fillRect(X + 2, wy, w - 4, 3.5); q.fillRect(X + 2, Y + h - 4, w - 4, 3);
      q.strokeStyle = T; q.lineWidth = 2.6; q.lineCap = 'butt';
      for (let i = 0; i < posts.length - 1; i++) {
        const a = posts[i] + 5, z = posts[i + 1];
        if (z - a < 16) continue;
        if (i % 2) { q.beginPath(); q.moveTo(z, wy + 3.5); q.lineTo(a + (z - a) * 0.45, wy + wallH * 0.42); q.stroke(); }
        else { q.beginPath(); q.moveTo(a, wy + 3.5); q.lineTo(a + (z - a) * 0.55, wy + wallH * 0.42); q.stroke(); }
        if (i % 2) { q.beginPath(); q.moveTo(z - 10, Y + h - 4); q.lineTo(z, wy + wallH * 0.42 + 4); q.stroke(); }
      }
      q.strokeStyle = 'rgba(255,235,200,.22)'; q.lineWidth = 0.7;
      for (const px of posts) { q.beginPath(); q.moveTo(px + 1.4, wy + 2); q.lineTo(px + 1.4, Y + h - 2); q.stroke(); }
    }
  } else if (R.material === 'plaster' || R.material === 'wood') {
    // 墙角的木柱与檐下的一道枋
    for (const px of [X + 2, X + w - 7]) { q.beginPath(); q.rect(px, wy, 5, wallH); shadeFill(q, R.trim, [px, wy, px + 5, Y + h]); }
    q.beginPath(); q.rect(X + 2, wy, w - 4, 4); shadeFill(q, R.trim, [X, wy, X + w, wy + 4]);
  }
  if (R.fantasy && (R.material === 'stone' || R.material === 'brick')) {
    // 石砌墙的墙角隅石：两侧交错的大石块
    for (let yy = wy + 1, i = 0; yy < Y + h - 6; yy += 8, i++) for (const side of [0, 1]) {
      const qw = i % 2 ? 9 : 6, qx = side ? X + w - 2 - qw : X + 2;
      q.beginPath(); q.rect(qx, yy, qw, 7); shadeFill(q, jitter(tone(R.wall, 0.08), 0, (r() - 0.5) * 0.05), [qx, yy, qx + qw, yy + 7]);
    }
  }
  // 右侧背光
  q.fillStyle = 'rgba(70,50,110,.16)'; q.fillRect(X + w - 14, wy, 14, wallH); // 右侧背光：硬边
  q.restore();
  if (R.columns) {
    for (let i = 0; i < 5; i++) {
      const cx = X + 14 + i * ((w - 28) / 4);
      q.beginPath(); q.rect(cx - 4, wy + 2, 8, Y + h - wy - 10);
      shadeFill(q, '#f7f1e6', [cx - 4, wy, cx + 4, Y + h]);
      q.fillStyle = '#e4dccb'; q.fillRect(cx - 5, wy + 2, 10, 3);
    }
  }
}

// ---------------------------------------------------------------- 窗（开间的重复拆分）
function windowSlots({ b, X, w }, doorX, winW) {
  const slots = [];
  const count = Math.max(1, Math.floor((w / 2 - 18) / 34));
  for (let i = 0; i < count; i++) {
    const off = 26 + i * 32;
    if (doorX - off - winW / 2 > X + 8) slots.push(doorX - off);
    if (doorX + off + winW / 2 < X + w - 8) slots.push(doorX + off);
  }
  if (b.kind === 'library') return [0.2, 0.36, 0.64, 0.8].map((t) => X + w * t);
  return slots;
}

function paintWindows(ctx, doorX) {
  const { q, R, r, h, Y, roofH, wy, closed, out } = ctx;
  // 奇幻石砌建筑：方形窗改成石拱窗
  const arched = R.fantasy && (R.material === 'stone' || R.material === 'brick') && R.window !== 'round' && R.window !== 'lattice';
  const tall = R.window === 'tall' || arched;
  const winW = R.window === 'round' ? 16 : 16, winH = tall ? 22 : R.window === 'round' ? 16 : 15;
  const winY = Math.round(wy + (h - roofH) * (tall ? 0.18 : 0.28));
  const T = ramp(R.trim);
  for (const cx of windowSlots(ctx, doorX, winW)) {
    const x = Math.round(cx - winW / 2), y = winY;
    const pane = () => {
      q.beginPath();
      if (R.window === 'round') q.arc(cx, y + winH / 2, winW / 2, 0, Math.PI * 2);
      else if (tall) { q.moveTo(x, y + winH); q.lineTo(x, y + 6); q.arc(cx, y + 6, winW / 2, Math.PI, 0); q.lineTo(x + winW, y + winH); q.closePath(); }
      else q.rect(x, y, winW, winH);
    };
    // 窗框
    q.save(); q.translate(cx, y + winH / 2); q.scale((winW + 5) / winW, (winH + 5) / winH); q.translate(-cx, -(y + winH / 2)); pane(); q.restore();
    shadeFill(q, R.trim, [x, y, x + winW, y + winH]);
    pane();
    const lattice = R.window === 'lattice' || R.window === 'round';
    q.fillStyle = lattice ? '#f4e7c9' : '#a8d6ef'; q.fill(); // 窗纸 / 玻璃
    q.save(); pane(); q.clip();
    q.fillStyle = lattice ? '#dcc59a' : '#6f9fc8'; q.beginPath(); q.moveTo(x + winW, y + winH * 0.2); q.lineTo(x + winW, y + winH); q.lineTo(x + winW * 0.15, y + winH); q.fill();
    if (!lattice) { q.fillStyle = 'rgba(255,255,255,.7)'; q.beginPath(); q.moveTo(x + winW * 0.15, y); q.lineTo(x + winW * 0.42, y); q.lineTo(x, y + winH * 0.5); q.lineTo(x, y + winH * 0.2); q.fill(); }
    if (lattice) {
      // 花格：横竖细木条 + 中间一个方框
      q.strokeStyle = T.base; q.lineWidth = 1;
      for (let k = 1; k < 4; k++) { q.beginPath(); q.moveTo(x + (winW * k) / 4, y); q.lineTo(x + (winW * k) / 4, y + winH); q.stroke(); q.beginPath(); q.moveTo(x, y + (winH * k) / 4); q.lineTo(x + winW, y + (winH * k) / 4); q.stroke(); }
      q.lineWidth = 1.4; q.strokeRect(cx - 3, y + winH / 2 - 3, 6, 6);
    } else {
      q.fillStyle = 'rgba(255,255,255,.6)'; q.beginPath(); q.moveTo(x + 2, y + winH - 3); q.lineTo(x + 8, y + 2); q.lineTo(x + 11, y + 2); q.lineTo(x + 5, y + winH - 3); q.fill();
      q.strokeStyle = T.base; q.lineWidth = 1.6; q.beginPath(); q.moveTo(cx, y); q.lineTo(cx, y + winH); q.moveTo(x, y + winH / 2); q.lineTo(x + winW, y + winH / 2); q.stroke();
    }
    q.restore();
    if (R.window === 'shutter') for (const s of [-1, 1]) {
      const sx = s < 0 ? x - 9 : x + winW + 2;
      q.beginPath(); q.rect(sx, y - 1, 7, winH + 2); shadeFill(q, mixHex(R.trim, '#5a7a6a', 0.45), [sx, y, sx + 7, y + winH]);
      q.strokeStyle = 'rgba(0,0,0,.22)'; q.lineWidth = 0.6; for (let k = y + 2; k < y + winH; k += 3) { q.beginPath(); q.moveTo(sx + 1, k); q.lineTo(sx + 6, k); q.stroke(); }
    }
    if (arched) {
      // 石拱窗：拱顶一块拱心石，窗台一块挑出的石板
      q.beginPath(); q.rect(cx - 2.2, y - 1, 4.4, 5.5); shadeFill(q, tone(R.wall, 0.16), [cx - 2, y - 1, cx + 2, y + 4]);
      q.beginPath(); q.rect(x - 3, y + winH + 0.5, winW + 6, 2.6); shadeFill(q, tone(R.wall, 0.1), [x - 3, y + winH, x + winW + 3, y + winH + 3]);
    }
    if (!arched && (R.decor.has('flowers') || ctx.b.kind === 'house' || ctx.b.kind === 'cafe')) {
      q.beginPath(); q.rect(x - 2, y + winH + 2, winW + 4, 4); shadeFill(q, '#8a5a3a', [x, y + winH, x + winW, y + winH + 6]);
      for (let i = 0; i < 6; i++) {
        const fx = x + 1 + i * 2.8, fy = y + winH + 1 - r() * 2;
        q.fillStyle = i % 2 ? '#5a9a46' : '#4a8a3e'; ellipsePath(q, fx, fy + 1, 1.8, 1.2); q.fill();
        if (i % 2 === 0) { q.fillStyle = r.pick(['#ff7d9a', '#ffd166', '#ff9ec0', '#f7f0e0']); ellipsePath(q, fx + 0.5, fy - 0.6, 1.3, 1.3); q.fill(); }
      }
    }
    if (closed) {
      q.fillStyle = '#8a6a48'; q.fillRect(x - 3, y + 3, winW + 6, 4); q.fillRect(x - 3, y + winH - 6, winW + 6, 4);
      q.fillStyle = '#6a4a30'; q.fillRect(x - 3, y + 5, winW + 6, 1); q.fillRect(x - 3, y + winH - 4, winW + 6, 1);
    } else out.windows.push({ b: ctx.b.id, x, y, w: winW, h: winH });
  }
}

// ---------------------------------------------------------------- 门
function paintDoor(ctx, doorX) {
  const { q, R, Y, h, closed, out, b } = ctx;
  const double = R.door === 'double', arch = R.door === 'arch';
  const dW = double ? 22 : 18, dH = 24;
  const dx = Math.round(doorX - dW / 2), dy = Y + h - 6 - dH;
  const doorC = b.kind === 'clinic' ? '#8fb8d8' : b.kind === 'cafe' ? '#a0463a' : mixHex(R.trim, '#7a5234', 0.5);
  const shape = (pad) => { q.beginPath(); if (arch) { q.moveTo(dx - pad, dy + dH); q.lineTo(dx - pad, dy + 8); q.arc(doorX, dy + 8, dW / 2 + pad, Math.PI, 0); q.lineTo(dx + dW + pad, dy + dH); q.closePath(); } else q.rect(dx - pad, dy - pad, dW + pad * 2, dH + pad); };
  shape(2.5); shadeFill(q, R.trim, [dx, dy, dx + dW, dy + dH]);
  shape(0); shadeFill(q, doorC, [dx, dy, dx + dW, dy + dH]);
  q.save(); shape(0); q.clip();
  q.strokeStyle = rgba(tone(doorC, -0.5), 0.5); q.lineWidth = 0.7;
  for (let xx = dx + 4.5; xx < dx + dW; xx += 4.5) { q.beginPath(); q.moveTo(xx, dy - 10); q.lineTo(xx, dy + dH); q.stroke(); }
  if (double) { q.strokeStyle = rgba(tone(doorC, -0.6), 0.8); q.lineWidth = 1.2; q.beginPath(); q.moveTo(doorX, dy - 10); q.lineTo(doorX, dy + dH); q.stroke(); }
  q.fillStyle = 'rgba(30,20,10,.25)'; q.fillRect(dx, dy + dH - 4, dW, 4);
  q.restore();
  // 门环 / 把手
  q.fillStyle = '#e2b94e';
  if (double) { for (const s of [-1, 1]) { ellipsePath(q, doorX + s * 2.5, dy + 13, 1.2, 1.2); q.fill(); } }
  else { ellipsePath(q, dx + dW - 4, dy + 13, 1.2, 1.2); q.fill(); }
  // 门前的石阶
  q.beginPath(); q.roundRect(dx - 5, Y + h - 5, dW + 10, 5, 1.5); shadeFill(q, '#bdb4a2', [dx, Y + h - 5, dx + dW, Y + h]);
  if (closed) {
    q.strokeStyle = '#c9b48a'; q.lineWidth = 3;
    q.beginPath(); q.moveTo(dx - 1, dy + 2); q.lineTo(dx + dW + 1, dy + dH - 4); q.moveTo(dx + dW + 1, dy + 2); q.lineTo(dx - 1, dy + dH - 4); q.stroke();
  } else out.windows.push({ b: b.id, x: dx, y: dy, w: dW, h: dH, door: true });
  return { dx, dy, dW, dH };
}

// ---------------------------------------------------------------- 台基
function paintBase({ q, R, r, X, Y, w, h }) {
  if (R.base === 'wood') { q.beginPath(); q.rect(X, Y + h - 6, w, 6); shadeFill(q, '#8a6440', [X, Y + h - 6, X + w, Y + h]); return; }
  for (let xx = X; xx < X + w; ) {
    const bw = 9 + r() * 9;
    q.beginPath(); q.roundRect(xx + 0.5, Y + h - 6, Math.min(bw, X + w - xx) - 1, 6, 1.8);
    shadeFill(q, jitter('#a59d8e', 0, (r() - 0.5) * 0.08), [xx, Y + h - 6, xx + bw, Y + h]);
    xx += bw;
  }
}

// ---------------------------------------------------------------- 屋顶
function roofOutline(q, kind, X, Y, w, roofH) {
  const ov = 6, top = Y + 2, eaveY = Y + roofH;
  q.beginPath();
  if (kind === 'eave') {
    // 江南翘檐：屋脊两端起翘、檐口两角上挑，坡面微微内凹
    q.moveTo(X - ov - 6, eaveY - 9);
    q.quadraticCurveTo(X - ov + 2, eaveY - 1, X + 10, eaveY);
    q.lineTo(X + w - 10, eaveY);
    q.quadraticCurveTo(X + w + ov - 2, eaveY - 1, X + w + ov + 6, eaveY - 9);
    q.quadraticCurveTo(X + w - 6, top + roofH * 0.45, X + w - 2, top + 7);
    q.lineTo(X + 2, top + 7);
    q.quadraticCurveTo(X + 6, top + roofH * 0.45, X - ov - 6, eaveY - 9);
  } else if (kind === 'hip') {
    q.moveTo(X - ov, eaveY); q.lineTo(X + w + ov, eaveY); q.lineTo(X + w - roofH * 0.55, top + 6); q.lineTo(X + roofH * 0.55, top + 6);
  } else if (kind === 'thatch') {
    q.moveTo(X - ov - 2, eaveY + 1); q.lineTo(X + w + ov + 2, eaveY + 1);
    q.bezierCurveTo(X + w + ov, top + roofH * 0.3, X + w - 6, top, X + w / 2, top);
    q.bezierCurveTo(X + 6, top, X - ov, top + roofH * 0.3, X - ov - 2, eaveY + 1);
  } else if (kind === 'spire') {
    q.moveTo(X - ov, eaveY - 2); q.lineTo(X + w + ov, eaveY - 2); q.lineTo(X + w / 2, top - 18);
  } else if (kind === 'dome') {
    q.ellipse(X + w / 2, eaveY - 2, w / 2 + ov, roofH - 6, 0, Math.PI, 0);
  } else if (kind === 'flat') {
    q.rect(X - 3, eaveY - 12, w + 6, 12);
  } else {
    q.moveTo(X - ov, eaveY - 2); q.lineTo(X + w + ov, eaveY - 2); q.lineTo(X + w - 4, top + 6); q.lineTo(X + 4, top + 6);
  }
  q.closePath();
}

function paintRoof(ctx) {
  const { q, R, r, X, Y, w, roofH, out, b } = ctx;
  const kind = R.roof, C = ramp(R.roofC);
  const top = Y + 2, eaveY = Y + roofH;
  // 檐下的阴影
  q.fillStyle = rgba(C.deep, 0.55); q.fillRect(X + 2, eaveY - 2, w - 4, 6);
  roofOutline(q, kind, X, Y, w, roofH);
  q.fillStyle = C.base; q.fill();
  q.save(); roofOutline(q, kind, X, Y, w, roofH); q.clip();
  // 赛璐璐：屋檐一侧一块硬边暗部，屋脊一侧一窄条亮色
  q.fillStyle = C.shadow; q.fillRect(X - 20, top + roofH * 0.66, w + 40, roofH);
  q.fillStyle = rgba(C.light, 0.85); q.fillRect(X - 20, top - 20, w + 40, 20 + roofH * 0.14);
  if (kind === 'eave' || kind === 'gable' || kind === 'hip') {
    if (kind === 'eave') {
      // 筒瓦：竖向的一垄垄瓦，左亮右暗；檐口一排圆瓦当
      for (let xx = X - 14, i = 0; xx < X + w + 14; xx += 5.5, i++) {
        q.fillStyle = rgba(C.glint, 0.3); q.fillRect(xx, top, 1.4, roofH + 4);
        q.fillStyle = rgba(C.deep, 0.35); q.fillRect(xx + 3.8, top, 1.7, roofH + 4);
      }
      for (let yy = top + 12; yy < eaveY; yy += 9) { q.fillStyle = rgba(C.deep, 0.18); q.fillRect(X - 14, yy, w + 28, 1); }
    } else {
      // 鱼鳞瓦：一排排半圆，错开半块
      for (let yy = top + 8, row = 0; yy < eaveY + 4; yy += 6, row++) for (let xx = X - 10 + (row % 2) * 5; xx < X + w + 10; xx += 10) {
        q.beginPath(); q.arc(xx + 5, yy, 5, 0, Math.PI);
        q.fillStyle = jitter(R.roofC, (r() - 0.5) * 6, (r() - 0.5) * 0.06 + (row * 0.006)); q.fill();
        q.strokeStyle = rgba(C.deep, 0.45); q.lineWidth = 0.8; q.stroke();
        q.fillStyle = rgba(C.glint, 0.25); q.fillRect(xx + 2, yy + 1, 3, 1);
      }
    }
  } else if (kind === 'thatch') {
    if (R.fantasy) {
      // 茅草分层：一层层叠下来的草束，每层下沿一道暗边，层间错开
      for (let yy = top + 6, row = 0; yy < eaveY + 2; yy += 7, row++) {
        q.fillStyle = rgba(C.deep, 0.28); q.fillRect(X - 10, yy + 5, w + 20, 1.6);
        q.fillStyle = rgba(C.light, 0.35); q.fillRect(X - 10, yy, w + 20, 1);
        for (let xx = X - 10 + (row % 2) * 4; xx < X + w + 10; xx += 8) { q.fillStyle = rgba(C.deep, 0.22); q.fillRect(xx, yy + 1, 0.8, 4.5); }
      }
    }
    for (let i = 0; i < w * 3; i++) {
      const xx = X - 8 + r() * (w + 16), yy = top + r() * roofH;
      q.strokeStyle = r() < 0.5 ? rgba(C.light, 0.7) : rgba(C.deep, 0.45); q.lineWidth = 0.8;
      q.beginPath(); q.moveTo(xx, yy); q.lineTo(xx + (xx - (X + w / 2)) * 0.06, yy + 5 + r() * 3); q.stroke();
    }
    q.fillStyle = rgba(C.deep, 0.3); for (let yy = top + 14; yy < eaveY; yy += 11) q.fillRect(X - 8, yy, w + 16, 1.4);
  } else if (kind === 'flat') {
    q.fillStyle = rgba(C.light, 0.7); q.fillRect(X - 3, eaveY - 12, w + 6, 2);
  } else if (R.fantasy && kind === 'spire') {
    // 尖塔：一层层叠瓦，靠左的一条受光亮带顺着塔身下来
    for (let yy = top - 16, row = 0; yy < eaveY; yy += 5, row++) {
      q.fillStyle = rgba(C.deep, 0.3); q.fillRect(X - 8, yy + 4, w + 16, 1);
      for (let xx = X - 8 + (row % 2) * 3; xx < X + w + 8; xx += 6) { q.fillStyle = rgba(C.deep, 0.18); q.fillRect(xx, yy, 0.7, 4); }
    }
    q.fillStyle = rgba(C.glint, 0.45);
    q.beginPath(); q.moveTo(X + w / 2 - 1.5, top - 16); q.lineTo(X + w * 0.3, eaveY - 2); q.lineTo(X + w * 0.3 + 4, eaveY - 2); q.lineTo(X + w / 2 + 1, top - 16); q.closePath(); q.fill();
  } else if (R.fantasy && kind === 'dome') {
    // 圆顶：从顶心放射的肋线，左上受光
    q.strokeStyle = rgba(C.deep, 0.4); q.lineWidth = 1;
    for (let i = 1; i < 6; i++) {
      const a = Math.PI + (Math.PI * i) / 6;
      q.beginPath(); q.moveTo(X + w / 2, eaveY - roofH + 4); q.quadraticCurveTo(X + w / 2 + Math.cos(a) * w * 0.3, eaveY - 2 + Math.sin(a) * roofH * 0.7, X + w / 2 + Math.cos(a) * (w / 2 + 6), eaveY - 2 + Math.sin(a) * (roofH - 6)); q.stroke();
    }
    q.strokeStyle = rgba(C.glint, 0.55); q.lineWidth = 2;
    q.beginPath(); q.ellipse(X + w / 2, eaveY - 2, w * 0.36, roofH * 0.72, 0, Math.PI * 1.12, Math.PI * 1.42); q.stroke();
  } else {
    for (let yy = top - 18; yy < eaveY; yy += 6) { q.fillStyle = rgba(C.deep, 0.25); q.fillRect(X - 8, yy + 4, w + 16, 1); }
  }
  // 左亮右暗的一层整体光
  q.fillStyle = 'rgba(60,40,100,.13)'; q.fillRect(X + w - 16, top - 20, 40, roofH + 24);
  q.restore();
  // 屋脊
  if (kind === 'eave') {
    q.beginPath(); q.moveTo(X - 2, top + 8); q.quadraticCurveTo(X - 6, top + 1, X - 9, top - 3); q.lineTo(X - 6, top + 2); q.lineTo(X + w + 6, top + 2); q.lineTo(X + w + 9, top - 3); q.quadraticCurveTo(X + w + 6, top + 1, X + w + 2, top + 8); q.closePath();
    shadeFill(q, tone(R.roofC, -0.15), [X, top - 3, X + w, top + 8]);
    q.fillStyle = rgba(C.glint, 0.4); q.fillRect(X, top + 2.5, w, 1.2);
    // 檐口瓦当
    for (let xx = X + 10; xx < X + w - 8; xx += 5.5) { q.fillStyle = C.deep; ellipsePath(q, xx, eaveY - 0.5, 2.1, 1.6); q.fill(); q.fillStyle = rgba(C.light, 0.5); ellipsePath(q, xx - 0.4, eaveY - 1, 0.9, 0.6); q.fill(); }
  } else if (kind === 'gable' || kind === 'hip') {
    const x0 = kind === 'hip' ? X + roofH * 0.55 : X + 4, x1 = kind === 'hip' ? X + w - roofH * 0.55 : X + w - 4;
    q.beginPath(); q.roundRect(x0 - 1, top + 3, x1 - x0 + 2, 5, 2); shadeFill(q, tone(R.roofC, 0.12), [x0, top + 3, x1, top + 8]);
  } else if (kind === 'thatch') {
    q.beginPath(); q.ellipse(X + w / 2, top + 4, w * 0.3, 4, 0, 0, Math.PI * 2); shadeFill(q, tone(R.roofC, -0.2), [X, top, X + w, top + 8]);
    if (R.fantasy) {
      // 茅草屋脊：一束束扎起来的草，交叉压在脊上
      q.strokeStyle = rgba(C.deep, 0.45); q.lineWidth = 0.8;
      for (let xx = X + w * 0.22; xx < X + w * 0.78; xx += 4) { q.beginPath(); q.moveTo(xx, top + 1); q.lineTo(xx + 2, top + 7); q.stroke(); }
      q.fillStyle = rgba(C.light, 0.4); q.fillRect(X + w * 0.24, top + 1, w * 0.52, 1);
    }
  }
  if (R.fantasy && kind === 'spire') {
    // 塔尖的尖饰与风向标
    const fx = X + w / 2, fy = top - 18;
    q.fillStyle = '#4a3a2a'; q.fillRect(fx - 0.8, fy - 12, 1.6, 13);
    q.fillStyle = '#e2b94e'; q.beginPath(); q.arc(fx, fy - 12.5, 2, 0, Math.PI * 2); q.fill();
    q.fillStyle = '#d9a441'; q.beginPath(); q.moveTo(fx + 1, fy - 10); q.lineTo(fx + 9, fy - 8); q.lineTo(fx + 1, fy - 6); q.closePath(); q.fill();
    q.fillRect(fx - 5, fy - 8.6, 6, 1.2);
  }
  if (R.fantasy && kind === 'dome') {
    // 圆顶顶上的小尖饰，檐口一圈描金线
    const fx = X + w / 2, fy = eaveY - roofH + 4;
    q.fillStyle = '#d9a441'; q.beginPath(); q.arc(fx, fy - 3, 2.4, 0, Math.PI * 2); q.fill(); q.fillRect(fx - 0.8, fy - 8, 1.6, 5);
    q.fillStyle = 'rgba(226,185,78,.7)'; q.fillRect(X - 4, eaveY - 3, w + 8, 1.4);
  }
  // 烟囱
  if (R.decor.has('chimney') && kind !== 'spire' && kind !== 'dome') {
    const cx = X + w * 0.74, cy = top - 6;
    q.beginPath(); q.rect(cx, cy, 11, 18); shadeFill(q, '#9a5a44', [cx, cy, cx + 11, cy + 18]);
    q.fillStyle = 'rgba(60,30,20,.35)'; for (let i = 3; i < 18; i += 4) q.fillRect(cx, cy + i, 11, 0.8);
    q.beginPath(); q.roundRect(cx - 1.5, cy - 3, 14, 4, 1); shadeFill(q, '#5a3428', [cx, cy - 3, cx + 11, cy + 1]);
    out.chimneys.push({ b: b.id, x: cx + 5.5, y: cy - 2 });
  }
}

// ---------------------------------------------------------------- 装饰与招牌
function paintDecor(ctx, doorX, door) {
  const { q, R, r, X, Y, w, h, roofH, wy, b } = ctx;
  const kind = b.kind, top = Y + 2;
  if (R.decor.has('ivy')) {
    for (let i = 0; i < 40; i++) {
      const ix = X + 3 + Math.pow(r(), 1.6) * 26, iy = wy + r() * (h - roofH);
      q.fillStyle = r.pick(['#4f8a3c', '#6aa34e', '#3f7a34']); ellipsePath(q, ix, iy, 2.2, 1.5, r() * 3); q.fill();
    }
  }
  if (R.decor.has('lantern')) {
    const lx = door.dx - 9, ly = door.dy + 3;
    q.strokeStyle = '#4a3222'; q.lineWidth = 0.8; q.beginPath(); q.moveTo(lx, ly - 5); q.lineTo(lx, ly); q.stroke();
    ellipsePath(q, lx, ly + 4, 3.4, 4.2); shadeFill(q, R.roof === 'eave' ? '#d9483f' : '#f2c04e', [lx - 3, ly, lx + 3, ly + 8]);
    q.fillStyle = '#5a3a22'; q.fillRect(lx - 2, ly - 0.2, 4, 1.2); q.fillRect(lx - 2, ly + 7.4, 4, 1.2);
  }
  if (R.decor.has('banner') && R.fantasy) {
    // 奇幻旗帜：屋顶一侧垂下的长幡，下摆燕尾，中间一道金色纹章带
    const bx = X + w - 16, by = Y + roofH - 2, bw = 11, bh = Math.min(34, Math.max(20, h - roofH + 6));
    q.fillStyle = '#4a3422'; q.fillRect(bx - 3, by - 2, bw + 6, 2.4);
    const bc = mixHex(R.roofC, '#2b4c7e', 0.45);
    q.beginPath(); q.moveTo(bx, by); q.lineTo(bx + bw, by); q.lineTo(bx + bw, by + bh); q.lineTo(bx + bw / 2, by + bh - 5); q.lineTo(bx, by + bh); q.closePath();
    shadeFill(q, bc, [bx, by, bx + bw, by + bh]);
    q.save(); q.beginPath(); q.moveTo(bx, by); q.lineTo(bx + bw, by); q.lineTo(bx + bw, by + bh); q.lineTo(bx + bw / 2, by + bh - 5); q.lineTo(bx, by + bh); q.closePath(); q.clip();
    q.fillStyle = 'rgba(20,20,50,.22)'; q.fillRect(bx + bw - 3, by, 3, bh);
    q.fillStyle = '#e2b94e'; q.fillRect(bx, by + 3, bw, 1.2);
    q.beginPath(); q.moveTo(bx + bw / 2, by + 8); q.lineTo(bx + bw / 2 + 3, by + 12); q.lineTo(bx + bw / 2, by + 16); q.lineTo(bx + bw / 2 - 3, by + 12); q.closePath(); q.fill();
    q.restore();
  } else if (R.decor.has('banner')) {
    const bx = X + w - 10, by = top - 14;
    q.fillStyle = '#5a3e28'; q.fillRect(bx, by, 2, 18);
    q.beginPath(); q.moveTo(bx + 2, by); q.quadraticCurveTo(bx + 9, by + 1, bx + 14, by + 4); q.quadraticCurveTo(bx + 8, by + 6, bx + 2, by + 8); q.closePath(); shadeFill(q, tone(R.roofC, 0.25), [bx, by, bx + 14, by + 8]);
  }
  if (R.decor.has('sign')) {
    // 悬吊木牌：门旁从墙上伸出的铁艺托架，两根小链吊着一块木牌，微微倾斜；牌上一个小纹章
    const hx = Math.min(X + w - 20, doorX + door.dW / 2 + 12), hy = door.dy - 9;
    q.strokeStyle = '#2e2622'; q.lineWidth = 1.6; q.lineCap = 'round';
    q.beginPath(); q.moveTo(hx, hy + 7); q.lineTo(hx, hy); q.lineTo(hx + 18, hy); q.stroke();
    q.lineWidth = 0.8; q.beginPath(); q.moveTo(hx, hy + 5); q.quadraticCurveTo(hx + 4, hy + 4, hx + 5, hy); q.stroke();
    q.fillStyle = '#2e2622'; q.fillRect(hx + 4.5, hy + 0.5, 0.8, 3.5); q.fillRect(hx + 14.5, hy + 0.5, 0.8, 3.5);
    q.save(); q.translate(hx + 10, hy + 4); q.rotate(0.05);
    q.beginPath(); q.roundRect(-8, 0, 16, 12, 2); shadeFill(q, '#9a6a3c', [-8, 0, 8, 12]);
    q.strokeStyle = 'rgba(60,35,15,.45)'; q.lineWidth = 0.6; q.beginPath(); q.moveTo(-6, 8.5); q.lineTo(6, 8.2); q.stroke();
    q.fillStyle = '#e2b94e'; q.beginPath(); q.moveTo(0, 2.4); q.lineTo(3, 5.6); q.lineTo(0, 8.4); q.lineTo(-3, 5.6); q.closePath(); q.fill();
    q.restore();
  }
  if (R.decor.has('bell')) {
    const cx = X + w / 2, cy = Y + roofH * 0.45;
    q.beginPath(); q.moveTo(cx - 5, cy + 3); q.quadraticCurveTo(cx - 5, cy - 5, cx, cy - 5); q.quadraticCurveTo(cx + 5, cy - 5, cx + 5, cy + 3); q.closePath(); shadeFill(q, '#d9a441', [cx - 5, cy - 5, cx + 5, cy + 3]);
  }
  if (kind === 'cafe' || R.decor.has('awning')) {
    const ay = wy + 3, stripe = kind === 'cafe' ? '#d9534f' : R.roofC;
    for (let i = 0, xx = X + 6; xx < X + w - 6; i++, xx += 8) {
      const c = i % 2 ? '#fff6ea' : stripe;
      q.beginPath(); q.moveTo(xx, ay); q.lineTo(xx + 8, ay); q.lineTo(xx + 8, ay + 9); q.arc(xx + 4, ay + 9, 4, 0, Math.PI); q.closePath();
      shadeFill(q, c, [xx, ay, xx + 8, ay + 13]);
    }
  }
  if (kind === 'clinic') {
    const cx = X + w / 2, cy = Y + roofH * 0.5;
    q.beginPath(); q.arc(cx, cy, 11, 0, Math.PI * 2); shadeFill(q, '#fbfbfd', [cx - 11, cy - 11, cx + 11, cy + 11]);
    q.fillStyle = '#e04a3c'; q.beginPath(); q.roundRect(cx - 7, cy - 2.5, 14, 5, 1.5); q.roundRect(cx - 2.5, cy - 7, 5, 14, 1.5); q.fill();
  }
  if (kind === 'tavern') {
    const cx = X + w / 2, cy = Y + roofH * 0.48;
    glow(q, cx, cy, 14, 14, 'rgba(255,230,150,1)', 0.35);
    q.fillStyle = '#f5d76e'; q.beginPath(); q.arc(cx, cy, 8, 0, 7); q.fill();
    q.fillStyle = R.roofC; q.beginPath(); q.arc(cx + 3.6, cy - 2.6, 7.2, 0, 7); q.fill();
  }
  if (b.state === 'damaged') paintDamage(q, X, Y, w, h, roofH);
}

const SIGNS = { cafe: '☕', library: '📚', tavern: '🍺', clinic: '', workshop: '🔨', farmhouse: '🌾' };
function paintSign(g, { b, closed }, doorX, door) {
  const sign = SIGNS[b.kind] ?? b.sign;
  if (!sign || closed) return;
  const sx = doorX + 22, sy = door.dy + 2;
  g.save();
  g.fillStyle = '#5a3e28'; g.fillRect(sx - 1, sy - 4, 2, 6);
  g.beginPath(); g.roundRect(sx - 9, sy + 1, 18, 15, 3);
  shadeFill(g, '#e8d2a8', [sx - 9, sy + 1, sx + 9, sy + 16], { line: 1.2, ink: 0.8 });
  g.font = '11px "Apple Color Emoji","Segoe UI Emoji",sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(sign, sx, sy + 9);
  g.restore();
}

/** 受损：屋顶破洞、墙上的裂缝、靠在墙边的脚手架 */
function paintDamage(q, X, Y, w, h, roofH) {
  const hx = X + w * 0.3, hy = Y + roofH * 0.35;
  q.fillStyle = '#2a1e18';
  q.beginPath(); q.moveTo(hx, hy); q.lineTo(hx + 16, hy - 3); q.lineTo(hx + 22, hy + 8); q.lineTo(hx + 8, hy + 14); q.lineTo(hx - 3, hy + 8); q.fill();
  q.strokeStyle = 'rgba(40,28,20,.7)'; q.lineWidth = 1.5;
  q.beginPath(); q.moveTo(X + w * 0.7, Y + roofH + 4); q.lineTo(X + w * 0.66, Y + roofH + 16); q.lineTo(X + w * 0.72, Y + roofH + 26); q.lineTo(X + w * 0.68, Y + roofH + 38); q.stroke();
  q.fillStyle = '#b08a55';
  const sx = X + w - 14;
  q.fillRect(sx, Y + 10, 3, h - 10); q.fillRect(sx + 10, Y + 10, 3, h - 10);
  for (let yy = Y + 16; yy < Y + h - 4; yy += 14) q.fillRect(sx - 2, yy, 17, 3);
}
