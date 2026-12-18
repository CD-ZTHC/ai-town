// 玩家当面交易（协议见 /workspace/mmo-trade-protocol-draft.md，已与绘町约定）：
// 会话只放内存（不进存档）；确认前不预扣，双方都确认时在克隆的行囊上做一次原子转移，成功后才整体换进去。
import * as R from './rules.ts';
import type { Profile, Stack } from './rules.ts';
import type { LifeSystem } from './index.ts';
import { LifeError } from './errors.ts';

export const TRADE_RANGE = 3; // 两人最远隔几格
export const TRADE_TIMEOUT_MS = 60_000; // 无动作多久自动取消
export const TRADE_OFFLINE_MS = 8_000; // 断线多久算掉线（SSE 自动重连是 3 秒）
export const TRADE_MAX_STACKS = 12; // 一方最多放几种（物品+品质）

export type TradeState = 'invited' | 'open' | 'locked' | 'done' | 'cancelled';
export type TradeReason = 'timeout' | 'distance' | 'offline' | 'combat' | 'faint' | 'cancel' | 'declined' | 'reconcile';
export type Role = 'host' | 'guest';
export interface OfferItem { item: string; tier: number; n: number }
export interface Offer { coin: number; items: OfferItem[] }
const emptyOffer = (): Offer => ({ coin: 0, items: [] });

interface Party { uid: string; avatarId: string; name: string; offer: Offer; ready: boolean; offlineAt: number | null }
export interface Session {
  id: string; state: TradeState; region: string; host: Party; guest: Party;
  expireAt: number; reason: TradeReason | null;
  result?: { host: { gave: Offer; got: Offer }; guest: { gave: Offer; got: Offer } };
}

const fail = (msg: string, status = 400): never => { throw new LifeError(msg, status); };
const REASON_TEXT: Record<TradeReason, string> = { timeout: '太久没有动静', distance: '走得太远了', offline: '对方掉线了', combat: '有人进入了战斗', faint: '有人倒下了', cancel: '已取消', declined: '对方谢绝了', reconcile: '东西对不上了' };

/** 合并同一个 item+tier 的多条；丢掉 n 为 0 的条目；顺序按首次出现 */
export function mergeItems(list: OfferItem[]): OfferItem[] {
  const out: OfferItem[] = [];
  for (const x of list) {
    const hit = out.find((y) => y.item === x.item && y.tier === x.tier);
    if (hit) hit.n += x.n; else out.push({ ...x });
  }
  return out.filter((x) => x.n > 0);
}

export class TradeSystem {
  life: LifeSystem;
  private sessions = new Map<string, Session>();
  private seq = 0;
  constructor(life: LifeSystem) { this.life = life; }
  private get town() { return this.life.town; }
  private now(): number { return this.life.now(); }

  // ---------- 查询 ----------
  of(uid: string): Session | null {
    for (const s of this.sessions.values()) if (s.host.uid === uid || s.guest.uid === uid) return s;
    return null;
  }
  private roleOf(s: Session, uid: string): Role | null { return s.host.uid === uid ? 'host' : s.guest.uid === uid ? 'guest' : null; }
  private get(uid: string, id: string): { s: Session; role: Role } {
    const s = this.sessions.get(String(id || ''));
    const role = s ? this.roleOf(s, uid) : null;
    if (!s || !role) return fail('没有这场交易', 404);
    return { s, role };
  }

  /** 给某一方看的快照（不含 uid；you 标明接收者是哪一方） */
  snapshot(s: Session, uid: string): Record<string, unknown> {
    const you = this.roleOf(s, uid)!, them: Role = you === 'host' ? 'guest' : 'host';
    const pub = (p: Party) => ({ avatarId: p.avatarId, name: p.name });
    const copy = (o: Offer): Offer => ({ coin: o.coin, items: o.items.map((x) => ({ ...x })) });
    return {
      id: s.id, state: s.state, region: s.region, you,
      host: pub(s.host), guest: pub(s.guest),
      offers: { host: copy(s.host.offer), guest: copy(s.guest.offer) },
      ready: { host: s.host.ready, guest: s.guest.ready },
      myOffer: copy(s[you].offer), theirOffer: copy(s[them].offer), myReady: s[you].ready, theirReady: s[them].ready,
      expireAt: s.expireAt, reason: s.reason,
      ...(s.result ? { result: s.result[you] } : {}),
    };
  }
  view(uid: string): Record<string, unknown> | null { const s = this.of(uid); return s ? this.snapshot(s, uid) : null; }

  // ---------- 推送 ----------
  private push(s: Session, why: string): void {
    for (const p of [s.host, s.guest]) this.town.emit('trade', { uid: p.uid, trade: this.snapshot(s, p.uid), reason: why });
  }
  private touch(s: Session): void { s.expireAt = this.now() + TRADE_TIMEOUT_MS; }
  private end(s: Session, state: 'done' | 'cancelled', reason: TradeReason | null, why: string): void {
    s.state = state; s.reason = reason;
    s.host.ready = s.guest.ready = state === 'done';
    this.sessions.delete(s.id);
    this.push(s, why);
    if (state === 'cancelled' && reason && !['cancel', 'declined'].includes(reason)) this.town.log?.('life', `🤝 交易取消：${REASON_TEXT[reason]}`, {});
  }

  // ---------- 规则检查 ----------
  private avatarOf(uid: string) { return this.town.avatars.mine(uid); }
  private busy(uid: string, v: { id: string; downUntil?: number }): string | null {
    if (this.of(uid)) return '已经在一场交易里了';
    if ((v.downUntil || 0) > this.now()) return '倒下了，缓一缓';
    if (this.town.engaged?.('avatar', v.id)) return '正在战斗';
    return null;
  }
  private near(a: { x: number; y: number; region?: string }, b: { x: number; y: number; region?: string }): boolean {
    return (a.region || 'town') === (b.region || 'town') && Math.hypot(a.x - b.x, a.y - b.y) <= TRADE_RANGE;
  }

  // ---------- 操作 ----------
  invite(uid: string, to: string) {
    const me = this.avatarOf(uid) || fail('先以渡客的身份走进小镇', 409);
    const target = this.town.avatars.list.find((v) => v.id === String(to || ''));
    if (!target) return fail('找不到这位渡客', 400);
    if (target.uid === uid) return fail('不能和自己交易', 400);
    if (!this.near(me, target)) return fail('离得太远了，走近一点再邀请', 409);
    const m = this.busy(uid, me); if (m) return fail(m, 409);
    const t = this.busy(target.uid, target); if (t) return fail(`${target.name}${t === '已经在一场交易里了' ? '正在交易' : t}`, 409);
    const mk = (v: typeof me): Party => ({ uid: v.uid, avatarId: v.id, name: v.name, offer: emptyOffer(), ready: false, offlineAt: null });
    const s: Session = { id: `t${++this.seq}`, state: 'invited', region: me.region || 'town', host: mk(me), guest: mk(target), expireAt: 0, reason: null };
    this.touch(s);
    this.sessions.set(s.id, s);
    this.push(s, 'invite');
    return this.ok(uid, s);
  }

  accept(uid: string, id: string) {
    const { s, role } = this.get(uid, id);
    if (role !== 'guest') return fail('只有被邀请的人能接受', 403);
    if (s.state !== 'invited') return fail('这场交易已经开始或结束了', 409);
    s.state = 'open'; this.touch(s);
    this.push(s, 'accept');
    return this.ok(uid, s);
  }

  decline(uid: string, id: string) {
    const { s, role } = this.get(uid, id);
    if (role !== 'guest') return fail('只有被邀请的人能谢绝', 403);
    if (s.state !== 'invited') return fail('这场交易已经开始或结束了', 409);
    this.end(s, 'cancelled', 'declined', 'declined');
    return this.ok(uid, s);
  }

  cancel(uid: string, id: string) {
    const { s } = this.get(uid, id);
    this.end(s, 'cancelled', 'cancel', 'cancel');
    return this.ok(uid, s);
  }

  /** 改自己的提案：铜钱 + 物品（同一 item+tier 的多条合并）；双方的确认都清掉 */
  offer(uid: string, id: string, coin: unknown, items: unknown) {
    const { s, role } = this.get(uid, id);
    if (s.state !== 'open') return fail('交易还没开始，或已经结束', 409);
    const spec = this.life.spec!;
    // 严格类型：只认数字（不把字符串、布尔、对象悄悄转成数字）；不填当作 0
    const c = coin == null ? 0 : coin;
    if (typeof c !== 'number' || !Number.isFinite(c) || !Number.isInteger(c) || c < 0) return fail(`${this.life.spec!.world.coin}要填大于等于 0 的整数`, 400);
    if (!Array.isArray(items ?? [])) return fail('物品列表格式不对', 400);
    const raw: OfferItem[] = [];
    for (const x of (items ?? []) as Array<Record<string, unknown>>) {
      if (!x || typeof x !== 'object') return fail('物品列表格式不对', 400);
      const item = x.item, tier = x.tier === undefined ? 0 : x.tier, n = x.n === undefined ? 1 : x.n;
      if (typeof item !== 'string' || !item) return fail(`没有这种东西：${typeof item === 'string' ? item : ''}`, 400);
      if (!spec.items[item]) return fail(`没有这种东西：${item}`, 400);
      if (typeof tier !== 'number' || !Number.isFinite(tier) || !Number.isInteger(tier) || tier < 0 || tier > 3) return fail('品质不对', 400);
      if (typeof n !== 'number' || !Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > R.STACK_MAX) return fail('数量不对', 400);
      raw.push({ item, tier, n });
    }
    const merged = mergeItems(raw);
    if (merged.length > TRADE_MAX_STACKS) return fail(`一次最多放 ${TRADE_MAX_STACKS} 种`, 400);
    const p = this.life.profile(uid);
    if (c > p.coin) return fail(`铜钱不够（只有 ${p.coin}）`, 409);
    for (const x of merged) {
      const have = p.bag.filter((b) => b.item === x.item && b.tier === x.tier).reduce((n, b) => n + b.n, 0);
      if (have < x.n) return fail(`行囊里没有那么多${this.life.itemName(x.item, x.tier)}`, 409);
    }
    s[role].offer = { coin: c, items: merged };
    s.host.ready = s.guest.ready = false;
    this.touch(s);
    this.push(s, 'offer');
    return this.ok(uid, s);
  }

  /** 确认 / 取消确认；双方都确认就立刻结算 */
  ready(uid: string, id: string, ready: unknown) {
    const { s, role } = this.get(uid, id);
    if (s.state !== 'open') return fail('交易还没开始，或已经结束', 409);
    if (typeof ready !== 'boolean') return fail('确认只能填 true 或 false', 400);
    s[role].ready = ready;
    this.touch(s);
    if (!(s.host.ready && s.guest.ready)) { this.push(s, 'ready'); return this.ok(uid, s); }
    s.state = 'locked';
    const err = this.settle(s);
    if (err) { this.end(s, 'cancelled', 'reconcile', 'reconcile'); return fail(`交易没能完成：${err}（已取消）`, 409); }
    this.end(s, 'done', null, 'done');
    return this.ok(uid, s);
  }

  /** 原子转移：在克隆的行囊上先扣后加，全部成功才整体换进去；返回失败原因（成功为 null） */
  private settle(s: Session): string | null {
    const ha = this.avatarOf(s.host.uid), ga = this.avatarOf(s.guest.uid);
    if (!ha || !ga) return '有人不在了';
    if (!this.near(ha, ga)) return '两个人离得太远了';
    const hp = this.life.profile(s.host.uid), gp = this.life.profile(s.guest.uid);
    const hOff = s.host.offer, gOff = s.guest.offer;
    if (hOff.coin > hp.coin || gOff.coin > gp.coin) return '铜钱不够了';
    const hb: Stack[] = structuredClone(hp.bag), gb: Stack[] = structuredClone(gp.bag);
    for (const [bag, off] of [[hb, hOff], [gb, gOff]] as const) for (const x of off.items) if (!R.takeItem(bag, x.item, x.n, { tier: x.tier })) return '行囊里的东西不够了';
    for (const x of hOff.items) if (!R.addItem(gb, x.item, x.tier, x.n)) return `${s.guest.name}的行囊放不下`;
    for (const x of gOff.items) if (!R.addItem(hb, x.item, x.tier, x.n)) return `${s.host.name}的行囊放不下`;
    // 全部成功：一次性换进去
    hp.bag = hb; gp.bag = gb;
    hp.coin += gOff.coin - hOff.coin; gp.coin += hOff.coin - gOff.coin;
    s.result = { host: { gave: structuredClone(hOff), got: structuredClone(gOff) }, guest: { gave: structuredClone(gOff), got: structuredClone(hOff) } };
    this.life.rev++;
    this.town.log?.('life', `🤝 渡客「${s.host.name}」和「${s.guest.name}」完成了一次当面交易`, {});
    return null;
  }

  // ---------- 自动取消（游戏循环里每帧调用） ----------
  tick(): void {
    if (!this.sessions.size) return;
    const now = this.now();
    for (const s of [...this.sessions.values()]) {
      if (s.state === 'done' || s.state === 'cancelled' || s.state === 'locked') continue;
      const ha = this.avatarOf(s.host.uid), ga = this.avatarOf(s.guest.uid);
      // 掉线：化身不在了，或者（有连接信息时）一直没有连接超过宽限
      let off = !ha || !ga;
      if (!off && this.town.isViewerOnline) {
        for (const p of [s.host, s.guest]) {
          if (this.town.isViewerOnline(p.uid)) { p.offlineAt = null; continue; }
          p.offlineAt ??= now;
          if (now - p.offlineAt >= TRADE_OFFLINE_MS) off = true;
        }
      }
      if (off) { this.end(s, 'cancelled', 'offline', 'offline'); continue; }
      if (((ha!.downUntil || 0) > now) || ((ga!.downUntil || 0) > now)) { this.end(s, 'cancelled', 'faint', 'faint'); continue; }
      if (this.town.engaged?.('avatar', ha!.id) || this.town.engaged?.('avatar', ga!.id)) { this.end(s, 'cancelled', 'combat', 'combat'); continue; }
      if (!this.near(ha!, ga!)) { this.end(s, 'cancelled', 'distance', 'distance'); continue; }
      if (now >= s.expireAt) this.end(s, 'cancelled', 'timeout', 'timeout');
    }
  }

  private ok(uid: string, s: Session) {
    const p: Profile = this.life.profile(uid);
    return { ok: true, trade: this.snapshot(s, uid), me: this.life.view(p) };
  }
}
