// 色阶（palette ramp）：从一个底色推出 暗部 / 阴影 / 底色 / 亮部 / 高光 五级。
// 美术里常用的「色相偏移」：暗部往冷色（蓝紫）偏、亮部往暖色（黄）偏，比单纯加黑加白更有体积、更不脏。
export function hexToRgb(h) { const n = parseInt(String(h).slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
export function rgbToHex([r, g, b]) { return `#${((1 << 24) | (clampByte(r) << 16) | (clampByte(g) << 8) | clampByte(b)).toString(16).slice(1)}`; }
const clampByte = (v) => Math.max(0, Math.min(255, Math.round(v)));

export function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
export function hslToRgb([h, s, l]) {
  h = ((h % 360) + 360) % 360 / 360;
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

/** 把色相朝 target 转 amt 度（走近的那一边） */
function towards(h, target, amt) {
  let d = ((target - h + 540) % 360) - 180;
  return h + Math.sign(d) * Math.min(Math.abs(d), amt);
}

/** 一个颜色往暗（k<0）或亮（k>0）走一步，带色相偏移 */
export function tone(hex, k) {
  const [h, s, l] = rgbToHsl(hexToRgb(hex));
  if (k < 0) return rgbToHex(hslToRgb([towards(h, 250, -k * 40), Math.min(1, s * (1 + -k * 0.25)), l * (1 + k * 0.85)]));
  return rgbToHex(hslToRgb([towards(h, 55, k * 25), s * (1 - k * 0.2), l + (1 - l) * k * 0.75]));
}

/** 五级色阶：{ deep, shadow, base, light, glint } */
export function ramp(hex) {
  return { deep: tone(hex, -0.55), shadow: tone(hex, -0.25), base: hex, light: tone(hex, 0.28), glint: tone(hex, 0.6) };
}

export function mixHex(a, b, t) {
  const x = hexToRgb(a), y = hexToRgb(b);
  return rgbToHex(x.map((v, i) => v + (y[i] - v) * Math.max(0, Math.min(1, t))));
}
export function rgba(hex, a) { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${a})`; }
/** 把颜色微调一点（种子抖动）：dh 度色相、dl 明度 */
export function jitter(hex, dh, dl = 0, ds = 0) {
  const [h, s, l] = rgbToHsl(hexToRgb(hex));
  return rgbToHex(hslToRgb([h + dh, Math.max(0, Math.min(1, s + ds)), Math.max(0, Math.min(1, l + dl))]));
}
