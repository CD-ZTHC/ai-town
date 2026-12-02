// 世界的磁盘占用（多世界设计 §6.4）：不在每次写文件时同步统计，而是加载 / 卸载时与每小时计算一次，给管理面板看。
// 快照的份数由 SNAPSHOT_KEEP 控制（sim/persistence.ts），不需要在这里回收。
import fs from 'node:fs';
import path from 'node:path';

/** 按类别细分的磁盘占用（字节） */
export interface DiskUsage { total: number; snapshots: number; other: number }
type DiskCat = Exclude<keyof DiskUsage, 'total'>;

/** 目录大小，按类别细分：snapshots / other */
export function diskUsage(root: string): DiskUsage {
  const out: DiskUsage = { total: 0, snapshots: 0, other: 0 };
  const walk = (dir: string, cat: DiskCat | null) => {
    let list;
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        const c = cat || (e.name === 'snapshots' ? 'snapshots' : null);
        walk(p, c);
      } else if (e.isFile()) {
        let size = 0;
        try { size = fs.statSync(p).size; } catch { continue; }
        out[cat || 'other'] += size;
        out.total += size;
      }
    }
  };
  walk(root, null);
  return out;
}
