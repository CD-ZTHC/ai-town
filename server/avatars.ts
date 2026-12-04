// 访客化身（设计文档 P6、多世界设计 §5.6）：登录的用户以账号昵称在世界里现身、走到公共地点；居民看得见，也会记住这个人。
// 化身只存在于内存（不进存档），长时间不操作会自动离开。同一账号在同一个世界里只有一个化身（多个标签页看到的是同一个），
// 每个世界最多 AVATAR_MAX 个。
import { findPath } from './world.ts';
import { get as setting } from './settings/index.ts';
import type { Town } from './sim.ts';
import type { LiveAgent } from './types/agent.ts';
import { expToNext } from './sim/growth.ts';

/** 一位访客的化身（只在内存里） */
export interface Avatar {
  id: string;
  /** 账号 id */
  uid: string;
  ip: string;
  name: string;
  color: string;
  x: number;
  y: number;
  dir: 'up' | 'down' | 'left' | 'right';
  moving: boolean;
  region: string;
  locId: string | null;
  path: Array<{ x: number; y: number }>;
  /** 跨区域时下一段 */
  hop: { to: string; locId: string; arrive?: { x: number; y: number } | null } | null;
  /** 正在前往的地点 */
  target?: string | null;
  seen: number;
  movedAt: number;
  movedLocAt?: number;
  /** 像素形象（前端用和居民一样的精灵生成器画）：衣服颜色就是 color */
  look: AvatarLook;
  /** 即时战斗（sim/combat）：血量（满血 100）；被打倒后到这个时刻（真实毫秒）之前不能行动 */
  hp?: number;
  downUntil?: number;
  /** 正在做的生活动作（客户端上报，几秒后过期） */
  act?: { id: string; until: number };
  /**
   * 低延迟移动（docs/design/realtime.md §4）：位置由客户端上报、服务器校验。
   * pv：服务器强制改过位置的次数（被打倒、击退、闪避、换地图）——客户端看到它变了就对齐，旧版本的上报会被忽略；
   * reportAt：上一次接受上报的真实时间；strikes：最近被拒绝的上报（时间）；serverMove：异常太多，退回由服务器决定位置
   */
  pv?: number;
  /** 换地图后的落点：离开它 1.5 格之前不触发任何路口（否则落在对面路口上，下一次上报又被送回来） */
  landing?: { x: number; y: number; region: string } | null;
  /** 测得的往返延迟（毫秒，实时通道的心跳）：战斗的延迟补偿用 */
  rtt?: number;
  reportAt?: number;
  strikes?: number[];
  serverMove?: boolean;
}

/** 一次位置上报；seq：客户端的序号（回执带回去，客户端据此丢掉过期的回执）；via：客户端预判自己走过了路口，去哪张地图 */
/** act：正在做的生活动作（前端的姿势名，'' = 做完了），给别的玩家看 */
export interface PosReport { x: unknown; y: unknown; dir?: unknown; pv?: unknown; seq?: unknown; via?: unknown; act?: unknown }
const ACT_MS = 3000;
const ACT_RE = /^[a-z]{2,12}$/;
/**
 * 上报的结果：被接受（过路口时带上新的版本号与地图），或者给出服务器认可的位置让客户端回弹。
 * stale：这次上报带的版本号已经过期（服务器在它之后改过位置）——客户端已经知道新版本时可以直接忽略
 */
export type PosResult =
  | { ok: true; seq?: number; pv?: number; region?: string; x?: number; y?: number }
  | { ok: false; reason: string; x: number; y: number; region: string; pv: number; seq?: number; stale?: boolean; fallback?: boolean };
const LANDING_R = 1.5;

const IDLE_MS = 20 * 60_000; // 20 分钟不操作就离开
const MOVE_CD_MS = 3000;
const GOTO_CD_MS = 250; // 游戏模式里点地 / 键盘走路，间隔可以短一些
const SPEED = 4; // 格/真实秒：化身按真实时间行走，不受调速、暂停影响，操作手感一致
const DOWN_MS = 3000; // 被打倒后缓多久
const SPEED_SLACK = 1.2; // 上报的速度允许超出这么多（网络抖动时两次上报挤在一起）
const STRIKE_MAX = 10; // 一分钟内被拒绝这么多次：退回由服务器决定位置
const REGEN = 8; // 不在战斗里时每真实秒回多少血
/** 旅人可选的发型、发色、肤色（白名单，前端角色卡与之一致） */
export const HAIR_STYLES = ['short', 'long', 'bob', 'ponytail', 'twin', 'bun', 'braid', 'messy', 'spiky', 'buzz'];
/** 捏人的其余部件（与 public/js/art/catalog.js 一致）：眼型、衣着款式、体型；不传就由种子决定 */
export const EYE_STYLES = ['round', 'almond', 'bright', 'sleepy', 'smile'];
export const OUTFITS = ['tunic', 'robe', 'dress', 'vest', 'jacket'];
export const AV_BUILDS = ['normal', 'tall', 'short', 'stout'];
export const HAIR_COLORS = ['#2b1d14', '#5a3a22', '#8a5a2b', '#d9b26a', '#c8c8c8', '#7a2e2e'];
export const SKINS = ['#f7d5bd', '#eec39a', '#d9a88a', '#b98c66', '#8d5f43'];
export interface AvatarLook { skin: string; hair: string; hairStyle: string; shirt: string; pants: string; acc: string[]; eyes?: string; outfit?: string; build?: string; trim?: string; weapon?: string }
const PANTS: Record<string, string> = { '#e57373': '#5a4a6a', '#64b5f6': '#3e4a5e', '#81c784': '#4a5a3a', '#ffb74d': '#5a4632', '#ba68c8': '#4a3a5a', '#4db6ac': '#3a4f4c', '#f06292': '#5a3a4a', '#a1887f': '#4a3e38' };
/** 角色卡给的形象：不在白名单里的值用默认值（旧客户端只传颜色时也一样） */
export function avatarLook(color: string, raw: Partial<AvatarLook> | null | undefined): AvatarLook {
  const pick = (list: string[], v: unknown, d: string) => (list.includes(v as string) ? (v as string) : d);
  const opt = (k: 'eyes' | 'outfit' | 'build', list: string[]) => (list.includes(raw?.[k] as string) ? { [k]: raw![k] as string } : {});
  return {
    skin: pick(SKINS, raw?.skin, SKINS[0]!), hair: pick(HAIR_COLORS, raw?.hair, HAIR_COLORS[1]!), hairStyle: pick(HAIR_STYLES, raw?.hairStyle, 'short'), shirt: color, pants: PANTS[color] || '#4a4a5a', acc: [],
    ...opt('eyes', EYE_STYLES), ...opt('outfit', OUTFITS), ...opt('build', AV_BUILDS),
  };
}
const COLORS = ['#e57373', '#64b5f6', '#81c784', '#ffb74d', '#ba68c8', '#4db6ac', '#f06292', '#a1887f'];
const err = (status: number, message: string): Error & { status: number } => Object.assign(new Error(message), { status });

export class AvatarSystem {
  declare town: Town;
  declare now: () => number;
  declare list: Avatar[];
  declare seq: number;
  constructor(town: Town, { now = () => town.now() } = {}) {
    this.town = town;
    this.now = now;
    this.list = [];
    this.seq = 0;
  }

  /** 生活世界里在染坊买的镶边色（客户端不能自己指定 trim） */
  private dressed(uid: string, look: AvatarLook): AvatarLook {
    const life = (this.town as { life?: { dyeColor?: (u: string) => string | null; weaponLook?: (u: string) => string | null } }).life;
    const trim = life?.dyeColor?.(uid), weapon = life?.weaponLook?.(uid);
    return trim || weapon ? { ...look, ...(trim ? { trim } : {}), ...(weapon ? { weapon } : {}) } : look;
  }

  mine(uid: string): Avatar | null { return this.list.find((v) => v.uid === uid) || null; }

  /** uid：账号 id；name：账号昵称（由服务端给出）。已经现身的账号再次现身时沿用同一个化身 */
  join(uid: string, ip: string, { name, color, look }: { name?: string; color?: string; look?: Partial<AvatarLook> | null } = {}): Avatar {
    const town = this.town;
    name = String(name ?? '').replace(/[\s<>{}[\]"'`\\]/g, '').slice(0, 8);
    if (name.length < 1) throw err(400, '起个名字吧');
    if (this.list.some((v) => v.name === name && v.uid !== uid)) throw err(409, '这个名字已经有人用了');
    const old = this.mine(uid);
    if (old) {
      Object.assign(old, { name, ip, seen: this.now(), ...(COLORS.includes(color!) ? { color } : {}) });
      old.look = this.dressed(uid, avatarLook(old.color, look || old.look));
      town.emit('avatars');
      return old;
    }
    if (this.list.length >= setting('AVATAR_MAX')) throw err(429, `这里的访客已经满了（最多 ${setting('AVATAR_MAX')} 位），稍后再来吧`);
    const { spawn, s } = this.spawnPoint();
    const c = COLORS.includes(color!) ? color! : COLORS[(this.seq + 1) % COLORS.length]!;
    const v: Avatar = {
      id: `v${++this.seq}`, uid, ip, name, color: c, look: this.dressed(uid, avatarLook(c, look)),
      x: s.x, y: s.y, dir: 'down', moving: false, region: 'town', locId: spawn, path: [], hop: null,
      seen: this.now(), movedAt: 0,
    };
    this.list.push(v);
    town.log('avatar', `👣 旅人「${name}」来到了${town.locName(spawn)}`, {});
    town.emit('avatars');
    return v;
  }

  /** 旅人出现的地方：世界包的 voice.spawn，其次是广场，再其次是主地图上第一个有站位的公共地点 */
  spawnPoint(): { spawn: string; s: { x: number; y: number } } {
    const town = this.town;
    const spawn = [town.spec.voice?.spawn, 'square', ...town.publicLocs()].find((id) => id && town.locRegion(id) === 'town' && town.findLocation(id)?.spots?.length) || 'square';
    const spots = town.findLocation(spawn)?.spots || [];
    const s = spots.length ? spots[Math.floor(this.town.rng() * spots.length)]! : town.locCenter(spawn) || town.world.gate;
    return { spawn, s };
  }

  /** 服务器强制改了位置（被打倒、击退、闪避、换地图）：客户端据此对齐，之前的上报作废 */
  forced(v: Avatar) { v.pv = (v.pv || 0) + 1; }

  /**
   * 低延迟移动：客户端上报自己的位置，服务器校验——不能比走路快（留余量）、不能穿过走不通的格子、不能跨地图（只能经路口）。
   * 通过就采用；不通过就停在上一个合法的位置，让客户端回弹；一分钟内被拒绝太多次，退回由服务器决定位置
   */
  /** 正在做的生活动作（前端的姿势名；空串 = 做完了）：随位置上报或单独发来（可以带上朝向），快照里转发几秒给别的玩家 */
  setAct(uid: string, act: unknown, dir?: unknown) {
    const v = this.mine(uid);
    if (!v) return;
    v.act = typeof act === 'string' && ACT_RE.test(act) ? { id: act, until: this.now() + ACT_MS } : undefined;
    if (v.act && !v.moving && (dir === 'up' || dir === 'down' || dir === 'left' || dir === 'right')) v.dir = dir; // 转身面对采集点 / 工作台
  }

  report(uid: string, r: PosReport): PosResult {
    const town = this.town;
    const v = this.mine(uid);
    if (!v) throw err(404, '你还没有在小镇里现身');
    const now = this.now();
    v.seen = now;
    if (r.act !== undefined) this.setAct(uid, r.act);
    const seq = Number.isInteger(Number(r.seq)) ? Number(r.seq) : undefined;
    const back = (reason: string, strike = false, stale = false): PosResult => {
      if (strike) {
        v.strikes = [...(v.strikes || []).filter((t) => now - t < 60_000), now];
        if (v.strikes.length > STRIKE_MAX) v.serverMove = true;
      }
      return { ok: false, reason, x: v.x, y: v.y, region: v.region, pv: v.pv || 0, ...(seq != null ? { seq } : {}), ...(stale ? { stale: true } : {}), ...(v.serverMove ? { fallback: true } : {}) };
    };
    if (v.serverMove) return back('由服务器决定位置');
    if ((v.downUntil || 0) > now) return back('倒下了');
    if (Number(r.pv ?? 0) !== (v.pv || 0)) return back('位置已被服务器改过', false, true);
    const x = Number(r.x), y = Number(r.y);
    const dt = Math.min(1, Math.max(0.05, (now - (v.reportAt || now - 1000)) / 1000));
    const links = town.regionLinks().filter((l) => l.from === (v.region || 'town') && town.regionOpen(l.to));
    // 客户端预判自己走过了路口（docs/design/realtime.md §4，过图不等一个往返）：校验路口确实存在、
    // 服务器认可的位置就在路口边上、上报的位置就在对面的落点边上，然后换图
    if (r.via && typeof r.via === 'object') {
      const to = String((r.via as { to?: unknown }).to || '');
      const reach = SPEED * dt * SPEED_SLACK + 1.5;
      const l = links.find((k) => k.to === to && Math.hypot(k.a.x - v.x, k.a.y - v.y) <= reach && Number.isFinite(x) && Number.isFinite(y) && Math.hypot(k.b.x - x, k.b.y - y) <= 1.5);
      if (!l || this.landed(v)) return back('过不了这个路口', true);
      const tw = town.worldOf(to);
      if (!tw.walk[Math.round(y) * tw.W + Math.round(x)]) return back('过不了这个路口', true);
      v.reportAt = now;
      this.cross(v, l.to, x, y, l.b);
      return { ok: true, pv: v.pv || 0, region: v.region, x: v.x, y: v.y, ...(seq != null ? { seq } : {}) };
    }
    const w = town.worldOf(v.region);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > w.W - 1 || y > w.H - 1) return back('越界', true);
    const d = Math.hypot(x - v.x, y - v.y);
    if (d > SPEED * dt * SPEED_SLACK + 0.3) return back('太快了', true);
    // 举着反击（或被定身）时站在原地
    if (d > 0.05 && town.avatarRooted?.(v)) return back('站定了，走不动');
    // 沿途每 1/4 格检查一次：不能穿过走不通的格子
    const steps = Math.ceil(d * 4);
    for (let i = 1; i <= steps; i++) {
      const cx = Math.round(v.x + ((x - v.x) * i) / steps), cy = Math.round(v.y + ((y - v.y) * i) / steps);
      if (!w.walk[cy * w.W + cx]) return back('走不过去', true);
    }
    const moved = d > 0.01;
    const ox = v.x, oy = v.y;
    if (moved) {
      const dx = x - v.x, dy = y - v.y;
      v.dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
    }
    if (['up', 'down', 'left', 'right'].includes(r.dir as string)) v.dir = r.dir as Avatar['dir'];
    Object.assign(v, { x, y, moving: moved, reportAt: now, movedAt: now, path: [], hop: null, target: null, locId: null });
    // 兜底（客户端没有预判时）：走到路口就换图——只在离开落点之后、而且是朝着路口走的时候
    if (moved && !this.landed(v)) {
      const link = links.find((l) => Math.hypot(l.a.x - x, l.a.y - y) <= 1 && Math.hypot(l.a.x - x, l.a.y - y) < Math.hypot(l.a.x - ox, l.a.y - oy));
      if (link) {
        this.cross(v, link.to, link.b.x, link.b.y, link.b);
        return back('换了地图');
      }
    }
    return { ok: true, ...(seq != null ? { seq } : {}) };
  }

  /** 还在换图后的落点附近（离开 1.5 格之前不触发路口）；离开了就清掉 */
  landed(v: Avatar): boolean {
    const l = v.landing;
    if (!l) return false;
    if (l.region === v.region && Math.hypot(l.x - v.x, l.y - v.y) < LANDING_R) return true;
    v.landing = null;
    return false;
  }

  /** 换到另一张地图：位置、落点保护、版本号加一 */
  cross(v: Avatar, to: string, x: number, y: number, landing: { x: number; y: number }) {
    Object.assign(v, { region: to, x, y, moving: false, path: [], hop: null, landing: { x: landing.x, y: landing.y, region: to } });
    this.forced(v);
  }

  /** 战斗中被打倒：在最近的回复点醒来（世界有回复点时，冒险 §3.9；否则回到出生点），缓几秒，血量回满 */
  knockout(v: Avatar, opts: { at?: string; ms?: number } = {}) {
    const town = this.town;
    // 生活世界：在诊所醒来（life/fight.ts 的 faint 传进来地点和躺多久）
    const rest = opts.at || town.nearestRest?.({ x: v.x, y: v.y, region: v.region });
    const loc = rest && town.findLocation(rest);
    const at = loc ? (loc.spots[0] || town.locCenter(rest!)) : null;
    const { spawn, s } = at ? { spawn: rest!, s: at } : this.spawnPoint();
    this.forced(v);
    Object.assign(v, { region: at ? town.locRegion(rest!) : 'town', x: s.x, y: s.y, path: [], hop: null, target: null, locId: spawn, moving: false, hp: this.maxHp(v), downUntil: this.now() + (opts.ms ?? DOWN_MS) });
    if (at) town.emit('adv', { type: 'revive', unit: { kind: 'avatar', id: v.id }, name: v.name, at: rest, atName: town.locName(rest!) });
    town.emit('avatars');
  }

  /** 化身的生命上限：和居民同一个算法（只算成长，化身没有背包） */
  maxHp(v: Avatar): number { return this.town.avatarMaxHp ? this.town.avatarMaxHp(v) : 100; }

  move(uid: string, locId: string) {
    const town = this.town;
    const v = this.mine(uid);
    if (!v) throw err(404, '你还没有在小镇里现身');
    if (this.now() - (v.movedLocAt || 0) < MOVE_CD_MS) throw err(429, '慢一点，刚刚才动身');
    locId = String(locId || '');
    if (!town.publicLocs().includes(locId)) throw err(400, '只能去开放的公共地点');
    v.movedAt = v.movedLocAt = v.seen = this.now();
    v.reportAt = 0; // 快速前往由服务器寻路，客户端跟着服务器的位置走，到了再接着上报
    this.walk(v, locId);
    return v;
  }

  /** 游戏模式：走到当前区域里任意一个可以走到的格子 */
  goto(uid: string, x: number, y: number) {
    const town = this.town;
    const v = this.mine(uid);
    if (!v) throw err(404, '你还没有在小镇里现身');
    if (this.now() - v.movedAt < GOTO_CD_MS) throw err(429, '慢一点');
    if ((v.downUntil || 0) > this.now()) throw err(409, '你倒下了，缓一缓');
    const w = town.worldOf(v.region);
    x = Math.round(Number(x)); y = Math.round(Number(y));
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= w.W || y >= w.H || !w.walk[y * w.W + x]) throw err(400, '那里走不过去');
    const path = findPath(w, Math.round(v.x), Math.round(v.y), x, y);
    if (!path) throw err(400, '那里走不过去');
    v.movedAt = v.seen = this.now();
    Object.assign(v, { path, hop: null, target: null, locId: null, reportAt: 0 });
    return v;
  }

  walk(v: Avatar, locId: string) {
    const town = this.town;
    const here = town.worldOf(v.region);
    const to = town.locRegion(locId);
    v.locId = null;
    if (to !== v.region) {
      const step = town.routeStep(v.region || 'town', to, v);
      if (!step) return;
      v.hop = { to: step.to, locId, arrive: step.b };
      v.path = findPath(here, Math.round(v.x), Math.round(v.y), step.a.x, step.a.y) || [];
      return;
    }
    const loc = town.findLocation(locId)!;
    const s = (loc.spots?.length ? loc.spots[Math.floor(this.town.rng() * loc.spots.length)] : town.locCenter(locId))!;
    v.path = findPath(here, Math.round(v.x), Math.round(v.y), s.x, s.y) || [{ x: s.x, y: s.y }];
    v.target = locId;
  }

  leave(uid: string) {
    const v = this.mine(uid);
    if (!v) return false;
    this.remove(v, true);
    return true;
  }

  remove(v: Avatar, say: boolean) {
    this.list = this.list.filter((x) => x !== v);
    if (say) this.town.log('avatar', `👋 旅人「${v.name}」离开了小镇`, {});
    this.town.emit('avatars');
  }

  touch(uid: string) { const v = this.mine(uid); if (v) v.seen = this.now(); return v; }

  /** dtReal：真实秒数 */
  tick(dtReal: number) {
    const now = this.now();
    for (const v of [...this.list]) {
      if (now - v.seen > IDLE_MS) { this.remove(v, true); continue; }
      const max = this.maxHp(v);
      if ((v.hp ?? max) < max && !this.town.engaged?.('avatar', v.id)) v.hp = Math.min(max, (v.hp ?? max) + REGEN * (max / 100) * dtReal);
      if ((v.downUntil || 0) > now) continue;
      // 客户端上报位置的化身：一段时间没有新上报就算停下了
      if (v.reportAt && !v.path.length) { if (now - v.reportAt > 300) v.moving = false; continue; }
      let dist = SPEED * dtReal;
      v.moving = v.path.length > 0;
      while (dist > 0 && v.path.length) {
        const n = v.path[0];
        const dx = n.x - v.x, dy = n.y - v.y, d = Math.hypot(dx, dy);
        if (Math.abs(dx) > Math.abs(dy)) v.dir = dx > 0 ? 'right' : 'left'; else if (d > 0.001) v.dir = dy > 0 ? 'down' : 'up';
        if (d <= dist) { v.x = n.x; v.y = n.y; v.path.shift(); dist -= d; } else { v.x += (dx / d) * dist; v.y += (dy / d) * dist; dist = 0; }
      }
      if (v.moving && !v.path.length) this.arrived(v);
    }
  }

  arrived(v: Avatar) {
    const town = this.town;
    v.moving = false;
    if (v.hop) {
      const { to, locId, arrive } = v.hop;
      v.hop = null;
      if (!town.regionOpen(to)) return;
      const g = arrive || town.worldOf(to).gate;
      Object.assign(v, { region: to, x: g.x, y: g.y, landing: { x: g.x, y: g.y, region: to } });
      this.forced(v);
      this.walk(v, locId);
      return;
    }
    v.locId = v.target || null;
    town.hooks?.emit('avatar.arrive', { avatar: v });
    // 认识的居民会打招呼（不调用模型）
    for (const a of town.agents) {
      if (a.kind === 'creature' || a.status !== 'acting' || a.convoId || a.bubble || !this.near(a, 4).includes(v)) continue;
      const known = Boolean(a.travellers?.[v.uid]) || (a.visitorChats?.[v.uid] || []).length > 0;
      if (!known && this.town.rng() > 0.3) continue;
      town.say(a, known ? `又见面了，${v.name}！` : `你好呀，${v.name}，第一次来吗？`, 4000, 'say');
      break;
    }
  }

  /** 居民身边的访客化身（同一区域、户外、6 格内） */
  near(a: LiveAgent, r = 6) {
    if (a.inside) return [];
    return this.list.filter((v) => v.region === (a.region || 'town') && Math.hypot(v.x - a.x, v.y - a.y) < r);
  }

  view() {
    const now = this.now();
    const g = Boolean(this.town.spec.growth);
    return this.list.map((v) => ({ id: v.id, name: v.name, color: v.color, look: v.look, x: +v.x.toFixed(2), y: +v.y.toFixed(2), dir: v.dir, moving: v.moving, region: v.region,
      ...((v.hp ?? this.maxHp(v)) < this.maxHp(v) ? { hp: Math.round(v.hp!) } : {}), ...((v.downUntil || 0) > now ? { down: true } : {}),
      // 成长（冒险 §3.9）：等级、经验、生命上限、技能栏
      ...(g ? (() => { const xp = this.town.avatarXp(v)!; return { level: xp.level, exp: xp.exp, next: expToNext(this.town.spec.growth, xp.level), maxHp: this.maxHp(v), kit: this.town.avatarKitOf(v) }; })() : {}),
      ...(v.pv ? { pv: v.pv } : {}), ...(v.serverMove ? { serverMove: true } : {}), ...(v.act && v.act.until > now ? { act: v.act.id } : {}),
      // 接下来要走的几格与终点：前端据此预览路线、平滑插值
      ...(v.path.length ? { next: v.path.slice(0, 3), to: v.path[v.path.length - 1] } : {}) }));
  }
}
