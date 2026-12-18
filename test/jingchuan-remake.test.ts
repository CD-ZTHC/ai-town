// 镜川重做：layout-v1 新地图、8 位原创居民、生活数据引用完整、建筑 style 透传、交易参数严格类型
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { loadPack, packSpec } = await import('../server/worlds/pack.ts');
const { loadLife } = await import('../server/life/spec.ts');
const { layoutProblems, solveLayout } = await import('../server/worldgen/layout.ts');
const { validateSpec } = await import('../server/kernel/spec.ts');
const { T } = await import('../server/worldgen/tiles.ts');
const { Town } = await import('../server/sim.ts');
const { LifeError } = await import('../server/life/errors.ts');

const DIR = path.resolve('worlds/jingchuan');
const JC = loadPack(DIR);
const life = loadLife('jingchuan')!;
const townRegion = JC.map.regions.find((r: { id: string }) => r.id === 'town')!;

function mk() {
  return new Town({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'town-jc-re-')), worldId: 'jingchuan', pack: JC, instantTalk: true, mods: [], seed: 7 });
}

test('镜川地图：主区域改用 layout-v1，72×46，六个地貌区域，layoutProblems 为 0，规格校验通过', () => {
  assert.equal(townRegion.generator, 'layout-v1');
  assert.equal(townRegion.name, '镜川');
  assert.deepEqual(townRegion.size, [72, 46]);
  assert.equal(townRegion.seed, 20261218);
  assert.equal(townRegion.gate, 'ruin_gate');
  const areas = townRegion.areas as Array<{ id: string; biome: string }>;
  assert.equal(areas.length, 6);
  assert.deepEqual(areas.map((a) => a.biome).sort(), ['autumn', 'castle', 'forest', 'lake', 'old_town', 'ruins']);
  const links = townRegion.links as Array<{ from: string; to: string }>;
  const seen = new Set([areas[0]!.id]);
  for (let changed = true; changed;) { changed = false; for (const l of links) { if (seen.has(l.from) !== seen.has(l.to)) { seen.add(l.from); seen.add(l.to); changed = true; } } }
  assert.equal(seen.size, 6, '六个区域全部连通');
  const spec = packSpec(JC);
  assert.deepEqual(layoutProblems(townRegion as never, spec), []);
  assert.deepEqual(validateSpec(spec), []);
  const moon = JC.map.regions.find((r: { id: string }) => r.id === 'moonrealm')!;
  assert.equal(moon.generator, 'moonrealm-v1');
  assert.equal(moon.name, '星渊回廊');
  assert.equal(moon.open, true);
});

test('镜川地图：layout-v1 建筑的 style（roofShape / material / decor）与 roof / wall 完整出现在 init.world.buildings', () => {
  const town = mk();
  const init = town.initPayload() as unknown as { world: { buildings: Array<{ id: string; roof: string; wall: string; style?: { roofShape?: string; material?: string; decor?: string[] } }> } };
  const solved = solveLayout(townRegion as never).buildings;
  assert.ok(solved.length >= 16);
  for (const b of solved) {
    const got = init.world.buildings.find((x) => x.id === b.id);
    assert.ok(got, 'init 里有建筑 ' + b.id);
    assert.deepEqual(got!.style, b.style, b.id + ' 的 style 原样透传');
    assert.equal(got!.roof, b.roof);
    assert.equal(got!.wall, b.wall);
  }
  const by = (id: string) => init.world.buildings.find((b) => b.id === id)!.style!;
  assert.deepEqual(by('guild_hall'), { roofShape: 'spire', decor: ['banner'], material: 'stone' });
  assert.deepEqual(by('general_store'), { roofShape: 'gable', decor: ['awning', 'sign'], material: 'wood' });
  assert.deepEqual(by('sanctuary'), { roofShape: 'dome', decor: ['flowers'], material: 'plaster' });
  assert.equal(by('bakery_mill').roofShape, 'thatch');
  assert.equal(init.world.buildings.length, solved.length, '旧的云溪建筑不再叠在新地图上');
});

test('镜川居民：8 位原创 NPC，住家都以 home_ 开头，工作与住家地点都存在', () => {
  const want: Record<string, [string, string, string]> = {
    garrick: ['加里克', 'blacksmith', 'home_garrick'], seraphina: ['塞拉菲娜', 'sanctuary', 'home_seraphina'],
    lyra: ['莱拉', 'bards_inn', 'home_lyra'], orion: ['奥利安', 'alchemy_tower', 'home_orion'],
    talia: ['塔莉亚', 'windmill_farm', 'home_talia'], bren: ['布伦', 'guild_hall', 'home_bren'],
    mira: ['米拉', 'general_store', 'home_mira'], rowan: ['罗文', 'mirror_quay', 'home_rowan'],
  };
  const ps = JC.world.personas as Array<{ id: string; name: string; work: string; home: string }>;
  assert.deepEqual(ps.map((p) => p.id).sort(), Object.keys(want).sort());
  const town = mk();
  for (const p of ps) {
    assert.deepEqual([p.name, p.work, p.home], want[p.id]);
    assert.ok(p.home.startsWith('home_'), p.id + ' 的住家以 home_ 开头');
    assert.ok(town.findLocation(p.home), p.home + ' 存在');
    assert.ok(town.findLocation(p.work), p.work + ' 存在');
    assert.ok(town.spec.buildings.some((b) => b.id === p.home), p.home + ' 是建筑');
  }
  for (const b of town.spec.buildings.filter((b) => /家$|小屋$/.test(b.name))) assert.ok(b.id.startsWith('home_'), b.id + ' 是住家');
  assert.equal(JC.world.voice.spawn, 'hearth_plaza');
  assert.equal(town.avatars.spawnPoint().spawn, 'hearth_plaza');
});

test('镜川生活数据：节点、工作台、诊所、护士、居民、工具与染坊卖家、怪物出没地都指向真实地点与居民，且节点按数量全部放出来', () => {
  const town = mk();
  const L = town.life!;
  L.ensureLayout();
  const personas = new Set((JC.world.personas as Array<{ id: string }>).map((p) => p.id));
  for (const [id, n] of Object.entries(life.nodes)) {
    assert.ok(town.findLocation(n.at), '节点 ' + id + ' 的地点 ' + n.at + ' 存在');
    assert.equal(L.nodes.filter((s) => s.def === id).length, n.count, '节点 ' + id + ' 放出 ' + n.count + ' 个');
  }
  for (const [id, s] of Object.entries(life.stations)) {
    assert.ok(town.findLocation(s.at), '工作台 ' + id + ' 的地点 ' + s.at + ' 存在');
    assert.ok(L.stations.some((x) => x.id === id), '工作台 ' + id + ' 放出来了');
  }
  assert.equal(life.combat!.clinic, 'sanctuary');
  assert.ok(town.findLocation(life.combat!.clinic));
  assert.equal(life.combat!.nurse, 'seraphina');
  assert.ok(personas.has(life.combat!.nurse!));
  assert.deepEqual(Object.keys(life.npcs).sort(), [...personas].sort(), '生活居民与世界居民一一对应');
  for (const [sk, t] of Object.entries(life.tools)) assert.ok(personas.has(t.npc), '工具 ' + sk + ' 的卖家 ' + t.npc);
  assert.ok(personas.has(life.dyes!.npc));
  for (const [id, m] of Object.entries(life.monsters)) for (const h of m.haunts) {
    assert.ok(town.findLocation(h), '怪物 ' + id + ' 的出没地 ' + h + ' 存在');
    assert.equal(town.locRegion(h), m.region || 'town', '怪物 ' + id + ' 的出没地 ' + h + ' 在它所在的区域');
    assert.ok(town.spec.creatures![id], '怪物 ' + id + ' 有生物定义');
  }
  assert.equal(life.skills.windmill.combat?.kind, 'spin');
  assert.equal(life.skills.firefly.combat?.chargesMax, 3);
  assert.ok(life.monsters.day_hare && life.monsters.day_fox && life.monsters.shade_wisp);
  assert.equal(life.monsters.moon_wisp.region, 'moonrealm');
});

test('镜川钓点：water 节点放出来的位置旁边确实有水', () => {
  const town = mk();
  const L = town.life!;
  L.ensureLayout();
  const water = Object.entries(life.nodes).filter(([, n]) => n.water);
  assert.ok(water.length >= 1);
  for (const [id, n] of water) {
    assert.equal(n.at, 'mirror_quay');
    const spots = L.nodes.filter((s) => s.def === id);
    assert.ok(spots.length >= 1, id + ' 至少放出一个');
    for (const s of spots) {
      const w = town.worldOf(s.region);
      const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => { const t = w.tiles[(s.y + dy!) * w.W + s.x + dx!]; return t === T.WATER || t === T.DEEP; });
      assert.ok(near, s.id + ' (' + s.x + ',' + s.y + ') 旁边有水');
    }
  }
});

test('镜川世界包：全目录没有云溪人物、旧地名与节日残留；文案换成镜川', () => {
  const files = fs.readdirSync(DIR).filter((f) => fs.statSync(path.join(DIR, f)).isFile());
  const all = files.map((f) => fs.readFileSync(path.join(DIR, f), 'utf8')).join('\n');
  for (const bad of ['林晓雨', '陈守义', '陈大山', '赵铁柱', '周慧', '何月', '孙浩', '苏晚晴', '王伯', '孙秀兰', '苏墨', '王小乐', '孙婆婆', '云溪', '萤火节', '月之渡口', '暗月', '陈家农场', '星光咖啡馆', '樱花公园', '镜湖码头', 'yunxi-v1']) {
    assert.ok(!all.includes(bad), '没有「' + bad + '」');
  }
  assert.equal(JC.world.voice.ui.tagline, '风车正在转动，炉火刚刚点亮……');
  assert.equal(life.world.player, '旅人');
  assert.equal(life.world.coin, '银币');
  assert.notEqual(JC.world.listed, false);
  assert.deepEqual(JC.world.calendar.events, []);
});

test('新旅人建档日志：镜川用 life.world.arrival；云溪镇没写 arrival，仍是「从镜湖码头上了岸」', () => {
  const town = mk();
  town.life!.profile('u-arrive', '阿川');
  const logs = (town.initPayload() as { logs: Array<{ text: string } | string> }).logs.map((l) => (typeof l === 'string' ? l : l.text)).join('\n');
  assert.ok(logs.includes('旅人「阿川」循着星光来到了风车广场'), logs);
  assert.ok(!logs.includes('镜湖码头'));
  const yx = loadLife('yunxi')!;
  assert.equal(yx.world.arrival, undefined);
});

test('交易参数严格类型：offer 的 coin / tier / n 只认有限整数，item 只认字符串；ready 只认布尔', () => {
  const clock = 5_000_000;
  const town = new Town({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'town-jc-tt-')), worldId: 'jingchuan', pack: JC, instantTalk: true, mods: [], seed: 4, now: () => clock });
  const a = town.avatars.join('ua', '1.1.1.1', { name: '阿甲' }), b = town.avatars.join('ub', '1.1.1.2', { name: '阿乙' });
  const s = town.findLocation('hearth_plaza')!.spots![0]!;
  Object.assign(a, { x: s.x, y: s.y, region: 'town', path: [] });
  Object.assign(b, { x: s.x + 1, y: s.y, region: 'town', path: [] });
  const L = town.life!, pa = L.profile('ua'), pb = L.profile('ub');
  pa.coin = 100; pb.coin = 50; pa.bag = [{ item: 'herb', tier: 1, n: 5 }];
  const tr = L.trade;
  const id = (tr.invite('ua', b.id) as unknown as { trade: { id: string } }).trade.id;
  tr.accept('ub', id);
  const bad = (fn: () => unknown) => assert.throws(fn, (e: Error & { status?: number }) => e instanceof LifeError && e.status === 400);
  for (const coin of ['10', 'abc', '', NaN, Infinity, -Infinity, 1.5, -1, true, {}, [5], '0x10']) bad(() => tr.offer('ua', id, coin, []));
  for (const tier of ['1', NaN, Infinity, 1.5, true, null]) bad(() => tr.offer('ua', id, 0, [{ item: 'herb', tier, n: 1 }]));
  for (const n of ['1', NaN, Infinity, 1.5, true, null]) bad(() => tr.offer('ua', id, 0, [{ item: 'herb', tier: 1, n }]));
  for (const item of [1, null, {}, ['herb']]) bad(() => tr.offer('ua', id, 0, [{ item, tier: 1, n: 1 }]));
  bad(() => tr.offer('ua', id, 0, [null]));
  bad(() => tr.offer('ua', id, 0, ['herb']));
  const snap = () => (tr.view('ua') as { myOffer: unknown }).myOffer;
  assert.deepEqual(snap(), { coin: 0, items: [] }, '非法输入不改提案');
  tr.offer('ua', id, undefined, [{ item: 'herb', tier: 1 }]);
  assert.deepEqual(snap(), { coin: 0, items: [{ item: 'herb', tier: 1, n: 1 }] }, '不填 coin 当 0，不填 tier / n 用默认');
  tr.offer('ua', id, 10, [{ item: 'herb', tier: 1, n: 2 }]);
  assert.deepEqual(snap(), { coin: 10, items: [{ item: 'herb', tier: 1, n: 2 }] });
  for (const r of ['true', 'false', 1, 0, null, undefined, {}, 'yes']) bad(() => tr.ready('ua', id, r));
  assert.equal((tr.view('ua') as { myReady: boolean }).myReady, false, '非法确认不生效');
  tr.ready('ua', id, false);
  assert.equal((tr.view('ua') as { state: string }).state, 'open');
});
