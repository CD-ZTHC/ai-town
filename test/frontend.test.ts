// 前端的纯函数（不依赖 DOM，在 Node 里直接导入）：拆分前后行为保持一致
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { h2, vnoise, hexToRgb, mix, lerp, clamp01, skyAt, Renderer, TS } from '../public/js/render.js';
import { esc, fmtTime, sparkline, bodyHTML } from '../public/js/ui.js';

test('噪声：确定、落在 0~1、相邻格子连续', () => {
  assert.equal(h2(3, 4, 1), h2(3, 4, 1));
  assert.notEqual(h2(3, 4, 1), h2(4, 3, 1));
  for (let i = 0; i < 200; i++) {
    const v = vnoise(i * 0.37, i * 0.21, 7);
    assert.ok(v >= 0 && v <= 1, `vnoise 越界：${v}`);
    assert.ok(h2(i, -i, 3) >= 0 && h2(i, -i, 3) < 1);
  }
  // 在整数格点上等于格点的哈希值；格点之间平滑变化
  assert.equal(vnoise(5, 9, 2), h2(5, 9, 2));
  assert.ok(Math.abs(vnoise(5.001, 9, 2) - vnoise(5, 9, 2)) < 0.01);
});

test('颜色：hex 解析、插值（夹在 0~1）', () => {
  assert.deepEqual(hexToRgb('#ff8000'), [255, 128, 0]);
  assert.equal(mix('#000000', '#ffffff', 0.5), 'rgb(128,128,128)');
  assert.equal(mix('#000000', '#ffffff', 2), 'rgb(255,255,255)');
  assert.equal(mix('#102030', '#102030', 0.3), 'rgb(16,32,48)');
  assert.equal(lerp(2, 4, 0.25), 2.5);
  assert.deepEqual([clamp01(-1), clamp01(0.4), clamp01(9)], [0, 0.4, 1]);
});

test('天色：白天亮、深夜暗、黄昏偏暖、清晨偏粉，坏天气更暗', () => {
  const noon = skyAt(12 * 60, 'sunny');
  assert.deepEqual(noon, { dark: 0, warm: 0, pink: 0, night: false });
  const night = skyAt(23 * 60, 'sunny');
  assert.equal(night.dark, 0.66);
  assert.equal(night.night, true);
  assert.ok(skyAt(17.5 * 60, 'sunny').warm > 0.4);
  assert.ok(skyAt(5.5 * 60, 'sunny').pink > 0.7);
  assert.ok(skyAt(12 * 60, 'storm').dark > skyAt(12 * 60, 'rain').dark);
  assert.ok(skyAt(12 * 60, 'storm').dark > 0);
  assert.equal(skyAt(12 * 60, 'unknown-weather').dark, 0);
  for (let m = 0; m < 1440; m += 7) {
    const s = skyAt(m, 'storm');
    assert.ok(s.dark >= 0 && s.dark <= 0.78, `第 ${m} 分钟 dark=${s.dark}`);
  }
});

test('坐标换算：世界 ↔ 屏幕互逆，镜头中心在屏幕中央', () => {
  const r = Object.create(Renderer.prototype);
  Object.assign(r, { vw: 1200, vh: 800 });
  const cam = { x: 40 * TS, y: 20 * TS, zoom: 1.5 };
  assert.deepEqual(r.worldToScreen(cam.x, cam.y, cam), [600, 400]);
  const [sx, sy] = r.worldToScreen(123, 456, cam);
  const [wx, wy] = r.screenToWorld(sx, sy, cam);
  assert.ok(Math.abs(wx - 123) < 1e-9 && Math.abs(wy - 456) < 1e-9);
  r.hits = [{ id: 'a', x: 0, y: 0, w: 10, h: 10 }, { id: 'b', x: 5, y: 5, w: 10, h: 10 }];
  assert.equal(r.hitTest(7, 7), 'b', '后画的在上面');
  assert.equal(r.hitTest(2, 2), 'a');
  assert.equal(r.hitTest(50, 50), null);
});

test('界面文本：转义、时间格式', () => {
  assert.equal(esc(`<img src=x onerror="a('b')">&`), '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;');
  assert.equal(esc(null), '');
  assert.equal(fmtTime(0), '00:00');
  assert.equal(fmtTime(9 * 60 + 5), '09:05');
  assert.equal(fmtTime(1440 + 23 * 60 + 59.9), '23:59');
});

test('张力曲线：空数据给提示；有数据时两条折线落在画布内', () => {
  assert.match(sparkline([]), /张力曲线会在整点更新/);
  const svg = sparkline([{ v: 0, target: 50 }, { v: 100, target: 50 }, { v: 150, target: -5 }]);
  const lines = [...svg.matchAll(/points="([^"]+)"/g)].map((m) => m[1].split(' ').map((p) => p.split(',').map(Number)));
  assert.equal(lines.length, 2);
  for (const pts of lines) for (const [x, y] of pts) assert.ok(x >= 0 && x <= 680 && y >= 0 && y <= 90, `${x},${y}`);
  assert.deepEqual(lines[1][0], [0, 90]);
  assert.deepEqual(lines[1][1], [340, 0]);
  assert.match(sparkline([{ v: 30, target: 30 }]), /points="340\.0,63\.0"/, '只有一个点时画在中间');
});

test('居民状态卡：体力勇气条夹在 0~100，物品与能力都经过转义', () => {
  assert.equal(bodyHTML({}), '');
  const html = bodyHTML({
    body: { stamina: 130, courage: -5, conditions: ['疲惫'] },
    inventory: [{ name: '<b>灯</b>', emoji: '🏮', n: 2 }],
    abilities: [{ name: '萤火结界', emoji: '🏮', desc: '"护"', cooldown: 3 }],
    researching: '萤火',
  });
  assert.match(html, /width:100%/);
  assert.match(html, /width:0%/);
  assert.match(html, /&lt;b&gt;灯&lt;\/b&gt;×2/);
  assert.ok(!html.includes('<b>灯</b>'));
  assert.match(html, /冷却 3 分钟/);
  assert.match(html, /<span>疲惫<\/span>/);
});

test('看哪张地图：未开放的区域里有正在看的人时不切回主地图；取地图失败后退避；镜头按界面遮挡让开', async () => {
  const { mustLeave, retryAt, camRange } = await import('../public/js/regionview.js');
  const open = { town: { open: true }, meadow: { open: true }, forest: { open: false } };
  assert.equal(mustLeave('town', open, []), false);
  assert.equal(mustLeave('meadow', open, []), false);
  assert.equal(mustLeave('forest', open, []), true, '没人可看的未开放区域：切回主地图');
  assert.equal(mustLeave('forest', open, ['town', 'forest']), false, '跟随的人在那边：留下（不和跟随逻辑来回切）');
  assert.equal(retryAt(null), 0);
  assert.equal(retryAt({ n: 1, at: 1000 }), 3000);
  assert.equal(retryAt({ n: 3, at: 1000 }), 9000);
  assert.equal(retryAt({ n: 20, at: 1000 }), 61000, '最多等 60 秒');
  // 地图 1000 宽、半屏 300：没有遮挡时边缘只多让 60；左边被挡住 200 像素（缩放 2）时再多让 100
  assert.deepEqual(camRange(1000, 300, 2, 0, 0, 60, 60), [240, 760]);
  assert.deepEqual(camRange(1000, 300, 2, 200, 0, 60, 60), [140, 760]);
  // 地图比屏幕小：居中在没被挡住的地方
  assert.deepEqual(camRange(400, 300, 2, 200, 0, 60, 60), [150, 150]);
});


test('修炼条件文案：未满显示还差几次，做满只写分数', async () => {
  const { trainCondLabel, TRAIN_TEXT } = await import('../public/js/life/train.js');
  assert.equal(TRAIN_TEXT.block, '挡住攻击');
  assert.equal(trainCondLabel('use', 3, 20), '使出来 3/20 · 还差 17 次');
  assert.equal(trainCondLabel('block', 20, 20), '挡住攻击 20/20');
  assert.equal(trainCondLabel('hit', 0, 10), '打中影子 0/10 · 还差 10 次');
});

test('叙事下线标记：life.narrative === false 才关小说入口（yunxi 默认保持）', () => {
  const src = fs.readFileSync('public/js/main.js', 'utf8');
  assert.match(src, /app\.narrativeOff = Boolean\(app\.life && app\.life\.narrative === false\)/);
  const css = fs.readFileSync('public/life.css', 'utf8');
  assert.match(css, /body\.narrative-off #btn-story/);
  assert.match(css, /body\.narrative-off #life-story/);
  assert.doesNotMatch(css, /body\.narrative-off #festival-chip/, '节日倒计时由世界包去掉，前端不单独藏');
});

test('快速前往：从地图地点挑，不依赖 app.spec.locations；排除住家、废墟和没开放的区域', async () => {
  const { gotoPlaces } = await import('../public/js/ui/places.js');
  const rw = {
    town: { buildings: [{ id: 'house_lin', kind: 'house' }, { id: 'cafe', kind: 'cafe' }], locations: {
      cafe: { name: '咖啡馆', indoor: 'cafe', spots: [{ x: 1, y: 1 }] }, house_lin: { name: '林家', indoor: 'house_lin', spots: [{ x: 2, y: 2 }] },
      park: { name: '公园', rect: { x: 0, y: 0, w: 3, h: 3 }, spots: [] }, old: { name: '旧屋', ruin: true, spots: [{ x: 3, y: 3 }] } } },
    moonrealm: { locations: { moon_gate: { name: '月之渡口', spots: [{ x: 1, y: 1 }] } } },
  };
  const ids = (o?: Record<string, { open?: boolean }>) => gotoPlaces(rw, o).map(([id]) => id).sort();
  assert.deepEqual(ids({}), ['cafe', 'park']);
  assert.deepEqual(ids({ moonrealm: { open: true } }), ['cafe', 'moon_gate', 'park']);
  const moon = gotoPlaces(rw, { moonrealm: { open: true } }).find(([id]) => id === 'moon_gate');
  assert.ok(moon);
  assert.equal(moon[1].region, 'moonrealm');
  assert.deepEqual(gotoPlaces(undefined, undefined), []);
  const src = fs.readFileSync('public/js/ui/modals.js', 'utf8');
  assert.doesNotMatch(src, /Object\.entries\(app\.spec\.locations\)/);
});

test('当面交易：只认快照里的 you 区分双方，错误用 error，接口缺失安全降级', async () => {
  const T = await import('../public/js/life/trade.js').catch(() => null);
  // trade.js 依赖浏览器里的 ui.js；Node 里导不进就只做源码检查
  const src = fs.readFileSync('public/js/life/trade.js', 'utf8');
  assert.doesNotMatch(src, /\.you \?\? [a-z]+\.me|t\.me\b/, '不读 me 当身份标记');
  assert.doesNotMatch(src, /\.msg\b|\.code\b/, '错误只看 HTTP 状态 + error');
  if (!T) return;
  assert.equal(T.tradeSide({ you: 'guest' }), 'guest');
  assert.equal(T.tradeSide({ me: 'host' }), null);
  const v = T.tradeView({ id: 't1', state: 'open', you: 'host', host: { uid: 'a', name: '甲' }, guest: { uid: 'b', name: '乙' }, myOffer: { coin: 5, items: [] }, theirOffer: { coin: 0, items: [{ item: 'herb', tier: 0, n: 2 }] }, myReady: false, theirReady: true });
  assert.ok(v);
  assert.equal(v.other.name, '乙'); assert.equal(v.myOffer.coin, 5); assert.equal(v.theirReady, true);
  const inv = T.tradeView({ state: 'invited', you: 'guest', host: { name: '甲' }, guest: {} });
  assert.ok(inv);
  assert.equal(inv.invitedMe, true);
  const fb = T.tradeView({ id: 't2', state: 'open', you: 'guest', host: { avatarId: 'v1', name: '甲' }, guest: { avatarId: 'v2', name: '乙' }, offers: { host: { coin: 3, items: [] }, guest: { coin: 0, items: [] } }, ready: { host: true, guest: false } });
  assert.ok(fb);
  assert.equal(fb.theirOffer.coin, 3); assert.equal(fb.theirReady, true); assert.equal(fb.myReady, false); assert.equal(T.TRADE_RANGE, 3);
  assert.ok(T.tradeMissing(404) && T.tradeMissing(501) && !T.tradeMissing(400));
  const body = T.offerBody('t1', { coin: '7.8', items: { 'herb|0': 5, 'ore|1': 0 } }, [{ item: 'herb', tier: 0, n: 3 }]);
  assert.deepEqual(body, { tradeId: 't1', coin: 7, items: [{ item: 'herb', tier: 0, n: 3 }] });
});

test('世界主题：只有镜川用星夜钴蓝主题，云溪镇与其它 layout-v1 世界保持默认', async () => {
  const { worldTheme, worldIdFromPath, sceneryKind } = await import('../public/js/theme.js');
  assert.equal(worldTheme('yunxi'), null);
  assert.equal(worldTheme('yunxi', { generator: 'layout-v1', biomes: true }), null, '云溪镇即使带参数也不换主题');
  assert.equal(worldTheme('jingchuan'), 'jingchuan');
  assert.equal(worldTheme('jingchuan', { generator: 'yunxi-v1' }), 'jingchuan');
  assert.equal(worldTheme('little-red', { generator: 'layout-v1', biomes: true }), null, '其它 layout-v1 世界不套镜川主题');
  assert.equal(worldTheme('night-watch', { generator: 'layout-v1' }), null);
  assert.equal(worldTheme('dawn-march', { biomes: true }), null);
  assert.equal(worldTheme('pangu', { generator: 'layout-v1', biomes: true }), null);
  assert.equal(worldTheme('other', { generator: 'yunxi-v1' }), null);
  assert.equal(worldTheme(null), null);
  assert.equal(worldIdFromPath('/w/jingchuan/'), 'jingchuan');
  assert.equal(worldIdFromPath('/town/w/yunxi/?mode=play'), 'yunxi');
  assert.equal(worldIdFromPath('/'), null);
  const tokens = fs.readFileSync('public/tokens.css', 'utf8');
  const block = /:root\[data-theme="jingchuan"\]\s*\{([^}]*)\}/.exec(tokens);
  assert.ok(block, 'tokens.css 里有镜川主题');
  assert.match(block[1], /--cobalt:\s*#2b4c7e/);
  assert.match(block[1], /--gold:\s*#c9933b/);
  assert.match(block[1], /--seal:\s*#2b4c7e/);
  const base = /:root\s*\{([^}]*)\}/.exec(tokens);
  assert.ok(base);
  assert.match(base[1], /--seal:\s*#a8402c/, '云溪镇默认仍是印章红');
  for (const f of ['public/style.css', 'public/life.css', 'public/modes.css']) assert.match(fs.readFileSync(f, 'utf8'), /\[data-theme="jingchuan"\]/, f);
  assert.match(fs.readFileSync('public/js/boot.js', 'utf8'), /wm\[1\] === 'jingchuan'.*data-theme/, '首屏加载前就按地址挂主题');
  assert.match(fs.readFileSync('public/js/main.js', 'utf8'), /applyWorldTheme\(app\.worldId, d\.world\)/);
  // 氛围分类
  assert.equal(sceneryKind({ id: 'town', generator: 'yunxi-v1' }, 'yunxi'), 'yunxi');
  assert.equal(sceneryKind({ id: 'town' }, null), 'yunxi');
  assert.equal(sceneryKind({ id: 'town', generator: 'yunxi-v1' }, 'jingchuan'), 'fantasy');
  assert.equal(sceneryKind({ id: 'town', generator: 'layout-v1', biomes: [{ id: 'autumn' }] }, 'little-red'), 'fantasy');
  assert.equal(sceneryKind({ id: 'moonrealm', generator: 'moonrealm-v1' }, 'jingchuan'), 'moon');
  const atm = fs.readFileSync('public/js/render/atmosphere.js', 'utf8');
  assert.match(atm, /if \(yunxi && P\.petals\.length < 70/);
  assert.match(atm, /if \(yunxi && S\.festival && sky\.night\)/);
  assert.match(fs.readFileSync('public/js/render/objects.js', 'utf8'), /const river = \(this\.scenery \|\| 'yunxi'\) === 'yunxi' &&/);
});

test('技能快捷键：1~5 对应技能栏第 1~5 格', async () => {
  const { skillHotkeyIndex } = await import('../public/js/theme.js');
  assert.deepEqual(['1', '2', '3', '4', '5'].map(skillHotkeyIndex), [0, 1, 2, 3, 4]);
  for (const k of ['0', '6', 'a', '', 'F5']) assert.equal(skillHotkeyIndex(k), -1, k);
  const src = fs.readFileSync('public/js/play.js', 'utf8');
  assert.match(src, /skillHotkeyIndex\(k\)/);
  assert.doesNotMatch(src, /\[1-4\]/);
  assert.doesNotMatch(src, /<kbd>4<\/kbd> 放技能/);
});

test('当面交易：GET 探测 404 才算接口未上线，已结束交易的操作 404 不算', async () => {
  const { tradeFailure } = await import('../public/js/theme.js');
  assert.equal(tradeFailure('GET', 404), 'missing');
  assert.equal(tradeFailure('GET', 501), 'missing');
  assert.equal(tradeFailure('GET', 405), 'missing');
  assert.equal(tradeFailure('POST', 404), 'gone');
  assert.equal(tradeFailure('POST', 501), 'error');
  assert.equal(tradeFailure('POST', 409), 'error');
  assert.equal(tradeFailure('GET', 403), 'error');
  const src = fs.readFileSync('public/js/life/trade.js', 'utf8');
  assert.match(src, /tradeFailure\(body === undefined \? 'GET' : 'POST', e\.status\)/);
  assert.doesNotMatch(src, /if \(tradeMissing\(e\.status\)\) \{ st\.avail = false/);
});

test('地名文案：非云溪世界按当前世界的地点名显示，不写死云溪地名', async () => {
  const { clinicName, combatHint, faintText, emptyBagHint } = await import('../public/js/theme.js');
  const spec = { combat: { clinic: 'healer_hall' }, nodes: { herb_patch: { at: 'meadow_edge' }, fishing_spot: { at: 'lake_dock', water: true } } };
  const locs = { healer_hall: { name: '白塔疗养院' }, meadow_edge: { name: '林缘草地' }, lake_dock: { name: '镜湖栈桥' } };
  assert.equal(clinicName(spec, locs, 'jingchuan'), '白塔疗养院');
  assert.match(combatHint(spec, locs, 'jingchuan'), /在白塔疗养院醒来/);
  assert.equal(faintText(spec, locs, 'jingchuan'), '💫 昏过去了……在白塔疗养院醒来');
  const bag = emptyBagHint(spec, locs, 'jingchuan');
  assert.equal(bag, '行囊空空的。去林缘草地采点草药，或者到镜湖栈桥钓鱼吧。');
  for (const s of [combatHint(spec, locs, 'jingchuan'), faintText(spec, locs, 'jingchuan'), bag, emptyBagHint({}, {}, 'jingchuan'), combatHint({}, {}, 'jingchuan')]) {
    assert.doesNotMatch(s, /樱花公园|码头|诊所/, s);
  }
  assert.equal(clinicName({}, {}, 'jingchuan'), '疗养处', '查不到地点名时的通用兜底');
  // 云溪镇保持原文
  assert.equal(combatHint(spec, locs, 'yunxi'), '夜里出门会碰上影子 · 昏过去就在诊所醒来，不掉东西');
  assert.equal(emptyBagHint(spec, locs, 'yunxi'), '行囊空空的。去樱花公园采点草药，或者到码头钓鱼吧。');
  assert.equal(faintText(spec, locs, undefined), '💫 昏过去了……在诊所醒来');
  for (const f of ['public/js/life.js', 'public/js/play.js']) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /樱花公园|在诊所醒来/, f);
});

test('程序化美术：decor "sign" 会画出悬吊木牌；奇幻细节只用于写了 style 的建筑与带 biomes 的地图', async () => {
  const { resolveBuilding } = await import('../public/js/art/building.js');
  const signed = resolveBuilding({ id: 'inn', kind: 'tavern', x: 1, y: 1, style: { decor: ['sign'], material: 'timber' } });
  assert.ok(signed.decor.has('sign'));
  assert.equal(signed.fantasy, true);
  assert.equal(resolveBuilding({ id: 't', kind: 'tavern', x: 1, y: 1 }).fantasy, false, '云溪镇建筑没有 style');
  const b = fs.readFileSync('public/js/art/building.js', 'utf8');
  assert.match(b, /if \(R\.decor\.has\('sign'\)\)/);
  assert.match(fs.readFileSync('public/js/render/terrain.js', 'utf8'), /const bio = this\.world\.biomes && this\.world\.biome \? pal\.id : null;/);
});

test('镜川重做：新工作地点有动作；码头按 kind 找；交易货币名读数据包', async () => {
  const { ACTION_POSES } = await import('../public/js/art/catalog.js');
  const { ACTS } = await import('../public/js/art/acts.js');
  for (const id of ['blacksmith', 'sanctuary', 'bards_inn', 'alchemy_tower', 'windmill_farm', 'guild_hall', 'general_store', 'mirror_quay']) {
    const p = (ACTION_POSES.place as Record<string, string>)[id];
    assert.ok(p && p in ACTS, id + ' 没有对应动作：' + p);
  }
  const { dockRect } = await import('../public/js/theme.js');
  assert.deepEqual(dockRect({ pier: { rect: { x: 1, y: 2, w: 3, h: 4 } } }), { x: 1, y: 2, w: 3, h: 4 });
  assert.deepEqual(dockRect({ mirror_quay: { kind: 'dock', rect: { x: 5, y: 6, w: 2, h: 2 } } }), { x: 5, y: 6, w: 2, h: 2 });
  assert.equal(dockRect({ hearth_plaza: { kind: 'plaza', rect: { x: 0 } } }), null);
  assert.equal(dockRect(undefined), null);
  assert.match(fs.readFileSync('public/js/life/trade.js', 'utf8'), /coinName\(\)/);
  assert.doesNotMatch(fs.readFileSync('public/js/life/trade.js', 'utf8'), /tr-coin">铜钱/);
  assert.match(fs.readFileSync('public/js/art/building.js', 'utf8'), /R\.fantasy && R\.material === 'wood'/);
});

/** 词法扫描：找出单引号 / 双引号字符串里出现的 ${…}（这种写法不会插值）。返回 ['行号: 字面量'] */
function quotedInterpolations(src: string): string[] {
  const out: string[] = [];
  const mode: string[] = ['code'];
  const braces: number[] = [0];
  let i = 0, line = 1;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '\n') line++;
    const m = mode[mode.length - 1];
    if (m === 'code') {
      if (c === '/' && src[i + 1] === '/') { const j = src.indexOf('\n', i); i = j < 0 ? n : j; continue; }
      if (c === '/' && src[i + 1] === '*') { const j = src.indexOf('*/', i + 2); line += src.slice(i, j).split('\n').length - 1; i = j + 2; continue; }
      if (c === "'" || c === '"') {
        let j = i + 1;
        while (j < n && src[j] !== c) { if (src[j] === '\\') j++; j++; }
        const lit = src.slice(i, j + 1);
        if (lit.includes('${')) out.push(`${line}: ${lit}`);
        i = j + 1; continue;
      }
      if (c === '`') { mode.push('tmpl'); i++; continue; }
      if (c === '{') braces[braces.length - 1]++;
      if (c === '}') {
        if (braces[braces.length - 1] === 0 && mode.length > 1) { mode.pop(); braces.pop(); i++; continue; }
        braces[braces.length - 1]--;
      }
      i++; continue;
    }
    if (c === '\\') { i += 2; continue; }
    if (c === '`') { mode.pop(); i++; continue; }
    if (c === '$' && src[i + 1] === '{') { mode.push('code'); braces.push(0); i += 2; continue; }
    i++;
  }
  return out;
}

test('空行囊提示：life.js 用模板字符串渲染，不会把 ${…} 原样输出', () => {
  const src = fs.readFileSync('public/js/life.js', 'utf8');
  const line = src.split('\n').find((l) => l.includes('class="lp-empty"') && l.includes('emptyBagHint('));
  assert.ok(line, 'life.js 里有空行囊提示');
  const tpl = '`' + '<p class="lp-empty">${esc(emptyBagHint(spec(), placeLocations(), app.worldId))}</p>' + '`';
  assert.ok(line.includes(tpl), '空行囊提示要用反引号模板字符串，实际：' + line.trim());
  assert.ok(!/'<p class="lp-empty">\$\{/.test(line), '空行囊提示不能写成单引号字符串，否则 ${…} 会原样显示');
  assert.deepEqual(quotedInterpolations(line), [], '空行囊那一行不能有引号包住的 ${…}');
  // life.js / play.js / theme.js 里不能再有单引号或双引号包住的 ${…}（词法扫描，跳过模板字符串与注释）
  for (const f of ['public/js/life.js', 'public/js/play.js', 'public/js/theme.js']) {
    assert.deepEqual(quotedInterpolations(fs.readFileSync(f, 'utf8')), [], f + ' 有引号包住的 ${…}');
  }
  // 扫描器本身能抓到旧写法
  assert.equal(quotedInterpolations("const a = '<p>${x}</p>'; const b = `" + '"<p>${y}</p>"' + "`;").length, 1);
});
