// 生活系统的数据包（docs/design/mmo-life.md §5）：worlds/<id>/life.json。没有这个文件的世界不开生活系统。
// 这里只做结构校验和交叉引用检查；规则在 rules.ts，状态在 index.ts。
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { OFFICIAL_DIR } from '../worlds/pack.ts';

const ID = z.string().regex(/^[a-z][a-z0-9_]{1,31}$/);
const name = z.string().min(1).max(16);
const counts = z.record(ID, z.number().int().min(1).max(20));
const StatGain = z.object({ stamina: z.number().int().min(0).max(20).optional(), craft: z.number().int().min(0).max(5).optional(), eye: z.number().int().min(0).max(5).optional() });

export const LifeSchema = z.object({
  world: z.object({ name, player: name, coin: name, town: name, intro: z.string().max(200) }),
  tiers: z.array(z.object({ name: z.string().min(1).max(2), color: z.string().regex(/^#[0-9a-f]{6}$/i), mul: z.number().min(0.1).max(10) })).length(4),
  ranks: z.array(z.string().min(1).max(6)).min(2).max(20),
  stats: z.object({ stamina: z.object({ name, base: z.number().int().min(10).max(500) }), craft: z.object({ name, base: z.number().int().min(0) }), eye: z.object({ name, base: z.number().int().min(0) }) }),
  /** 后台导演推演（叙事导演、人员流动、议会、建筑师、大纲、史诗）：生活世界默认关掉，玩家才是故事的主角 */
  directors: z.boolean().default(false),
  start: z.object({ coin: z.number().int().min(0).max(10000), items: counts.default({}) }),
  skills: z.record(ID, z.object({ name, emoji: z.string().max(8), kind: z.enum(['gather', 'craft']), desc: z.string().max(60), rankUp: StatGain.default({}) })),
  items: z.record(ID, z.object({ name, emoji: z.string().max(8), price: z.number().int().min(1).max(100000), tags: z.array(z.string().max(16)).max(8).default([]), eat: z.number().int().min(1).max(200).optional() })),
  nodes: z.record(ID, z.object({
    name, skill: ID, at: ID, count: z.number().int().min(1).max(12), stock: z.number().int().min(1).max(20), regen: z.number().min(5).max(3600),
    stamina: z.number().int().min(0).max(50), water: z.boolean().optional(),
    drops: z.array(z.tuple([ID, z.number().positive()])).min(1).max(8), night: z.record(ID, z.number().positive()).optional(),
  })),
  stations: z.record(ID, z.object({ name, skill: ID, at: ID, emoji: z.string().max(8) })),
  recipes: z.array(z.object({ id: ID, station: ID, rank: z.number().int().min(0).max(19), in: counts, out: ID, n: z.number().int().min(1).max(10).optional() })).max(200),
  npcs: z.record(ID, z.object({
    sells: z.array(ID).default([]), buys: z.array(ID).default([]), likes: z.array(z.string()).default([]), dislikes: z.array(z.string()).default([]),
    greet: z.array(z.string().max(80)).min(1).max(8), rumors: z.array(z.string().max(120)).max(12).default([]),
    jobs: z.array(z.object({ id: ID, title: z.string().max(24), need: counts, hours: z.tuple([z.number().min(0).max(24), z.number().min(0).max(24)]), reward: z.object({ coin: z.number().int().min(0), skill: ID.optional(), exp: z.number().min(0).max(100).optional() }) })).max(8).default([]),
  })),
  favor: z.array(z.object({ min: z.number(), name })).min(2),
  /** 工具升级（铜钱的去处之一）：技能 → 卖工具的居民与各级工具；boost 加在采集 / 制作判定的段位上（不加熟练度） */
  tools: z.record(ID, z.object({
    npc: ID,
    levels: z.array(z.object({ name, emoji: z.string().max(8), cost: z.number().int().min(1).max(100000), rank: z.number().int().min(0).max(19), boost: z.number().int().min(1).max(5) })).min(1).max(5),
  })).default({}),
  /** 染坊（铜钱的去处之二）：给衣服的镶边换色，颜色写进化身外观（look.trim），只能在这里买 */
  dyes: z.object({ npc: ID, list: z.array(z.object({ id: ID, name, color: z.string().regex(/^#[0-9a-f]{6}$/i), cost: z.number().int().min(1).max(100000) })).max(16) }).optional(),
  /** 新渡客引导：按顺序完成（采集 / 制作 / 卖出某样东西），随时可以跳过 */
  guide: z.array(z.object({ id: ID, text: z.string().max(60), hint: z.string().max(40).optional(), on: z.enum(['gather', 'craft', 'sell']), item: ID, n: z.number().int().min(1).max(20).default(1) })).max(8).default([]),
});
export type LifeSpec = z.infer<typeof LifeSchema>;
export type NodeDef = LifeSpec['nodes'][string];
export type Recipe = LifeSpec['recipes'][number];
export type JobDef = LifeSpec['npcs'][string]['jobs'][number];
export type ToolLine = LifeSpec['tools'][string];

/** 交叉引用：技能、物品、工作台都要存在 */
export function checkLife(s: LifeSpec): string[] {
  const errs: string[] = [];
  const item = (id: string, where: string) => { if (!s.items[id]) errs.push(`${where}：没有物品 ${id}`); };
  const skill = (id: string, where: string) => { if (!s.skills[id]) errs.push(`${where}：没有技能 ${id}`); };
  for (const [id, n] of Object.entries(s.nodes)) { skill(n.skill, `节点 ${id}`); n.drops.forEach(([i]) => item(i, `节点 ${id}`)); Object.keys(n.night || {}).forEach((i) => item(i, `节点 ${id}`)); }
  for (const [id, st] of Object.entries(s.stations)) skill(st.skill, `工作台 ${id}`);
  for (const r of s.recipes) { if (!s.stations[r.station]) errs.push(`配方 ${r.id}：没有工作台 ${r.station}`); item(r.out, `配方 ${r.id}`); Object.keys(r.in).forEach((i) => item(i, `配方 ${r.id}`)); }
  for (const [id, n] of Object.entries(s.npcs)) {
    [...n.sells, ...n.buys].forEach((i) => item(i, `居民 ${id}`));
    for (const j of n.jobs) { Object.keys(j.need).forEach((i) => item(i, `打工 ${j.id}`)); if (j.reward.skill) skill(j.reward.skill, `打工 ${j.id}`); }
  }
  Object.keys(s.start.items).forEach((i) => item(i, '初始行囊'));
  const npc = (id: string, where: string) => { if (!s.npcs[id]) errs.push(`${where}：没有居民 ${id}`); };
  for (const [sk, t] of Object.entries(s.tools)) { skill(sk, `工具 ${sk}`); npc(t.npc, `工具 ${sk}`); }
  if (s.dyes) npc(s.dyes.npc, '染坊');
  for (const g of s.guide) item(g.item, `引导 ${g.id}`);
  if (new Set(s.recipes.map((r) => r.id)).size !== s.recipes.length) errs.push('配方 id 重复');
  return errs;
}

const cache = new Map<string, LifeSpec | null>();
/** 读世界的生活数据包（官方世界；读一次缓存） */
export function loadLife(worldId: string, dir = OFFICIAL_DIR): LifeSpec | null {
  const key = `${dir}|${worldId}`;
  if (cache.has(key)) return cache.get(key)!;
  const f = path.join(dir, worldId, 'life.json');
  let spec: LifeSpec | null = null;
  if (fs.existsSync(f)) {
    const parsed = LifeSchema.safeParse(JSON.parse(fs.readFileSync(f, 'utf8')));
    if (!parsed.success) throw new Error(`[life] ${worldId}/life.json 结构不对：${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')} ${i.message}`).join('；')}`);
    const errs = checkLife(parsed.data);
    if (errs.length) throw new Error(`[life] ${worldId}/life.json：${errs.slice(0, 5).join('；')}`);
    spec = parsed.data;
  }
  cache.set(key, spec);
  return spec;
}
