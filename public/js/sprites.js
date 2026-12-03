// 精灵入口：居民与旅人用矢量捏人（art/character.js）；异界生物（wisp / hound / warden）仍是 20×27 的像素小精灵。
import { buildCharacter, makePortrait as portrait, makeBust as bust, SPR_W, SPR_H } from './art/character.js';
export { SPR_W, SPR_H };
/** 像素生物的格子（比人矮） */
const CW = 20, CH = 27;
/** 一帧精灵的逻辑尺寸（人物 20×34，像素生物 20×27） */
export const sprSize = (img) => [img.lw || CW, img.lh || CH];

export function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const f = (c) => Math.max(0, Math.min(255, Math.round(amt < 0 ? c * (1 + amt) : c + (255 - c) * amt)));
  return `#${((1 << 24) | (f(r) << 16) | (f(g) << 8) | f(b)).toString(16).slice(1)}`;
}

function pixelOutline(canvas) {
  const ctx = canvas.getContext('2d');
  const { width: w, height: h } = canvas;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const out = new Uint8ClampedArray(d);
  const a = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[(y * w + x) * 4 + 3]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (a(x, y) > 0) continue;
    if (a(x - 1, y) || a(x + 1, y) || a(x, y - 1) || a(x, y + 1)) {
      const i = (y * w + x) * 4;
      out[i] = 38; out[i + 1] = 28; out[i + 2] = 44; out[i + 3] = 230;
    }
  }
  img.data.set(out);
  ctx.putImageData(img, 0, 0);
}

// ---------- 异界生物：同样画在 20×27 的像素格里，沿用描边与动画管线 ----------
function drawCreature(ctx, look, dir, frame) {
  const px = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x + 1, y + 1, w, h); };
  const body = look.body || '#3a2f6b', glow = look.glow || '#8f7bff', eyes = look.eyes || '#f5e663';
  const dark = shade(body, -0.3), light = shade(body, 0.25);
  const side = dir === 'left' || dir === 'right';
  if (look.bodyPlan === 'wisp') {
    // 漂浮的影子：圆顶身体 + 摆动的烟尾
    const bob = frame === 1 ? -1 : frame === 2 ? 1 : 0;
    px(5, 6 + bob, 8, 2, light); px(4, 8 + bob, 10, 8, body); px(3, 10 + bob, 12, 5, body);
    px(5, 7 + bob, 3, 2, shade(glow, 0.2));
    const tail = frame === 1 ? [4, 7, 10] : frame === 2 ? [5, 8, 11] : [4, 8, 12];
    for (const [i, x] of tail.entries()) px(x, 16 + bob, 2, 3 + (i % 2), dark);
    px(6, 19 + bob, 6, 1, 'rgba(143,123,255,0.5)');
    if (dir !== 'up') {
      const ex = dir === 'right' ? [9, 12] : dir === 'left' ? [4, 7] : [6, 10];
      px(ex[0], 10 + bob, 2, 2, eyes); px(ex[1], 10 + bob, 2, 2, eyes);
    }
    return;
  }
  if (look.bodyPlan === 'hound') {
    // 四足影犬：横向身体、竖耳、会跑动的腿
    const legA = frame === 1 ? 1 : 0, legB = frame === 2 ? 1 : 0;
    if (side) {
      px(3, 13, 11, 6, body); px(3, 12, 9, 1, light);
      px(11, 9, 6, 6, body); px(12, 7, 2, 2, dark); px(15, 7, 2, 2, dark); px(16, 12, 2, 2, dark);
      px(15, 10, 1, 1, eyes);
      px(0, 11, 3, 2, dark); px(1, 10, 2, 1, glow);
      px(4, 19, 2, 4 - legA, dark); px(7, 19, 2, 4 - legB, dark); px(10, 19, 2, 4 - legA, dark); px(12, 19, 2, 4 - legB, dark);
    } else {
      px(5, 12, 8, 8, body); px(4, 7, 10, 6, body); px(4, 5, 2, 2, dark); px(12, 5, 2, 2, dark);
      if (dir === 'down') { px(6, 9, 2, 1, eyes); px(10, 9, 2, 1, eyes); px(8, 11, 2, 1, dark); }
      px(5, 20, 2, 3 - legA, dark); px(11, 20, 2, 3 - legB, dark);
      px(6, 13, 6, 1, light);
    }
    return;
  }
  // warden：高大的长袍身影，头顶一弯新月
  const sway = frame === 1 ? 1 : frame === 2 ? -1 : 0;
  px(3, 8, 12, 16, body); px(2, 14, 14, 10, body); px(2 + sway, 22, 14, 2, dark);
  px(4, 3, 10, 7, dark); px(5, 2, 8, 1, dark);
  px(7, 0, 4, 1, glow); px(6, -1, 2, 1, glow); px(10, -1, 2, 1, glow);
  px(8, 10, 2, 13, light);
  if (dir !== 'up') {
    const ex = dir === 'right' ? [9, 12] : dir === 'left' ? [4, 7] : [6, 10];
    px(ex[0], 6, 2, 1, eyes); px(ex[1], 6, 2, 1, eyes);
  }
  px(15, 9, 1, 15, shade(glow, -0.2)); px(14, 7, 3, 2, glow);
}

function buildCreature(look) {
  const res = { pixel: true };
  for (const dir of ['down', 'up', 'right']) {
    res[dir] = [0, 1, 2].map((f) => {
      const c = document.createElement('canvas');
      c.width = CW; c.height = CH;
      const ctx = c.getContext('2d');
      ctx.translate(0, 1);
      drawCreature(ctx, look, dir, f);
      pixelOutline(c);
      return c;
    });
  }
  res.left = res.right.map((src) => {
    const c = document.createElement('canvas');
    c.width = CW; c.height = CH;
    const ctx = c.getContext('2d');
    ctx.translate(CW, 0); ctx.scale(-1, 1);
    ctx.drawImage(src, 0, 0);
    return c;
  });
  return res;
}

/** 返回 { down:[c0,c1,c2], up, left, right }；seed 决定外观里没写明的部件（眼型、款式、点缀色） */
export function buildSprites(look, seed = '') {
  return look.bodyPlan ? buildCreature(look) : buildCharacter(look, seed);
}

/** 对话框里的半身像与头像：用矢量画法直接画大图 */
export const makeBust = (look, seed, bg, size) => bust(look, seed, bg, size);
export const makePortrait = (look, seed, bg, size) => portrait(look, seed, bg, size);
