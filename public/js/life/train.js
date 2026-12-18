// 技能修炼条件文案（纯函数，前端测与技能面板共用）
/** 修炼条件事件 → 说法 */
export const TRAIN_TEXT = {
  use: '使出来', hit: '打中影子', block: '挡住攻击', counter: '反击成功',
  break: '砸破防御', drive: '驱散影子', down: '被打倒',
};

/**
 * 一条修炼条件的进度文案：未做满时写「还差 N 次」（Mabinogi 式成长可视化）。
 * @param {string} key 事件名
 * @param {number} done 本段已做次数
 * @param {number} need 本段上限
 */
export function trainCondLabel(key, done, need) {
  const name = TRAIN_TEXT[key] || key;
  const d = Math.max(0, Number(done) || 0);
  const n = Math.max(0, Number(need) || 0);
  if (n <= 0) return name;
  if (d >= n) return `${name} ${n}/${n}`;
  return `${name} ${d}/${n} · 还差 ${n - d} 次`;
}
