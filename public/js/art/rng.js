// 种子随机数：同一个种子永远长出同一张脸、同一棵树、同一栋房子（No Man's Sky 式：种子 → 选部件 → 配色）
export function hashStr(s) {
  let h = 2166136261;
  for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** mulberry32：小而快、分布够好的 32 位 PRNG */
export function rng(seed) {
  let a = (typeof seed === 'number' ? seed : hashStr(seed)) >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (lo, hi) => lo + (hi - lo) * next();
  next.int = (lo, hi) => Math.floor(lo + (hi - lo + 1) * next());
  next.pick = (arr) => arr[Math.floor(next() * arr.length)];
  /** 带权重挑选：[[值, 权重], …]（权重缺省为 1） */
  next.weighted = (pairs) => {
    const total = pairs.reduce((s, p) => s + (p[1] ?? 1), 0);
    let v = next() * total;
    for (const p of pairs) if ((v -= p[1] ?? 1) < 0) return p[0];
    return pairs[pairs.length - 1][0];
  };
  return next;
}
