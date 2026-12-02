// 账本与分层预算（多世界设计 §7.4）
//
//   LLM_DAILY_TOKENS（全局）
//    ├─ 常驻世界（PINNED_WORLDS）与官方世界：只受全局预算约束
//    └─ 其他世界：管理员设的 quota.dailyWorldTokens，没设时 WORLD_DAILY_TOKENS
//
// 某个世界当日额度用到 80% 先停 P2（导演、编年），用完把 P1 退回规则驱动（调用失败，走现有兜底），
// P0 仍然可用但只多给 20%。管理员可以对单个世界「暂停 AI」。
// usage 表的 billing 列保留（旧数据里有 own 行），新的用量都记 server。
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { localDayKey } from '../llm.ts';
import { get as setting } from '../settings/index.ts';
import type { Job, LlmClass } from '../types/scheduler.ts';

/** 一个世界当天的用量：合计与各级别 */
export type Usage = { total: number } & Record<LlmClass, number>;
const emptyUsage = (): Usage => ({ total: 0, P0: 0, P1: 0, P2: 0 });

/** 预算判断需要的世界登记项字段（worlds/registry.ts） */
export interface BudgetWorld {
  id: string;
  official?: boolean;
  ownerId?: string | null;
  status?: string;
  quota?: { dailyWorldTokens?: number };
  settings?: { aiPaused?: boolean };
}

type BudgetJob = Job;

export class Ledger {
  db: DatabaseSync;
  now: () => Date;
  day = '';
  /** 当天：世界 → 用量 */
  byWorld = new Map<string, Usage>();
  upsert: StatementSync;

  /** @param db accounts.db（usage 表） */
  constructor(db: DatabaseSync, { now = () => new Date() }: { now?: () => Date } = {}) {
    this.db = db;
    this.now = now;
    this.upsert = db.prepare(`INSERT INTO usage (day, world_id, user_id, class, billing, tokens, calls) VALUES (?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT (day, world_id, user_id, class, billing) DO UPDATE SET tokens = tokens + excluded.tokens, calls = calls + 1`);
    this.roll();
  }

  /** 换日：从数据库读回当天的累计（重启不清零） */
  roll(): void {
    const d = localDayKey(this.now());
    if (d === this.day) return;
    this.day = d;
    this.byWorld.clear();
    const rows = this.db.prepare("SELECT world_id, class, SUM(tokens) AS t FROM usage WHERE day = ? AND billing = 'server' GROUP BY world_id, class").all(d) as Array<{ world_id: string; class: LlmClass; t: number }>;
    for (const r of rows) this.bump(r.world_id, r.class, r.t);
  }

  bump(worldId: string, cls: LlmClass, tokens: number): void {
    const w = this.byWorld.get(worldId) || emptyUsage();
    w.total += tokens;
    if (Object.hasOwn(w, cls)) w[cls] += tokens; // 旧数据里的 P3 / P4（创世、进化）只计入合计
    this.byWorld.set(worldId, w);
  }

  add({ worldId, userId, cls, tokens }: { worldId?: string | null; userId?: string | null; cls: LlmClass; tokens: number }): void {
    this.roll();
    const w = worldId || '-';
    this.bump(w, cls, tokens);
    try { this.upsert.run(this.day, w, userId || '', cls, 'server', Math.round(tokens)); } catch (e) { console.warn('[ledger] 写入失败：', (e as Error).message); }
  }

  /** 当天的用量 */
  world(worldId: string): Usage { this.roll(); return this.byWorld.get(worldId) || emptyUsage(); }

  /** 当天用量排行 */
  ranking(): Array<Usage & { id: string }> { this.roll(); return [...this.byWorld.entries()].map(([id, u]) => ({ id, ...u })).sort((a, b) => b.total - a.total); }

}

export const LEVELS = ['normal', 'quiet', 'rules', 'exhausted'] as const;
/** 降级档位；paused 是管理员暂停了这个世界的 AI */
export type Level = (typeof LEVELS)[number] | 'paused';
export const LEVEL_NAMES: Record<Level, string> = { normal: '正常', quiet: '停了导演与编年', rules: '居民改用规则驱动', exhausted: '今日额度用完', paused: 'AI 已暂停' };

export interface BudgetPolicyOptions {
  ledger: Ledger;
  /** 世界登记项 */
  world: (id: string) => BudgetWorld | null | undefined;
}

export function budgetPolicy({ ledger, world }: BudgetPolicyOptions) {
  const pinned = () => new Set(setting('PINNED_WORLDS'));

  /** 一个世界的日额度：管理员设过的优先；常驻 / 官方世界没设时返回 Infinity（只受全局约束） */
  function worldLimit(w: BudgetWorld | null | undefined): number {
    if (!w) return Infinity;
    if (w.quota?.dailyWorldTokens != null) return w.quota.dailyWorldTokens;
    if (w.official || pinned().has(w.id)) return Infinity;
    return setting('WORLD_DAILY_TOKENS');
  }

  /** 当前降级档位 */
  function level(worldId: string): Level {
    const w = world(worldId);
    if (w?.settings?.aiPaused) return 'paused';
    const lim = worldLimit(w);
    if (!Number.isFinite(lim)) return 'normal';
    const spent = ledger.world(worldId).total;
    const ratio = lim > 0 ? spent / lim : Infinity;
    if (ratio >= 1.2) return 'exhausted';
    if (ratio >= 1) return 'rules';
    if (ratio >= 0.8) return 'quiet';
    return 'normal';
  }

  /** 调度器出队前的检查：true 或拒绝理由 */
  function allow(job: BudgetJob): true | string {
    const w = job.worldId && job.worldId !== '-' ? world(job.worldId) : null;
    if (w?.settings?.aiPaused) return '管理员暂停了这个世界的 AI';
    const lv = level(job.worldId);
    if (lv === 'exhausted') return '这个世界今天的 AI 额度用完了';
    if (lv === 'rules' && job.cls !== 'P0') return '这个世界今天的 AI 额度用完了，居民改用规则驱动';
    if (lv === 'quiet' && job.cls === 'P2') return '这个世界今天的额度快用完了，暂停导演与编年';
    return true;
  }

  return { allow, level, worldLimit };
}
