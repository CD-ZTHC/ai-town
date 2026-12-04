// 驱影（docs/design/combat-life.md）：生活世界里的猜拳战斗——防御 / 反击 / 重击对影子怪的普攻 / 重击 / 远程，
// 修炼升段、昏倒去诊所不掉东西、掉影晶和委托、200ms 延迟下的大招应对、战斗里不调用 LLM
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Town as TownT } from '../server/sim.ts';
import type { Fighter, Skill } from '../server/sim/fight-rules.ts';

const { SETTINGS } = await import('../server/settings/schema.ts');
for (const k of Object.keys(SETTINGS)) delete process.env[k];
const { Town } = await import('../server/sim.ts');
const { loadPack } = await import('../server/worlds/pack.ts');
const { loadLife } = await import('../server/life/spec.ts');
const FR = await import('../server/sim/fight-rules.ts');
const LF = await import('../server/life/fight.ts');
const R = await import('../server/life/rules.ts');
const llm = await import('../server/llm.ts');
const { classOf } = await import('../server/scheduler/classes.ts');

const YX = loadPack(path.resolve('worlds/yunxi'));
const spec = loadLife('yunxi')!;
let clock = 9_000_000;
const make = () => new Town({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'town-drive-')), worldId: 'yunxi', pack: YX, instantTalk: true, mods: [], seed: 5, now: () => clock });
const night = (town: TownT, h = 21) => { town.t = Math.floor(town.t / 1440) * 1440 + h * 60; };
/** 一个渡客站在樱花公园，身边 dx 格刷一只影子怪 */
function scene(type = 'shade_wisp', dx = 1.2) {
  const town = make();
  night(town);
  const v = town.avatars.join('u1', '127.0.0.1', { name: '阿游' });
  const s = town.findLocation('park')!.spots?.[0] || town.locCenter('park')!;
  Object.assign(v, { x: s.x, y: s.y, path: [], region: 'town' });
  const m = spec.monsters[type]!;
  const c = { id: `m${++town.seq}`, type, name: town.spec.creatures![type]!.name, x: s.x + dx, y: s.y, region: 'town', dir: 'left' as const, moving: false, hp: m.hp, goal: 'park', path: [], friendly: false, hidden: false, dwellUntil: 0, fleeUntil: 0, lastMischief: 0, nextSeek: 0, wild: true };
  town.creatures.list.push(c);
  return { town, v, c };
}
const fightOf = (town: TownT) => town.fights[0]!;
const fighter = (town: TownT, kind: string) => fightOf(town).fighters.find((f) => f.kind === kind)!;
const beats = (town: TownT, n: number) => { for (let i = 0; i < n; i++) town.combatTick(); };
const ev = () => ({ id: '', region: 'town', casts: [], fx: [], hits: [], notes: [] });
/** 影子怪开打并立刻放出某一招（第 0 拍开始蓄力），渡客随后（第 1 拍）应对 */
function monsterUses(town: TownT, c: { id: string }, attack: string, response: string | null) {
  const r = town.engage({ kind: 'creature', id: c.id }, { kind: 'avatar', id: town.avatars.mine('u1')!.id });
  assert.ok(r.ok);
  const F = fightOf(town), f = fighter(town, 'creature');
  const s = town.skillsOf(f).find((x: Skill) => x.id === `m_${attack}`)!;
  assert.ok(s, `影子怪会 ${attack}`);
  town.startSkill(F, f, s, { kind: 'avatar', id: town.avatars.mine('u1')!.id }, ev() as never);
  if (response) assert.ok(town.avatarAct('u1', { skill: response }).ok, `渡客能用 ${response}`);
  return { F, f, s };
}
const hitsOn = (events: unknown[], kind: string) => (events as Array<{ hits: Array<{ to: { kind: string }; dmg: number; blocked?: boolean }> }>).flatMap((e) => e.hits).filter((h) => h.to.kind === kind);

test('猜拳（纯规则）：防御挡普攻与远程、被重击破；反击弹回普攻与重击、接不住远程', () => {
  assert.equal(FR.matchup('strike', 'brace'), 'block');
  assert.equal(FR.matchup('bolt', 'brace'), 'block');
  assert.equal(FR.matchup('smash', 'brace'), 'break');
  assert.equal(FR.matchup('strike', 'counter'), 'reflect');
  assert.equal(FR.matchup('smash', 'counter'), 'reflect');
  assert.equal(FR.matchup('bolt', 'counter'), 'hit');
  assert.equal(FR.matchup('spin', 'brace'), 'block', '旋风（第二阶段）被防御挡住');
  assert.equal(FR.matchup('spin', 'counter'), 'hit', '旋风不吃反击');
  assert.equal(FR.matchup('strike', null), 'hit');
  assert.equal(FR.kindOf({ shape: 'line' }), 'bolt');
  assert.equal(FR.kindOf({ shape: 'single', kind: 'smash' }), 'smash');
});

// ---------- 九格对局：3 种应对 × 3 类怪物出招（引擎里实打实地打） ----------
const MATRIX: Array<{ resp: string; attack: string; type: string; check: (o: { town: TownT; v: { hp?: number }; c: { hp: number }; hp0: number; chp0: number; events: unknown[]; f: Fighter; me: Fighter }) => void; title: string }> = [
  { resp: 'guard', attack: 'nip', type: 'shade_wisp', title: '防御 × 普攻：挡住，影灵被震开',
    check: ({ v, hp0, f, events, town }) => { assert.equal(v.hp, hp0, '没掉血'); assert.ok(hitsOn(events, 'avatar').some((h) => h.blocked)); assert.ok((events as Array<{ notes: Array<{ text: string; to: { kind: string } }> }>).some((e) => e.notes.some((n) => n.text === '被震开' && n.to.kind === 'creature')), '影灵被震得站不稳'); void f; void town; } },
  { resp: 'guard', attack: 'lunge', type: 'shade_hound', title: '防御 × 重击：被破防，掉血还被击倒',
    check: ({ v, hp0, me, town }) => { assert.ok(v.hp! < hp0, '破防挨打'); assert.ok(FR.hasStatus(me, 'stun', fightOf(town).beat), '被击倒'); } },
  { resp: 'guard', attack: 'dart', type: 'shade_wisp', title: '防御 × 远程：挡住暗光弹',
    check: ({ v, hp0, events }) => { assert.equal(v.hp, hp0); assert.ok(hitsOn(events, 'avatar').some((h) => h.blocked)); } },
  { resp: 'counter', attack: 'nip', type: 'shade_wisp', title: '反击 × 普攻：弹回去，影灵挨打',
    check: ({ v, hp0, c, chp0, f, town }) => { assert.equal(v.hp, hp0); assert.ok(c.hp < chp0, '影灵被反击打伤'); assert.ok(c.hp <= 0 || FR.hasStatus(f, 'stun', fightOf(town).beat)); } },
  { resp: 'counter', attack: 'lunge', type: 'shade_hound', title: '反击 × 重击：照样弹回去',
    check: ({ v, hp0, c, chp0 }) => { assert.equal(v.hp, hp0); assert.ok(c.hp < chp0); } },
  { resp: 'counter', attack: 'dart', type: 'shade_wisp', title: '反击 × 远程：接不住，照常挨打，架势放下',
    check: ({ v, hp0, c, chp0, me, town }) => { assert.ok(v.hp! < hp0); assert.equal(c.hp, chp0); assert.equal(FR.stanceOf(me, fightOf(town).beat), null); } },
  { resp: 'smash', attack: 'nip', type: 'shade_wisp', title: '重击 × 普攻：普攻快，重击的蓄力被打散',
    check: ({ v, hp0, c, chp0 }) => { assert.ok(v.hp! < hp0); assert.equal(c.hp, chp0, '重击没出手'); } },
  { resp: 'smash', attack: 'lunge', type: 'shade_hound', title: '重击 × 重击：看见预警抢先砸下去，打断它的猛扑',
    check: ({ v, hp0, c, chp0 }) => { assert.equal(v.hp, hp0, '猛扑被打断'); assert.ok(c.hp < chp0); } },
  { resp: 'smash', attack: 'dart', type: 'shade_wisp', title: '重击 × 远程：贴身砸断它的暗光弹',
    check: ({ v, hp0, c, chp0 }) => { assert.equal(v.hp, hp0); assert.ok(c.hp < chp0); } },
];
for (const m of MATRIX) {
  test(`九格对局：${m.title}`, (t) => {
    const { town, v, c } = scene(m.type, 1.2);
    t.after(() => town.stop());
    const hp0 = town.avatarMaxHp(v); v.hp = hp0;
    const chp0 = c.hp;
    const events: unknown[] = [];
    town.on('combat', (e: unknown) => { events.push(e); });
    const { f } = monsterUses(town, c, m.attack, m.resp);
    const me = fighter(town, 'avatar');
    // 打到这一招结算完（最长的猛扑 5 拍 + 余量），中途影子怪不再出新招
    for (let i = 0; i < 6; i++) { town.combatTick(); if (f.act === null && i >= 1) f.cds = Object.fromEntries(town.skillsOf(f).map((s: Skill) => [s.id, 999])); }
    m.check({ town, v, c, hp0, chp0, events, f, me });
  });
}

test('修炼：每个战斗技能 ≤15 次有效使用就到九品；五品封顶；战斗基础加生命', (t) => {
  const { town, v } = scene();
  t.after(() => town.stop());
  const L = town.life, p = L.profile('u1');
  const uses: Record<string, string[]> = { guard: ['use', 'block'], counter: ['use', 'counter'], smash: ['use', 'hit'], firefly: ['use', 'hit'], brawl: ['hit'] };
  const hp0 = L.fight.maxHp(v);
  for (const [sk, ons] of Object.entries(uses)) {
    let n = 0;
    while (p.skills[sk]!.rank < 1 && n < 40) { n++; for (const on of ons) L.fight.train(v, sk, on); }
    assert.ok(n <= 15, `${spec.skills[sk]!.name}：${n} 次有效使用升到九品`);
    assert.equal(p.skills[sk]!.rank, 1);
  }
  assert.ok(L.fight.maxHp(v) > hp0, '战斗基础 / 防御升段加生命上限');
  // 每段的修炼次数用完就不再涨（逼着去做别的修炼条件），五品封顶
  const def = spec.skills.guard!.combat!;
  let st: ReturnType<typeof LF.trainStep>['st'] | undefined;
  let gained = 0;
  for (let i = 0; i < 40; i++) { const r = LF.trainStep(def, 2, st, 'use'); st = r.st; gained += r.gain; }
  assert.equal(gained, R.gainFor(2, 2) * def.train.use!.n, '「用一次」这一段最多算 n 次');
  p.skills.guard = { rank: 5, exp: 99 };
  for (let i = 0; i < 30; i++) L.fight.train(v, 'guard', 'block');
  assert.equal(p.skills.guard!.rank, 5, '五品封顶');
});

test('武器：镰快、竿长、斧重（工具等级越高越疼），外观跟着换', (t) => {
  const { town, v } = scene();
  t.after(() => town.stop());
  const L = town.life;
  const kit = () => Object.fromEntries(L.fight.kit(v).map((s) => [s.id, s]));
  assert.equal(kit().strike!.recover, FR.STRIKE.recover, '默认拿斧头');
  const axeSmash = kit().smash!.power!;
  assert.ok(L.weapon('u1', 'sickle').ok);
  assert.equal(v.look.weapon, 'sickle');
  assert.ok(kit().strike!.recover < FR.STRIKE.recover, '镰刀出手快');
  assert.ok(kit().smash!.power! < axeSmash, '斧头的重击更重');
  clock += 1000;
  L.weapon('u1', 'rod');
  assert.ok(kit().strike!.range > FR.STRIKE.range, '鱼竿够得远');
  const atk0 = L.fight.atk(v);
  L.profile('u1').tools = { fishing: 2 };
  assert.ok(L.fight.atk(v) > atk0, '工具升级后更疼');
  assert.throws(() => { clock += 1000; L.weapon('u1', 'sword'); }, /没有这种家伙/);
});

test('驱散影灵：掉影晶、记一次驱散、战斗基础涨；夜里周慧的驱影委托收影晶', (t) => {
  const { town, v, c } = scene('shade_wisp', 1.2);
  t.after(() => town.stop());
  const L = town.life;
  c.hp = 3;
  for (let i = 0; i < 40 && c.hp > 0; i++) { if (!town.fightOf({ kind: 'avatar', id: v.id })?.fighters.find((f) => f.kind === 'avatar')?.act) town.avatarAct('u1', { skill: 'strike', target: `creature:${c.id}` }); town.combatTick(); }
  assert.ok(c.hp <= 0, '影灵被打散');
  const p = L.profile('u1');
  assert.ok(R.countOf(p.bag, 'shade_crystal') >= 1, '捡到影晶');
  assert.equal(p.fight!.drives, 1);
  assert.ok(p.skills.brawl!.exp > 0, '战斗基础涨了');
  assert.ok(L.says.some((s) => /驱散了影灵/.test(s.text)));
  town.creatures.tick(0.1);
  assert.ok(!town.creatures.list.includes(c), '打散的影灵被收走');
  // 委托：夜里周慧那儿是驱影的活儿，白天照旧
  const job = R.jobOfDay(spec.npcs.zhou!.jobs, 'zhou', town.day, 21 * 60)!;
  assert.equal(job.id, 'shade_drive');
  assert.notEqual(R.jobOfDay(spec.npcs.zhou!.jobs, 'zhou', town.day, 11 * 60)!.id, 'shade_drive');
  assert.ok(spec.recipes.some((r) => r.in.shade_crystal), '影晶能做东西（新配方）');
});

test('昏倒：在诊所醒来，不掉任何东西，诊费不超过一次采集的收入', (t) => {
  const { town, v, c } = scene('shade_hound', 1.2);
  t.after(() => town.stop());
  const L = town.life, p = L.profile('u1');
  R.addItem(p.bag, 'herb', 1, 5); R.addItem(p.bag, 'shade_crystal', 1, 2);
  const bag0 = JSON.stringify(p.bag), coin0 = p.coin;
  v.hp = 2;
  town.engage({ kind: 'creature', id: c.id }, { kind: 'avatar', id: v.id });
  for (let i = 0; i < 80 && !(v.downUntil && v.downUntil > clock); i++) town.combatTick();
  assert.ok((v.downUntil || 0) > clock, '昏倒了');
  assert.ok(v.downUntil! - clock >= 15_000, '要躺一会儿');
  assert.equal(JSON.stringify(p.bag), bag0, '行囊一样不少');
  assert.ok(coin0 - p.coin <= spec.items.crucian!.price && coin0 - p.coin >= 0, '诊费不超过一次采集');
  const clinic = town.findLocation('clinic')!;
  const at = clinic.spots?.[0] || town.locCenter('clinic')!;
  assert.ok(Math.hypot(v.x - at.x, v.y - at.y) < 1.5, '在诊所醒来');
  assert.equal(v.hp, town.avatarMaxHp(v), '血量回满');
  assert.ok(L.says.some((s) => /周慧/.test(s.text)), '周慧说了一句');
  assert.match(town.avatarAct('u1', { skill: 'guard' }).reason!, /倒下/);
});

test('举着反击走不动、慢慢耗体力；架势随时能举（身边没有敌人也行）；体力不够出不了招', (t) => {
  const { town, v } = scene('shade_wisp', 6);
  t.after(() => town.stop());
  const L = town.life, p = L.profile('u1');
  assert.ok(town.avatarAct('u1', { skill: 'counter' }).ok, '没开打也能举反击');
  beats(town, 3);
  const me = fighter(town, 'avatar');
  assert.equal(FR.stanceOf(me, fightOf(town).beat), 'counter');
  const r = town.avatars.report('u1', { x: v.x + 0.3, y: v.y, pv: v.pv || 0 });
  assert.equal(r.ok, false, '反击架势里不能走');
  const s0 = p.stamina;
  beats(town, 8);
  assert.ok(L.profile('u1').stamina < s0, '举着反击在耗体力');
  p.stamina = 1;
  assert.match(town.avatarAct('u1', { skill: 'smash' }).reason!, /体力不够/);
});

test('影子怪：只在夜里、有渡客在线时刷，天亮散去；看见渡客先愣一下再扑上来；不进群体心智、不吓居民', (t) => {
  const town = make();
  t.after(() => town.stop());
  const wild = () => town.creatures.list.filter((c) => c.wild);
  night(town, 12);
  town.life.fight.tick();
  assert.equal(wild().length, 0, '白天没有');
  night(town, 21);
  town.life.fight.tick();
  assert.equal(wild().length, 0, '没有渡客在线不刷');
  const v = town.avatars.join('u1', '127.0.0.1', { name: '阿游' });
  for (let i = 0; i < 400; i++) { town.t += 1; town.life.fight.tick(); }
  const n = wild().length;
  assert.ok(n >= 2 && n <= 6, `夜里刷出几只（${n}）`);
  assert.ok(wild().filter((c) => c.type === 'shade_wisp').length <= spec.monsters.shade_wisp!.max);
  // 看见渡客：先「！」，一秒后才追
  const c = wild()[0]!;
  Object.assign(v, { x: c.x + 2, y: c.y, region: 'town' });
  town.life.fight.update(c, 0.1);
  assert.ok(c.alert && c.alert > clock, '先愣一下');
  assert.ok(town.creatures.view().find((x) => x.id === c.id)?.alert);
  // 天亮
  night(town, 7);
  town.life.fight.tick();
  town.creatures.tick(0.1);
  assert.equal(wild().length, 0, '天亮散了');
});

test('战斗不调用 LLM：生活世界里打完一整场，模型一次也没被叫到；战斗相关的 label 都登记了调度级别', async (t) => {
  const calls: string[] = [];
  llm.setMock((_m, opts) => { calls.push(String(opts.label)); return '{}'; });
  t.after(() => llm.setMock(null));
  const { town, v, c } = scene('shade_hound', 1.2);
  t.after(() => town.stop());
  v.hp = town.avatarMaxHp(v);
  for (let i = 0; i < 300 && c.hp > 0; i++) {
    const me = town.fightOf({ kind: 'avatar', id: v.id })?.fighters.find((f) => f.kind === 'avatar');
    if (!me?.act) town.avatarAct('u1', { skill: i % 3 ? 'strike' : 'guard', target: `creature:${c.id}` });
    town.combatTick();
    town.creatures.tick(0.25);
    if ((v.downUntil || 0) > clock) break;
  }
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(calls.filter((l) => /战斗|群体心智/.test(l)), [], '战斗热路径上没有模型调用');
  assert.equal(classOf('战斗战术'), 'P2');
  assert.equal(classOf('战斗台词'), 'P2');
});

test('200ms 往返延迟下应对 5 拍预警的大招（猛扑）：看到预警再按反击，成功率 ≥ 80%', (t) => {
  // 人的反应 250~450ms + 单程延迟 100ms（±40ms 抖动）之后，服务器才收到「反击」；反击 1 拍举起，猛扑第 5 拍落下
  let ok = 0;
  const N = 60;
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < N; i++) {
    const { town, v, c } = scene('shade_hound', 1.2);
    const hp0 = town.avatarMaxHp(v); v.hp = hp0;
    const chp0 = c.hp;
    monsterUses(town, c, 'lunge', null);
    const f = fighter(town, 'creature');
    const delay = 250 + rnd() * 200 + 100 + (rnd() - 0.5) * 80;
    let sent = false;
    for (let ms = 0; ms < 1600; ms += 50) {
      if (!sent && ms >= delay) { town.avatarAct('u1', { skill: 'counter' }); sent = true; }
      town.combatTick(0.05);
      if (f.act === null) f.cds = Object.fromEntries(town.skillsOf(f).map((s: Skill) => [s.id, 999]));
    }
    if (v.hp === hp0 && c.hp < chp0) ok++;
    town.stop();
  }
  t.diagnostic(`成功 ${ok}/${N}`);
  assert.ok(ok / N >= 0.8, `成功率 ${ok}/${N}`);
});
