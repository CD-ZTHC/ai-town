// 动作帧与怪物 / 道具目录（docs/art-proc.md §动作）：姿势参数是纯函数；生成与缓存用一个假的画布验证（画面本身由 browser-check 截图检查）
import test from 'node:test';
import assert from 'node:assert/strict';

// 假画布：所有绘图调用都是空操作，够跑通生成管线、数一数生成了几张
let made = 0;
const ctxStub = (): any => {
  const fn: any = new Proxy(function () {}, { apply: () => ctx, get: (_t, k) => ctx[k as any] });
  const store: Record<string | symbol, unknown> = { globalAlpha: 1, lineWidth: 1 };
  const ctx: any = new Proxy(store, { get: (t, k) => (k in t ? t[k] : fn), set: (t, k, v) => ((t[k] = v), true) });
  return ctx;
};
(globalThis as any).document = { createElement: () => { made++; const c: any = { width: 0, height: 0 }; const g = ctxStub(); c.getContext = () => g; return c; } };

const A: any = await import('../public/js/art/character.js');
const M = await import('../public/js/art/monster.js');
const Pr = await import('../public/js/art/props.js');
const { MONSTER_PLANS: SERVER_PLANS } = await import('../server/kernel/adventure-spec.ts');
const { ACTION_POSES, actionPose }: any = await import('../public/js/art/catalog.js');
const { ACTS, TOOL_KINDS, STRIKER_KINDS, strikerGeo }: any = await import('../public/js/art/acts.js');
const fs = await import('node:fs');

test('动作：走路 / 跑步 6 帧，坐、采集、制作各有帧；走路两条腿交替，坐和采集把上身放低，跑步前倾、起伏更大', () => {
  assert.equal(A.POSES.walk, 6);
  assert.equal(A.POSES.run, 6);
  for (const p of ['stand', 'sit', 'gather', 'craft']) assert.ok(A.POSES[p] >= 1);
  const walk: any[] = [0, 1, 2, 3, 4, 5].map((i) => A.motion('walk', i, 'right'));
  assert.ok(walk.every((m: any) => m.kind === 'step'));
  // 相位均匀铺满一个周期：第 0 帧与第 3 帧正好差半圈（左右脚交换）
  assert.ok(Math.abs(walk[3].p - walk[0].p - Math.PI) < 1e-9);
  const bobs = walk.map((m: any) => m.bob);
  assert.ok(Math.max(...bobs) - Math.min(...bobs) > 0.2, '走路有起伏');
  const run: any[] = [0, 1, 2, 3, 4, 5].map((i) => A.motion('run', i, 'right'));
  assert.ok(run[0].lean > walk[0].lean && run[0].amp > walk[0].amp);
  assert.ok(Math.max(...run.map((m: any) => m.bob)) - Math.min(...run.map((m: any) => m.bob)) > Math.max(...bobs) - Math.min(...bobs));
  assert.ok(A.motion('sit').bob > 4 && A.motion('gather', 0).bob > 4, '坐 / 蹲下时上身下沉');
  assert.equal(A.motion('craft', 0).f, 0); assert.equal(A.motion('craft', 3).f, 1);
  assert.equal(A.motion('stand').bob, 0);
  // 正面 / 背面不前倾
  assert.equal(A.motion('run', 1, 'down').lean, 0);
});

test('动作帧按需生成：一开始只有 4 张站姿；用到才画、画过就缓存；向左由向右镜像；超出每帧预算先用站姿顶上', () => {
  const look = { skin: '#f7d5bd', hair: '#5a3a22', hairStyle: 'long', shirt: '#d62c2c', pants: '#4a4a5a', acc: [] };
  const spr = A.buildCharacter(look, 't1');
  assert.equal(spr.built, 4);
  const w1 = spr.frame('walk', 'right', 1);
  assert.equal(spr.built, 5);
  assert.equal(spr.frame('walk', 'right', 7), w1, '帧号按周期取模');
  assert.equal(spr.built, 5);
  spr.frame('walk', 'left', 1);
  assert.equal(spr.built, 6);
  assert.equal(w1.lw, A.SPR_W); assert.equal(w1.lh, A.SPR_H);
  // 预算用完：返回站姿，不新增
  A.artBudget(-1);
  const stand = spr.frame('stand', 'down', 0);
  assert.equal(spr.frame('sit', 'down', 0), stand);
  assert.equal(spr.built, 6);
  A.artBudget(1e9);
  assert.notEqual(spr.frame('sit', 'down', 0), stand);
  // 未知姿势 / 方向退回站姿；旧接口 down/up/right/left 仍是 3 帧
  assert.equal(spr.frame('dance', 'down', 2), stand);
  assert.equal(spr.down.length, 3);
});

test('怪物：前后端体型一致；配色有默认也能覆盖；小部件由外观决定（同一外观稳定、换个配色就换一只）；每种 3 方向 × 4 帧 + 镜像', () => {
  assert.deepEqual([...M.MONSTER_PLANS].sort(), [...SERVER_PLANS].sort());
  const p = M.paletteOf({ bodyPlan: 'blob' });
  for (const v of Object.values(p)) assert.match(v as string, /^#[0-9a-f]{6}$/);
  assert.equal(M.paletteOf({ bodyPlan: 'blob', palette: { body: '#123456' } }).body, '#123456');
  assert.equal(M.paletteOf({ bodyPlan: 'wisp', glow: '#abcdef' }).glow, '#abcdef', '异界生物的 glow 写法');
  const look = { bodyPlan: 'beast', palette: { body: '#7a6a5a' } };
  assert.deepEqual(M.monsterParts(look), M.monsterParts({ ...look }));
  const variants = new Set(['#111111', '#222222', '#333333', '#444444', '#555555', '#666666'].map((c) => JSON.stringify(M.monsterParts({ bodyPlan: 'beast', palette: { body: c } }))));
  assert.ok(variants.size >= 3, `换配色会换部件（${variants.size} 种）`);
  for (const plan of M.MONSTER_PLANS) {
    const s: any = M.buildMonster({ bodyPlan: plan, pattern: 'spots' });
    for (const d of ['down', 'up', 'right', 'left']) { assert.equal(s[d].length, 4, `${plan} ${d}`); assert.equal(s[d][3].lw, M.MON_W); }
    assert.ok(s.palette);
  }
});

test('道具目录：每种道具画一次就缓存（同参数同一张图），带相对格子的范围 box', () => {
  const calls = [
    () => Pr.lamp(true), () => Pr.lamp(false), () => Pr.stall(96, '#d9534f'), () => Pr.balloonEnvelope(), () => Pr.balloonBasket(), () => Pr.balloonPile(),
    () => Pr.moonwell(), () => Pr.crystal(0.4), () => Pr.moonflower(0.7), () => Pr.lily(0.9), () => Pr.deadwood(false), () => Pr.post(), () => Pr.station('stove'), () => Pr.station('loom'), () => Pr.station('bench'),
  ];
  for (const f of calls) {
    const a = f(), before = made, b = f();
    assert.equal(a, b);
    assert.equal(made, before, '第二次不再新建画布');
    assert.equal(a.box.length, 4);
    assert.ok(a.box[2] > a.box[0] && a.box[3] > a.box[1]);
  }
  assert.notEqual(Pr.lamp(true), Pr.lamp(false), '夜里换亮灯');
});

// 加了新的生活技能 / 能力 / 工作地点却忘了配动作，这里会失败：去 catalog.js 的 ACTION_POSES 登记（需要新姿势就在 acts.js 加一行）
const worlds = fs.readdirSync('worlds').filter((d) => fs.existsSync(`worlds/${d}/world.json`));
const json = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8'));
const pose = (p: string | null, what: string) => { assert.ok(p && p in A.POSES, `${what} 没有对应的动作（${p}）`); return p; };

test('生活系统：每个技能、采集点、工作台、吃喝都有动作，六种技能动作各不相同', () => {
  for (const w of worlds.filter((d) => fs.existsSync(`worlds/${d}/life.json`))) {
    const L = json(`worlds/${w}/life.json`);
    const bySkill = Object.keys(L.skills).map((k) => pose(actionPose('life', k), `${w} 技能 ${k}`));
    assert.equal(new Set(bySkill).size, bySkill.length, `${w} 每种技能一个样子`);
    for (const [k, d] of Object.entries<any>(L.nodes)) pose(actionPose('life', k) || actionPose('life', d.skill), `${w} 采集点 ${k}`);
    for (const [k, d] of Object.entries<any>(L.stations)) pose(actionPose('life', k) || actionPose('life', d.skill), `${w} 工作台 ${k}`);
  }
  pose(actionPose('life', 'eat'), '吃喝');
});

test('每个世界的能力、每位居民干活的地点都有动作；登记的动作都存在', () => {
  for (const w of worlds) {
    const W = json(`worlds/${w}/world.json`);
    for (const ab of W.abilities || []) pose(actionPose('ability', ab.id), `${w} 能力 ${ab.id}`);
    for (const p of (W.personas || []).filter((p: any) => p.work && p.kind !== 'creature')) pose(actionPose('place', p.work), `${w} ${p.id} 的工作地点 ${p.work}`);
  }
  for (const g of Object.values<any>(ACTION_POSES)) for (const [k, p] of Object.entries<any>(g)) pose(p, k);
});

test('每个动作每个方向每一帧都画得出来（两只手都有位置表，工具有画法）', () => {
  for (const [k, a] of Object.entries<any>(ACTS)) {
    assert.ok(a.S.length && a.F.length, k);
    if (a.tool) assert.ok(TOOL_KINDS.includes(a.tool), `${k} 的工具 ${a.tool}`);
  }
  const spr = A.buildCharacter({ skin: '#f7d5bd', hair: '#5a3a22', hairStyle: 'bun', shirt: '#3f6f8f', pants: '#4a4a5a', acc: [], outfit: 'robe' }, 'acts');
  A.artBudget(1e9);
  const before = spr.built;
  let n = 0;
  for (const [p, f] of Object.entries<number>(A.POSES)) for (const d of ['down', 'up', 'right', 'left']) for (let i = 0; i < f; i++) { spr.frame(p, d, i); n++; }
  assert.equal(spr.built - before, n - 4, '每一帧都单独生成（站姿已经有了）');
});

// 工具朝向：斧、锄、镰刀的刃朝挥动的前方（挥动 = 角度随帧增大），头在柄的远端；镜像的手整体翻过来画，所以只要检查不翻的这一边
test('敲砍类工具：刃口在柄端、朝挥动的前方（向右的侧面帧里，高举时刃口在头柄的前方而不是身后）', () => {
  const h: [number, number] = [10, 10];
  for (const kind of STRIKER_KINDS) for (const a of [-2.3, -1.6, -0.6, 0.4, 1.2, 2.6]) {
    const G = strikerGeo(kind, h, a), ux = Math.cos(a), uy = Math.sin(a);
    const m = [(G.edge[0][0] + G.edge[1][0]) / 2, (G.edge[0][1] + G.edge[1][1]) / 2];
    const rel = [m[0] - G.end[0], m[1] - G.end[1]];
    assert.ok(rel[0] * Math.cos(a + Math.PI / 2) + rel[1] * Math.sin(a + Math.PI / 2) > 1, `${kind} 刃口在挥动前方`);
    assert.ok(Math.abs(rel[0] * ux + rel[1] * uy) < 0.5, `${kind} 刃口与柄垂直`);
    assert.ok((G.end[0] - h[0]) * ux + (G.end[1] - h[1]) * uy > 1, `${kind} 头在柄的远端`);
  }
  // 具体到「伐木」：每个侧面帧里，刃口都在转向挥动方向的一侧；高举帧（柄朝后上）刃口朝前上
  const chop = ACTS.chop, up = chop.ang.findIndex((a: number) => Math.sin(a) < -0.5);
  assert.ok(up >= 0 && Math.cos(chop.ang[up]) < 0, '高举帧柄朝后上');
  const G = strikerGeo('axe', h, chop.ang[up]);
  assert.ok(G.edge[0][0] > G.end[0] && G.edge[1][0] > G.end[0], '高举时刃口在柄端的前方（右）');
  assert.equal(ACTS.chop.tool, 'axe'); assert.equal(ACTS.sickle.tool, 'sickle'); assert.equal(ACTS.hoe.tool, 'hoe');
  // 每个带工具的动作：工具朝向表和帧数一致
  for (const [k, a] of Object.entries<any>(ACTS)) if (a.tool) { assert.equal(a.ang.length, a.n, `${k} ang`); assert.equal(a.fang.length, a.n, `${k} fang`); }
});
