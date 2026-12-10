#!/usr/bin/env node
// mise run browser-check：用本机的无头 Chrome 打开小镇页面，逐个打开主要面板与三种模式，
// 收集控制台错误与未捕获的异常，并截图（前端改动后的冒烟检查，零依赖：直接走 Chrome DevTools 协议）。
//
// 用法：node tools/browser-check.ts [--out 截图目录] [--chrome Chrome 路径]
// 会在临时目录里启动一个不连模型的小镇服务器；有错误时退出码为 1。
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SETTINGS } from '../server/settings/schema.ts';
import type { ChildProcess } from 'node:child_process';
import type { AddressInfo } from 'node:net';

/** DevTools 协议的消息与返回值（结构由 Chrome 决定，只取用到的字段） */
type Cdp = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const args = process.argv.slice(2);
const opt = (k: string, d: string | undefined) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const OUT = opt('--out', fs.mkdtempSync(path.join(os.tmpdir(), 'town-shots-')))!;
const CHROME = opt('--chrome', process.env.CHROME || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find((p) => fs.existsSync(p)));
if (!CHROME) { console.error('找不到 Chrome，用 --chrome 或 CHROME 指定路径'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const procs: ChildProcess[] = [];
const cleanup = () => { for (const p of procs) try { p.kill('SIGKILL'); } catch {} };
process.on('exit', cleanup);
// 看门狗：某条 DevTools 命令一直没有回应时，整个检查不会无限挂着（正常跑完约 3 分钟）。
// 注意：macOS 空闲睡眠时进程会被冻结、看起来像卡住——长时间运行请用 caffeinate -i node tools/browser-check.ts
let stage = '启动';
setTimeout(() => { console.error(`✖ 检查超时（10 分钟），卡在：${stage}`); process.exit(1); }, 10 * 60_000).unref();

async function waitFor<T>(fn: () => T | Promise<T>, ms: number, what: string): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    try { const v = await fn(); if (v) return v as NonNullable<T>; } catch {}
    if (Date.now() > end) throw new Error(`等待超时：${what}`);
    await sleep(150);
  }
}

// 1. 小镇服务器（临时存档、不连模型）
/** 向系统要一个空闲端口（随机挑的端口可能正被本机别的程序占着） */
const freePort = () => new Promise<number>((resolve, reject) => {
  const srv = createServer();
  srv.once('error', reject);
  srv.listen(0, '127.0.0.1', () => { const { port: p } = srv.address() as AddressInfo; srv.close(() => resolve(p)); });
});
const port = await freePort();
const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'town-bc-')) };
// 不受开发机 .env 的影响：只保留上面的几项
for (const k of Object.keys(SETTINGS)) if (!['PORT', 'HOST', 'DATA_DIR'].includes(k)) delete env[k];
// 巡检会打开几个官方世界：默认只启用 yunxi
env.WORLDS_ENABLED = 'yunxi,night-watch,little-red,pangu';
const server = spawn(process.execPath, ['server/index.ts'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
procs.push(server);
let serverLog = '';
server.stdout.on('data', (d) => (serverLog += d));
server.stderr.on('data', (d) => (serverLog += d));
const base = `http://127.0.0.1:${port}`;
await waitFor(() => fetch(`${base}/w/yunxi/`).then((r) => r.ok), 15000, '小镇服务器启动');

// 2. 无头 Chrome。连上以后先探一下：10 秒内对 DevTools 命令没有回应就换一个 Chrome 重来（最多 3 次）
async function openChrome(): Promise<WebSocket> {
  const chrome = spawn(CHROME!, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'town-chrome-'))}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  procs.push(chrome);
  let chromeErr = '';
  chrome.stderr!.on('data', (d) => (chromeErr += d));
  try {
    const wsUrl = await waitFor(() => /DevTools listening on (ws:\/\/\S+)/.exec(chromeErr)?.[1], 15000, 'Chrome 启动');
    const devtools = new URL(wsUrl);
    const pageWs = await waitFor(async () => {
      const list = await (await fetch(`http://${devtools.host}/json/list`)).json();
      return list.find((t: Cdp) => t.type === 'page')?.webSocketDebuggerUrl as string | undefined;
    }, 10000, '页面');
    const sock = new WebSocket(pageWs);
    await new Promise((r, j) => { sock.onopen = r; sock.onerror = j; setTimeout(() => j(new Error('DevTools 连接超时')), 15000); });
    await new Promise<void>((r, j) => {
      sock.onmessage = (ev) => { if (JSON.parse(ev.data).id === -1) r(); };
      setTimeout(() => j(new Error('Chrome 对 DevTools 命令没有回应')), 10000);
      sock.send(JSON.stringify({ id: -1, method: 'Runtime.evaluate', params: { expression: '1' } }));
    });
    return sock;
  } catch (e) {
    try { chrome.kill('SIGKILL'); } catch {}
    throw e;
  }
}

// 3. DevTools 协议
stage = 'DevTools 连接';
let ws!: WebSocket;
for (let attempt = 1; ; attempt++) {
  try { ws = await openChrome(); break; } catch (e) {
    if (attempt >= 3) throw e;
    console.error(`  Chrome 没有响应（${(e as Error).message}），重新启动（第 ${attempt + 1} 次）`);
  }
}
let seq = 0;
const pending = new Map<number, { resolve: (r: Cdp) => void; reject: (e: Error) => void }>();
const problems: string[] = [];
const net: Array<{ id: string; url: string; status: number; cached: boolean }> = []; // 资源版本检查用：页面加载时的每个响应 { url, status, cached }
const cachedIds = new Set();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)!;
    pending.delete(msg.id);
    msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
  } else if (msg.method === 'Network.responseReceived') {
    const r = msg.params.response;
    net.push({ id: msg.params.requestId, url: r.url, status: r.status, cached: Boolean(r.fromDiskCache || r.fromMemoryCache) });
  } else if (msg.method === 'Network.requestServedFromCache') {
    cachedIds.add(msg.params.requestId);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    problems.push(`异常：${d.exception?.description || d.text}（${d.url || ''}:${d.lineNumber}）`);
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    problems.push(`console.error：${msg.params.args.map((a: Cdp) => a.value ?? a.description).join(' ')}`);
  } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
    const e = msg.params.entry;
    // favicon 之类的 404 与本次检查无关
    // 游客调用互动接口的 401 是设计好的流程（弹出登录框），不算错误
    // 生活循环采集偶发「走近一点」（点在 3 格外）会再走过去重试，这次 400 不算失败
    if (!/favicon/.test(e.url || '') && !/status of 401/.test(e.text) && !(/life\/gather/.test(e.url || e.text || '') && /status of 400/.test(e.text))) problems.push(`日志：${e.text}${e.url ? `（${e.url}）` : ''}`);
  }
};
const send = (method: string, params: object = {}) => new Promise<Cdp>((resolve, reject) => {
  const id = ++seq;
  const timer = setTimeout(() => { pending.delete(id); reject(new Error(`DevTools 命令没有回应：${method}`)); }, 30_000);
  const t0 = Date.now();
  const slow = () => { if (process.env.BC_DEBUG && Date.now() - t0 > 2000) process.stderr.write(`    慢：${method} ${Date.now() - t0}ms\n`); };
  pending.set(id, { resolve: (r) => { clearTimeout(timer); slow(); resolve(r); }, reject: (e) => { clearTimeout(timer); slow(); reject(e); } });
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expr: string) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const shot = async (name: string) => {
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
};
const key = async (k: string) => {
  if (k.length > 1) { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: k === 'Escape' ? 27 : 0 }); return; }
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: `Key${k.toUpperCase()}`, text: type === 'keyDown' ? k : undefined, windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0) });
};
await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');

const steps: Array<{ name: string; errors: string[] }> = [];
async function step(name: string, fn: () => Promise<unknown>, { wait = 700, screenshot = true }: { wait?: number; screenshot?: boolean } = {}) {
  const before = problems.length;
  stage = name;
  const t0 = Date.now();
  try {
    await fn();
    await sleep(wait);
    if (screenshot) await shot(name);
  } catch (e) {
    problems.push(`步骤「${name}」出错：${(e as Error).message}`);
  }
  steps.push({ name, errors: problems.slice(before) });
  // 边走边报（最后还有汇总）：卡住或超时时能看出前面走到了哪、每步多久
  process.stderr.write(`  · ${name} ${Date.now() - t0}ms${problems.length > before ? ' ✖' : ''}\n`);
}
const click = (sel: string) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('找不到 ${sel}'); el.click(); return true; })()`);
const modalHas = (min = 20) => evaluate(`(() => { const m = document.querySelector('#modal'); return !m.hidden && document.querySelector('#modal-card').textContent.trim().length >= ${min}; })()`);
const closeModal = () => evaluate(`document.querySelector('#modal').hidden = true`);

// 4. 逐个打开主要界面
await step('01-observe', async () => {
  // 先跳过首次访问的说明弹窗（它会挡住后面的截图；说明面板本身在 08-help 里单独检查）
  await send('Page.navigate', { url: `${base}/w/yunxi/?mode=observe` });
  await waitFor(() => evaluate(`document.readyState === 'complete'`), 15000, '页面加载');
  await evaluate(`localStorage.setItem('town-help-seen', '1')`);
  await send('Page.navigate', { url: `${base}/w/yunxi/?mode=observe` });
  await waitFor(() => evaluate(`document.querySelectorAll('#roster .rcard').length >= 8`), 15000, '名册渲染');
  await waitFor(() => evaluate(`document.querySelector('#festival-chip').textContent.includes('萤火节')`), 8000, '活动标签');
}, { wait: 1500 });
await step('02-inspector', async () => {
  await click('#roster .rcard[data-id="lin"]');
  await waitFor(() => evaluate(`!document.querySelector('#inspector').hidden && document.querySelector('#insp-body').textContent.includes('林晓雨')`), 8000, '检查器');
  for (const tab of ['sched', 'mem', 'rel', 'diary', 'chat', 'attr']) await evaluate(`document.querySelector('#insp-body [data-t="${tab}"]')?.click()`);
});
// 生活世界（docs/design/mmo-life.md §6）：云溪镇隐藏导演工具（沉浸、故事、事件、建设、决策、关系网）
await step('02b-life-world', async () => {
  const hidden = await evaluate(`['#story-chip', '#dock [data-mode="immerse"]', '#btn-event', '#btn-build', '#btn-evolve', '#btn-graph'].filter((s) => { const el = document.querySelector(s); return el && el.offsetParent !== null; })`);
  if (hidden.length) throw new Error(`生活世界里还看得见：${hidden.join(' ')}`);
  if (!(await evaluate(`document.body.classList.contains('life-world') && document.querySelector('#dock-play span').textContent === '冒险'`))) throw new Error('没有进入生活世界的界面');
}, { screenshot: false });
// 📜 故事：生活世界里也看得见；打开的是这个世界的小说（书名来自世界包），不是导演的故事面板
await step('05-story', async () => {
  await closeModal();
  if (!(await evaluate(`document.querySelector('#btn-story')?.offsetParent !== null`))) throw new Error('看不见 📜 故事 按钮');
  await click('#btn-story');
  await waitFor(() => evaluate(`!!document.querySelector('#modal-card .nv-cover h1')?.textContent.includes('《')`), 8000, '故事阅读器');
});
await step('08-help', async () => { await closeModal(); await click('#more-menu [data-cmd="help"]'); await waitFor(() => modalHas(), 8000, '说明'); });
await step('09-weather', async () => {
  await closeModal();
  await click('#btn-weather');
  await waitFor(() => evaluate(`!document.querySelector('#weather-menu').hidden && document.querySelectorAll('#weather-menu button').length > 3`), 5000, '天气菜单');
  // 菜单要完整地出现在屏幕里（按钮在底部 Dock 时应向上展开）
  const box = await evaluate(`(() => { const r = document.querySelector('#weather-menu').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, vh: innerHeight, vw: innerWidth }; })()`);
  if (box.top < 0 || box.bottom > box.vh || box.left < 0 || box.right > box.vw) throw new Error(`天气菜单超出屏幕：${JSON.stringify(box)}`);
});
await step('10-brain', async () => { await evaluate(`document.querySelector('#weather-menu').hidden = true`); await click('#brain-btn'); await waitFor(() => evaluate(`document.querySelector('#brain-stats').textContent.length > 0`), 5000, 'AI 大脑'); });
// 导演工具在没有生活系统的世界里照常可用（守夜人）
// 故事面板只有云溪镇有（arcs）：生活世界里隐藏了入口，这里临时露出来检查面板本身
await step('03-story', async () => {
  await evaluate(`document.body.classList.remove('life-world')`);
  await click('#story-chip'); await waitFor(() => modalHas(), 8000, '故事面板');
});
await step('04-build', async () => {
  await closeModal();
  await evaluate(`document.body.classList.add('life-world')`);
  await send('Page.navigate', { url: `${base}/w/night-watch/?mode=observe` });
  await waitFor(() => evaluate(`Boolean(window.app?.ready && app.snap) && !document.body.classList.contains('life-world')`), 15000, '守夜人');
  await sleep(1500); await click('#btn-build'); await waitFor(() => modalHas(), 8000, '建设面板'); });
await step('04b-decisions', async () => { await closeModal(); await click('#btn-evolve'); await waitFor(() => evaluate(`!document.querySelector('#modal').hidden && !document.querySelector('#dec-body')?.textContent.includes('正在读取')`), 8000, '决策队列'); });
await step('06-graph', async () => { await closeModal(); await click('#btn-graph'); await waitFor(() => modalHas(4), 8000, '关系网'); });
await step('07-event', async () => { await closeModal(); await click('#btn-event'); await waitFor(() => modalHas(), 8000, '发布事件'); });
await step('11-immerse', async () => {
  await send('Page.navigate', { url: `${base}/w/night-watch/?mode=immerse` });
  await waitFor(() => evaluate(`document.body.dataset.mode === 'immerse'`), 15000, '沉浸模式');
}, { wait: 2500 });
await step('12-charcard', async () => {
  await send('Page.navigate', { url: `${base}/w/yunxi/?mode=play` });
  // 第一次进游戏模式要先填角色卡（本地模式用内置账号的昵称，只挑衣服）
  await waitFor(() => evaluate(`Boolean(document.querySelector('#cc-go'))`), 15000, '角色卡');
  await evaluate(`document.querySelector('#cc-name') && (document.querySelector('#cc-name').value = '测试旅人'), true`);
});
await step('13-play', async () => {
  await click('#cc-go');
  await waitFor(() => evaluate(`document.body.dataset.mode === 'play'`), 10000, '游戏模式');
  await key('w');
}, { wait: 1500 });
// 生活循环（docs/design/mmo-life.md §4）：采集到升段 → 灶台制作 → 卖给店主 → 打工交差
await step('13b-life-loop', async () => { try {
  const L = (expr: string) => evaluate(`import('./js/life.js').then((L) => (${expr}))`);
  const me = () => evaluate(`app.api('/api/life').then((d) => d.me)`);
  const pos = () => evaluate(`(() => { const v = app.snap.avatars.find((x) => x.id === app.perms.avatar); return v && { x: v.x, y: v.y }; })()`);
  // 白天才有人开店
  const m0 = await evaluate(`app.snap.t % 1440`);
  if (m0 < 8 * 60 || m0 > 15 * 60) { await evaluate(`app.api('/api/control', { skipTo: 9 * 60 }).then(() => true)`); await waitFor(async () => { const m = await evaluate(`app.snap.t % 1440`); return m >= 9 * 60 && m < 15 * 60; }, 20000, '跳到白天'); }
  // 时钟停在白天：居民原地不动、差事的招人时段不会过（玩家走路、体力、节点恢复按真实时间，不受影响）
  await evaluate(`app.api('/api/control', { paused: true }).then(() => true)`);
  await waitFor(() => L('Boolean(L.world() && L.me())'), 10000, '生活数据');
  await evaluate(`(() => { window.__lifeErr = []; const o = app.api; app.api = (u, b) => o(u, b).catch((e) => { const v = app.snap.avatars.find((x) => x.id === app.perms.avatar); const n = (b && b.node) ? (app.life?.world?.nodes || []).find((x) => x.id === b.node) : null; window.__lifeErr.push(u + ' ' + e.message + ' ' + JSON.stringify({ b, v: v && { x: v.x, y: v.y, r: v.region } })); throw e; }); return true; })()`);
  const W = await L('L.world()');
  const walk = async (x0: number, y0: number) => {
    // 站到采集点 2 格内（前端 REACH），优先最近的可行走格；等服务器快照也到了再动手，免得还在上一处就发出采集
    const [x, y] = await evaluate(`(() => { const w = app.regionWorlds.town; const ok = (x, y) => !!w.walk?.[y * w.W + x]; let best = [${x0}, ${y0}], bd = 99; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const x = ${x0} + dx, y = ${y0} + dy; if (!ok(x, y)) continue; const d = Math.hypot(dx, dy); if (d < bd) { bd = d; best = [x, y]; } } return best; })()`);
    await evaluate(`import('./js/localmove.js').then((M) => (M.active() ? M.goTo(${x}, ${y}) : app.api('/api/avatar/goto', { x: ${x}, y: ${y} })), true)`);
    await waitFor(async () => { const p = await pos(); return p && Math.hypot(p.x - x0, p.y - y0) <= 2; }, 25000, `走到 ${x0},${y0} 附近`);
  };
  const count = (bag: Array<{ item: string; n: number }>, id: string) => bag.filter((s) => s.item === id).reduce((a, s) => a + s.n, 0);
  // 采集：草药丛轮着采，直到「采集」升到九品
  const herbs = W.nodes.filter((n: { def: string }) => n.def === 'herb_patch');
  for (let i = 0; i < 30 && (await me()).skills.forage.rank < 1; i++) {
    const n = herbs[i % herbs.length];
    if ((await evaluate(`(app.snap.life?.stock || {})[${JSON.stringify(n.id)}] ?? 3`)) <= 0) continue;
    const q = await me();
    if (q.stamina < 6) { const t = q.bag.find((x: { item: string }) => x.item === 'herb_tea'); if (t) await evaluate(`app.api('/api/life/eat', { item: 'herb_tea', tier: ${t.tier} })`); else break; }
    await walk(n.x, n.y);
    await key('e');
    await sleep(1500);
  }
  let p = await me();
  if (p.skills.forage.rank < 1) throw new Error(`采集没有升段：${JSON.stringify(p.skills.forage)}`);
  // 制作：灶台上做草药茶
  const stove = W.stations.find((x: { def: string }) => x.def === 'stove');
  await sleep(2500); // 等最后一次采集的动作与升段横幅走完
  for (let k = 0; k < 3; k++) {
    await walk(stove.x, stove.y + 1);
    await sleep(400);
    await key('e');
    try { await waitFor(() => evaluate(`!document.querySelector('#life-panel').hidden`), 4000, '灶台'); break; } catch (e) { if (k === 2) throw new Error(`没打开灶台：${await evaluate(`JSON.stringify({ dialog: !document.querySelector('#dialog').hidden, act: document.querySelector('#life-act')?.textContent })`)}`); await key('Escape'); }
  }
  await waitFor(() => evaluate(`Boolean(document.querySelector('[data-craft="herb_tea"]:not([disabled])'))`), 5000, '灶台配方');
  const made0 = p.totals.crafted;
  // 制作有成功率（未入门约 72%），失败也会用掉材料：草药不够就回草药丛补两株再来
  for (let i = 0; i < 10 && (await me()).totals.crafted === made0; i++) {
    { const q = await me(); if (q.stamina < 6) { const t = q.bag.find((x: { item: string }) => x.item === 'herb_tea'); if (t) { await evaluate(`app.api('/api/life/eat', { item: 'herb_tea', tier: ${t.tier} })`); await sleep(300); } } }
    if (await evaluate(`Boolean(document.querySelector('[data-craft="herb_tea"]:not([disabled])'))`)) { await click('[data-craft="herb_tea"]'); await sleep(1600); continue; }
    await key('Escape');
    for (let k = 0; k < 8 && count((await me()).bag, 'herb') < 2; k++) {
      const q = await me();
      if (q.stamina < 8) { const t = q.bag.find((x: { item: string }) => x.item === 'herb_tea'); if (t) await evaluate(`app.api('/api/life/eat', { item: 'herb_tea', tier: ${t.tier} })`); }
      const n = herbs[k % herbs.length];
      if ((await evaluate(`(app.snap.life?.stock || {})[${JSON.stringify(n.id)}] ?? 3`)) <= 0) continue;
      await walk(n.x, n.y); await key('e'); await sleep(1500);
    }
    await walk(stove.x, stove.y + 1); await sleep(400); await key('e');
    await waitFor(() => evaluate(`!document.querySelector('#life-panel').hidden`), 4000, '灶台');
  }
  p = await me();
  if (p.totals.crafted <= made0) throw new Error('草药茶没有做成');
  await key('Escape');
  // 卖出：找最近的醒着、又收我行囊里东西的店主（林晓雨 / 周慧收草药茶，陈大山收草药）
  const bagItems = new Set(p.bag.map((s: { item: string }) => s.item));
  const buyers = Object.entries<{ buys: string[] }>(JSON.parse(fs.readFileSync('worlds/yunxi/life.json', 'utf8')).npcs).filter(([id, n]) => ['lin', 'zhou', 'chen'].includes(id) && n.buys.some((b) => bagItems.has(b))).map(([id]) => id);
  const buyer = await evaluate(`(() => { const v = app.snap.avatars.find((x) => x.id === app.perms.avatar); return app.snap.agents.filter((a) => ${JSON.stringify(buyers)}.includes(a.id) && !a.inside && a.status !== 'sleeping' && (a.region || 'town') === 'town').sort((a, b) => Math.hypot(a.x - v.x, a.y - v.y) - Math.hypot(b.x - v.x, b.y - v.y))[0]?.id || null; })()`);
  if (!buyer) throw new Error('附近没有醒着的店主');
  await evaluate(`import('./js/play.js').then((m) => (m.tap(0, 0, ${JSON.stringify(buyer)}), true))`);
  await waitFor(() => evaluate(`!document.querySelector('#dialog').hidden && !document.querySelector('#dlg-kw').hidden`), 30000, '和店主对话');
  await click('[data-kw="shop"]');
  await waitFor(() => evaluate(`!document.querySelector('#dlg-pane').hidden`), 5000, '交易面板');
  await click('[data-tab="sell"]');
  const coin0 = (await me()).coin;
  await waitFor(() => evaluate(`Boolean(document.querySelector('#dlg-pane [data-sell]'))`), 8000, '可卖的东西');
  await click('#dlg-pane [data-sell]');
  await waitFor(async () => (await me()).coin > coin0, 5000, '卖出得到铜钱');
  // 打工：在告示板上找一份采集就能交的差事，采够、接下、交差
  await key('Escape');
  const board = await evaluate(`app.api('/api/life').then((d) => d.board)`);
  const EASY = ['herb', 'wildflower', 'ramie', 'wood', 'herb_tea'];
  const outside = await evaluate(`app.snap.agents.filter((a) => !a.inside && a.status !== 'sleeping' && (a.region || 'town') === 'town').map((a) => a.id)`);
  const job = board.find((j: { npc: string; open: boolean; done: boolean; need: Record<string, number> }) => j.open && !j.done && outside.includes(j.npc) && Object.keys(j.need).every((i) => EASY.includes(i)));
  if (!job) throw new Error(`今天没有能靠采集完成的差事：${JSON.stringify(board.map((j: { npc: string; id: string }) => j.npc + ':' + j.id))}`);
  for (const [it, n] of Object.entries(job.need) as Array<[string, number]>) {
    if (it === 'herb_tea') continue;
    const def = Object.entries(W.spec.nodes).find(([, d]) => (d as { drops: Array<[string, number]> }).drops[0][0] === it)![0];
    const nodes = W.nodes.filter((x: { def: string }) => x.def === def);
    for (let i = 0; i < 40 && count((await me()).bag, it) < n; i++) {
      const nd = nodes[i % nodes.length];
      if ((await evaluate(`(app.snap.life?.stock || {})[${JSON.stringify(nd.id)}] ?? 9`)) <= 0) { await sleep(1000); continue; }
      await walk(nd.x, nd.y); await key('e'); await sleep(1500);
      const q = await me();
      if (q.stamina < 6) { const t = q.bag.find((x: { item: string }) => x.item === 'herb_tea'); if (t) await evaluate(`app.api('/api/life/eat', { item: 'herb_tea', tier: ${t.tier} })`); }
    }
  }
  for (let k = 0; ; k++) {
    await evaluate(`import('./js/play.js').then((m) => (m.tap(0, 0, ${JSON.stringify(job.npc)}), true))`);
    try { await waitFor(() => evaluate(`!document.querySelector('#dialog').hidden && !document.querySelector('#dlg-kw').hidden`), 25000, `找${job.npc}打工`); break; } catch (e) { if (k === 2) throw e; }
  }
  await click('[data-kw="job"]');
  await waitFor(() => evaluate(`Boolean(document.querySelector('[data-job="take"], [data-job="turnin"]'))`), 5000, '打工面板');
  if (await evaluate(`Boolean(document.querySelector('[data-job="take"]'))`)) { await click('[data-job="take"]'); await waitFor(() => evaluate(`Boolean(document.querySelector('[data-job="turnin"]'))`), 5000, '接下差事'); }
  const c1 = (await me()).coin;
  await click('[data-job="turnin"]');
  await waitFor(async () => { const q = await me(); return q.totals.jobs >= 1 && q.coin > c1; }, 5000, '交差领钱');
} finally {
  await evaluate(`app.api('/api/control', { paused: false }).then(() => true, () => false)`).catch(() => false);
  const errs = await evaluate(`window.__lifeErr || []`).catch(() => []);
  if (errs.length) console.log('生活动作被拒：', JSON.stringify(errs));
} }, { wait: 800 });
await step('18-little-red', async () => {
  await send('Page.navigate', { url: `${base}/w/little-red/?mode=observe` });
  await waitFor(() => evaluate(`document.querySelectorAll('#roster .rcard').length >= 5 && document.title.includes('小红帽')`), 15000, '小红帽世界');
  // 顶栏活动标签与点击提示用的是这个世界自己的日历活动，而不是云溪镇的萤火节
  await waitFor(() => evaluate(`document.querySelector('#festival-chip').textContent.includes('外婆生日')`), 8000, '活动标签');
  await click('#festival-chip');
  const tip = await evaluate(`document.querySelector('#toasts').lastElementChild?.textContent || ''`);
  if (!tip.includes('外婆生日') || tip.includes('萤火')) throw new Error(`活动提示不对：${tip}`);
}, { wait: 1500 });
await step('18b-people', async () => {
  // 故事面板的「人来人往」：请一个人离开，再召回（本地模式即管理员；confirm 直接放行）
  await evaluate(`window.confirm = () => true`);
  await click('#story-chip');
  await waitFor(() => evaluate(`Boolean(document.querySelector('.stabs [data-t="people"]'))`), 8000, '故事面板');
  await click('.stabs [data-t="people"]');
  await waitFor(() => evaluate(`document.querySelectorAll('[data-pdep]').length >= 5`), 8000, '在场的人');
  if (await evaluate(`Boolean(document.querySelector('#story-body').textContent.includes('镜湖裂隙'))`)) throw new Error('小红帽的故事面板里出现了云溪镇的剧情弧');
  await click('[data-pdep="hunter"]');
  await waitFor(() => evaluate(`Boolean(document.querySelector('[data-prec="hunter"]'))`), 8000, '出门在外');
  await click('[data-prec="hunter"]');
  await waitFor(() => evaluate(`Boolean(document.querySelector('[data-pdep="hunter"]'))`), 8000, '召回');
}, { wait: 800 });
await step('18e-epic-outline', async () => {
  // 史诗与大纲（docs/design/epic-outline.md）：还没有章节、还没有大纲时，管理者看到「生成大纲」
  await click('.stabs [data-t="epic"]');
  await waitFor(() => evaluate(`document.querySelector('#story-body').textContent.includes('史诗还没有开篇')`), 8000, '史诗目录');
  await click('.stabs [data-t="outline"]');
  await waitFor(() => evaluate(`Boolean(document.querySelector('#ol-gen')) && Boolean(document.querySelector('#ol-rate'))`), 8000, '大纲（可以生成、可以修改分级）');
  // 后台任务：没有模型时任务失败，进度条消失、给出提示，按钮恢复
  await click('#ol-gen');
  await waitFor(() => evaluate(`[...document.querySelectorAll('#toasts > *')].some((x) => x.textContent.includes('AI'))`), 10000, '任务失败的提示');
  await waitFor(() => evaluate(`!document.querySelector('.ol-job') && Boolean(document.querySelector('#ol-gen')) && !document.querySelector('#ol-gen').disabled`), 8000, '按钮恢复');
}, { wait: 600 });
await step('18f-outline-draft', async () => {
  // 服务端草稿：页面上显示「未保存的草稿」，继续编辑 → 评审 → 保存为正式大纲
  await evaluate(`app.api('/api/outline/draft', { draft: { premise: '浏览器检查的大纲', parts: [{ title: '森林', status: 'active', acts: [{ title: '出发', status: 'active', plan: '妈妈叮嘱小红帽', beats: [{ text: '小红帽带上篮子', status: 'planned' }] }] }], endings: [] }, baseVersion: 0, source: 'generate', summary: '浏览器检查的草稿' }).then(() => true)`);
  await click('.stabs [data-t="outline"]');
  await waitFor(() => evaluate(`Boolean(document.querySelector('#ol-resume')) && document.querySelector('.ol-draft').textContent.includes('AI 生成')`), 8000, '草稿横幅');
  await click('#ol-resume');
  await waitFor(() => evaluate(`document.querySelector('#story-body').textContent.includes('大纲草稿 · 未保存')`), 8000, '草稿编辑器');
  await click('#ol-review');
  await waitFor(() => evaluate(`Boolean(document.querySelector('.ol-review')) && !document.querySelector('#ol-save').disabled`), 10000, '评审结果');
  await click('#ol-save');
  await waitFor(() => evaluate(`document.querySelector('#story-body').textContent.includes('浏览器检查的大纲') && !document.querySelector('#ol-resume') && Boolean(document.querySelector('#ol-edit'))`), 8000, '保存后的大纲');
}, { wait: 600 });
await step('18c-buildings', async () => {
  // 地图演变：停业、受损、废墟的画面（本地模式即管理员，直接应用世界操作）
  await closeModal();
  await evaluate(`Promise.all([
    app.api('/api/world/op', { op: 'setBuildingState', args: { id: 'bakery', state: 'closed' } }),
    app.api('/api/world/op', { op: 'setBuildingState', args: { id: 'red_house', state: 'damaged' } }),
    app.api('/api/world/op', { op: 'setBuildingState', args: { id: 'wolf_den', state: 'ruin', remap: { residents: 'hunter_cabin' } } }),
  ]).then(() => true)`);
  await waitFor(() => evaluate(`app.world.buildings.find((b) => b.id === 'wolf_den')?.state === 'ruin' && app.world.buildings.find((b) => b.id === 'bakery')?.state === 'closed'`), 8000, '地图重建');
  // 地形：新的户外地点与一条穿过树林的路（管理员直接提交提案，由系统求解位置）
  await evaluate(`app.api('/api/proposals/direct', { title: '花园与小路', ops: [
    { op: 'addOutdoorPlace', args: { id: 'honey_garden', kind: 'garden', name: '蜂蜜花园', emoji: '🌼', desc: '村口新辟的小花园', near: 'village_square' } },
    { op: 'addPath', args: { from: 'village_square', to: 'hunter_cabin', surface: 'dirt' } } ] }).then(() => true)`);
  await waitFor(() => evaluate(`Boolean(app.world.locations.honey_garden)`), 8000, '新地点');
  await evaluate(`(() => { const r = app.world.locations.honey_garden.rect; app.follow = null; app.cam.x = (r.x + r.w / 2) * 32; app.cam.y = (r.y + r.h / 2) * 32; return true; })()`);
}, { wait: 1200 });
await step('18d-expand', async () => {
  // 地图扩展：向西长出一片新地方（原来的一切整体平移），镜头移到新地块
  await evaluate(`app.api('/api/world/op', { op: 'expandMap', args: { side: 'west', by: 16, biome: 'autumn', name: '西坡', seed: 7, places: [
    { id: 'west_inn', kind: 'inn', name: '西坡客栈' }, { id: 'west_orchard', kind: 'orchard', name: '苹果园' }, { id: 'west_cottage', kind: 'cottage', name: '新来的小屋' } ] } }).then(() => true)`);
  await waitFor(() => evaluate(`app.world.W === 80 && Boolean(app.world.locations.west_inn)`), 8000, '地图扩展');
  await evaluate(`(() => { const b = app.world.buildings.find((x) => x.id === 'west_inn'); app.follow = null; app.cam.x = (b.x + 6) * 32; app.cam.y = (b.y + 4) * 32; return true; })()`);
}, { wait: 1200 });
await step('18e-adjacent', async () => {
  // 相邻的地图：东边连上一张「城东」，打开区域菜单切过去
  const id = await evaluate(`app.api('/api/proposals/direct', { title: '东边的新街区', ops: [{ op: 'addAdjacentRegion', args: { id: 'chengdong', name: '城东', side: 'east', length: 40, fromName: '城中', biome: 'village',
    areas: [{ id: 'cd_a', size: 'large', places: [{ id: 'cd_market', kind: 'market', name: '东市' }, { id: 'cd_inn', kind: 'inn', name: '东门客栈' }, { id: 'cd_house', kind: 'house', name: '新街小屋' }] }] } }] }).then((r) => r.id, (e) => { console.log('direct', e.message); return null; })`);
  if (!id) throw new Error('提交相邻地图的提案失败');
  await waitFor(() => evaluate(`app.api('/api/proposals').then((d) => d.proposals.find((p) => p.id === '${id}')?.status === 'awaiting')`), 8000, '等待终审').catch(async (e) => {
    throw new Error(`${e.message}：${await evaluate(`app.api('/api/proposals').then((d) => JSON.stringify(d.proposals.find((p) => p.id === '${id}')?.status + ' ' + JSON.stringify(d.proposals.find((p) => p.id === '${id}')?.result)))`)}`);
  });
  await evaluate(`app.api('/api/proposals/decide', { id: '${id}', approve: true }).then(() => true)`);
  await waitFor(() => evaluate(`Boolean(app.regionWorlds.chengdong) && !document.querySelector('#region-chip').hidden`), 10000, '区域菜单');
  await click('#region-chip');
  await waitFor(() => evaluate(`document.querySelectorAll('#region-menu [data-region]').length >= 2`), 5000, '菜单');
  await click('#region-menu [data-region="chengdong"]');
  await waitFor(() => evaluate(`app.view === 'chengdong'`), 5000, '切到城东');
  await evaluate(`(() => { const p = app.world.passages[0]; app.cam.x = (p.x + 8) * 32; app.cam.y = p.y * 32; return true; })()`);
}, { wait: 1200 });
await step('31-night-watch-outline', async () => {
  // 《夜巡》的完整大纲：结局与进度、编辑器（表单 / JSON）、修改分级的面板
  await send('Page.navigate', { url: `${base}/w/night-watch/?mode=observe` });
  await waitFor(() => evaluate(`document.querySelectorAll('#roster .rcard').length >= 5 && document.title.includes('夜巡')`), 15000, '夜巡世界');
  await sleep(1000); // 名册先渲染出来，顶栏的按钮稍后才接上事件
  await click('#story-chip');
  await waitFor(() => evaluate(`Boolean(document.querySelector('.stabs [data-t="outline"]'))`), 8000, '故事面板');
  await click('.stabs [data-t="outline"]');
  await waitFor(() => evaluate(`document.querySelector('#story-body').textContent.includes('长夜无人') && Boolean(document.querySelector('#ol-edit'))`), 8000, '完整大纲');
}, { wait: 600 });
await step('31b-outline-editor', async () => {
  await click('#ol-edit');
  await waitFor(() => evaluate(`document.querySelectorAll('.ol-ed-act').length >= 7`), 8000, '大纲编辑器');
  await click('#ol-json');
  await waitFor(() => evaluate(`Boolean(document.querySelector('#ol-json-text'))`), 4000, 'JSON 编辑');
  await click('#ol-json');
  await waitFor(() => evaluate(`document.querySelectorAll('.ol-ed-act').length >= 7`), 4000, '回到表单');
  // 改一幕的计划 → 提交评审（没有模型时只有规则校验）→ 保存
  await evaluate(`(() => { const t = document.querySelector('textarea[data-k$=".plan"]'); t.value += '（浏览器检查）'; t.dispatchEvent(new Event('input')); return true; })()`);
  await click('#ol-review');
  await waitFor(() => evaluate(`Boolean(document.querySelector('.ol-review')) && !document.querySelector('#ol-save').disabled`), 10000, '评审结果');
  await click('#ol-save');
  await waitFor(() => evaluate(`Boolean(document.querySelector('#ol-edit')) && document.querySelector('#story-body').textContent.includes('浏览器检查')`), 8000, '保存后的大纲');
}, { wait: 600 });
await step('31c-rating', async () => {
  await click('#ol-rate');
  await waitFor(() => evaluate(`Boolean(document.querySelector('#rt-to'))`), 8000, '修改分级');
}, { wait: 800 });
await step('15-lobby', async () => {
  await send('Page.navigate', { url: `${base}/` });
  await waitFor(() => evaluate(`document.querySelectorAll('.world-card').length >= 1`), 10000, '世界大厅');
});
await step('14-admin-settings', async () => {
  await send('Page.navigate', { url: `${base}/admin/#settings` });
  await waitFor(() => evaluate(`document.querySelectorAll('.setting').length > 20`), 10000, '管理面板 · 设置');
  // 改一项，保存按钮可用
  await evaluate(`(() => { const i = document.querySelector('[data-k="MAX_CLIENTS"]'); i.value = '150'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await waitFor(() => evaluate(`!document.querySelector('#s-save').disabled`), 3000, '保存按钮');
});
await step('16-admin-llm', async () => {
  await send('Page.navigate', { url: `${base}/admin/#llm` });
  await waitFor(() => evaluate(`document.querySelector('#page')?.textContent.includes('队列')`), 10000, '管理面板 · 调度');
});
await step('17-admin-worlds', async () => {
  await send('Page.navigate', { url: `${base}/admin/#worlds` });
  await waitFor(() => evaluate(`document.querySelector('#page')?.textContent.includes('yunxi')`), 10000, '管理面板 · 世界');
});
await step('21-admin-overview', async () => {
  await send('Page.navigate', { url: `${base}/admin/#overview` });
  await waitFor(() => evaluate(`document.querySelector('#page')?.textContent.includes('运行中的世界')`), 10000, '管理面板 · 概览');
});
await step('22-admin-reports', async () => {
  await send('Page.navigate', { url: `${base}/admin/#reports` });
  await waitFor(() => evaluate(`document.querySelector('#page')?.textContent.includes('举报')`), 10000, '管理面板 · 举报');
});
await step('27-admin-world-settings', async () => {
  await send('Page.navigate', { url: `${base}/admin/#worlds` });
  await evaluate(`location.reload(), true`); // 同一个地址只改 hash 不会刷新：先关掉上一步的对话框
  await sleep(500);
  await waitFor(() => evaluate(`Boolean(document.querySelector('[data-settings="yunxi"]'))`), 10000, '世界列表');
  await evaluate(`document.querySelector('[data-settings="yunxi"]').click(), true`);
  await waitFor(() => evaluate(`Boolean(document.querySelector('.dialog [name="rating"]'))`), 10000, '世界设置对话框');
});
// 前端资源版本（重构方案 §7.6）：二次打开页面时脚本与样式全部命中浏览器缓存；发现新版本时出现提示条
await step('29-asset-cache', async () => {
  await send('Network.enable');
  for (const page of ['lobby.html', 'admin/', 'w/yunxi/?mode=observe']) {
    await send('Page.navigate', { url: `${base}/${page}` });
    await waitFor(() => evaluate(`document.readyState === 'complete'`), 15000, '页面加载');
    await sleep(800);
    // 先离开再回来（同一个 URL 直接导航会被当成「刷新」）
    await send('Page.navigate', { url: 'about:blank' });
    await sleep(300);
    net.length = 0;
    await send('Page.navigate', { url: `${base}/${page}` });
    await waitFor(() => evaluate(`document.readyState === 'complete'`), 15000, '再次加载');
    await sleep(800);
    const fetched = net.filter((r) => /\.(js|css)(\?|$)/.test(r.url) && r.url.startsWith(base) && !r.cached && !cachedIds.has(r.id));
    if (fetched.length) throw new Error(`${page} 二次打开时仍从服务器取了 ${fetched.length} 个脚本 / 样式：${fetched.slice(0, 3).map((r) => r.url.replace(base, '')).join('、')}`);
    const unversioned = net.filter((r) => /\.(js|css)(\?|$)/.test(r.url) && r.url.startsWith(base) && !/[?&]v=[0-9a-f]{10}/.test(r.url));
    if (unversioned.length) throw new Error(`${page} 有没带版本的资源（import map 漏项？）：${unversioned.slice(0, 3).map((r) => r.url.replace(base, '')).join('、')}`);
    // 版本没变：不能误报「已更新」（等页面发出过接口请求、收到过 SSE 的 init）
    await sleep(1500);
    if (await evaluate(`Boolean(document.querySelector('#version-bar'))`)) throw new Error(`${page} 版本没变却出现了更新提示`);
  }
  await send('Network.disable');
}, { screenshot: false });
await step('30-update-notice', async () => {
  // 模拟服务端换了版本（真实场景来自 SSE init / X-Build / api/build）：提示条出现；有输入内容时不自动刷新
  await evaluate(`import('./js/version.js').then((v) => { v.seen('ffffffffff'); return true; })`);
  await waitFor(() => evaluate(`Boolean(document.querySelector('#version-bar'))`), 3000, '更新提示条');
}, { wait: 300 });
// 公网模式：游客点互动入口 → 弹出登录框 → 注册 → 自动继续刚才的操作（现身）
const pubPort = await freePort();
const pub = spawn(process.execPath, ['server/index.ts'], { env: { ...env, PORT: String(pubPort), PUBLIC_MODE: '1', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'town-bc-pub-')) }, stdio: ['ignore', 'pipe', 'pipe'] });
procs.push(pub);
pub.stdout.on('data', (d) => (serverLog += d));
pub.stderr.on('data', (d) => (serverLog += d));
const pubBase = `http://127.0.0.1:${pubPort}`;
await waitFor(() => fetch(`${pubBase}/w/yunxi/`).then((r) => r.ok), 15000, '公网模式服务器启动');
await step('24-public-login', async () => {
  await send('Page.navigate', { url: `${pubBase}/w/yunxi/?mode=observe` });
  await waitFor(() => evaluate(`Boolean(window.app?.perms?.loginToInteract)`), 15000, '游客身份');
  // 游客现身：先弹出登录框
  await evaluate(`(window.__av = app.api('/api/avatar', { color: '#64b5f6' }).then((r) => r.avatar.name, (e) => 'ERR ' + e.message), true)`);
  await waitFor(() => evaluate(`Boolean(document.querySelector('#auth-form'))`), 5000, '登录框');
  await evaluate(`document.querySelector('#auth-switch').click(), true`);
  await waitFor(() => evaluate(`Boolean(document.querySelector('#auth-form input[name="nickname"]'))`), 5000, '注册表单');
  await evaluate(`(() => { const f = document.querySelector('#auth-form'); f.username.value = 'browser_check'; f.nickname.value = '巡检员'; f.password.value = 'correct-horse-9'; f.requestSubmit(); return true; })()`);
  const name = await waitFor(() => evaluate(`window.__av instanceof Promise ? window.__av.then((x) => x) : null`), 10000, '注册后自动继续现身');
  if (name !== '巡检员') throw new Error(`现身结果：${name}`);
});

ws.close();
cleanup();
for (const s of steps) console.log(`${s.errors.length ? '✖' : '✔'} ${s.name}${s.errors.length ? `\n    ${s.errors.join('\n    ')}` : ''}`);
const extra = problems.filter((p) => !steps.some((s) => s.errors.includes(p)));
if (extra.length) console.log(`其他错误：\n    ${extra.join('\n    ')}`);
if (steps.some((x) => x.errors.length)) { const api = serverLog.split('\n').filter((l) => l.includes('[api]')).slice(-5); if (api.length) console.log(`服务端错误：\n    ${api.join('\n    ')}`); }
if (/Error|错误/.test(serverLog) && /at .*\.js:\d+/.test(serverLog)) console.log(`服务器日志里有异常：\n${serverLog.slice(-2000)}`);
console.log(`\n截图：${OUT}\n${problems.length ? `✖ 共 ${problems.length} 个错误` : '✔ 没有错误'}`);
process.exit(problems.length ? 1 : 0);
