// 🎮 游戏模式：以旅人化身在小镇里走动，走到居民身边和 TA 面对面聊天
import { TS } from './render.js';
import { buildSprites, sprSize } from './sprites.js';
import { HAIR_STYLES, EYE_STYLES, OUTFITS, BUILDS } from './art/catalog.js';
import * as Local from './localmove.js';
import * as Realtime from './realtime.js';
import * as UI from './ui.js';
import * as HUD from './hud.js';
import { lineHTML, noteHTML } from './ui/transcript.js';
import * as Life from './life.js';
import * as Trade from './life/trade.js';
import { skillHotkeyIndex, faintText } from './theme.js';

let app;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const { esc, face, bust, name } = UI;
const now = () => performance.now();

const TALK_R = 2.5; // 多近可以开口
const LEAVE_R = 5; // 走开多远自动结束对话（服务端认定「站在面前」是 6 格）
const EAR_R = 6; // 旁听范围
const DIRS = { w: [0, -1], arrowup: [0, -1], s: [0, 1], arrowdown: [0, 1], a: [-1, 0], arrowleft: [-1, 0], d: [1, 0], arrowright: [1, 0] };
const AV_COLORS = ['#e57373', '#64b5f6', '#81c784', '#ffb74d', '#ba68c8', '#4db6ac', '#f06292', '#a1887f'];
// 旅人的捏人选项（与服务器 avatars.ts 的白名单一致；名字来自 art/catalog.js）
const AV_STYLES = Object.entries(HAIR_STYLES);
const AV_PARTS = [['eyes', '眼睛', Object.entries(EYE_STYLES)], ['outfit', '衣着', Object.entries(OUTFITS)], ['build', '体型', Object.entries(BUILDS)]];
const AV_HAIRS = ['#2b1d14', '#5a3a22', '#8a5a2b', '#d9b26a', '#c8c8c8', '#7a2e2e'];
const AV_SKINS = ['#f7d5bd', '#eec39a', '#d9a88a', '#b98c66', '#8d5f43'];
const AV_PANTS = { '#e57373': '#5a4a6a', '#64b5f6': '#3e4a5e', '#81c784': '#4a5a3a', '#ffb74d': '#5a4632', '#ba68c8': '#4a3a5a', '#4db6ac': '#3a4f4c', '#f06292': '#5a3a4a', '#a1887f': '#4a3e38' };
/** 角色卡上的选择 → 精灵生成器用的形象 */
export const avatarLook = (color, look = {}) => ({
  skin: look.skin || AV_SKINS[0], hair: look.hair || AV_HAIRS[1], hairStyle: look.hairStyle || 'short', shirt: color, pants: AV_PANTS[color] || '#4a4a5a', acc: [],
  ...(look.eyes ? { eyes: look.eyes } : {}), ...(look.outfit ? { outfit: look.outfit } : {}), ...(look.build ? { build: look.build } : {}),
});

const st = {
  keys: new Set(), joy: null, lastDir: null, sendT: 0, sending: false, queued: null,
  free: false, lastTo: null, click: null,
  near: [], focus: null, focusPinned: null, chase: null,
  talk: null, detail: null, pending: false, error: '', mode: 'visitor', typed: {},
  goneT: 0,
  // 即时战斗：正在发的出招请求、本地预估的冷却（招式 → 真实毫秒）、上次报错的时刻
  acting: false, cd: {}, errT: 0,
};
const touch = () => matchMedia('(pointer: coarse)').matches;

export function init(a) {
  app = a;
  Local.init(a);
  Life.init(a);
  Trade.init(a);
  a.redrawDialog = () => renderDialog();
  // 实时通道上回来的出招失败（docs/design/realtime.md §3）
  Realtime.init(a, { onError: (reason) => { if (now() - st.errT > 1500) { st.errT = now(); UI.toast(`⚔️ ${esc(reason)}`, 1800); } } });
  window.addEventListener('keyup', (e) => st.keys.delete(e.key.toLowerCase()));
  window.addEventListener('blur', () => st.keys.clear());
  $('#play-exit').addEventListener('click', askExit);
  $('#play-center').addEventListener('click', () => { st.free = false; });
  $('#play-go').addEventListener('click', () => UI.avatarModal());
  $('#play-sound').addEventListener('click', HUD.toggleSound);
  $('#talk-btn').addEventListener('click', () => st.focus && talkTo(st.focus));
  $('#dlg-form').addEventListener('submit', send);
  $('#dlg-mode').addEventListener('click', () => { st.mode = st.mode === 'visitor' ? 'whisper' : 'visitor'; renderDialog(); $('#dlg-input').focus(); });
  $('#dlg-input').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closeDialog(); } });
  joystick();
  $('#pf-skills').addEventListener('click', (e) => { const b = e.target.closest('[data-skill]'); if (b) act(b.dataset.skill); });
}

/** 快照里自己的化身 */
const rawMe = () => app.snap?.avatars?.find((v) => v.id === app.perms.avatar) || null;
/** 自己的化身：低延迟移动开着时，位置以本地为准（docs/design/realtime.md §4） */
const me = () => { const v = rawMe(); const p = v && Local.pos(); return p ? { ...v, ...p } : v; };
/** 主循环每帧、在画画面之前调用：推进本地移动并上报 */
export function tickLocal(dt) {
  if (!Local.sync(rawMe())) return;
  Local.input(moveVector());
  Local.step(dt);
  Local.flush();
}
/** 自己此刻的本地位置（给画面用；没开低延迟移动时为 null） */
export const localPos = () => Local.pos();
/** 方向键 / 摇杆合成的移动方向 */
function moveVector() {
  if (st.talk && document.activeElement?.id === 'dlg-input') return null;
  if (Life.sayFocused()) return null;
  let dx = 0, dy = 0;
  for (const k of st.keys) { const d = DIRS[k]; if (d) { dx += d[0]; dy += d[1]; } }
  if (st.joy) { dx = st.joy.x; dy = st.joy.y; }
  const len = Math.hypot(dx, dy);
  return len > 0.01 ? [dx / Math.max(1, len), dy / Math.max(1, len)] : null;
}
const agentsHere = (v) => (app.snap?.agents || []).filter((a) => app.meta[a.id] && (a.region || 'town') === (v.region || 'town'));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** 进入游戏模式前：没有化身就先填角色卡。成功返回 true，取消返回 false */
export async function ensureAvatar() {
  await app.refreshPerms();
  if (app.perms.avatar && me()) return true;
  return new Promise((resolve) => {
    let color = app.storage.get('town-avatar-color') || AV_COLORS[0];
    let look = {};
    try { look = JSON.parse(app.storage.get('town-avatar-look') || '{}') || {}; } catch { look = {}; }
    // 没选过的部件先填上第一项，让预览和走进小镇后的样子一致
    for (const [k, , opts] of AV_PARTS) look[k] ||= opts[0][0];
    const swatches = (key, list, cur) => list.map((c) => `<button class="av-c${c === cur ? ' on' : ''}" data-k="${key}" data-c="${c}" style="background:${c}" aria-label="${key}"></button>`).join('');
    // 登录的用户用账号昵称现身，只需要挑衣服
    const nick = app.perms.user?.nickname || '';
    const card = UI.openModal(`<div class="charcard">
      <canvas id="cc-preview" width="120" height="150"></canvas>
      <div class="cc-form">
        <h2>👣 以旅人的身份走进小镇</h2>
        <div class="sub">${nick ? `挑件衣服吧，${esc(nick)}。` : '起个名字、挑件衣服。'}你会出现在中央广场，居民们看得见你、会跟你打招呼，和你聊过的话也会记住是你说的。20 分钟不操作会自动离开。</div>
        ${nick ? '' : `<input id="cc-name" maxlength="8" placeholder="你的名字（≤8 字）" value="${esc(app.storage.get('town-avatar-name') || '')}">`}
        <div class="av-row"><span>衣服</span><div class="av-colors">${swatches('shirt', AV_COLORS, color)}</div></div>
        <div class="av-row"><span>发型</span><div class="av-styles">${AV_STYLES.map(([k, n]) => `<button class="av-s${k === (look.hairStyle || 'short') ? ' on' : ''}" data-style="${k}">${n}</button>`).join('')}</div></div>
        <div class="av-row"><span>发色</span><div class="av-colors">${swatches('hair', AV_HAIRS, look.hair || AV_HAIRS[1])}</div></div>
        <div class="av-row"><span>肤色</span><div class="av-colors">${swatches('skin', AV_SKINS, look.skin || AV_SKINS[0])}</div></div>
        ${AV_PARTS.map(([k, label, opts]) => `<div class="av-row"><span>${label}</span><div class="av-styles">${opts.map(([v, n]) => `<button class="av-p${v === (look[k] || opts[0][0]) ? ' on' : ''}" data-part="${k}" data-v="${v}">${n}</button>`).join('')}</div></div>`).join('')}
        <div class="row"><button class="primary" id="cc-go">走进小镇 ✨</button><span class="quota" id="cc-msg"></span></div>
        <div class="sub cc-tips">点击地面或用 <kbd>WASD</kbd> 走路 · 走到居民身边按 <kbd>E</kbd> 聊天 · <kbd>Esc</kbd> 退出</div>
      </div></div>`, 'charcard-wrap');
    const draw = () => drawPreview($('#cc-preview', card), avatarLook(color, look), nick || $('#cc-name', card)?.value.trim() || '旅人');
    draw();
    $('#cc-name', card)?.addEventListener('input', draw);
    $$('.av-c', card).forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.k === 'shirt') color = b.dataset.c; else look = { ...look, [b.dataset.k]: b.dataset.c };
      $$(`.av-c[data-k="${b.dataset.k}"]`, card).forEach((x) => x.classList.toggle('on', x === b));
      draw();
    }));
    $$('.av-s', card).forEach((b) => b.addEventListener('click', () => { look = { ...look, hairStyle: b.dataset.style }; $$('.av-s', card).forEach((x) => x.classList.toggle('on', x === b)); draw(); }));
    $$('.av-p', card).forEach((b) => b.addEventListener('click', () => {
      look = { ...look, [b.dataset.part]: b.dataset.v };
      $$(`.av-p[data-part="${b.dataset.part}"]`, card).forEach((x) => x.classList.toggle('on', x === b));
      draw();
    }));

    let done = false;
    const finish = (ok) => { if (done) return; done = true; obs.disconnect(); resolve(ok); };
    // 弹窗被关掉（✕ / 点背景 / Esc）就当取消
    const obs = new MutationObserver(() => { if ($('#modal').hidden) finish(false); });
    obs.observe($('#modal'), { attributes: true, attributeFilter: ['hidden'] });
    const go = async () => {
      const nm = nick || $('#cc-name', card).value.trim();
      try {
        const r = await app.api('/api/avatar', { name: nm, color, look });
        app.storage.set('town-avatar-name', r.avatar.name); app.storage.set('town-avatar-color', r.avatar.color);
        const L = r.avatar.look || {};
        app.storage.set('town-avatar-look', JSON.stringify({ hairStyle: L.hairStyle, hair: L.hair, skin: L.skin, eyes: L.eyes, outfit: L.outfit, build: L.build }));
        await app.refreshPerms();
        // 等下一帧快照里出现自己的化身
        for (let i = 0; i < 20 && !me(); i++) await new Promise((res) => setTimeout(res, 100));
        done = true; obs.disconnect();
        UI.closeModal();
        resolve(true);
      } catch (e) { $('#cc-msg', card).innerHTML = `<span style="color:var(--bad)">⚠️ ${esc(e.message)}</span>`; }
    };
    $('#cc-go', card).onclick = go;
    $('#cc-name', card)?.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    setTimeout(() => ($('#cc-name', card) || $('#cc-go', card))?.focus(), 50);
  });
}
/** 角色卡预览：用和小镇里一样的像素精灵（正面，轻轻踏步） */
function drawPreview(cv, look, label) {
  const g = cv.getContext('2d');
  const spr = buildSprites(look, label);
  clearInterval(cv._timer);
  let f = 0;
  const paint = () => {
    g.clearRect(0, 0, cv.width, cv.height);
    g.imageSmoothingEnabled = true;
    g.fillStyle = 'rgba(0,0,0,.25)'; g.beginPath(); g.ellipse(60, 132, 22, 7, 0, 0, 7); g.fill();
    const img = spr.frame('walk', 'down', f++), [lw, lh] = sprSize(img);
    const s = 118 / lh; // 预览框高 ~140：整个人放得下
    g.drawImage(img, 60 - (lw * s) / 2, 134 - lh * s, lw * s, lh * s);
    g.font = 'bold 13px sans-serif'; g.textAlign = 'center'; g.fillStyle = '#ffe08a';
    g.fillText(`👣${label}`, 60, 16);
  };
  paint();
  cv._timer = setInterval(() => (cv.isConnected ? paint() : clearInterval(cv._timer)), 130);
}

/** 进入游戏模式时的默认镜头倍数（纯函数，测试用） */
export const playZoom = (w) => Math.max(1.9, Math.min(2.8, w / (16 * TS)));

export function enter() {
  Realtime.start();
  app.follow = null;
  st.free = false;
  st.focusPinned = null;
  const v = me();
  if (v && (v.region || 'town') !== app.view) app.setView(v.region || 'town', { center: false });
  if (v) { app.cam.x = v.x * TS + TS / 2; app.cam.y = v.y * TS + TS / 2; }
  // 游戏模式的镜头贴近人物：桌面约 16 格宽（看得清脸），手机不小于 1.9 倍；之后仍可滚轮 / 双指 / +- 缩放
  app.cam.zoom = playZoom(innerWidth);
  $('#joystick').hidden = !touch();
  // 生活系统（docs/design/mmo-life.md）：取数据包与自己的档案，第一次来放开场白
  if (Life.enabled()) Life.load(true).then(() => Life.intro()).catch(() => {});
  if (!app.storage.get('town-play-tip')) {
    app.storage.set('town-play-tip', '1');
    UI.toast(touch() ? '👣 点击地面或用左下角摇杆走路，走到居民身边点 💬 聊天；遇到怪物点右下角的技能' : '👣 点击地面或用 <kbd>WASD</kbd> 走路，走到居民身边按 <kbd>E</kbd> 聊天；遇到怪物按 <kbd>J</kbd> 攻击、<kbd>K</kbd> 闪避、<kbd>1</kbd>~<kbd>5</kbd> 放技能', 7000);
  }
}
export function exit() {
  Realtime.stop();
  closeDialog();
  st.keys.clear(); st.joy = null; st.chase = null;
  $('#joystick').hidden = true;
}

/** 退出前确认：留下化身，还是离开小镇 */
function askExit() {
  const card = UI.openModal(`<h2>离开游戏模式？</h2>
    <div class="sub">留在小镇的话，你的化身会继续站在原地，20 分钟无操作后自动离开。</div>
    <div class="row"><button class="primary" id="ex-stay">🏠 留在小镇</button><button class="ghost" id="ex-leave">👋 离开小镇</button><button class="ghost" id="ex-cancel">继续玩</button></div>`);
  $('#ex-stay', card).onclick = () => { UI.closeModal(); app.setMode('observe'); };
  $('#ex-leave', card).onclick = async () => { await app.api('/api/avatar/leave', {}).catch(() => {}); await app.refreshPerms(); UI.closeModal(); app.setMode('observe'); };
  $('#ex-cancel', card).onclick = UI.closeModal;
}

export function key(e) {
  const k = e.key.toLowerCase();
  if (k === 'escape') {
    if (!$('#modal').hidden || !$('#inspector').hidden) return UI.escape();
    if (st.talk) return closeDialog();
    if (Trade.close()) return;
    if (Life.closePanel()) return;
    return askExit();
  }
  if (DIRS[k]) { e.preventDefault(); st.keys.add(k); st.free = false; st.chase = null; return; }
  // 即时战斗：J / 空格 普攻，K 闪避，1~5 技能
  if (k === 'j' || k === ' ') { e.preventDefault(); return act('strike'); }
  if (k === 'k') { e.preventDefault(); return act('dodge'); }
  { const si = skillHotkeyIndex(k); if (si >= 0) { const id = kit()[si]; if (id) { e.preventDefault(); act(id); } return; } }
  if (k === 'e' || k === 'enter') {
    e.preventDefault();
    if (st.talk) return $('#dlg-input').focus();
    // 身边既有居民又有采集点 / 工作台：哪个近先用哪个
    const npcD = st.focus ? dist(app.snap.agents.find((a) => a.id === st.focus) || { x: 1e9, y: 1e9 }, me()) : Infinity;
    if (Life.targetDist() <= npcD && Life.act()) return;
    if (st.focus) talkTo(st.focus);
    return;
  }
  if (k === 'f') st.free = false;
  if (k === 'tab') {
    e.preventDefault();
    if (st.near.length) { const i = st.near.indexOf(st.focus); st.focusPinned = st.near[(i + 1) % st.near.length]; }
  }
  if (k === '=' || k === '+') app.zoomBy(1.15);
  if (k === '-') app.zoomBy(1 / 1.15);
}

export function free() { st.free = true; }

// ---------- 即时战斗 ----------
const BEAT_MS = 250;
/** 生活世界（驱影）：技能栏是生活技能里的战斗技能——按 life.json 里 combat 技能自动排（镇芯加旋风等会跟着出现） */
const lifeCombat = () => { const S = Life.world()?.spec; return S?.combat && S.monsters ? S : null; };
const LIFE_ORDER = ['guard', 'smash', 'counter', 'windmill', 'firefly'];
/** 生活技能 id → 出招 id（ability 模式用能力 id，其余用技能 id） */
function lifeActId(id, sk) {
  if (sk?.combat?.mode === 'ability') return sk.combat.ability || id;
  return id;
}
function lifeKitEntries() {
  const L = lifeCombat();
  if (!L) return [];
  const rows = Object.entries(L.skills).filter(([, sk]) => sk.kind === 'combat' && sk.combat && sk.combat.mode !== 'passive');
  rows.sort((a, b) => (LIFE_ORDER.indexOf(a[0]) < 0 ? 99 : LIFE_ORDER.indexOf(a[0])) - (LIFE_ORDER.indexOf(b[0]) < 0 ? 99 : LIFE_ORDER.indexOf(b[0])));
  return rows.map(([id, sk]) => ({ life: id, act: lifeActId(id, sk), sk }));
}
const kit = () => (lifeCombat() ? lifeKitEntries().map((x) => x.act) : app.spec?.combat?.avatarKit || []);
/** 出招 id → 生活技能 id */
const lifeId = (act) => lifeKitEntries().find((x) => x.act === act)?.life;
function skillInfo(id) {
  const L = lifeCombat();
  const W = L && Life.me()?.fight?.weapon && L.combat.weapons[Life.me().fight.weapon];
  if (id === 'strike') return { id, name: W ? `普攻·${W.name}` : '普攻', emoji: W ? { axe: '🪓', sickle: '🔪', rod: '🎣' }[Life.me().fight.weapon] : '👊', key: 'J', cd: 4 };
  if (id === 'dodge') return { id, name: '闪避', emoji: '💨', key: 'K', cd: 11 };
  const lid = lifeId(id);
  const ls = L && lid && L.skills[lid];
  if (ls?.combat) {
    const rk = Life.me()?.skills?.[lid]?.rank || 0;
    return { id, name: ls.name, emoji: ls.emoji, key: String(kit().indexOf(id) + 1), cd: (ls.combat.windup ?? 1) + (ls.combat.cd ?? 0), desc: `${L.ranks[rk]} · ${ls.desc}${ls.combat.stamina ? ` · 体力 ${ls.combat.stamina}` : ''}`, stamina: ls.combat.stamina || 0 };
  }
  const ab = (app.spec?.abilities || []).find((x) => x.id === id);
  if (!ab) return null;
  return { id, name: ab.name, emoji: ab.emoji || '✨', key: String(kit().indexOf(id) + 1), cd: (ab.combat?.windup ?? 2) + (ab.combat?.cd ?? 12), desc: ab.desc };
}
/** 我所在的战斗（快照里的 fights） */
function myFight() {
  const v = me();
  if (!v) return null;
  for (const F of app.snap?.fights || []) { const f = F.fighters.find((x) => x.kind === 'avatar' && x.id === v.id); if (f) return { F, f }; }
  return null;
}
async function act(skill) {
  const v = me();
  if (!v || st.talk) return;
  if ((st.cd[skill] || 0) > now()) return;
  if (st.acting) { st.nextAct = skill; return; }
  st.acting = true;
  const info = skillInfo(skill);
  try {
    // 闪避朝按着的方向（没按方向时服务器让你远离敌人）
    let dir = null;
    if (skill === 'dodge') {
      let dx = 0, dy = 0;
      for (const k of st.keys) { const d = DIRS[k]; if (d) { dx += d[0]; dy += d[1]; } }
      if (st.joy) { dx = st.joy.x; dy = st.joy.y; }
      if (Math.hypot(dx, dy) > 0.1) dir = [dx, dy];
    }
    // 无锁定（REALTIME = on，docs/design/realtime.md §5）：带上瞄准方向；本地先画出这一招的范围
    const aim = noLock() ? aimVector(v) : null;
    if (aim && skill !== 'dodge') predictCast(v, skill, aim);
    if (aim && skill === 'dodge' && !dir) dir = [aim.x, aim.y];
    const body = { skill, ...(dir ? { dir } : {}), ...(aim ? { ax: +aim.x.toFixed(3), ay: +aim.y.toFixed(3) } : {}) };
    // 实时通道连着就走它（失败由通道回报），否则走 HTTP
    if (!Realtime.act(body)) await app.api('/api/avatar/act', body);
    if (info) st.cd[skill] = now() + info.cd * BEAT_MS;
  } catch (e) {
    if (now() - st.errT > 1500) { st.errT = now(); UI.toast(`⚔️ ${esc(e.message)}`, 1800); }
  } finally {
    st.acting = false;
    const n = st.nextAct; st.nextAct = null;
    if (n) act(n);
  }
}
/** 服务器推来的一拍：自己挨打时技能栏闪一下 */
export function onCombat(ev) {
  const v = me();
  // 驱影：自己出招 / 挨打 / 打散了影子怪之后，档案（体力、熟练度、影晶）跟着服务器刷新（最多每秒一次）
  if (v && lifeCombat() && [...(ev.casts || []).map((c) => c.by), ...(ev.hits || []).map((h) => h.to)].some((u) => u?.kind === 'avatar' && u.id === v.id) && now() - (st.lifeT || 0) > 1000) { st.lifeT = now(); Life.refreshMe(); }
  if (!v || !(ev.hits || []).some((h) => h.to.kind === 'avatar' && h.to.id === v.id && h.dmg > 0)) return;
  const el = $('#play-fight');
  el.classList.remove('hurt'); void el.offsetWidth; el.classList.add('hurt');
}
function renderFight(v) {
  const el = $('#play-fight');
  const mf = myFight();
  const ids = ['strike', 'dodge', ...kit()];
  // 没有化身技能的世界：只在打起来的时候显示；生活世界里平时收起来，身边有怪才亮出来
  // 举着反击 / 被击倒：本地也站定
  Local.setRooted(Boolean(mf?.f.st?.includes('counter') || mf?.f.st?.includes('stun') || mf?.f.st?.includes('root')));
  el.hidden = (!kit().length || (Life.enabled() && !inStance(v))) && !mf;
  if (el.hidden) return;
  const maxHp = mf ? mf.f.maxHp : Life.me()?.fight?.maxHp || 100;
  const hp = mf ? mf.f.hp : v.hp ?? maxHp;
  const serverCd = mf?.f.cds || {};
  const html = ids.map((id) => {
    const s = skillInfo(id);
    if (!s) return '';
    const left = Math.max(serverCd[id] || 0, ((st.cd[id] || 0) - now()) / 1000);
    const busy = mf?.f.act?.skill === id && mf.f.act.phase === 'windup';
    // 叠弹（萤火弹最多 3 层）：蓄力中按同一招再叠一层，按钮右上角显示层数
    const ch = busy && mf.f.act.chargesMax ? mf.f.act.charges || 0 : mf?.f.charges?.[id] || 0;
    return `<button data-skill="${id}" class="${left > 0.05 ? 'cd' : ''}${busy ? ' on' : ''}" title="${esc(s.name)}${s.desc ? `：${esc(s.desc)}` : ''}"><b>${s.emoji}</b><span>${esc(s.name)}</span><kbd>${s.key}</kbd>${ch > 0 ? `<em class="pf-ch">×${ch}</em>` : ''}${left > 0.05 ? `<i>${left.toFixed(1)}</i>` : ''}</button>`;
  }).join('');
  if ($('#pf-skills').dataset.h !== html) { $('#pf-skills').innerHTML = html; $('#pf-skills').dataset.h = html; }
  $('#pf-hp-bar').style.width = `${Math.max(0, Math.min(100, (100 * hp) / maxHp))}%`;
  $('#pf-hp-bar').classList.toggle('low', hp < 0.3 * maxHp);
  const stb = mf?.f.stb != null && mf.f.stb < 100 ? ` · 站稳 ${Math.round(mf.f.stb)}` : '';
  const stance = mf?.f.st?.includes('brace') ? ' · 🛡️ 防御中' : mf?.f.st?.includes('counter') ? ' · ⚡ 反击架势' : mf?.f.st?.includes('stun') ? ' · 💫 站不稳' : mf?.f.st?.includes('dodge') ? ' · 💨 闪避中' : '';
  $('#pf-hp-text').textContent = v.down ? (lifeCombat() ? faintText(Life.world()?.spec, app.regionWorlds?.town?.locations || app.world?.locations, app.worldId) : '💫 倒下了……') : `❤️ ${Math.round(hp)}${maxHp !== 100 ? `/${maxHp}` : ''}${mf && !mf.F.solo ? ' · ⚔️ 战斗中' : ''}${stance}${stb}`;
}
export function onAgents() { if (st.talk && !app.meta[st.talk]) closeDialog(); }

// ---------- 移动 ----------
function walkable(x, y) {
  const w = app.regionWorlds[(me()?.region) || 'town'];
  if (!w || x < 0 || y < 0 || x >= w.W || y >= w.H) return false;
  return !!w.walk?.[y * w.W + x];
}
function nearestWalkable(x, y, r = 4, from = null, minD = 0) {
  let bestP = null, bd = Infinity;
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (Math.hypot(dx, dy) < minD || !walkable(x + dx, y + dy)) continue;
    const d = Math.hypot(dx, dy) + (from ? Math.hypot(x + dx - from.x, y + dy - from.y) * 0.3 : 0);
    if (d < bd) { bd = d; bestP = { x: x + dx, y: y + dy }; }
  }
  return bestP;
}
async function goto(x, y) {
  st.queued = { x, y };
  if (st.sending) return;
  while (st.queued) {
    const t = st.queued; st.queued = null;
    const wait = 280 - (now() - st.sendT);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    st.sending = true; st.sendT = now();
    try { await app.api('/api/avatar/goto', t); st.free = false; }
    catch (e) { if (e.status !== 429) UI.toast(`⚠️ ${esc(e.message)}`, 2000); }
    finally { st.sending = false; }
  }
}

/** 点击画布：点到居民就走过去聊天，点到地面就走过去 */
export function tap(sx, sy, id) {
  const v = me();
  if (!v) return;
  if (!id && combatClick(0)) return; // 战斗姿态：左键是攻击
  if (id && UI.isPasserby(id)) return UI.openPasserby(id); // 路人：弹出搭话的窗口
  if (id) return talkTo(id);
  if ((v.region || 'town') !== app.view) { app.setView(v.region || 'town'); return; }
  const [wx, wy] = app.renderer.screenToWorld(sx, sy, app.cam);
  const tx = Math.floor(wx / TS), ty = Math.floor(wy / TS);
  const p = walkable(tx, ty) ? { x: tx, y: ty } : nearestWalkable(tx, ty, 4, v);
  if (!p) return UI.toast('那里走不过去', 1500);
  st.chase = null;
  st.click = { x: p.x, y: p.y, t: now() };
  if (Local.active()) { if (!Local.goTo(p.x, p.y)) UI.toast('那里走不过去', 1500); return; }
  goto(p.x, p.y);
}

function stepInput(v) {
  if (Local.active()) return; // 低延迟移动：方向输入由 tickLocal 直接驱动
  let dx = 0, dy = 0;
  for (const k of st.keys) { const d = DIRS[k]; if (d) { dx += d[0]; dy += d[1]; } }
  if (st.joy) { dx = st.joy.x; dy = st.joy.y; }
  const len = Math.hypot(dx, dy);
  if (len > 0.01) {
    dx /= len; dy /= len;
    st.lastDir = [dx, dy];
    if (now() - st.sendT > 300 && !st.sending) {
      const ox = Math.round(v.x), oy = Math.round(v.y);
      for (const n of [3, 2, 1]) {
        const x = Math.round(ox + dx * n), y = Math.round(oy + dy * n);
        if (walkable(x, y)) { goto(x, y); break; }
      }
    }
  } else if (st.lastDir) {
    // 松开方向键：停在前方最近的一格
    const [ldx, ldy] = st.lastDir;
    st.lastDir = null;
    const x = Math.round(v.x + ldx * 0.6), y = Math.round(v.y + ldy * 0.6);
    goto(...(walkable(x, y) ? [x, y] : [Math.round(v.x), Math.round(v.y)]));
  }
}

function joystick() {
  const el = $('#joystick'), knob = $('#joystick i');
  let id = null;
  const move = (e) => {
    const r = el.getBoundingClientRect();
    let x = (e.clientX - (r.left + r.width / 2)) / (r.width / 2), y = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    knob.style.transform = `translate(${x * 30}px, ${y * 30}px)`;
    st.joy = l > 0.3 ? { x, y } : null;
    if (st.joy) { st.free = false; st.chase = null; }
  };
  el.addEventListener('pointerdown', (e) => { id = e.pointerId; el.setPointerCapture(id); move(e); });
  el.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e); });
  const end = () => { id = null; st.joy = null; knob.style.transform = ''; };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

// ---------- 对话 ----------
function talkTo(id) {
  const v = me(), a = app.snap?.agents.find((x) => x.id === id);
  if (!v || !a) return;
  if ((a.region || 'town') !== (v.region || 'town')) return UI.toast(`${esc(name(id))}不在这里`, 2000);
  if (a.inside) return UI.toast(`${esc(name(id))}在屋里，等 TA 出来再聊吧`, 2500);
  if (a.status === 'sleeping') return UI.toast(`${esc(name(id))}睡着了……`, 2000);
  if (dist(a, v) <= TALK_R) return openDialog(id);
  // 走到 TA 身边再开口
  st.chase = { id, t: now(), sent: 0 };
}
function chase(v) {
  const c = st.chase;
  if (!c) return;
  const a = app.snap.agents.find((x) => x.id === c.id);
  if (!a || a.inside || now() - c.t > 20000) { st.chase = null; return; }
  if (dist(a, v) <= TALK_R) { st.chase = null; openDialog(a.id); return; }
  if (now() - c.sent > 1500) {
    c.sent = now();
    // 站到 TA 身边，而不是跟 TA 叠在一起
    const p = nearestWalkable(Math.round(a.x), Math.round(a.y), 2, v, 1);
    if (p) { st.click = { ...p, t: now() }; if (Local.active()) Local.goTo(p.x, p.y); else goto(p.x, p.y); }
  }
}

async function openDialog(id) {
  st.talk = id; st.detail = null; st.error = ''; st.focusPinned = id;
  $('#dialog').hidden = false;
  Life.onDialog(id);
  renderDialog();
  await loadDialog();
  if (!touch()) $('#dlg-input').focus();
}
function closeDialog() {
  if (!st.talk) return;
  st.talk = null; st.detail = null;
  $('#dialog').hidden = true;
  Life.onDialog(null);
  $('#dlg-input').blur();
}
async function loadDialog() {
  const id = st.talk;
  if (!id) return;
  try {
    const d = await app.api(`/api/agent/${id}`);
    if (st.talk !== id) return;
    st.detail = d;
    renderDialog();
  } catch (e) { st.error = e.message; renderDialog(); }
}
function renderDialog() {
  const id = st.talk;
  if (!id) return;
  const d = st.detail, m = app.meta[id], s = app.snap?.agents.find((x) => x.id === id);
  const whisper = st.mode === 'whisper';
  $('#dialog').classList.toggle('whisper', whisper);
  const head = `<img src="${bust(id)}" alt=""><div class="dh"><b>${esc(m?.name || id)}</b><small>${esc(m?.role || '')}${s ? ` · ${esc(s.mood || '')} ${esc(s.emoji)} ${esc(s.action)}` : ''}</small></div>
    <button class="mini" id="dlg-info" title="查看 TA 的日程、记忆与关系">📋 详情</button><button class="mini" id="dlg-x" title="结束对话 (Esc)">✕</button>`;
  if ($('#dlg-head').dataset.h !== head) {
    $('#dlg-head').innerHTML = head; $('#dlg-head').dataset.h = head;
    $('#dlg-x').onclick = closeDialog;
    $('#dlg-info').onclick = () => app.select(id, { focus: false });
  }
  const chat = d?.chat || [];
  const last = chat.length - 1;
  const msgs = chat.map((c, i) => {
    let text = c.text;
    // 最新一句回复逐字出现
    if (c.from !== 'user' && i === last && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const key = `${id}:${i}:${c.text}`;
      const t0 = st.typed[key] ||= now();
      text = c.text.slice(0, Math.floor((now() - t0) / 1000 * 30) + 1);
    }
    return lineHTML(c, m?.name || '', text);
  }).join('') + Life.dialogLines(id);
  const hello = Life.enabled() && Life.world()?.spec.npcs[id] ? `你站在${esc(m?.name)}面前。点下面的关键词闲聊、打听、打工、交易，或者直接说点什么。` : `你站在${esc(m?.name)}面前。打个招呼吧——TA 会记住是你说的。`;
  const html = (d ? msgs || noteHTML(whisper ? `化作一个念头，悄悄钻进${esc(m?.name)}心里——TA 会以为这是自己想到的。` : hello) : noteHTML('……'))
    + (st.pending ? noteHTML(`${esc(m?.name || 'TA')}想了想……`, 'agent typing') : '')
    + (st.error ? noteHTML(`⚠️ ${esc(st.error)}`, 'sys err') : '');
  const log = $('#dlg-log');
  if (log.dataset.h !== html) { log.innerHTML = html; log.dataset.h = html; log.scrollTop = log.scrollHeight; }
  $('#dlg-mode').textContent = whisper ? '💭' : '🧳';
  $('#dlg-mode').title = whisper ? '现在：化作心声（点击切换为以旅人身份说话）' : '现在：以旅人身份说话（点击切换为化作心声）';
  $('#dlg-input').placeholder = whisper ? `在${m?.name || 'TA'}心里种下一个念头…` : `对${m?.name || 'TA'}说点什么…`;
  const q = app.perms.remaining?.chat;
  $('#dlg-quota').textContent = q == null ? '' : `本小时还可以说 ${q} 句 · 请友善发言，内容会经过审核`;
}
async function send(e) {
  e.preventDefault();
  const input = $('#dlg-input');
  const text = input.value.trim();
  const id = st.talk;
  if (!text || st.pending || !id) return;
  input.value = '';
  (st.detail ||= { chat: [] }).chat.push({ from: 'user', text });
  st.pending = true; st.error = '';
  renderDialog();
  try {
    const r = await app.api('/api/chat', { id, text, mode: st.mode });
    if (r.remaining) app.perms.remaining = r.remaining;
    if (r.plan) UI.toast(`📌 ${esc(name(id))} 改变了计划：${esc(r.plan)}`);
  } catch (err) {
    st.error = err.message;
    input.value = text;
  } finally {
    st.pending = false;
    if (st.talk === id) await loadDialog();
  }
}

// ---------- 每帧 ----------
export function state() {
  const v = me();
  const stance = v && noLock() && inStance(v);
  return v ? { me: v.id, near: st.near, focus: st.talk ? null : st.focus, talk: st.talk, to: v.to || null, next: v.next || null, click: st.click, touch: touch(), ...(stance ? { aim: aimVector(v), pos: { x: v.x, y: v.y } } : {}) } : null;
}

// ---------- 无锁定战斗（docs/design/realtime.md §5） ----------
/** 是否用无锁定的操作（服务器的 REALTIME 设置为 on） */
const noLock = () => app.perms?.realtime === 'on';
/** 鼠标在画布上的位置（屏幕坐标），用来瞄准 */
const mouse = { x: null, y: null };
window.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { mouse.x = e.clientX; mouse.y = e.clientY; } });
/** 身边能打的东西（会死的威胁、敌对的生物）：6 格内有，或者自己已经在打，就进入战斗姿态 */
function hostilesNear(v, r = 6) {
  const here = (u) => (u.region || 'town') === (v.region || 'town') && Math.hypot(u.x - v.x, u.y - v.y) <= r;
  return [...(app.snap?.dark?.threats || []).filter((t) => t.maxHp && here(t)), ...(app.snap?.creatures || []).filter((c) => !c.friendly && here(c))];
}
function inStance(v) {
  const fighting = (app.snap?.fights || []).some((F) => !F.solo && F.fighters.some((f) => f.kind === 'avatar' && f.id === v.id) && F.fighters.length > 1);
  return fighting || hostilesNear(v).length > 0;
}
/** 瞄准方向（单位向量）：电脑上朝鼠标；手机上朝摇杆 / 最后的移动方向，前方 ±30° 内有敌人时吸过去 */
function aimVector(v) {
  let ax = 0, ay = 0;
  if (!touch() && mouse.x != null) {
    const [wx, wy] = app.renderer.screenToWorld(mouse.x, mouse.y, app.cam);
    ax = wx / TS - 0.5 - v.x; ay = wy / TS - 0.5 - v.y;
  } else {
    const d = st.joy ? [st.joy.x, st.joy.y] : st.lastDir || { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[v.dir] || [0, 1];
    ax = d[0]; ay = d[1];
    // 吸附：前方 ±30° 内最近的敌人
    const a0 = Math.atan2(ay, ax);
    let best = null, bd = 7;
    for (const h of hostilesNear(v, 7)) {
      const da = Math.abs(((Math.atan2(h.y - v.y, h.x - v.x) - a0 + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      const d = Math.hypot(h.x - v.x, h.y - v.y);
      if (da <= Math.PI / 6 && d < bd) { bd = d; best = h; }
    }
    if (best) { ax = best.x - v.x; ay = best.y - v.y; }
  }
  const L = Math.hypot(ax, ay);
  return L > 1e-3 ? { x: ax / L, y: ay / L } : { x: 0, y: 1 };
}
/** 本地先画出这一招的范围（服务器的出招到达后由它接手） */
function predictCast(v, skill, aim) {
  const lc = lifeCombat()?.skills[lifeId(skill)]?.combat;
  if (lc && lc.mode === 'stance') return; // 架势不画范围
  const s = skill === 'strike' ? { shape: 'single', range: 1.6, radius: 0, windup: 1 } : lc?.mode === 'attack' ? { shape: 'single', range: lc.range, radius: 0, windup: lc.windup } : (() => { const ab = (app.spec?.abilities || []).find((x) => x.id === skill); return ab?.combat ? { shape: ab.combat.shape || (ab.target === 'area' ? 'circle' : 'single'), range: ab.combat.range ?? 1.6, radius: ab.combat.radius ?? 0, windup: ab.combat.windup ?? 2 } : null; })();
  if (s) app.renderer.telegraph?.({ by: { kind: 'avatar', id: v.id }, from: { x: v.x, y: v.y }, aim, shape: s.shape, range: s.range, radius: s.radius, ms: Math.max(150, s.windup * 250), mine: true, local: true });
}
/** 战斗姿态下：左键攻击、右键闪避（返回 true 表示这次点击已经处理） */
export function combatClick(button) {
  const v = me();
  if (!v || !noLock() || st.talk || !inStance(v)) return false;
  act(button === 2 ? 'dodge' : 'strike');
  return true;
}

export function camera(dt, avatars) {
  const v = avatars.find((x) => x.mine);
  if (!v) return;
  if (st.lastTo !== JSON.stringify(v.to || null)) { st.lastTo = JSON.stringify(v.to || null); if (v.to) st.free = false; }
  if (st.free) return;
  const c = app.cam, z = c.zoom;
  // 对话框打开时把化身放到屏幕上方一点，免得被挡住
  const ax = v.dx * TS + TS / 2, ay = v.dy * TS + TS / 2 + (st.talk ? innerHeight * 0.16 / z : 0);
  const dead = 3 * TS;
  let tx = c.x, ty = c.y;
  if (ax - c.x > dead) tx = ax - dead; else if (c.x - ax > dead) tx = ax + dead;
  if (ay - c.y > dead * 0.7) ty = ay - dead * 0.7; else if (c.y - ay > dead * 0.7) ty = ay + dead * 0.7;
  const k = 1 - Math.exp(-dt * 5);
  c.x += (tx - c.x) * k; c.y += (ty - c.y) * k;
  app.clampCam();
}

export function frame(S) {
  const v = me();
  if (!v) {
    // 化身消失（超时离开或被移除）
    if (!st.goneT) st.goneT = now();
    else if (now() - st.goneT > 3000) { st.goneT = 0; UI.toast('👋 你的化身已经离开了小镇'); app.setMode('observe'); }
    return;
  }
  st.goneT = 0;
  if ((v.region || 'town') !== app.view && !st.free) app.setView(v.region || 'town', { center: true });
  stepInput(v);
  chase(v);
  renderFight(v);
  Life.frame(v);
  // 战斗姿态：鼠标变成准星（左键攻击、右键闪避）
  app.renderer.canvas.classList.toggle('aiming', Boolean(noLock() && !touch() && inStance(v)));
  // 附近的人
  const here = agentsHere(v).filter((a) => !a.inside && a.status !== 'sleeping');
  st.near = here.filter((a) => dist(a, v) <= TALK_R).sort((a, b) => dist(a, v) - dist(b, v)).map((a) => a.id);
  st.focus = st.near.includes(st.focusPinned) ? st.focusPinned : st.near[0] || null;
  // 对话中走远了
  if (st.talk && !st.pending) {
    const a = app.snap.agents.find((x) => x.id === st.talk);
    if (!a || a.inside || a.status === 'sleeping' || (a.region || 'town') !== (v.region || 'town') || dist(a, v) > LEAVE_R) {
      const nm = name(st.talk);
      closeDialog();
      UI.toast(`${esc(nm)}去忙别的了`, 2500);
    }
  }
  if (st.talk) renderDialog();
  // 顶部信息
  const w = app.weathers[S.weatherId] || {};
  $('#play-clock').textContent = `${String(Math.floor(S.t % 1440 / 60)).padStart(2, '0')}:${String(Math.floor(S.t % 60)).padStart(2, '0')} · 第${S.day}天 · ${w.emoji || ''} ${w.name || ''}`;
  const meHtml = `<i style="background:${esc(v.color)}"></i>👣 ${esc(v.name)}`;
  if ($('#play-me').dataset.h !== meHtml) { $('#play-me').innerHTML = meHtml; $('#play-me').dataset.h = meHtml; }
  const around = here.filter((a) => dist(a, v) <= EAR_R).sort((a, b) => dist(a, v) - dist(b, v)).slice(0, 6);
  const nearHtml = around.map((a) => `<button data-talk="${a.id}" class="${a.id === st.focus ? 'on' : ''}" title="和${esc(name(a.id))}聊天"><img src="${face(a.id)}" alt=""><span>${esc(name(a.id))}</span></button>`).join('');
  if ($('#play-near').dataset.h !== nearHtml) {
    $('#play-near').innerHTML = nearHtml; $('#play-near').dataset.h = nearHtml;
    $$('#play-near [data-talk]').forEach((b) => b.addEventListener('click', () => talkTo(b.dataset.talk)));
  }
  // 旁听：身边有人在聊天
  const ear = (app.snap.convos || []).find((c) => [c.a, c.b].every((id) => { const a = here.find((x) => x.id === id); return a && dist(a, v) <= EAR_R; }));
  const earEl = $('#play-ear');
  earEl.hidden = !ear || !!st.talk;
  if (ear) earEl.textContent = `👂 正在旁听：${name(ear.a)} × ${name(ear.b)}`;
  $('#talk-btn').hidden = !touch() || !st.focus || !!st.talk;
}
