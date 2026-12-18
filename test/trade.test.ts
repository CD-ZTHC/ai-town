// 玩家当面交易（协议 /workspace/mmo-trade-protocol-draft.md，已与绘町约定）：邀请 → 接受 → 提案 → 双方确认 → 原子成交；
// 各种自动取消；快照按接收方生成（you / myOffer / result）；只发给双方的 trade 事件
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Town as TownT } from '../server/sim.ts';

const { SETTINGS } = await import('../server/settings/schema.ts');
for (const k of Object.keys(SETTINGS)) delete process.env[k];
const { Town } = await import('../server/sim.ts');
const { loadPack } = await import('../server/worlds/pack.ts');
const { WorldHost } = await import('../server/worlds/host.ts');
const { createApp } = await import('../server/http/app.ts');
const T = await import('../server/life/trade.ts');
const { LifeError } = await import('../server/life/errors.ts');

const JC = loadPack(path.resolve('worlds/jingchuan'));
let clock = 5_000_000;
function scene() {
  const town = new Town({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'town-trade-')), worldId: 'jingchuan', pack: JC, instantTalk: true, mods: [], seed: 4, now: () => clock });
  const a = town.avatars.join('ua', '1.1.1.1', { name: '阿甲' }), b = town.avatars.join('ub', '1.1.1.2', { name: '阿乙' });
  const s = town.findLocation('hearth_plaza')!.spots?.[0] || town.locCenter('hearth_plaza')!;
  Object.assign(a, { x: s.x, y: s.y, region: 'town', path: [] });
  Object.assign(b, { x: s.x + 1, y: s.y, region: 'town', path: [] });
  const L = town.life!, pa = L.profile('ua', '阿甲'), pb = L.profile('ub', '阿乙');
  pa.coin = 100; pb.coin = 50; pa.bag = [{ item: 'herb', tier: 1, n: 3 }, { item: 'herb', tier: 2, n: 2 }]; pb.bag = [{ item: 'wood', tier: 1, n: 4 }];
  const events: Array<{ uid: string; trade: Record<string, any>; reason: string }> = [];
  town.on('trade', (m) => events.push(m));
  return { town, L, a, b, pa, pb, events, tr: L.trade };
}
const err = (fn: () => unknown, status: number, re?: RegExp) => assert.throws(fn, (e: Error & { status?: number }) => e instanceof LifeError && e.status === status && (!re || re.test(e.message)));
function openTrade(S: ReturnType<typeof scene>) {
  const inv = S.tr.invite('ua', S.b.id);
  const id = (inv.trade as { id: string }).id;
  S.tr.accept('ub', id);
  return id;
}

test('邀请 → 接受：状态 invited → open，快照按接收方标明 you，不暴露 uid', () => {
  const S = scene();
  const inv = S.tr.invite('ua', S.b.id) as { trade: Record<string, any>; me: unknown };
  assert.equal(inv.trade.state, 'invited');
  assert.equal(inv.trade.you, 'host');
  assert.ok(inv.me && (inv.me as { coin: number }).coin === 100, '成功响应的 me 是 life.view');
  assert.equal(inv.trade.host.avatarId, S.a.id);
  assert.equal(inv.trade.guest.avatarId, S.b.id);
  assert.ok(!JSON.stringify(inv.trade).includes('"ua"') && !JSON.stringify(inv.trade).includes('"ub"'), '快照里没有 uid');
  const theirs = S.events.filter((e) => e.uid === 'ub').at(-1)!;
  assert.equal(theirs.reason, 'invite');
  assert.equal(theirs.trade.you, 'guest');
  err(() => S.tr.accept('ua', inv.trade.id), 403, /被邀请/);
  const acc = S.tr.accept('ub', inv.trade.id) as { trade: Record<string, any> };
  assert.equal(acc.trade.state, 'open');
  assert.equal(acc.trade.you, 'guest');
  assert.deepEqual(S.tr.view('ua')!.state, 'open');
});

test('邀请的错误：自己、找不到、太远、对方忙', () => {
  const S = scene();
  err(() => S.tr.invite('ua', S.a.id), 400, /自己/);
  err(() => S.tr.invite('ua', 'nobody'), 400, /找不到/);
  err(() => S.tr.invite('nobody', S.b.id), 409);
  S.b.x += 10;
  err(() => S.tr.invite('ua', S.b.id), 409, /太远/);
  S.b.x -= 10;
  S.tr.invite('ua', S.b.id);
  err(() => S.tr.invite('ua', S.b.id), 409, /已经在一场交易/);
  const c = S.town.avatars.join('uc', '1.1.1.3', { name: '阿丙' });
  Object.assign(c, { x: S.a.x, y: S.a.y + 1, region: 'town', path: [] });
  err(() => S.tr.invite('uc', S.b.id), 409, /正在交易/);
});

test('提案：同一 item+tier 的多条合并；不同品质分成多条；改提案会清掉双方的确认', () => {
  const S = scene();
  const id = openTrade(S);
  const r = S.tr.offer('ua', id, 10, [{ item: 'herb', tier: 1, n: 1 }, { item: 'herb', tier: 1, n: 2 }, { item: 'herb', tier: 2, n: 1 }]) as { trade: Record<string, any> };
  assert.deepEqual(r.trade.myOffer.items, [{ item: 'herb', tier: 1, n: 3 }, { item: 'herb', tier: 2, n: 1 }]);
  assert.equal(r.trade.myOffer.coin, 10);
  S.tr.ready('ua', id, true);
  S.tr.ready('ub', id, false);
  assert.equal(S.tr.view('ua')!.myReady, true);
  S.tr.offer('ub', id, 5, []);
  const v = S.tr.view('ua')!;
  assert.equal(v.myReady, false);
  assert.equal(v.theirReady, false);
  assert.deepEqual(v.theirOffer, { coin: 5, items: [] });
  const w = S.tr.view('ub')!;
  assert.equal(w.you, 'guest');
  assert.deepEqual(w.theirOffer, v.myOffer, '两边看到的是同一份提案，只是视角不同');
});

test('提案校验：铜钱或物品不够、品质数量不对、种类太多', () => {
  const S = scene();
  const id = openTrade(S);
  err(() => S.tr.offer('ua', id, 101, []), 409, /铜钱不够/);
  err(() => S.tr.offer('ua', id, 0, [{ item: 'herb', tier: 1, n: 4 }]), 409, /没有那么多/);
  err(() => S.tr.offer('ua', id, 0, [{ item: 'herb', tier: 3, n: 1 }]), 409, /没有那么多/);
  err(() => S.tr.offer('ua', id, 0, [{ item: 'nope', tier: 1, n: 1 }]), 400);
  err(() => S.tr.offer('ua', id, -1, []), 400);
  err(() => S.tr.offer('ua', id, 1.5, []), 400);
  err(() => S.tr.offer('ua', id, 0, [{ item: 'herb', tier: 9, n: 1 }]), 400);
  err(() => S.tr.offer('ua', id, 0, [{ item: 'herb', tier: 1, n: 0 }]), 400);
  err(() => S.tr.offer('ua', 't999', 0, []), 404);
});

test('双方确认：确认前不预扣，确认后原子成交；result 按接收方各自给出 gave / got', () => {
  const S = scene();
  const id = openTrade(S);
  S.tr.offer('ua', id, 20, [{ item: 'herb', tier: 1, n: 2 }]);
  S.tr.offer('ub', id, 0, [{ item: 'wood', tier: 1, n: 4 }]);
  assert.equal(S.pa.coin, 100, '确认前不预扣');
  assert.equal(S.pb.bag.length, 1);
  S.tr.ready('ub', id, true);
  const done = S.tr.ready('ua', id, true) as { trade: Record<string, any>; me: { coin: number } };
  assert.equal(done.trade.state, 'done');
  assert.equal(done.trade.you, 'host');
  assert.deepEqual(done.trade.result.gave, { coin: 20, items: [{ item: 'herb', tier: 1, n: 2 }] });
  assert.deepEqual(done.trade.result.got, { coin: 0, items: [{ item: 'wood', tier: 1, n: 4 }] });
  assert.equal(done.me.coin, 80, '成功响应的 me 是最新的 life.view');
  const guestLast = S.events.filter((e) => e.uid === 'ub').at(-1)!;
  assert.equal(guestLast.reason, 'done');
  assert.equal(guestLast.trade.you, 'guest');
  assert.deepEqual(guestLast.trade.result.gave, { coin: 0, items: [{ item: 'wood', tier: 1, n: 4 }] }, '对方视角的 gave 就是我方的 got');
  assert.deepEqual(guestLast.trade.result.got, { coin: 20, items: [{ item: 'herb', tier: 1, n: 2 }] });
  // 账目
  assert.equal(S.pa.coin, 80); assert.equal(S.pb.coin, 70);
  const count = (p: typeof S.pa, item: string, tier: number) => p.bag.filter((x) => x.item === item && x.tier === tier).reduce((n, x) => n + x.n, 0);
  assert.equal(count(S.pa, 'herb', 1), 1); assert.equal(count(S.pa, 'wood', 1), 4);
  assert.equal(count(S.pb, 'herb', 1), 2); assert.equal(count(S.pb, 'wood', 1), 0);
  assert.equal(S.tr.view('ua'), null, '会话结束后没有了');
});

test('成交时发现不够：整单取消（reconcile），双方的行囊和铜钱一点没动', () => {
  const S = scene();
  const id = openTrade(S);
  S.tr.offer('ua', id, 90, [{ item: 'herb', tier: 2, n: 2 }]);
  S.tr.offer('ub', id, 10, [{ item: 'wood', tier: 1, n: 4 }]);
  S.tr.ready('ua', id, true);
  S.pa.coin = 50; // 确认之后花掉了铜钱（确认前不预扣，所以能花）
  const before = JSON.stringify([S.pa, S.pb]);
  err(() => S.tr.ready('ub', id, true), 409, /已取消/);
  assert.equal(JSON.stringify([S.pa, S.pb]), before, '账目没动');
  assert.equal(S.events.filter((e) => e.uid === 'ua').at(-1)!.trade.reason, 'reconcile');
  assert.equal(S.tr.view('ua'), null);
});

test('成交时对方行囊放不下：整单取消，不会出现一边扣了一边没加', () => {
  const S = scene();
  const id = openTrade(S);
  S.pb.bag = Array.from({ length: 40 }, (_, i) => ({ item: 'wood', tier: i % 4, n: 99 })).slice(0, 4).concat(Array.from({ length: 36 }, () => ({ item: 'stone', tier: 0, n: 1 })));
  S.tr.offer('ua', id, 0, [{ item: 'herb', tier: 1, n: 1 }]);
  S.tr.ready('ua', id, true);
  const before = JSON.stringify([S.pa, S.pb]);
  err(() => S.tr.ready('ub', id, true), 409, /放不下/);
  assert.equal(JSON.stringify([S.pa, S.pb]), before);
});

test('取消 / 谢绝：原因 cancel / declined；对方收到 trade 事件', () => {
  const S = scene();
  let id = (S.tr.invite('ua', S.b.id).trade as { id: string }).id;
  const d = S.tr.decline('ub', id) as { trade: Record<string, any> };
  assert.equal(d.trade.state, 'cancelled'); assert.equal(d.trade.reason, 'declined');
  assert.equal(S.events.filter((e) => e.uid === 'ua').at(-1)!.trade.reason, 'declined');
  id = openTrade(S);
  const c = S.tr.cancel('ua', id) as { trade: Record<string, any> };
  assert.equal(c.trade.reason, 'cancel');
  assert.equal(S.events.filter((e) => e.uid === 'ub').at(-1)!.reason, 'cancel');
  err(() => S.tr.cancel('ua', id), 404);
});

test('自动取消：走远（distance）、换区域、倒下（faint）、进战斗（combat）', () => {
  const reasons: string[] = [];
  for (const fn of [
    (S: ReturnType<typeof scene>) => { S.b.x += 20; },
    (S: ReturnType<typeof scene>) => { S.b.region = 'moonrealm'; },
    (S: ReturnType<typeof scene>) => { S.a.downUntil = clock + 5000; },
    (S: ReturnType<typeof scene>) => { S.town.fights.push({ id: 'f1', beat: 0, acc: 0, region: 'town', fighters: [{ kind: 'avatar', id: S.b.id, side: 0, intent: 'subdue', act: null, statuses: [], cds: {}, target: null }] } as never); },
  ]) {
    const S = scene();
    openTrade(S);
    fn(S);
    S.tr.tick();
    assert.equal(S.tr.view('ua'), null);
    reasons.push(S.events.filter((e) => e.uid === 'ua').at(-1)!.trade.reason);
    assert.equal(S.events.filter((e) => e.uid === 'ub').at(-1)!.trade.state, 'cancelled', '对方也收到了');
  }
  assert.deepEqual(reasons, ['distance', 'distance', 'faint', 'combat']);
});

test('自动取消：超时（timeout）；操作会续期', () => {
  const S = scene();
  const id = openTrade(S);
  clock += T.TRADE_TIMEOUT_MS - 1000;
  S.tr.offer('ua', id, 1, []);
  clock += T.TRADE_TIMEOUT_MS - 1000;
  S.tr.tick();
  assert.ok(S.tr.view('ua'), '改了提案就续期了');
  clock += 2000;
  S.tr.tick();
  assert.equal(S.tr.view('ua'), null);
  assert.equal(S.events.filter((e) => e.uid === 'ub').at(-1)!.trade.reason, 'timeout');
  // 邀请没人理也会超时
  const S2 = scene();
  S2.tr.invite('ua', S2.b.id);
  clock += T.TRADE_TIMEOUT_MS + 1;
  S2.tr.tick();
  assert.equal(S2.tr.view('ua'), null);
});

test('自动取消：掉线（offline）——化身不在了，或连接断开超过宽限', () => {
  const S = scene();
  openTrade(S);
  S.town.avatars.leave('ub');
  S.tr.tick();
  assert.equal(S.events.filter((e) => e.uid === 'ua').at(-1)!.trade.reason, 'offline');

  const S2 = scene();
  const online = new Set(['ua', 'ub']);
  S2.town.isViewerOnline = (uid) => online.has(uid);
  openTrade(S2);
  S2.tr.tick();
  online.delete('ub');
  clock += 1000; S2.tr.tick();
  assert.ok(S2.tr.view('ua'), '宽限内（页面重连）不取消');
  online.add('ub'); clock += 1000; S2.tr.tick();
  online.delete('ub'); S2.tr.tick(); clock += T.TRADE_OFFLINE_MS - 1000; S2.tr.tick();
  assert.ok(S2.tr.view('ua'), '重连过之后重新计时');
  clock += 2000; S2.tr.tick();
  assert.equal(S2.tr.view('ua'), null);
  assert.equal(S2.events.filter((e) => e.uid === 'ua').at(-1)!.trade.reason, 'offline');
});

test('WorldHost：trade 事件只发给交易双方的页面，别人收不到；掉线判断认账号的连接', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'town-trade-host-'));
  const host = new WorldHost({ id: 'jingchuan', makeTown: () => new Town({ dataDir: dir, worldId: 'jingchuan', pack: JC, instantTalk: true, mods: [], seed: 4 }) });
  host.dataRoot = dir;
  try {
    const got: Record<string, string[]> = { ua: [], ub: [], uc: [] };
    const mk = (vid: string) => ({ ip: vid, vid, write: (s: string) => got[vid]!.push(s) });
    const cs = ['ua', 'ub', 'uc'].map(mk);
    for (const c of cs) host.join(c);
    assert.ok(host.online('ua') && !host.online('ux'));
    const t = host.town;
    const a = t.avatars.join('ua', '1.1.1.1', { name: '甲' }), b = t.avatars.join('ub', '1.1.1.2', { name: '乙' });
    Object.assign(b, { x: a.x + 1, y: a.y, region: a.region, path: [] });
    Object.assign(a, { path: [] });
    t.life!.trade.invite('ua', b.id);
    const ev = (vid: string) => got[vid]!.filter((s) => s.startsWith('event: trade'));
    assert.equal(ev('ua').length, 1);
    assert.equal(ev('ub').length, 1);
    assert.equal(ev('uc').length, 0, '第三个人收不到');
    assert.equal(JSON.parse(ev('ub')[0]!.split('data: ')[1]!).trade.you, 'guest');
    assert.equal(JSON.parse(ev('ua')[0]!.split('data: ')[1]!).trade.you, 'host');
  } finally { host.close({ save: false }); }
});

test('HTTP 路由：未进世界 / 目标不存在 → 状态码 + { error }；GET /life/trade 没有会话时是 null；没有生活系统的世界 404', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'town-trade-http-'));
  const host = new WorldHost({ id: 'jingchuan', makeTown: () => new Town({ dataDir: dir, worldId: 'jingchuan', pack: JC, instantTalk: true, mods: [], seed: 4 }) });
  host.dataRoot = dir;
  try {
    const app = createApp({ hostFor: () => host, publicDir: 'public' });
    const post = (p: string, body: unknown) => app.request(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const g = await app.request('/api/life/trade');
    assert.equal(g.status, 200);
    assert.deepEqual(await g.json(), { ok: true, trade: null });
    const r = await post('/api/life/trade/invite', { to: 'v99' });
    assert.equal(r.status, 409);
    const j = await r.json() as Record<string, unknown>;
    assert.equal(typeof j.error, 'string');
    assert.ok(!('code' in j), '不带 code 字段');
    assert.equal((await post('/api/life/trade/accept', { tradeId: 't1' })).status, 404);
  } finally { host.close({ save: false }); }
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'town-trade-http2-'));
  const nl = new WorldHost({ id: 'night-watch', makeTown: () => new Town({ dataDir: dir2, worldId: 'night-watch', pack: loadPack(path.resolve('worlds/night-watch')), instantTalk: true, mods: [], seed: 4 }) });
  nl.dataRoot = dir2;
  try {
    const app = createApp({ hostFor: () => nl, publicDir: 'public' });
    assert.equal((await app.request('/api/life/trade')).status, 404);
  } finally { nl.close({ save: false }); }
});

test('mergeItems：同一 item+tier 合并、不同品质分开、丢掉 0', () => {
  assert.deepEqual(T.mergeItems([{ item: 'a', tier: 1, n: 1 }, { item: 'a', tier: 2, n: 1 }, { item: 'a', tier: 1, n: 4 }, { item: 'b', tier: 0, n: 0 }]), [{ item: 'a', tier: 1, n: 5 }, { item: 'a', tier: 2, n: 1 }]);
});

void (null as unknown as TownT);
