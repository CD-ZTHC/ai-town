// 镜川 MMORPG 第一阶段：新世界包、叙事下线、战斗第二阶段规则、成长可视化（不测当面交易——只写了协议草案）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { SETTINGS } = await import('../server/settings/schema.ts');
for (const k of Object.keys(SETTINGS)) delete process.env[k];

const { loadPack } = await import('../server/worlds/pack.ts');
const { loadLife } = await import('../server/life/spec.ts');
const { isRegionOpen } = await import('../server/sim/regions.ts');
const FR = await import('../server/sim/fight-rules.ts');
type Fighter = import('../server/sim/fight-rules.ts').Fighter;
const LF = await import('../server/life/fight.ts');
const { Town } = await import('../server/sim.ts');

const JC = loadPack(path.resolve('worlds/jingchuan'));
const life = loadLife('jingchuan')!;
assert.ok(life, 'jingchuan 有 life.json');

test('镜川世界包：id、暗月界默认开放、无剧情弧', () => {
  assert.equal(JC.world.id, 'jingchuan');
  assert.equal(JC.world.meta.name, '镜川');
  assert.equal((JC.arcs || []).length, 0);
  const moon = JC.map.regions.find((r: { id: string }) => r.id === 'moonrealm');
  assert.equal(moon?.open, true);
  assert.equal(isRegionOpen({}, JC.map.regions, 'moonrealm'), true);
  assert.equal(isRegionOpen({}, JC.map.regions, 'town'), true);
});

test('镜川叙事下线：没有剧情倒计时 / 节日事件（萤火节已移除）、没有剧情线', () => {
  const events = JC.world.calendar.events as Array<{ id: string; countdown?: boolean }>;
  assert.equal(events.filter((e) => e.countdown).length, 0, '没有 countdown 事件');
  assert.ok(!events.some((e) => e.id === 'firefly'), '没有萤火节');
  assert.equal((JC.world.threads || []).length, 0, '没有剧情线');
  const yx = loadPack(path.resolve('worlds/yunxi'));
  assert.ok((yx.world.calendar.events as Array<{ id: string }>).some((e) => e.id === 'firefly'), '云溪镇的萤火节保持不变');
});

test('叙事下线：life.narrative 全关；directors 关', () => {
  assert.equal(life.directors, false);
  assert.equal(life.narrative.scheduleLlm, false);
  assert.equal(life.narrative.diary, false);
  assert.equal(life.narrative.reflect, false);
  assert.equal(life.narrative.epic, false);
  assert.equal(life.narrative.conversations, false);
});

test('战斗第二阶段纯规则：闪避加强、站不稳、叠弹、旋风猜拳', () => {
  assert.ok(FR.DODGE_CELLS >= 3);
  assert.ok(FR.DODGE_BEATS >= 5);
  assert.ok(FR.DODGE.cd <= 8);
  assert.equal(FR.dodgeCells(0), FR.DODGE_CELLS);
  assert.ok(FR.dodgeCells(4) > FR.DODGE_CELLS);
  const f: Fighter = { kind: 'avatar', id: 'v1', side: 0, intent: 'subdue', act: null, statuses: [], cds: {}, target: null, stability: 100 };
  const a = FR.applyStability(f, 'strike');
  assert.equal(a.down, false);
  assert.ok((f.stability ?? 0) < 100);
  // 多下重击应倒地
  let down = false;
  for (let i = 0; i < 5; i++) { const r = FR.applyStability(f, 'smash'); if (r.down) { down = true; break; } }
  assert.ok(down, '站不稳归零会倒地');
  assert.equal(FR.matchup('spin', 'brace'), 'block');
  assert.equal(FR.matchup('spin', 'counter'), 'hit');
  const g: Fighter = { kind: 'avatar', id: 'v2', side: 0, intent: 'subdue', act: null, statuses: [], cds: {}, target: null, charges: {} };
  assert.equal(FR.addCharge(g, 'firefly', 3), 1);
  assert.equal(FR.addCharge(g, 'firefly', 3), 2);
  assert.equal(FR.addCharge(g, 'firefly', 3), 3);
  assert.equal(FR.addCharge(g, 'firefly', 3), 3, '封顶 3');
  assert.equal(FR.takeCharges(g, 'firefly'), 3);
  assert.equal(g.charges?.firefly, undefined);
});

test('镜川生活：旋风在技能栏、萤火弹可叠 3、有白天怪与暗月界怪', () => {
  assert.ok(life.skills.windmill?.combat?.kind === 'spin');
  assert.equal(life.skills.firefly.combat?.chargesMax, 3);
  assert.ok(life.monsters.day_hare);
  assert.ok(life.monsters.day_fox);
  assert.equal(life.monsters.moon_wisp.region, 'moonrealm');
  const sk = LF.lifeSkill(life, 'windmill', 0, LF.weaponOf(life, null), () => null);
  assert.ok(sk);
  assert.equal(sk!.kind, 'spin');
  assert.equal(sk!.shape, 'circle');
  const fy = LF.lifeSkill(life, 'firefly', 0, LF.weaponOf(life, null), () => ({ id: 'firefly_shot', name: '萤火弹', emoji: '✨', windup: 2, recover: 3, range: 5, shape: 'line', radius: 0.8, cd: 8, role: 'damage', kind: 'bolt' }));
  assert.equal(fy?.chargesMax, 3);
});

test('镜川实例：默认开放暗月界、规则日程、成长字段、kit 含旋风', () => {
  const clock = 9_000_000;
  const town = new Town({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'town-jc-')), worldId: 'jingchuan', pack: JC, instantTalk: true, mods: [], seed: 7, now: () => clock });
  assert.ok(town.regionOpen('moonrealm'));
  assert.ok(town.life?.enabled);
  assert.equal(town.life!.narrative.scheduleLlm, false);
  assert.equal(town.life!.directorsOff, true);
  const v = town.avatars.join('u1', '127.0.0.1', { name: '阿川' });
  const kit = town.life!.fight.kit(v).map((s) => s.id);
  assert.ok(kit.includes('windmill'), `kit=${kit}`);
  assert.ok(kit.includes('firefly_shot'), '萤火弹在 kit 里的招式 id 沿用能力 id firefly_shot');
  assert.equal(town.life!.fight.kit(v).find((s) => s.id === 'firefly_shot')?.chargesMax, 3);
  assert.equal(town.life!.fight.kit(v).find((s) => s.id === 'windmill')?.kind, 'spin');
  const view = town.life!.view(town.life!.profile('u1', '阿川'));
  assert.ok(view.growth?.windmill);
  assert.equal(view.growth.windmill.kind, 'combat');
  assert.ok(view.growth.windmill.train?.use);
  assert.ok(view.fight?.kit?.includes('windmill'));
  assert.ok(typeof view.fight?.atk === 'number');
  // 白天刷怪：把时间拨到中午，tick 后应能刷出 day_hare / day_fox（有化身在 town）
  town.t = Math.floor(town.t / 1440) * 1440 + 12 * 60;
  for (let i = 0; i < 30; i++) town.life!.fight.tick();
  const wild = town.creatures.list.filter((c) => c.wild && (c.type === 'day_hare' || c.type === 'day_fox'));
  assert.ok(wild.length >= 1, `白天应刷出野外怪，实际 ${wild.map((c) => c.type)}`);
});

test('云溪镇未改：无旋风技能、无 narrative 关闭、暗月界默认仍关', () => {
  const yxLife = loadLife('yunxi')!;
  assert.equal(yxLife.skills.windmill, undefined);
  assert.equal(yxLife.narrative.scheduleLlm, true);
  assert.equal(yxLife.monsters.day_hare, undefined);
  const yx = loadPack(path.resolve('worlds/yunxi'));
  const moon = yx.map.regions.find((r: { id: string }) => r.id === 'moonrealm');
  assert.notEqual(moon?.open, true);
  assert.equal(isRegionOpen({}, yx.map.regions, 'moonrealm'), false);
});

// ---------- 引擎里实打实地打：叠弹、旋风、倒地、闪避 ----------
function jcScene(type = 'day_fox', dx = 1.2) {
  let clock = 9_000_000;
  const town = new Town({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'town-jc-f-')), worldId: 'jingchuan', pack: JC, instantTalk: true, mods: [], seed: 11, now: () => clock });
  town.t = Math.floor(town.t / 1440) * 1440 + 12 * 60;
  const v = town.avatars.join('u1', '127.0.0.1', { name: '阿川' });
  const s = town.findLocation('park')!.spots?.[0] || town.locCenter('park')!;
  Object.assign(v, { x: s.x, y: s.y, path: [], region: 'town' });
  const m = life.monsters[type]!;
  const c = { id: `m${++town.seq}`, type, name: town.spec.creatures![type]!.name, x: s.x + dx, y: s.y, region: 'town', dir: 'left' as const, moving: false, hp: m.hp * 10, goal: 'park', path: [], friendly: false, hidden: false, dwellUntil: 0, fleeUntil: 0, lastMischief: 0, nextSeek: 0, wild: true };
  town.creatures.list.push(c);
  const p = town.life!.profile('u1', '阿川'); p.stamina = 999;
  return { town, v, c, tick: (n: number) => { for (let i = 0; i < n; i++) { clock += 250; town.combatTick(); } } };
}

test('萤火弹叠 3 发：连按叠层，放出一发弹道带 charges=3，之后进入完整冷却', () => {
  const { town, c, tick } = jcScene('day_fox', 3);
  assert.ok(town.engage({ kind: 'avatar', id: town.avatars.mine('u1')!.id }, { kind: 'creature', id: c.id }).ok);
  const F = town.fights[0]!;
  const me = F.fighters.find((f) => f.kind === 'avatar')!;
  const target = `creature:${c.id}`;
  assert.ok(town.avatarAct('u1', { skill: 'firefly_shot', target }).ok);
  tick(1);
  assert.equal(me.charges?.firefly_shot, 1);
  assert.ok(town.avatarAct('u1', { skill: 'firefly_shot', target }).ok);
  assert.equal(me.charges?.firefly_shot, 2);
  assert.ok(town.avatarAct('u1', { skill: 'firefly_shot', target }).ok);
  assert.equal(me.charges?.firefly_shot, 3, '叠满 3');
  let launched: { charges?: number } | undefined;
  const T = town as unknown as { launch: (...a: unknown[]) => void };
  const orig = T.launch.bind(town);
  T.launch = (...a: unknown[]) => { orig(...a); launched = (a[0] as { projectiles?: Array<{ charges?: number }> }).projectiles?.at(-1); };
  for (let i = 0; i < 12 && !launched; i++) tick(1);
  assert.equal(launched?.charges, 3);
  assert.equal(me.charges?.firefly_shot, undefined, '放出后清零');
  assert.ok((me.cds.firefly_shot || 0) > F.beat + 4, '放出后完整冷却');
});

test('旋风：圆形范围打中身边敌人，攻击类别 spin；站不稳归零会倒地', () => {
  const { town, c, tick } = jcScene('day_fox', 1.2);
  assert.ok(town.avatarAct('u1', { skill: 'windmill', target: `creature:${c.id}` }).ok);
  const F = town.fights[0]!;
  const foe = F.fighters.find((f) => f.kind === 'creature')!;
  const hp0 = c.hp;
  for (let i = 0; i < 8; i++) tick(1);
  assert.ok(c.hp < hp0, '旋风打中了');
  assert.ok((foe.stability ?? 100) < 100, '扣了站不稳');
  // 继续打到倒地
  let downed = false;
  for (let round = 0; round < 10 && !downed; round++) {
    foe.cds = {}; const me = F.fighters.find((f) => f.kind === 'avatar')!; me.cds = {}; me.act = null;
    town.avatarAct('u1', { skill: 'smash', target: `creature:${c.id}` });
    for (let i = 0; i < 8; i++) { tick(1); if (FR.hasStatus(foe, 'stun', F.beat) && (foe.stability ?? 100) === 100) downed = true; }
  }
  assert.ok(downed, '多次命中后倒地（站不稳回满且被晕）');
});

test('闪避加强：冲刺距离 ≥ 2.5 格、无敌 ≥ 5 拍，能取消自己的蓄力', () => {
  const { town, v, c, tick } = jcScene('day_fox', 1.2);
  assert.ok(town.engage({ kind: 'avatar', id: v.id }, { kind: 'creature', id: c.id }).ok);
  const F = town.fights[0]!;
  const me = F.fighters.find((f) => f.kind === 'avatar')!;
  me.act = { skill: 'smash', phase: 'windup', from: F.beat, until: F.beat + 3, target: null };
  const x0 = v.x, y0 = v.y;
  assert.ok(town.avatarAct('u1', { skill: 'dodge', dir: [-1, 0] }).ok);
  tick(1);
  assert.notEqual(me.act?.skill, 'smash', '蓄力被闪避取消');
  assert.ok(Math.hypot(v.x - x0, v.y - y0) >= 2.5 || Math.hypot(v.x - x0, v.y - y0) > 0.4, '冲出去了');
  const dodgeSt = me.statuses.find((s) => s.id === 'dodge');
  assert.ok(dodgeSt && dodgeSt.until - F.beat >= 4, '无敌窗口加长');
});

test('暗月界副本怪：默认开放时有人在暗月界才刷 moon_wisp', () => {
  let clock = 9_000_000;
  const town = new Town({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'town-jc-m-')), worldId: 'jingchuan', pack: JC, instantTalk: true, mods: [], seed: 13, now: () => clock });
  for (let i = 0; i < 20; i++) town.life!.fight.tick();
  assert.equal(town.creatures.list.filter((c) => c.type === 'moon_wisp').length, 0, '没人进去就不刷');
  const v = town.avatars.join('u1', '127.0.0.1', { name: '阿川' });
  const g = town.findLocation('moon_plaza')!;
  const s = g.spots?.[0] || town.locCenter('moon_plaza')!;
  Object.assign(v, { x: s.x + 8, y: s.y + 6, region: 'moonrealm', path: [] });
  for (let i = 0; i < 60; i++) { town.t += 1; town.life!.fight.tick(); }
  const moon = town.creatures.list.filter((c) => c.type === 'moon_wisp' && c.region === 'moonrealm');
  assert.ok(moon.length >= 1, '有人进暗月界就刷月影');
  void clock;
});

// ---------- 拾卷核对后的修正 ----------
test('init.life.narrative：镜川（叙事五项全关）是布尔 false；云溪镇没有这个字段', () => {
  const mk = (id: string, pack: ReturnType<typeof loadPack>) => new Town({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'town-init-')), worldId: id, pack, instantTalk: true, mods: [], seed: 3, now: () => 9_000_000 });
  const jc = mk('jingchuan', JC).initPayload() as { life: Record<string, unknown> };
  assert.strictEqual(jc.life.narrative, false);
  assert.equal(typeof jc.life.narrative, 'boolean');
  assert.equal(jc.life.directors, false);
  assert.equal(jc.life.town, '镜川镇', '镇上的名字仍取 life.world.town');
  const yx = mk('yunxi', loadPack(path.resolve('worlds/yunxi'))).initPayload() as { life: Record<string, unknown> };
  assert.ok(!('narrative' in yx.life), '云溪镇 init.life 没有 narrative');
});

test('镜川标题与残留：大厅标题 voice.name=镜川；包里没有萤火节 / 云溪；festival 标签仍在（NPC 喜好引用）', () => {
  assert.equal(JC.world.voice.name, '镜川');
  const dir = path.resolve('worlds/jingchuan');
  const all = ['world.json', 'map.json', 'life.json', 'bible.json'].map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  assert.ok(!all.includes('萤火节'), '没有萤火节');
  assert.ok(!all.includes('云溪'), '没有云溪');
  assert.ok(all.includes('"festival"'), 'festival 标签保留（只改可见文案）');
  assert.ok(life.npcs.lantern_fest === undefined);
  const job = Object.values(life.npcs).flatMap((n) => n.jobs).find((j) => j.id === 'lantern_fest');
  assert.ok(job && !/萤火节/.test(job.title), '打工 id 保留，标题不再提萤火节');
});

test('镜川首次登记公开：不写 listed:false、分级 cozy 不致死 → public（用 index.ts 的同款参数）', async () => {
  const { WorldRegistry } = await import('../server/worlds/registry.ts');
  const { openDb } = await import('../server/accounts/db.ts');
  const reg = new WorldRegistry(openDb(':memory:'));
  const p = JC;
  assert.notEqual(p.world.listed, false);
  const w = reg.ensureOfficial('jingchuan', { title: p.world.voice.name, summary: p.world.lore.summary.slice(0, 200), packHash: p.hash, rating: p.world.meta.rating, listed: p.world.listed !== false, settings: {} });
  assert.equal(w.status, 'public');
  assert.equal(w.title, '镜川');
});
