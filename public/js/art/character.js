// 捏人：像 Mabinogi 的角色创建那样，用一组可替换的部件拼出一个人——
//   体型 → 腿与鞋 → 后发 → 身体与衣服 → 手臂 → 头 → 五官 → 前发 → 配饰
// 每个部件都是矢量画法（贝塞尔路径 + 色阶渐变 + 柔和的投影），最后整体描一圈墨线，
// 再按 RES 倍栅格化进缓存（4 方向 × 3 帧），所以缩放时是柔和的手绘感，而不是像素块。
// 没指定的部件（眼型、衣服款式、点缀色……）由种子决定：同一个人永远是同一张脸。
import { rng, hashStr } from './rng.js';
import { ramp, tone, rgba, mixHex } from './color.js';
import { makeCanvas, shadeFill, clipped, glow, outline, smoothPath, ellipsePath } from './paint.js';
import { HAIR_STYLES, EYE_STYLES, OUTFITS, BUILDS, EYE_COLORS, DEFAULT_WEIGHTS, OUTFIT_SHAPES } from './catalog.js';

/** 精灵的逻辑尺寸（与旧的像素精灵一样大，渲染器和头顶 UI 的对位不用改） */
export const SPR_W = 20, SPR_H = 27;
/** 栅格化倍数：逻辑 1 格 = RES 个真实像素（世界里放大 2 倍画，相当于每个世界像素 2.5 个真实像素） */
export const RES = 5;

const INK = '#2a1d22';

/** 把外观（可能缺项）补全成一份完整的「配方」。纯函数，Node 里也能测。 */
export function resolveLook(look = {}, seed = '') {
  const r = rng(hashStr(`${seed}|${look.skin || ''}|${look.hair || ''}`));
  const acc = new Set(Array.isArray(look.acc) ? look.acc : []);
  const pick = (k, list) => (Object.hasOwn(list, look[k]) ? look[k] : r.weighted(DEFAULT_WEIGHTS[k]));
  const eyes = pick('eyes', EYE_STYLES);
  const outfit = pick('outfit', OUTFITS);
  const shoes = r.weighted(DEFAULT_WEIGHTS.shoes);
  const trim = r.pick(DEFAULT_WEIGHTS.trim);
  const eyeColor = r.pick(EYE_COLORS);
  return {
    skin: look.skin || '#f3cfb3', hair: look.hair || '#3a2a1a',
    hairStyle: Object.hasOwn(HAIR_STYLES, look.hairStyle) ? look.hairStyle : 'short',
    shirt: look.shirt || '#4a90d9', pants: look.pants || '#4a4a5a',
    eyes, outfit, shoes, trim, eyeColor,
    build: Object.hasOwn(BUILDS, look.build) ? look.build : 'normal',
    acc,
    fringe: r() * 1000, // 刘海的起伏也随种子
    blush: 0.25 + r() * 0.3,
  };
}

/** 体型 → 关键点（逻辑坐标） */
function layout(S, dir) {
  const b = S.build;
  const dl = b === 'tall' ? 0.9 : b === 'short' ? -0.9 : 0; // 腿长
  const dt = b === 'tall' ? 0.5 : b === 'short' ? -0.4 : 0; // 躯干长
  const wide = b === 'stout' ? 1.25 : 1;
  const foot = 25.4;
  const ankle = foot - 1.1;
  const hip = ankle - 4.2 - dl;
  const waist = hip - 1.6;
  const sh = waist - 4.2 - dt;
  const hy = sh - 6.0;
  const side = dir === 'right';
  return {
    cx: 10, foot, ankle, hip, waist, sh, hy,
    hrx: 5.25 + (b === 'stout' ? 0.25 : 0), hry: 5.0,
    tw: (side ? 2.4 : 3.3) * wide, ww: (side ? 2.1 : 2.7) * wide, leg: (side ? 0.3 : 1.45) * wide,
  };
}

// ---------------------------------------------------------------- 腿与鞋
function drawLegs(g, S, L, dir, f) {
  const pant = S.pants;
  const long = S.acc.has('qipao') || ['robe'].includes(S.outfit);
  const leg = (x0, x1, lift, shade) => {
    const top = L.hip - 0.6, bot = L.ankle - lift;
    g.beginPath();
    g.moveTo(x0 - 1.15, top); g.lineTo(x0 + 1.15, top);
    g.quadraticCurveTo(x1 + 1.2, (top + bot) / 2, x1 + 0.95, bot);
    g.lineTo(x1 - 0.95, bot);
    g.quadraticCurveTo(x1 - 1.2, (top + bot) / 2, x0 - 1.15, top);
    g.closePath();
    shadeFill(g, shade ? tone(pant, -0.18) : pant, [x1 - 1.2, top, x1 + 1.2, bot], { line: 0.18 });
    // 鞋：圆头，鞋底一道暗边
    ellipsePath(g, x1 + (dir === 'right' ? 0.5 : 0), bot + 0.55, 1.35 + (dir === 'right' ? 0.4 : 0), 0.85);
    shadeFill(g, S.shoes, [x1 - 1.4, bot, x1 + 1.4, bot + 1.4], { line: 0.18 });
    g.fillStyle = rgba(tone(S.shoes, 0.5), 0.6); ellipsePath(g, x1 - 0.4, bot + 0.25, 0.55, 0.25); g.fill();
  };
  if (dir === 'right') {
    const s = f === 0 ? 0 : 1.5;
    const back = f === 2 ? 1 : -1;
    leg(L.cx, L.cx + back * s, 0, true);
    leg(L.cx, L.cx - back * s, 0, false);
  } else {
    const lUp = f === 1 ? 0.7 : 0, rUp = f === 2 ? 0.7 : 0;
    leg(L.cx - L.leg, L.cx - L.leg - 0.1, lUp, dir === 'up');
    leg(L.cx + L.leg, L.cx + L.leg + 0.1, rUp, dir !== 'up');
  }
  if (long) return; // 长衫 / 旗袍盖住胯
  // 胯部
  g.beginPath();
  g.moveTo(L.cx - L.ww - 0.1, L.waist - 0.4); g.lineTo(L.cx + L.ww + 0.1, L.waist - 0.4);
  g.lineTo(L.cx + L.ww + 0.2, L.hip + 0.3); g.quadraticCurveTo(L.cx, L.hip + 1.1, L.cx - L.ww - 0.2, L.hip + 0.3);
  g.closePath();
  shadeFill(g, pant, [L.cx - L.ww, L.waist, L.cx + L.ww, L.hip + 1], { line: 0.18 });
}

// ---------------------------------------------------------------- 身体与衣服
function torsoPath(g, L, hem, flare, side) {
  const { cx, sh, waist, tw, ww } = L;
  const f = side ? flare * 0.6 : flare;
  g.beginPath();
  g.moveTo(cx - tw + 0.9, sh);
  g.quadraticCurveTo(cx - tw, sh + 0.1, cx - tw, sh + 1.4);
  g.quadraticCurveTo(cx - ww - 0.15, (sh + waist) / 2 + 0.6, cx - ww, waist);
  g.quadraticCurveTo(cx - ww - f * 0.6, (waist + hem) / 2, cx - ww - f, hem);
  g.quadraticCurveTo(cx, hem + 0.7, cx + ww + f, hem);
  g.quadraticCurveTo(cx + ww + f * 0.6, (waist + hem) / 2, cx + ww, waist);
  g.quadraticCurveTo(cx + ww + 0.15, (sh + waist) / 2 + 0.6, cx + tw, sh + 1.4);
  g.quadraticCurveTo(cx + tw, sh + 0.1, cx + tw - 0.9, sh);
  g.closePath();
}

function drawTorso(g, S, L, dir) {
  const side = dir === 'right', back = dir === 'up';
  const qipao = S.acc.has('qipao');
  const shape = qipao ? { hem: 24.0, flare: 0.5, sleeve: 'short' } : OUTFIT_SHAPES[S.outfit];
  const hem = Math.min(L.ankle - 0.2, L.waist + (shape.hem - 18.6));
  const main = S.shirt;
  const box = [L.cx - L.tw, L.sh, L.cx + L.tw, hem];
  torsoPath(g, L, hem, shape.flare, side);
  shadeFill(g, main, box, { line: 0.2 });
  const R = ramp(main), T = ramp(S.trim);
  // 衣褶：两三道柔和的暗线
  clipped(g, () => torsoPath(g, L, hem, shape.flare, side), () => {
    g.strokeStyle = rgba(R.shadow, 0.55); g.lineWidth = 0.22; g.lineCap = 'round';
    for (const k of side ? [-0.6, 0.8] : [-1.4, 0.2, 1.6]) {
      g.beginPath(); g.moveTo(L.cx + k, L.waist + 0.6); g.quadraticCurveTo(L.cx + k * 1.25, (L.waist + hem) / 2, L.cx + k * 1.5, hem - 0.2); g.stroke();
    }
    // 腋下与身侧的暗部
    g.fillStyle = rgba(R.deep, 0.18);
    g.fillRect(L.cx + L.tw - 1.1, L.sh, 1.4, hem - L.sh);
  });
  if (back) {
    if (shape.sash || shape.belt) drawBelt(g, L, S, shape, side);
    return;
  }
  // 领口与衣襟
  if (qipao) {
    g.fillStyle = T.base; g.fillRect(L.cx - 1.1, L.sh - 0.4, 2.2, 0.9);
    g.strokeStyle = rgba(T.light, 0.9); g.lineWidth = 0.35;
    g.beginPath(); g.moveTo(L.cx - 0.2, L.sh + 0.4); g.quadraticCurveTo(L.cx + 1.6, L.sh + 1.2, L.cx + (side ? 1.4 : 2.2), L.sh + 2.6); g.stroke();
    // 盘扣
    g.fillStyle = T.light; for (const y of [L.sh + 1.4, L.sh + 2.6]) { ellipsePath(g, L.cx + (side ? 1.2 : 1.9), y, 0.3, 0.3); g.fill(); }
  } else if (shape.vest) {
    // 衬衣 + 马甲
    const vc = mixHex(S.pants, S.trim, 0.35);
    g.beginPath();
    g.moveTo(L.cx - L.tw + 0.5, L.sh + 0.7); g.lineTo(L.cx - 0.4, L.sh + 2.6); g.lineTo(L.cx - 0.3, hem + 0.2);
    g.lineTo(L.cx - L.ww - shape.flare, hem); g.quadraticCurveTo(L.cx - L.ww - 0.2, L.waist, L.cx - L.tw + 0.1, L.sh + 1.6); g.closePath();
    shadeFill(g, vc, box, { line: 0.18 });
    if (!side) {
      g.beginPath();
      g.moveTo(L.cx + L.tw - 0.5, L.sh + 0.7); g.lineTo(L.cx + 0.4, L.sh + 2.6); g.lineTo(L.cx + 0.3, hem + 0.2);
      g.lineTo(L.cx + L.ww + shape.flare, hem); g.quadraticCurveTo(L.cx + L.ww + 0.2, L.waist, L.cx + L.tw - 0.1, L.sh + 1.6); g.closePath();
      shadeFill(g, vc, box, { line: 0.18 });
      g.fillStyle = T.glint; for (const y of [L.sh + 3.4, L.sh + 4.6, L.waist + 0.6]) { ellipsePath(g, L.cx + 0.75, y, 0.22, 0.22); g.fill(); }
    }
  } else if (shape.open) {
    // 外套敞着，露出里面的浅色内衫
    g.beginPath();
    g.moveTo(L.cx - 0.9, L.sh + 0.2); g.lineTo(L.cx + 0.9, L.sh + 0.2); g.lineTo(L.cx + (side ? 1.2 : 0.7), hem); g.lineTo(L.cx - (side ? -0.2 : 0.7), hem); g.closePath();
    shadeFill(g, mixHex(S.trim, '#f4efe4', 0.5), box);
    g.strokeStyle = rgba(R.deep, 0.7); g.lineWidth = 0.28;
    g.beginPath(); g.moveTo(L.cx - 1.5, L.sh); g.lineTo(L.cx - 0.6, L.sh + 2.2); g.moveTo(L.cx + 1.5, L.sh); g.lineTo(L.cx + 0.6, L.sh + 2.2); g.stroke();
  } else {
    // 交领（右衽）：一道斜襟，镶点缀色的边
    g.strokeStyle = T.base; g.lineWidth = 0.6; g.lineCap = 'round';
    g.beginPath(); g.moveTo(L.cx - 1.3, L.sh + 0.1); g.quadraticCurveTo(L.cx + 0.2, L.sh + 1.6, L.cx + (side ? 1.4 : 1.7), L.waist - 0.2); g.stroke();
    g.beginPath(); g.moveTo(L.cx + 1.3, L.sh + 0.1); g.lineTo(L.cx + 0.1, L.sh + 1.3); g.stroke();
    if (S.outfit === 'dress') {
      // 布裙：胸前一块浅色的围兜，裙摆一道镶边
      g.strokeStyle = rgba(T.light, 0.95); g.lineWidth = 0.5;
      g.beginPath(); g.moveTo(L.cx - L.ww - shape.flare + 0.3, hem - 0.6); g.quadraticCurveTo(L.cx, hem + 0.1, L.cx + L.ww + shape.flare - 0.3, hem - 0.6); g.stroke();
    }
  }
  if (shape.sash || shape.belt) drawBelt(g, L, S, shape, side);
  // 围裙、白大褂
  if (S.acc.has('apron')) {
    g.beginPath();
    g.moveTo(L.cx - 1.8, L.sh + 1.6); g.lineTo(L.cx + 1.8, L.sh + 1.6); g.lineTo(L.cx + 2.6, Math.min(hem + 1.2, L.ankle - 1)); g.quadraticCurveTo(L.cx, Math.min(hem + 1.8, L.ankle - 0.6), L.cx - 2.6, Math.min(hem + 1.2, L.ankle - 1)); g.closePath();
    if (side) { g.beginPath(); g.moveTo(L.cx + 1, L.sh + 1.6); g.lineTo(L.cx + 2.4, L.sh + 1.6); g.lineTo(L.cx + 2.8, hem + 1); g.lineTo(L.cx + 1.4, hem + 1); g.closePath(); }
    shadeFill(g, '#f6efe2', box, { line: 0.18 });
    g.strokeStyle = 'rgba(200,180,150,.7)'; g.lineWidth = 0.25; g.beginPath(); g.moveTo(L.cx - 1.2, L.waist + 1.2); g.lineTo(L.cx + 1.2, L.waist + 1.2); g.stroke();
  }
  if (S.acc.has('coat')) {
    const ch = Math.min(L.ankle - 0.6, L.waist + 4.6);
    for (const s of side ? [1] : [-1, 1]) {
      g.beginPath();
      g.moveTo(L.cx + s * 0.6, L.sh); g.lineTo(L.cx + s * (L.tw + 0.2), L.sh + 0.4); g.lineTo(L.cx + s * (L.ww + 1.1), ch); g.lineTo(L.cx + s * 0.9, ch); g.closePath();
      shadeFill(g, '#f3f4f8', box, { line: 0.2 });
    }
  }
}

function drawBelt(g, L, S, shape, side) {
  const c = shape.sash ? S.trim : '#6a4a30';
  g.beginPath(); g.rect(L.cx - L.ww - 0.15, L.waist - 0.45, (L.ww + 0.15) * 2, 0.95);
  shadeFill(g, c, [L.cx - L.ww, L.waist - 0.5, L.cx + L.ww, L.waist + 0.5]);
  if (shape.sash && !side) {
    // 腰带结与垂下的两条
    g.fillStyle = tone(c, -0.15);
    g.beginPath(); g.moveTo(L.cx + 1, L.waist); g.lineTo(L.cx + 1.7, L.waist + 2.6); g.lineTo(L.cx + 1.1, L.waist + 2.7); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(L.cx + 1.2, L.waist); g.lineTo(L.cx + 0.6, L.waist + 2.3); g.lineTo(L.cx + 0.1, L.waist + 2.2); g.closePath(); g.fill();
  } else if (!shape.sash && !side) { g.fillStyle = '#d9b45a'; g.fillRect(L.cx - 0.45, L.waist - 0.4, 0.9, 0.8); }
}

// ---------------------------------------------------------------- 手臂
function drawArm(g, S, L, sx, swing, behind) {
  const shape = S.acc.has('qipao') ? { sleeve: 'short' } : OUTFIT_SHAPES[S.outfit];
  const coat = S.acc.has('coat');
  const sleeveC = behind ? tone(coat ? '#f3f4f8' : S.shirt, -0.2) : coat ? '#f3f4f8' : S.shirt;
  const x0 = L.cx + sx, y0 = L.sh + 0.9;
  const hx = x0 + Math.sign(sx || 1) * 0.5 + swing * 0.6, hy = L.waist + 0.9 + Math.abs(swing) * -0.2;
  const ex = (x0 + hx) / 2 + Math.sign(sx || 1) * 0.3, ey = (y0 + hy) / 2;
  g.lineCap = 'round'; g.lineJoin = 'round';
  // 先画完整的胳膊（皮肤），再盖袖子
  g.strokeStyle = tone(S.skin, behind ? -0.15 : 0); g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(ex, ey, hx, hy); g.stroke();
  const sl = shape.sleeve === 'short' ? 0.55 : 1.0;
  g.strokeStyle = sleeveC; g.lineWidth = shape.sleeve === 'wide' ? 2.3 : 1.85;
  g.beginPath(); g.moveTo(x0, y0);
  if (sl < 1) g.lineTo(x0 + (ex - x0) * 1.1, y0 + (ey - y0) * 1.1);
  else g.quadraticCurveTo(ex, ey, x0 + (hx - x0) * 0.86, y0 + (hy - y0) * 0.86);
  g.stroke();
  if (shape.sleeve === 'wide') {
    // 宽袖口：往下垂的一片
    g.fillStyle = sleeveC;
    g.beginPath(); g.moveTo(hx - 1.3, hy - 1.2); g.lineTo(hx + 1.3, hy - 1.2); g.lineTo(hx + 1.0, hy + 0.3); g.lineTo(hx - 1.1, hy + 0.1); g.closePath(); g.fill();
  }
  // 袖子上的高光
  g.strokeStyle = rgba(tone(sleeveC, 0.45), 0.6); g.lineWidth = 0.4;
  g.beginPath(); g.moveTo(x0 - 0.35, y0 + 0.2); g.lineTo(x0 - 0.3 + (ex - x0) * 0.7, y0 + (ey - y0) * 0.7); g.stroke();
  // 手
  ellipsePath(g, hx, hy + 0.15, 0.82, 0.86);
  shadeFill(g, tone(S.skin, behind ? -0.15 : 0), [hx - 1, hy - 1, hx + 1, hy + 1], { line: 0.15 });
}

// ---------------------------------------------------------------- 头与五官
function headPath(g, L, side) {
  const { cx, hy, hrx, hry } = L;
  const x = side ? cx + 0.3 : cx;
  g.beginPath();
  g.moveTo(x, hy - hry);
  g.bezierCurveTo(x + hrx * 0.62, hy - hry, x + hrx, hy - hry * 0.55, x + hrx, hy + 0.2);
  if (side) {
    // 侧脸：鼻尖与下巴的起伏
    g.quadraticCurveTo(x + hrx + 0.35, hy + 1.5, x + hrx - 0.15, hy + 2.1);
    g.quadraticCurveTo(x + hrx - 0.4, hy + hry - 0.6, x + 1.4, hy + hry - 0.1);
    g.quadraticCurveTo(x - 1.2, hy + hry + 0.2, x - hrx + 0.3, hy + 2.4);
  } else {
    g.bezierCurveTo(x + hrx, hy + hry * 0.6, x + 1.9, hy + hry, x, hy + hry);
    g.bezierCurveTo(x - 1.9, hy + hry, x - hrx, hy + hry * 0.6, x - hrx, hy + 0.2);
  }
  g.bezierCurveTo(x - hrx, hy - hry * 0.55, x - hrx * 0.62, hy - hry, x, hy - hry);
  g.closePath();
}

function drawHead(g, S, L, dir) {
  const side = dir === 'right';
  const sk = ramp(S.skin);
  // 脖子
  g.fillStyle = sk.shadow; g.fillRect(L.cx - 0.85 + (side ? -0.3 : 0), L.hy + L.hry - 1.2, 1.7, L.sh - (L.hy + L.hry) + 1.6);
  // 耳朵
  const ear = (x) => { ellipsePath(g, x, L.hy + 0.9, 0.85, 1.15); shadeFill(g, S.skin, [x - 1, L.hy, x + 1, L.hy + 2], { line: 0.18 }); };
  if (side) ear(L.cx - 0.9);
  else if (dir === 'down') { ear(L.cx - L.hrx + 0.1); ear(L.cx + L.hrx - 0.1); }
  headPath(g, L, side);
  const x = side ? L.cx + 0.3 : L.cx;
  const gr = g.createRadialGradient(x - 1.6, L.hy - 1.4, 0.5, x, L.hy + 0.6, L.hrx + 1.4);
  gr.addColorStop(0, sk.light); gr.addColorStop(0.55, sk.base); gr.addColorStop(1, sk.shadow);
  g.fillStyle = gr; g.fill();
  g.strokeStyle = rgba(sk.deep, 0.5); g.lineWidth = 0.2; g.stroke();
  if (dir === 'up') return;
  drawFace(g, S, L, side);
}

function drawFace(g, S, L, side) {
  const ey = L.hy + 1.35;
  const xs = side ? [L.cx + 3.2] : [L.cx - 2.25, L.cx + 2.25];
  const lash = INK, iris = ramp(S.eyeColor);
  // 腮红
  for (const x of side ? [L.cx + 2.6] : [L.cx - 3.1, L.cx + 3.1]) glow(g, x, ey + 1.7, 1.25, 0.7, 'rgba(240,120,120,1)', S.blush);
  for (const [i, x] of xs.entries()) {
    const flip = side ? 1 : i === 0 ? -1 : 1;
    // 眉毛
    g.strokeStyle = rgba(tone(S.hair, -0.25), 0.9); g.lineWidth = 0.38; g.lineCap = 'round';
    g.beginPath(); g.moveTo(x - 0.9 * flip, ey - 2.0); g.quadraticCurveTo(x, ey - 2.45, x + 0.95 * flip, ey - 2.15); g.stroke();
    const st = S.eyes;
    if (st === 'smile') {
      g.strokeStyle = lash; g.lineWidth = 0.42;
      g.beginPath(); g.moveTo(x - 0.95, ey + 0.2); g.quadraticCurveTo(x, ey - 0.9, x + 0.95, ey + 0.2); g.stroke();
      continue;
    }
    const h = st === 'sleepy' ? 0.85 : st === 'almond' ? 1.15 : st === 'bright' ? 1.55 : 1.35;
    const w = st === 'almond' ? 1.05 : st === 'bright' ? 1.0 : 0.9;
    // 眼白、虹膜（上暗下亮的渐变）、瞳孔、两点高光
    ellipsePath(g, x, ey, w, h); g.fillStyle = '#fbf8f4'; g.fill();
    clipped(g, () => ellipsePath(g, x, ey, w, h), () => {
      const ig = g.createLinearGradient(0, ey - h, 0, ey + h);
      ig.addColorStop(0, iris.deep); ig.addColorStop(0.6, iris.base); ig.addColorStop(1, iris.light);
      g.fillStyle = ig; ellipsePath(g, x + (side ? 0.25 : 0), ey + 0.1, w * 0.82, h * 0.92); g.fill();
      g.fillStyle = '#1d1418'; ellipsePath(g, x + (side ? 0.3 : 0), ey + 0.15, w * 0.38, h * 0.42); g.fill();
      if (st === 'sleepy') { g.fillStyle = tone(S.skin, -0.08); g.fillRect(x - 2, ey - h - 1, 4, h + 0.6); }
    });
    g.fillStyle = '#ffffff'; ellipsePath(g, x - 0.3 + (side ? 0.2 : 0), ey - h * 0.35, 0.3, 0.34); g.fill();
    if (st === 'bright') { ellipsePath(g, x + 0.35, ey + h * 0.35, 0.17, 0.17); g.fill(); }
    // 上眼线（杏眼带一点上挑的眼尾）
    g.strokeStyle = lash; g.lineWidth = 0.5; g.lineCap = 'round';
    const top = st === 'sleepy' ? ey - h * 0.2 : ey - h * 0.85;
    g.beginPath(); g.moveTo(x - w * 1.05 * flip, top + 0.45); g.quadraticCurveTo(x, top - 0.25, x + w * 1.1 * flip, top + (st === 'almond' ? -0.1 : 0.35)); g.stroke();
  }
  // 鼻子与嘴
  g.fillStyle = rgba(tone(S.skin, -0.35), 0.6);
  ellipsePath(g, side ? L.cx + 5.2 : L.cx, ey + 1.4, 0.28, 0.2); g.fill();
  g.strokeStyle = '#a0524c'; g.lineWidth = 0.32; g.lineCap = 'round';
  const mx = side ? L.cx + 4.3 : L.cx, my = ey + 2.55;
  g.beginPath(); g.moveTo(mx - 0.55, my); g.quadraticCurveTo(mx, my + 0.4, mx + 0.55, my - 0.05); g.stroke();
}

// ---------------------------------------------------------------- 头发
/** 刘海的下沿：从右鬓到左鬓的一串点，深浅交替（种子决定起伏） */
function fringePts(S, L, style, x0, x1) {
  const n = style === 'messy' ? 7 : style === 'spiky' ? 5 : 6;
  const base = L.hy - (style === 'bob' ? 0.9 : 1.3), pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, x = x1 + (x0 - x1) * t;
    const wave = Math.sin(S.fringe + i * 2.3) * 0.25;
    const tip = i % 2 ? 0.75 : -0.35;
    const edge = Math.sin(t * Math.PI); // 两鬓更低
    pts.push([x, base + tip + wave + (1 - edge) * 1.1]);
  }
  return pts;
}

const SIDE_LEN = { short: 1.6, long: 4.0, bob: 3.4, ponytail: 1.8, twin: 2.0, bun: 1.4, braid: 1.9, messy: 2.0, spiky: 1.0, buzz: -0.6 };

function hairCapPath(g, S, L, dir) {
  const st = S.hairStyle, { cx, hy, hrx, hry } = L;
  const R = hrx + (st === 'buzz' ? 0.25 : 0.6), top = hy - hry - (st === 'buzz' ? 0.25 : 0.7);
  const sideY = hy + SIDE_LEN[st];
  g.beginPath();
  if (dir === 'up') {
    const nape = hy + hry - (st === 'buzz' ? 1.6 : 0.6);
    g.moveTo(cx - R, sideY);
    g.bezierCurveTo(cx - R, top + 1.2, cx - R * 0.6, top, cx, top);
    g.bezierCurveTo(cx + R * 0.6, top, cx + R, top + 1.2, cx + R, sideY);
    g.quadraticCurveTo(cx + R * 0.7, nape + 0.6, cx, nape);
    g.quadraticCurveTo(cx - R * 0.7, nape + 0.6, cx - R, sideY);
    g.closePath(); return;
  }
  if (dir === 'right') {
    const x = cx + 0.3;
    g.moveTo(x + R * 0.95, hy - 1.2);
    g.bezierCurveTo(x + R, top + 0.8, x + R * 0.5, top, x - 0.2, top);
    g.bezierCurveTo(x - R * 0.7, top, x - R - 0.1, top + 1.6, x - R - 0.1, sideY + 0.6);
    g.quadraticCurveTo(x - R + 0.6, hy + hry - 0.2, x - 1.8, hy + 2.6);
    // 耳朵前的鬓角
    g.lineTo(x - 0.2, hy + 0.6); g.lineTo(x + 0.6, hy - 1.0); g.lineTo(x + 1.6, hy - 0.5); g.lineTo(x + 2.6, hy - 1.3); g.lineTo(x + 3.6, hy - 0.6);
    g.closePath(); return;
  }
  const pts = fringePts(S, L, st, cx - R + 0.6, cx + R - 0.6);
  g.moveTo(cx - R, sideY);
  g.bezierCurveTo(cx - R, top + 1.2, cx - R * 0.6, top, cx, top);
  g.bezierCurveTo(cx + R * 0.6, top, cx + R, top + 1.2, cx + R, sideY);
  g.lineTo(cx + R - 0.9, sideY - 0.2);
  if (st === 'buzz') g.quadraticCurveTo(cx, hy - 3.8, cx - R + 0.9, sideY - 0.2);
  else for (const [i, p] of pts.entries()) { if (i === 0) g.lineTo(p[0], p[1]); else { const q = pts[i - 1]; g.quadraticCurveTo((p[0] + q[0]) / 2, Math.min(p[1], q[1]) - 0.4, p[0], p[1]); } }
  g.lineTo(cx - R + 0.9, sideY - 0.2);
  g.closePath();
}

function hairFill(g, S, box) {
  const r = shadeFill(g, S.hair, box, { line: 0.22, ink: 0.7 });
  return r;
}

/** 头发的「光环」高光：一道断续的亮弧（动画风格里头发最有辨识度的一笔） */
function hairShine(g, S, L, dir) {
  const r = ramp(S.hair);
  g.strokeStyle = rgba(r.glint, 0.55); g.lineWidth = 0.55; g.lineCap = 'round';
  const x = dir === 'right' ? L.cx - 0.4 : L.cx, y = L.hy - L.hry + 1.6;
  g.beginPath(); g.arc(x - 0.2, y + 2.6, L.hrx - 0.6, Math.PI * 1.18, Math.PI * 1.42); g.stroke();
  g.beginPath(); g.arc(x - 0.2, y + 2.6, L.hrx - 0.6, Math.PI * 1.52, Math.PI * 1.72); g.stroke();
}

function drawHairCap(g, S, L, dir) {
  const st = S.hairStyle;
  // 额头上的头发投影
  if (dir !== 'up' && st !== 'buzz') clipped(g, () => headPath(g, L, dir === 'right'), () => {
    g.save(); g.translate(0.15, 0.7); hairCapPath(g, S, L, dir); g.fillStyle = rgba(tone(S.skin, -0.45), 0.35); g.fill(); g.restore();
  });
  hairCapPath(g, S, L, dir);
  hairFill(g, S, [L.cx - L.hrx, L.hy - L.hry - 1, L.cx + L.hrx, L.hy + 3]);
  if (st === 'spiky' || st === 'messy') {
    // 头顶几撮翘起的头发
    const n = st === 'spiky' ? 5 : 4;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, a = Math.PI * (1.12 + 0.76 * t);
      const bx = L.cx + Math.cos(a) * (L.hrx + 0.2), by = L.hy - 0.6 + Math.sin(a) * (L.hry + 0.3);
      const len = st === 'spiky' ? 2.0 : 1.1;
      g.beginPath();
      g.moveTo(bx - Math.sin(a) * 0.9, by + Math.cos(a) * 0.9);
      g.quadraticCurveTo(bx + Math.cos(a) * len * 0.5, by + Math.sin(a) * len * 0.5 - 0.3, bx + Math.cos(a + 0.25) * len, by + Math.sin(a + 0.25) * len);
      g.lineTo(bx + Math.sin(a) * 0.9, by - Math.cos(a) * 0.9);
      g.closePath();
      hairFill(g, S, [bx - 1, by - 2, bx + 1, by + 1]);
    }
  }
  if (st !== 'buzz') hairShine(g, S, L, dir);
}

/** 后发：长发、马尾、双马尾、麻花辫、盘发的发髻 */
function drawHairBack(g, S, L, dir, layer) {
  const st = S.hairStyle, { cx, hy, hrx, sh } = L;
  const box = [cx - hrx - 1, hy - 4, cx + hrx + 1, sh + 6];
  const tail = (x0, y0, x1, y1, w) => {
    g.beginPath();
    g.moveTo(x0 - w, y0);
    g.quadraticCurveTo(x0 - w * 1.4, (y0 + y1) / 2, x1 - w * 0.4, y1);
    g.quadraticCurveTo(x1, y1 + w * 0.8, x1 + w * 0.4, y1);
    g.quadraticCurveTo(x0 + w * 1.3, (y0 + y1) / 2, x0 + w, y0);
    g.closePath();
    hairFill(g, S, [x0 - w, y0, x0 + w, y1]);
  };
  const tie = (x, y) => { ellipsePath(g, x, y, 0.7, 0.45); shadeFill(g, S.trim, [x - 1, y - 1, x + 1, y + 1]); };
  if (layer === 'back') {
    if (st === 'long') {
      if (dir === 'right') tail(cx - 1.4, hy - 1, cx - 2.6, sh + 4.6, 2.2);
      else if (dir === 'down') {
        g.beginPath();
        g.moveTo(cx - hrx - 0.5, hy);
        g.quadraticCurveTo(cx - hrx - 1.2, sh + 2, cx - hrx + 0.2, sh + 4.8);
        g.lineTo(cx + hrx - 0.2, sh + 4.8);
        g.quadraticCurveTo(cx + hrx + 1.2, sh + 2, cx + hrx + 0.5, hy);
        g.closePath();
        hairFill(g, S, box);
      }
    }
    if (st === 'bob' && dir === 'down') {
      g.beginPath(); g.moveTo(cx - hrx - 0.7, hy); g.quadraticCurveTo(cx - hrx - 0.9, hy + 4.0, cx - hrx + 0.6, hy + 4.4); g.lineTo(cx + hrx - 0.6, hy + 4.4); g.quadraticCurveTo(cx + hrx + 0.9, hy + 4.0, cx + hrx + 0.7, hy); g.closePath();
      hairFill(g, S, box);
    }
    if (st === 'ponytail' && dir === 'down') tail(cx + hrx - 0.2, hy - 1.5, cx + hrx + 0.9, sh + 2.4, 1.0);
    if (st === 'twin' && dir !== 'up') {
      const sides = dir === 'right' ? [-1] : [-1, 1];
      for (const s of sides) { tail(cx + s * (hrx + 0.4), hy - 1.6, cx + s * (hrx + 1.3), sh + 3.6, 1.05); }
    }
    return;
  }
  // 前景层（画在身体之后）
  if (st === 'long' && dir === 'up') {
    g.beginPath();
    g.moveTo(cx - hrx - 0.4, hy - 1);
    g.quadraticCurveTo(cx - hrx - 0.9, sh + 2, cx - hrx + 0.4, sh + 5);
    g.quadraticCurveTo(cx, sh + 5.8, cx + hrx - 0.4, sh + 5);
    g.quadraticCurveTo(cx + hrx + 0.9, sh + 2, cx + hrx + 0.4, hy - 1);
    g.closePath(); hairFill(g, S, box);
  }
  if (st === 'long' && dir === 'down') {
    // 垂在肩前的两缕
    for (const s of [-1, 1]) tail(cx + s * (hrx - 0.3), hy + 1.5, cx + s * (hrx - 0.2), sh + 2.6, 0.9);
  }
  if (st === 'bob' && dir === 'up') {
    g.beginPath(); g.moveTo(cx - hrx - 0.6, hy - 1); g.quadraticCurveTo(cx - hrx - 0.8, hy + 4.2, cx - 0.5, hy + 4.4); g.quadraticCurveTo(cx + hrx + 0.8, hy + 4.2, cx + hrx + 0.6, hy - 1); g.closePath();
    hairFill(g, S, box);
  }
  if (st === 'bob' && dir === 'right') {
    g.beginPath(); g.moveTo(cx - hrx - 0.4, hy - 1.5); g.quadraticCurveTo(cx - hrx - 0.8, hy + 4.0, cx - hrx + 1.2, hy + 4.3); g.quadraticCurveTo(cx - 0.2, hy + 4.4, cx + 0.4, hy + 3.2); g.lineTo(cx + 0.2, hy - 1.5); g.closePath();
    hairFill(g, S, box);
  }
  if (st === 'ponytail' && dir !== 'down') {
    const x = dir === 'right' ? cx - hrx + 0.4 : cx;
    tail(x, hy - 2.2, x - (dir === 'right' ? 1.4 : 0), sh + 3.2, 1.1);
    tie(x, hy - 2.0);
  }
  if (st === 'twin') {
    if (dir === 'up') for (const s of [-1, 1]) tail(cx + s * (hrx + 0.4), hy - 1.6, cx + s * (hrx + 1.3), sh + 3.6, 1.05);
    for (const s of dir === 'right' ? [-1] : [-1, 1]) tie(cx + s * (hrx + 0.2) + (dir === 'right' ? 0.4 : 0), hy - 1.6);
  }
  if (st === 'braid') {
    // 麻花辫：一节一节的椭圆，正面搭在左肩前，背面垂在中间
    const [x0, y0, x1] = dir === 'down' ? [cx - hrx + 0.6, hy + 2.2, cx - hrx + 1.6] : dir === 'right' ? [cx - hrx + 0.8, hy + 1.2, cx - hrx] : [cx, hy + 2.6, cx];
    const y1 = sh + (dir === 'down' ? 3.6 : 4.6);
    for (let i = 0; i < 5; i++) {
      const t = i / 4, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
      ellipsePath(g, x, y, 0.95 - t * 0.2, 0.9); hairFill(g, S, [x - 1, y - 1, x + 1, y + 1]);
    }
    tie(x1, y1 + 0.9);
  }
  if (st === 'bun') {
    const x = dir === 'right' ? cx - 1.4 : cx, y = L.hy - L.hry - (dir === 'up' ? 0.2 : 0.6);
    ellipsePath(g, x, y, 2.0, 1.75); hairFill(g, S, [x - 2, y - 2, x + 2, y + 2]);
    g.strokeStyle = rgba(ramp(S.hair).glint, 0.5); g.lineWidth = 0.4; g.beginPath(); g.arc(x - 0.2, y + 0.3, 1.2, Math.PI * 1.1, Math.PI * 1.6); g.stroke();
    // 一支发簪
    g.strokeStyle = '#d9b45a'; g.lineWidth = 0.35; g.beginPath(); g.moveTo(x - 2.4, y + 0.8); g.lineTo(x + 2.2, y - 0.6); g.stroke();
  }
}

// ---------------------------------------------------------------- 配饰
function drawAccessories(g, S, L, dir) {
  const { cx, hy, hrx, hry } = L;
  const side = dir === 'right';
  if (S.acc.has('beard') && dir !== 'up') {
    // 下巴一圈短须 + 两撇小胡子（不盖住眼睛和脸颊）
    const my = hy + 1.35 + 2.55;
    g.beginPath();
    if (side) { g.moveTo(cx + 1.6, hy + 3.0); g.quadraticCurveTo(cx + 5.0, my - 0.4, cx + 4.6, my + 0.4); g.quadraticCurveTo(cx + 3.4, hy + hry + 1.1, cx + 1.4, hy + hry + 0.3); g.closePath(); }
    else { g.moveTo(cx - 3.6, hy + 3.0); g.quadraticCurveTo(cx - 3.2, hy + hry + 1.3, cx, hy + hry + 1.1); g.quadraticCurveTo(cx + 3.2, hy + hry + 1.3, cx + 3.6, hy + 3.0); g.quadraticCurveTo(cx + 2.2, my + 1.1, cx, my + 0.9); g.quadraticCurveTo(cx - 2.2, my + 1.1, cx - 3.6, hy + 3.0); g.closePath(); }
    hairFill(g, S, [cx - hrx, hy + 2, cx + hrx, hy + hry + 1]);
    g.strokeStyle = tone(S.hair, -0.1); g.lineWidth = 0.55; g.lineCap = 'round';
    g.beginPath();
    if (side) { g.moveTo(cx + 3.6, my - 0.45); g.quadraticCurveTo(cx + 4.6, my - 0.7, cx + 5.0, my - 0.2); }
    else { g.moveTo(cx - 1.5, my - 0.2); g.quadraticCurveTo(cx - 0.6, my - 0.75, cx, my - 0.45); g.quadraticCurveTo(cx + 0.6, my - 0.75, cx + 1.5, my - 0.2); }
    g.stroke();
  }
  if (S.acc.has('glasses') && dir !== 'up') {
    g.strokeStyle = '#3a3040'; g.lineWidth = 0.32;
    const ey = hy + 1.35;
    for (const x of side ? [cx + 3.3] : [cx - 2.25, cx + 2.25]) {
      ellipsePath(g, x, ey, 1.35, 1.2); g.fillStyle = 'rgba(210,235,255,.25)'; g.fill(); g.stroke();
      g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 0.22; g.beginPath(); g.arc(x, ey, 0.9, Math.PI * 1.1, Math.PI * 1.4); g.stroke();
      g.strokeStyle = '#3a3040'; g.lineWidth = 0.32;
    }
    g.beginPath(); if (side) { g.moveTo(cx + 2, ey); g.lineTo(cx - 0.6, ey - 0.2); } else { g.moveTo(cx - 0.9, ey - 0.1); g.lineTo(cx + 0.9, ey - 0.1); } g.stroke();
  }
  if (S.acc.has('earring') && dir !== 'up') {
    g.fillStyle = '#f2c94c';
    for (const x of side ? [cx - 0.9] : [cx - hrx + 0.1, cx + hrx - 0.1]) { ellipsePath(g, x, hy + 2.3, 0.38, 0.45); g.fill(); }
  }
  if (S.acc.has('hairpin')) {
    const x = side ? cx + 1.6 : cx + 3.0, y = hy - 3.2;
    for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; ellipsePath(g, x + Math.cos(a) * 0.55, y + Math.sin(a) * 0.55, 0.42, 0.42); g.fillStyle = '#f59ab5'; g.fill(); }
    ellipsePath(g, x, y, 0.3, 0.3); g.fillStyle = '#ffe27a'; g.fill();
  }
  if (S.acc.has('strawhat')) {
    const y = hy - hry + 1.0;
    ellipsePath(g, cx + (side ? 0.3 : 0), y + 0.5, 7.6, 2.1); shadeFill(g, '#e2bf6e', [cx - 8, y - 1, cx + 8, y + 2], { line: 0.22 });
    g.beginPath(); g.moveTo(cx - 3.4, y + 0.4); g.bezierCurveTo(cx - 3.4, y - 3.4, cx + 3.4, y - 3.4, cx + 3.4, y + 0.4); g.closePath();
    shadeFill(g, '#ecca7a', [cx - 3.4, y - 3, cx + 3.4, y + 0.5], { line: 0.22 });
    g.fillStyle = '#c0453a'; g.fillRect(cx - 3.4, y - 0.7, 6.8, 0.9);
    // 编织纹
    g.strokeStyle = 'rgba(150,110,50,.35)'; g.lineWidth = 0.2;
    for (let i = -6; i <= 6; i += 1.5) { g.beginPath(); g.moveTo(cx + i, y + 0.2); g.lineTo(cx + i * 1.1, y + 1.9); g.stroke(); }
  }
  if (S.acc.has('cap')) {
    const y = hy - hry + 0.8;
    g.beginPath(); g.moveTo(cx - hrx - 0.3, y + 1.6); g.bezierCurveTo(cx - hrx, y - 2.6, cx + hrx, y - 2.6, cx + hrx + 0.3, y + 1.6); g.closePath();
    shadeFill(g, '#d9483f', [cx - hrx, y - 2.4, cx + hrx, y + 1.6], { line: 0.22 });
    if (dir !== 'up') {
      g.beginPath();
      if (side) { g.moveTo(cx + 2, y + 1.2); g.quadraticCurveTo(cx + 7.6, y + 1.0, cx + 7.2, y + 2.2); g.lineTo(cx + 2, y + 2.0); }
      else { g.moveTo(cx - hrx + 0.4, y + 1.4); g.quadraticCurveTo(cx, y + 3.4, cx + hrx - 0.4, y + 1.4); }
      g.closePath(); shadeFill(g, '#a8342d', [cx - hrx, y + 1, cx + hrx, y + 3], { line: 0.2 });
    }
    ellipsePath(g, cx, y - 1.9, 0.5, 0.35); g.fillStyle = '#f7f4ee'; g.fill();
  }
}

// ---------------------------------------------------------------- 组装
/** 在逻辑坐标里画一个人（g 已经缩放好） */
export function drawCharacter(g, S, dir, f) {
  const L = layout(S, dir);
  const swing = f === 1 ? 1 : f === 2 ? -1 : 0;
  g.lineJoin = 'round';
  if (dir === 'up') {
    drawLegs(g, S, L, dir, f);
    drawTorso(g, S, L, dir);
    drawArm(g, S, L, -L.tw + 0.4, -swing, false);
    drawArm(g, S, L, L.tw - 0.4, swing, false);
    drawHead(g, S, L, dir);
    drawHairCap(g, S, L, dir);
    drawHairBack(g, S, L, dir, 'front');
    drawAccessories(g, S, L, dir);
    return;
  }
  drawHairBack(g, S, L, dir, 'back');
  if (dir === 'right') {
    drawArm(g, S, L, -0.6, -swing * 1.6, true);
    drawLegs(g, S, L, dir, f);
    drawTorso(g, S, L, dir);
    drawHead(g, S, L, dir);
    drawHairBack(g, S, L, dir, 'front');
    drawHairCap(g, S, L, dir);
    drawArm(g, S, L, 0.3, swing * 1.6, false);
  } else {
    drawLegs(g, S, L, dir, f);
    drawTorso(g, S, L, dir);
    drawArm(g, S, L, -L.tw + 0.4, swing, false);
    drawArm(g, S, L, L.tw - 0.4, -swing, false);
    drawHead(g, S, L, dir);
    drawHairCap(g, S, L, dir);
    drawHairBack(g, S, L, dir, 'front');
  }
  drawAccessories(g, S, L, dir);
}

function frameCanvas(S, dir, f, res = RES) {
  const c = makeCanvas(SPR_W * res, SPR_H * res);
  const g = c.getContext('2d');
  g.scale(res, res);
  drawCharacter(g, S, dir, f);
  outline(c, res * 0.3);
  return c;
}

/** 返回 { down:[c0,c1,c2], up, right, left }，与旧的像素精灵接口一致（canvas 尺寸是 SPR_W×SPR_H 的 RES 倍） */
export function buildCharacter(look, seed = '') {
  const S = resolveLook(look, seed);
  const res = {};
  for (const dir of ['down', 'up', 'right']) res[dir] = [0, 1, 2].map((f) => frameCanvas(S, dir, f));
  res.left = res.right.map((src) => {
    const c = makeCanvas(src.width, src.height);
    const g = c.getContext('2d');
    g.translate(src.width, 0); g.scale(-1, 1); g.drawImage(src, 0, 0);
    return c;
  });
  res.spec = S;
  return res;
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
    g.fillStyle = '#f4ead6'; g.fillRect(0, 0, size, size);
    glow(g, size / 2, size * 0.62, size * 0.55, size * 0.55, tone(bg, 0.35), 0.55);
    g.save();
  }
  const k = size / crop;
  const fig = makeCanvas(size, size), fg = fig.getContext('2d');
  fg.translate(size / 2 - L.cx * k, round ? size * 0.56 - L.hy * k : size - (L.sh + 5.5) * k + size * 0.06);
  fg.scale(k, k);
  drawCharacter(fg, S, 'down', 0);
  outline(fig, Math.max(1, k * 0.25));
  g.drawImage(fig, 0, 0);
  g.restore();
  return c.toDataURL();
}
export const makePortrait = (look, seed, bg, size = 96) => framedHead(look, seed, bg, size, { round: true, crop: 13.5 });
export const makeBust = (look, seed, bg, size = 136) => framedHead(look, seed, bg, size, { round: false, crop: 17 });
