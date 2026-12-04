// 叙事级（P2）调用减量：核心居民隔天写日记、反思门槛与间隔走世界参数、生活玩法不推动反思、旁白 / 区域推演登记了级别
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Town as TownT } from '../server/sim.ts';

const { SETTINGS } = await import('../server/settings/schema.ts');
for (const k of Object.keys(SETTINGS)) delete process.env[k];
const { Town } = await import('../server/sim.ts');
const { loadPack, packSpec } = await import('../server/worlds/pack.ts');
const { validateSpec } = await import('../server/kernel/spec.ts');
const R = await import('../server/life/rules.ts');

const YX = loadPack(path.resolve('worlds/yunxi'));
let clock = 7_000_000;
const make = (pack = YX) => new Town({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'town-p2-')), worldId: 'yunxi', pack, instantTalk: true, mods: [], seed: 5, now: () => clock });
const at = (town: TownT, day: number, hm: number) => { town.t = (day - 1) * 1440 + hm; };

/** 把写日记 / 整理记忆换成记账，不真调模型 */
function spyDiary(town: TownT) {
  const diary: Array<[string, number]> = [], condensed: string[] = [];
  Object.assign(town, {
    writeDiary: async (a: { id: string }, days = 1) => { diary.push([a.id, days]); },
    condenseMemories: async (a: { id: string }) => { condensed.push(a.id); },
  });
  return { diary, condensed };
}

test('规格：云溪隔天写日记，只有四位核心居民写；反思门槛 70、间隔 240；写错的会被校验拦下', () => {
  const sp = packSpec(YX);
  assert.equal(sp.rhythm!.diaryEvery, 2);
  assert.deepEqual(sp.rhythm!.diaryCast, ['lin', 'su', 'wang', 'he']);
  assert.ok(sp.params.reflectThreshold >= 60 && sp.params.reflectThreshold <= 80);
  assert.equal(sp.params.reflectGap, 240);
  assert.deepEqual(validateSpec(sp), []);
  const bad = structuredClone(sp);
  bad.rhythm = { ...bad.rhythm, diaryEvery: 0, diaryCast: ['ghost'] };
  bad.params.reflectGap = 5;
  const errs = validateSpec(bad).join('\n');
  assert.match(errs, /diaryEvery/);
  assert.match(errs, /未知居民：ghost/);
  assert.match(errs, /params\.reflectGap/);
});

test('日记：单数日不写、双数日只有核心居民写两天的；记忆照常每晚整理', async (t) => {
  const town = make();
  t.after(() => town.stop());
  const { diary, condensed } = spyDiary(town);
  Object.assign(town.flags, { plannedDay: 99, pressureDay: 99, newsDay: 99 });
  const people = town.agents.filter((a) => a.kind !== 'creature').map((a) => a.id);
  at(town, 1, 22 * 60 + 20); town.dailyHooks();
  assert.equal(diary.length, 0, '第一天不写');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(condensed.sort(), [...people].sort());
  at(town, 2, 22 * 60 + 20); town.dailyHooks();
  assert.deepEqual(diary.map(([id]) => id).sort(), ['he', 'lin', 'su', 'wang']);
  assert.ok(diary.every(([, d]) => d === 2), '一篇写两天');
  town.dailyHooks();
  assert.equal(diary.length, 4, '同一晚不重复写');
});

test('日记：没列核心居民的世界每晚都写，但配角（外来的旅人）不写', (t) => {
  const pack = structuredClone(YX);
  pack.world.rhythm = { plan: '05:30', diary: '22:15', chronicle: '22:45' };
  const town = make(pack);
  t.after(() => town.stop());
  const { diary } = spyDiary(town);
  Object.assign(town.flags, { plannedDay: 99, pressureDay: 99, newsDay: 99 });
  town.agents[0]!.tier = 'support';
  at(town, 1, 22 * 60 + 20); town.dailyHooks();
  const expect = town.agents.filter((a) => a.kind !== 'creature' && a.tier !== 'support').map((a) => a.id);
  assert.deepEqual(diary.map(([id]) => id).sort(), expect.sort());
  assert.ok(!diary.some(([id]) => id === town.agents[0]!.id));
});

test('反思：攒够门槛也要隔够世界参数里的 reflectGap 才会反思', async (t) => {
  const town = make();
  t.after(() => town.stop());
  let asked = 0;
  Object.assign(town, { think: async () => { asked++; return { insights: [] }; } });
  const a = town.agents.find((x) => x.tier !== 'support')!;
  town.t = 2000;
  Object.assign(a, { importanceAcc: 100, lastReflectT: 2000 - 200 });
  await town.maybeReflect(a);
  assert.equal(asked, 0, '200 分钟 < 240');
  a.lastReflectT = 2000 - 250;
  await town.maybeReflect(a);
  assert.equal(asked, 1);
  Object.assign(a, { importanceAcc: 60, lastReflectT: 0 });
  await town.maybeReflect(a);
  assert.equal(asked, 1, '60 < 70 门槛');
});

test('生活玩法（采集、制作、卖、送、委托、工具、染色）不写居民记忆，不推动反思', (t) => {
  const town = make();
  t.after(() => town.stop());
  town.t = Math.floor(town.t / 1440) * 1440 + 17 * 60;
  town.avatars.join('p1', '127.0.0.1', { name: '试玩' });
  const L = town.life, w = L.world()!, p = L.profile('p1');
  const before = new Map(town.agents.map((a) => [a.id, [a.memories.length, a.importanceAcc]]));
  const stand = (o: { x: number; y: number; region?: string }) => Object.assign(town.avatars.mine('p1')!, { x: o.x, y: o.y, region: o.region || 'town' });
  const beside = (npc: string) => { const a = town.byId[npc]!; Object.assign(a, { inside: null, status: 'idle', region: 'town' }); stand({ x: a.x + 1, y: a.y }); };
  for (const n of w.nodes.slice(0, 6)) { stand(n); clock += 1000; p.stamina = 50; try { L.gather('p1', n.id); } catch { /* 采空或段位不够都行 */ } }
  R.addItem(p.bag, 'herb', 1, 6);
  stand(w.stations.find((s) => s.def === 'stove')!);
  for (let i = 0; i < 3; i++) { clock += 1000; p.stamina = 50; try { L.craft('p1', 'herb_tea'); } catch { /* 失败也算玩过 */ } }
  R.addItem(p.bag, 'herb_tea', 1, 2);
  beside('lin');
  L.sell('p1', 'lin', 'herb_tea', 1, 1);
  try { L.gift('p1', 'lin', 'herb_tea', 1); } catch { /* 今天送过也行 */ }
  beside('wang');
  const info = L.talk('p1', 'wang', 'job') as unknown as { job: { need: Record<string, number> } | null };
  if (info.job) { L.job('p1', 'wang', 'take'); for (const [id, n] of Object.entries(info.job.need)) R.addItem(p.bag, id, 2, n); L.job('p1', 'wang', 'turnin'); }
  p.coin = 1000; p.skills.forage = { rank: 1, exp: 0 };
  beside('zhao'); L.tool('p1', 'zhao', 'forage');
  beside('sun'); L.dye('p1', 'sun', 'indigo');
  for (const a of town.agents) assert.deepEqual([a.memories.length, a.importanceAcc], before.get(a.id), `${a.name} 的记忆没被生活玩法改动`);
});
