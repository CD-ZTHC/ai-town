// 服务入口：设置、账号、世界管理器（多世界）、HTTP 应用（Hono，见 http/app.ts），然后监听端口
import fs from 'node:fs';
import { handleUpgrade, netSummary } from './net/realtime.ts';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import v8 from 'node:v8';
import { serve } from '@hono/node-server';
import * as settings from './settings/index.ts';
import { Town, llmPublic } from './sim.ts';
import * as llm from './llm.ts';
import { config } from './guard.ts';
import { Accounts, installRefs } from './accounts/index.ts';
import { authorize } from './accounts/authz.ts';
import { WorldRegistry } from './worlds/registry.ts';
import { WorldManager, WorldFullError } from './worlds/manager.ts';
import { officialPack, officialIds, loadPack } from './worlds/pack.ts';
import { enabledOfficial } from './worlds/enabled.ts';
import { createApp } from './http/app.ts';
import { worldsApi } from './http/worlds-api.ts';
import { HttpError } from './http/util.ts';
import { worldPage } from './http/pages.ts';
import { Ledger, budgetPolicy, LEVEL_NAMES } from './scheduler/budget.ts';
import { CLASS_NAMES } from './scheduler/classes.ts';
import { memoryView, processMem, watchMemory } from './memstat.ts';
import type { Server } from 'node:http';
import type { World } from './types/world.ts';
import type { Ctx } from './types/http.ts';

// 设置中心：保存的值（data/settings.json）> 环境变量（只作初始值）> 默认值。
// 还起作用的环境变量写错时直接报错退出，不悄悄用默认值；先读设置文件，才知道哪些环境变量已经不起作用
settings.load();
const bad = settings.envProblems();
if (bad.length) {
  console.error(`[settings] 环境变量不合法：\n  ${bad.join('\n  ')}`);
  process.exit(1);
}
// 环境变量只作初始值：还没保存过的项导入设置文件，之后以保存的值为准（与已保存的值不同的环境变量会被忽略并提示）
settings.seedFromEnv();
const retired = settings.retiredEnv();
if (retired.length) console.warn(`[settings] 这些环境变量属于已经删除的功能，不再起作用，可以从 .env 里删掉：${retired.join('、')}`);
const PORT = settings.get('PORT');
const HOST = settings.get('HOST') || undefined;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.resolve(settings.get('DATA_DIR'));

// ---------- 账号与世界登记 ----------
const accounts = new Accounts({ file: path.join(DATA, 'accounts.db'), reservedNames: () => officialIds().flatMap((id) => officialPack(id).world.personas.map((p: { name: string }) => p.name)) });
installRefs(accounts);
setInterval(() => accounts.sweepSessions(), 3600_000).unref();
let manager: WorldManager | null = null;
const registry = new WorldRegistry(accounts.db, { onChange: (id) => manager?.onStatus(id) });

// 官方世界登记：只登记管理员启用的世界包（WORLDS_ENABLED，默认只有云溪镇）；没启用的世界包不登记、不运行。
// 以前登记过、现在没启用的世界：登记保留（存档不动），但不能打开、不进大厅，重新启用后照常继续。
// 原来的同名环境变量（STORY_RATING、STORYTELLER、MODS）只在第一次登记时写入官方世界的设置（§14.8）
const enabled = enabledOfficial(officialIds(), settings.get('WORLDS_ENABLED'));
for (const id of enabled.unknown) console.warn(`[worlds] WORLDS_ENABLED 里的 ${id} 没有对应的世界包（worlds/${id}），已忽略`);
for (const id of enabled.ids) {
  const p = officialPack(id);
  const first = !registry.get(id);
  registry.ensureOfficial(id, {
    title: p.world.voice.name, summary: p.world.lore.summary.slice(0, 200), packHash: p.hash, rating: p.world.meta.rating, listed: p.world.listed !== false,
    settings: first && id === 'yunxi' ? { rating: process.env.STORY_RATING || undefined, storyteller: process.env.STORYTELLER || undefined, mods: settings.get('MODS') } : {},
  });
}

// ---------- 世界管理器 ----------
function makeTown(world: World, root: string): Town {
  const pack = world.official ? officialPack(world.id) : loadPack(path.join(root, 'pack'));
  const s = world.settings || {};
  const town = new Town({
    dataDir: root,
    worldId: world.id,
    pack,
    worldSettings: { rating: s.rating, storyteller: s.storyteller, mods: s.mods || [], migration: s.migration !== false, epic: s.epic !== false, ...(Number.isInteger(s.deathNamed) ? { deathNamed: s.deathNamed } : {}) },
  });
  return town;
}
manager = new WorldManager({
  data: DATA, registry, makeTown,
  // 没启用的官方世界包不能打开
  canOpen: (w) => !w.official || enabled.ids.includes(w.id),
  onWire: (world, t) => {
    // 决策的终审人（§8）：管理员终审（公网 + 设置了令牌时），否则超时交给 AI 裁决官
    const human = config.publicMode && Boolean(config.adminToken);
    t.votes.requireAdmin = human;
    t.proposalSystem.requireAdmin = human;
    // 故事完结 / 开启下一部、分级修改（docs/design/epic-outline.md）：写进世界登记（大厅的徽章、下次加载时的分级）
    t.on('ended', (e: { title: string; kind: string; day: number; part: number } | null) => {
      try { registry.update(world.id, { settings: { ended: e ? { title: e.title, kind: e.kind, day: e.day, part: e.part } : null } }); } catch (err) { console.warn('[worlds] 记录完结失败：', (err as Error).message); }
    });
    t.on('rating', (r: string) => {
      t.worldSettings.rating = r;
      try { registry.update(world.id, { rating: r, settings: { rating: r } }); } catch (err) { console.warn('[worlds] 记录分级失败：', (err as Error).message); }
    });
  },
});
// 常驻世界：只有启用了的才在启动时加载（PINNED_WORLDS 里没启用的忽略）
for (const id of settings.get('PINNED_WORLDS')) {
  if (!manager.enabled(id)) { console.warn(`[worlds] 常驻世界 ${id} 没有启用（WORLDS_ENABLED），不加载`); continue; }
  try { if (registry.get(id)) manager.open(id); } catch (e) { console.warn(`[worlds] 常驻世界 ${id} 加载失败：`, (e as Error).message); }
}
setInterval(() => manager!.tick(), 5000).unref();

// ---------- 统一 AI 调度（§7）：账本记在 usage 表；出队前按世界的分层预算检查 ----------
const ledger = new Ledger(accounts.db);
llm.onUsage((e) => ledger.add(e));
const budget = budgetPolicy({ ledger, world: (id) => registry.get(id) });
llm.setBudgetPolicy(budget.allow);

/** 调度面板（管理员）：各级别队列、各世界用量排行与降级档位、正在进行的调用 */
function llmView() {
  return {
    classes: llm.sched.view().map((x) => ({ ...x, name: CLASS_NAMES[x.cls] })),
    ranking: ledger.ranking().map((r) => ({ ...r, title: registry.get(r.id)?.title || r.id, level: budget.level(r.id), levelName: LEVEL_NAMES[budget.level(r.id)], limit: Number.isFinite(budget.worldLimit(registry.get(r.id))) ? budget.worldLimit(registry.get(r.id)) : null })),
    concurrency: settings.get('LLM_CONCURRENCY'), inflight: llm.stats.inflight, dayTokens: llm.stats.dayTokens, dailyBudget: llm.stats.dailyBudget,
    active: llm.stats.active.map((a) => ({ label: a.label, agent: a.agent, ms: Date.now() - a.since })),
  };
}

let llmDirty = false;
llm.onActivity(() => { llmDirty = true; });
setInterval(() => { if (llmDirty || llm.stats.active.length) { llmDirty = false; manager!.broadcastAll('llm', llmPublic()); } }, 400);

/** 请求对应的世界：检查可见性（预览中 / 已下架的只有 owner 和管理员能看），按需加载；满员时 503 */
function resolveWorld(c: Ctx, id: string | null | undefined) {
  const w = registry.get(id);
  const ok = authorize(c.get('who') || {}, 'world.view', w);
  if (ok !== true) throw new HttpError(w && w.status === 'suspended' ? 403 : 404, ok);
  try { return manager!.open(id!); } catch (e) {
    if (e instanceof WorldFullError) throw new HttpError(503, e.message, { retryAfter: e.retryAfter, full: true });
    throw e;
  }
}

const RESTART_CODE = 75;
const supervised = typeof process.send === 'function';
function restart() {
  // 存盘、通知在线页面「服务器正在重启」，再以 75 退出，由守护进程（server/main.ts）立即拉起
  manager!.broadcastAll('restart', { at: Date.now() });
  setTimeout(() => { manager!.closeAll(); process.exit(RESTART_CODE); }, 300);
}
/** 保存设置前提示影响范围：例如把世界上限调小会卸载哪些世界 */
function impactOf(changes: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (changes.MAX_ACTIVE_WORLDS != null) {
    const n = Number(changes.MAX_ACTIVE_WORLDS);
    const over = manager!.loaded.size - n;
    if (over > 0) {
      const victims = [...manager!.loaded.values()].filter((h) => !manager!.isPinned(h.id)).sort((a, b) => a.clients.size - b.clients.size || a.lastViewer - b.lastViewer).slice(0, over);
      const watched = victims.filter((h) => h.clients.size);
      out.push(`将卸载 ${victims.length} 个世界${watched.length ? `，其中 ${watched.length} 个有 ${watched.reduce((s, h) => s + h.clients.size, 0)} 位观众` : ''}（新的上限在有人打开世界时生效）`);
    }
  }
  if (changes.REGISTER_OPEN === false) out.push('关闭注册：新访客将无法注册账号（已有账号不受影响）');
  if (changes.ALLOW_INTERACTION === false) out.push('关闭互动：所有世界变成纯观赏模式');
  return out;
}

const app = createApp({
  publicDir: path.join(ROOT, 'public'),
  revision: (() => { try { return fs.readFileSync(path.join(ROOT, 'REVISION'), 'utf8').trim() || null; } catch { return null; } })(),
  accounts,
  admin: {
    restart, supervised: () => supervised, impactOf, manager, registry, llmView, budget, ledger, enabledWorlds: () => enabled.ids,
    memory: () => ({ ...memoryView([...manager!.loaded.values()]), alertMb: settings.get('MEM_ALERT_MB'), heapLimitMb: Math.round(v8.getHeapStatistics().heap_size_limit / 1048576) }),
  },
  routes: [
    ['worlds', worldsApi({ registry, manager: manager!, accounts })],
  ],
  worlds: {
    lobby: true,
    defaultId: () => settings.get('DEFAULT_WORLD'),
    resolve: resolveWorld,
    page: (c, id) => worldPage({ c, id, registry, manager: manager! }),
    // rt：实时通道的连接数与观众上报的往返延迟、推送到达间隔（docs/design/realtime.md §7）
    health: () => ({ worlds: manager!.view().map(({ id, viewers, idle }) => { const h = manager!.get(id); return { id, viewers, idle, ...(h?.rt.size ? { rt: netSummary(h) } : {}) }; }), clients: manager!.view().reduce((s, w) => s + w.viewers, 0), rssMb: processMem().rss }),
  },
});

const server = serve({ fetch: app.fetch, port: PORT, hostname: HOST }, () => {
  // 端口监听成功、常驻世界已加载：当前设置版本标记为「正常」，告诉守护进程启动成功
  settings.markGood();
  process.send?.({ type: 'ready' });
  const mode = config.publicMode ? `公网模式${config.adminToken ? '（已设置管理员令牌）' : '（⚠️ 未设置 ADMIN_TOKEN，无法认领超级管理员）'}` : '本地模式（所有访问者均为管理员，请勿直接暴露到公网）';
  console.log(`\n  🌸 AI Town 已开放： http://${HOST || 'localhost'}:${PORT}（${registry.list({ status: 'public' }).filter((w) => manager!.enabled(w.id)).length} 个公开世界，运行中 ${manager!.loaded.size}）\n  🔐 ${mode}\n  🧠 LLM: ${llm.stats.enabled ? `${llm.stats.model}（快：${llm.stats.models.fast} · 强：${llm.stats.models.smart}）${llm.stats.dailyBudget ? ` · 每日预算 ${llm.stats.dailyBudget.toLocaleString()} tokens` : ''}` : '未配置（使用规则兜底）'}\n`);
});
// 内存告警（重构方案 §6.2）：常驻内存超过 MEM_ALERT_MB 时写审计，概览页会显示
watchMemory({
  limitMb: () => settings.get('MEM_ALERT_MB'),
  onHigh: (mem) => {
    console.warn(`[mem] 服务进程常驻内存 ${mem.rss}MB，超过告警阈值`);
    accounts.audit({ actor: 'system', action: 'memory.high', target: `${mem.rss}MB`, detail: { ...mem, sse: memoryView([...manager!.loaded.values()]).sse } });
  },
});
(server as Server).headersTimeout = 20_000;
// 游戏模式的实时通道（WebSocket，docs/design/realtime.md §3）：只接受 /api/realtime 这类路径，其余的升级请求直接关掉
(server as Server).on('upgrade', (req, socket) => {
  if (!handleUpgrade(req, socket, { hostOf: (id) => manager!.get(id), defaultWorld: () => settings.get('DEFAULT_WORLD') })) socket.destroy();
});
(server as Server).requestTimeout = 30_000;

const shutdown = () => { manager!.closeAll(); accounts.close(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
