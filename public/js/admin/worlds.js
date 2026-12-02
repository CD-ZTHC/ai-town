// 管理面板 · 世界：列表（启用 / 常驻、状态、观众、磁盘占用）、每日 token 额度、世界设置、卸载；官方世界的公开 / 不公开 / 暂停。
// 启用哪些世界包、哪些常驻：在「设置 → 世界」里改 WORLDS_ENABLED、PINNED_WORLDS（启用要重启生效）
import { api, esc, $, $$, toast, fmtBytes } from '../site/api.js';
import { worldSettingsDialog } from '../site/world-settings.js';

const STATUS = { drafting: '草稿', preview: '预览', failed: '失败', public: '公开', paused: '暂停', unlisted: '不公开', suspended: '已下架', archived: '已归档' };
const PILL = { public: 'good', suspended: 'bad', unlisted: 'warn', failed: 'bad', paused: 'warn' };

async function render(el, ctx) {
  const r = await api('api/admin/worlds');
  el.innerHTML = `<div class="muted small" style="margin-bottom:10px">运行中 ${r.running} / ${r.max} · 启用：${esc(r.enabled.join('、') || '无')} · 常驻：${esc(r.pinned.join('、') || '无')}（在「设置 → 世界」里修改 WORLDS_ENABLED、PINNED_WORLDS）</div>
    <div class="card"><table><tr><th>世界</th><th>状态</th><th>运行</th><th>磁盘</th><th>每日额度</th><th></th></tr>
    ${r.list.map((w) => {
      const parts = Object.entries(w.disk || {}).filter(([k, v]) => k !== 'total' && v > 0).map(([k, v]) => `${k} ${fmtBytes(v)}`).join(' · ');
      return `<tr class="${w.enabled ? '' : 'muted'}">
        <td><a href="../w/${esc(w.id)}/" target="_blank">${esc(w.title)}</a>${w.official ? ' <span class="pill good">官方</span>' : ''}${w.enabled ? '' : ' <span class="pill">未启用</span>'}${w.pinned ? ' <span class="pill">常驻</span>' : ''}<div class="muted small">${esc(w.id)}</div></td>
        <td><span class="pill ${PILL[w.status] || ''}">${STATUS[w.status] || esc(w.status)}</span>${w.statusReason ? `<div class="small muted">${esc(w.statusReason)}</div>` : ''}
          ${w.official && ['public', 'unlisted', 'paused'].includes(w.status) ? `<div><select class="small" data-status="${esc(w.id)}">${['public', 'unlisted', 'paused'].map((k) => `<option value="${k}" ${w.status === k ? 'selected' : ''}>${STATUS[k]}</option>`).join('')}</select></div>` : ''}</td>
        <td class="small">${w.runtime ? `🟢 ${w.runtime.viewers} 人${w.runtime.idle ? ' · 休眠' : ''}` : '—'}</td>
        <td class="small">${fmtBytes(w.diskBytes)}<div class="muted">${esc(parts)}</div></td>
        <td class="small"><input data-tok="${esc(w.id)}" type="number" min="0" style="width:90px" value="${w.quota?.dailyWorldTokens ?? ''}" placeholder="${w.pinned || w.official ? '不限' : '默认'}"> <button class="small" data-quota="${esc(w.id)}">保存</button></td>
        <td><div class="row" style="gap:4px"><button class="small" data-settings="${esc(w.id)}">设置</button>
          ${w.runtime && !w.pinned ? `<button class="small" data-unload="${esc(w.id)}">卸载</button>` : ''}
          ${!w.official && ['public', 'unlisted', 'paused'].includes(w.status) ? `<button class="small danger" data-suspend="${esc(w.id)}">下架</button>` : ''}
          ${!w.official && (w.status === 'suspended' || w.status === 'unlisted') ? `<button class="small" data-restore="${esc(w.id)}">恢复</button>` : ''}</div></td>
      </tr>`;
    }).join('')}</table></div>`;
  const on = (attr, fn) => { for (const b of $$(`[data-${attr}]`, el)) b.onclick = async () => { try { await fn(b.dataset[attr]); ctx.reload(); } catch (e) { toast(`⚠️ ${esc(e.message)}`); } }; };
  on('unload', (id) => api(`api/admin/worlds/${id}/unload`, {}));
  on('quota', (id) => {
    const t = $(`[data-tok="${id}"]`, el).value;
    return api(`api/admin/worlds/${id}/quota`, { dailyWorldTokens: t === '' ? null : Number(t) }).then(() => toast('✅ 已保存'));
  });
  on('suspend', async (id) => { const reason = prompt('下架原因：'); if (reason) await api(`api/admin/worlds/${id}/suspend`, { reason }); });
  on('restore', (id) => api(`api/admin/worlds/${id}/restore`, {}));
  for (const b of $$('[data-settings]', el)) b.onclick = () => worldSettingsDialog(r.list.find((w) => w.id === b.dataset.settings), { admin: true, onSaved: ctx.reload });
  for (const s of $$('[data-status]', el)) {
    s.onchange = async () => {
      try { await api(`api/admin/worlds/${s.dataset.status}/status`, { status: s.value }); toast('✅ 已切换'); } catch (e) { toast(`⚠️ ${esc(e.message)}`); }
      ctx.reload();
    };
  }
}

export const page = { id: 'worlds', title: '🌍 世界', render };
