// 🛶 生活系统的前端（docs/design/mmo-life.md）：采集、制作、行囊、技能、喊话，以及对话里的关键词、交易、打工、送礼。
// 规则都在服务器（server/life）；这里只画、只发请求。
import * as UI from './ui.js';
import { setAct } from './localmove.js';
import { actionPose } from './art/catalog.js';
import { TRAIN_TEXT, trainCondLabel } from './life/train.js';
import { combatHint, emptyBagHint } from './theme.js';
export { TRAIN_TEXT, trainCondLabel } from './life/train.js';

let app;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => UI.esc(s);
const now = () => performance.now();
const REACH = 2.0; // 比服务器的 3 格小：本地位置走在服务器前面，留一格余量
const GATHER_MS = 900;

const st = {
  world: null, me: null, board: [], loading: null,
  target: null, busy: null, // busy：{ id, until, ms, pose } 正在采集 / 制作（pose 是读条时的动作）
  panel: null, // 'bag' | 'skills' | 'craft'
  station: null,
  talk: null, kwlog: {}, pane: null, // 对话里的关键词回答（按居民）、交易 / 打工 / 送礼面板
  floats: [], seenSay: 0, sayOpen: false,
};

export const enabled = () => Boolean(app?.life);
/** 主地图上的地点表（地名文案从这里取） */
const placeLocations = () => app?.regionWorlds?.town?.locations || app?.world?.locations || {};
export const world = () => st.world;
export const me = () => st.me;
/** 换上服务器给的档案，并把本地回体力的节拍对齐到服务器（不然本地会比服务器早涨一点，发出注定失败的请求） */
function setMe(m) { st.me = m; renderGuide(); st.regenT = m && m.stamina < m.maxStamina ? now() - (5000 - (m.regenMs ?? 5000)) : 0; }

export function init(a) {
  app = a;
  $('#life-dock')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-life]');
    if (!b) return;
    const k = b.dataset.life;
    if (k === 'say') return toggleSay();
    openPanel(st.panel === k ? null : k);
  });
  $('#life-act')?.addEventListener('click', () => act());
  $('#life-say-form')?.addEventListener('submit', say);
  $('#life-say-input')?.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); toggleSay(false); } e.stopPropagation(); });
  $('#life-panel')?.addEventListener('click', panelClick);
  $('#dlg-kw')?.addEventListener('click', kwClick);
  $('#dlg-pane')?.addEventListener('click', paneClick);
  $('#life-guide')?.addEventListener('click', guideClick);
}

/** 进入游戏模式时取一次数据包与布局、自己的档案 */
export async function load(force = false) {
  if (!enabled()) return null;
  if (st.world && !force) return st.world;
  st.loading ||= app.api('/api/life').then((d) => {
    st.loading = null;
    if (!d.enabled) return null;
    st.world = { spec: d.spec, nodes: d.nodes, stations: d.stations };
    if (d.me) setMe(d.me);
    st.board = d.board || [];
    renderHud();
    return st.world;
  }).catch((e) => { st.loading = null; throw e; });
  return st.loading;
}
export async function refreshMe() { try { const d = await app.api('/api/life'); st.board = d.board || []; if (d.me) { setMe(d.me); renderHud(); renderPanel(); } } catch {} }
export const board = () => st.board;
/** 其它接口（如交易）成功响应里带回的 life.view：直接换上并刷新 */
export function applyMe(m) { if (!m) return; setMe(m); renderHud(); renderPanel(); }

// ---------- 小工具 ----------
const spec = () => st.world?.spec;
const item = (id) => spec()?.items[id] || { name: id, emoji: '❔', price: 0, tags: [] };
const tierName = (t) => spec()?.tiers[t]?.name || '';
const tierColor = (t) => spec()?.tiers[t]?.color || '#ccc';
const rankName = (r) => spec()?.ranks[r] || '';
const itemHTML = (id, tier, n) => `<span class="li-item"><b>${item(id).emoji}</b>${tier != null ? `<i class="tier t${tier}" style="--tc:${tierColor(tier)}">${esc(tierName(tier))}</i>` : ''}${esc(item(id).name)}${n != null ? `<small>×${n}</small>` : ''}</span>`;
const count = (id) => (st.me?.bag || []).filter((s) => s.item === id).reduce((a, s) => a + s.n, 0);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const npcName = (id) => app.meta[id]?.name || id;

/** 采集节点的当前库存（快照里只带被采过的） */
function stockOf(n) { const s = app.snap?.life?.stock; return s && n.id in s ? s[n.id] : spec().nodes[n.def].stock; }

/** 给画面用：这个区域里的节点、工作台、焦点、头顶的喊话、飘字 */
export function renderState(region) {
  if (!st.world) return null;
  const t = now();
  st.floats = st.floats.filter((f) => t - f.t0 < 1600);
  return {
    nodes: st.world.nodes.filter((n) => n.region === region).map((n) => ({ ...n, stock: stockOf(n), max: spec().nodes[n.def].stock })),
    stations: st.world.stations.filter((s) => s.region === region).map((s) => ({ ...s, emoji: spec().stations[s.def].emoji, name: spec().stations[s.def].name })),
    target: st.target ? st.target.id : null,
    busy: st.busy && st.busy.until > t ? { id: st.busy.id, pose: st.busy.pose, k: 1 - (st.busy.until - t) / st.busy.ms } : null,
    says: app.snap?.life?.says || [],
    floats: st.floats.map((f) => ({ ...f, k: (t - f.t0) / 1600 })),
  };
}

// ---------- 每帧（游戏模式） ----------
/** 找身边能用的节点 / 工作台；返回距离（给 E 键在「和居民说话」与「采集」之间挑近的那个） */
export function frame(v) {
  if (!st.world || !v) return;
  const region = v.region || 'town';
  let best = null, bd = REACH;
  for (const n of st.world.nodes) { if (n.region !== region) continue; const d = dist(n, v); if (d <= bd) { bd = d; best = { kind: 'node', id: n.id, def: n.def, d, x: n.x, y: n.y }; } }
  for (const s of st.world.stations) { if (s.region !== region) continue; const d = dist(s, v); if (d <= bd) { bd = d; best = { kind: 'station', id: s.id, def: s.def, d, x: s.x, y: s.y }; } }
  st.target = best;
  // 离开工作台：制作面板关掉
  if (st.panel === 'craft' && (!best || best.kind !== 'station')) openPanel(null);
  renderAct();
  // 新的喊话：冒到聊天框
  const says = app.snap?.life?.says || [];
  const last = says[says.length - 1];
  if (last && last.id !== st.seenSay) { st.seenSay = last.id; renderSays(says); }
  // 体力按真实时间回（每 5 秒 1 点），本地先涨，下次请求时以服务器为准
  if (st.me && st.me.stamina < st.me.maxStamina) {
    st.regenT ||= now();
    if (now() - st.regenT > 5000) { st.regenT = now(); st.me.stamina++; renderHud(); }
  } else st.regenT = 0;
}
export const targetDist = () => (st.target ? st.target.d : Infinity);

function renderAct() {
  const el = $('#life-act');
  if (!el) return;
  const t = st.target;
  el.hidden = !t || Boolean(st.talk);
  if (el.hidden) return;
  const busy = st.busy && st.busy.until > now();
  let html;
  if (t.kind === 'node') {
    const d = spec().nodes[t.def], sk = spec().skills[d.skill];
    const n = st.world.nodes.find((x) => x.id === t.id), left = stockOf(n);
    html = `<b>${sk.emoji}</b><span>${esc(sk.name)} · ${esc(d.name)}</span><small>${left > 0 ? `剩 ${left} · 体力 ${d.stamina}` : '采空了，等一会儿'}</small>`;
    el.classList.toggle('empty', left <= 0);
  } else {
    const s = spec().stations[t.def];
    html = `<b>${s.emoji}</b><span>${esc(s.name)}</span><small>${esc(spec().skills[s.skill].name)} · 打开配方</small>`;
    el.classList.remove('empty');
  }
  html += `<kbd>E</kbd>${busy ? `<i class="prog" style="--k:${(1 - (st.busy.until - now()) / st.busy.ms).toFixed(2)}"></i>` : ''}`;
  if (el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; }
}

/** E 键 / 点按钮：采集一次，或者打开工作台的配方 */
export function act() {
  const t = st.target;
  if (!t || (st.busy && st.busy.until > now())) return false;
  if (t.kind === 'station') { st.station = t.def; openPanel('craft'); return true; }
  // 明摆着做不成的就不发请求：采空了、体力不够
  const d = spec().nodes[t.def];
  if (stockOf(st.world.nodes.find((x) => x.id === t.id)) <= 0) { UI.toast('这里采空了，等一会儿再来', 1600); return true; }
  if (st.me && st.me.stamina < d.stamina) { UI.toast('体力不够了，吃点东西或歇一会儿', 1800); return true; }
  const ms = GATHER_MS;
  begin(t.id, ms, actionPose('life', t.def) || actionPose('life', d.skill, 'gather'), t);
  setTimeout(async () => {
    try {
      const r = await app.api('/api/life/gather', { node: t.id });
      result(r);
    } catch (e) { UI.toast(`⚠️ ${esc(e.message)}`, 1800); }
    finally { end(); }
  }, ms);
  return true;
}

/** 读条开始 / 结束：自己画这个动作，也告诉别人（随位置上报） */
function begin(id, ms, pose, at = null) { st.busy = { id, until: now() + ms, ms, pose }; setAct(pose, at); }
function end() { st.busy = null; setAct(null); }

/** 一次动作的结果：更新档案、飘字、升段提示 */
function result(r) {
  if (r.me) setMe(r.me);
  if (r.guided) guideDone();
  const v = app.snap?.avatars?.find((x) => x.id === app.perms.avatar);
  if (v) st.floats.push({ x: v.x, y: v.y, t0: now(), text: r.got ? `+${item(r.got.item).emoji}${item(r.got.item).name}${r.got.n > 1 ? `×${r.got.n}` : ''}` : r.msg?.replace(/^\S+\s/, '') || '', color: r.got ? tierColor(r.got.tier) : '#c0b6a6' });
  if (r.train?.up) rankUp(r.train);
  else if (r.msg && !r.got) UI.toast(esc(r.msg), 1800);
  renderHud(); renderPanel();
}
function rankUp(tr) {
  const sk = spec().skills[tr.skill];
  const el = $('#life-rank');
  if (!el) return;
  el.innerHTML = `<small>${esc(sk.name)}</small><b>${sk.emoji} ${esc(rankName(tr.rank))}</b><span>${esc(rankUpText(sk))}</span>`;
  el.hidden = false;
  el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  clearTimeout(st.rankT);
  st.rankT = setTimeout(() => { el.hidden = true; }, 3200);
}
const rankUpText = (sk) => Object.entries(sk.rankUp || {}).map(([k, n]) => `${k === 'hp' ? '生命' : spec().stats[k]?.name || k} +${n}`).join(' · ') || '手艺更熟练了';
/** 技能面板里的「⚔️ 驱影」：生命、手里的家伙、战斗技能和这一段的修炼条件（做满就不再涨，得换种练法；未满显示「还差几次」） */
function fightHTML(m, S) {
  if (!S.combat || !m.fight) return '';
  const f = m.fight;
  const weapons = Object.entries(S.combat.weapons).map(([id, w]) => `<button class="mini${f.weapon === id ? ' on' : ''}" data-weapon="${id}" title="攻击 +${w.atk}${w.smash !== 1 ? ` · 重击 ×${w.smash}` : ''}${w.range ? ` · 够得更远` : ''}${w.recover < 0 ? ' · 收招快' : ''}">${{ axe: '🪓', sickle: '🔪', rod: '🎣' }[id] || '🗡️'} ${esc(w.name)}</button>`).join('');
  const kitOrder = ['guard', 'smash', 'counter', 'windmill', 'firefly'];
  const combatSkills = Object.entries(S.skills).filter(([, sk]) => sk.kind === 'combat');
  combatSkills.sort((a, b) => (kitOrder.indexOf(a[0]) < 0 ? 99 : kitOrder.indexOf(a[0])) - (kitOrder.indexOf(b[0]) < 0 ? 99 : kitOrder.indexOf(b[0])));
  const usable = combatSkills.filter(([, sk]) => sk.combat?.mode && sk.combat.mode !== 'passive').map(([id]) => id);
  const rows = combatSkills.map(([id, sk]) => {
    const s = m.skills[id] || { rank: 0, exp: 0 }, cap = sk.cap ?? 99;
    // 优先用服务器给的 growth[id].train（done / need / full），没有就按 fight.train 和数据包算
    const g = m.growth?.[id]?.train;
    const tr = f.train?.[id], done = (k) => (g?.[k] ? g[k].done || 0 : tr && tr.r === s.rank ? tr.c[k] || 0 : 0);
    const need = (k, t) => g?.[k]?.need ?? t.n;
    const conds = s.rank >= cap ? '<small>这一身本事练到头了</small>' : `<small class="sk-train">${Object.entries(sk.combat?.train || {}).map(([k, t]) => `<span class="${done(k) >= need(k, t) ? 'ok' : ''}">${esc(trainCondLabel(k, done(k), need(k, t)))}</span>`).join('')}</small>`;
    const ki = usable.indexOf(id);
    const key = ki >= 0 && ki < 9 ? String(ki + 1) : null;
    return `<li><b class="sk-e">${sk.emoji}</b><div><div class="sk-h"><span>${esc(sk.name)}${key ? ` <kbd>${key}</kbd>` : ''}</span><em>${esc(rankName(s.rank))}</em></div><div class="sk-bar"><i style="width:${s.rank >= cap ? 100 : Math.min(100, s.exp)}%"></i></div><small>${esc(sk.desc)}</small>${conds}</div></li>`;
  }).join('');
  // 称号：仅当档案里有 titles/title（镇芯协议到位后显示），不臆造
  const titles = Array.isArray(m.titles) ? m.titles : (m.title ? [m.title] : []);
  const titleHTML = titles.length ? `<p class="lp-titles">🎖️ ${titles.map((x) => esc(typeof x === 'string' ? x : (x.name || x.id || ''))).filter(Boolean).join(' · ')}</p>` : '';
  return `<h3>⚔️ 驱影 <small>${esc(combatHint(spec(), placeLocations(), app.worldId))}</small></h3>
    ${titleHTML}<p class="lp-stats">❤️ 生命 ${f.maxHp} · 驱散 ${f.drives || 0} 只 · 手里拿：${weapons}</p><ul class="lp-skills">${rows}</ul>`;
}

// ---------- 顶部的状态条 ----------
export function renderHud() {
  const el = $('#life-hud');
  if (!el) return;
  el.hidden = !st.me;
  if (!st.me) return;
  const m = st.me, w = spec()?.world;
  const job = m.job ? `<span class="lh-job" title="今天接下的打工">📋 ${esc(npcName(m.job.npc))}</span>` : '';
  const html = `<span class="lh-coin" title="${esc(w?.coin || '铜钱')}">🪙 <b>${m.coin}</b></span>
    <span class="lh-sta" title="体力 ${m.stamina}/${m.maxStamina}"><i style="width:${Math.round(100 * m.stamina / m.maxStamina)}%"></i><em>体力 ${m.stamina}/${m.maxStamina}</em></span>${job}`;
  if (el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; }
}

// ---------- 面板：行囊 / 技能 / 配方 ----------
function openPanel(k) {
  st.panel = k;
  if (k === 'jobs' || k === 'bag') refreshMe();
  $$('#life-dock [data-life]').forEach((b) => b.classList.toggle('on', b.dataset.life === k));
  renderPanel();
}
export function closePanel() { if (!st.panel) return false; openPanel(null); return true; }
function renderPanel() {
  const el = $('#life-panel');
  if (!el) return;
  el.hidden = !st.panel || !st.me;
  if (el.hidden) return;
  const m = st.me, S = spec();
  let body = '';
  if (st.panel === 'bag') {
    const rows = m.bag.map((s) => {
      const it = item(s.item);
      return `<li>${itemHTML(s.item, s.tier, s.n)}${it.eat ? `<button class="mini" data-eat="${s.item}" data-tier="${s.tier}" title="吃掉：体力 +${it.eat}">吃</button>` : ''}</li>`;
    }).join('');
    body = `<h3>🎒 行囊 <small>${m.bag.length}/40 格 · 🪙 ${m.coin}</small></h3>${rows ? `<ul class="lp-bag">${rows}</ul>` : '<p class="lp-empty">${esc(emptyBagHint(spec(), placeLocations(), app.worldId))}</p>'}`;
  } else if (st.panel === 'skills') {
    const rows = Object.entries(S.skills).filter(([, sk]) => sk.kind !== 'combat').map(([id, sk]) => {
      const s = m.skills[id] || { rank: 0, exp: 0 };
      const lv = m.tools?.[id] || 0, tool = lv ? S.tools?.[id]?.levels[lv - 1] : null;
      return `<li><b class="sk-e">${sk.emoji}</b><div><div class="sk-h"><span>${esc(sk.name)}${tool ? ` <small>${tool.emoji}${esc(tool.name)}</small>` : ''}</span><em>${esc(rankName(s.rank))}</em></div><div class="sk-bar"><i style="width:${Math.min(100, s.exp)}%"></i></div><small>${esc(sk.desc)}</small></div></li>`;
    }).join('');
    body = `<h3>📜 技能 <small>用得越多越熟练 · 满 100 升一段</small></h3><ul class="lp-skills">${rows}</ul>${fightHTML(m, S)}
      <p class="lp-stats">${esc(S.stats.stamina.name)} ${m.maxStamina} · ${esc(S.stats.craft.name)} ${m.stats.craft} · ${esc(S.stats.eye.name)} ${m.stats.eye} · 采集 ${m.totals.gathered} · 制作 ${m.totals.crafted} · 打工 ${m.totals.jobs}</p>${S.guide?.length && (m.guide?.off || m.guide?.at >= S.guide.length) ? '<p class="lp-stats"><button class="mini" data-guide-restart="1">重新看新手引导</button></p>' : ''}`;
  } else if (st.panel === 'jobs') {
    const rows = st.board.map((j) => {
      const need = Object.entries(j.need).map(([id, n]) => `<span class="${count(id) >= n ? 'ok' : 'no'}">${item(id).emoji}${esc(item(id).name)} ${count(id)}/${n}</span>`).join('');
      const tag = j.done ? '<em class="jb-tag done">已完成</em>' : j.taken ? '<em class="jb-tag on">进行中</em>' : !j.open ? `<em class="jb-tag">${j.hours[0]}–${j.hours[1]} 点</em>` : '<em class="jb-tag open">招人</em>';
      return `<li class="${j.done ? 'lock' : ''}"><img src="${UI.face(j.npc)}" alt=""><div class="jb"><div class="sk-h"><span>${esc(npcName(j.npc))} · ${esc(j.title)}</span>${tag}</div><div class="rc-in">${need}</div><small>🪙 ${j.coin}${j.skill ? ` · ${esc(spec().skills[j.skill].name)}` : ''} · 找 TA 说「打工」接下</small></div></li>`;
    }).join('');
    body = `<h3>📋 今日招工 <small>第 ${m.day} 天 · 每位店主每天一份，交上来的东西越好给得越多</small></h3>${rows ? `<ul class="lp-jobs">${rows}</ul>` : '<p class="lp-empty">今天没有人招工。</p>'}`;
  } else if (st.panel === 'craft') {
    const stn = S.stations[st.station];
    const sk = m.skills[stn.skill] || { rank: 0 };
    const rows = S.recipes.filter((r) => r.station === st.station).map((r) => {
      const lock = sk.rank < r.rank;
      const have = Object.entries(r.in).every(([id, n]) => count(id) >= n);
      const mats = Object.entries(r.in).map(([id, n]) => `<span class="${count(id) >= n ? 'ok' : 'no'}">${item(id).emoji}${esc(item(id).name)} ${count(id)}/${n}</span>`).join('');
      return `<li class="${lock ? 'lock' : ''}"><div class="rc-out">${itemHTML(r.out)}${lock ? `<small>需要「${esc(rankName(r.rank))}」</small>` : ''}</div><div class="rc-in">${mats}</div>
        <button class="mini${have && !lock ? ' go' : ''}" data-craft="${r.id}" ${have && !lock ? '' : 'disabled'}>做</button></li>`;
    }).join('');
    body = `<h3>${stn.emoji} ${esc(stn.name)} <small>${esc(S.skills[stn.skill].name)} · ${esc(rankName(sk.rank))} · 体力 4/次</small></h3><ul class="lp-recipes">${rows}</ul>`;
  }
  const html = `<button class="lp-x" data-close="1" aria-label="关闭">✕</button>${body}`;
  if (el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; }
}
async function panelClick(e) {
  if (e.target.closest('[data-close]')) return openPanel(null);
  if (e.target.closest('[data-guide-restart]')) { try { const r = await app.api('/api/life/guide', { op: 'restart' }); setMe(r.me); renderPanel(); } catch (err) { UI.toast(`⚠️ ${esc(err.message)}`, 1800); } return; }
  const wp = e.target.closest('[data-weapon]');
  if (wp) { try { const r = await app.api('/api/life/weapon', { id: wp.dataset.weapon }); setMe(r.me); UI.toast(esc(r.msg), 1500); renderPanel(); } catch (err) { UI.toast(`⚠️ ${esc(err.message)}`, 1800); } return; }
  const eat = e.target.closest('[data-eat]');
  if (eat) { try { const r = await app.api('/api/life/eat', { item: eat.dataset.eat, tier: Number(eat.dataset.tier) }); setMe(r.me); UI.toast(esc(r.msg), 1800); renderHud(); renderPanel(); if (!st.busy) { begin(null, 1200, actionPose('life', 'eat', 'drink')); setTimeout(end, 1200); } } catch (err) { UI.toast(`⚠️ ${esc(err.message)}`, 1800); } return; }
  const c = e.target.closest('[data-craft]');
  if (c && !(st.busy && st.busy.until > now())) {
    const ms = 1100;
    const sd = st.station && spec().stations[st.station];
    begin(st.target?.id, ms, actionPose('life', st.station) || actionPose('life', sd?.skill, 'craft'), st.target);
    c.disabled = true;
    setTimeout(async () => {
      try { const r = await app.api('/api/life/craft', { recipe: c.dataset.craft }); result(r); if (r.got) UI.toast(esc(r.msg), 1800); }
      catch (err) { UI.toast(`⚠️ ${esc(err.message)}`, 1800); }
      finally { end(); renderPanel(); }
    }, ms);
  }
}

// ---------- 喊话 ----------
function toggleSay(open = !st.sayOpen) {
  st.sayOpen = open;
  $('#life-say-form').hidden = !open;
  $$('#life-dock [data-life="say"]').forEach((b) => b.classList.toggle('on', open));
  if (open) $('#life-say-input').focus(); else $('#life-say-input').blur();
}
export const sayFocused = () => document.activeElement?.id === 'life-say-input';
async function say(e) {
  e.preventDefault();
  const input = $('#life-say-input'), text = input.value.trim();
  if (!text) return;
  input.value = '';
  try { await app.api('/api/life/say', { text }); } catch (err) { input.value = text; UI.toast(`⚠️ ${esc(err.message)}`, 2000); }
}
function renderSays(says) {
  const el = $('#life-says');
  if (!el) return;
  el.innerHTML = says.slice(-4).map((s) => `<li class="${s.kind}"><b>${esc(s.name)}</b>${s.kind === 'feat' ? '' : '：'}${esc(s.text)}</li>`).join('');
  el.hidden = !says.length;
}

// ---------- 对话：关键词、交易、打工、送礼 ----------
const KW = [['chat', '💬 闲聊'], ['rumor', '👂 打听'], ['job', '📋 打工'], ['shop', '🪙 交易'], ['gift', '🎁 送礼']];
/** 对话框打开 / 换人 / 关闭时（play.js 调用） */
export function onDialog(id) {
  st.talk = id; st.pane = null;
  const kw = $('#dlg-kw'), pane = $('#dlg-pane');
  if (!kw) return;
  const on = Boolean(id && st.world && spec().npcs[id]);
  kw.hidden = !on;
  pane.hidden = true;
  if (!on) return;
  kw.innerHTML = KW.map(([k, n]) => `<button type="button" data-kw="${k}">${n}</button>`).join('');
  renderAct();
}
/** 对话记录里追加的关键词回答（纸面上的旁白） */
export function dialogLines(id) {
  return (st.kwlog[id] || []).slice(-6).map((l) => (l.from === 'me' ? `<div class="kwl me">${esc(l.text)}</div>` : `<div class="kwl npc"><b>${esc(npcName(id))}</b>${esc(l.text)}${l.note ? `<small>${esc(l.note)}</small>` : ''}</div>`)).join('');
}
const pushLine = (id, l) => { (st.kwlog[id] ||= []).push(l); if (st.kwlog[id].length > 20) st.kwlog[id].shift(); };
async function kwClick(e) {
  const b = e.target.closest('[data-kw]');
  if (!b || !st.talk) return;
  const id = st.talk, k = b.dataset.kw;
  $$('#dlg-kw [data-kw]').forEach((x) => x.classList.toggle('on', x === b));
  if (k === 'gift') { st.pane = { kind: 'gift' }; return renderPane(); }
  try {
    const r = await app.api('/api/life/talk', { npc: id, kw: k });
    if (r.me) setMe(r.me);
    pushLine(id, { from: 'me', text: KW.find((x) => x[0] === k)[1].slice(2) });
    pushLine(id, { from: 'npc', text: r.line, note: r.note || (k === 'chat' ? `好感：${r.favorName}` : '') });
    st.pane = k === 'shop' ? { kind: 'shop', shop: r.shop, tab: 'buy' } : k === 'job' && r.job ? { kind: 'job', job: r.job } : null;
    renderPane(); renderHud();
    app.redrawDialog?.();
  } catch (err) { UI.toast(`⚠️ ${esc(err.message)}`, 2000); }
}
function renderPane() {
  const el = $('#dlg-pane');
  if (!el) return;
  const p = st.pane;
  el.hidden = !p;
  if (!p) return;
  let html = '';
  if (p.kind === 'shop') {
    const up = (p.shop.tools?.length || p.shop.dyes?.length) ? `<button data-tab="up" class="${p.tab === 'up' ? 'on' : ''}">${p.shop.dyes?.length ? '染坊' : '工具'}</button>` : '';
    const tabs = `<div class="dp-tabs"><button data-tab="buy" class="${p.tab === 'buy' ? 'on' : ''}">买</button><button data-tab="sell" class="${p.tab === 'sell' ? 'on' : ''}">卖</button>${up}<span>🪙 ${st.me?.coin ?? 0}</span></div>`;
    if (p.tab === 'up') html = tabs + upgradeHTML(p.shop);
    else if (p.tab === 'buy') html = tabs + (p.shop.sells.length ? `<ul>${p.shop.sells.map((s) => `<li>${itemHTML(s.item)}<em>${s.price} 文</em><button class="mini" data-buy="${s.item}">买 1</button></li>`).join('')}</ul>` : '<p>TA 不卖东西。</p>');
    else {
      const rows = (st.me?.bag || []).filter((s) => p.shop.buys.some((b) => b.item === s.item)).map((s) => { const price = p.shop.buys.find((b) => b.item === s.item).prices[s.tier]; return `<li>${itemHTML(s.item, s.tier, s.n)}<em>${price} 文</em><button class="mini" data-sell="${s.item}" data-tier="${s.tier}" data-n="1">卖 1</button>${s.n > 1 ? `<button class="mini" data-sell="${s.item}" data-tier="${s.tier}" data-n="${s.n}">全卖</button>` : ''}</li>`; }).join('');
      html = tabs + (rows ? `<ul>${rows}</ul>` : `<p>TA 收：${p.shop.buys.map((b) => esc(item(b.item).name)).join('、') || '——'}。你的行囊里还没有。</p>`);
    }
  } else if (p.kind === 'job') {
    const j = p.job;
    const need = Object.entries(j.need).map(([id, n]) => (j.done ? `<span class="ok">${item(id).emoji}${esc(item(id).name)} ×${n} ✓</span>` : `<span class="${count(id) >= n ? 'ok' : 'no'}">${item(id).emoji}${esc(item(id).name)} ${count(id)}/${n}</span>`)).join('');
    const btn = j.done ? '<button class="mini" disabled>今天已完成</button>' : !j.open ? `<button class="mini" disabled>${j.hours[0]}:00–${j.hours[1]}:00 招人</button>` : j.taken ? '<button class="mini go" data-job="turnin">交差</button>' : '<button class="mini go" data-job="take">接下</button>';
    html = `<div class="dp-job"><b>📋 ${esc(j.title)}</b><div class="rc-in">${need}</div><small>报酬 🪙 ${j.coin}${j.skill ? ` · ${esc(spec().skills[j.skill].name)}熟练度` : ''} · 好感 +3 · 交上来的东西越好给得越多</small>${btn}</div>`;
  } else if (p.kind === 'gift') {
    const rows = (st.me?.bag || []).map((s) => `<li>${itemHTML(s.item, s.tier, s.n)}<button class="mini" data-gift="${s.item}" data-tier="${s.tier}">送</button></li>`).join('');
    html = `<p class="dp-hint">每人每天最多送 3 次。投其所好，好感涨得多。</p>${rows ? `<ul>${rows}</ul>` : '<p>行囊里没有可以送的东西。</p>'}`;
  }
  el.innerHTML = html;
}
async function paneClick(e) {
  const id = st.talk, p = st.pane;
  if (!id || !p) return;
  const tab = e.target.closest('[data-tab]');
  if (tab) { p.tab = tab.dataset.tab; return renderPane(); }
  const b = e.target.closest('button[data-buy],button[data-sell],button[data-job],button[data-gift],button[data-tool],button[data-dye]');
  if (!b || b.disabled) return;
  b.disabled = true;
  try {
    let r;
    if (b.dataset.buy) r = await app.api('/api/life/buy', { npc: id, item: b.dataset.buy, n: 1 });
    else if (b.dataset.sell) r = await app.api('/api/life/sell', { npc: id, item: b.dataset.sell, tier: Number(b.dataset.tier), n: Number(b.dataset.n) });
    else if (b.dataset.tool) { r = await app.api('/api/life/tool', { npc: id, skill: b.dataset.tool }); p.shop.tools = (await app.api('/api/life/talk', { npc: id, kw: 'shop' })).shop.tools; }
    else if (b.dataset.dye != null) r = await app.api('/api/life/dye', { npc: id, id: b.dataset.dye });
    else if (b.dataset.gift) { r = await app.api('/api/life/gift', { npc: id, item: b.dataset.gift, tier: Number(b.dataset.tier) }); pushLine(id, { from: 'npc', text: r.line.replace(/^[^：「]*[：]?/, ''), note: `好感 ${r.favor}` }); }
    else if (b.dataset.job) {
      r = await app.api('/api/life/job', { npc: id, op: b.dataset.job });
      if (r.job) p.job = r.job;
      pushLine(id, { from: 'npc', text: r.line, note: r.msg });
      if (r.train?.up) rankUp(r.train);
      refreshMe();
    }
    if (r?.me) setMe(r.me);
    if (r?.guided) guideDone();
    if (r?.msg && !b.dataset.job) UI.toast(esc(r.msg), 1600);
    renderPane(); renderHud(); renderPanel();
    app.redrawDialog?.();
  } catch (err) { UI.toast(`⚠️ ${esc(err.message)}`, 2000); b.disabled = false; }
}

/** 交易面板的「工具 / 染坊」页：铜钱的去处 */
function upgradeHTML(shop) {
  const m = st.me, S = spec();
  let html = '<div class="dp-up">';
  if (shop.tools?.length) {
    html += `<h4>换工具 · 判定时段位更高（熟练度照常）</h4><ul>${shop.tools.map((t) => {
      const sk = S.skills[t.skill], rank = m?.skills[t.skill]?.rank || 0, ok = rank >= t.rank && (m?.coin || 0) >= t.cost;
      return `<li><span class="li-item"><b>${t.emoji}</b>${esc(t.name)}<small>${esc(sk.name)} +${t.boost} 段${t.current ? ` · 现在：${esc(t.current)}` : ''}${rank < t.rank ? ` · 需要「${esc(rankName(t.rank))}」` : ''}</small></span><em>${t.cost} 文</em><button class="mini${ok ? ' go' : ''}" data-tool="${t.skill}" ${ok ? '' : 'disabled'}>换</button></li>`;
    }).join('')}</ul>`;
  }
  if (shop.dyes?.length) {
    html += `<h4>染镶边 · 领口、腰带、饰扣换色，大家都看得到</h4><ul>${shop.dyes.map((d) => {
      const on = m?.dye === d.id, ok = !on && (m?.coin || 0) >= d.cost;
      return `<li><span class="li-item"><i class="sw" style="--c:${d.color}"></i>${esc(d.name)}${on ? '<small>穿着</small>' : ''}</span><em>${d.cost} 文</em><button class="mini${ok ? ' go' : ''}" data-dye="${d.id}" ${ok ? '' : 'disabled'}>染</button></li>`;
    }).join('')}</ul>${m?.dye ? '<p class="dp-hint"><button class="mini" data-dye="">洗回原色（免费）</button></p>' : ''}`;
  }
  return `${html}</div>`;
}

// ---------- 新渡客引导：采草药 → 做茶 → 卖掉（数据在 life.json 的 guide） ----------
function renderGuide() {
  const el = $('#life-guide');
  if (!el) return;
  const g = st.me?.guide, steps = spec()?.guide || [];
  const show = Boolean(g && !g.off && steps.length && (g.at < steps.length || st.guideFin));
  el.hidden = !show;
  if (!show) return;
  const dots = steps.map((_, i) => `<i class="${i < g.at || (i === g.at && st.guideFin) ? 'on' : ''}"></i>`).join('');
  const step = steps[g.at];
  const html = step
    ? `<div class="lg-h">新手引导 <span class="lg-steps">${dots}</span><button data-guide="skip" title="以后不再提示">跳过</button></div><p>${esc(step.text)}${step.n > 1 ? `（${g.n}/${step.n}）` : ''}</p>${step.hint ? `<small>${esc(step.hint)}</small>` : ''}`
    : `<div class="lg-h">新手引导 <span class="lg-steps">${dots}</span></div><p>上手了！接下来去「📋 招工」看看谁在找人，或者把技能练到五品，解锁更多配方。</p>`;
  el.classList.toggle('done', !step);
  if (el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; }
}
function guideDone() {
  const el = $('#life-guide');
  const steps = spec()?.guide || [];
  if (st.me?.guide?.at >= steps.length) { st.guideFin = true; clearTimeout(st.guideT); st.guideT = setTimeout(() => { st.guideFin = false; renderGuide(); }, 8000); }
  renderGuide();
  if (el) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
}
async function guideClick(e) {
  const b = e.target.closest('[data-guide]');
  if (!b) return;
  try { const r = await app.api('/api/life/guide', { op: b.dataset.guide }); setMe(r.me); UI.toast('好的，不再提示。随时可以在「📜 技能」里重新打开引导', 2200); } catch (err) { UI.toast(`⚠️ ${esc(err.message)}`, 1800); }
}

/** 游戏模式第一次进入时的开场白 */
export function intro() {
  const w = spec()?.world;
  if (!w || app.storage.get('town-life-intro')) return;
  app.storage.set('town-life-intro', '1');
  UI.toast(`🛶 ${esc(w.intro)}`, 9000);
}
