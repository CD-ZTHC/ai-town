// 每帧的物体与角色：水面、动态物件、构筑物与裂隙、异界生物、特效、喷泉、热气球、访客化身、居民
// 以 Renderer 的方法形式挂载（见 render.js 末尾），方法里的 this 就是 Renderer。
import { buildSprites, sprSize } from '../sprites.js';
import { TREE_W, TREE_H, BASE_X as TREE_BASE_X, BASE_Y as TREE_BASE_Y } from '../art/plant.js';
import { TS, T, SCALE, h2, hexToRgb, roundRect } from './util.js';
import * as P from '../art/props.js';
import { actionPose } from '../art/catalog.js';

export class Objects {
  drawWater(ctx, vx0, vy0, vx1, vy1) {
    const { W, H } = this.world;
    const t = this.time;
    const x0 = Math.max(0, Math.floor(vx0 / TS)), y0 = Math.max(0, Math.floor(vy0 / TS));
    const x1 = Math.min(W - 1, Math.ceil(vx1 / TS)), y1 = Math.min(H - 1, Math.ceil(vy1 / TS));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const tt = this.tileAt(x, y);
      if (tt !== T.WATER && tt !== T.DEEP) continue;
      const X = x * TS, Y = y * TS;
      // 云溪镇北面河流的坐标：只有云溪地图按河流画顺流的波纹
      const river = (this.scenery || 'yunxi') === 'yunxi' && x >= 44 && x <= 49 && y < 32;
      for (let i = 0; i < 2; i++) {
        const ph = h2(x, y, i) * 6.28;
        const a = (Math.sin(t * 1.6 + ph) + 1) / 2;
        if (a < 0.35) continue;
        ctx.fillStyle = `rgba(255,255,255,${(a - 0.35) * 0.55})`;
        const drift = river ? ((t * 14 + h2(x, y, i + 5) * 32) % 32) : Math.sin(t * 0.8 + ph) * 3;
        const lx = X + 4 + h2(x, y, i + 2) * 18, ly = Y + 6 + h2(x, y, i + 3) * 20;
        if (river) ctx.fillRect(lx, Y + drift, 2, 6);
        else ctx.fillRect(lx + drift, ly, 7, 2);
      }
      // 奇幻地图的水面：细小的星光 / 天光反光，慢慢明灭
      if (this.scenery === 'fantasy' && h2(x, y, 77) > 0.45) {
        const tw = (Math.sin(t * 2.2 + h2(x, y, 78) * 6.28) + 1) / 2;
        if (tw > 0.55) {
          const sx = X + 6 + h2(x, y, 79) * 20, sy = Y + 6 + h2(x, y, 80) * 20, k = (tw - 0.55) / 0.45;
          ctx.fillStyle = 'rgba(255,246,214,' + 0.75 * k + ')';
          ctx.fillRect(sx - 2.5 * k, sy, 5 * k + 1, 1); ctx.fillRect(sx, sy - 2.5 * k, 1, 5 * k + 1);
        }
      }
    }
  }

  drawObject(ctx, o, S) {
    const X = o.x * TS, Y = o.y * TS, t = this.time;
    const wind = S.weather === 'storm' ? 3.2 : S.weather === 'rain' ? 1.8 : 1;
    switch (o.type) {
      case 'tree': {
        const bio = this.world.biomes ? this.biomeIdAt?.(X + 16, Y + 24) : null;
        const variant = bio === 'autumn' ? 'autumn' : bio === 'forest' || bio === 'dark_forest' ? 'forest' : null;
        const pool = (variant && this.biomeTrees?.[variant]) || this.trees;
        const set = pool[o.kind] || pool.oak || this.trees.oak;
        const spr = set[Math.floor(o.v * set.length) % set.length];
        ctx.fillStyle = 'rgba(15,35,15,.22)';
        ctx.beginPath(); ctx.ellipse(X + 18, Y + 28, 22, 7, 0, 0, 7); ctx.fill();
        const bx = X + 16 - TREE_BASE_X, by = Y + 30 - TREE_BASE_Y;
        ctx.drawImage(spr.trunk, bx, by, TREE_W, TREE_H);
        const sway = Math.sin(t * 1.2 + o.v * 20) * 1.4 * wind + Math.sin(t * 2.7 + o.x) * 0.4 * wind;
        ctx.drawImage(spr.canopy, bx + sway, by, TREE_W, TREE_H);
        break;
      }
      case 'bush': {
        ctx.fillStyle = 'rgba(0,0,0,.15)'; ctx.beginPath(); ctx.ellipse(X + 16, Y + 26, 13, 5, 0, 0, 7); ctx.fill();
        ctx.drawImage(this.bushes[Math.floor(o.v * 4) % 4], X, Y, TS, TS);
        break;
      }
      case 'lamp': P.stampProp(ctx, P.lamp(this.sky.dark > 0.15), X, Y); break; // 夜里灯罩换暖光（光晕在氛围层）
      case 'stall': {
        // 集市摊位：赛璐璐的台面与条纹布篷（缓存），货物 emoji 摆在台面上
        P.stampProp(ctx, P.stall(o.w * TS, o.color), X, Y);
        ctx.font = '12px "Apple Color Emoji","Segoe UI Emoji",sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#000';
        for (let i = 0; i < 4; i++) ctx.fillText(o.goods, X + 10 + i * 14, Y + 10);
        break;
      }
      case 'fountain': this.drawFountain(ctx, X, Y, S); break;
      case 'board': {
        P.stampProp(ctx, P.board(Math.min(4, (S.boardCount || 0) + 2)), X, Y);
        if (S.boardCount) {
          const b = Math.sin(t * 4) * 2;
          ctx.fillStyle = '#ffcf40'; ctx.beginPath(); ctx.arc(X + 16, Y - 30 + b, 7, 0, 7); ctx.fill();
          ctx.fillStyle = '#5a3a00'; ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('!', X + 16, Y - 29 + b);
        }
        break;
      }
      case 'table': P.stampProp(ctx, P.table(o.color || '#e07a5f'), X, Y); break;
      case 'balloon': this.drawBalloon(ctx, X, Y, S); break;
      case 'well': P.stampProp(ctx, P.well(), X, Y); break;
      case 'scarecrow': {
        const s = Math.sin(t * 1.5) * 0.05 * wind;
        ctx.save(); ctx.translate(X + 16, Y + 28); ctx.rotate(s); P.stampProp(ctx, P.scarecrow(), -16, -28); ctx.restore();
        break;
      }
      case 'boat': {
        const bob = Math.sin(t * 1.3) * 2, rot = Math.sin(t * 0.9) * 0.05;
        ctx.save(); ctx.translate(X + 16, Y + 16 + bob); ctx.rotate(rot); P.stampProp(ctx, P.boat(), 0, 0); ctx.restore();
        break;
      }
      case 'moonwell': {
        P.stampProp(ctx, P.moonwell(), X, Y);
        // 井里往上飘的光点
        const cx = X + TS, cy = Y + TS + 4;
        for (let i = 0; i < 5; i++) {
          const p = (t * 0.4 + i / 5) % 1;
          ctx.fillStyle = `rgba(220,235,255,${1 - p})`;
          ctx.beginPath(); ctx.arc(cx - 14 + i * 7, cy - p * 40, 1.2, 0, 7); ctx.fill();
        }
        break;
      }
      case 'moonflower': {
        // 花心的微光随呼吸明灭（花本身是缓存图）
        const glow = 0.35 + Math.sin(t * 2 + o.v * 10) * 0.2;
        ctx.fillStyle = `rgba(160,235,255,${glow * 0.5})`; ctx.beginPath(); ctx.arc(X + 16, Y + 12, 7, 0, 7); ctx.fill();
        P.stampProp(ctx, P.moonflower(o.v), X, Y);
        break;
      }
      case 'crystal': {
        P.stampProp(ctx, P.crystal(o.v), X, Y);
        const h = 20 + (Math.round(o.v * 3) / 3) * 18;
        if (Math.sin(t * 1.5 + o.v * 30) > 0.9) this.sparkle(ctx, X + 16, Y + 26 - h + 3, 2.6, '#ffffff');
        break;
      }
      case 'lily': {
        const bob = Math.sin(t + o.v * 9) * 1;
        P.stampProp(ctx, P.lily(o.v), X, Y + bob);
        break;
      }
      default: {
        // 兜底：没有专门绘制函数的物体（例如 AI 新增的类型）画成带阴影的 emoji
        const w = (o.w || 1) * TS, h = (o.h || 1) * TS;
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,.18)';
        ctx.beginPath(); ctx.ellipse(X + w / 2, Y + h - 3, w * 0.4, 5, 0, 0, 7); ctx.fill();
        ctx.font = `${Math.round(Math.min(w, h) * 0.8)}px sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
        ctx.fillText(o.emoji || '❔', X + w / 2, Y + h - 2);
        ctx.restore();
      }
    }
  }

  /** 构筑物（例如萤火结界）：地面光圈 + 浮动的 emoji */
  drawEntity(ctx, e) {
    const X = e.x * TS + TS / 2, Y = e.y * TS + TS / 2, t = this.time;
    const col = e.light?.color || '255,220,140';
    const pulse = 0.5 + Math.sin(t * 2.4 + e.x) * 0.15;
    const r = (e.light ? e.light.r / 110 : 1) * TS * 2.6;
    const g = ctx.createRadialGradient(X, Y + 8, 4, X, Y + 8, r);
    g.addColorStop(0, `rgba(${col},${0.32 * pulse})`); g.addColorStop(1, `rgba(${col},0)`);
    ctx.fillStyle = g; ctx.fillRect(X - r, Y + 8 - r, r * 2, r * 2);
    ctx.strokeStyle = `rgba(${col},${0.55 * pulse})`; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(X, Y + 10, r * 0.55, r * 0.22, 0, 0, 7); ctx.stroke();
    ctx.save();
    ctx.font = '20px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    const n = e.light ? 5 : 1;
    for (let i = 0; i < n; i++) {
      const ang = t * 0.6 + (i / n) * Math.PI * 2;
      const px = n > 1 ? X + Math.cos(ang) * r * 0.5 : X, py = n > 1 ? Y + 10 + Math.sin(ang) * r * 0.2 : Y + 10;
      ctx.fillText(e.emoji || '✨', px, py - 4 + Math.sin(t * 3 + i) * 2);
    }
    ctx.restore();
  }

  /** 镜湖裂隙：旋转的紫色涡流，大小随阶段变化 */
  drawPortal(ctx, e) {
    const X = e.x * TS + TS / 2, Y = e.y * TS + TS / 2, t = this.time;
    const size = { crack: 0.5, open: 1.3, wide: 2.2, stable: 1.4 }[e.stage] ?? 1;
    const stable = e.stage === 'stable';
    const R = TS * 1.6 * size;
    const g = ctx.createRadialGradient(X, Y, 2, X, Y, R * 1.6);
    g.addColorStop(0, stable ? 'rgba(255,230,160,.55)' : 'rgba(190,150,255,.65)');
    g.addColorStop(0.5, stable ? 'rgba(180,160,255,.25)' : 'rgba(110,70,200,.35)');
    g.addColorStop(1, 'rgba(60,30,120,0)');
    ctx.fillStyle = g; ctx.fillRect(X - R * 1.6, Y - R * 1.6, R * 3.2, R * 3.2);
    ctx.save();
    ctx.translate(X, Y); ctx.scale(1, 0.45);
    for (let i = 0; i < 4; i++) {
      ctx.strokeStyle = stable ? `rgba(255,${220 - i * 20},150,${0.7 - i * 0.12})` : `rgba(${180 - i * 20},${120 - i * 15},255,${0.8 - i * 0.15})`;
      ctx.lineWidth = 3 - i * 0.5;
      ctx.beginPath(); ctx.arc(0, 0, R * (1 - i * 0.2), t * (1.2 + i * 0.4), t * (1.2 + i * 0.4) + Math.PI * 1.3); ctx.stroke();
    }
    if (e.stage === 'crack') { ctx.strokeStyle = 'rgba(200,170,255,.9)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-R, 0); ctx.lineTo(-R * 0.3, -4); ctx.lineTo(R * 0.2, 3); ctx.lineTo(R, -1); ctx.stroke(); }
    ctx.restore();
  }

  /** 异界生物：和威胁同一个怪物画法（冒险 §4.1），名字挂在头顶 */
  drawCreature(ctx, c) {
    if (!this.creatureSprites[c.type]) return;
    this.drawMonster(ctx, { ...c, type: `c_${c.type}`, maxHp: null }, this.creatureLooks?.[c.type] || { bodyPlan: 'blob' }, this.S, `creature:${c.id}`);
    // 驱影：看见渡客先愣一下——头顶冒一个「！」
    if (c.alert) {
      const m = this.monSeen?.[c.id], x = c.dx * TS + TS / 2, y = (m ? m.fy - m.H : c.dy * TS) - 4 - Math.abs(Math.sin(this.time * 10)) * 3;
      ctx.save(); ctx.font = 'bold 16px sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(30,20,40,.85)'; ctx.fillStyle = '#ffd166';
      ctx.strokeText('！', x, y); ctx.fillText('！', x, y); ctx.restore();
    }
    if (c.friendly && c.name) {
      const m = this.monSeen?.[c.id];
      ctx.save(); ctx.font = '11px sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#ffd6ee';
      ctx.fillText(`💜${c.name}`, c.dx * TS + TS / 2, (m ? m.fy - m.H : c.dy * TS) - 2); ctx.restore();
    } else if (c.wild && c.name && !c.friendly) {
      // 白天野外怪 / 夜里影子：头顶名字，方便认种类（暗月界副本里的怪也一样）
      const m = this.monSeen?.[c.id];
      ctx.save(); ctx.font = '11px sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#e9d8ff';
      ctx.strokeStyle = 'rgba(20,12,30,.75)'; ctx.lineWidth = 3;
      const tx = c.dx * TS + TS / 2, ty = (m ? m.fy - m.H : c.dy * TS) - 2;
      ctx.strokeText(c.name, tx, ty); ctx.fillText(c.name, tx, ty); ctx.restore();
    }
  }

  drawVfx(ctx) {
    const t = this.time;
    this.vfx = this.vfx.filter((v) => t - v.born < v.life);
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const v of this.vfx) {
      const k = (t - v.born) / v.life; // 0 → 1
      const X = v.x * TS + TS / 2, Y = v.y * TS + TS / 2;
      const R = (v.radius || 2) * TS;
      const [r, g, b] = hexToRgb(v.color || '#ffe08a');
      const a = 1 - k;
      ctx.globalAlpha = a;
      switch (v.preset) {
        case 'glow_ring':
        case 'ripple': {
          const rings = v.preset === 'ripple' ? 3 : 2;
          for (let i = 0; i < rings; i++) {
            const kk = Math.max(0, k - i * 0.15);
            ctx.strokeStyle = `rgb(${r},${g},${b})`; ctx.lineWidth = 3 * (1 - kk);
            ctx.beginPath(); ctx.ellipse(X, Y + 8, R * kk, R * kk * 0.45, 0, 0, 7); ctx.stroke();
          }
          break;
        }
        case 'burst': {
          for (let i = 0; i < 12; i++) {
            const ang = (i / 12) * Math.PI * 2;
            ctx.fillStyle = `rgb(${r},${g},${b})`;
            ctx.fillRect(X + Math.cos(ang) * R * k * 1.4 - 2, Y + Math.sin(ang) * R * k * 1.4 - 2, 4, 4);
          }
          break;
        }
        case 'split': {
          // 创世：一道金色的裂缝从天到地劈开，四周一圈光
          const L = R * 3, segs = 14;
          ctx.save();
          ctx.globalAlpha = Math.min(1, (1 - k) * 1.6);
          ctx.shadowColor = `rgb(${r},${g},${b})`; ctx.shadowBlur = 24;
          for (const [w, col] of [[10 * (1 - k) + 3, `rgb(${r},${g},${b})`], [3, '#fff']]) {
            ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath();
            for (let i = 0; i <= segs; i++) {
              const yy = Y - L + (2 * L * i) / segs * Math.min(1, k * 4);
              const xx = X + Math.sin(i * 2.7 + v.seed * 10) * TS * 0.6 * (i % 2 ? 1 : -1);
              i ? ctx.lineTo(xx, yy) : ctx.moveTo(xx, yy);
            }
            ctx.stroke();
          }
          ctx.globalAlpha = (1 - k) * 0.5;
          const gr = ctx.createRadialGradient(X, Y, 0, X, Y, R * 2);
          gr.addColorStop(0, `rgba(${r},${g},${b},0.9)`); gr.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = gr; ctx.fillRect(X - R * 2, Y - R * 2, R * 4, R * 4);
          ctx.restore();
          break;
        }
        case 'quake': {
          ctx.strokeStyle = `rgba(${r},${g},${b},.8)`;
          for (let i = 0; i < 3; i++) {
            const kk = Math.min(1, k * 1.5 + i * 0.15);
            ctx.lineWidth = 4 * (1 - kk) + 1;
            ctx.beginPath(); ctx.ellipse(X, Y + 8, R * kk * 1.4, R * kk * 0.6, 0, 0, 7); ctx.stroke();
          }
          break;
        }
        case 'sparkle':
        case 'heal':
        case 'notes': {
          const glyph = { sparkle: '✦', heal: '✚', notes: '♪' }[v.preset];
          ctx.fillStyle = `rgb(${r},${g},${b})`;
          ctx.font = `bold ${v.preset === 'notes' ? 18 : 14}px sans-serif`;
          for (let i = 0; i < 6; i++) {
            const ox = Math.sin(i * 2.1) * R * 0.6 + Math.sin(t * 4 + i) * 4;
            ctx.fillText(glyph, X + ox, Y - 10 - k * 40 - (i % 3) * 10);
          }
          break;
        }
      }
    }
    ctx.restore();
  }

  drawFountain(ctx, X, Y, S) {
    const t = this.time;
    const cx = X + 48, cy = Y + 50;
    P.stampProp(ctx, P.fountainBase(), X, Y);
    // 涟漪
    for (let i = 0; i < 3; i++) {
      const p = ((t * 0.5 + i / 3) % 1);
      ctx.strokeStyle = `rgba(255,255,255,${0.5 * (1 - p)})`; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.ellipse(cx, cy, 8 + p * 30, 4 + p * 16, 0, 0, 7); ctx.stroke();
    }
    // 水柱粒子
    const Sp = this.particles.spray;
    if (Sp.length < 90) for (let i = 0; i < 3; i++) {
      const a = Math.random() * Math.PI * 2;
      Sp.push({ x: cx, y: cy - 34, vx: Math.cos(a) * (14 + Math.random() * 10), vy: -40 - Math.random() * 20, z: cy - 34, life: 0 });
    }
    // 水珠：小圆点，越往下越淡
    ctx.fillStyle = 'rgba(215,242,255,.8)';
    ctx.beginPath();
    for (const p of Sp) { const r = 1.5 - Math.min(1, p.life) * 0.6; ctx.moveTo(p.x + r, p.y); ctx.arc(p.x, p.y, r, 0, 7); }
    ctx.fill();
  }

  /** 热气球：节庆前几天在地上慢慢充气，节庆夜里升空（球皮、吊篮是缓存图，只做缩放与平移） */
  drawBalloon(ctx, X, Y, S) {
    const t = this.time;
    const minute = S.t % 1440;
    const launched = S.festival && minute > 19.5 * 60;
    const inflating = S.day >= 3 && !launched;
    const env = P.balloonEnvelope(), [ex0, ey0, ex1, ey1] = env.box;
    const envAt = (x, y, s) => ctx.drawImage(env, x + ex0 * s, y + ey0 * s, (ex1 - ex0) * s, (ey1 - ey0) * s);
    if (!launched) {
      if (!inflating) return P.stampProp(ctx, P.balloonPile(), X, Y);
      P.stampProp(ctx, P.balloonBasket(), X + 16, Y + 14);
      envAt(X + 16, Y - 22, (0.6 + Math.sin(t * 0.8) * 0.05) * (26 / 34));
      return;
    }
    const rise = Math.min(260, (minute - 19.5 * 60) * 6);
    const bx = X + 16 + Math.sin(t * 0.4) * 10, by = Y - 60 - rise + Math.sin(t * 0.9) * 4;
    envAt(bx, by, 1);
    P.stampProp(ctx, P.balloonBasket(), bx, by + 48);
    const fl = 0.6 + Math.random() * 0.4;
    ctx.fillStyle = `rgba(255,170,60,${fl})`; ctx.beginPath(); ctx.ellipse(bx, by + 40, 3, 6 * fl, 0, 0, 7); ctx.fill();
    this.balloonLight = { x: bx, y: by };
  }

  /** 四角星闪光 */
  sparkle(ctx, x, y, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(x, y - r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.quadraticCurveTo(x, y, x, y + r); ctx.quadraticCurveTo(x, y, x - r, y); ctx.quadraticCurveTo(x, y, x, y - r); ctx.fill();
  }

  /**
   * 画一个人：按姿势取帧（art/character.js 按需生成），站着时轻轻呼吸（以脚底为轴竖向缩放 ±1%，不另画帧）。
   * 返回 { y0 头顶, draw }，draw 可以重复调用（受击闪白）。
   */
  figure(ctx, spr, cx, fy, dir, pose, i, { k = 1, seed = '' } = {}) {
    const img = spr.frame ? spr.frame(pose, dir, i) : spr[dir]?.[0] || spr.down[0];
    const [lw, lh] = sprSize(img);
    const w = lw * SCALE * k;
    let h = lh * SCALE * k;
    if (pose === 'stand' || pose === 'sit') h *= 1 + Math.sin(this.time * 2.4 + (seed.length || 0) * 1.7) * 0.01;
    const top = fy - h + 4 * k; // 动作帧上方有留白（py）：名牌照旧贴着头顶
    return { y0: top + (img.py || 0) * SCALE * k, draw: () => ctx.drawImage(img, Math.round(cx - w / 2), Math.round(top), Math.round(w), Math.round(h)) };
  }

  /**
   * 居民这一帧的姿势：走 / 跑（战斗中或赶路）、刚用过能力就摆那个能力的动作、在田里采、在地点干活（按地点，见 catalog 的 ACTION_POSES）、
   * 在长椅上坐、站
   */
  agentPose(a, S) {
    if (a.moving) return [a.spd > 3.2 || S.fightKeys?.has(`agent:${a.id}`) ? 'run' : 'walk', a.walkPhase * 3];
    const t = this.time * 2.5 + a.dx;
    if (a.use) return [actionPose('ability', a.use, 'talk'), t];
    const at = this.objectAt(Math.round(a.dx), Math.round(a.dy));
    if (a.status === 'working' || a.status === 'acting') return [at === 'crop' ? 'gather' : actionPose('place', a.loc, 'craft'), t];
    if (at === 'bench' && a.status !== 'sleeping') return ['sit', 0];
    return ['stand', 0];
  }
  /** 这一格上的静态物体类型（长椅、作物……），按世界缓存成表 */
  objectAt(x, y) {
    if (this._objAtWorld !== this.world) { this._objAtWorld = this.world; this._objAt = new Map((this.world?.objects || []).map((o) => [`${o.x},${o.y}`, o.type])); }
    return this._objAt.get(`${x},${y}`);
  }

  /** 访客化身：带兜帽的斗篷小人 + 名牌（自己的化身有金色光圈） */
  drawAvatar(ctx, v, S) {
    const cx = v.dx * TS + TS / 2, fy = v.dy * TS + TS - 2;
    ctx.fillStyle = 'rgba(0,0,0,.22)'; ctx.beginPath(); ctx.ellipse(cx, fy, 10, 4, 0, 0, 7); ctx.fill();
    if (v.mine) {
      const p = (Math.sin(this.time * 4) + 1) / 2;
      ctx.strokeStyle = `rgba(255,214,102,${0.6 + p * 0.4})`; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(cx, fy, 14 + p * 2, 5 + p, 0, 0, 7); ctx.stroke();
    }
    // 人物精灵（和居民同一个生成器）：按形象缓存，行走时换帧；被打倒时半透明闪烁
    const look = v.look || { skin: '#f7d5bd', hair: '#5a3a22', hairStyle: 'short', shirt: v.color, pants: '#4a4a5a', acc: [] };
    const k = JSON.stringify(look);
    const cache = (this.avatarSprites ||= {});
    if (cache[v.id]?.k !== k) cache[v.id] = { k, spr: buildSprites(look, v.name) };
    const spr = cache[v.id].spr;
    // 动作：走路 6 帧；生活动作（自己看读条，别人看服务器转发的 act）
    const work = v.mine ? S.life?.busy?.pose : v.act;
    // 驱影（生活世界）：战斗里的动作优先（蓄力、重击、举防御、反击、回刺、闪避、受击、昏倒）
    const fightPose = S.life ? this.avatarCombatPose(v, S) : null;
    const [pose, i] = fightPose || (v.moving ? ['walk', this.time * 12] : work ? [work, this.time * 3] : ['stand', 0]);
    const { y0, draw } = this.figure(ctx, spr, cx, fy, v.dir, pose, i, { seed: v.id });
    ctx.save();
    if (pose === 'faint' || pose === 'down') {
      // 昏倒 / 倒地：整个人放倒在地上（以脚底为轴转 90°）；昏倒才转星星
      ctx.translate(cx, fy); ctx.rotate(v.dir === 'left' ? Math.PI / 2 : -Math.PI / 2); ctx.translate(-cx, -fy + 4);
      ctx.globalAlpha = pose === 'down' ? 0.92 : 0.85;
      draw();
      ctx.restore();
      if (pose === 'faint') this.faintStars(ctx, cx + (v.dir === 'left' ? 30 : -30), fy - 10);
      return;
    }
    if (v.down) ctx.globalAlpha = 0.35 + (Math.sin(this.time * 12) > 0 ? 0.3 : 0);
    draw();
    if (this.flashing(`avatar:${v.id}`)) this.flashOver(ctx, draw);
    ctx.restore();
    ctx.save();
    ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    const label = `👣${v.name}`;
    const w = ctx.measureText(label).width + 8;
    ctx.fillStyle = 'rgba(20,20,30,.6)'; roundRect(ctx, cx - w / 2, y0 - 16, w, 14, 5); ctx.fill();
    ctx.fillStyle = v.mine ? '#ffe08a' : '#fff'; ctx.fillText(label, cx, y0 - 3);
    ctx.restore();
  }

  /**
   * 渡客在战斗里的姿势（驱影，docs/design/combat-life.md）：返回 [姿势, 帧] 或 null（照常走路 / 干活）。
   * 来源：快照里的 fights（读条、架势状态）+ combat 事件记下的出手 / 受击时刻（notePose / flashes）
   */
  avatarCombatPose(v, S) {
    const key = `avatar:${v.id}`, t = this.time;
    if (v.down) return ['faint', 0];
    const f = S.fighters?.get(key);
    const note = this.poses?.[key], age = note ? t - note.born : 9;
    const hitAt = this.flashes?.[key];
    const st = f?.st || [];
    // 站不稳 / 倒地：被重击或旋风打趴（stun），姿势与昏倒区分开
    if (st.includes('stun') || (note && note.kind === 'down' && age < 1.0)) return ['down', 0];
    if (hitAt != null && t - hitAt < 0.28 && !st.includes('brace') && !st.includes('counter')) return ['hit', 0];
    if (note && age < 0.55) {
      if (note.kind === 'spin') return ['spin', age * 10];
      if (note.kind === 'smash') return ['smash', age < 0.12 ? 0 : 1];
      if (note.kind === 'riposte') return ['riposte', age < 0.12 ? 0 : 1];
      if (note.kind === 'blocked') return ['block', 1];
      if (note.kind === 'dodge') return ['dodge', age < 0.2 ? 0 : 1];
      if (note.kind === 'thrust') return ['throw', 1];
      if (note.kind === 'slash') return ['slash', age < 0.1 ? 0 : 1];
    }
    if (f?.act?.phase === 'windup') {
      if (f.act.skill === 'smash' || f.act.skill === 'windmill') return ['charge', t * 8];
      if (f.act.skill === 'firefly_shot') return ['throw', 0];
      if (f.act.skill === 'strike') return ['slash', 0];
    }
    if (st.includes('brace')) return ['block', 0];
    if (st.includes('counter')) return ['counter', t * 2];
    if (v.moving) return null;
    // 身边有影子怪 / 正在打：战斗待机（白天野外怪同样 wild）
    if (f || (S.creatures || []).some((c) => c.wild && Math.hypot(c.dx - v.dx, c.dy - v.dy) < 6)) return ['ready', t * 2];
    return null;
  }
  /** 昏倒时头顶转圈的小星星 */
  faintStars(ctx, x, y) {
    const t = this.time;
    ctx.save();
    for (let i = 0; i < 3; i++) {
      const a = t * 4 + (i * Math.PI * 2) / 3;
      this.sparkle(ctx, x + Math.cos(a) * 9, y + Math.sin(a) * 3, 3.5, i ? '#ffe08a' : '#fff6c8');
    }
    ctx.restore();
  }

  drawAgent(ctx, a, S) {
    const spr = this.sprites[a.id];
    if (!spr) return;
    const cx = a.dx * TS + TS / 2, fy = a.dy * TS + TS - 2;
    const [pose, i] = this.agentPose(a, S);
    const bob = a.speaking && pose !== 'sit' ? -Math.abs(Math.sin(this.time * 9)) * 2 : 0;
    const sel = S.selected === a.id;
    // 影子
    ctx.fillStyle = 'rgba(0,0,0,.22)';
    ctx.beginPath(); ctx.ellipse(cx, fy, 11, 4, 0, 0, 7); ctx.fill();
    if (sel || S.hover === a.id) {
      const p = (Math.sin(this.time * 4) + 1) / 2;
      ctx.strokeStyle = sel ? `rgba(255,214,102,${0.6 + p * 0.4})` : 'rgba(255,255,255,.7)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(cx, fy, 15 + p * 3, 6 + p, 0, 0, 7); ctx.stroke();
    }
    const { draw } = this.figure(ctx, spr, cx, fy + bob, a.dir, pose, i, { seed: a.id });
    // 武器与盾（冒险 §4.2）：朝上时在身后
    if (a.dir === 'up') this.drawGear(ctx, `agent:${a.id}`, cx, fy + bob, a.dir, a.wp, a.sh);
    draw();
    if (this.flashing(`agent:${a.id}`)) this.flashOver(ctx, draw);
    if (a.dir !== 'up') this.drawGear(ctx, `agent:${a.id}`, cx, fy + bob, a.dir, a.wp, a.sh);
    this.drawAgentStatus(ctx, a);
  }
}
