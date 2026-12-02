// ⚖️ 决策队列：建设提案、剧情抉择等需要管理员拍板的事；管理员在终审窗口内没有处理的，由 🤖 AI 裁决官在硬性规则之内决定
import { $, $$, app, esc, fmtLeft, fmtTime, openModal, toast, ui } from './core.js';

let pending = null;
export function onDecisions() {
  if (!ui.decOpen || pending) return;
  pending = setTimeout(() => { pending = null; if (ui.decOpen) renderDecisions(); }, 600);
}

const D_KIND = { proposal: '🛠 建设提案', vote: '🗳️ 剧情抉择', plugin: '🧩 插件上线', retire: '📦 插件退役' };
const D_BY = { admin: '管理员', ai: '🤖 AI 裁决官', rule: '🤖 硬规则', fallback: '🤖 兜底规则', majority: '多数决定' };

export function decisionsModal() {
  openModal(`<h2>⚖️ 决策队列</h2>
    <div class="sub">管理员终审窗口：小改 6 小时、大改 24 小时（真实时间）；超时后由 AI 裁决官决定。硬规则：访客明确反对不能采纳、没把握时延期一次。</div>
    <div id="dec-body" class="story-body"><div class="empty">正在读取……</div></div>`, 'story-wrap').style.width = 'min(780px, 94vw)';
  ui.decOpen = true;
  renderDecisions();
}

function decisionLine(d) {
  const r = d.result;
  const wait = d.status === 'waiting' ? (d.untilMs ? `${fmtLeft(d.untilMs)}后由 🤖 AI 裁决官决定` : d.untilT != null ? `游戏时间 ${fmtTime(d.untilT)} 后由 🤖 AI 裁决官决定` : '') : d.status === 'arbitrating' ? '🤖 AI 裁决官正在决定…' : '';
  return `${wait ? `<div class="quota">⏳ ${wait}${d.deferred ? '（已延期一次）' : ''}</div>` : ''}
    ${r ? `<div class="pcanon">${D_BY[r.by] || esc(r.by)}：${r.option ? `选择 ${esc(r.option)}` : r.decision === 'adopt' ? '采纳' : '驳回'}${r.confidence != null ? `（信心 ${Math.round(r.confidence * 100)}%）` : ''}${r.reasons?.length ? ` —— ${r.reasons.map(esc).join('；')}` : ''}</div>` : ''}
    ${d.outcome ? `<div class="quota">后来：${d.outcome === 'undone' ? '被管理员撤销' : '被回滚'}</div>` : ''}`;
}

async function renderDecisions() {
  const body = $('#dec-body');
  if (!body) { ui.decOpen = false; return; }
  let html = '';
  try {
    const d = await app.api('/api/decisions');
    const cal = d.calibration || { n: 0, rate: 0 };
    html = `<div class="dec">🤖 最近 ${cal.n} 次 AI 采纳中被回滚 ${Math.round(cal.rate * 100)}%${cal.strict ? ' —— <b>已自动收紧</b>：高风险项只能等管理员' : ''}</div>` +
      ((d.items || []).map((x) => `<div class="prop ${x.status === 'decided' ? (x.result?.decision === 'adopt' ? 'ok' : 'no') : 'wait'}">
        <div class="phead"><b>${esc(x.title)}</b><span class="badge">${D_KIND[x.kind] || x.kind} · ${{ low: '低风险', medium: '中风险', high: '高风险' }[x.risk] || ''}</span><span class="pst">${{ waiting: '⏳ 等待终审', arbitrating: '🤖 裁决中', decided: '已决定', cancelled: '已在别处处理' }[x.status] || ''}</span></div>
        ${x.summary ? `<div class="pmot">${esc(x.summary)}</div>` : ''}
        ${decisionLine(x)}
        <div class="pact">${d.admin && x.status === 'waiting' && x.kind !== 'vote' ? `<button class="mini adm" data-dd="${x.id}" data-ok="1">✅ 采纳</button><button class="mini adm" data-dd="${x.id}" data-ok="0">✖ 驳回</button>` : ''}${x.canUndo ? `<button class="mini adm" data-undo="${x.id}">↩️ 撤销这个裁决</button>` : ''}</div>
      </div>`).join('') || '<div class="empty">目前没有需要拍板的事。</div>');
  } catch (err) { html = `<div class="empty">⚠️ ${esc(err.message)}</div>`; }
  if (!$('#dec-body')) return;
  body.innerHTML = html;
  $$('[data-dd]', body).forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(b.dataset.ok === '1' ? '采纳？' : '驳回？')) return;
    try { await app.api('/api/decisions/decide', { id: b.dataset.dd, adopt: b.dataset.ok === '1' }); renderDecisions(); } catch (e) { toast(`⚠️ ${esc(e.message)}`); }
  }));
  $$('[data-undo]', body).forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('撤销这个裁决？已经落地的内容会被回滚。')) return;
    try { await app.api('/api/decisions/undo', { id: b.dataset.undo }); renderDecisions(); } catch (e) { toast(`⚠️ ${esc(e.message)}`); }
  }));
}
