// 主进程可以是 Bun（bun server/main.ts），但有两类子进程必须仍用 Node：
//   - 插件沙箱（plugin-host/sandbox/runner.ts）依赖 node:module 的 registerHooks，Bun 没有这个导出
//   - 进化引擎的启动参数是 Node 的权限模型（--permission / --allow-fs-*），Bun 会忽略这些开关
// 游戏循环、HTTP、node:sqlite 在 Bun 里照常跑。找不到 node 时退回当前可执行文件，沙箱会启动失败并打在日志里。
import { spawnSync } from 'node:child_process';

let cached: string | undefined;

/** 跑权限沙箱和进化引擎时用的 Node 可执行文件。当前进程不是 Bun 时就是自己。 */
export function nodeExecPath(): string {
  if (!process.versions.bun) return process.execPath;
  if (cached) return cached;
  const fromEnv = process.env.NODE_BINARY;
  if (fromEnv) return (cached = fromEnv);
  const r = spawnSync('node', ['-e', 'process.stdout.write(process.execPath)'], { encoding: 'utf8' });
  const out = r.stdout?.trim();
  if (r.status === 0 && out) return (cached = out);
  return (cached = process.execPath);
}
