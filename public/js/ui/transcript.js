// 纸面对白：游戏对话框与检视面板「交谈」共用。一句一行、说话的人写在前面，像读剧本，而不是聊天气泡。
// 纯函数（不碰 DOM），方便在 Node 里测试。
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * 一句对白。c = { from: 'user' | 其他, text }；who = 居民名（玩家记作「你」）。
 * text 可以传入截短后的文本（逐字出现），这里只负责排版。
 */
export function lineHTML(c, who, text = c.text) {
  const mine = c.from === 'user';
  const name = mine ? '你' : who;
  return `<div class="msg ${mine ? 'user' : 'agent'}"><b>${esc(name)}</b><span>${esc(text)}</span></div>`;
}

/** 旁白：开场提示、思考中、出错 */
export const noteHTML = (html, cls = 'sys') => `<div class="msg ${cls}">${html}</div>`;
