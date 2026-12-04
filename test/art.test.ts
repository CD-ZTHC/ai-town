// 程序化美术（docs/art-proc.md）：种子 → 部件 → 配色 的纯函数部分；画布部分由 browser-check 截图检查
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const { rng, hashStr } = await import('../public/js/art/rng.js');
const { ramp, tone, rgbToHsl, hexToRgb } = await import('../public/js/art/color.js');
const { resolveLook, SPR_W, SPR_H, layout } = await import('../public/js/art/character.js');
const { resolveBuilding, roofRatio } = await import('../public/js/art/building.js');
const C = await import('../public/js/art/catalog.js');

test('种子随机数：同一个种子同一串数，不同种子不同；带权重挑选只出现给定的值', () => {
  const a = rng('林晓雨'), b = rng('林晓雨'), c = rng('陈默');
  const xs = [a(), a(), a()];
  assert.deepEqual(xs, [b(), b(), b()]);
  assert.notDeepEqual(xs, [c(), c(), c()]);
  const r = rng(42);
  for (let i = 0; i < 200; i++) assert.ok(['x', 'y'].includes(r.weighted([['x', 3], ['y', 1]])));
  assert.equal(hashStr('abc'), hashStr('abc'));
});

test('色阶：暗部更暗且往冷色偏，亮部更亮；五级都是合法的 #rrggbb', () => {
  const r = ramp('#c0392b');
  for (const v of Object.values(r)) assert.match(v, /^#[0-9a-f]{6}$/);
  const hsl = (h: string) => rgbToHsl(hexToRgb(h) as [number, number, number]);
  const L = (h: string) => hsl(h)[2];
  assert.ok(L(r.deep) < L(r.shadow) && L(r.shadow) < L(r.base) && L(r.base) < L(r.light) && L(r.light) < L(r.glint));
  // 红色的暗部色相朝蓝紫（>300° 或往 250° 走）而不是朝黄
  const h = hsl(tone('#c0392b', -0.5))[0];
  assert.ok(h > 300 || h < 5, `暗部色相 ${h}`);
});

test('捏人：没写明的部件由种子决定且稳定；写明的不会被改；未知值退回默认', () => {
  const look = { skin: '#f3cfb3', hair: '#3a2a1a', hairStyle: 'ponytail', shirt: '#4a90d9', pants: '#4a4a5a', acc: ['glasses'] };
  const a = resolveLook(look, 'lin'), b = resolveLook(look, 'lin');
  assert.deepEqual({ ...a, acc: [...a.acc] }, { ...b, acc: [...b.acc] });
  assert.ok(Object.hasOwn(C.EYE_STYLES, a.eyes) && Object.hasOwn(C.OUTFITS, a.outfit));
  assert.equal(a.hairStyle, 'ponytail');
  assert.ok(a.acc.has('glasses'));
  const fixed = resolveLook({ ...look, eyes: 'smile', outfit: 'robe', build: 'tall' }, 'lin');
  assert.equal(fixed.eyes, 'smile'); assert.equal(fixed.outfit, 'robe'); assert.equal(fixed.build, 'tall');
  const bad = resolveLook({ ...look, hairStyle: '<x>', eyes: 'laser', build: 'giant' }, 'lin');
  assert.equal(bad.hairStyle, 'short'); assert.ok(Object.hasOwn(C.EYE_STYLES, bad.eyes)); assert.equal(bad.build, 'normal');
  // 不同的人（种子）至少在一部分部件上不一样
  const many = new Set(Array.from({ length: 30 }, (_, i) => { const s = resolveLook(look, `p${i}`); return `${s.eyes}|${s.outfit}|${s.trim}|${s.eyeColor}`; }));
  assert.ok(many.size > 15, `30 个人只有 ${many.size} 种组合`);
});

test('捏人白名单：服务端的发型 / 眼型 / 款式 / 体型都在前端目录里有画法', async () => {
  const av = await import('../server/avatars.ts');
  for (const k of av.HAIR_STYLES) assert.ok(Object.hasOwn(C.HAIR_STYLES, k), `发型 ${k}`);
  for (const k of av.EYE_STYLES) assert.ok(Object.hasOwn(C.EYE_STYLES, k), `眼型 ${k}`);
  for (const k of av.OUTFITS) assert.ok(Object.hasOwn(C.OUTFITS, k), `款式 ${k}`);
  for (const k of av.AV_BUILDS) assert.ok(Object.hasOwn(C.BUILDS, k), `体型 ${k}`);
  const v = av.avatarLook('#64b5f6', { hairStyle: 'twin', eyes: 'bright', outfit: 'dress', build: 'short' });
  assert.equal(v.hairStyle, 'twin'); assert.equal(v.eyes, 'bright'); assert.equal(v.outfit, 'dress'); assert.equal(v.build, 'short');
  const w = av.avatarLook('#64b5f6', { eyes: 'x', outfit: '<b>' } as never);
  assert.equal('eyes' in w, false); assert.equal('outfit' in w, false);
  const { normalizeLook } = await import('../server/kernel/look.ts');
  assert.equal(normalizeLook({ build: 'stout', eyes: 'almond', outfit: 'vest' }, 'x').build, 'stout');
  assert.equal(normalizeLook({ eyes: 'almond' }, 'x').eyes, 'almond');
  assert.equal('build' in normalizeLook({ build: 'giant' }, 'x'), false, '未知体型丢掉');
  assert.equal('outfit' in normalizeLook({ outfit: 'armor' }, 'x'), false);
});

test('房子：风格表 + 世界包 style + 种子；同一栋稳定，世界包写明的屋顶形制与材质优先', () => {
  const b = { id: 'house_lin', kind: 'house', x: 3, y: 4, w: 5, h: 4, roof: '#4a5560', door: { x: 5, y: 7 } };
  const r1 = resolveBuilding(b), r2 = resolveBuilding(b);
  assert.deepEqual({ ...r1, decor: [...r1.decor] }, { ...r2, decor: [...r2.decor] });
  assert.equal(r1.roof, 'eave');
  assert.ok(r1.decor.has('chimney'));
  const p = resolveBuilding({ ...b, id: 'x', kind: 'mill', style: { roofShape: 'thatch', material: 'stone', decor: ['ivy'] } });
  assert.equal(p.roof, 'thatch'); assert.equal(p.material, 'stone'); assert.deepEqual([...p.decor], ['ivy']);
  assert.equal(resolveBuilding({ ...b, kind: 'zzz' }).material, C.BUILDING_STYLES._default.material);
  for (const R of [r1, p]) { const k = roofRatio(R, b); assert.ok(k > 0.25 && k < 0.7); }
  for (const [kind, st] of Object.entries(C.BUILDING_STYLES)) for (const k of ['material', 'roof', 'window', 'door']) assert.ok((st as Record<string, unknown>)[k], `${kind}.${k}`);
});

test('树种：每种树至少一个亚种，树冠形状都有画法', () => {
  const crowns = new Set(['round', 'wide', 'tall', 'droop', 'tiers']);
  for (const k of ['oak', 'pine', 'sakura'] as const) {
    assert.ok(C.TREE_SPECIES[k].length >= 1, k);
    for (const sp of C.TREE_SPECIES[k] as Array<{ crown: string; leaf: string }>) { assert.ok(crowns.has(sp.crown), `${k}.${sp.crown}`); assert.match(sp.leaf, /^#[0-9a-f]{6}$/); }
  }
});

test('动画风人物：约 6.2 头身；裙装 / 长发是美少女身材，留胡子的是美少年身材；身形匀称（肩腰胯和四肢都够宽），四种体型相对差异仍在；靴子、呆毛随种子', () => {
  assert.equal(SPR_W, 20); assert.ok(SPR_H > 27 && SPR_H <= 36, '比旧的 20×27 高一截');
  const base = { skin: '#f3cfb3', hair: '#3a2a1a', shirt: '#4a90d9', pants: '#4a4a5a', acc: [] as string[] };
  assert.equal(resolveLook({ ...base, hairStyle: 'short', outfit: 'dress' }, 'a').fem, true);
  assert.equal(resolveLook({ ...base, hairStyle: 'long', outfit: 'tunic' }, 'a').fem, true);
  assert.equal(resolveLook({ ...base, hairStyle: 'long', outfit: 'tunic', acc: ['beard'] }, 'a').fem, false);
  assert.equal(resolveLook({ ...base, hairStyle: 'spiky', outfit: 'vest' }, 'a').fem, false);
  const S = Array.from({ length: 40 }, (_, i) => resolveLook(base, `x${i}`));
  assert.ok(S.some((s) => s.boots) && S.some((s) => !s.boots));
  assert.ok(S.some((s) => s.ahoge) && S.some((s) => !s.ahoge));
  for (const k of Object.keys(C.OUTFIT_SHAPES)) assert.ok(['hip', 'thigh', 'knee', 'calf', 'ankle'].includes((C.OUTFIT_SHAPES as Record<string, { hem: string }>)[k]!.hem), k);

  const m = (look: Record<string, unknown>) => layout(resolveLook({ ...base, ...look }, 'a'), 'down');
  const girl = m({ hairStyle: 'long', outfit: 'dress', build: 'normal' });
  const boy = m({ hairStyle: 'spiky', outfit: 'vest', build: 'normal' });
  const heads = (girl.foot - girl.top) / (girl.chin - girl.top);
  assert.ok(heads >= 5.7 && heads <= 6.8, `头身比 ${heads}`);
  assert.ok(girl.shw >= 2.65 && girl.ww >= 1.85 && girl.hw >= 2.45 && girl.lw >= 1.15, '美少女肩腰胯腿够宽');
  assert.ok(boy.shw > girl.shw && boy.ww > girl.ww && boy.lw > girl.lw, '美少年肩腰腿更宽一些');
  const stout = m({ hairStyle: 'long', outfit: 'dress', build: 'stout' });
  const tall = m({ hairStyle: 'long', outfit: 'dress', build: 'tall' });
  const short = m({ hairStyle: 'long', outfit: 'dress', build: 'short' });
  assert.ok(stout.shw > girl.shw && stout.ww > girl.ww && stout.hw > girl.hw && stout.lw > girl.lw, '敦实更宽');
  assert.equal(tall.shw, girl.shw);
  assert.ok(tall.foot - tall.top > girl.foot - girl.top, '高挑腿更长');
  assert.equal(short.shw, girl.shw); // 娇小用同一套宽度，绘制时整体缩小
});

test('染坊的镶边色：resolveLook 用 look.trim，其他部件不受影响（同一个人还是同一张脸）', async () => {
  const { resolveLook } = await import('../public/js/art/character.js');
  const look = { skin: '#f7d5bd', hair: '#8a5a2b', hairStyle: 'ponytail', shirt: '#c94f3d', pants: '#4a4a5a', acc: [] };
  const a = resolveLook(look, 'v1'), b = resolveLook({ ...look, trim: '#3f6f8f' }, 'v1');
  assert.equal(b.trim, '#3f6f8f');
  for (const k of ['eyes', 'outfit', 'shoes', 'eyeColor', 'boots', 'ahoge', 'fringe']) assert.deepEqual((b as Record<string, unknown>)[k], (a as Record<string, unknown>)[k], k);
  assert.equal(resolveLook({ ...look, trim: 'red;x' }, 'v1').trim, a.trim, '不是颜色就忽略');
});

test('游戏模式默认镜头拉近：桌面约 16 格宽、手机不小于 1.9 倍', () => {
  const src = fs.readFileSync('public/js/play.js', 'utf8');
  assert.match(src, /export const playZoom = \(w\) => Math\.max\(1\.9, Math\.min\(2\.8, w \/ \(16 \* TS\)\)\)/);
});
