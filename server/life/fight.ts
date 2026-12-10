// 驱影（docs/design/combat-life.md）：生活世界里的战斗技能、夜里出没的影子怪、昏倒去诊所。
// 全是规则，不调用 LLM：战斗在 sim/combat.ts 里一拍一拍结算，这里只负责「生活这一侧」——
// 战斗技能怎么变成招式（按段位、武器）、体力、修炼、掉落、委托、昏倒，以及影子怪的刷新和游荡。
import { abilitySkill, DODGE, STRIKE } from '../sim/fight-rules.ts';
import type { Skill } from '../sim/fight-rules.ts';
import { findAbility } from '../kernel/abilities.ts';
import { findPath } from '../world.ts';
import * as R from './rules.ts';
import type { Profile } from './rules.ts';
import type { LifeSpec, CombatSkillDef, MonsterDef } from './spec.ts';
import type { LifeSystem } from './index.ts';
import type { Avatar } from '../avatars.ts';
import type { Creature } from '../story/creatures.ts';

export type Weapon = 'sickle' | 'axe' | 'rod';
export const WEAPON_IDS: Weapon[] = ['axe', 'sickle', 'rod'];
/** 战斗这一侧的档案（存在 Profile.fight 里；旧档案没有） */
export interface FightState {
  weapon: Weapon;
  /** 各技能这一段的修炼次数：r 是段位（升段后清零重计） */
  train: Record<string, { r: number; c: Record<string, number> }>;
  drives: number;
  faints: number;
}
export const fightState = (p: Profile): FightState => (p.fight ||= { weapon: 'axe', train: {}, drives: 0, faints: 0 });
/** 化身技能栏（J 普攻、1~4、K 闪避）：生活世界里固定这几招 */
export const LIFE_KIT = ['guard', 'smash', 'counter', 'firefly', 'windmill'] as const;

// ---------- 规则（纯函数） ----------
/** 一次修炼事件给多少熟练度：这一段这件事做满 n 次就不再涨（借鉴：每段有修炼条件） */
export function trainStep(def: CombatSkillDef, rank: number, st: FightState['train'][string] | undefined, on: string): { gain: number; st: FightState['train'][string] } {
  const t = def.train[on as keyof CombatSkillDef['train']];
  const cur = st && st.r === rank ? { r: rank, c: { ...st.c } } : { r: rank, c: {} as Record<string, number> };
  if (!t) return { gain: 0, st: cur };
  const done = cur.c[on] || 0;
  if (done >= t.n) return { gain: 0, st: cur };
  cur.c[on] = done + 1;
  return { gain: R.gainFor(t.exp, rank), st: cur };
}
export const rankOf = (p: Profile, id: string): number => p.skills[id]?.rank || 0;
/** 生命上限：基础 + 战斗基础每段 + 升段奖励 */
export function lifeMaxHp(spec: LifeSpec, p: Profile | null): number {
  const c = spec.combat;
  const base = c?.hpBase ?? 100;
  if (!p) return base;
  return Math.round(base + (c?.hpPerRank ?? 0) * rankOf(p, 'brawl') + (p.bonus.hp || 0));
}
/** 手里的武器：对应工具线的等级越高越疼 */
export function weaponOf(spec: LifeSpec, p: Profile | null) {
  const id = (p && fightState(p).weapon) || 'axe';
  const def = spec.combat?.weapons[id] || null;
  const level = def && p ? p.tools?.[def.tool] || 0 : 0;
  return { id, def, level };
}
/** 攻击：6 + 战斗基础每段 1 + 武器（工具每级多一半） */
export function lifeAtk(spec: LifeSpec, p: Profile | null): number {
  const w = weaponOf(spec, p);
  return 6 + (p ? rankOf(p, 'brawl') : 0) + (w.def ? w.def.atk * (1 + 0.5 * w.level) : 0);
}
/** 一个生活战斗技能 → 战斗招式（段位越高越疼；武器改普攻和重击的手感） */
export function lifeSkill(spec: LifeSpec, id: string, rank: number, w: ReturnType<typeof weaponOf>, abilityOf: (id: string) => Skill | null): Skill | null {
  const sk = spec.skills[id];
  const c = sk?.combat;
  if (!sk || !c || c.mode === 'passive') return null;
  const shape = (c.shape || 'single') as Skill['shape'];
  const base = { id, name: sk.name, emoji: sk.emoji, windup: c.windup, recover: c.recover, range: c.range, shape, radius: c.radius ?? 0, cd: c.cd, stamina: c.stamina, life: id, ...(c.chargesMax ? { chargesMax: c.chargesMax } : {}) };
  if (c.mode === 'stance') return { ...base, range: 0, shape: 'single', radius: 0, role: 'guard', stance: c.stance!, hold: c.hold ?? 16 };
  if (c.mode === 'attack') return { ...base, role: 'damage', kind: c.kind || (shape === 'circle' ? 'spin' : 'strike'), power: c.power * (1 + 0.05 * rank) * (c.kind === 'smash' ? w.def?.smash ?? 1 : 1), range: c.range + (w.def?.range || 0) };
  const ab = c.ability ? abilityOf(c.ability) : null;
  return ab ? { ...ab, kind: ab.shape === 'line' ? 'bolt' : ab.kind, stamina: c.stamina, life: id, ...(c.chargesMax ? { chargesMax: c.chargesMax } : {}) } : null;
}
/** 普攻按武器调手感：镰快、竿长、斧重 */
export function weaponStrike(w: ReturnType<typeof weaponOf>): Skill {
  return { ...STRIKE, kind: 'strike', life: 'brawl', recover: Math.max(1, STRIKE.recover + (w.def?.recover || 0)), range: STRIKE.range + (w.def?.range || 0) };
}
/** 夜里该不该有影子怪：按 world.json 里这种生物的 active 时段（跨午夜） */
export function activeAt(active: [string, string] | undefined, minute: number): boolean {
  if (!active) return false;
  const [a, b] = active.map((s) => { const [h, m] = s.split(':').map(Number); return h! * 60 + (m || 0); }) as [number, number];
  return a <= b ? minute >= a && minute <= b : minute >= a || minute <= b;
}
/** 按权重挑一种出招（只在冷却好了的里面挑） */
export function pickAttack<T extends { weight: number }>(list: T[], r: () => number): T | null {
  const total = list.reduce((s, a) => s + a.weight, 0);
  if (!list.length || total <= 0) return null;
  let x = r() * total;
  for (const a of list) { x -= a.weight; if (x < 0) return a; }
  return list[list.length - 1]!;
}

// ---------- 状态与副作用 ----------
const WAKE_LINE = ['「醒啦？别急着起来，先喝口热水。」', '「影子扑上来的时候，举起手里的家伙挡一下。」', '「下回天黑出门，记得带盏灯。」'];

export class LifeFight {
  life: LifeSystem;
  /** 每种影子怪下次能补刷的游戏分钟 */
  private nextSpawn: Record<string, number> = {};
  /** 史诗素材：上一次记下影子出没的那一晚 */
  private shadeNight = -1;
  constructor(life: LifeSystem) { this.life = life; }
  get spec(): LifeSpec { return this.life.spec!; }
  get town() { return this.life.town; }
  get on(): boolean { return Boolean(this.life.spec && Object.keys(this.life.spec.monsters).length && this.life.spec.combat); }

  private profileOf(v: Avatar): Profile { return this.life.profile(v.uid, v.name); }
  private abilityOf = (id: string): Skill | null => { const ab = findAbility(this.town.spec, id); return ab ? abilitySkill(ab) : null; };

  /** 化身在生活世界里能出的招：普攻（看武器）、闪避、四个战斗技能 */
  kit(v: Avatar): Skill[] {
    const p = this.profileOf(v), w = weaponOf(this.spec, p);
    const out: Skill[] = [weaponStrike(w), DODGE];
    for (const id of LIFE_KIT) { const s = lifeSkill(this.spec, id, rankOf(p, id), w, this.abilityOf); if (s) out.push(s); }
    return out;
  }
  maxHp(v: Avatar): number { return lifeMaxHp(this.spec, this.profileOf(v)); }
  atk(v: Avatar): number { return lifeAtk(this.spec, this.profileOf(v)); }
  rank(v: Avatar, skill: string): number { return rankOf(this.profileOf(v), skill); }
  /** 出招花体力：不够时返回 false（不扣） */
  spend(v: Avatar, n: number): boolean {
    if (!n) return true;
    const p = this.profileOf(v);
    if (p.stamina < n) return false;
    if (p.stamina >= R.maxStamina(this.spec, p)) p.staminaAt = this.life.now();
    p.stamina -= n;
    return true;
  }
  /** 修炼：skill 的这一段做了一次 on（use / hit / block / counter / break / drive） */
  train(v: Avatar, skill: string, on: string): number {
    const def = this.spec.skills[skill]?.combat;
    if (!def) return 0;
    const p = this.profileOf(v), fs = fightState(p);
    const r = trainStep(def, rankOf(p, skill), fs.train[skill], on);
    fs.train[skill] = r.st;
    if (!r.gain) return 0;
    const res = this.life.train(p, skill, r.gain, v.id);
    if (res.up) { this.town.emit('avatars'); if (skill === 'brawl' || this.spec.skills[skill]!.rankUp.hp) v.hp = Math.min(this.maxHp(v), (v.hp ?? 0) + 10); }
    return r.gain;
  }
  /** 换武器（镰 / 斧 / 竿）：外观跟着换（id 由 LifeSystem.weapon 校验过） */
  setWeapon(uid: string, id: string) {
    const v = this.town.avatars.mine(uid);
    const p = this.life.profile(uid, v?.name);
    fightState(p).weapon = id as Weapon;
    if (v) { (v.look as { weapon?: string }).weapon = id; this.town.emit('avatars'); }
    return { ok: true, msg: `🗡️ 换上了${this.spec.combat!.weapons[id as Weapon]!.name}`, me: this.life.view(p) };
  }
  /** 打散了一只影子怪：掉影晶、战斗基础涨、冒字 */
  drove(v: Avatar, c: Creature): void {
    const m = this.spec.monsters[c.type];
    const p = this.profileOf(v);
    const fs = fightState(p);
    fs.drives++;
    const got: string[] = [];
    for (const [item, chance] of m?.loot || []) {
      if (this.life.rng() >= chance) continue;
      if (R.addItem(p.bag, item, 1, 1)) got.push(this.life.itemName(item));
    }
    this.life.saveRng();
    this.train(v, 'brawl', 'drive');
    this.life.feat(p, v.id, `✨ 驱散了${c.name}${got.length ? `，捡到${got.join('、')}` : ''}`);
    this.life.rev++;
  }
  /** 昏倒：在诊所醒来，不掉东西，收一点诊费（不超过一次采集的收入），护士说一句 */
  faint(v: Avatar, by: string): void {
    const c = this.spec.combat!;
    const p = this.profileOf(v);
    const fs = fightState(p);
    fs.faints++;
    const fee = Math.min(p.coin, c.fee);
    p.coin -= fee;
    this.town.avatars.knockout(v, { at: c.clinic, ms: c.wakeMs });
    const nurse = c.nurse ? this.town.byId[c.nurse] : null;
    const line = WAKE_LINE[fs.faints % WAKE_LINE.length]!;
    this.life.feat(p, v.id, `💫 被${by}扑倒，在${this.town.locName(c.clinic)}醒来${fee ? `（诊费 ${fee} ${this.spec.world.coin}）` : ''}${nurse ? `——${nurse.name}：${line}` : ''}`);
    this.town.log('life', `💫 渡客「${v.name}」被${by}扑倒，送到了${this.town.locName(c.clinic)}`, {});
  }

  // ---------- 影子怪：夜里在公园、码头、广场出没，天亮散去 ----------
  /** 游戏时间每帧：补刷、天亮收走（只有有人在线时才刷） */
  tick(): void {
    if (!this.on) return;
    const town = this.town;
    const list = town.creatures.list;
    for (const [type, m] of Object.entries(this.spec.monsters)) {
      const def = town.spec.creatures?.[type];
      if (!def) continue;
      const region = m.region || 'town';
      if (region !== 'town' && !town.regionOpen(region)) {
        for (const c of list.filter((x) => x.wild && x.type === type && x.hp > 0)) if (!town.engaged('creature', c.id)) c.hp = 0;
        continue;
      }
      const active = activeAt(def.behavior.active as [string, string] | undefined, town.minute);
      const mine = list.filter((c) => c.wild && c.type === type && c.hp > 0);
      if (!active) {
        // 不在活跃时段：没在打的散去
        for (const c of mine) if (!town.engaged('creature', c.id)) c.hp = 0;
        continue;
      }
      const online = town.avatars.list.some((v) => (v.region || 'town') === region);
      if (!online || mine.length >= m.max || list.length >= 24 || town.t < (this.nextSpawn[type] ?? -Infinity)) continue;
      const at = this.spawnSpot(m);
      if (!at) continue;
      this.nextSpawn[type] = town.t + m.respawn;
      // 史诗的素材：每晚记一次夜里影子；白天怪不记
      const isNightShade = type.startsWith('shade_');
      if (isNightShade) {
        const nightNo = Math.floor((town.t - 6 * 60) / 1440);
        if (this.shadeNight !== nightNo) { this.shadeNight = nightNo; town.epicSys?.note('shade', `入夜，${def.name}在${town.locName(at.loc)}一带出没`, 1); }
      }
      list.push({ id: `m${++town.seq}`, type, name: def.name, x: at.x, y: at.y, region, dir: 'down', moving: false, hp: m.hp, goal: at.loc, path: [], friendly: false, hidden: false, dwellUntil: town.t + 5, fleeUntil: 0, lastMischief: 0, nextSeek: 0, wild: true });
    }
  }
  /** 刷新点：出没地点里离灯远、离化身也不太近（不贴脸刷）的格子；区域由怪物 def.region 决定（默认 town） */
  private spawnSpot(m: MonsterDef): { x: number; y: number; loc: string } | null {
    const town = this.town;
    const region = m.region || 'town';
    const w = town.worldOf(region);
    for (let tries = 0; tries < 12; tries++) {
      const loc = m.haunts[Math.floor(this.life.rng() * m.haunts.length)]!;
      const rect = town.findLocation(loc)?.rect as { x: number; y: number; w: number; h: number } | undefined;
      if (!rect || town.locRegion(loc) !== region) continue;
      const x = Math.round(rect.x + this.life.rng() * rect.w), y = Math.round(rect.y + this.life.rng() * rect.h);
      if (x < 0 || y < 0 || x >= w.W || y >= w.H || !w.walk[y * w.W + x]) continue;
      if (town.creatures.nearLight({ x, y, region }, 4)) continue;
      if (town.avatars.list.some((v) => (v.region || 'town') === region && Math.hypot(v.x - x, v.y - y) < 5)) continue;
      return { x, y, loc };
    }
    return null;
  }
  /** 影子怪自己的移动（不走 CreatureSystem 的偷窃 / 追人 / 群体心智）：在出没地点里溜达，看见化身先愣一下再扑上去 */
  update(c: Creature, dt: number): void {
    const town = this.town;
    const m = this.spec.monsters[c.type];
    const def = town.spec.creatures?.[c.type];
    if (!m || !def) { c.hp = 0; return; }
    if (town.engaged('creature', c.id)) { c.path = []; c.alert = 0; return; }
    // 怕光：靠近灯就躲开
    if (def.behavior.fleeFrom === 'light' && town.t >= c.fleeUntil && town.creatures.nearLight(c)) {
      c.fleeUntil = town.t + 20;
      const s = this.spawnSpot(m);
      if (s) this.goTo(c, s.x, s.y);
    }
    // 视野里的化身：先「！」一下（警觉 1 秒），再追过去（追到 2 格内由 combat 的 aggro 开打）
    const v = town.avatars.list.find((x) => (x.region || 'town') === (c.region || 'town') && (x.downUntil || 0) <= town.now() && Math.hypot(x.x - c.x, x.y - c.y) <= m.aggro);
    if (v && town.t >= c.fleeUntil) {
      if (!c.alert) c.alert = town.now() + 1000;
      if (town.now() >= c.alert && town.t >= c.nextSeek) { c.nextSeek = town.t + 0.5; this.goTo(c, Math.round(v.x), Math.round(v.y)); }
    } else {
      c.alert = 0;
      if (!c.path.length && town.t >= c.dwellUntil) {
        const s = this.spawnSpot(m) || { x: Math.round(c.x + (this.life.rng() - 0.5) * 6), y: Math.round(c.y + (this.life.rng() - 0.5) * 4) };
        this.goTo(c, s.x, s.y);
        c.dwellUntil = town.t + 10 + this.life.rng() * 20;
      }
    }
    town.creatures.move(c, def, dt);
  }
  private goTo(c: Creature, x: number, y: number): void {
    const p = findPath(this.town.worldOf(c.region || 'town'), c.x, c.y, x, y);
    c.path = p || [];
  }
  /** 战斗里用的怪物属性 */
  monster(c: Creature): MonsterDef | null { return (c.wild && this.spec.monsters[c.type]) || null; }
}
