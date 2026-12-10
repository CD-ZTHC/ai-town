// 「📜 故事」阅读器：这个世界的史诗（小说），书名跟着世界走。
// 首页：继续阅读（记在本机）、最新一章、从头读；目录按卷折叠；章节页有上一章 / 下一章。
import { $, $$, app, esc, openModal, toast } from './core.js';

const KEY = () => `town-novel:${location.pathname}`;
const ui = { shelf: null };

function saved() {
  try { const v = JSON.parse(app.storage.get(KEY()) || 'null'); return v && Number.isInteger(v.part) && Number.isInteger(v.n) ? v : null; } catch { return null; }
}
const remember = (part, n, title) => app.storage.set(KEY(), JSON.stringify({ part, n, title }));
const wan = (n) => (n >= 10000 ? `${(n / 10000).toFixed(1)} 万` : `${n}`);

/** 打开阅读器；at = { part, n } 时直接打开那一章 */
export async function novelModal(at) {
  const card = openModal('<div class="novel"><div class="nv-body" id="nv-body"><div class="empty">翻开书……</div></div></div>', 'novel-wrap');
  const body = $('#nv-body', card);
  if (at) return chapter(body, at.part, at.n);
  return home(body);
}

async function load() {
  ui.shelf = await app.api('/api/epic/shelf');
  return ui.shelf;
}

async function home(body) {
  let d;
  try { d = await load(); } catch (e) { body.innerHTML = `<div class="empty">⚠️ ${esc(e.message)}</div>`; return; }
  if (!body.isConnected) return;
  const s = saved();
  const resume = s && d.volumes.some((v) => v.part === s.part && v.chapters.some((c) => c[0] === s.n)) ? s : null;
  const multi = d.parts.length > 1;
  const lastVol = d.volumes.at(-1);
  const toc = d.volumes.map((v) => {
    const head = `${multi ? `第${v.part}部 · ` : ''}${esc(v.title)}`;
    return `<details class="nv-vol" ${v === lastVol ? 'open' : ''}><summary><b>${head}</b><small>${v.chapters.length} 章</small></summary>
      ${v.summary ? `<p class="nv-vsum">${esc(v.summary)}</p>` : ''}
      <ol>${v.chapters.map(([n, title, words]) => `<li><button data-go="${v.part}:${n}" class="${resume && resume.part === v.part && resume.n === n ? 'here' : ''}"><span>第${n}章</span> ${esc(title)}<small>${wan(words)}字</small></button></li>`).join('')}</ol></details>`;
  }).join('');
  body.innerHTML = `<header class="nv-cover">
      <div class="nv-kicker">📜 故事 · ${esc(d.world)}</div>
      <h1>《${esc(d.title)}》</h1>
      <div class="nv-meta">${d.count ? `已写 ${d.count} 章 · 约 ${wan(d.words)} 字` : '还没有开篇'}${d.volume ? ` · 正在写第${d.volume.k}卷「${esc(d.volume.title)}」` : ''}${d.writing ? ' · ✍️ 作者正在写下一章' : ''}${d.enabled ? '' : ' · 这个世界停写了'}</div>
      ${d.count ? `<div class="nv-acts">
        ${resume ? `<button class="primary" data-go="${resume.part}:${resume.n}">继续阅读 · 第${resume.n}章</button>` : ''}
        <button class="${resume ? '' : 'primary'}" data-go="${d.latest.part}:${d.latest.n}">最新一章 · 第${d.latest.n}章 ${esc(d.latest.title)}</button>
        <button data-go="${d.first.part}:${d.first.n}">从头读</button>
        <a class="nv-dl" href="api/epic.md" download>⬇️ 下载全书</a></div>` : ''}
      ${d.manager && !d.writing ? '<button class="mini adm" id="nv-write">现在写一章</button>' : ''}
    </header>
    ${d.count ? `<section class="nv-toc"><h3>目录</h3>${toc}</section>`
    : `<div class="nv-empty"><p>镇上的日子才刚开始。</p><p>等这里发生了足够多的事，作者会写下第一章——居民的心事、渡客的经历，都会写进去。</p></div>`}`;
  bind(body);
  const w = $('#nv-write', body);
  if (w) w.onclick = async () => {
    w.disabled = true;
    try { await app.api('/api/epic/write', {}); toast('✍️ 作者开始写下一章了，写好会出现在目录里', 6000); } catch (e) { toast(`⚠️ ${esc(e.message)}`); w.disabled = false; }
  };
}

async function chapter(body, part, n) {
  let c;
  try { c = await app.api(`/api/epic/${part}/${n}`); } catch (e) { body.innerHTML = `<div class="empty">⚠️ ${esc(e.message)}</div><div class="nv-nav"><button data-home>← 目录</button></div>`; bind(body); return; }
  if (!body.isConnected) return;
  remember(c.part, c.n, c.title);
  const title = ui.shelf?.title || '';
  const nav = `<nav class="nv-nav"><button data-home>← 目录</button>
    <span class="nv-where">${title ? `《${esc(title)}》` : ''}</span>
    ${c.prev ? `<button data-go="${c.prev.part}:${c.prev.n}">‹ 上一章</button>` : '<button disabled>‹ 上一章</button>'}
    ${c.next ? `<button data-go="${c.next.part}:${c.next.n}">下一章 ›</button>` : '<button disabled>下一章 ›</button>'}</nav>`;
  body.innerHTML = `${nav}<article class="nv-read">
      <div class="nv-vt">${c.part > 1 ? `第${c.part}部${c.partTitle ? ` ${esc(c.partTitle)}` : ''} · ` : ''}${esc(c.volumeTitle)}</div>
      <h2>第${c.n}章　${esc(c.title)}${c.ending ? `<small>（大结局 · ${esc(c.ending.title)}）</small>` : ''}</h2>
      ${String(c.body).split(/\n+/).filter((x) => x.trim()).map((p) => `<p>${esc(p.trim())}</p>`).join('')}
      <div class="nv-end">${c.next ? '' : '— 最新一章，未完待续 —'}</div>
    </article>${nav.replace('nv-nav', 'nv-nav bottom')}`;
  body.scrollTop = 0;
  body.closest('.modal-card')?.scrollTo?.(0, 0);
  bind(body);
}

function bind(body) {
  $$('[data-go]', body).forEach((b) => b.addEventListener('click', () => { const [p, k] = b.dataset.go.split(':').map(Number); chapter(body, p, k); }));
  $$('[data-home]', body).forEach((b) => b.addEventListener('click', () => home(body)));
}
