// 生活系统的画面（docs/design/mmo-life.md）：采集节点、工作台、焦点圈、头顶的喊话与飘字。
// 节点用和地图一样的 2 倍像素画（每「像素」2×2），采空时换成采过的样子。以 Renderer 的方法形式挂载（见 render.js 末尾）。
import { TS, roundRect, reducedMotion } from './util.js';

const P = 2; // 一个像素点
const px = (ctx, x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w * P, h * P); };

export class LifeLayer {
  /** 把节点、工作台放进 y 排序 */
  lifeItems(S, items) {
    const L = S.life;
    if (!L) return;
    for (const n of L.nodes) items.push({ y: n.y * TS + TS * 0.7, ln: n });
    for (const s of L.stations) items.push({ y: s.y * TS + TS * 0.75, ls: s });
  }

  drawLifeNode(ctx, n, S) {
    const X = n.x * TS, Y = n.y * TS, t = this.time;
    const empty = n.stock <= 0;
    const focus = S.life.target === n.id;
    if (focus) this.lifeRing(ctx, X + TS / 2, Y + TS * 0.82, empty);
    const sway = reducedMotion() ? 0 : Math.round(Math.sin(t * 1.8 + n.x * 1.7) * 0.6);
    ctx.save();
    if (empty) ctx.globalAlpha = 0.85;
    switch (n.def) {
      case 'herb_patch': {
        px(ctx, X + 8, Y + 22, 8, 2, 'rgba(0,0,0,.18)');
        if (empty) { px(ctx, X + 10, Y + 18, 1, 3, '#5d7a3a'); px(ctx, X + 16, Y + 19, 1, 2, '#5d7a3a'); px(ctx, X + 20, Y + 18, 1, 3, '#5d7a3a'); break; }
        for (const [dx, dy, c] of [[6, 14, '#3f7a3a'], [12, 10, '#4f9446'], [18, 13, '#3f7a3a'], [10, 16, '#5fae52'], [16, 16, '#5fae52']]) px(ctx, X + dx + sway, Y + dy, 4, 3, c);
        px(ctx, X + 14 + sway, Y + 8, 2, 2, '#7cc96a');
        px(ctx, X + 9 + sway, Y + 12, 1, 1, '#e8f4d8'); px(ctx, X + 21 + sway, Y + 14, 1, 1, '#e8f4d8');
        break;
      }
      case 'flower_bed': {
        px(ctx, X + 6, Y + 22, 10, 2, 'rgba(0,0,0,.16)');
        for (const [dx, dy] of [[8, 16], [14, 13], [20, 16], [11, 19], [18, 20]]) px(ctx, X + dx, Y + dy + 2, 1, 3, '#4f8a3e');
        if (empty) break;
        for (const [dx, dy, c] of [[7, 14, '#f2d16b'], [13, 11, '#f0a3b5'], [19, 14, '#f2d16b'], [10, 17, '#f7f0e0'], [17, 18, '#f0a3b5']]) { px(ctx, X + dx + sway, Y + dy, 2, 2, c); px(ctx, X + dx + 1 + sway, Y + dy + 1, 1, 1, '#c77a2a'); }
        break;
      }
      case 'ramie_field': {
        px(ctx, X + 6, Y + 24, 10, 2, 'rgba(0,0,0,.16)');
        for (let i = 0; i < 4; i++) {
          const x = X + 7 + i * 5, h = empty ? 2 : 9 + (i % 2) * 2;
          px(ctx, x + (empty ? 0 : sway), Y + 24 - h * P, 1, h, empty ? '#8a8a4a' : '#6f9a45');
          if (!empty) { px(ctx, x - 2 + sway, Y + 24 - h * P + 4, 1, 1, '#8fbf5a'); px(ctx, x + 2 + sway, Y + 24 - h * P + 8, 1, 1, '#8fbf5a'); px(ctx, x + sway, Y + 24 - h * P - 2, 1, 1, '#c9d98a'); }
        }
        break;
      }
      case 'deadwood': {
        px(ctx, X + 4, Y + 22, 12, 2, 'rgba(0,0,0,.2)');
        if (empty) { px(ctx, X + 10, Y + 16, 6, 3, '#6b4a30'); px(ctx, X + 12, Y + 16, 2, 1, '#a07a50'); break; }
        px(ctx, X + 4, Y + 14, 11, 4, '#7a5534'); px(ctx, X + 4, Y + 14, 11, 1, '#956a42');
        px(ctx, X + 24, Y + 13, 3, 5, '#c9a070'); px(ctx, X + 25, Y + 15, 1, 1, '#8a6040');
        px(ctx, X + 10, Y + 12, 1, 1, '#5b8a3a'); px(ctx, X + 16, Y + 12, 2, 1, '#4f7a34');
        break;
      }
      case 'fishing_spot': {
        // 码头边的木桩 + 水里一圈圈的涟漪（采空时水面平静）
        px(ctx, X + 13, Y + 10, 3, 7, '#6b4a30'); px(ctx, X + 13, Y + 10, 3, 1, '#8f6a44');
        if (!empty) {
          const k = reducedMotion() ? 0.5 : (t * 0.6 + n.x * 0.37) % 1;
          ctx.strokeStyle = `rgba(230,245,255,${0.55 * (1 - k)})`; ctx.lineWidth = 1.5;
          const wx = this.lifeWaterDir(n);
          ctx.beginPath(); ctx.ellipse(X + TS / 2 + wx[0] * TS * 0.9, Y + TS / 2 + wx[1] * TS * 0.9, 4 + k * 9, 2 + k * 4, 0, 0, 7); ctx.stroke();
          px(ctx, X + TS / 2 + wx[0] * TS * 0.9 - 3, Y + TS / 2 + wx[1] * TS * 0.9 - 1, 3, 1, 'rgba(20,40,60,.35)');
        }
        break;
      }
      default: ctx.font = '18px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('✿', X + TS / 2, Y + TS * 0.7);
    }
    ctx.restore();
    // 能采的节点上方一闪一闪的小光点（让它们从装饰性的草丛里跳出来）
    if (!empty && !reducedMotion()) {
      const k = (Math.sin(t * 2.2 + n.x * 2.1 + n.y) + 1) / 2;
      if (k > 0.55) { ctx.fillStyle = `rgba(255,236,170,${(k - 0.55) * 2})`; const sx = X + 8 + ((n.x * 7) % 16), sy = Y + 6 - k * 4; ctx.fillRect(sx, sy, 2, 2); ctx.fillRect(sx - 2, sy + 0.5, 1, 1); ctx.fillRect(sx + 3, sy + 0.5, 1, 1); }
    }
    // 焦点：库存点点
    if (focus && n.max > 1) {
      for (let i = 0; i < n.max; i++) { ctx.fillStyle = i < n.stock ? '#f2b46d' : 'rgba(255,240,220,.25)'; ctx.fillRect(X + TS / 2 - n.max * 2.5 + i * 5, Y + TS + 1, 3, 3); }
    }
    // 正在采：读条
    const b = S.life.busy;
    if (b && b.id === n.id) this.lifeProgress(ctx, X + TS / 2, Y - 2, b.k);
  }
  /** 钓点朝哪边是水（缓存） */
  lifeWaterDir(n) {
    const key = `${n.x},${n.y}`;
    this._lifeWater ||= {};
    if (this._lifeWater[key]) return this._lifeWater[key];
    let d = [0, 1];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const tt = this.tileAt(n.x + dx, n.y + dy); if (tt === 4 || tt === 9) { d = [dx, dy]; break; } }
    return (this._lifeWater[key] = d);
  }

  drawLifeStation(ctx, s, S) {
    const X = s.x * TS, Y = s.y * TS, t = this.time;
    const focus = S.life.target === s.id;
    if (focus) this.lifeRing(ctx, X + TS / 2, Y + TS * 0.86, false);
    px(ctx, X + 4, Y + 24, 12, 2, 'rgba(0,0,0,.22)');
    if (s.def === 'stove') {
      px(ctx, X + 5, Y + 12, 11, 6, '#8a4a35'); px(ctx, X + 5, Y + 12, 11, 1, '#a65d44');
      for (const [dx, dy] of [[7, 16], [15, 18], [21, 16]]) px(ctx, X + dx, Y + dy, 3, 1, '#6e3a2a');
      px(ctx, X + 11, Y + 18, 5, 3, '#2a1a14');
      const f = reducedMotion() ? 0 : Math.round(Math.sin(t * 9 + s.x) * 1);
      px(ctx, X + 12, Y + 19 - f, 3, 2, '#f2b46d'); px(ctx, X + 13, Y + 18 - f, 2, 1, '#ffe08a');
      px(ctx, X + 9, Y + 6, 7, 3, '#3a3a40'); px(ctx, X + 9, Y + 6, 7, 1, '#55555c');
      if (!reducedMotion()) { const k = (t * 0.5) % 1; ctx.fillStyle = `rgba(240,240,240,${0.35 * (1 - k)})`; ctx.fillRect(X + 15, Y + 4 - k * 10, 3, 3); }
    } else if (s.def === 'loom') {
      px(ctx, X + 6, Y + 6, 1, 9, '#7a5534'); px(ctx, X + 24, Y + 6, 1, 9, '#7a5534'); px(ctx, X + 6, Y + 6, 10, 1, '#956a42'); px(ctx, X + 6, Y + 18, 10, 1, '#956a42');
      for (let i = 0; i < 8; i++) px(ctx, X + 9 + i * 2, Y + 8, 0.5, 5, '#e9dcc0');
      px(ctx, X + 9, Y + 14, 8, 2, '#d9c7a0'); px(ctx, X + 9, Y + 14, 8, 0.5, '#a8402c');
    } else if (s.def === 'bench') {
      px(ctx, X + 4, Y + 12, 12, 2, '#956a42'); px(ctx, X + 4, Y + 12, 12, 0.5, '#b08050');
      px(ctx, X + 6, Y + 16, 1, 4, '#6b4a30'); px(ctx, X + 24, Y + 16, 1, 4, '#6b4a30');
      px(ctx, X + 9, Y + 9, 6, 1, '#c8c8c8'); px(ctx, X + 9, Y + 10, 6, 0.5, '#8a8a8a'); px(ctx, X + 21, Y + 9, 2, 2, '#c9a070');
    }
    // 招牌（一直显示：工作台是地标）
    this.lifeTag(ctx, X + TS / 2, Y - 4, `${s.emoji} ${s.name}`, focus);
    const b = S.life.busy;
    if (b && b.id === s.id) this.lifeProgress(ctx, X + TS / 2, Y - 16, b.k);
  }

  lifeRing(ctx, x, y, dim) {
    const k = reducedMotion() ? 0.5 : (Math.sin(this.time * 4) + 1) / 2;
    ctx.save();
    ctx.strokeStyle = dim ? 'rgba(192,182,166,.6)' : `rgba(242,180,109,${0.55 + 0.35 * k})`;
    ctx.lineWidth = 1.5; ctx.setLineDash([3, 2]);
    ctx.beginPath(); ctx.ellipse(x, y, 13, 5, 0, 0, 7); ctx.stroke();
    ctx.restore();
  }
  lifeProgress(ctx, x, y, k) {
    ctx.fillStyle = 'rgba(21,19,15,.75)'; ctx.fillRect(x - 13, y - 3, 26, 5);
    ctx.fillStyle = '#f2b46d'; ctx.fillRect(x - 12, y - 2, 24 * Math.max(0, Math.min(1, k)), 3);
  }
  /** 纸签：小号宋体、米色底 */
  lifeTag(ctx, x, y, text, on) {
    ctx.save();
    ctx.font = '7px "Yunxi Serif", serif';
    const w = Math.ceil(ctx.measureText(text).width) + 6;
    ctx.fillStyle = on ? '#f4ead6' : 'rgba(244,234,214,.82)';
    roundRect(ctx, Math.round(x - w / 2), Math.round(y - 9), w, 10, 2); ctx.fill();
    ctx.strokeStyle = 'rgba(90,64,36,.45)'; ctx.lineWidth = 0.5; ctx.stroke();
    ctx.fillStyle = '#2f261c'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y - 3.6);
    ctx.restore();
  }

  /** 屏幕坐标：头顶的喊话气泡、飘字（在世界坐标里字太糊） */
  drawLifeOverlay(ctx, S, ox, oy, z) {
    const L = S.life;
    if (!L) return;
    const byId = Object.fromEntries((S.avatars || []).map((v) => [v.id, v]));
    const latest = {};
    for (const s of L.says) if (s.ago < 7000 && byId[s.avatar]) latest[s.avatar] = s;
    ctx.save();
    ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    // 气泡放在名牌之上；离得近的两个人，后说的那句往上叠，不互相遮住
    const placed = [];
    for (const s of Object.values(latest).sort((a, b) => b.ago - a.ago)) {
      const v = byId[s.avatar];
      const x = ox + (v.dx * TS + TS / 2) * z;
      let y = oy + (v.dy * TS) * z - 34 * z - 22;
      ctx.font = `${s.kind === 'feat' ? '600 ' : ''}13px "Yunxi Serif", serif`;
      const text = s.text.length > 18 ? `${s.text.slice(0, 17)}…` : s.text;
      const w = ctx.measureText(text).width + 18, h = 26;
      for (let k = 0; k < 4 && placed.some((b) => Math.abs(b.x - x) < (b.w + w) / 2 + 4 && Math.abs(b.y - y) < h + 4); k++) y -= h + 6;
      placed.push({ x, y, w });
      ctx.globalAlpha = Math.min(1, (7000 - s.ago) / 800);
      ctx.fillStyle = s.kind === 'feat' ? '#2f261c' : '#f4ead6';
      roundRect(ctx, x - w / 2, y - h / 2, w, h, 6); ctx.fill();
      ctx.strokeStyle = s.kind === 'feat' ? 'rgba(242,180,109,.8)' : 'rgba(90,64,36,.4)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - 5, y + h / 2 - 0.5); ctx.lineTo(x, y + h / 2 + 6); ctx.lineTo(x + 5, y + h / 2 - 0.5); ctx.fill();
      ctx.fillStyle = s.kind === 'feat' ? '#f2b46d' : '#2f261c';
      ctx.fillText(text, x, y + 0.5);
    }
    ctx.globalAlpha = 1;
    for (const f of L.floats) {
      const x = ox + (f.x * TS + TS / 2) * z, y = oy + (f.y * TS) * z - 22 * z - f.k * 34;
      ctx.globalAlpha = Math.max(0, 1 - f.k * f.k);
      ctx.font = '600 14px "Yunxi Serif", serif';
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(21,19,15,.8)'; ctx.strokeText(f.text, x, y);
      ctx.fillStyle = f.color || '#f3ece0'; ctx.fillText(f.text, x, y);
    }
    ctx.restore();
  }
}
