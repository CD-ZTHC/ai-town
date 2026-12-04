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
  assert.equal(A.motion('craft', 0).i, 0); assert.equal(A.motion('craft', 3).i, 1);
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
