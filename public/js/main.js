// 前端入口：实时数据流、相机与输入、渲染循环
import * as Sfx from './sfx.js';
import * as Stage from './stage.js';
import * as Realtime from './realtime.js';
import { Renderer, TS } from './render.js';
import * as UI from './ui.js';
import * as Modes from './modes.js';
import * as Immerse from './immerse.js';
import * as Play from './play.js';
import * as Life from './life.js';
import * as Trade from './life/trade.js';
import { requireLogin } from './ui/auth.js';
import * as Version from './version.js';
import * as Adventure from './adventure.js';
import { mustLeave, retryAt, camRange } from './regionview.js';
import { worldTheme, worldIdFromPath } from './theme.js';

export const storage = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
};

const canvas = document.getElementById('world');
const minimap = document.getElementById('minimap');
const renderer = new Renderer(canvas, minimap);

export const app = {
  ready: false,
  world: null,
  view: 'town', // 当前查看的区域
  regionWorlds: {},
  regionsOpen: {},
  avatars: [],
  meta: {},
  snap: null,
  disp: {},
  cdisp: {},
  logs: [],
  board: [],
  llm: null,
  cam: { x: 22.5 * TS, y: 22 * TS, zoom: 1.3, tx: null, ty: null },
  follow: null,
  selected: null,
  hover: null,
  forceFestival: false,
  renderer,
  perms: { admin: false, interaction: true, canTry: true, publicMode: false },
  // 相对路径：支持部署在子路径下（例如 https://example.com/town/）
  api: async (path, body, { retried = false } = {}) => {
    const headers = {};
    const token = storage.get('town-admin');
    if (token) headers['X-Admin-Token'] = token;
    const opts = body === undefined ? { headers } : { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    const res = Version.fromResponse(await fetch(path.replace(/^\//, ''), opts));
    let data = {};
    try { data = await res.json(); } catch {}
    // 游客点了互动入口：弹出登录框，登录成功后自动继续刚才的操作
    if (res.status === 401 && data.login && !retried) {
      await requireLogin(data.error);
      return app.api(path, body, { retried: true });
    }
    if (!res.ok) { const e = new Error(data.error || `请求失败（${res.status}）`); e.status = res.status; throw e; }
    return data;
  },
  async refreshPerms() {
    try { app.perms = await app.api('/api/me'); } catch {}
    // 能不能看到互动入口：能互动，或者登录之后就能互动（游客点下去会弹出登录框）
    app.perms.canTry = Boolean(app.perms.interaction || app.perms.loginToInteract);
    UI.applyPerms();
    // owner：有待终审的决策时提醒（每次打开页面提醒一次）
    if (app.perms.reviewer === 'owner' && app.perms.pendingDecisions && !app.remindedDecisions) {
      app.remindedDecisions = true;
      UI.toast(`🔔 有 ${app.perms.pendingDecisions} 项决策等你终审（在「⚖️ 决策」里；超时后由 AI 裁决官决定）`, 8000);
    }
  },
  select(id, { focus = true } = {}) {
    // 路人（docs/design/populace.md §9）：不跟随、不打开检查器，弹出搭话的窗口
    if (UI.isPasserby(id)) { UI.openPasserby(id); return; }
    app.selected = id;
    if (id && focus) app.follow = id;
    UI.openInspector(id);
    UI.refreshRoster();
  },
  focusAgent(id) {
    app.follow = id;
  },
  /** 切换查看的区域（小镇 / 暗月界） */
  setView(id, { center = true } = {}) {
    const w = app.regionWorlds[id];
    if (!w || app.view === id) return;
    // 休眠的区域只有名字和尺寸（docs/design/adventure.md §3.5）：先取地图（同时唤醒它），取到再切；
    // 取失败了按退避等一阵再试（跟随逻辑每帧都会来问，不能每帧发请求）
    if (w.stub) {
      if (performance.now() < retryAt(app.regionFail?.[id])) return;
      app.loadRegion(id).then(() => app.setView(id, { center })).catch(() => {});
      return;
    }
    app.view = id;
    Realtime.view(id); // 战斗通道只推看着的这张地图
    app.world = w;
    renderer.setWorld(w);
    app.disp = {}; app.cdisp = {}; app.vdisp = {};
    if (center && w.gate) { app.cam.x = w.gate.x * TS; app.cam.y = w.gate.y * TS; }
    // 还没开放的区域（例如跟着住在那边的人过去）：提示一次，免得以为画面卡住了
    if (id !== 'town' && !app.regionsOpen[id]?.open && !(app.closedHinted ||= new Set()).has(id)) {
      app.closedHinted.add(id);
      UI.toast(`🔒 「${app.regionsOpen[id]?.name || id}」还没有开放，现在只是远远看一眼`, 5000);
    }
    UI.onRegions?.();
  },
  /** 这些区域上有观众正在看的人：跟随的、选中的、自己的化身（未开放的区域里有他们时不切回主地图） */
  watchedRegions() {
    const at = (id) => app.snap?.agents.find((a) => a.id === id)?.region || null;
    const mine = (app.snap?.avatars || []).find((v) => v.id === app.perms?.avatar)?.region || null;
    return [at(app.follow), at(app.selected), mine].filter(Boolean);
  },
  /** 取一张区域的完整地图（休眠的区域不随初始数据下发） */
  async loadRegion(id) {
    if (app.regionLoading?.[id]) return app.regionLoading[id];
    (app.regionLoading ||= {})[id] = app.api(`/api/region?id=${encodeURIComponent(id)}`).then((r) => {
      app.regionWorlds[id] = r.world;
      if (r.regionsOpen) app.regionsOpen = r.regionsOpen;
      if (app.regionFail) delete app.regionFail[id];
    }).catch((e) => {
      const f = ((app.regionFail ||= {})[id] ||= { n: 0, at: 0 });
      f.n += 1; f.at = performance.now();
      if (f.n === 1) UI.toast(`🗺 「${app.regionsOpen[id]?.name || id}」的地图${e.status === 403 ? '还没有开放' : '暂时取不到'}`, 4000);
      throw e;
    }).finally(() => { delete app.regionLoading[id]; });
    return app.regionLoading[id];
  },
  agentWorldPos(id) {
    const a = app.snap?.agents.find((x) => x.id === id);
    if (!a) return null;
    // 跟随的人去了别的区域：画面跟过去
    if ((a.region || 'town') !== app.view) { app.setView(a.region || 'town', { center: false }); return null; }
    if (a.inside) {
      const b = app.world.buildings.find((b) => b.id === a.inside);
      if (b) return [(b.x + b.w / 2) * TS, (b.y + b.h / 2) * TS];
    }
    const d = app.disp[id] || a;
    return [(d.dx ?? a.x) * TS + TS / 2, (d.dy ?? a.y) * TS + TS / 2];
  },
};
window.app = app;

/** 按世界切换 <html data-theme>；默认主题（云溪镇）移除该属性 */
export function applyWorldTheme(worldId, map) {
  const theme = worldTheme(worldId, { generator: map?.generator || null, biomes: Boolean(map?.biomes) });
  if (theme) document.documentElement.setAttribute('data-theme', theme);
  else if (worldId) document.documentElement.removeAttribute('data-theme');
}

// 当前正在进行的日历事件（节日等），与服务端 kernel/spec.js 的 activeEvents 保持一致
const hm = (s) => { const m = /(\d{1,2})[:：](\d{2})/.exec(String(s)); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
export function activeEvents(day, minute) {
  return (app.spec?.calendar.events || []).filter((e) => e.day === day && minute >= (hm(e.from) ?? 0) && minute < (e.to ? hm(e.to) : 1440));
}

// ---------- 数据流 ----------
// 快照每秒只推几次（服务端 TICK_HZ）：记下上一帧的坐标，渲染时在两帧之间线性插值（落后一帧，换来匀速的移动）
const posOf = (s) => {
  const m = {};
  for (const a of s?.agents || []) m[`a:${a.id}`] = a;
  for (const c of s?.creatures || []) m[`c:${c.id}`] = c;
  for (const th of s?.dark?.threats || []) m[`t:${th.id}`] = th;
  for (const v of s?.avatars || []) m[`v:${v.id}`] = v;
  return m;
};
function onSnap(s) {
  const now = performance.now();
  // 上一帧的位置取「此刻插值到的位置」，新旧两段首尾相接，推送不均匀时也不跳
  const prev = {};
  for (const [k, p] of Object.entries(posOf(app.snap))) prev[k] = lerpPos(k, p, now);
  const gap = app.snapAt ? now - app.snapAt : 250;
  app.snapGap = Math.max(50, Math.min(1000, gap * 0.7 + (app.snapGap || gap) * 0.3));
  app.prevPos = prev;
  app.snapAt = now;
  app.snap = s;
}
/** 插值后的坐标（k：a:/c:/t:/v: + id；p：当前快照里的对象） */
function lerpPos(k, p, now = performance.now()) {
  const q = app.prevPos?.[k];
  if (!q || !app.snapAt) return { x: p.x, y: p.y };
  const f = Math.max(0, Math.min(1, (now - app.snapAt) / (app.snapGap || 250)));
  if (Math.hypot(p.x - q.x, p.y - q.y) > 4) return { x: p.x, y: p.y }; // 瞬移（进出建筑、传送）不插值
  return { x: q.x + (p.x - q.x) * f, y: q.y + (p.y - q.y) * f };
}

function connect() {
  const es = new EventSource('api/stream');
  es.addEventListener('init', (e) => {
    const d = JSON.parse(e.data);
    Version.seen(d.build);
    const first = !app.world;
    // 休眠区域只给了 stub：之前取到过完整地图的接着用（地图本身不会因为休眠改变）
    const prevWorlds = app.regionWorlds || {};
    app.regionWorlds = { town: d.world, ...Object.fromEntries(Object.entries(d.regions || {}).map(([id, w]) => [id, w.stub && prevWorlds[id] && !prevWorlds[id].stub ? prevWorlds[id] : w])) };
    app.adventureMeta = d.adventure || null;
    app.populace = d.populace || null;
    app.links = d.links || []; // 地图之间的路口（游戏模式预判过图）
    app.regionsOpen = d.regionsOpen || {};
    if (!app.regionWorlds[app.view] || app.regionWorlds[app.view].stub || mustLeave(app.view, app.regionsOpen, app.watchedRegions())) {
      const want = app.view;
      app.view = 'town';
      if (app.regionWorlds[want]?.stub && !mustLeave(want, app.regionsOpen, app.watchedRegions())) app.loadRegion(want).then(() => app.setView(want, { center: false })).catch(() => {});
    }
    const viewChanged = app.world && app.world.id !== app.view;
    app.world = app.regionWorlds[app.view];
    // 世界主题：镜川（及其它 layout-v1 奇幻世界）换成星夜钴蓝主题；云溪镇不挂 data-theme，保持原样
    app.worldId = d.worldId || app.worldId || worldIdFromPath(location.pathname);
    renderer.worldId = app.worldId;
    applyWorldTheme(app.worldId, d.world);
    app.weathers = d.weathers;
    app.spec = d.spec;
    // 生活系统（docs/design/mmo-life.md）：有它的世界走 MMO 的界面（隐藏导演工具，见 modes.css 的 body.life-world）
    app.life = d.life || null;
    document.body.classList.toggle('life-world', Boolean(app.life));
    // 生活世界默认关掉后台推演：导演类入口（沉浸、故事、关系网、建设编年史、决策、发布事件）一并收起
    app.quiet = Boolean(app.life && !app.life.directors);
    document.body.classList.toggle('quiet-world', app.quiet);
    // 新 MMORPG 世界（life.narrative === false）：彻底关掉小说 / 剧情倒计时等叙事入口；yunxi 不写这个字段，行为不变
    app.narrativeOff = Boolean(app.life && app.life.narrative === false);
    document.body.classList.toggle('narrative-off', app.narrativeOff);
    if (app.life) Life.load().catch(() => {});
    const dp = document.querySelector('#dock-play span');
    if (dp) dp.textContent = app.life ? '冒险' : '游戏';
    app.meta = Object.fromEntries(d.agents.map((a) => [a.id, a]));
    app.logs = d.logs;
    app.board = d.board;
    app.llm = d.llm;
    app.snap = d.state;
    app.prevPos = null;
    app.disp = {};
    if (first || viewChanged || app.view === 'town') renderer.setWorld(app.world);
    renderer.setAgents(d.agents);
    renderer.setCreatureTypes(d.spec?.creatures);
    renderer.creatureLooks = Object.fromEntries(Object.entries(d.spec?.creatures || {}).map(([id, c]) => [id, c.look]));
    renderer.abilityOf = (id) => app.spec?.abilities?.find((x) => x.id === id) || null;
    for (const a of d.agents) a.portrait = renderer.portraits[a.id];
    UI.init(app, first);
    const perms = app.refreshPerms();
    if (first) {
      perms.then(() => Modes.start());
      resize();
      app.cam.zoom = Math.max(0.8, Math.min(1.7, window.innerWidth / (34 * TS)));
      app.ready = true;
      setTimeout(() => document.getElementById('loading').classList.add('done'), 400);
    }
  });
  es.addEventListener('tick', (e) => { Realtime.onSnapshot(); onSnap(JSON.parse(e.data)); });
  es.addEventListener('log', (e) => UI.onLog(JSON.parse(e.data)));
  es.addEventListener('agent', (e) => UI.onAgentChanged(JSON.parse(e.data).id));
  // 管理员在面板里重启服务器：几秒后 EventSource 会自动重连
  es.addEventListener('restart', () => UI.toast('🔄 服务器正在重启，几秒后自动重连…', 6000));
  // 世界被下架、归档或卸载：停止重连，给出说明
  es.addEventListener('closed', (e) => {
    const { reason } = JSON.parse(e.data || '{}');
    if (/长时间无人观看|腾出位置|服务器停止|世界包已|设置已修改/.test(reason || '')) return; // 暂时卸载：EventSource 会自动重连并重新加载
    es.close();
    UI.worldClosed(reason);
  });
  es.addEventListener('vfx', (e) => {
    const v = JSON.parse(e.data);
    if ((v.region || 'town') !== app.view) return;
    renderer.addVfx(v);
    if (v.preset === 'split' || v.preset === 'quake') renderer.sfx?.(v.preset, v);
  });
  // 演出（docs/design/presentation.md）：排队播放
  es.addEventListener('stage', (e) => Stage.enqueue(JSON.parse(e.data)));
  // 冒险（docs/design/adventure.md）：升级、经验、掉落、撤退、预告、征服……
  es.addEventListener('adv', (e) => Adventure.onAdv(JSON.parse(e.data)));
  es.addEventListener('populace', (e) => { app.populace = JSON.parse(e.data); });
  // 当面交易（只推给交易双方）：接口未上线时不会收到
  es.addEventListener('trade', (e) => { try { Trade.onEvent(JSON.parse(e.data)); } catch {} });
  es.addEventListener('combat', (e) => { const v = JSON.parse(e.data); if ((v.region || 'town') === app.view) renderer.addCombat(v); Play.onCombat?.(v); });
  // 画面里的音效（命中、挥动、低吼……）：只播当前看着的地图里的，按与镜头的距离衰减
  renderer.sfx = (kind, at) => Sfx.play(app.sound, kind, { at, cam: app.cam });
  es.addEventListener('links', (e) => { app.links = JSON.parse(e.data); });
  es.addEventListener('regions', (e) => {
    app.regionsOpen = JSON.parse(e.data);
    // 正在看的人就在这张未开放的地图上时不切走（否则和跟随逻辑来回切换）
    if (mustLeave(app.view, app.regionsOpen, app.watchedRegions())) app.setView('town');
    UI.onRegions?.();
  });
  // 角色登场 / 离场：重建精灵与名册
  es.addEventListener('agents', (e) => {
    const list = JSON.parse(e.data);
    Play.onAgents?.();
    renderer.setAgents(list);
    for (const a of list) a.portrait = renderer.portraits[a.id];
    app.meta = Object.fromEntries(list.map((a) => [a.id, a]));
    UI.onAgents();
  });
  es.addEventListener('story', () => UI.onStory());
  // 每游戏日平均用量（每分钟刷新一次）
  const usage = () => app.api('/api/usage').then((u) => { app.usageAvg = u.avgPerDay; app.metrics = u.metrics; UI.updateBrain(); }).catch(() => {});
  usage();
  if (!app.usageTimer) app.usageTimer = setInterval(usage, 60_000);
  // 新建筑落地：重建地图与静态图层
  es.addEventListener('worldmap', (e) => {
    const w = JSON.parse(e.data);
    app.regionWorlds.town = w;
    // 地图向西 / 向北扩展：原来的一切整体平移，镜头跟着移，画面不跳
    if (w.shift && app.view === 'town') { app.cam.x += w.shift.dx * TS; app.cam.y += w.shift.dy * TS; for (const m of [app.disp, app.cdisp, app.vdisp || {}]) for (const d of Object.values(m)) { if (d.dx != null) { d.dx += w.shift.dx; d.dy += w.shift.dy; } } }
    if (app.view === 'town') { app.world = w; renderer.setWorld(app.world); }
  });
  es.addEventListener('proposals', () => UI.onProposals());
  es.addEventListener('decisions', () => { UI.onDecisions(); UI.onProposals(); });
  es.addEventListener('world', (e) => {
    const w = JSON.parse(e.data);
    app.spec = w.spec;
    // 世界长出了新地方：揭开的动画
    if (w.op && !w.quiet && ['addRegion', 'addAdjacentRegion', 'expandMap'].includes(w.op.op)) renderer.revealRegion(`🌌 ${w.desc}`);
    app.weathers = w.spec.weather;
    renderer.setCreatureTypes(w.spec.creatures);
    UI.onWorld(w);
  });
  es.addEventListener('llm', (e) => { app.llm = JSON.parse(e.data); UI.updateBrain(); });
  es.onerror = () => UI.toast('⚠️ 与小镇的连接中断，正在重连…', 2500);
}
connect();

// ---------- 画布尺寸 ----------
function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  renderer.resize(window.innerWidth, window.innerHeight, dpr);
}
window.addEventListener('resize', resize);

// ---------- 相机 ----------
function clampCam() {
  if (!app.world) return;
  const c = app.cam;
  const W = app.world.W * TS, H = app.world.H * TS;
  const hw = window.innerWidth / 2 / c.zoom, hh = window.innerHeight / 2 / c.zoom;
  // 观察模式：按界面遮挡多让出一些，贴着地图边缘的人也能挪到没被左右面板挡住的地方
  const sf = app.mode === 'observe' ? renderer.safe || { l: 0, r: 0 } : { l: 0, r: 0 };
  const [x0, x1] = camRange(W, hw, c.zoom, Math.max(0, sf.l - 8), Math.max(0, sf.r - 8), 60, 60);
  c.x = Math.max(x0, Math.min(x1, c.x));
  c.y = hh * 2 > H ? H / 2 : Math.max(hh - 120, Math.min(H - hh + 60, c.y));
}
function zoomAt(sx, sy, factor) {
  const c = app.cam;
  const [wx, wy] = renderer.screenToWorld(sx, sy, c);
  c.zoom = Math.max(0.45, Math.min(3.2, c.zoom * factor));
  c.x = wx - (sx - window.innerWidth / 2) / c.zoom;
  c.y = wy - (sy - window.innerHeight / 2) / c.zoom;
  clampCam();
}

app.zoomBy = (f) => zoomAt(innerWidth / 2, innerHeight / 2, f);
app.clampCam = clampCam;

// ---------- 输入 ----------
const pointers = new Map();
let drag = null, pinch = null;
canvas.addEventListener('pointerdown', (e) => {
  if (app.mode === 'immerse') { Immerse.poke(); return; }
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: app.cam.zoom };
    drag = null;
  } else {
    drag = { x: e.clientX, y: e.clientY, cx: app.cam.x, cy: app.cam.y, moved: false };
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    const target = Math.max(0.45, Math.min(3.2, pinch.zoom * (d / pinch.d)));
    zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, target / app.cam.zoom);
    return;
  }
  if (drag) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) > 5) { drag.moved = true; canvas.classList.add('dragging'); app.follow = null; if (app.mode === 'play') Play.free(); }
    if (drag.moved) {
      app.cam.x = drag.cx - dx / app.cam.zoom;
      app.cam.y = drag.cy - dy / app.cam.zoom;
      clampCam();
    }
    return;
  }
  if (app.mode === 'immerse') { Immerse.poke(); return; }
  const id = renderer.hitTest(e.clientX, e.clientY);
  app.hover = id;
  canvas.classList.toggle('pointer', !!id);
  UI.tooltip(id, e.clientX, e.clientY);
});
const endPointer = (e) => {
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinch = null;
  if (drag && !drag.moved && e.type === 'pointerup' && e.button === 0) {
    const id = renderer.hitTest(e.clientX, e.clientY);
    if (app.mode === 'play') Play.tap(e.clientX, e.clientY, id);
    else if (id) app.select(id);
  }
  drag = null;
  canvas.classList.remove('dragging');
};
canvas.addEventListener('pointerup', endPointer);
// 游戏模式的战斗姿态：右键闪避，不弹浏览器菜单（docs/design/realtime.md §5.1）
canvas.addEventListener('contextmenu', (e) => { if (app.mode === 'play' && Play.combatClick(2)) e.preventDefault(); });
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('pointerleave', () => { app.hover = null; UI.tooltip(null); });
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (app.mode === 'immerse') return;
  zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
}, { passive: false });

// 小地图导航
let miniDrag = false;
const miniGo = (e) => {
  const r = minimap.getBoundingClientRect();
  const x = ((e.clientX - r.left) / r.width) * app.world.W * TS;
  const y = ((e.clientY - r.top) / r.height) * app.world.H * TS;
  app.cam.x = x; app.cam.y = y; app.follow = null; clampCam();
};
minimap.addEventListener('pointerdown', (e) => { miniDrag = true; minimap.setPointerCapture(e.pointerId); miniGo(e); });
minimap.addEventListener('pointermove', (e) => miniDrag && miniGo(e));
minimap.addEventListener('pointerup', () => { miniDrag = false; });

// 按键映射见 modes.js；这里只记录按住的方向键，用于观察模式下平移镜头
const keys = new Set();
window.addEventListener('keydown', (e) => { if (!e.target.closest('input, textarea, select')) keys.add(e.key.toLowerCase()); });
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => keys.clear());

// 画布上的气泡等叠加层要避开的界面区域（顶栏、名册、检查器）
const visible = (el) => el && !el.hidden && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden';
function safeInsets() {
  const s = { l: 8, t: 8, r: 8, b: 8 };
  for (const el of document.querySelectorAll('[data-safe]')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect(), gap = 8;
    if (r.width === 0 || r.height === 0) continue;
    const side = el.dataset.safe;
    if (side === 't') s.t = Math.max(s.t, r.bottom + gap);
    if (side === 'b') s.b = Math.max(s.b, innerHeight - r.top + gap);
    if (side === 'l') s.l = Math.max(s.l, r.right + gap);
    if (side === 'r') s.r = Math.max(s.r, innerWidth - r.left + gap);
  }
  return s;
}

// 界面色温随时辰变化：清晨偏粉、白天偏暖、黄昏偏橙、夜晚偏蓝紫；暗月界固定为紫色
function uiTint(minute) {
  if (app.view !== 'town') return '#b58cff';
  const h = minute / 60;
  return h < 5 || h >= 20 ? '#8f9bff' : h < 8 ? '#ff9fb5' : h < 17 ? '#ffd28a' : '#ff9a5a';
}

// ---------- 主循环 ----------
let last = performance.now();
/**
 * 主循环：一帧出错时记下来（同一个错误只记一次）并继续下一帧——绘制里的任何异常都不能让画面永久停住
 * （以前一次异常之后 requestAnimationFrame 不再排队：地图卡住、小地图空白、点别人也定位不过去）
 */
const loopErrors = new Set();
function loop(now) {
  try { step(now); } catch (e) {
    const k = String(e?.message || e);
    if (!loopErrors.has(k)) { loopErrors.add(k); console.error('[frame] 这一帧画不出来，已跳过：', e); }
  }
  requestAnimationFrame(loop);
}

function step(now) {
  // 打击停顿：画面里的一切停住几十毫秒；慢镜：显示时间按比例放慢（都只影响画面，见 render/combat.js）
  const dt = renderer.hitstopUntil > now ? 0 : Math.min(0.1, (now - last) / 1000) * (renderer.timeScale ?? 1);
  last = now;
  if (app.ready && app.snap) {
    // 这一帧开始时看的地图：下面按它筛出要画的人；镜头跟随可能在这一帧中途切到别的地图
    const view0 = app.view;
    const s = app.snap;
    // 键盘平移（仅观察模式；游戏模式下方向键用来走路）
    const pan = app.mode === 'observe' ? 600 * dt / app.cam.zoom : 0;
    if (!pan) keys.clear();
    if (keys.has('a') || keys.has('arrowleft')) { app.cam.x -= pan; app.follow = null; }
    if (keys.has('d') || keys.has('arrowright')) { app.cam.x += pan; app.follow = null; }
    if (keys.has('w') || keys.has('arrowup')) { app.cam.y -= pan; app.follow = null; }
    if (keys.has('s') || keys.has('arrowdown')) { app.cam.y += pan; app.follow = null; }

    // 游戏模式：自己的化身在本地先走（低延迟移动，docs/design/realtime.md §4）
    if (app.mode === 'play') Play.tickLocal(dt);
    // 平滑角色位置
    // 角色登场 / 离场的瞬间，快照与角色信息可能差一帧：只画两边都有的角色
    const here = (x) => (x.region || 'town') === app.view;
    // 战斗通道（实时通道连着时）里的单位用它的位置：每秒 15 帧、延后 100 毫秒插值（docs/design/realtime.md §6）
    const pos = (key, cacheKey, p) => Realtime.posOf(key) || lerpPos(cacheKey, p, now);
    const agents = s.agents.filter((a) => app.meta[a.id] && renderer.meta?.[a.id] && here(a)).map((a0) => {
      const a = { ...a0, ...pos(`agent:${a0.id}`, `a:${a0.id}`, a0) };
      let d = app.disp[a.id];
      if (!d) d = app.disp[a.id] = { dx: a.x, dy: a.y, walkPhase: 0 };
      const dist = Math.hypot(a.x - d.dx, a.y - d.dy);
      if (dist > 4 || a.inside) { d.dx = a.x; d.dy = a.y; }
      else {
        const k = 1 - Math.exp(-dt * 12);
        const nx = d.dx + (a.x - d.dx) * k, ny = d.dy + (a.y - d.dy) * k;
        const stepLen = Math.hypot(nx - d.dx, ny - d.dy);
        d.walkPhase += stepLen * 2.2;
        if (dt > 0) d.spd = (d.spd || 0) * 0.85 + (stepLen / dt) * 0.15; // 格/秒（平滑），快了就画跑步
        d.dx = nx; d.dy = ny;
      }
      const moving = a.moving || dist > 0.05;
      if (!moving) d.walkPhase = 0;
      const o = renderer.offsetOf(`agent:${a.id}`); // 受击后退 / 出手前冲
      return { ...a, dx: d.dx + o.x, dy: d.dy + o.y, walkPhase: d.walkPhase, spd: d.spd || 0, moving, speaking: !!(a.convo && a.bubble && a.bubble.kind === 'say') };
    });
    // 异界生物也做平滑插值
    const creatures = (s.creatures || []).filter(here).map((c0) => {
      const c = { ...c0, ...pos(`creature:${c0.id}`, `c:${c0.id}`, c0) };
      let d = app.cdisp[c.id];
      if (!d || Math.hypot(c.x - d.dx, c.y - d.dy) > 4) d = app.cdisp[c.id] = { dx: c.x, dy: c.y };
      const k = 1 - Math.exp(-dt * 10);
      d.dx += (c.x - d.dx) * k; d.dy += (c.y - d.dy) * k;
      const o = renderer.offsetOf(`creature:${c.id}`);
      return { ...c, dx: d.dx + o.x, dy: d.dy + o.y };
    });
    // 黑暗叙事：威胁（平滑插值）、区域、墓碑
    const dk = s.dark;
    const dark = dk ? {
      threats: (dk.threats || []).filter(here).map((t0) => {
        const th = { ...t0, ...pos(`threat:${t0.id}`, `t:${t0.id}`, t0) };
        let d = (app.tdisp ||= {})[th.id];
        if (!d || Math.hypot(th.x - d.dx, th.y - d.dy) > 4) d = app.tdisp[th.id] = { dx: th.x, dy: th.y };
        const k = 1 - Math.exp(-dt * 8);
        d.dx += (th.x - d.dx) * k; d.dy += (th.y - d.dy) * k;
        const o = renderer.offsetOf(`threat:${th.id}`);
        const def = app.spec?.threats?.[th.type];
        return { ...th, dx: d.dx + o.x, dy: d.dy + o.y, ...(def?.look ? { look: def.look } : {}), ...(def?.boss ? { boss: true } : {}) };
      }),
      zones: (dk.zones || []).filter(here), graves: (dk.graves || []).filter(here),
    } : null;
    // 访客化身
    const mine = app.perms.avatar;
    // 自己的化身按本地的地图判断（预判过图后，快照可能还停在旧地图上）
    const myLocal = app.mode === 'play' ? Play.localPos() : null;
    const avatars = (s.avatars || []).filter((v) => (v.id === mine && myLocal ? myLocal.region === app.view : here(v))).map((v0) => {
      const v = { ...v0, ...(v0.id === mine ? lerpPos(`v:${v0.id}`, v0, now) : pos(`avatar:${v0.id}`, `v:${v0.id}`, v0)) };
      const d = (app.vdisp ||= {})[v.id] ||= { dx: v.x, dy: v.y };
      if (Math.hypot(v.x - d.dx, v.y - d.dy) > 4) { d.dx = v.x; d.dy = v.y; }
      const k = 1 - Math.exp(-dt * 10);
      d.dx += (v.x - d.dx) * k; d.dy += (v.y - d.dy) * k;
      const o = renderer.offsetOf(`avatar:${v.id}`);
      // 自己的化身用本地位置（不插值、不平滑，按键即动）
      const lp = v.id === mine && app.mode === 'play' ? Play.localPos() : null;
      if (lp) { d.dx = lp.x; d.dy = lp.y; return { ...v, ...lp, dx: lp.x + o.x, dy: lp.y + o.y, mine: true }; }
      return { ...v, dx: d.dx + o.x, dy: d.dy + o.y, mine: v.id === mine };
    });
    app.avatars = s.avatars || [];
    const agentMap = Object.fromEntries(agents.map((a) => [a.id, a]));
    const occupancy = {};
    for (const a of agents) if (a.inside) (occupancy[a.inside] ||= []).push(a.id);

    if (Stage.camera()) { /* 演出接管镜头 */ }
    else if (app.mode === 'immerse') Immerse.camera(dt, agentMap);
    else if (app.mode === 'play') Play.camera(dt, avatars);
    else if (app.follow) {
      const p = app.agentWorldPos(app.follow);
      if (p) {
        const k = 1 - Math.exp(-dt * 4);
        app.cam.x += (p[0] - app.cam.x) * k;
        app.cam.y += (p[1] - app.cam.y) * k;
      }
    }
    // 镜头跟着人换了地图：这一帧筛出来的还是旧地图上的人，不能画在新地图上（屋里的人会找不到屋子），下一帧再画
    if (app.view !== view0) return;
    clampCam();
    const tt = app.debugT ?? s.t; // 调试：可在控制台设置 app.debugT / app.debugWeather 预览
    const day = Math.floor(tt / 1440) + 1;
    const minute = tt % 1440;
    // 世界规格里新增的天气用已有的天气效果（render.base）加一层色调来表现
    const weatherId = app.debugWeather ?? s.weather;
    const winfo = app.weathers[weatherId] || {};
    const S = {
      // 暗月界没有小镇的天气
      cam: app.cam, t: tt, day, region: app.view,
      weather: app.view === 'town' ? winfo.render?.base || weatherId : 'sunny', weatherId: app.view === 'town' ? weatherId : 'sunny', weatherTint: app.view === 'town' && winfo.render?.tint ? winfo.render : null,
      // 群众（docs/design/populace.md §7）：各地点的人数（快照）+ 人流与聚集（populace 推送）
      crowd: s.crowd || null, pop: app.populace || null,
      agents, agentMap, occupancy, convos: s.convos, entities: (s.entities || []).filter((e) => e.kind === 'portal' ? app.view === 'town' : here(e)), creatures, avatars, dark,
      selected: app.selected, hover: app.hover, boardCount: app.board.length,
      festival: app.view === 'town' && ((app.forceFestival && app.spec?.calendar.events?.some((e) => e.vfx === 'festival_lanterns')) || activeEvents(day, minute).some((e) => e.vfx === 'festival_lanterns')),
      mode: app.mode, subtitles: app.mode === 'immerse' && Immerse.subsOn(),
      play: app.mode === 'play' ? Play.state() : null,
      life: app.life ? Life.renderState(app.view) : null,
      // 即时战斗：这个区域里进行中的战斗（血条、读条由 render/combat 画）
      fights: (s.fights || []).filter(here),
      // 冒险：快照的 adv（队伍、远征、预告）+ 回复点；这个区域的地貌与氛围；焦点
      adv: s.adv ? { ...s.adv, rests: app.adventureMeta?.rests || [], party: new Set(Object.values(s.adv.parties || {}).flatMap((p) => p.members)) } : null,
      regionInfo: app.regionsOpen?.[app.view] || null,
      focusKey: Adventure.focusOf(),
    };
    S.lookOf = (id) => S.dark?.threats.find((x) => x.id === id)?.look || null;
    {
      const fk = S.focusKey;
      const u = fk && (fk.startsWith('avatar:') ? avatars.find((v) => `avatar:${v.id}` === fk) : agentMap[fk.slice(6)]);
      S.focusHp = u && u.hp != null ? u.hp / (u.maxHp || 100) : null;
    }
    S.fighters = new Map(S.fights.flatMap((F) => F.fighters.map((f) => [`${f.kind}:${f.id}`, f])));
    S.fightKeys = new Set(S.fighters.keys());
    if (now - (app.safeT || 0) > 300) { app.safeT = now; renderer.safe = safeInsets(); }
    if (now - (app.tintT || 0) > 1000) { app.tintT = now; document.body.style.setProperty('--tint', uiTint(minute)); }
    renderer.frame(S, dt);
    UI.frame(S, dt);
    Adventure.frame(S);
    Adventure.music(S);
    if (app.mode === 'immerse') Immerse.frame(S, dt);
    if (app.mode === 'play') Play.frame(S, dt);
    Sound.update(S);
  }
}
requestAnimationFrame(loop);

// ---------- 环境音（WebAudio 程序化生成） ----------
export const Sound = {
  on: false,
  ctx: null,
  toggle() {
    this.on = !this.on;
    if (this.on && !this.ctx) this.init();
    if (this.ctx) this.ctx[this.on ? 'resume' : 'suspend']();
    return this.on;
  },
  init() {
    const ctx = (this.ctx = new (window.AudioContext || window.webkitAudioContext)());
    this.master = ctx.createGain(); this.master.gain.value = 0.5; this.master.connect(ctx.destination);
    // 雨声：滤波白噪声
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource(); noise.buffer = buf; noise.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
    this.rainGain = ctx.createGain(); this.rainGain.gain.value = 0;
    noise.connect(lp).connect(this.rainGain).connect(this.master); noise.start();
    // 溪水/风：低频噪声
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 500; bp.Q.value = 0.6;
    this.windGain = ctx.createGain(); this.windGain.gain.value = 0.05;
    const n2 = ctx.createBufferSource(); n2.buffer = buf; n2.loop = true; n2.playbackRate.value = 0.5;
    n2.connect(bp).connect(this.windGain).connect(this.master); n2.start();
    this.nextChirp = 0;
  },
  chirp(night) {
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.connect(g).connect(this.master);
    if (night) {
      // 蟋蟀
      o.type = 'square'; o.frequency.value = 4200 + Math.random() * 400;
      g.gain.setValueAtTime(0, t);
      for (let i = 0; i < 4; i++) { g.gain.setValueAtTime(0.012, t + i * 0.06); g.gain.setValueAtTime(0, t + i * 0.06 + 0.03); }
      o.start(t); o.stop(t + 0.3);
    } else {
      // 鸟鸣
      o.type = 'sine';
      const f = 2200 + Math.random() * 1800;
      o.frequency.setValueAtTime(f, t);
      o.frequency.exponentialRampToValueAtTime(f * (1.3 + Math.random() * 0.5), t + 0.08);
      o.frequency.exponentialRampToValueAtTime(f * 0.9, t + 0.16);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.04, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      o.start(t); o.stop(t + 0.2);
    }
  },
  update(S) {
    if (!this.on || !this.ctx) return;
    const rain = S.weather === 'storm' ? 0.35 : S.weather === 'rain' ? 0.22 : 0;
    this.rainGain.gain.setTargetAtTime(rain, this.ctx.currentTime, 0.8);
    this.windGain.gain.setTargetAtTime(S.weather === 'storm' ? 0.12 : 0.04, this.ctx.currentTime, 1);
    const h = (S.t % 1440) / 60;
    const night = h < 5 || h > 20;
    if (this.ctx.currentTime > this.nextChirp) {
      if (!rain) this.chirp(night);
      this.nextChirp = this.ctx.currentTime + (night ? 0.8 + Math.random() * 2 : 1 + Math.random() * 4);
    }
  },
};
app.sound = Sound;
app.storage = storage;
// 模式、界面外壳与按键（依赖上面的 app.sound / app.storage）
Modes.init(app);
Stage.init(app);
Adventure.init(app);
app.stageMode = Stage.cycleMode;
