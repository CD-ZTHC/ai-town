// 读写一个世界目录里的存档（world.db）。给运行中的小镇以外的地方用：时光回溯、重置、命令行工具与测试。
import fs from 'node:fs';
import path from 'node:path';
import { DB_FILE, WorldStore, copyDbFile, dbFiles, readDbFile, readDbSnapshot, gunzipDb } from './world-store.ts';
import type { SaveObject } from './world-store.ts';
import type { SaveData } from '../types/town.ts';

/** 这个目录有存档吗 */
export function hasSave(dir: string): boolean {
  return fs.existsSync(path.join(dir, DB_FILE));
}

/** 读出完整存档；没有时返回 null。损坏时抛错 */
export function readWorldSave(dir: string): SaveData | null {
  return hasSave(dir) ? readDbFile(path.join(dir, DB_FILE)) : null;
}

/** 读一份快照（dNNN-HH.db.gz）。损坏时抛错 */
export function readSnapshotFile(file: string): SaveData {
  const d = readDbSnapshot(file);
  if (!d || typeof d !== 'object') throw new Error('快照是空的');
  return d;
}

/** 删掉目录里的存档（数据库及其 WAL）；调用方先确保没有小镇在用它 */
export function removeSave(dir: string): void {
  for (const f of dbFiles(dir)) fs.rmSync(f, { force: true });
}

/** 用一份存档内容替换目录里的存档 */
export function writeWorldSave(dir: string, save: SaveObject): void {
  fs.mkdirSync(dir, { recursive: true });
  removeSave(dir);
  const s = new WorldStore(dir);
  try { s.write(save, { full: true }); } finally { s.close(); }
}

/** 用一份快照替换目录里的存档 */
export function restoreSnapshotFile(file: string, dir: string): void {
  readDbSnapshot(file); // 先确认快照能读，损坏的快照不允许替换
  removeSave(dir);
  gunzipDb(file, path.join(dir, DB_FILE));
}

/** 把存档备份成一个数据库文件；返回备份文件名，没有存档时返回 null */
export function backupSave(dir: string, tag: string): string | null {
  if (!hasSave(dir)) return null;
  const name = `world-${tag}-${new Date().toISOString().replace(/[:.]/g, '-')}.bak.db`;
  copyDbFile(path.join(dir, DB_FILE), path.join(dir, name));
  return name;
}
