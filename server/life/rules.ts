// 生活系统的规则（docs/design/mmo-life.md §4）：只依赖显式输入，确定性（随机数由调用方传入），可以单独测试。
import type { LifeSpec, NodeDef, Recipe, JobDef } from './spec.ts';

/** 每一段都要攒满这么多熟练度（借鉴：技能经验满 100 可以升段） */
export const EXP_PER_RANK = 100;
/** 体力每多少真实毫秒回 1 点 */
export const STAMINA_MS = 5000;
export const BAG_MAX = 40;
export const STACK_MAX = 99;

export interface SkillState { rank: number; exp: number }
export interface Stack { item: string; tier: number; n: number }
export interface Profile {
  uid: string; name: string; coin: number;
  stamina: number; staminaAt: number;
  bonus: { stamina: number; craft: number; eye: number; hp?: number };
  skills: Record<string, SkillState>;
  bag: Stack[];
  favor: Record<string, number>;
  /** 今天已经说过「闲聊」的居民（居民 id → 游戏日） */
  met: Record<string, number>;
  job: { npc: string; id: string; day: number } | null;
  /** 各居民最近一次完成打工的游戏日 */
  jobsDone: Record<string, number>;
  gifts: { day: number; n: number };
  totals: { gathered: number; crafted: number; sold: number; jobs: number; earned: number };
  created: number;
  /** 各技能的工具等级（0 = 空手；旧档案没有这一项） */
  tools?: Record<string, number>;
  /** 镶边染色（染坊买的颜色 id） */
  dye?: string | null;
  /** 新渡客引导：做到第几步、这一步已经做了几次、是否跳过 */
  guide?: { at: number; n: number; off: boolean };
  /** 驱影（life/fight.ts）：武器、各战斗技能这一段的修炼次数、驱散 / 昏倒次数 */
  fight?: { weapon: 'sickle' | 'axe' | 'rod'; train: Record<string, { r: number; c: Record<string, number> }>; drives: number; faints: number };
}

export type Rand = () => number;

/** 熟练度：段位越高，每次涨得越少（至少三成） */
export const gainFor = (base: number, rank: number): number => Math.max(1, Math.round(base * Math.max(0.3, 1 - rank * 0.08)));

/** 距下一段还差多少熟练度（已满段返回 null） */
export const expToNext = (rank: number, exp: number, maxRank: number): number | null => rank >= maxRank ? null : Math.max(0, EXP_PER_RANK - exp);

/** 加熟练度：满 100 升段（可能连升），到最高段后停在 100 */
export function addExp(s: SkillState, gain: number, maxRank: number): { state: SkillState; ups: number } {
  let { rank, exp } = s;
  let ups = 0;
  exp += gain;
  while (exp >= EXP_PER_RANK && rank < maxRank) { exp -= EXP_PER_RANK; rank++; ups++; }
  if (rank >= maxRank) exp = Math.min(exp, EXP_PER_RANK);
  return { state: { rank, exp }, ups };
}

/** 品质分 → 档（粗 / 常 / 良 / 精） */
export const tierOf = (score: number): number => (score < 30 ? 0 : score < 55 ? 1 : score < 80 ? 2 : 3);

export function weighted<T extends string>(list: Array<[T, number]>, r: Rand): T {
  const total = list.reduce((s, [, w]) => s + w, 0);
  let x = r() * total;
  for (const [id, w] of list) { x -= w; if (x < 0) return id; }
  return list[list.length - 1]![0];
}

export interface GatherResult { ok: boolean; item?: string; tier?: number; n?: number; exp: number }
/** 采集一次：成功率、掉落（夜里稀有物权重变高）、数量、品质、熟练度 */
export function gatherRoll(def: NodeDef, rank: number, eye: number, night: boolean, r: Rand): GatherResult {
  if (r() > Math.min(0.97, 0.78 + rank * 0.03)) return { ok: false, exp: gainFor(3, rank) };
  const drops = def.drops.map(([id, w]) => [id, w * (night && def.night?.[id] ? def.night[id]! : 1) * (eye && w < 10 ? 1 + eye * 0.15 : 1)] as [string, number]);
  const item = weighted(drops, r);
  const n = 1 + (r() < rank * 0.05 ? 1 : 0);
  const tier = tierOf(20 + rank * 6 + eye * 3 + r() * 35);
  return { ok: true, item, tier, n, exp: gainFor(10, rank) };
}

/** 制作成功率：段位高于配方要求越多越稳 */
export const craftChance = (recipe: Recipe, rank: number, craft: number): number => Math.max(0.3, Math.min(0.98, 0.72 + (rank - recipe.rank) * 0.06 + craft * 0.01));

export interface CraftResult { ok: boolean; tier?: number; exp: number }
/** 制作一次：材料的平均档数、段位、巧手决定成品的品质 */
export function craftRoll(recipe: Recipe, rank: number, craft: number, matTier: number, r: Rand): CraftResult {
  if (r() > craftChance(recipe, rank, craft)) return { ok: false, exp: gainFor(5, rank) };
  const tier = tierOf(22 + rank * 6 + craft * 2 + matTier * 12 + (r() * 30 - 15));
  return { ok: true, tier, exp: gainFor(12 + recipe.rank * 2, rank) };
}

/** 好感档位（下标）：冷淡 / 初识 / 熟人 / 朋友 / 知己 */
export function favorTier(spec: LifeSpec, favor: number): number {
  let i = 0;
  spec.favor.forEach((f, k) => { if (favor >= f.min) i = k; });
  return i;
}
/** 卖给店主：基础价 × 品质倍率，好感从「熟人」起每档多给 5% */
export function sellPrice(spec: LifeSpec, item: string, tier: number, favor: number): number {
  const base = spec.items[item]!.price * spec.tiers[tier]!.mul;
  return Math.max(1, Math.round(base * (1 + 0.05 * Math.max(0, favorTier(spec, favor) - 1))));
}
/** 从店主那里买（都是「常」品质）：基础价的 1.25 倍 */
export const buyPrice = (spec: LifeSpec, item: string): number => Math.ceil(spec.items[item]!.price * 1.25);

export function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  // 末尾再搅一遍：FNV 的低位只随最后一个字符变（取模 2 时会和日期的奇偶绑在一起）
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15; h = Math.imul(h, 0x846ca68b); h ^= h >>> 16;
  return h >>> 0;
}
/** 今天这位居民招的差事（按游戏日轮换，所有人看到的一样） */
export function jobOfDay(jobs: JobDef[], npc: string, day: number, minute?: number): JobDef | null {
  // 夜里的差事（驱影）：到了钟点就是它；白天的差事照旧按天轮换
  const night = minute != null ? jobs.find((j) => j.night && minute / 60 >= j.hours[0] && minute / 60 < j.hours[1]) : undefined;
  if (night) return night;
  const day_ = jobs.filter((j) => !j.night);
  return day_.length ? day_[hashStr(`${npc}:${day}`) % day_.length]! : null;
}
export const jobOpen = (job: JobDef, minute: number): boolean => { const h = minute / 60; return h >= job.hours[0] && h < job.hours[1]; };
/** 打工报酬：好感从「熟人」起每档多 10% */
export const jobCoin = (spec: LifeSpec, job: JobDef, favor: number): number => Math.round(job.reward.coin * (1 + 0.1 * Math.max(0, favorTier(spec, favor) - 1)));

/** 送礼：喜欢的 +3+档，讨厌的 −3，其他 +1 */
export function giftFavor(spec: LifeSpec, likes: string[], dislikes: string[], item: string, tier: number): number {
  const tags = spec.items[item]?.tags || [];
  if (tags.some((t) => dislikes.includes(t))) return -3;
  if (tags.some((t) => likes.includes(t))) return 3 + tier;
  return 1;
}

export const maxStamina = (spec: LifeSpec, p: Profile): number => spec.stats.stamina.base + p.bonus.stamina;
/** 按真实时间回体力（不改原对象） */
export function staminaNow(spec: LifeSpec, p: Profile, now: number): { stamina: number; at: number } {
  const max = maxStamina(spec, p);
  if (p.stamina >= max) return { stamina: max, at: now };
  const k = Math.floor((now - p.staminaAt) / STAMINA_MS);
  if (k <= 0) return { stamina: p.stamina, at: p.staminaAt };
  const s = Math.min(max, p.stamina + k);
  return { stamina: s, at: s >= max ? now : p.staminaAt + k * STAMINA_MS };
}

// ---------- 行囊 ----------
export const countOf = (bag: Stack[], item: string, minTier = 0): number => bag.filter((s) => s.item === item && s.tier >= minTier).reduce((a, s) => a + s.n, 0);
/** 放进行囊：同物品同品质叠在一起；放不下返回 false（行囊不变） */
export function addItem(bag: Stack[], item: string, tier: number, n: number): boolean {
  const s = bag.find((x) => x.item === item && x.tier === tier && x.n < STACK_MAX);
  if (s && s.n + n <= STACK_MAX) { s.n += n; return true; }
  if (bag.length >= BAG_MAX) return false;
  bag.push({ item, tier, n });
  bag.sort((a, b) => (a.item === b.item ? b.tier - a.tier : a.item < b.item ? -1 : 1));
  return true;
}
/** 取出：先用品质最好的（制作用）；返回被取出的各档数量，不够时返回 null（行囊不变） */
export function takeItem(bag: Stack[], item: string, n: number, opts: { tier?: number; best?: boolean } = {}): number[] | null {
  const pool = bag.filter((s) => s.item === item && (opts.tier == null || s.tier === opts.tier)).sort((a, b) => (opts.best === false ? a.tier - b.tier : b.tier - a.tier));
  if (pool.reduce((a, s) => a + s.n, 0) < n) return null;
  const taken: number[] = [];
  let left = n;
  for (const s of pool) {
    const k = Math.min(left, s.n);
    s.n -= k; left -= k;
    for (let i = 0; i < k; i++) taken.push(s.tier);
    if (!left) break;
  }
  for (let i = bag.length - 1; i >= 0; i--) if (bag[i]!.n <= 0) bag.splice(i, 1);
  return taken;
}

// ---------- 工具 ----------
/** 这个技能当前工具带来的段位加成 */
export function toolBoost(spec: LifeSpec, p: Profile, skill: string): number {
  const lv = p.tools?.[skill] || 0;
  return lv ? spec.tools[skill]?.levels[lv - 1]?.boost || 0 : 0;
}
/** 下一级工具（没有更高的返回 null） */
export function nextTool(spec: LifeSpec, p: Profile, skill: string) {
  const line = spec.tools[skill];
  if (!line) return null;
  const lv = p.tools?.[skill] || 0;
  return line.levels[lv] ? { level: lv + 1, ...line.levels[lv]! } : null;
}

// ---------- 引导 ----------
/** 引导往前走一步：动作（on）和物品对上才算；返回这一步是否刚完成 */
export function guideAdvance(spec: LifeSpec, p: Profile, on: 'gather' | 'craft' | 'sell', item: string, n = 1): boolean {
  const g = p.guide;
  if (!g || g.off) return false;
  const step = spec.guide[g.at];
  if (!step || step.on !== on || step.item !== item) return false;
  g.n += n;
  if (g.n < step.n) return false;
  g.at++; g.n = 0;
  return true;
}

export function freshProfile(spec: LifeSpec, uid: string, name: string, now: number): Profile {
  const p: Profile = {
    uid, name, coin: spec.start.coin, stamina: spec.stats.stamina.base, staminaAt: now,
    bonus: { stamina: 0, craft: 0, eye: 0 },
    skills: Object.fromEntries(Object.keys(spec.skills).map((id) => [id, { rank: 0, exp: 0 }])),
    bag: [], favor: {}, met: {}, job: null, jobsDone: {}, gifts: { day: 0, n: 0 },
    totals: { gathered: 0, crafted: 0, sold: 0, jobs: 0, earned: 0 }, created: now,
    tools: {}, dye: null, guide: { at: 0, n: 0, off: false },
  };
  for (const [id, n] of Object.entries(spec.start.items)) addItem(p.bag, id, 1, n);
  return p;
}
