// 小镇道具：公告板、餐桌阳伞、水井、稻草人、小船、舞台、草垛、铁砧、柴堆、作物、喷泉池、栅栏、长椅、石头。
// 和人物、房子同一套画法（赛璐璐平涂 + 彩色线稿），每种道具按 key 只画一次缓存成图，之后每帧 drawImage。
// box = [x0, y0, x1, y1] 是道具相对格子左上角的范围（世界像素），可以超出格子（例如阳伞、屋顶）。
import { cel } from './paint.js';
import { makeCanvas, outline } from './paint.js';
import { mixHex, tone, rgba } from './color.js';

const K = 3; // 每个世界像素画 K 个真实像素（静态层最多 2 倍超采样，3 倍够清楚）
const cache = new Map();

/** 取（或画）一张道具图；fn(g) 在世界像素坐标里画（原点是格子左上角） */
export function propSprite(key, box, fn) {
  let c = cache.get(key);
  if (!c) {
    const [x0, y0, x1, y1] = box;
    c = makeCanvas((x1 - x0) * K, (y1 - y0) * K);
    const g = c.getContext('2d');
    g.scale(K, K); g.translate(-x0, -y0);
    g.lineJoin = 'round'; g.lineCap = 'round';
    fn(g);
    outline(c, K * 0.55);
    // 地上的投影最后垫在下面（不描线，否则会变成一圈黑）
    for (const f of g._after || []) { g.save(); g.globalCompositeOperation = 'destination-over'; f(); g.restore(); }
    c.box = box;
    cache.set(key, c);
  }
  return c;
}
/** 画到 (X, Y) 这个格子上 */
export function stampProp(ctx, c, X, Y) {
  const [x0, y0, x1, y1] = c.box;
  ctx.drawImage(c, X + x0, Y + y0, x1 - x0, y1 - y0);
}

const rect = (x, y, w, h, r = 0) => (g) => (r ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h));
const ell = (x, y, rx, ry) => (g) => { g.moveTo(x + rx, y); g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); };
const poly = (...pts) => (g) => { g.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]); g.closePath(); };
/** 描线之后再画的东西（投影） */
const later = (g, f) => (g._after ||= []).push(f);
const shadow = (g, x, y, rx, ry) => later(g, () => { g.fillStyle = 'rgba(40,50,90,.22)'; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); g.fill(); });
const O = { line: 0.5, sh: 1.6 };
const WOOD = '#a8774a', DARKWOOD = '#7a5234', STONE = '#b4b2ae', STRAW = '#e6c45e';

// ---------------------------------------------------------------- 公告板（洛奇风：带小屋檐）
export function board(n) {
  return propSprite(`board|${n}`, [-6, -26, 38, 32], (g) => {
    shadow(g, 16, 28, 17, 4);
    for (const x of [4, 25]) cel(g, rect(x, -8, 3.5, 36), DARKWOOD, { ...O, sh: 1 });
    cel(g, rect(-1, -12, 34, 25, 1.5), WOOD, O);
    cel(g, rect(1.5, -9.5, 29, 20, 1), '#d9b07a', { ...O, sh: 1.2 });
    const papers = ['#fffbea', '#ffe6e0', '#e6f2ff', '#fff'];
    for (let i = 0; i < n; i++) {
      const px = 3.5 + (i % 2) * 13.5, py = -8 + Math.floor(i / 2) * 9.5;
      cel(g, poly(px, py, px + 11, py + 0.5, px + 10.5, py + 8, px + 0.3, py + 7.6), papers[i], { line: 0.35, sh: 0.8 });
      cel(g, ell(px + 5.5, py + 1.2, 1, 1), '#e05a4a', { line: 0.2, sh: 0.3 });
      g.strokeStyle = 'rgba(90,70,60,.5)'; g.lineWidth = 0.5; for (let k = 0; k < 2; k++) { g.beginPath(); g.moveTo(px + 2, py + 3.5 + k * 2); g.lineTo(px + 8.5, py + 3.5 + k * 2); g.stroke(); }
    }
    // 小屋檐
    cel(g, poly(-5, -11, 16, -24, 37, -11, 34, -9, 16, -20, -2, -9), '#b5533f', { ...O, sh: 1.4 });
  });
}

// ---------------------------------------------------------------- 阳伞餐桌
export function table(color) {
  return propSprite(`table|${color}`, [-8, -36, 40, 32], (g) => {
    shadow(g, 16, 27, 15, 5);
    cel(g, rect(14.5, 8, 3, 18), DARKWOOD, O);
    cel(g, ell(16, 16, 12, 5.5), '#f6eedc', O);
    cel(g, rect(9.5, 12.5, 4.5, 3.2, 1), '#ffffff', { line: 0.3, sh: 0.6 });
    cel(g, ell(21, 15, 1.8, 1.2), '#e0705a', { line: 0.3, sh: 0.4 });
    cel(g, rect(15, -26, 2, 36), '#6a4a30', { line: 0.4, sh: 0.6 });
    // 伞面：彩条相间，下沿扇贝边
    for (let i = 0; i < 6; i++) {
      const x0 = -6 + i * 7, x1 = x0 + 7;
      cel(g, (q) => { q.moveTo(16, -33); q.lineTo(x0, -17); q.quadraticCurveTo((x0 + x1) / 2, -14.2, x1, -17); q.closePath(); }, i % 2 ? '#fff6ea' : color, { line: 0.4, sh: i > 2 ? 1.6 : 0.6 });
    }
    cel(g, ell(16, -33.5, 1.4, 1.4), '#e8c65a', { line: 0.3, sh: 0.3 });
  });
}

// ---------------------------------------------------------------- 水井
export function well() {
  return propSprite('well', [-6, -28, 38, 32], (g) => {
    shadow(g, 16, 27, 17, 5);
    cel(g, (q) => { q.moveTo(2, 12); q.lineTo(2, 23); q.ellipse(16, 23, 14, 5, 0, Math.PI, 0, true); q.lineTo(30, 12); q.closePath(); }, STONE, O);
    // 石块
    g.strokeStyle = rgba(tone(STONE, -0.45), 0.7); g.lineWidth = 0.6;
    for (let row = 0; row < 2; row++) for (let i = 0; i < 4; i++) { const x = 4 + i * 7 + (row % 2) * 3.5; g.beginPath(); g.moveTo(x, 13 + row * 5); g.lineTo(x, 17.5 + row * 5); g.stroke(); }
    g.beginPath(); g.moveTo(2, 17.5); g.quadraticCurveTo(16, 21, 30, 17.5); g.stroke();
    cel(g, ell(16, 12, 14, 5), tone(STONE, 0.15), O);
    cel(g, ell(16, 12, 10.5, 3.4), '#3d6f96', { line: 0.4, sh: 1.2 });
    g.fillStyle = 'rgba(255,255,255,.6)'; g.beginPath(); g.ellipse(13, 11.4, 3, 0.8, 0, 0, Math.PI * 2); g.fill();
    for (const x of [3, 26]) cel(g, rect(x, -12, 3.5, 25), DARKWOOD, { ...O, sh: 1 });
    cel(g, rect(4, -9, 24, 2), '#6a4a30', { line: 0.4, sh: 0.6 });
    // 绳与桶
    g.strokeStyle = '#d9c39a'; g.lineWidth = 0.7; g.beginPath(); g.moveTo(16, -7); g.lineTo(16, 2); g.stroke();
    cel(g, poly(13, 2, 19, 2, 18.2, 7, 13.8, 7), '#8a6a44', { line: 0.4, sh: 0.8 });
    cel(g, poly(-4, -9, 16, -25, 36, -9, 32, -7, 16, -20, 0, -7), '#b5533f', { ...O, sh: 1.4 });
  });
}

// ---------------------------------------------------------------- 稻草人
export function scarecrow() {
  return propSprite('scarecrow', [-2, -26, 34, 32], (g) => {
    cel(g, rect(14.5, -10, 3.2, 38), DARKWOOD, O);
    cel(g, rect(2, 0, 28, 3, 1.4), DARKWOOD, O);
    // 衣服（补丁）
    cel(g, poly(9, 1, 23, 1, 24, 15, 8, 15), '#c4574a', O);
    cel(g, rect(17, 7, 4.5, 4), '#4a7ab0', { line: 0.4, sh: 0.6 });
    for (const x of [2, 27]) { g.strokeStyle = STRAW; g.lineWidth = 1; for (let k = 0; k < 3; k++) { g.beginPath(); g.moveTo(x + 1.5, 2.5); g.lineTo(x + (x < 10 ? -1 : 4), 4.5 + k * 1.2); g.stroke(); } }
    cel(g, ell(16, -7, 6, 6.2), '#ecd9a8', O);
    g.fillStyle = '#4a3428'; g.beginPath(); g.arc(13.8, -7.5, 0.9, 0, 7); g.arc(18.2, -7.5, 0.9, 0, 7); g.fill();
    g.strokeStyle = '#4a3428'; g.lineWidth = 0.6; g.beginPath(); g.moveTo(13.5, -4.5); g.quadraticCurveTo(16, -3, 18.5, -4.5); g.stroke();
    cel(g, ell(16, -11.5, 10.5, 2.4), STRAW, O);
    cel(g, (q) => { q.moveTo(10.5, -11.5); q.bezierCurveTo(10.5, -19, 21.5, -19, 21.5, -11.5); q.closePath(); }, '#f0d27a', O);
    cel(g, rect(10.5, -13.5, 11, 1.8), '#c0453a', { line: 0.35, sh: 0.5 });
  });
}

// ---------------------------------------------------------------- 小船（以船心为原点）
export function boat() {
  return propSprite('boat', [-30, -12, 30, 14], (g) => {
    later(g, () => { g.fillStyle = 'rgba(20,50,90,.25)'; g.beginPath(); g.ellipse(2, 8, 27, 6, 0, 0, 7); g.fill(); });
    cel(g, (q) => { q.moveTo(-27, -3); q.quadraticCurveTo(0, -6, 27, -3); q.quadraticCurveTo(22, 9, 0, 9); q.quadraticCurveTo(-22, 9, -27, -3); q.closePath(); }, '#8a5634', O);
    cel(g, (q) => { q.moveTo(-23, -2.5); q.quadraticCurveTo(0, -4.8, 23, -2.5); q.quadraticCurveTo(18, 4, 0, 4.4); q.quadraticCurveTo(-18, 4, -23, -2.5); q.closePath(); }, '#c8925a', { line: 0.4, sh: 1.2 });
    for (const x of [-10, 9]) cel(g, rect(x - 1.8, -4, 3.6, 8, 0.8), '#a06a3e', { line: 0.4, sh: 0.6 });
    g.strokeStyle = rgba('#5a3420', 0.6); g.lineWidth = 0.5; g.beginPath(); g.moveTo(-24, 3); g.quadraticCurveTo(0, 6.5, 24, 3); g.stroke();
  });
}

// ---------------------------------------------------------------- 舞台
export function stage(w, h) {
  return propSprite(`stage|${w}|${h}`, [-2, -4, w + 6, h + 4], (g) => {
    later(g, () => { g.fillStyle = 'rgba(40,50,90,.22)'; g.fillRect(4, 6, w, h); });
    cel(g, rect(0, h - 9, w, 9), '#7a4f2e', O);
    // 台口的布帘边（三角旗下的红色帷幔）
    for (let x = 0; x < w; x += 8) cel(g, (q) => { q.moveTo(x, h - 9); q.lineTo(x + 8, h - 9); q.quadraticCurveTo(x + 4, h - 3, x, h - 9); q.closePath(); }, '#b8443a', { line: 0.35, sh: 0.6 });
    cel(g, rect(0, 0, w, h - 9), '#c99260', { line: 0.5, sh: 0 });
    g.strokeStyle = rgba('#7a4f2e', 0.65); g.lineWidth = 0.6;
    for (let x = 8; x < w; x += 8) { g.beginPath(); g.moveTo(x, 0.5); g.lineTo(x, h - 9.5); g.stroke(); }
    g.fillStyle = rgba('#f4d8a8', 0.8); g.fillRect(0.5, 0.5, w - 1, 2);
    const cols = ['#ff7b72', '#ffd166', '#5fcfc4', '#b39bff', '#ffa86a'];
    g.strokeStyle = '#5a4030'; g.lineWidth = 0.8;
    g.beginPath(); g.moveTo(0, 1); g.quadraticCurveTo(w / 2, 14, w, 1); g.stroke();
    for (let i = 1; i < 12; i++) {
      const t = i / 12, fx = w * t, fy = 1 + Math.sin(t * Math.PI) * 6.2;
      cel(g, poly(fx - 3.6, fy, fx + 3.6, fy, fx, fy + 6.5), cols[i % cols.length], { line: 0.35, sh: 0.5 });
    }
  });
}

// ---------------------------------------------------------------- 草垛、铁砧、柴堆
export function hay() {
  return propSprite('hay', [0, 0, 34, 32], (g) => {
    shadow(g, 17, 27, 15, 4.5);
    cel(g, (q) => { q.moveTo(3, 26); q.quadraticCurveTo(1, 10, 16, 6); q.quadraticCurveTo(31, 10, 29, 26); q.quadraticCurveTo(16, 29, 3, 26); q.closePath(); }, STRAW, { ...O, sh: 2.4, hi: 1 });
    g.strokeStyle = rgba(tone(STRAW, -0.35), 0.75); g.lineWidth = 0.6;
    for (let i = 0; i < 9; i++) { const x = 6 + i * 2.6; g.beginPath(); g.moveTo(x, 10 + (i % 3) * 2); g.quadraticCurveTo(x + 0.6, 17, x + (i - 4) * 0.3, 24); g.stroke(); }
    cel(g, (q) => { q.moveTo(3.5, 18); q.quadraticCurveTo(16, 21, 28.5, 18); q.lineTo(28.5, 20); q.quadraticCurveTo(16, 23, 3.5, 20); q.closePath(); }, '#b58f2f', { line: 0.35, sh: 0.4 });
  });
}
export function anvil() {
  return propSprite('anvil', [0, 0, 34, 32], (g) => {
    shadow(g, 17, 26, 12, 3.5);
    cel(g, (q) => { q.moveTo(9, 26); q.lineTo(9, 17); q.ellipse(16, 17, 7, 2.5, 0, Math.PI, 0); q.lineTo(23, 26); q.ellipse(16, 26, 7, 2.5, 0, 0, Math.PI); q.closePath(); }, '#8a6038', O);
    cel(g, ell(16, 17, 7, 2.5), '#c4945e', { line: 0.4, sh: 0.6 });
    cel(g, (q) => { q.moveTo(3, 9); q.quadraticCurveTo(7, 11, 10, 11); q.lineTo(12, 15); q.lineTo(20, 15); q.lineTo(22, 11); q.lineTo(29, 11); q.lineTo(29, 8); q.lineTo(9, 8); q.quadraticCurveTo(5, 8, 3, 9); q.closePath(); }, '#5a5f6c', { ...O, hi: 0.8 });
  });
}
export function woodpile() {
  return propSprite('woodpile', [0, 4, 34, 32], (g) => {
    shadow(g, 17, 28, 15, 3.5);
    for (let r = 0; r < 3; r++) for (let i = 0; i < 3 - r; i++) {
      const cx = 8 + i * 9 + r * 4.5, cy = 23.5 - r * 7;
      cel(g, ell(cx, cy, 4.6, 4.4), '#8a5a30', { line: 0.45, sh: 1 });
      cel(g, ell(cx - 0.3, cy - 0.2, 3.1, 3), '#e2bd84', { line: 0.3, sh: 0.6 });
      g.strokeStyle = rgba('#a07040', 0.7); g.lineWidth = 0.4; g.beginPath(); g.arc(cx - 0.3, cy - 0.2, 1.6, 0, 7); g.stroke();
    }
  });
}

// ---------------------------------------------------------------- 作物（一格三株）
export function crop(kind, v) {
  return propSprite(`crop|${kind}|${v}`, [0, 2, 32, 30], (g) => {
    for (let i = 0; i < 3; i++) {
      const cx = 5 + i * 10, cy = 16;
      later(g, () => { g.fillStyle = 'rgba(70,50,30,.3)'; g.beginPath(); g.ellipse(cx, cy + 7, 4.5, 1.6, 0, 0, 7); g.fill(); });
      if (kind === 'melon') {
        cel(g, (q) => { q.moveTo(cx - 5, cy - 3); q.quadraticCurveTo(cx, cy - 8, cx + 5, cy - 3); q.quadraticCurveTo(cx, cy - 4.5, cx - 5, cy - 3); q.closePath(); }, '#5aa84a', { line: 0.35, sh: 0.6 });
        cel(g, ell(cx, cy + 2.5, 5, 4), '#3f8a3a', { line: 0.45, sh: 1 });
        g.strokeStyle = '#9ad07a'; g.lineWidth = 0.6;
        for (const dx of [-2.5, 0, 2.5]) { g.beginPath(); g.moveTo(cx + dx * 0.6, cy - 1); g.quadraticCurveTo(cx + dx, cy + 2.5, cx + dx * 0.6, cy + 6); g.stroke(); }
      } else {
        g.strokeStyle = '#4f9a3c'; g.lineWidth = 1.1; g.beginPath(); g.moveTo(cx, cy + 6); g.lineTo(cx, cy - 6); g.stroke();
        for (const [dx, dy, s] of [[-1, -1, -1], [1, -4, 1], [-1, 2, -1], [1, 1, 1]]) cel(g, (q) => { q.moveTo(cx + dx * 0.3, cy + dy); q.quadraticCurveTo(cx + s * 3, cy + dy - 2.2, cx + s * 5, cy + dy - 0.5); q.quadraticCurveTo(cx + s * 3, cy + dy + 0.8, cx + dx * 0.3, cy + dy); q.closePath(); }, '#6fc24f', { line: 0.3, sh: 0.5 });
        if ((v >> i) & 1) cel(g, ell(cx + 0.5, cy + 2.5, 2.2, 2.2), '#e4513f', { line: 0.35, sh: 0.6, hi: 0.4 });
      }
    }
  });
}

// ---------------------------------------------------------------- 喷泉（静态部分：池子、水面、石柱、上层碗）
export function fountainBase() {
  return propSprite('fountain', [-4, -32, 100, 90], (g) => {
    const cx = 48, cy = 50;
    later(g, () => { g.fillStyle = 'rgba(40,50,90,.22)'; g.beginPath(); g.ellipse(cx + 3, cy + 8, 50, 30, 0, 0, 7); g.fill(); });
    cel(g, (q) => { q.ellipse(cx, cy + 4, 48, 30, 0, 0, Math.PI * 2); }, '#a9adb6', { line: 0.7, sh: 3 });
    cel(g, (q) => { q.ellipse(cx, cy, 48, 28, 0, 0, Math.PI * 2); }, '#d3d6dc', { line: 0.6, sh: 1.6 });
    // 池沿的石块缝
    g.strokeStyle = rgba('#7a7e8a', 0.55); g.lineWidth = 0.6;
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; g.beginPath(); g.moveTo(cx + Math.cos(a) * 41, cy + Math.sin(a) * 23); g.lineTo(cx + Math.cos(a) * 47.5, cy + Math.sin(a) * 27.5); g.stroke(); }
    cel(g, (q) => { q.ellipse(cx, cy, 40, 22, 0, 0, Math.PI * 2); }, '#5ab4e0', { line: 0.6, sh: 0, shadow: '#3a8fc8' });
    // 水面：近池沿一圈深色、左上一块亮色（平涂的动画水面）
    g.save(); g.beginPath(); g.ellipse(cx, cy, 40, 22, 0, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#3f95cc'; g.beginPath(); g.ellipse(cx + 4, cy + 5, 40, 20, 0, 0, Math.PI * 2); g.rect(-100, -100, 400, 400); g.fill('evenodd');
    g.fillStyle = 'rgba(255,255,255,.55)'; g.beginPath(); g.ellipse(cx - 18, cy - 9, 9, 2.4, -0.15, 0, Math.PI * 2); g.fill();
    g.restore();
    cel(g, rect(cx - 5, cy - 30, 10, 30), '#cfd3da', { line: 0.6, sh: 2.2, hi: 1 });
    cel(g, (q) => { q.ellipse(cx, cy - 30, 16, 7, 0, 0, Math.PI * 2); }, '#d3d6dc', { line: 0.6, sh: 1.2 });
    cel(g, (q) => { q.ellipse(cx, cy - 31, 12, 4, 0, 0, Math.PI * 2); }, '#6fc0e8', { line: 0.4, sh: 0 });
  });
}

// ---------------------------------------------------------------- 栅栏、长椅、石头
export function fence(dir) {
  return propSprite(`fence|${dir}`, [0, 0, 32, 32], (g) => {
    later(g, () => { g.fillStyle = 'rgba(40,50,90,.16)'; g.fillRect(0, 25, 32, 3); });
    if (dir === 'h') { cel(g, rect(0, 10, 32, 4, 1.5), WOOD, { line: 0.4, sh: 1 }); cel(g, rect(0, 18, 32, 4, 1.5), WOOD, { line: 0.4, sh: 1 }); }
    else cel(g, rect(13, 0, 6, 32, 2), WOOD, { line: 0.4, sh: 1 });
    cel(g, (q) => { q.moveTo(12, 26); q.lineTo(12, 7); q.quadraticCurveTo(16, 2, 20, 7); q.lineTo(20, 26); q.closePath(); }, '#b88a5c', { line: 0.45, sh: 1.6, hi: 0.6 });
  });
}
export function bench() {
  return propSprite('bench', [0, 2, 34, 28], (g) => {
    shadow(g, 17, 24, 15, 3.5);
    for (const x of [4, 25]) cel(g, rect(x, 15, 3, 9), '#4a4450', { line: 0.4, sh: 0.6 });
    cel(g, rect(2, 5.5, 28, 4.5, 2), '#c08a58', { line: 0.45, sh: 1.2 });
    cel(g, rect(2, 12.5, 28, 5.5, 2), '#d29a66', { line: 0.45, sh: 1.4, hi: 0.5 });
  });
}
export function rock(v) {
  const q = Math.round(v * 4) / 4;
  return propSprite(`rock|${q}`, [0, 0, 32, 32], (g) => {
    const r = 5 + q * 5, cx = 16, cy = 18;
    shadow(g, cx + 1.5, cy + r * 0.55, r + 2.5, r * 0.45);
    cel(g, (p) => { p.moveTo(cx - r, cy + r * 0.3); p.quadraticCurveTo(cx - r, cy - r * 0.8, cx - r * 0.1, cy - r * 0.78); p.quadraticCurveTo(cx + r * 1.05, cy - r * 0.7, cx + r, cy + r * 0.3); p.quadraticCurveTo(cx, cy + r * 0.85, cx - r, cy + r * 0.3); p.closePath(); }, '#a9adb4', { line: 0.5, sh: r * 0.35, hi: r * 0.12 });
    g.fillStyle = 'rgba(100,150,80,.6)'; g.beginPath(); g.ellipse(cx + r * 0.2, cy + r * 0.45, r * 0.55, r * 0.16, 0, 0, 7); g.fill();
  });
}

// ---------------------------------------------------------------- 路灯（铸铁杆 + 带顶帽的灯笼；夜里灯罩换成暖光）
export function lamp(on) {
  return propSprite(`lamp|${on ? 1 : 0}`, [4, -36, 28, 32], (g) => {
    shadow(g, 16, 28, 7, 2.2);
    const iron = '#3e3e4c';
    cel(g, rect(11.5, 23, 9, 5, 1.5), iron, { line: 0.45, sh: 1 });
    cel(g, rect(14.3, -15, 3.4, 39, 1), iron, { line: 0.45, sh: 1.2, hi: 0.5 });
    cel(g, rect(12.5, -16, 7, 2.2, 1), iron, { line: 0.4, sh: 0.6 });
    // 灯笼：玻璃（亮着是暖黄平涂 + 中心一块更亮的色），四根框
    const glass = on ? '#ffd97a' : '#cfdbe2';
    cel(g, rect(10, -25.5, 12, 10, 2), glass, { line: 0.45, sh: on ? 0 : 1.2, shadow: on ? undefined : '#a9bac4' });
    g.fillStyle = on ? '#fff4c8' : 'rgba(255,255,255,.6)'; g.beginPath(); g.roundRect(on ? 12.5 : 11.4, -23.6, on ? 7 : 2, on ? 6.5 : 6, 1.5); g.fill();
    g.strokeStyle = iron; g.lineWidth = 0.9; g.beginPath(); g.moveTo(16, -25.5); g.lineTo(16, -15.5); g.stroke();
    cel(g, poly(8.5, -25, 23.5, -25, 16, -32), iron, { line: 0.45, sh: 1, hi: 0.4 });
    cel(g, ell(16, -33, 1.4, 1.4), iron, { line: 0.3, sh: 0.4 });
  });
}

// ---------------------------------------------------------------- 集市摊位（木台面 + 扇贝边的条纹布篷；货物 emoji 由画面另画）
export function stall(w, color) {
  return propSprite(`stall|${w}|${color}`, [-6, -32, w + 6, 32], (g) => {
    later(g, () => { g.fillStyle = 'rgba(40,50,90,.2)'; g.beginPath(); g.ellipse(w / 2 + 3, 28, w / 2 + 2, 5, 0, 0, 7); g.fill(); });
    for (const x of [3, w - 6]) cel(g, rect(x, -22, 3, 36), '#6a4428', { line: 0.4, sh: 0.8 });
    cel(g, rect(2, 12, w - 4, 15, 2.5), WOOD, { ...O, sh: 2.4 });
    g.strokeStyle = rgba(DARKWOOD, 0.6); g.lineWidth = 0.7; for (let i = 10; i < w - 4; i += 9) { g.beginPath(); g.moveTo(i, 16); g.lineTo(i, 26); g.stroke(); }
    cel(g, rect(1, 11, w - 2, 3, 1.2), '#c99560', { line: 0.4, sh: 0.6 });
    // 布篷：一条一条，色 / 白相间，下沿是半圆的扇贝边
    for (let i = 0, k = 0; i < w + 4; i += 8, k++) {
      const c = k % 2 ? '#fff6e6' : color;
      cel(g, (q) => { q.moveTo(-2 + i, -27); q.lineTo(6 + i, -27); q.lineTo(6 + i, -16); q.arc(2 + i, -16, 4, 0, Math.PI); q.closePath(); }, c, { line: 0.4, sh: 1.6, dir: [0, -1] });
    }
    cel(g, rect(-3, -29, w + 6, 3, 1.4), tone(color, -0.18), { line: 0.45, sh: 0.6 });
  });
}

// ---------------------------------------------------------------- 热气球（球皮、吊篮、瘪着的一堆，分开缓存，充气 / 升空时只缩放与平移）
const GORES = ['#e74c3c', '#f1c40f', '#3498db', '#f1c40f', '#e74c3c'];
export function balloonEnvelope() {
  return propSprite('balloon|env', [-38, -40, 38, 36], (g) => {
    const r = 34, body = (q) => { q.moveTo(0, r); q.bezierCurveTo(-r * 0.55, r * 0.55, -r * 0.98, r * 0.1, -r * 0.9, -r * 0.25); q.bezierCurveTo(-r * 0.8, -r * 1.05, r * 0.8, -r * 1.05, r * 0.9, -r * 0.25); q.bezierCurveTo(r * 0.98, r * 0.1, r * 0.55, r * 0.55, 0, r); q.closePath(); };
    g.save(); g.beginPath(); body(g); g.clip();
    // 五片球皮：每片平涂，右边一条硬边阴影，最右的两片整体压暗（球是圆的）
    for (let i = 0; i < 5; i++) {
      const x0 = -r + (i * 2 * r) / 5, x1 = x0 + (2 * r) / 5;
      const c = i >= 3 ? tone(GORES[i], -0.16) : GORES[i];
      g.fillStyle = c; g.fillRect(x0, -r - 2, x1 - x0 + 0.5, r * 2 + 4);
      g.fillStyle = tone(c, -0.2); g.fillRect(x1 - 3, -r - 2, 3.5, r * 2 + 4);
    }
    g.fillStyle = 'rgba(80,50,120,.28)'; g.beginPath(); g.ellipse(r * 0.35, r * 0.35, r * 0.9, r * 0.6, -0.5, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(255,255,255,.55)'; g.beginPath(); g.ellipse(-r * 0.42, -r * 0.5, r * 0.16, r * 0.3, 0.4, 0, Math.PI * 2); g.fill();
    g.restore();
    g.beginPath(); body(g); g.strokeStyle = '#6a2a30'; g.lineWidth = 0.6; g.stroke();
    cel(g, rect(-7, r - 3, 14, 4, 1.5), '#c08a58', { line: 0.4, sh: 0.6 });
  });
}
export function balloonBasket() {
  return propSprite('balloon|basket', [-12, -24, 12, 14], (g) => {
    g.strokeStyle = '#5a3a22'; g.lineWidth = 0.8;
    g.beginPath(); g.moveTo(-7, -22); g.lineTo(-8, 0); g.moveTo(7, -22); g.lineTo(8, 0); g.stroke();
    cel(g, rect(-9, 0, 18, 12, 2), '#a8743e', { ...O, sh: 2 });
    g.strokeStyle = rgba(DARKWOOD, 0.7); g.lineWidth = 0.6; for (let x = -6; x < 9; x += 4) { g.beginPath(); g.moveTo(x, 1); g.lineTo(x, 11); g.stroke(); }
    cel(g, rect(-10, -1, 20, 3, 1.5), '#c99560', { line: 0.4, sh: 0.5 });
  });
}
export function balloonPile() {
  return propSprite('balloon|pile', [0, -6, 36, 32], (g) => {
    shadow(g, 16, 28, 15, 4);
    cel(g, rect(6, 12, 20, 16, 2), '#a8743e', { ...O, sh: 2 });
    g.strokeStyle = rgba(DARKWOOD, 0.7); g.lineWidth = 0.6; for (let x = 9; x < 26; x += 4) { g.beginPath(); g.moveTo(x, 13); g.lineTo(x, 27); g.stroke(); }
    cel(g, (q) => q.ellipse(20, 4, 14, 7, 0.3, 0, Math.PI * 2), '#e9a23b', { ...O, sh: 2 });
    cel(g, (q) => q.ellipse(12, 6, 9, 5, -0.3, 0, Math.PI * 2), '#d9534f', { ...O, sh: 1.6 });
  });
}

// ---------------------------------------------------------------- 暗月界：月井、晶簇、月光花、睡莲
export function moonwell() {
  return propSprite('moonwell', [-2, -4, 66, 56], (g) => {
    const cx = 32, cy = 36;
    later(g, () => { g.fillStyle = 'rgba(10,6,30,.35)'; g.beginPath(); g.ellipse(cx + 2, cy + 8, 31, 14, 0, 0, 7); g.fill(); });
    cel(g, ell(cx, cy + 4, 28, 14), '#5d5690', { line: 0.6, sh: 2.4 });
    cel(g, ell(cx, cy, 28, 13), '#9a93c8', { line: 0.6, sh: 1.4, hi: 0.6 });
    g.strokeStyle = rgba('#5d5690', 0.6); g.lineWidth = 0.6;
    for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2; g.beginPath(); g.moveTo(cx + Math.cos(a) * 22.5, cy + Math.sin(a) * 9.5); g.lineTo(cx + Math.cos(a) * 27.5, cy + Math.sin(a) * 12.5); g.stroke(); }
    // 井水：平涂的月光蓝，外圈一道深色、左上一块亮
    cel(g, ell(cx, cy, 22, 9), '#86a6ff', { line: 0.5, sh: 0 });
    g.save(); g.beginPath(); g.ellipse(cx, cy, 22, 9, 0, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#5a78e0'; g.beginPath(); g.ellipse(cx + 3, cy + 3, 22, 8, 0, 0, Math.PI * 2); g.rect(-100, -100, 300, 300); g.fill('evenodd');
    g.fillStyle = '#e6f0ff'; g.beginPath(); g.ellipse(cx - 6, cy - 2, 8, 2.6, -0.1, 0, Math.PI * 2); g.fill();
    g.restore();
  });
}
export function crystal(v) {
  const q = Math.round(v * 3) / 3;
  return propSprite(`crystal|${q}`, [0, -26, 32, 32], (g) => {
    shadow(g, 16, 26, 10, 3.2);
    const prism = (x, h, w, lean) => {
      const top = [x + lean, 26 - h];
      // 三个面：左亮、右暗、中间是底色（平涂的宝石切面）
      cel(g, poly(x - w, 26, x - w * 0.9 + lean * 0.7, 26 - h * 0.78, top[0], top[1], x + w * 0.9 + lean * 0.7, 26 - h * 0.78, x + w, 26), '#7b5cd6', { line: 0.45, sh: 0 });
      g.fillStyle = '#b69bff'; g.beginPath(); g.moveTo(x - w, 26); g.lineTo(x - w * 0.9 + lean * 0.7, 26 - h * 0.78); g.lineTo(top[0], top[1]); g.lineTo(x - w * 0.15, 26); g.closePath(); g.fill();
      g.fillStyle = '#5a3fae'; g.beginPath(); g.moveTo(x + w * 0.4, 26); g.lineTo(x + w * 0.9 + lean * 0.7, 26 - h * 0.78); g.lineTo(top[0], top[1]); g.closePath(); g.fill();
      g.fillStyle = 'rgba(255,255,255,.7)'; g.beginPath(); g.moveTo(x - w * 0.55, 24); g.lineTo(x - w * 0.5 + lean * 0.6, 26 - h * 0.7); g.lineTo(x - w * 0.3 + lean * 0.6, 26 - h * 0.66); g.lineTo(x - w * 0.35, 24); g.closePath(); g.fill();
    };
    const h = 20 + q * 18;
    prism(9.5, h * 0.55, 3.2, -2.5);
    prism(22, h * 0.7, 3.6, 2.5);
    prism(15.5, h, 4.6, 0.5);
  });
}
export function moonflower(v) {
  const q = Math.round(v * 2) / 2;
  return propSprite(`moonflower|${q}`, [4, 0, 28, 30], (g) => {
    later(g, () => { g.fillStyle = 'rgba(10,6,30,.3)'; g.beginPath(); g.ellipse(16, 27, 5, 1.6, 0, 0, 7); g.fill(); });
    g.strokeStyle = '#2d6a62'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(16, 27); g.quadraticCurveTo(15 + q * 2, 20, 16, 13); g.stroke();
    for (const s of [-1, 1]) cel(g, (p) => { p.moveTo(16, 23); p.quadraticCurveTo(16 + s * 3, 19.5, 16 + s * 6, 21); p.quadraticCurveTo(16 + s * 3, 23.5, 16, 23); p.closePath(); }, '#3f8a7a', { line: 0.3, sh: 0.5 });
    for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + (i / 5) * Math.PI * 2; cel(g, ell(16 + Math.cos(a) * 3.2, 12 + Math.sin(a) * 3.2, 2.6, 2.6), '#a8ecff', { line: 0.3, sh: 0.6, shadow: '#6cc2e8' }); }
    cel(g, ell(16, 12, 1.6, 1.6), '#fff6c8', { line: 0.25, sh: 0.3 });
  });
}
export function lily(v) {
  const flower = v > 0.6;
  return propSprite(`lily|${flower ? 1 : 0}`, [4, 4, 28, 26], (g) => {
    cel(g, (p) => { p.moveTo(16, 16); p.arc(16, 16, 7, 0.4, Math.PI * 2 - 0.1); p.closePath(); }, '#3f8f45', { line: 0.4, sh: 1 });
    g.strokeStyle = '#2c6e34'; g.lineWidth = 0.4; for (const a of [1.2, 2.4, 3.6, 4.8]) { g.beginPath(); g.moveTo(16, 16); g.lineTo(16 + Math.cos(a) * 5.5, 16 + Math.sin(a) * 5.5); g.stroke(); }
    if (flower) { for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; cel(g, ell(19 + Math.cos(a) * 1.8, 13 + Math.sin(a) * 1.8, 1.8, 1.8), '#ffc2d8', { line: 0.25, sh: 0.4 }); } cel(g, ell(19, 13, 1, 1), '#fff3a0', { line: 0.2, sh: 0 }); }
  });
}

// ---------------------------------------------------------------- 生活系统：枯木、钓点木桩、工作台（灶台、织机、工作台）
export function deadwood(empty) {
  return propSprite(`deadwood|${empty ? 1 : 0}`, [0, 6, 34, 30], (g) => {
    shadow(g, 16, 25, 12, 2.8);
    if (empty) { cel(g, rect(10, 17, 12, 6, 2), '#6b4a30', O); cel(g, ell(12.5, 20, 2.4, 2.8), '#c9a070', { line: 0.3, sh: 0.5 }); return; }
    cel(g, (p) => p.roundRect(4, 15, 23, 8, 3.5), '#7a5534', { ...O, sh: 1.6 });
    cel(g, ell(26, 19, 3, 4), '#c9a070', { line: 0.35, sh: 0.8 });
    g.strokeStyle = rgba('#8a6040', 0.8); g.lineWidth = 0.4; g.beginPath(); g.arc(26, 19, 1.6, 0, 7); g.stroke();
    cel(g, (p) => { p.moveTo(10, 15); p.quadraticCurveTo(8, 10, 11, 8); p.quadraticCurveTo(11.5, 12, 12.5, 15); p.closePath(); }, '#5b8a3a', { line: 0.3, sh: 0.4 });
  });
}
export function post() {
  return propSprite('post', [8, 6, 24, 30], (g) => {
    shadow(g, 16, 25, 5, 1.8);
    cel(g, rect(13, 10, 6, 15, 1.5), '#6b4a30', { ...O, sh: 1.2, hi: 0.5 });
    cel(g, ell(16, 10.5, 3, 1.2), '#a07a50', { line: 0.3, sh: 0.3 });
  });
}
export function station(kind) {
  return propSprite(`station|${kind}`, [0, -4, 34, 32], (g) => {
    shadow(g, 16, 27, 13, 3);
    if (kind === 'stove') {
      cel(g, (p) => p.roundRect(8, 12, 18, 14, 3), '#a65d44', { ...O, sh: 2 });
      for (const [x, y] of [[11, 17], [19, 20], [14, 23]]) { g.fillStyle = rgba('#6e3a2a', 0.7); g.fillRect(x, y, 5, 1); }
      cel(g, (p) => { p.moveTo(13, 26); p.lineTo(13, 21); p.arc(17, 21, 4, Math.PI, 0); p.lineTo(21, 26); p.closePath(); }, '#2a1a14', { line: 0.3, sh: 0 });
      cel(g, (p) => p.roundRect(11, 4, 12, 7, 2), '#4a4a52', { ...O, sh: 1, hi: 0.4 });
      cel(g, rect(10, 3, 14, 2, 1), '#5d5d66', { line: 0.3, sh: 0.3 });
    } else if (kind === 'loom') {
      for (const x of [6, 25]) cel(g, rect(x, 2, 3, 24), '#7a5534', { ...O, sh: 0.8 });
      cel(g, rect(6, 2, 22, 3, 1), '#956a42', { line: 0.4, sh: 0.6 });
      cel(g, rect(6, 19, 22, 3, 1), '#956a42', { line: 0.4, sh: 0.6 });
      g.strokeStyle = '#efe4cc'; g.lineWidth = 0.6; for (let i = 0; i < 9; i++) { g.beginPath(); g.moveTo(10 + i * 1.8, 5); g.lineTo(10 + i * 1.8, 19); g.stroke(); }
      cel(g, rect(9.5, 12, 15, 5, 0.6), '#d9c7a0', { line: 0.35, sh: 0.8 });
      g.fillStyle = '#a8402c'; g.fillRect(9.5, 14, 15, 1);
    } else {
      for (const x of [6, 24]) cel(g, rect(x, 16, 3, 10), '#6b4a30', { line: 0.4, sh: 0.6 });
      cel(g, rect(3, 12, 27, 5, 1.5), '#a8774a', { ...O, sh: 1.2, hi: 0.4 });
      cel(g, rect(8, 9, 11, 3, 1), '#c8ccd4', { line: 0.35, sh: 0.6, hi: 0.3 });
      cel(g, rect(21, 8, 4, 4, 1), '#c9a070', { line: 0.3, sh: 0.5 });
    }
  });
}
