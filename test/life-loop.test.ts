// 生活玩法加厚（docs/design/mmo-life.md）：五品以上配方、王 / 苏的委托、铜钱去处（工具升级、染坊）、新渡客引导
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
const { loadLife, LifeSchema, checkLife } = await import('../server/life/spec.ts');
const R = await import('../server/life/rules.ts');
const { createRng } = await import('../server/kernel/rng.ts');

const YX = loadPack(path.resolve('worlds/yunxi'));
let clock = 5_000_000;
const make = (dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'town-loop-'))) => new Town({ dataDir, worldId: 'yunxi', pack: YX, instantTalk: true, mods: [], seed: 11, now: () => clock });
const spec = loadLife('yunxi')!;
const standAt = (town: TownT, uid: string, p: { x: number; y: number; region?: string }) => { Object.assign(town.avatars.mine(uid)!, { x: p.x, y: p.y, region: p.region || 'town' }); };
const daytime = (town: TownT, h = 11) => { town.t = Math.floor(town.t / 1440) * 1440 + h * 60; };
const beside = (town: TownT, uid: string, npc: string) => { const a = town.byId[npc]!; Object.assign(a, { inside: null, status: 'idle', region: 'town' }); standAt(town, uid, { x: a.x + 1, y: a.y }); };

test('数据：每门制作技能都有五品以上的配方，产物有人收；王和苏都有委托；工具 / 染坊 / 引导的引用都对', () => {
  assert.deepEqual(checkLife(spec), []);
  const five = spec.ranks.indexOf('五品');
  for (const [sid, st] of Object.entries(spec.stations)) {
    const hi = spec.recipes.filter((r) => r.station === sid && r.rank >= five);
    assert.ok(hi.length >= 2, `${st.name}至少两个五品以上的配方`);
    for (const r of hi) assert.ok(Object.values(spec.npcs).some((n) => n.buys.includes(r.out)), `${r.out} 要有人收`);
  }
  assert.ok(spec.npcs.wang!.jobs.length >= 3, '王有委托');
  assert.ok(spec.npcs.su!.jobs.length >= 3, '苏有委托');
  // 委托要的东西都做得出来或采得到
  const makeable = new Set([...spec.recipes.map((r) => r.out), ...Object.values(spec.nodes).flatMap((n) => n.drops.map(([i]) => i)), ...Object.values(spec.npcs).flatMap((n) => n.sells)]);
  for (const id of ['wang', 'su']) for (const j of spec.npcs[id]!.jobs) for (const it of Object.keys(j.need)) assert.ok(makeable.has(it), `${j.id} 要的 ${it} 拿得到`);
  assert.ok(Object.keys(spec.tools).length >= 3 && spec.dyes && spec.dyes.list.length >= 4);
  assert.deepEqual(spec.guide.map((g) => g.on), ['gather', 'craft', 'sell']);
  const bad = structuredClone(spec);
  bad.tools.forage!.npc = 'ghost';
  assert.ok(checkLife(LifeSchema.parse(bad)).some((e) => e.includes('ghost')));
});

test('规则：工具加成加在判定段位上；高段配方的成功率随工具变高；引导按动作和物品一步步走', () => {
  const p = R.freshProfile(spec, 'u', '甲', 0);
  assert.equal(R.toolBoost(spec, p, 'forage'), 0);
  assert.equal(R.nextTool(spec, p, 'forage')!.level, 1);
  p.tools!.forage = 3;
  assert.equal(R.toolBoost(spec, p, 'forage'), 3);
  assert.equal(R.nextTool(spec, p, 'forage'), null, '最高级之后没有下一把');
  const rec = spec.recipes.find((r) => r.id === 'river_lamp')!;
  assert.ok(R.craftChance(rec, 8 + 1, 0) > R.craftChance(rec, 8, 0));
  // 同样的随机数：工具让采集品相不变差
  const a = R.gatherRoll(spec.nodes.herb_patch!, 2, 0, false, createRng(9)), b = R.gatherRoll(spec.nodes.herb_patch!, 5, 0, false, createRng(9));
  assert.ok((b.tier ?? 0) >= (a.tier ?? 0));
  // 引导
  assert.deepEqual(p.guide, { at: 0, n: 0, off: false });
  assert.equal(R.guideAdvance(spec, p, 'craft', 'herb_tea'), false, '顺序不对不算');
  assert.equal(R.guideAdvance(spec, p, 'gather', 'wildflower'), false, '物品不对不算');
  assert.equal(R.guideAdvance(spec, p, 'gather', 'herb', 1), false, '要两株');
  assert.equal(R.guideAdvance(spec, p, 'gather', 'herb', 1), true);
  assert.equal(p.guide!.at, 1);
  p.guide!.off = true;
  assert.equal(R.guideAdvance(spec, p, 'craft', 'herb_tea'), false, '跳过之后不再走');
});

test('流程：新渡客引导 采草药 → 做茶 → 卖掉，完成后存档；老档案不弹；可以跳过和重来', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'town-guide-'));
  const town = make(dir);
  daytime(town);
  town.avatars.join('g1', '127.0.0.1', { name: '新渡' });
  const L = town.life;
  const w = L.world()!;
  assert.deepEqual(L.view(L.profile('g1')).guide, { at: 0, n: 0, off: false });
  const herbs = w.nodes.filter((n) => n.def === 'herb_patch');
  for (let i = 0; i < 80 && L.profile('g1').guide!.at < 1; i++) {
    const n = herbs[i % herbs.length]!;
    standAt(town, 'g1', n); clock += 1000;
    L.profile('g1').stamina = 50;
    try { L.gather('g1', n.id); } catch (e) { if (!/采空/.test((e as Error).message)) throw e; clock += 50_000; }
  }
  assert.equal(L.profile('g1').guide!.at, 1, '采到两株草药后进入第二步');
  R.addItem(L.profile('g1').bag, 'herb', 1, 10);
  standAt(town, 'g1', w.stations.find((s) => s.def === 'stove')!);
  for (let i = 0; i < 10 && L.profile('g1').guide!.at < 2; i++) { clock += 1000; L.profile('g1').stamina = 50; L.craft('g1', 'herb_tea'); }
  assert.equal(L.profile('g1').guide!.at, 2, '做成草药茶后进入第三步');
  beside(town, 'g1', 'lin');
  const tea = L.profile('g1').bag.find((s) => s.item === 'herb_tea')!;
  const r = L.sell('g1', 'lin', 'herb_tea', tea.tier, 1);
  assert.equal(r.guided, true);
  assert.equal(r.me.guide!.at, spec.guide.length, '三步都走完');
  town.save(); town.stop();
  const again = make(dir);
  t.after(() => again.stop());
  assert.equal(again.life.profile('g1').guide!.at, spec.guide.length, '完成状态进了存档');
  // 老档案（没有 guide 字段、已经卖过东西）不弹引导；没干过活的老档案从头开始
  const st = again.life.state.players;
  st.old1 = { ...structuredClone(st.g1!), uid: 'old1' }; delete st.old1.guide; st.old1.totals.sold = 3;
  st.old2 = { ...R.freshProfile(spec, 'old2', '老二', 0) }; delete st.old2.guide;
  assert.equal(again.life.profile('old1').guide!.at, spec.guide.length);
  assert.equal(again.life.profile('old2').guide!.at, 0);
  // 跳过 / 重来
  assert.equal(again.life.guide('old2', 'skip').me.guide!.off, true);
  assert.deepEqual(again.life.guide('old2', 'restart').me.guide, { at: 0, n: 0, off: false });
  assert.throws(() => again.life.guide('old2', 'fly'), /不认识/);
});

test('委托：王的委托要高段产物，交上来给铜钱、熟练度、好感', (t) => {
  const town = make();
  t.after(() => town.stop());
  daytime(town, 17);
  town.avatars.join('c1', '127.0.0.1', { name: '接单' });
  const L = town.life;
  beside(town, 'c1', 'wang');
  const info = L.talk('c1', 'wang', 'job') as unknown as { job: { id: string; need: Record<string, number>; coin: number } | null };
  assert.ok(info.job, '王今天有委托');
  assert.ok(spec.npcs.wang!.jobs.some((j) => j.id === info.job!.id));
  L.job('c1', 'wang', 'take');
  for (const [id, n] of Object.entries(info.job!.need)) R.addItem(L.profile('c1').bag, id, 2, n);
  const coin0 = L.profile('c1').coin;
  const done = L.job('c1', 'wang', 'turnin');
  assert.ok(done.me.coin - coin0 >= info.job!.coin, '良品多给一点');
  assert.equal(L.profile('c1').favor.wang, 3);
  assert.ok(L.board(L.profile('c1')).some((b) => b.npc === 'wang' && b.done), '告示板上标成已完成');
});

test('铜钱去处：工具升级要段位和铜钱、一级一级换；染坊改化身镶边色，重新现身还在，客户端改不了', (t) => {
  const town = make();
  t.after(() => town.stop());
  daytime(town);
  town.avatars.join('m1', '127.0.0.1', { name: '花钱' });
  const L = town.life;
  const p = L.profile('m1');
  beside(town, 'm1', 'zhao');
  const shop = L.talk('m1', 'zhao', 'shop') as unknown as { shop: { tools: Array<{ skill: string; level: number; cost: number; rank: number }> } };
  const offer = shop.shop.tools.find((x) => x.skill === 'forage')!;
  assert.equal(offer.level, 1);
  assert.throws(() => L.tool('m1', 'zhao', 'forage'), /才用得顺手/);
  p.skills.forage = { rank: 1, exp: 0 };
  p.coin = offer.cost - 1;
  assert.throws(() => L.tool('m1', 'zhao', 'forage'), /铜钱不够/);
  p.coin = 1000;
  const r = L.tool('m1', 'zhao', 'forage');
  assert.equal(r.me.coin, 1000 - offer.cost);
  assert.equal(r.me.tools.forage, 1);
  assert.throws(() => L.tool('m1', 'zhao', 'forage'), /才用得顺手/, '下一级要四段');
  assert.throws(() => L.tool('m1', 'zhao', 'fishing'), /不打这种工具/, '鱼竿在何月那里');
  // 染坊
  assert.throws(() => L.dye('m1', 'zhao', 'indigo'), /不做染色/);
  beside(town, 'm1', 'sun');
  const coin = L.profile('m1').coin;
  const d = L.dye('m1', 'sun', 'indigo');
  assert.equal(d.me.coin, coin - spec.dyes!.list.find((x) => x.id === 'indigo')!.cost);
  assert.equal(town.avatars.mine('m1')!.look.trim, '#3f6f8f');
  assert.throws(() => L.dye('m1', 'sun', 'indigo'), /已经是/);
  // 重新现身（客户端传了自己的 trim 也没用）
  town.avatars.join('m1', '127.0.0.1', { name: '花钱', look: { trim: '#000000' } as never });
  assert.equal(town.avatars.mine('m1')!.look.trim, '#3f6f8f');
  town.avatars.join('m2', '127.0.0.2', { name: '白嫖', look: { trim: '#000000' } as never });
  assert.equal(town.avatars.mine('m2')!.look.trim, undefined, '没买过染色的不能自己指定镶边色');
  // 洗回原色
  L.dye('m1', 'sun', '');
  assert.equal(town.avatars.mine('m1')!.look.trim, undefined);
});

test('前端拿到 directors=false：导演类入口（沉浸、故事、关系网、建设编年史、决策、发布事件）收起', (t) => {
  const town = make();
  t.after(() => town.stop());
  const life = (town.initPayload() as { life: { directors: boolean; player: string } }).life;
  assert.equal(life.directors, false);
  assert.equal(life.player, '渡客');
  const hud = fs.readFileSync('public/js/hud.js', 'utf8');
  for (const label of ['沉浸模式', '关系网络', '故事面板', '建设与编年史', '决策队列', '发布事件']) {
    const line = hud.split('\n').find((l) => l.includes(`'${label}`))!;
    assert.ok(line, label);
  }
  assert.match(hud, /const god = !app\.quiet/);
  const css = fs.readFileSync('public/life.css', 'utf8');
  for (const id of ['#story-chip', '#btn-event', '#btn-build', '#btn-evolve', '#btn-graph']) assert.ok(css.includes(`body.quiet-world ${id}`), id);
  assert.doesNotMatch(fs.readFileSync('public/js/ui/auth.js', 'utf8').match(/app\.life \? `([^`]*)`/)![1]!, /化作心声|发布事件/);
});
