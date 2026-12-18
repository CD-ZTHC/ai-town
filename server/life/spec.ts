// 生活系统的数据包（docs/design/mmo-life.md §5）：worlds/<id>/life.json。没有这个文件的世界不开生活系统。
// 这里只做结构校验和交叉引用检查；规则在 rules.ts，状态在 index.ts。
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { OFFICIAL_DIR } from '../worlds/pack.ts';

const ID = z.string().regex(/^[a-z][a-z0-9_]{1,31}$/);
const name = z.string().min(1).max(16);
const counts = z.record(ID, z.number().int().min(1).max(20));
const StatGain = z.object({ stamina: z.number().int().min(0).max(20).optional(), craft: z.number().int().min(0).max(5).optional(), eye: z.number().int().min(0).max(5).optional(), hp: z.number().int().min(0).max(20).optional() });
/** 怪物的一种出招（docs/design/combat-life.md）：kind 决定怎么被克——普攻被防御挡、重击破防御、远程反击接不住 */
const AttackKind = z.enum(['strike', 'smash', 'bolt', 'spin']);
/** 战斗技能（kind: combat）：怎么出招、花多少体力、怎么练（借鉴：每段有修炼条件，做到了才涨熟练度） */
const CombatSkill = z.object({
  /** 出招方式：attack 打人（kind 是攻击类别），stance 架势（举起来等对方出手） */
  mode: z.enum(['passive', 'attack', 'stance', 'ability']),
  kind: AttackKind.optional(),
  /** stance 架势的种类 */
  stance: z.enum(['brace', 'counter']).optional(),
  /** ability：用世界里的哪个能力（萤火弹） */
  ability: ID.optional(),
  windup: z.number().int().min(0).max(12).default(1),
  recover: z.number().int().min(0).max(12).default(2),
  range: z.number().min(0).max(8).default(1.6),
  cd: z.number().int().min(0).max(80).default(0),
  /** 架势最长举多久（拍） */
  hold: z.number().int().min(1).max(40).optional(),
  power: z.number().min(0).max(5).default(1),
  stamina: z.number().int().min(0).max(20).default(0),
  /** 攻击范围形状（旋风 = circle） */
  shape: z.enum(['single', 'circle', 'line', 'cone']).optional(),
  radius: z.number().min(0).max(6).optional(),
  /** 远程叠弹上限（萤火弹第二阶段 = 3） */
  chargesMax: z.number().int().min(1).max(5).optional(),
  /** 修炼：事件 → 每次给多少熟练度（按段位递减）；每段最多算 n 次 */
  train: z.partialRecord(z.enum(['use', 'hit', 'block', 'counter', 'break', 'drive', 'down']), z.object({ exp: z.number().min(0).max(50), n: z.number().int().min(1).max(200) })),
});
const Weapon = z.object({ tool: ID, name, atk: z.number().min(0).max(20), recover: z.number().int().min(-3).max(3).default(0), range: z.number().min(-1).max(2).default(0), smash: z.number().min(0.5).max(3).default(1) });
const Monster = z.object({
  /** 同时最多几只、出现的地点（world.json 的地点 id）、视野（格）、多久补一只（游戏分钟） */
  max: z.number().int().min(1).max(8), haunts: z.array(ID).min(1).max(8), aggro: z.number().min(1).max(10), respawn: z.number().min(1).max(600),
  /** 刷在哪个区域（默认 town；暗月界副本怪写 moonrealm） */
  region: ID.optional(),
  hp: z.number().int().min(1).max(500), atk: z.number().min(0).max(50), def: z.number().min(0).max(30).default(0),
  /** 出招：weight 越大越常用；windup 就是预警的拍数（重击 ≥ 5） */
  attacks: z.array(z.object({ id: ID, name, kind: AttackKind, windup: z.number().int().min(1).max(12), recover: z.number().int().min(0).max(12).default(3), range: z.number().min(0.5).max(8), power: z.number().min(0).max(5).default(1), cd: z.number().int().min(0).max(80).default(0), weight: z.number().positive() })).min(1).max(4),
  loot: z.array(z.tuple([ID, z.number().min(0).max(1)])).max(4).default([]),
});

export const LifeSchema = z.object({
  world: z.object({ name, player: name, coin: name, town: name, intro: z.string().max(200), /** 新玩家第一次建档时日志里的到达说法（接在名字后面）；不写时沿用「从镜湖码头上了岸」 */ arrival: z.string().min(1).max(40).optional() }),
  tiers: z.array(z.object({ name: z.string().min(1).max(2), color: z.string().regex(/^#[0-9a-f]{6}$/i), mul: z.number().min(0.1).max(10) })).length(4),
  ranks: z.array(z.string().min(1).max(6)).min(2).max(20),
  stats: z.object({ stamina: z.object({ name, base: z.number().int().min(10).max(500) }), craft: z.object({ name, base: z.number().int().min(0) }), eye: z.object({ name, base: z.number().int().min(0) }) }),
  /** 后台导演推演（叙事导演、人员流动、议会、建筑师、大纲）：生活世界默认关掉，玩家才是故事的主角 */
  directors: z.boolean().default(false),
  /**
   * 叙事开关（镜川等 MMORPG 世界可整体关掉剩余 LLM 叙事）。
   * 缺省全部为 true，保持云溪镇现有行为；字段显式 false 才关。
   */
  narrative: z.object({
    scheduleLlm: z.boolean().default(true),
    diary: z.boolean().default(true),
    reflect: z.boolean().default(true),
    epic: z.boolean().default(true),
    conversations: z.boolean().default(true),
  }).default({ scheduleLlm: true, diary: true, reflect: true, epic: true, conversations: true }),
  start: z.object({ coin: z.number().int().min(0).max(10000), items: counts.default({}) }),
  skills: z.record(ID, z.object({ name, emoji: z.string().max(8), kind: z.enum(['gather', 'craft', 'combat']), desc: z.string().max(60), rankUp: StatGain.default({}), combat: CombatSkill.optional(),
    /** 这一阶段最高练到第几段（MVP 五品封顶） */ cap: z.number().int().min(1).max(19).optional() })),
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
    jobs: z.array(z.object({ id: ID, title: z.string().max(24), need: counts, hours: z.tuple([z.number().min(0).max(24), z.number().min(0).max(24)]), /** 夜里的差事：到了它的钟点就顶替白天轮换的那份 */ night: z.boolean().optional(), reward: z.object({ coin: z.number().int().min(0), skill: ID.optional(), exp: z.number().min(0).max(100).optional() }) })).max(8).default([]),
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
  /** 驱影（docs/design/combat-life.md）：夜里出没的影子怪、昏倒后去哪里醒、诊所收多少钱 */
  monsters: z.record(ID, Monster).default({}),
  combat: z.object({
    /** 昏倒后在哪个地点醒来（诊所）、谁来说话、躺多久（真实毫秒）、收多少铜钱（不超过一次采集的收入） */
    clinic: ID, nurse: ID.optional(), wakeMs: z.number().int().min(3000).max(120_000).default(20_000), fee: z.number().int().min(0).max(1000).default(10),
    /** 生命：基础值 + 战斗基础每段加多少 */
    hpBase: z.number().int().min(10).max(500).default(60), hpPerRank: z.number().min(0).max(50).default(6),
    /** 武器：拿哪条工具线当武器（镰 / 斧 / 竿），各自的手感 */
    weapons: z.object(Object.fromEntries((['sickle', 'axe', 'rod'] as const).map((k) => [k, Weapon.optional()])) as Record<'sickle' | 'axe' | 'rod', z.ZodOptional<typeof Weapon>>).default({}),
  }).optional(),
  guide: z.array(z.object({ id: ID, text: z.string().max(60), hint: z.string().max(40).optional(), on: z.enum(['gather', 'craft', 'sell']), item: ID, n: z.number().int().min(1).max(20).default(1) })).max(8).default([]),
});
export type LifeSpec = z.infer<typeof LifeSchema>;
export type NodeDef = LifeSpec['nodes'][string];
export type Recipe = LifeSpec['recipes'][number];
export type JobDef = LifeSpec['npcs'][string]['jobs'][number];
export type ToolLine = LifeSpec['tools'][string];
export type CombatSkillDef = NonNullable<LifeSpec['skills'][string]['combat']>;
export type MonsterDef = LifeSpec['monsters'][string];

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
  for (const [id, sk] of Object.entries(s.skills)) {
    if (sk.kind === 'combat' && !sk.combat) errs.push(`技能 ${id}：战斗技能要写 combat`);
    if (sk.combat?.mode === 'stance' && !sk.combat.stance) errs.push(`技能 ${id}：架势要写 stance`);
  }
  for (const [id, m] of Object.entries(s.monsters)) m.loot.forEach(([i]) => item(i, `怪物 ${id}`));
  if (s.combat) { if (s.combat.nurse) npc(s.combat.nurse, '诊所'); for (const [w, d] of Object.entries(s.combat.weapons)) skill(d.tool, `武器 ${w}`); }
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
