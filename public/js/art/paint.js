// 绘画小工具（日式动画背景/角色的「赛璐璐」画法）：平涂底色 + 一块硬边阴影 + 一道亮边，
// 线条用同色系的深色（彩色线稿），不用死黑。所有部件都用这几支「笔」画。
import { ramp, rgba, tone, mixHex } from './color.js';

/** 赛璐璐色阶：阴影略偏紫（日系动画常见的冷色投影），线色是底色压暗，亮部偏暖 */
export function celRamp(hex) {
  return { base: hex, shadow: mixHex(tone(hex, -0.26), '#6a5c9a', 0.1), deep: tone(hex, -0.5), light: tone(hex, 0.3), line: mixHex(tone(hex, -0.62), '#3a2236', 0.25) };
}

/**
 * 赛璐璐上色。path(g) 只往当前路径里加形状（不 beginPath）。
 * 光从左上来：把形状往左上挪 sh 再填一遍底色，剩下的右下一弯就是硬边阴影；
 * hi > 0 时左上边缘再留一道亮边；line > 0 时用同色系深色描边。
 */
export function cel(g, path, hex, { sh = 0.55, hi = 0, line = 0.14, shadow, lineColor, dir = [-0.8, -0.6] } = {}) {
  const r = celRamp(hex);
  g.beginPath(); path(g); g.fillStyle = hex; g.fill();
  if (sh || hi) {
    g.save(); g.beginPath(); path(g); g.clip();
    if (sh) {
      g.fillStyle = shadow || r.shadow; g.fill();
      g.beginPath(); g.save(); g.translate(dir[0] * sh, dir[1] * sh); path(g); g.restore();
      g.fillStyle = hex; g.fill();
    }
    if (hi) {
      g.beginPath(); g.rect(-1e3, -1e3, 2e3, 2e3);
      g.save(); g.translate(-dir[0] * hi, -dir[1] * hi); path(g); g.restore();
      g.fillStyle = rgba(r.light, 0.85); g.fill('evenodd');
    }
    g.restore();
  }
  if (line) { g.beginPath(); path(g); g.strokeStyle = lineColor || r.line; g.lineWidth = line; g.lineJoin = 'round'; g.stroke(); }
  return r;
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h));
  return c;
}

/**
 * 用一个色阶给当前路径上色：光从左上来，上亮下暗；可选内描线（同色系的深色，不用纯黑）。
 * box = [x0, y0, x1, y1] 是这块形状的大致范围，决定渐变的走向。
 */
export function shadeFill(g, hex, box, { ink = 0.75, line = 0, light = 0.5 } = {}) {
  const r = celRamp(hex);
  const [x0, y0, x1, y1] = box, h = y1 - y0;
  g.fillStyle = hex; g.fill();
  // 赛璐璐：平涂 + 右下一块斜切的硬边阴影 + 顶上一窄条亮色（路径不被 fill/clip 消耗，后面还能描边）
  g.save(); g.clip();
  g.fillStyle = r.shadow;
  g.beginPath(); g.moveTo(x0 - 1, y0 + h * 0.74); g.lineTo(x1 + 1, y0 + h * 0.5); g.lineTo(x1 + 1, y1 + 2); g.lineTo(x0 - 1, y1 + 2); g.fill();
  if (light > 0) { g.fillStyle = rgba(r.light, 0.9); g.beginPath(); g.moveTo(x0 - 1, y0 - 1); g.lineTo(x1 + 1, y0 - 1); g.lineTo(x1 + 1, y0 + h * 0.06); g.lineTo(x0 - 1, y0 + h * 0.16); g.fill(); }
  g.restore();
  if (line > 0) { g.strokeStyle = rgba(r.line, ink); g.lineWidth = line; g.stroke(); }
  return ramp(hex);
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
 * 外轮廓：把整张图的剪影往 8 个方向挪一点，垫在下面，得到一圈均匀的线。
 * 默认是「彩色线稿」：垫的是把原图压暗、加饱和的版本，所以头发边是深棕、衣服边是深蓝……
 * 传 color 则用单色。
 */
export function outline(canvas, width = 1.6, color = null) {
  const sil = makeCanvas(canvas.width, canvas.height);
  const s = sil.getContext('2d');
  if (color) {
    s.drawImage(canvas, 0, 0);
    s.globalCompositeOperation = 'source-in';
    s.fillStyle = color; s.fillRect(0, 0, sil.width, sil.height);
  } else {
    s.filter = 'brightness(0.38) saturate(1.6)';
    s.drawImage(canvas, 0, 0);
    s.filter = 'none';
    // 半透明的边缘像素压实一点，线才连贯
    s.globalCompositeOperation = 'source-atop';
    s.fillStyle = 'rgba(46,26,40,0.35)'; s.fillRect(0, 0, sil.width, sil.height);
  }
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

/** 一条有粗细的肢体：沿关节点两侧偏移出轮廓（P 关节点，W 每个关节的半宽） */
export function limbPath(P, W) {
  return (g) => {
    const n = P.length, Lp = [], Rp = [];
    for (let i = 0; i < n; i++) {
      const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)];
      let dx = b[0] - a[0], dy = b[1] - a[1];
      const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
      Lp.push([P[i][0] - dy * W[i], P[i][1] + dx * W[i]]);
      Rp.push([P[i][0] + dy * W[i], P[i][1] - dx * W[i]]);
    }
    g.moveTo(Lp[0][0], Lp[0][1]);
    for (let i = 1; i < n; i++) { const m = [(Lp[i - 1][0] + Lp[i][0]) / 2, (Lp[i - 1][1] + Lp[i][1]) / 2]; g.quadraticCurveTo(Lp[i - 1][0], Lp[i - 1][1], m[0], m[1]); }
    g.lineTo(Lp[n - 1][0], Lp[n - 1][1]);
    // 末端圆头
    const e = P[n - 1], w = W[n - 1];
    g.quadraticCurveTo(e[0] + (e[0] - P[n - 2][0]) * 0.25, e[1] + (e[1] - P[n - 2][1]) * 0.25 + w * 0.3, Rp[n - 1][0], Rp[n - 1][1]);
    for (let i = n - 2; i >= 0; i--) { const m = [(Rp[i + 1][0] + Rp[i][0]) / 2, (Rp[i + 1][1] + Rp[i][1]) / 2]; g.quadraticCurveTo(Rp[i + 1][0], Rp[i + 1][1], m[0], m[1]); }
    g.lineTo(Rp[0][0], Rp[0][1]);
    g.closePath();
  };
}

