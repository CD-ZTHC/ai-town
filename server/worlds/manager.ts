// 世界管理器（多世界设计 §6.1）：一台服务器同时托管多个世界，按需加载、无人时休眠、休眠久了存盘卸载。
//   loaded: Map<worldId, WorldHost>
//   open(id)   加载（或唤醒）世界；超出上限时先卸载一个无人观看、空闲最久的世界；都有人在看就返回「世界满员」
//   close(id)  存盘并从内存卸载
//   tick()     每个世界各自计算「无人观看」时长：先休眠（IDLE_PAUSE_SEC，不推进时间、不调用模型），再卸载（WORLD_UNLOAD_SEC）
// 常驻世界（PINNED_WORLDS）不休眠、不会被卸载，但计入上限。
import fs from 'node:fs';
import path from 'node:path';
import { WorldHost } from './host.ts';
import { WorldRegistry } from './registry.ts';
import { diskUsage } from './disk.ts';
import { get as setting } from '../settings/index.ts';
import type { Town } from '../sim.ts';
import type { World } from '../types/world.ts';

export class WorldFullError extends Error {
  declare status: number;
  declare retryAfter: number;
  declare full: boolean;
  constructor(retryAfter: number) { super('现在同时运行的世界已经满了，请稍后再来'); this.status = 503; this.retryAfter = retryAfter; this.full = true; }
}

export class WorldManager {
  declare data: string;
  declare registry: WorldRegistry;
  declare makeTownFor: (world: World, root: string) => Town;
  declare onWire: ((world: World, town: Town) => void) | null;
  declare canOpenWorld: (world: World) => boolean;
  declare now: () => number;
  declare loaded: Map<string, WorldHost>;
  declare lastDiskCheck: Map<string, number>;
  /**
   * data：数据根目录；makeTown：按世界登记项创建 Town（root = data/worlds/<id>/）；
   * onWire：新 Town 接线时的额外设置（例如决策的终审人）；canOpen：这个世界现在能不能打开（没启用的官方世界包不能）
   */
  constructor({ data, registry, makeTown, onWire = null, canOpen = () => true, now = () => Date.now() }: {
    data: string; registry: WorldRegistry; makeTown: (world: World, root: string) => Town; onWire?: ((world: World, town: Town) => void) | null;
    canOpen?: (world: World) => boolean; now?: () => number;
  }) {
    this.data = data;
    this.registry = registry;
    this.makeTownFor = makeTown;
    this.onWire = onWire;
    this.canOpenWorld = canOpen;
    this.now = now;
    this.loaded = new Map();
    this.lastDiskCheck = new Map();
  }

  pinned(): Set<string> { return new Set(setting('PINNED_WORLDS')); }
  isPinned(id: string): boolean { return this.pinned().has(id); }
  get(id: string): WorldHost | null { return this.loaded.get(id) || null; }
  root(id: string): string { return path.join(this.data, 'worlds', id); }
  /** 登记过、可以运行、并且启用了 */
  enabled(id: string): boolean { const w = this.registry.get(id); return WorldRegistry.runnable(w) && this.canOpenWorld(w!); }

  /** 加载（或返回已加载的）世界 */
  open(id: string): WorldHost {
    const hit = this.loaded.get(id);
    if (hit) return hit;
    const w = this.registry.get(id);
    if (!this.enabled(id)) throw Object.assign(new Error('世界不存在'), { status: 404 });
    this.makeRoom();
    const root = this.root(id);
    fs.mkdirSync(root, { recursive: true });
    let host: WorldHost | null = null; // 构造时就会接线第一个 Town，此时 host 还没赋值
    host = new WorldHost({
      id,
      makeTown: () => this.makeTownFor(this.registry.get(id) || w!, root),
      onWire: (t) => {
        t.paused = t.paused || this.registry.get(id)?.status === 'paused';
        this.onWire?.(this.registry.get(id) || w!, t);
      },
      idlePauseSec: () => (this.isPinned(id) ? 0 : setting('IDLE_PAUSE_SEC')),
      now: this.now,
    });
    host.dataRoot = root;
    host.world = w;
    this.loaded.set(id, host);
    this.checkDisk(id, { force: true });
    console.log(`[worlds] 已加载 ${id}（运行中 ${this.loaded.size}/${setting('MAX_ACTIVE_WORLDS')}）`);
    return host;
  }

  /** 腾出一个位置：卸载无人观看、空闲最久的非常驻世界；都有人在看就抛出 WorldFullError */
  makeRoom(): void {
    const max = setting('MAX_ACTIVE_WORLDS');
    while (this.loaded.size >= max) {
      const idle = [...this.loaded.values()].filter((h) => !h.clients.size && !this.isPinned(h.id)).sort((a, b) => a.lastViewer - b.lastViewer);
      if (!idle.length) throw new WorldFullError(this.estimateWait());
      this.close(idle[0]!.id, '为其他世界腾出位置');
    }
  }

  /** 世界满员时的预计等待（秒）：最早有观众离开之后，还要等休眠与卸载的时间 */
  estimateWait(): number { return Math.max(60, setting('IDLE_PAUSE_SEC') + 60); }

  /** 能不能再加载一个世界（不实际加载）；满员时返回预计等待秒数 */
  canOpen(id: string): { ok: boolean; retryAfter?: number } {
    if (this.loaded.has(id)) return { ok: true };
    if (this.loaded.size < setting('MAX_ACTIVE_WORLDS')) return { ok: true };
    const idle = [...this.loaded.values()].some((h) => !h.clients.size && !this.isPinned(h.id));
    return idle ? { ok: true } : { ok: false, retryAfter: this.estimateWait() };
  }

  close(id: string, why = ''): boolean {
    const h = this.loaded.get(id);
    if (!h) return false;
    this.loaded.delete(id);
    h.broadcast('closed', { reason: why });
    h.close({ save: true });
    this.checkDisk(id, { force: true });
    console.log(`[worlds] 已卸载 ${id}${why ? `（${why}）` : ''}`);
    return true;
  }

  /** 世界状态变了（下架、归档、暂停 / 恢复）：立即生效 */
  onStatus(id: string): void {
    const w = this.registry.get(id);
    const h = this.loaded.get(id);
    if (!h) return;
    h.world = w;
    if (!WorldRegistry.runnable(w)) { this.close(id, w ? w.statusReason || `世界已${w.status === 'suspended' ? '下架' : '关闭'}` : '世界已删除'); return; }
    h.town.paused = w!.status === 'paused';
  }

  broadcastAll(event: string, data: unknown): void { for (const h of this.loaded.values()) h.broadcast(event, data); }

  /** 定时调用：休眠、卸载、每小时统计磁盘 */
  tick(): void {
    const unloadAfter = (setting('IDLE_PAUSE_SEC') + setting('WORLD_UNLOAD_SEC')) * 1000;
    for (const h of [...this.loaded.values()]) {
      h.idleCheck();
      if (!h.clients.size && !this.isPinned(h.id) && this.now() - h.lastViewer > unloadAfter) this.close(h.id, '长时间无人观看');
      else this.checkDisk(h.id);
    }
    // 常驻世界总是加载着
    for (const id of this.pinned()) {
      if (!this.loaded.has(id) && WorldRegistry.runnable(this.registry.get(id))) {
        try { this.open(id); } catch (e) { console.warn(`[worlds] 常驻世界 ${id} 加载失败：`, (e as Error).message); }
      }
    }
  }

  /** 统计磁盘占用（每小时一次，加载 / 卸载时立即），记在世界登记里给管理面板看 */
  checkDisk(id: string, { force = false }: { force?: boolean } = {}): ReturnType<typeof diskUsage> | null {
    const last = this.lastDiskCheck.get(id) || 0;
    if (!force && this.now() - last < 3600_000) return null;
    this.lastDiskCheck.set(id, this.now());
    if (!this.registry.get(id)) return null;
    const r = diskUsage(this.root(id));
    this.registry.setDisk(id, r.total, r);
    return r;
  }

  view() {
    return [...this.loaded.values()].map((h) => ({ id: h.id, viewers: h.clients.size, idle: Boolean(h.town.idle), pinned: this.isPinned(h.id), day: h.town.day, lastViewer: h.lastViewer }));
  }

  closeAll(): void { for (const id of [...this.loaded.keys()]) this.close(id, '服务器停止'); }
}
