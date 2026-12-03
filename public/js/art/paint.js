// 绘画小工具：带体积的填色（顶光渐变）、柔和的阴影、外轮廓描边。所有部件都用这几支「笔」画。
import { ramp, rgba } from './color.js';

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h));
  return c;
}

/**
 * 用一个色阶给当前路径上色：光从左上来，上亮下暗；可选内描线（同色系的深色，不用纯黑）。
 * box = [x0, y0, x1, y1] 是这块形状的大致范围，决定渐变的走向。
 */
export function shadeFill(g, hex, box, { ink = 0.55, line = 0, light = 0.5 } = {}) {
  const r = ramp(hex);
  const [x0, y0, x1, y1] = box;
  const gr = g.createLinearGradient(x0 + (x1 - x0) * 0.25, y0, x0 + (x1 - x0) * 0.75, y1);
  gr.addColorStop(0, light > 0 ? r.light : r.base);
  gr.addColorStop(Math.min(0.9, 0.2 + light * 0.5), r.base);
  gr.addColorStop(1, r.shadow);
  g.fillStyle = gr;
  g.fill();
  if (line > 0) { g.strokeStyle = rgba(r.deep, ink); g.lineWidth = line; g.stroke(); }
  return r;
}

/** 在已画好的形状上，限定在 clip 里刷一层暗部（例如头发在额头上的投影） */
export function clipped(g, clipPath, paint) {
  g.save();
  clipPath(); g.clip();
  paint();
  g.restore();
}

/** 柔光斑：径向渐变的一团（腮红、高光、光晕） */
export function glow(g, x, y, rx, ry, color, a = 1) {
  g.save();
  g.translate(x, y); g.scale(1, ry / rx);
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, rx);
  gr.addColorStop(0, color); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.globalAlpha *= a;
  g.fillStyle = gr;
  g.beginPath(); g.arc(0, 0, rx, 0, Math.PI * 2); g.fill();
  g.restore();
}

/**
 * 外轮廓：把整张图的剪影往 8 个方向挪一点，垫在下面，得到一圈均匀的墨线
 * （像素画里那 1px 描边的高清版本；颜色是暖深棕，不是死黑）。
 */
export function outline(canvas, width = 1.6, color = 'rgba(40,26,30,0.92)') {
  const sil = makeCanvas(canvas.width, canvas.height);
  const s = sil.getContext('2d');
  s.drawImage(canvas, 0, 0);
  s.globalCompositeOperation = 'source-in';
  s.fillStyle = color; s.fillRect(0, 0, sil.width, sil.height);
  const g = canvas.getContext('2d');
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'destination-over';
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    g.drawImage(sil, Math.cos(a) * width, Math.sin(a) * width);
  }
  g.restore();
}

/** 平滑闭合曲线：经过一串点的二次贝塞尔（比折线柔和，用来画发梢、树冠、云朵状的边） */
export function smoothPath(g, pts, closed = true) {
  const n = pts.length;
  if (n < 3) return;
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  if (closed) {
    const m0 = mid(pts[n - 1], pts[0]);
    g.moveTo(m0[0], m0[1]);
    for (let i = 0; i < n; i++) { const p = pts[i], m = mid(p, pts[(i + 1) % n]); g.quadraticCurveTo(p[0], p[1], m[0], m[1]); }
    g.closePath();
  } else {
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < n - 1; i++) { const m = mid(pts[i], pts[i + 1]); g.quadraticCurveTo(pts[i][0], pts[i][1], m[0], m[1]); }
    g.lineTo(pts[n - 1][0], pts[n - 1][1]);
  }
}

export function ellipsePath(g, x, y, rx, ry, rot = 0) { g.beginPath(); g.ellipse(x, y, Math.max(0.01, rx), Math.max(0.01, ry), rot, 0, Math.PI * 2); }
