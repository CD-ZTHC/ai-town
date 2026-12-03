// 日程执行与移动：当前该做什么、寻路、行走、到达、体力与勇气
// 规则（此刻该做什么、身体随时间的变化）是下面只依赖显式输入的函数（重构方案 P6 第三步，测试见 test/movement-rules.test.ts）；
// Town 上的方法（Movement mixin）负责寻路、行走、到达与行动。
import { findPath } from '../world.ts';
import { addMemory } from '../memory.ts';
import { clamp, rand } from './util.ts';
import type { Town } from '../sim.ts';
import type { CurEntry, LiveAgent, ScheduleEntry } from '../types/agent.ts';
import type { Act, ActArgs, Convo, Fight, SaveData, ThreatInstance } from '../types/town.ts';
import type { Persona, Region } from '../types/spec.ts';
import type { Cell } from '../types/map.ts';
import type { Pos } from '../kernel/effects.ts';
import type { ModelJSON } from '../llm.ts';

// ---------- 规则（只依赖显式输入） ----------
/**
 * 居民此刻该做什么（人类居民）：深夜和清晨睡觉；有今天的日程就照日程，日程之间的空档「随便转转」，
 * 日程开始前在家吃早饭、结束后在家休息；还没有日程时起床想想今天做什么。key 用来判断「换了一件事」
 */
export function scheduleEntryAt({ day, minute: m, planAt, dayEnd, home, schedule, scheduleDay }: {
  day: number; minute: number; planAt: number; dayEnd: number; home: string; schedule: ScheduleEntry[]; scheduleDay: number;
}): CurEntry {
  const sleep: CurEntry = { key: `sleep-${day}-${m < 12 * 60 ? 'am' : 'pm'}`, location: home, activity: '睡觉', emoji: '😴', sleep: true };
  if (m >= 23 * 60 || m < planAt) return sleep;
  const s = scheduleDay === day ? schedule : [];
  if (!s.length) {
    if (m < 6 * 60 + 30) return sleep;
    if (m >= dayEnd) return sleep;
    return { key: `wake-${day}`, location: home, activity: '起床，想想今天要做什么', emoji: '🌅' };
  }
  const e = s.find((e) => m >= e.start && m < e.end);
  if (e) return { ...e, key: `${day}-${e.start}-${e.location}-${e.activity}` };
  if (m < s[0]!.start) return m < 6 * 60 + 30 ? sleep : { key: `early-${day}`, location: home, activity: '在家吃早饭', emoji: '🍳' };
  if (m >= s[s.length - 1]!.end) return m >= dayEnd ? sleep : { key: `eve-${day}`, location: home, activity: '在家休息', emoji: '🛋️' };
  const prev = [...s].reverse().find((e) => e.end <= m)!;
  return { ...prev, key: `${day}-gap-${prev.end}`, activity: '随便转转', emoji: '🚶', act: undefined };
}

/** 身体随时间变化（dt 游戏分钟）：体力随活动消耗、睡觉恢复；勇气回归平常；伤势慢慢恢复；疲惫 / 受惊 / 晕倒随之出现或消失。直接修改 body */
export function bodyTick(b: LiveAgent['body'], status: string, dt: number): void {
  const rate = status === 'sleeping' ? 0.2 : status === 'walking' ? -0.05 : -0.025;
  b.stamina = clamp(b.stamina + rate * dt, 0, 100);
  b.courage = clamp(b.courage + (50 - b.courage) * 0.002 * dt, 0, 100);
  // 伤势慢慢恢复（睡觉时快一些），恢复到一半就不再是重伤；上限是生命上限（冒险 §3.2，旧存档为 100）
  const max = b.maxHp ?? 100;
  if (b.hp < max) {
    b.hp = clamp(b.hp + (status === 'sleeping' ? 0.02 : 0.008) * dt * (max / 100), 0, max);
    if (b.hp >= 0.5 * max && b.conditions.includes('重伤')) b.conditions = b.conditions.filter((c) => c !== '重伤');
  }
  const tired = b.conditions.includes('疲惫');
  if (!tired && b.stamina < 20) b.conditions = [...b.conditions, '疲惫'];
  else if (tired && b.stamina > 40) b.conditions = b.conditions.filter((c) => c !== '疲惫');
  // 受惊、晕倒会随勇气和体力恢复而消失
  if (b.conditions.includes('受惊') && b.courage >= 45) b.conditions = b.conditions.filter((c) => c !== '受惊');
  if (b.conditions.includes('晕倒') && b.stamina > 35) b.conditions = b.conditions.filter((c) => c !== '晕倒');
}

// ---------- Town 上的接口 ----------
export class Movement {
  desired(this: Town, a: LiveAgent): CurEntry {
    // 异界角色不按人类作息：一直守在自己的地点
    if (a.kind === 'creature') {
      const p = this.spec.personas.find((x) => x.id === a.id);
      return { key: `guard-${a.work}`, location: a.work, activity: p?.idle || '静静地守着', emoji: '🌑' };
    }
    // 冒险（docs/design/adventure.md）：休整中的人去回复点；队员跟着队长
    if (a.resting) { const r = this.restEntry(a); if (r) return r; }
    if (this.spec.parties) { const c = this.campEntry(a); if (c) return c; const p = this.partyEntry(a); if (p) return p; }
    return scheduleEntryAt({ day: this.day, minute: this.minute, planAt: this.rhythm.plan, dayEnd: this.dayEnd, home: a.home, schedule: a.schedule, scheduleDay: a.scheduleDay });
  }

  updateAgent(this: Town, a: LiveAgent, dt: number): void {
    this.updateBody(a, dt);
    if (a.convoId) return;
    // 正在战斗：走位与出招由战斗时钟负责（sim/combat）
    if (this.fights?.length && this.engaged('agent', a.id)) return;
    const e = this.desired(a);
    if (e.key !== a.curKey) {
      if (a.researching && a.researching.key !== e.key) this.finishResearch(a);
      a.curKey = e.key;
      a.curEntry = e;
      const locId = this.resolveLoc(a, e.location);
      if (a.locId === locId && a.status !== 'walking') {
        this.settle(a, e);
        this.runAct(a, e);
      } else {
        this.navigate(a, locId, e);
      }
    }
    if (a.status === 'walking') this.step(a, dt);
    // 对象还没到场的行动：每 10 游戏分钟重试一次，直到这条日程结束
    const pa = a.pendingAct;
    if (pa && pa.key === a.curKey && a.status === 'acting' && this.t >= pa.next) this.runAct(a, a.curEntry!, true);
  }

  /** 体力随活动消耗、睡觉恢复；勇气缓慢回归平常 */
  updateBody(this: Town, a: LiveAgent, dt: number) { bodyTick(a.body, a.status, dt); this.restHealTick(a, dt); }

  settle(this: Town, a: LiveAgent, e: CurEntry) {
    a.moving = false;
    a.status = e.sleep ? 'sleeping' : 'acting';
    a.action = { text: e.activity, emoji: e.emoji || '🙂' };
    this.noteSettle(a, e);
    // 保持「不开门」的人不进屋，在门口熬一夜
    if (e.sleep && !this.hasPosture(a, 'noOpen')) {
      // 家可能在别的地图上（例如新长出来的区域）：按家所在的地图找房子；没有房子的人就地睡
      // 在回复点过夜的人（冒险 §3.2）睡在回复点：是建筑就进屋，户外就地睡
      const bed = typeof e.sleepAt === 'string' ? e.sleepAt : a.home;
      const home = this.findLocation(bed);
      const b = home?.indoor ? this.worldOf(this.locRegion(bed)).buildings.find((x) => x.id === home.indoor) : null;
      if (b) { a.inside = b.id; a.x = b.entrance.x; a.y = b.entrance.y; }
    }
  }

  navigate(this: Town, a: LiveAgent, locId: string, e: CurEntry) {
    const loc = this.findLocation(locId)!; // resolveLoc 给出的都是存在的地点
    const here = this.worldOf(a.region);
    // 离开建筑：从入口出发
    if (a.inside) {
      const b = here.buildings.find((x) => x.id === a.inside);
      if (b) { a.x = b.entrance.x; a.y = b.entrance.y; }
      a.inside = null;
    }
    // 目的地在另一个区域：按区域图走到下一段的路口 / 通道，穿过去再继续（可能要换乘几次）
    const to = this.locRegion(locId);
    if (to !== (a.region || 'town')) {
      const step = this.routeStep(a.region || 'town', to, a);
      if (!step) { Object.assign(a, { status: 'acting', dest: null, curKey: null, moving: false }); return; }
      a.hop = { to: step.to, locId, arrive: step.b };
      a.dest = { locId: null, x: step.a.x, y: step.a.y, indoor: null, hop: true };
      a.locId = null;
      a.path = findPath(here, a.x, a.y, step.a.x, step.a.y) || [];
      a.status = 'walking';
      a.moving = true;
      a.action = { text: `前往${loc.name}（经${step.name}）`, emoji: '🌀' };
      return;
    }
    let dest: NonNullable<LiveAgent['dest']>;
    // 停业 / 受损的建筑：只有住在里面的人能进，其他人到门口
    const canEnter = loc.indoor && (!loc.closed || a.home === locId) && !this.hasPosture(a, 'noOpen');
    const indoorPreferred = canEnter && (!loc.spots.length || e.sleep || ['rain', 'storm', 'snow'].includes(this.weather) || this.minute > 19 * 60 || a.work === locId || this.rng() < 0.5);
    if (canEnter && indoorPreferred) {
      const b = here.buildings.find((x) => x.id === loc.indoor)!;
      dest = { locId, x: b.entrance.x, y: b.entrance.y, indoor: b.id };
    } else {
      const taken = new Set(this.agents.filter((o) => o !== a && o.dest).map((o) => `${o.dest!.x},${o.dest!.y}`));
      const free = loc.spots.filter((s) => !taken.has(`${s.x},${s.y}`));
      const b = loc.indoor && here.buildings.find((x) => x.id === loc.indoor);
      const s = (rand(this.rng, free.length ? free : loc.spots) || (b ? b.entrance : this.locCenter(locId)))!;
      dest = { locId, x: s.x, y: s.y, indoor: null };
    }
    a.dest = dest;
    a.locId = null;
    const p = findPath(here, a.x, a.y, dest.x, dest.y);
    if (!p) { a.x = dest.x; a.y = dest.y; a.path = []; }
    else a.path = p;
    if (p && a.kind !== 'creature') this.mapPressure?.walk(p.length);
    a.status = 'walking';
    a.moving = true;
    a.action = { text: `前往${loc.name}${e.sleep ? '' : '·' + e.activity}`, emoji: e.sleep ? '🥱' : '🚶' };
  }

  step(this: Town, a: LiveAgent, dt: number): void {
    let dist = this.params.walkSpeed * dt * (this.hasPosture(a, 'eyesClosed') ? 0.4 : 1);
    while (dist > 0 && a.path.length) {
      const n = a.path[0]!;
      const dx = n.x - a.x, dy = n.y - a.y;
      const d = Math.hypot(dx, dy);
      if (Math.abs(dx) > Math.abs(dy)) a.dir = dx > 0 ? 'right' : 'left';
      else if (d > 0.001) a.dir = dy > 0 ? 'down' : 'up';
      if (d <= dist) { a.x = n.x; a.y = n.y; a.path.shift(); dist -= d; }
      else { a.x += (dx / d) * dist; a.y += (dy / d) * dist; dist = 0; }
    }
    if (!a.path.length) this.arrive(a);
  }

  arrive(this: Town, a: LiveAgent): void {
    const e = a.curEntry!;
    if (a.dest?.hop) {
      // 走到渡口：穿过去，出现在另一个区域的渡口，继续前往目的地
      const hop = a.hop;
      a.hop = null;
      if (!hop || !this.regionOpen(hop.to)) { a.curKey = null; a.status = 'acting'; a.moving = false; a.dest = null; return; }
      const r = this.spec.regions.find((x) => x.id === hop.to) || ({} as Partial<Region>);
      const portal = !r.adjacent && hop.to !== 'town' || (a.region && a.region !== 'town' && !this.spec.regions.find((x) => x.id === a.region)?.adjacent);
      if (portal) this.emit('vfx', { preset: 'ripple', x: a.x, y: a.y, color: '#b58cff', radius: 1.5, region: a.region || 'town' });
      const at = hop.arrive || this.worldOf(hop.to).gate;
      Object.assign(a, { region: hop.to, x: at.x, y: at.y });
      if (portal) this.emit('vfx', { preset: 'ripple', x: at.x, y: at.y, color: '#b58cff', radius: 1.5, region: hop.to });
      if (hop.to !== 'town' && !a.visited?.includes(hop.to)) {
        (a.visited ||= []).push(hop.to);
        const name = this.regions[hop.to]!.name;
        addMemory(a, { t: this.t, type: 'obs', text: `第一次${r.gateName ? `穿过${r.gateName}，` : ''}来到了${name}${r.firstVisit ? `：${r.firstVisit}` : ''}`, importance: 7 });
        this.log('region', `${r.adjacent ? '🗺️' : '🌗'} ${a.name}第一次踏进了${name}`, { agents: [a.id] });
      }
      this.navigate(a, hop.locId, e);
      return;
    }
    a.moving = false;
    // 目的地先取出来：到达过程中的规则、行动、到达钩子（插件、规律型威胁）可能让这个人死去、离开或被带走，
    // 那时 a.dest 会被清空。每一步之后都确认人还在场，不在就不再继续（否则整个进程会因为读 null 而崩溃）
    const dest = a.dest;
    if (!dest) return;
    const here = () => this.agents.includes(a);
    a.locId = dest.locId;
    if (dest.indoor) { a.inside = dest.indoor; a.openedAt = this.t; }
    this.settle(a, e);
    if (!e.sleep) this.rules.onEnter(a, a.locId!);
    if (!here()) return;
    this.runAct(a, e);
    if (!here()) return;
    if (!e.sleep) this.hooks.emit('agent.arrive', { agent: a, locId: a.locId });
    if (!here()) return;
    if (a.kind !== 'creature') this.mapPressure?.visit(a.locId!);
    if (!e.sleep) {
      if (dest.indoor) a.dir = 'up';
      else a.dir = rand(this.rng, ['down', 'left', 'right', 'down']);
      // 生活世界（docs/design/mmo-life.md §7）：内心独白是给旁观者看的，间隔放宽一倍，省下的预算留给玩家的对话
      if (this.t - a.lastThoughtT > (this.life?.enabled ? 160 : 80) && this.rng() < 0.45) this.innerThought(a);
    }
  }
}
