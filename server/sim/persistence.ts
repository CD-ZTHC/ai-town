// 存档：保存、每小时快照、读档
// 以 Town 的方法形式挂载（见 sim.js 末尾的 mixin），方法里的 this 就是 Town。
// 存档在 <数据目录>/world.db（重构方案 P5）：每 20 秒只写变化的部分。
import fs from 'node:fs';
import path from 'node:path';
import * as llm from '../llm.ts';
import { fmtStamp } from '../memory.ts';
import { findAbility } from '../kernel/abilities.ts';
import { OpJournal } from '../kernel/ops.ts';
import { freshDark } from '../story/threats.ts';
import type { Town } from '../sim.ts';
import type { CurEntry, LiveAgent, ScheduleEntry } from '../types/agent.ts';
import type { Act, ActArgs, Convo, Fight, SaveData, ThreatInstance } from '../types/town.ts';
import type { Persona } from '../types/spec.ts';
import type { Cell } from '../types/map.ts';
import type { Pos } from '../kernel/effects.ts';
import type { ModelJSON } from '../llm.ts';
import { DB_FILE, WorldStore } from '../storage/world-store.ts';
import { loadState, saveState } from './state.ts';
import { backupSave, readSnapshotFile, restoreSnapshotFile } from '../storage/save-io.ts';
import { SNAP_RE, sortSnapshots } from '../storage/snapshot-name.ts';
import { get as setting } from '../settings/index.ts';
import { capDiary } from './util.ts';

const SAVE_VERSION = 2;

export class Persistence {
  /** 打开存档数据库（第一次用到时）；数据库损坏时改名留存，换一个新的 */
  worldStore(this: Town): WorldStore {
    if (this.store) return this.store;
    try {
      this.store = new WorldStore(this.dataDir);
    } catch (e) {
      const bad = `world-corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
      console.warn(`[save] 存档数据库打不开，改名为 ${bad} 后重新开始：`, (e as Error).message);
      fs.renameSync(path.join(this.dataDir, DB_FILE), path.join(this.dataDir, bad));
      for (const x of ['-wal', '-shm']) fs.rmSync(path.join(this.dataDir, DB_FILE + x), { force: true });
      this.store = new WorldStore(this.dataDir);
    }
    return this.store;
  }

  readSave(this: Town) {
    if (fs.existsSync(path.join(this.dataDir, DB_FILE))) {
      try {
        const d = this.worldStore().readAll();
        if (d) return d;
      } catch (e) {
        console.warn('[save] 存档损坏，重新开始：', (e as Error).message);
        return null;
      }
    }
    return null;
  }

  save(this: Town) {
    if (this.stopped) return;
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      this.worldStore().write(this.saveData());
      this.snapshotHourly();
    } catch (e) {
      console.warn('[save] 失败：', (e as Error).message);
    }
  }

  /** 要存盘的全部内容（结构即 SaveV2） */
  saveData(this: Town) {
    // 临时字段在运行时对象里（sim/runtime.ts），居民对象上只是不可枚举的访问器：展开时自然不包含
    const agents = [...this.agents, ...this.away].map((a) => ({ ...a }));
    // 世界状态按 sim/state.ts 的表写；居民、用量、当日令牌、随机数状态另外算
    const data = { v: SAVE_VERSION, worldId: this.worldId, packHash: this.packHash, ...saveState(this), agents,
      usage: this.usage ? { days: this.usage.days } : undefined, llmDay: { key: llm.stats.dayKey, tokens: llm.stats.dayTokens }, rng: { seed: this.rng.seed, state: this.rng.state } };
    return data;
  }

  /**
   * 每个游戏小时保留一份快照（<数据目录>/snapshots/dNNN-HH.db.gz），供「时光回溯」使用。
   * 数据库先 VACUUM INTO 复制一份（同步、很快），再流式压缩（不阻塞主循环）；上一份还没写完时跳过这一次。
   */
  snapshotHourly(this: Town) {
    if (this.snapWriting) return;
    const hour = Math.floor(this.t / 60);
    if (this.lastSnapHour === hour) return;
    this.lastSnapHour = hour;
    const dir = path.join(this.dataDir, 'snapshots');
    fs.mkdirSync(dir, { recursive: true });
    const base = `d${String(this.day).padStart(3, '0')}-${String(Math.floor(this.minute / 60)).padStart(2, '0')}`;
    const file = path.join(dir, `${base}.db.gz`);
    this.snapWriting = this.worldStore().snapshotTo(file).then(() => {
      const files = sortSnapshots(fs.readdirSync(dir).filter((f) => SNAP_RE.test(f)));
      for (const f of files.slice(0, Math.max(0, files.length - setting('SNAPSHOT_KEEP')))) fs.rmSync(path.join(dir, f), { force: true });
    }).catch((e) => console.warn('[save] 快照失败：', (e as Error).message)).finally(() => { this.snapWriting = null; });
  }

  load(this: Town, d: SaveData) {
    if (!d) return;
    try {
      // 世界状态按 sim/state.ts 的表读（缺失的用初值，结构不对的告警后用初值）
      loadState(this, d);
      this.nextWeatherT = this.t + 60;
      this.usage = { days: d.usage?.days || {}, mark: null }; // 进程内计数重启后归零，重新开始标记
      if (this.story) this.story.lastHour = -1;
      // 随机数回到存档时的状态（构造小镇时补默认值也会取随机数）；指定了种子（回放、测试）时以种子为准
      if (this.opts?.seed == null && Number.isInteger(d.rng?.state) && d.rng.seed === this.rng.seed) this.rng.restore(d.rng.state);
      // 恢复当日令牌用量，避免重启后预算被重置
      if (d.llmDay?.key === llm.localDayKey()) { llm.stats.dayKey = d.llmDay.key; llm.stats.dayTokens = Math.max(llm.stats.dayTokens, d.llmDay.tokens || 0); }
      const personas = Object.fromEntries(this.spec.personas.map((p) => [p.id, p]));
      for (const saved of d.agents || []) {
        const a = this.byId[saved.id];
        if (!a) continue;
        const p = personas[saved.id];
        // 基础人设以世界规格为准；经历带来的变化记录在 growth 里，不会被覆盖
        Object.assign(a, saved, { look: p.look, persona: p.persona, role: p.role, home: p.home, work: p.work });
        a.cooldowns ||= {};
        a.abilities = a.abilities.filter((id) => findAbility(this.spec, id));
        a.visitorChats ||= {};
        if (Array.isArray(a.diary)) capDiary(a.diary); else a.diary = [];
        delete a.visitorChat;
        Object.assign(a, { chatBusy: false, path: [], dest: null, curKey: null, thinking: 0, thinkingLabel: '', convoId: null, bubble: null, reflecting: false });
        if (a.status === 'walking' || a.status === 'chatting') { a.status = 'idle'; a.locId = null; a.x = Math.round(a.x); a.y = Math.round(a.y); }
      }
      console.log(`[save] 已读取存档：${fmtStamp(this.t)}`);
    } catch (e) {
      console.warn('[save] 存档损坏，重新开始：', (e as Error).message);
    }
  }
}

// ---------- 时光回溯（设计文档 4.3）----------
// 快照文件名规则见 storage/snapshot-name.ts
export { SNAP_RE };

/** 读取一份快照（自动解压）；损坏时抛错 */
export function readSnapshot(file: string): SaveData {
  return readSnapshotFile(file);
}

/** 列出可回溯的整点快照（新的在前） */
export function listSnapshots(dataDir: string): Array<{ name: string; day: number; hour: number; size: number }> {
  const dir = path.join(path.resolve(dataDir), 'snapshots');
  if (!fs.existsSync(dir)) return [];
  return sortSnapshots(fs.readdirSync(dir).filter((f) => SNAP_RE.test(f))).reverse().map((f) => {
    const [, d, h] = SNAP_RE.exec(f)!;
    return { name: f, day: Number(d), hour: Number(h), size: fs.statSync(path.join(dir, f)).size };
  });
}

/** 用快照替换当前存档（当前存档先备份）。调用方负责之后重建 Town。返回备份文件名。 */
export function restoreSnapshot(dataDir: string, name: string): string {
  if (!SNAP_RE.test(String(name))) throw Object.assign(new Error('快照名称不合法'), { status: 400 });
  const dir = path.resolve(dataDir);
  const src = path.join(dir, 'snapshots', name);
  if (!fs.existsSync(src)) throw Object.assign(new Error('快照不存在'), { status: 404 });
  readSnapshot(src); // 损坏的快照不允许回溯
  const bak = backupSave(dir, 'before-rollback') || '（原来没有存档）';
  restoreSnapshotFile(src, dir);
  new OpJournal(path.join(dir, 'ops.jsonl')).append({ op: 'rollback', to: name, at: new Date().toISOString() });
  return bak;
}
