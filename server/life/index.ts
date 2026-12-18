// 生活系统（docs/design/mmo-life.md）：采集节点、工作台、配方、行囊、店主买卖、打工、关键词对话、好感、喊话。
// 全是规则，热路径上不调用 LLM。玩家档案按账号存在世界存档里（town.state.life），节点库存是全世界共享的。
import { WALKABLE, T } from '../worldgen/tiles.ts';
import { keywordCheck, sanitize } from '../guard.ts';
import { createRng, freshSeed } from '../kernel/rng.ts';
import type { Rng } from '../kernel/rng.ts';
import { isNight } from '../sim/recovery.ts';
import type { Town } from '../sim.ts';
import { loadLife } from './spec.ts';
import type { LifeSpec } from './spec.ts';
import * as R from './rules.ts';
import type { Profile } from './rules.ts';
import { LifeError } from './errors.ts';
import { TradeSystem } from './trade.ts';
import { LifeFight, fightState, lifeMaxHp, lifeAtk, weaponOf, LIFE_KIT } from './fight.ts';

export interface LifeState {
  players: Record<string, Profile>;
  nodes: Record<string, { stock: number; at: number }>;
  rng: { seed: number; state: number } | null;
}
export const freshLife = (): LifeState => ({ players: {}, nodes: {}, rng: null });

export interface Spot { id: string; def: string; x: number; y: number; region: string }
export interface Say { id: number; uid: string; avatar: string; name: string; text: string; at: number; kind?: 'say' | 'feat' }

const REACH = 3; // 离节点 / 工作台多近能用（格）；前端按 2 格找目标，多出来的一格容下实时走路的上报延迟
const NPC_REACH = 6; // 离居民多近能交易：和对话的「站在面前」一样是 6 格（居民会走动，交易到一半不该因为 TA 挪了两步就断掉）
const ACT_MS = 900; // 两次采集 / 制作至少隔多久（真实毫秒）
const SAY_MAX = 30;
const STRESS_WIN = 30_000, STRESS_MAX = 5;

type Rect = { x: number; y: number; w: number; h: number; entrance?: { x: number; y: number } };
const fail = (msg: string, status = 400): never => { throw new LifeError(msg, status); };

export class LifeSystem {
  town: Town;
  spec: LifeSpec | null;
  nodes: Spot[] = [];
  stations: Spot[] = [];
  says: Say[] = [];
  private _rng: Rng | null = null;
  private _rngOwner: object | null = null;
  private laid = false;
  private lastAct = new Map<string, number>();
  private stress = new Map<string, number[]>();
  private sayId = 0;
  /** 状态有变化（快照里的库存、喊话） */
  rev = 0;
  now: () => number;
  /** 驱影：战斗技能、影子怪、昏倒（life/fight.ts） */
  fight: LifeFight;
  /** 当面交易（只在内存里，不进存档） */
  trade: TradeSystem;

  constructor(town: Town, opts: { now?: () => number; spec?: LifeSpec | null } = {}) {
    this.town = town;
    this.now = opts.now || (() => town.now());
    this.spec = opts.spec !== undefined ? opts.spec : loadLife(town.worldId);
    this.fight = new LifeFight(this);
    this.trade = new TradeSystem(this);
  }
  /** 随机数：跟着存档走（读档后从断点继续） */
  get rng(): Rng {
    const s = this.state;
    if (!this._rng || this._rngOwner !== s) { this._rng = s.rng ? createRng(s.rng.seed, s.rng.state) : createRng(freshSeed()); this._rngOwner = s; }
    return this._rng;
  }
  /** 节点和工作台的位置：第一次用到时再算（这时地图已经生成好） */
  ensureLayout(): void { if (!this.laid && this.spec) { this.laid = true; this.layout(); } }

  get enabled(): boolean { return Boolean(this.spec); }
  /** 生活世界默认关掉上帝视角的后台推演（life.json 里 "directors": true 可以打开） */
  get directorsOff(): boolean { return Boolean(this.spec) && !this.spec!.directors && !(this.town as { opts?: { directors?: boolean } }).opts?.directors; }
  /** 叙事五项全部关掉（镜川这类世界）：前端据此收起「📜 故事」 */
  get narrativeOff(): boolean { const n = this.narrative; return !n.scheduleLlm && !n.diary && !n.reflect && !n.epic && !n.conversations; }
  /** 叙事开关：缺省全开（云溪）；镜川等可在 life.json narrative 里关掉 */
  get narrative() {
    const n = this.spec?.narrative;
    return {
      scheduleLlm: n?.scheduleLlm !== false,
      diary: n?.diary !== false,
      reflect: n?.reflect !== false,
      epic: n?.epic !== false,
      conversations: n?.conversations !== false,
    };
  }
  get state(): LifeState {
    const t = this.town as unknown as { state: { lifeState?: LifeState } };
    return (t.state.lifeState ||= freshLife());
  }

  // ---------- 布局：节点和工作台放在哪里（按世界 id 定种子，重启后位置不变） ----------
  private layout(): void {
    const spec = this.spec!;
    const used = new Set<string>();
    const town = this.town;
    const key = (r: string, x: number, y: number) => `${r}:${x},${y}`;
    const far = (r: string, x: number, y: number, d: number) => ![...used].some((k) => { const [rr, xy] = k.split(':'); const [ux, uy] = xy!.split(',').map(Number); return rr === r && Math.hypot(ux! - x, uy! - y) < d; });
    for (const [sid, st] of Object.entries(spec.stations)) {
      const loc = town.findLocation(st.at)?.rect as Rect | null | undefined;
      if (!loc) continue;
      const region = town.locRegion(st.at), w = town.worldOf(region);
      const ent = loc.entrance || { x: Math.round(loc.x + loc.w / 2), y: Math.round(loc.y + loc.h / 2) };
      const cands = [[2, 0], [-2, 0], [2, 1], [-2, 1], [3, 0], [-3, 0], [1, 1], [-1, 1], [0, 2]].map(([dx, dy]) => ({ x: ent.x + dx!, y: ent.y + dy! }))
        .filter((p) => p.x >= 0 && p.y >= 0 && p.x < w.W && p.y < w.H && w.walk[p.y * w.W + p.x] && far(region, p.x, p.y, 1.5));
      const p = cands[0];
      if (!p) continue;
      used.add(key(region, p.x, p.y));
      this.stations.push({ id: sid, def: sid, x: p.x, y: p.y, region });
    }
    for (const [nid, def] of Object.entries(spec.nodes)) {
      const loc = town.findLocation(def.at)?.rect as Rect | null | undefined;
      if (!loc) continue;
      const region = town.locRegion(def.at), w = town.worldOf(region);
      const r = createRng(R.hashStr(`${town.worldId}:${nid}`));
      const pad = def.water ? 2 : 0;
      const tiles: Array<{ x: number; y: number }> = [];
      for (let y = Math.max(1, loc.y - pad); y < Math.min(w.H - 1, loc.y + loc.h + pad); y++) for (let x = Math.max(1, loc.x - pad); x < Math.min(w.W - 1, loc.x + loc.w + pad); x++) {
        const i = y * w.W + x;
        if (!w.walk[i] || !WALKABLE.has(w.tiles[i]!)) continue;
        if (def.water) { const nb = [i - 1, i + 1, i - w.W, i + w.W]; if (!nb.some((j) => w.tiles[j] === T.WATER || w.tiles[j] === T.DEEP)) continue; }
        else if (w.tiles[i] === T.PATH || w.tiles[i] === T.PLAZA || w.tiles[i] === T.BRIDGE) continue;
        tiles.push({ x, y });
      }
      for (let k = 0; k < def.count && tiles.length; k++) {
        let pick = -1;
        for (let tries = 0; tries < 40 && pick < 0; tries++) { const j = Math.floor(r() * tiles.length); const t = tiles[j]!; if (far(region, t.x, t.y, def.water ? 2 : 2.5)) pick = j; }
        if (pick < 0) break;
        const t = tiles.splice(pick, 1)[0]!;
        used.add(key(region, t.x, t.y));
        this.nodes.push({ id: `${nid}_${k}`, def: nid, x: t.x, y: t.y, region });
      }
    }
  }

  // ---------- 档案 ----------
  profile(uid: string, name?: string): Profile {
    const spec = this.spec || fail('这个世界还没有生活系统', 404);
    const ps = this.state.players;
    let p = ps[uid];
    if (!p) { p = ps[uid] = R.freshProfile(spec, uid, name || '渡客', this.now()); this.town.log?.('life', `🛶 ${spec.world.player}「${p.name}」${spec.world.arrival || '从镜湖码头上了岸'}`, {}); }
    for (const id of Object.keys(spec.skills)) p.skills[id] ||= { rank: 0, exp: 0 };
    // 旧档案补字段：已经采过 / 做过 / 卖过东西的老渡客不再弹引导
    p.tools ||= {};
    if (p.dye === undefined) p.dye = null;
    p.guide ||= { at: p.totals.gathered || p.totals.crafted || p.totals.sold ? spec.guide.length : 0, n: 0, off: false };
    if (name && p.name !== name) p.name = name;
    const s = R.staminaNow(spec, p, this.now());
    p.stamina = s.stamina; p.staminaAt = s.at;
    return p;
  }
  /** 给前端的档案（加上派生值） */
  view(p: Profile) {
    const spec = this.spec!;
    const day = this.town.day;
    const job = p.job && p.job.day === day ? p.job : null;
    const fs = spec.combat ? fightState(p) : null;
    // 成长可视化：段位名、距下一段、战斗修炼条件进度（供客户端成长面板；字段增量，旧客户端可忽略）
    const growth = Object.fromEntries(Object.keys(spec.skills).map((id) => {
      const sk = spec.skills[id]!;
      const st = p.skills[id] || { rank: 0, exp: 0 };
      const cap = Math.min(spec.ranks.length - 1, sk.cap ?? 99);
      const next = R.expToNext(st.rank, st.exp, cap);
      const trainDef = sk.combat?.train || null;
      const tr = fs?.train[id];
      const conditions = trainDef ? Object.fromEntries(Object.entries(trainDef).map(([on, rule]) => {
        const done = (tr && tr.r === st.rank ? tr.c[on] : 0) || 0;
        return [on, { done, need: rule!.n, exp: rule!.exp, full: done >= rule!.n }];
      })) : null;
      return [id, {
        name: sk.name, emoji: sk.emoji, kind: sk.kind, rank: st.rank, rankName: spec.ranks[st.rank] || String(st.rank),
        exp: st.exp, nextExp: next, cap, ...(conditions ? { train: conditions } : {}),
      }];
    }));
    return {
      name: p.name, coin: p.coin, stamina: p.stamina, maxStamina: R.maxStamina(spec, p),
      regenMs: Math.max(0, Math.min(R.STAMINA_MS, R.STAMINA_MS - (this.now() - p.staminaAt))), // 离下一点体力还有多久：前端照这个对齐回体力的节拍
      stats: { craft: spec.stats.craft.base + p.bonus.craft, eye: spec.stats.eye.base + p.bonus.eye },
      skills: p.skills, bag: p.bag, favor: p.favor, job, jobsDone: p.jobsDone, totals: p.totals, day,
      tools: p.tools || {}, dye: p.dye || null, guide: p.guide || null,
      growth,
      ...(spec.combat ? { fight: { weapon: weaponOf(spec, p).id, maxHp: lifeMaxHp(spec, p), atk: lifeAtk(spec, p), train: fs!.train, drives: fs!.drives, faints: fs!.faints, kit: [...LIFE_KIT] } } : {}),
    };
  }

  // ---------- 用到的小工具 ----------
  private avatarOf(uid: string) {
    const v = this.town.avatars.mine(uid);
    if (!v) fail('先以渡客的身份走进小镇', 409);
    if ((v!.downUntil || 0) > this.now()) fail('你还没缓过来……');
    return v!;
  }
  private near(v: { x: number; y: number; region: string }, s: { x: number; y: number; region?: string }, r: number): boolean {
    return (v.region || 'town') === (s.region || 'town') && Math.hypot(v.x - s.x, v.y - s.y) <= r;
  }
  private pace(uid: string, ms = ACT_MS): void {
    const t = this.now(), last = this.lastAct.get(uid) || 0;
    if (t - last < ms) fail('慢一点，手还没停下来', 429);
    this.lastAct.set(uid, t);
  }
  private nodeStock(id: string): number {
    const spot = this.nodes.find((n) => n.id === id)!;
    const def = this.spec!.nodes[spot.def]!;
    const st = this.state.nodes[id];
    if (!st) return def.stock;
    const t = this.now();
    const k = Math.floor((t - st.at) / (def.regen * 1000));
    if (k > 0) {
      st.stock = Math.min(def.stock, st.stock + k); st.at += k * def.regen * 1000;
      if (st.stock >= def.stock) delete this.state.nodes[id];
      this.rev++;
    }
    return st.stock;
  }
  private npcNear(v: { x: number; y: number; region: string }, npc: string) {
    const spec = this.spec!;
    if (!spec.npcs[npc]) fail('TA 不做买卖');
    const a = this.town.byId[npc];
    if (!a) fail('找不到这个人', 404);
    if (a!.inside || a!.status === 'sleeping') fail(`${a!.name}现在不方便`);
    if (!this.near(v, { x: a!.x, y: a!.y, region: a!.region || 'town' }, NPC_REACH)) fail(`走近一点再跟${a!.name}说话`);
    return { a: a!, def: spec.npcs[npc]! };
  }
  /** 给技能加熟练度，升段时加属性、冒字 */
  train(p: Profile, skill: string, gain: number, avatarId: string): { skill: string; gain: number; rank: number; up: boolean } {
    const spec = this.spec!;
    const { state, ups } = R.addExp(p.skills[skill] || { rank: 0, exp: 0 }, gain, Math.min(spec.ranks.length - 1, spec.skills[skill]?.cap ?? 99));
    p.skills[skill] = state;
    if (ups) {
      const g = spec.skills[skill]!.rankUp;
      p.bonus.stamina += (g.stamina || 0) * ups; p.bonus.craft += (g.craft || 0) * ups; p.bonus.eye += (g.eye || 0) * ups;
      if (g.hp) p.bonus.hp = (p.bonus.hp || 0) + g.hp * ups;
      this.feat(p, avatarId, `${spec.skills[skill]!.emoji} ${spec.skills[skill]!.name}升到了「${spec.ranks[state.rank]}」`);
    }
    return { skill, gain, rank: state.rank, up: ups > 0 };
  }
  private spend(p: Profile, n: number): void {
    if (p.stamina < n) fail('体力不够了，吃点东西或歇一会儿');
    if (p.stamina >= R.maxStamina(this.spec!, p)) p.staminaAt = this.now();
    p.stamina -= n;
  }
  saveRng(): void { this.state.rng = { seed: this.rng.seed, state: this.rng.state }; }
  itemName(id: string, tier?: number): string { const it = this.spec!.items[id]!; return `${tier != null ? `${this.spec!.tiers[tier]!.name}·` : ''}${it.emoji}${it.name}`; }

  // ---------- 动作 ----------
  gather(uid: string, nodeId: string) {
    const spec = this.spec || fail('这个世界还没有生活系统', 404);
    const v = this.avatarOf(uid), p = this.profile(uid, v.name);
    this.ensureLayout();
    const spot = this.nodes.find((n) => n.id === nodeId) || fail('没有这个采集点', 404);
    if (!this.near(v, spot, REACH)) fail('走近一点');
    const def = spec.nodes[spot.def]!;
    if (this.nodeStock(spot.id) <= 0) fail(`${def.name}已经被采空了，过一会儿再来`);
    this.pace(uid);
    this.spend(p, def.stamina);
    const sk = p.skills[def.skill]!;
    const res = R.gatherRoll(def, sk.rank + R.toolBoost(spec, p, def.skill), spec.stats.eye.base + p.bonus.eye, isNight(this.town.minute, this.town.dayEnd), this.rng);
    this.saveRng();
    // 熟练度按自己的段位算（工具只让手更稳、品相更好）
    const train = this.train(p, def.skill, R.gainFor(res.ok ? 10 : 3, sk.rank), v.id);
    if (!res.ok) return { ok: true, got: null, msg: `${spec.skills[def.skill]!.emoji} 手一滑，什么也没拿到`, train, me: this.view(p) };
    if (!R.addItem(p.bag, res.item!, res.tier!, res.n!)) fail('行囊满了');
    const st = this.state.nodes[spot.id] ||= { stock: def.stock, at: this.now() };
    st.stock--; this.rev++;
    p.totals.gathered += res.n!;
    const guided = R.guideAdvance(spec, p, 'gather', res.item!, res.n!);
    if (res.item && spec.items[res.item]!.tags.includes('rare')) this.feat(p, v.id, `${spec.skills[def.skill]!.emoji} 得到了稀有的${this.itemName(res.item, res.tier)}！`);
    return { ok: true, got: { item: res.item, tier: res.tier, n: res.n }, msg: `${spec.skills[def.skill]!.emoji} 得到 ${this.itemName(res.item!, res.tier)} ×${res.n}`, train, guided, me: this.view(p) };
  }

  craft(uid: string, recipeId: string) {
    const spec = this.spec || fail('这个世界还没有生活系统', 404);
    const v = this.avatarOf(uid), p = this.profile(uid, v.name);
    const rec = spec.recipes.find((r) => r.id === recipeId) || fail('没有这个配方', 404);
    const st = spec.stations[rec.station]!;
    this.ensureLayout();
    const spot = this.stations.find((s) => s.def === rec.station);
    if (!spot || !this.near(v, spot, REACH)) fail(`要在${st.name}旁边才能做`);
    const sk = p.skills[st.skill]!;
    if (sk.rank < rec.rank) fail(`${spec.skills[st.skill]!.name}要到「${spec.ranks[rec.rank]}」才会做这个`);
    for (const [id, n] of Object.entries(rec.in)) if (R.countOf(p.bag, id) < n) fail(`缺少${this.itemName(id)}（还差 ${n - R.countOf(p.bag, id)}）`);
    this.pace(uid);
    this.spend(p, 4);
    const tiers: number[] = [];
    for (const [id, n] of Object.entries(rec.in)) tiers.push(...R.takeItem(p.bag, id, n)!);
    const mat = tiers.reduce((a, b) => a + b, 0) / Math.max(1, tiers.length);
    const res = R.craftRoll(rec, sk.rank + R.toolBoost(spec, p, st.skill), spec.stats.craft.base + p.bonus.craft, mat, this.rng);
    this.saveRng();
    const train = this.train(p, st.skill, res.ok ? R.gainFor(12 + rec.rank * 2, sk.rank) : R.gainFor(5, sk.rank), v.id);
    if (!res.ok) return { ok: true, got: null, msg: `${spec.skills[st.skill]!.emoji} 失手了……材料没了，但手感涨了一点`, train, me: this.view(p) };
    const n = rec.n || 1;
    if (!R.addItem(p.bag, rec.out, res.tier!, n)) fail('行囊满了');
    p.totals.crafted += n;
    if (p.totals.crafted === n) this.town.epicSys?.playerNote(p.name, `第一次亲手做出了${this.itemName(rec.out)}`, 1);
    const guided = R.guideAdvance(spec, p, 'craft', rec.out, n);
    if (res.tier === 3) this.feat(p, v.id, `${spec.skills[st.skill]!.emoji} 做出了${this.itemName(rec.out, 3)}`);
    return { ok: true, got: { item: rec.out, tier: res.tier, n }, msg: `${spec.skills[st.skill]!.emoji} 做好了 ${this.itemName(rec.out, res.tier)}`, train, guided, me: this.view(p) };
  }

  eat(uid: string, item: string, tier: number) {
    const spec = this.spec || fail('这个世界还没有生活系统', 404);
    const v = this.avatarOf(uid), p = this.profile(uid, v.name);
    const it = spec.items[item];
    if (!it?.eat) fail('这个不能吃');
    const max = R.maxStamina(spec, p);
    if (p.stamina >= max) fail('还不饿');
    if (!R.takeItem(p.bag, item, 1, { tier: Number(tier) || 0 })) fail('行囊里没有');
    const add = Math.round(it!.eat! * (1 + (Number(tier) || 0) * 0.15));
    p.stamina = Math.min(max, p.stamina + add);
    return { ok: true, msg: `${it!.emoji} 吃了${it!.name}，体力 +${add}`, me: this.view(p) };
  }

  buy(uid: string, npc: string, item: string, n: number) {
    const spec = this.spec || fail('这个世界还没有生活系统', 404);
    const v = this.avatarOf(uid), p = this.profile(uid, v.name);
    const { a, def } = this.npcNear(v, npc);
    if (!def.sells.includes(item)) fail(`${a.name}不卖这个`);
    n = Math.max(1, Math.min(20, Math.floor(Number(n) || 1)));
    const cost = R.buyPrice(spec, item) * n;
    if (p.coin < cost) fail(`铜钱不够（要 ${cost}）`);
    if (!R.addItem(p.bag, item, 1, n)) fail('行囊满了');
    p.coin -= cost;
    return { ok: true, msg: `🪙 −${cost}，买了 ${this.itemName(item)} ×${n}`, me: this.view(p) };
  }

  sell(uid: string, npc: string, item: string, tier: number, n: number) {
    const spec = this.spec || fail('这个世界还没有生活系统', 404);
    const v = this.avatarOf(uid), p = this.profile(uid, v.name);
    const { a, def } = this.npcNear(v, npc);
    if (!def.buys.includes(item)) fail(`${a.name}不收这个`);
    tier = Number(tier) || 0;
    n = Math.max(1, Math.min(99, Math.floor(Number(n) || 1)));
    if (!R.takeItem(p.bag, item, n, { tier })) fail('行囊里没有那么多');
    const got = R.sellPrice(spec, item, tier, p.favor[npc] || 0) * n;
    p.coin += got; p.totals.sold += n; p.totals.earned += got;
    const guided = R.guideAdvance(spec, p, 'sell', item, n);
    return { ok: true, msg: `🪙 +${got}，卖掉 ${this.itemName(item, tier)} ×${n}`, guided, me: this.view(p) };
  }

  gift(uid: string, npc: string, item: string, tier: number) {
    const spec = this.spec || fail('这个世界还没有生活系统', 404);
    const v = this.avatarOf(uid), p = this.profile(uid, v.name);
    const { a, def } = this.npcNear(v, npc);
    const day = this.town.day;
    if (p.gifts.day !== day) p.gifts = { day, n: 0 };
    if (p.gifts.n >= 3) fail('今天已经送过很多礼了，明天再说吧');
    tier = Number(tier) || 0;
    if (!R.takeItem(p.bag, item, 1, { tier })) fail('行囊里没有');
    const d = R.giftFavor(spec, def.likes, def.dislikes, item, tier);
    p.gifts.n++;
    p.favor[npc] = (p.favor[npc] || 0) + d;
    const line = d >= 3 ? `${a.name}眼睛一亮：「给我的？太喜欢了！」` : d > 0 ? `${a.name}收下了：「谢谢你呀。」` : `${a.name}皱了皱眉：「这个……我不太需要。」`;
    return { ok: true, msg: `${line}（好感 ${d > 0 ? '+' : ''}${d}）`, line, favor: p.favor[npc], me: this.view(p) };
  }

  /** 关键词对话：闲聊、打听、打工、交易。回答是数据（确定性），好感档位决定问候语 */
  talk(uid: string, npc: string, kw: string) {
    const spec = this.spec || fail('这个世界还没有生活系统', 404);
    const v = this.avatarOf(uid), p = this.profile(uid, v.name);
    const { a, def } = this.npcNear(v, npc);
    const day = this.town.day;
    // 烦躁（借鉴亲密度里的 Stress）：短时间里问太多，TA 会不耐烦
    const key = `${uid}|${npc}`, t = this.now();
    const hist = (this.stress.get(key) || []).filter((x) => t - x < STRESS_WIN);
    hist.push(t); this.stress.set(key, hist);
    const fav = p.favor[npc] || 0, ft = R.favorTier(spec, fav);
    const shop = {
      sells: def.sells.map((id) => ({ item: id, price: R.buyPrice(spec, id) })), buys: def.buys.map((id) => ({ item: id, prices: spec.tiers.map((_, k) => R.sellPrice(spec, id, k, fav)) })),
      tools: this.toolOffers(p, npc), dyes: spec.dyes?.npc === npc ? spec.dyes.list : [],
    };
    const base = { ok: true, npc, favor: fav, favorName: spec.favor[ft]!.name, me: this.view(p) };
    if (hist.length > STRESS_MAX && kw !== 'shop') return { ...base, line: `${a.name}看起来有点忙不过来，好像不太想多说了。`, stressed: true };
    if (kw === 'chat') {
      const greet = def.greet[Math.min(def.greet.length - 1, Math.max(0, ft - 1))]!;
      let note = '';
      if (p.met[npc] !== day) { p.met[npc] = day; p.favor[npc] = fav + 1; note = '（好感 +1）'; base.favor = fav + 1; }
      return { ...base, line: greet, note };
    }
    if (kw === 'rumor') {
      const list = def.rumors.length ? def.rumors : ['最近没听说什么新鲜事。'];
      return { ...base, line: list[(day + hist.length + R.hashStr(uid)) % list.length]! };
    }
    if (kw === 'shop') return { ...base, line: def.sells.length || def.buys.length || shop.tools.length || shop.dyes.length ? '看看吧，价钱公道。' : '我这儿不做买卖。', shop };
    if (kw === 'job') return { ...base, ...this.jobInfo(p, npc) };
    fail('TA 听不懂');
    return base;
  }

  private jobInfo(p: Profile, npc: string) {
    const spec = this.spec!, def = spec.npcs[npc]!, a = this.town.byId[npc]!;
    const day = this.town.day;
    const job = R.jobOfDay(def.jobs, npc, day, this.town.minute);
    const mine = p.job && p.job.day === day && p.job.npc === npc ? p.job : null;
    if (!job) return { line: `${a.name}摆摆手：「我这儿暂时不缺人手。」`, job: null };
    const view = { id: job.id, title: job.title, need: job.need, hours: job.hours, coin: R.jobCoin(spec, job, p.favor[npc] || 0), skill: job.reward.skill || null, taken: Boolean(mine), done: p.jobsDone[npc] === day, open: R.jobOpen(job, this.town.minute) };
    const needText = Object.entries(job.need).map(([id, n]) => `${this.itemName(id)} ×${n}`).join('、');
    const line = view.done ? `「今天的活儿你已经帮我干完啦，明天再来。」` : !view.open ? `「这活儿 ${job.hours[0]} 点到 ${job.hours[1]} 点才招人。」` : mine ? `「${job.title}，${needText}，带来了吗？」` : `「正好缺人手——${job.title}：要 ${needText}，给你 ${view.coin} 铜钱。」`;
    return { line, job: view };
  }

  job(uid: string, npc: string, op: string) {
    const spec = this.spec || fail('这个世界还没有生活系统', 404);
    const v = this.avatarOf(uid), p = this.profile(uid, v.name);
    const { a, def } = this.npcNear(v, npc);
    const day = this.town.day;
    const job = R.jobOfDay(def.jobs, npc, day, this.town.minute) || fail(`${a.name}今天不招人`);
    if (p.jobsDone[npc] === day) fail('今天这份活儿已经干完了');
    if (!R.jobOpen(job!, this.town.minute)) fail(`这活儿 ${job!.hours[0]} 点到 ${job!.hours[1]} 点才招人`);
    if (op === 'take') {
      if (p.job && p.job.day === day && p.job.npc !== npc) fail(`你手上还有${this.town.byId[p.job.npc]?.name || '别人'}的活儿`);
      p.job = { npc, id: job!.id, day };
      return { ok: true, msg: `📋 接下了「${job!.title}」`, ...this.jobInfo(p, npc), me: this.view(p) };
    }
    if (op !== 'turnin') fail('不认识的操作');
    if (!p.job || p.job.npc !== npc || p.job.day !== day) fail('先接下这份活儿');
    if (p.job!.id !== job!.id) fail('这份活儿已经过了钟点，换一份吧');
    for (const [id, n] of Object.entries(job!.need)) if (R.countOf(p.bag, id) < n) fail(`还差${this.itemName(id)} ×${n - R.countOf(p.bag, id)}`);
    const tiers: number[] = [];
    for (const [id, n] of Object.entries(job!.need)) tiers.push(...R.takeItem(p.bag, id, n, { best: false })!);
    // 交上来的东西品质越好，多给一点（每档 +10%）
    const q = tiers.reduce((s, x) => s + x, 0) / Math.max(1, tiers.length);
    const coin = Math.round(R.jobCoin(spec, job!, p.favor[npc] || 0) * (1 + Math.max(0, q - 1) * 0.1));
    p.coin += coin; p.totals.jobs++; p.totals.earned += coin;
    if (p.totals.jobs === 1) this.town.epicSys?.playerNote(p.name, `第一次替${a.name}干活：「${job!.title}」`, 1);
    p.favor[npc] = (p.favor[npc] || 0) + 3;
    p.jobsDone[npc] = day; p.job = null;
    const train = job!.reward.skill ? this.train(p, job!.reward.skill, job!.reward.exp || 20, v.id) : null;
    return { ok: true, msg: `💼 ${a.name}：「辛苦啦！」铜钱 +${coin}，好感 +3`, coin, train, ...this.jobInfo(p, npc), me: this.view(p) };
  }

  /** 这位居民能给你升级的工具（每个技能只列下一级） */
  private toolOffers(p: Profile, npc: string) {
    const spec = this.spec!;
    return Object.entries(spec.tools).filter(([, t]) => t.npc === npc).flatMap(([skill]) => {
      const nx = R.nextTool(spec, p, skill);
      const cur = p.tools?.[skill] ? spec.tools[skill]!.levels[p.tools[skill]! - 1]!.name : null;
      return nx ? [{ skill, level: nx.level, name: nx.name, emoji: nx.emoji, cost: nx.cost, rank: nx.rank, boost: nx.boost, current: cur }] : [];
    });
  }

  /** 换一把更好的工具（铜钱去处）：段位够了才卖，一级一级换 */
  tool(uid: string, npc: string, skill: string) {
    const spec = this.spec || fail('这个世界还没有生活系统', 404);
    const v = this.avatarOf(uid), p = this.profile(uid, v.name);
    const { a } = this.npcNear(v, npc);
    const line = spec.tools[skill];
    if (!line || line.npc !== npc) fail(`${a.name}不打这种工具`);
    const nx = R.nextTool(spec, p, skill) || fail('已经是最好的工具了');
    const sk = spec.skills[skill]!;
    if ((p.skills[skill]?.rank || 0) < nx!.rank) fail(`${sk.name}要到「${spec.ranks[nx!.rank]}」才用得顺手`);
    if (p.coin < nx!.cost) fail(`铜钱不够（要 ${nx!.cost}）`);
    p.coin -= nx!.cost;
    p.tools![skill] = nx!.level;
    return { ok: true, msg: `${nx!.emoji} −${nx!.cost} 铜钱，换上了${nx!.name}（${sk.name}判定 +${nx!.boost} 段）`, me: this.view(p) };
  }

  /** 染坊（铜钱去处）：给衣服镶边换色，马上写进化身外观；id 为空表示洗回原色（免费） */
  dye(uid: string, npc: string, id: string) {
    const spec = this.spec || fail('这个世界还没有生活系统', 404);
    const v = this.avatarOf(uid), p = this.profile(uid, v.name);
    const { a } = this.npcNear(v, npc);
    if (!spec.dyes || spec.dyes.npc !== npc) fail(`${a.name}不做染色`);
    if (!id) { p.dye = null; delete (v.look as { trim?: string }).trim; this.town.emit('avatars'); return { ok: true, msg: '🧺 洗回了原来的颜色', me: this.view(p) }; }
    const d = spec.dyes!.list.find((x) => x.id === id) || fail('没有这种颜色');
    if (p.dye === d!.id) fail('已经是这个颜色了');
    if (p.coin < d!.cost) fail(`铜钱不够（要 ${d!.cost}）`);
    p.coin -= d!.cost;
    p.dye = d!.id;
    (v.look as { trim?: string }).trim = d!.color;
    this.town.emit('avatars');
    return { ok: true, msg: `🎨 −${d!.cost} 铜钱，衣服的镶边染成了${d!.name}`, me: this.view(p) };
  }
  /** 换手里的家伙（镰 / 斧 / 竿，驱影时当武器用） */
  weapon(uid: string, id: string) {
    const spec = this.spec || fail('这个世界还没有生活系统', 404);
    if (!spec.combat?.weapons[id as 'axe']) fail('没有这种家伙');
    this.pace(`weapon:${uid}`, 500);
    return this.fight.setWeapon(uid, id);
  }
  /** 生活世界里手里拿的家伙（镰 / 斧 / 竿）：写进化身外观（look.weapon），客户端画战斗动作时拿它 */
  weaponLook(uid: string): string | null {
    const p = this.spec?.combat && this.state.players[uid];
    return p ? p.fight?.weapon || 'axe' : this.spec?.combat ? 'axe' : null;
  }
  /** 化身外观里的镶边色（现身时套上） */
  dyeColor(uid: string): string | null {
    const p = this.spec && this.state.players[uid];
    if (!p || !p.dye) return null;
    return this.spec!.dyes?.list.find((x) => x.id === p.dye)?.color || null;
  }

  /** 引导：skip 跳过，restart 从头再来 */
  guide(uid: string, op: string) {
    const spec = this.spec || fail('这个世界还没有生活系统', 404);
    const p = this.profile(uid);
    if (op === 'skip') p.guide = { ...p.guide!, off: true };
    else if (op === 'restart') p.guide = { at: 0, n: 0, off: false };
    else fail('不认识的操作');
    return { ok: true, me: this.view(p), steps: spec.guide.length };
  }

  /** 全镇喊话（关键词过滤，不调用 LLM） */
  say(uid: string, text: string) {
    const v = this.avatarOf(uid);
    const t = sanitize(text, 60);
    if (!t) fail('说点什么吧');
    const ck = keywordCheck(t, this.town.spec.meta?.rating);
    if (!ck.ok) fail(ck.reason || '换个说法吧');
    this.pace(`say:${uid}`, 1500);
    this.push({ uid, avatar: v.id, name: v.name, text: t, kind: 'say' });
    return { ok: true };
  }
  feat(p: Profile, avatarId: string, text: string): void {
    this.push({ uid: p.uid, avatar: avatarId, name: p.name, text, kind: 'feat' });
    // 玩家的经历也写进史诗的素材（升段更重；每人每天有上限，名字过审核）
    this.town.epicSys?.playerNote(p.name, text, text.includes('升到了') ? 2 : 1);
  }
  private push(s: Omit<Say, 'id' | 'at'>): void {
    this.says.push({ ...s, id: ++this.sayId, at: this.now() });
    if (this.says.length > SAY_MAX) this.says.shift();
    this.rev++;
  }

  /** 招工告示（借鉴打工的告示板）：今天每位店主招的差事，所有人看到的一样 */
  board(p: Profile | null) {
    const spec = this.spec!;
    const day = this.town.day;
    return Object.entries(spec.npcs).flatMap(([npc, def]) => {
      const job = R.jobOfDay(def.jobs, npc, day, this.town.minute);
      if (!job || !this.town.byId[npc]) return [];
      return [{ npc, id: job.id, title: job.title, need: job.need, hours: job.hours, coin: R.jobCoin(spec, job, p?.favor[npc] || 0), skill: job.reward.skill || null,
        open: R.jobOpen(job, this.town.minute), taken: Boolean(p?.job && p.job.day === day && p.job.npc === npc), done: p?.jobsDone[npc] === day }];
    });
  }

  // ---------- 给前端 ----------
  /** 静态的：数据包与布局（进入游戏时取一次） */
  world() {
    if (!this.spec) return null;
    this.ensureLayout();
    return { spec: this.spec, nodes: this.nodes, stations: this.stations };
  }
  /** 快照里的：被采过、还没长满的节点库存；最近的喊话 */
  snapshot() {
    if (!this.spec) return undefined;
    this.ensureLayout();
    const stock: Record<string, number> = {};
    for (const id of Object.keys(this.state.nodes)) if (this.nodes.some((n) => n.id === id)) stock[id] = this.nodeStock(id);
    const t = this.now();
    return { stock, says: this.says.filter((s) => t - s.at < 120_000).slice(-8).map((s) => ({ id: s.id, avatar: s.avatar, name: s.name, text: s.text, kind: s.kind, ago: t - s.at })) };
  }
}
export { LifeError };
