// 🤝 玩家当面交易（最终协议：/workspace/mmo-trade-protocol-draft.md，服务端 server/life/trade.ts）。
// 接口在世界前缀下（页面相对路径 api/life/trade/* → /w/:world/api/life/trade/*）；邀请用对方化身 id；
// 更新走 SSE 独立的 `trade` 事件（只推给两人；实时通道 WebSocket 不带）；确认前不预扣；同 item+tier 由服务器合并；
// 快照按接收方生成，`you: "host" | "guest"` 标明自己是哪一方；成功响应的 `me` 是 life.view；错误 = HTTP 状态 + body.error（app.api 已经抛出）。
// 没有生活系统的世界或旧服务器（404 / 405 / 501）面板只提示「还在准备」，不影响其它玩法。
import * as UI from '../ui.js';
import * as Life from '../life.js';
import { tradeFailure } from '../theme.js';

export const TRADE_RANGE = 3; // 与服务端 TRADE_RANGE 一致（同区域欧氏距离）
const API = '/api/life/trade';
const esc = (s) => UI.esc(s);
const $ = (s, r = document) => r.querySelector(s);

// ---------- 纯函数（Node 里可测） ----------
/** 自己是哪一方：只认快照里的 `you`（名字定了改这里一处） */
export const tradeSide = (t) => (t && (t.you === 'host' || t.you === 'guest') ? t.you : null);
/** 把快照整理成「我 / 对方」视角；myOffer 等缺省时按 host/guest 从 offers / ready 里取 */
export function tradeView(t) {
  const side = tradeSide(t);
  if (!t || !side) return null;
  const other = t[side === 'host' ? 'guest' : 'host'] || {};
  const oside = side === 'host' ? 'guest' : 'host';
  const empty = { coin: 0, items: [] };
  return {
    id: t.id, state: t.state, side, other,
    myOffer: t.myOffer ?? t.offers?.[side] ?? empty, theirOffer: t.theirOffer ?? t.offers?.[oside] ?? empty,
    myReady: Boolean(t.myReady ?? t.ready?.[side]), theirReady: Boolean(t.theirReady ?? t.ready?.[oside]),
    invitedMe: t.state === 'invited' && side === 'guest',
    expireAt: t.expireAt || 0, reason: t.reason || null, result: t.result || null,
  };
}
/** 接口不存在（还没实现）的状态码 */
export const tradeMissing = (status) => status === 404 || status === 405 || status === 501;
/** 草稿 → 请求体：去掉 0 的行、数量夹在行囊范围内（同 item+tier 合并交给服务器） */
export function offerBody(id, draft, bag = []) {
  const have = (it, tier) => bag.filter((s) => s.item === it && s.tier === tier).reduce((a, s) => a + s.n, 0);
  const items = Object.entries(draft.items || {}).map(([k, n]) => { const [item, t] = k.split('|'); const tier = Number(t); return { item, tier, n: Math.max(0, Math.min(Math.floor(n) || 0, have(item, tier))) }; }).filter((x) => x.n > 0);
  return { tradeId: id, coin: Math.max(0, Math.floor(Number(draft.coin) || 0)), items };
}
const CANCEL_TEXT = { declined: '对方谢绝了', cancel: '交易取消了', timeout: '太久没动静，交易取消了', distance: '走远了，交易取消了', offline: '有人掉线了，交易取消了', combat: '打起来了，交易取消了', faint: '有人昏倒了，交易取消了', reconcile: '东西对不上，整单取消，什么都没少' };
export const cancelText = (reason) => CANCEL_TEXT[reason] || '交易取消了';

// ---------- 界面 ----------
let app;
const st = { open: false, avail: null, trade: null, draft: { coin: 0, items: {} }, busy: false, err: '' };

export function init(a) {
  app = a;
  $('#life-trade')?.addEventListener('click', () => toggle());
  $('#trade-panel')?.addEventListener('click', click);
  $('#trade-panel')?.addEventListener('input', (e) => { if (e.target.id === 'tr-coin') st.draft.coin = Number(e.target.value) || 0; });
}
export const isOpen = () => st.open;
export function close() { if (!st.open) return false; st.open = false; render(); return true; }
async function toggle(open = !st.open) {
  st.open = open; st.err = '';
  render();
  if (open) await refresh();
}
async function call(path, body) {
  try { return await app.api(`${API}${path}`, body); }
  catch (e) {
    // 只有 GET 探测遇到 404 才说明接口还没上线；对已结束的交易做操作返回 404（trade_not_found）不算
    const how = tradeFailure(body === undefined ? 'GET' : 'POST', e.status);
    if (how === 'missing') { st.avail = false; render(); return null; }
    if (how === 'gone') {
      st.err = e.message || '这笔交易已经结束了';
      st.trade = null;
      // 重新对齐服务器上的当前会话（如果接口其实整个不存在，这一步会把 avail 置为 false）
      try { const r = await app.api(API); st.avail = true; if (r.trade && !['done', 'cancelled'].includes(r.trade.state)) st.trade = r.trade; }
      catch (e2) { if (tradeMissing(e2.status)) st.avail = false; }
      render();
      return null;
    }
    throw e;
  }
}
async function refresh() {
  try { const r = await call('', undefined); if (r) { st.avail = true; setTrade(r.trade || null); } }
  catch (e) { st.err = e.message; render(); }
}
function setTrade(t) {
  const prev = st.trade && tradeView(st.trade);
  st.trade = t && !['done', 'cancelled'].includes(t.state) ? t : null;
  const v = st.trade && tradeView(st.trade);
  // 新会话，或我的提案被服务器改过（合并 / 夹取）：草稿对齐服务器
  if (v && (!prev || prev.id !== v.id || JSON.stringify(prev.myOffer) !== JSON.stringify(v.myOffer))) st.draft = draftOf(v.myOffer);
  render();
}
const draftOf = (o) => ({ coin: o.coin || 0, items: Object.fromEntries((o.items || []).map((x) => [`${x.item}|${x.tier}`, x.n])) });

/** 世界流上的 `trade` 事件：{ trade, reason } */
export function onEvent(d) {
  const t = d?.trade; if (!t) return;
  st.avail = true;
  const v = tradeView(t);
  if (t.state === 'done') {
    const got = v?.result?.got;
    UI.toast(`🤝 交易成功${got ? `：收到 ${describe(got)}` : ''}`, 2600);
    Life.refreshMe?.();
    setTrade(null); return;
  }
  if (t.state === 'cancelled') { UI.toast(`🤝 ${esc(cancelText(t.reason || d.reason))}`, 2200); setTrade(null); return; }
  if (v?.invitedMe && !st.open) { st.open = true; UI.toast(`🤝 ${esc(v.other.name || '有人')}想和你交易`, 2600); }
  setTrade(t);
}

/** 货币名：生活数据包里的 world.coin（云溪镇是铜钱，新镜川是银币） */
const coinName = () => Life.world()?.spec?.world?.coin || '铜钱';
const items = () => Life.world()?.spec?.items || {};
const tiers = () => Life.world()?.spec?.tiers || [];
const itemName = (id, tier) => { const it = items()[id] || { name: id, emoji: '❔' }; const tn = tiers()[tier]?.name; return `${it.emoji}${tn ? `【${tn}】` : ''}${it.name}`; };
function describe(o) { const parts = (o.items || []).map((x) => `${itemName(x.item, x.tier)}×${x.n}`); if (o.coin) parts.push(`🪙${o.coin}`); return esc(parts.join('、') || '（什么也没有）'); }
function nearby() {
  const meV = (app.snap?.avatars || []).find((v) => v.id === app.perms?.avatar);
  if (!meV) return [];
  return (app.snap.avatars || []).filter((v) => v.id !== meV.id && (v.region || 'town') === (meV.region || 'town') && Math.hypot(v.x - meV.x, v.y - meV.y) <= TRADE_RANGE);
}

function render() {
  const el = $('#trade-panel');
  if (!el) return;
  el.hidden = !st.open;
  $('#life-trade')?.classList.toggle('on', st.open);
  $('#life-trade')?.classList.toggle('live', Boolean(st.trade));
  if (!st.open) return;
  const v = st.trade && tradeView(st.trade);
  let body;
  if (st.avail === false) body = '<p class="lp-empty">当面交易还在准备中，等镇上开张就能用了。</p>';
  else if (st.avail == null) body = '<p class="lp-empty">正在问问交易摊开没开……</p>';
  else if (!v) {
    const list = nearby();
    body = `<p class="lp-stats">走到另一位${esc(app.life?.player || '渡客')}身边（${TRADE_RANGE} 格内）再发起交易。确认之前不会扣东西。</p>${list.length ? `<ul>${list.map((p) => `<li><span>👣 ${esc(p.name)}</span><button class="mini go" data-invite="${esc(p.id)}">邀请交易</button></li>`).join('')}</ul>` : '<p class="lp-empty">身边没有别的玩家。</p>'}`;
  } else if (v.state === 'invited') {
    body = v.invitedMe
      ? `<p>👣 <b>${esc(v.other.name)}</b> 想和你当面交易。</p><div class="tr-act"><button class="mini go" data-act="accept">接受</button><button class="mini" data-act="decline">拒绝</button></div>`
      : `<p>已经邀请 <b>${esc(v.other.name)}</b>，等对方接受……</p><div class="tr-act"><button class="mini" data-act="cancel">取消</button></div>`;
  } else {
    const bag = Life.me()?.bag || [];
    const rows = bag.map((s) => { const k = `${s.item}|${s.tier}`, n = st.draft.items[k] || 0; return `<li><span>${esc(itemName(s.item, s.tier))} <small>×${s.n}</small></span><span class="tr-n"><button class="mini" data-dec="${esc(k)}">−</button><b>${n}</b><button class="mini" data-inc="${esc(k)}" data-max="${s.n}">＋</button><button class="mini" data-all="${esc(k)}" data-max="${s.n}">全给</button></span></li>`; }).join('');
    const locked = v.state === 'locked';
    body = `<div class="tr-cols"><div><h4>对方 · ${esc(v.other.name)} ${v.theirReady ? '<em class="ok">✔ 已确认</em>' : ''}</h4><p>${describe(v.theirOffer)}</p></div>
      <div><h4>我给出 ${v.myReady ? '<em class="ok">✔ 已确认</em>' : ''}</h4><p>${describe(v.myOffer)}</p></div></div>
      <h4>从行囊里挑 <small>🪙 现有 ${Life.me()?.coin ?? 0}</small></h4>
      <label class="tr-coin">${esc(coinName())} <input id="tr-coin" type="number" min="0" max="${Life.me()?.coin ?? 0}" value="${st.draft.coin}"></label>
      ${rows ? `<ul class="tr-bag">${rows}</ul>` : '<p class="lp-empty">行囊空空的。</p>'}
      <div class="tr-act"><button class="mini" data-act="offer" ${locked ? 'disabled' : ''}>更新提案</button>
      <button class="mini go" data-act="ready" ${locked ? 'disabled' : ''}>${v.myReady ? '取消确认' : '确认交易'}</button>
      <button class="mini" data-act="cancel" ${locked ? 'disabled' : ''}>取消交易</button></div>
      <small class="muted">${locked ? '双方都确认了，正在交换……' : '任一方改了提案，双方都要重新确认。'}</small>`;
  }
  el.innerHTML = `<button class="lp-x" data-close="1" aria-label="关闭">✕</button><h3>🤝 当面交易</h3>${st.err ? `<p class="tr-err">⚠️ ${esc(st.err)}</p>` : ''}${body}`;
}

async function click(e) {
  const b = e.target.closest('button');
  if (!b || st.busy) return;
  if (b.dataset.close) return toggle(false);
  const k = b.dataset.inc || b.dataset.dec || b.dataset.all;
  if (k) {
    const max = Number(b.dataset.max) || 0, cur = st.draft.items[k] || 0;
    st.draft.items[k] = b.dataset.all ? max : Math.max(0, Math.min(max || cur, cur + (b.dataset.inc ? 1 : -1)));
    return render();
  }
  const v = st.trade && tradeView(st.trade);
  st.busy = true; st.err = '';
  try {
    let r = null;
    if (b.dataset.invite) r = await call('/invite', { to: b.dataset.invite });
    else if (v && b.dataset.act === 'offer') r = await call('/offer', offerBody(v.id, st.draft, Life.me()?.bag));
    else if (v && b.dataset.act === 'ready') r = await call('/ready', { tradeId: v.id, ready: !v.myReady });
    else if (v && ['accept', 'decline', 'cancel'].includes(b.dataset.act)) r = await call(`/${b.dataset.act}`, { tradeId: v.id });
    if (r) { st.avail = true; if (r.me) Life.applyMe?.(r.me); if ('trade' in r) setTrade(r.trade); }
  } catch (err) { st.err = err.message; }
  finally { st.busy = false; render(); }
}
