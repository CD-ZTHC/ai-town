// 调度级别（多世界设计 §7.2）：调用点只声明「做什么」（label），这张表是调度策略的唯一出处。
// 调整优先级不需要改动任何调用点。
//   P0 交互：有人在等         P1 心跳：世界「活着」所必需
//   P2 叙事：可以晚一点
import type { LlmClass } from '../types/scheduler.ts';

export const CLASSES: readonly LlmClass[] = ['P0', 'P1', 'P2'];
export const CLASS_NAMES: Record<LlmClass, string> = { P0: '交互', P1: '心跳', P2: '叙事' };

const TABLE: Record<string, LlmClass> = {
  与旅人交谈: 'P0', 与路人交谈: 'P0', 心声: 'P0', 内容审核: 'P0', 昵称审核: 'P0', // 注册、改昵称时用户在等结果
  规划一天: 'P1', 对话: 'P1', 内心独白: 'P1', 重新规划: 'P1',
  // 演出旁白要跟着画面出（8 秒超时，晚了就没用），排在心跳；区域推演是冷区域醒来时补的故事，每天有上限，晚一点无妨
  演出旁白: 'P1', 区域推演: 'P2',
  叙事导演: 'P2', 人员流动: 'P2', 多人场景: 'P2', 反思: 'P2', 写日记: 'P2', 记忆整理: 'P2', 群体心智: 'P2', 群众心智: 'P2',
  世界架构师: 'P2', 设定考据: 'P2', 'AI 裁决官': 'P2',
  // 世界史诗与大纲（docs/design/epic-outline.md）：续写与维护可以晚一点；管理者发起的修改、评审、分级适配有人在等
  撰写史诗: 'P2', 史诗分卷: 'P2', 大纲维护: 'P2', 大纲修改: 'P0', 生成大纲: 'P0', 设定评审: 'P0', 分级适配: 'P0',
  // 战斗（sim/combat-mind.ts）：居民的战术与台词可以晚一点；生活世界里不调用（只用兜底规则）
  战斗战术: 'P2', 战斗台词: 'P2',
};

const PREFIX: Array<[string, LlmClass]> = [['插件：', 'P2']];

/** label → 调度级别；未登记的 label 按叙事（P2）处理 */
export function classOf(label: unknown): LlmClass {
  const l = String(label || '');
  if (Object.hasOwn(TABLE, l)) return TABLE[l];
  for (const [p, c] of PREFIX) if (l.startsWith(p)) return c;
  return 'P2';
}
