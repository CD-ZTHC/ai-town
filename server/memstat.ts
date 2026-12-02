// 内存观测（重构方案 §6.2）：服务进程的内存与 SSE 积压。

const MB = 1024 * 1024;

/** 服务进程的内存（MB） */
export interface ProcessMem { rss: number; heapUsed: number; heapTotal: number; external: number; arrayBuffers: number }

/** 服务进程自己的内存（MB） */
export function processMem(): ProcessMem {
  const m = process.memoryUsage();
  return { rss: Math.round(m.rss / MB), heapUsed: Math.round(m.heapUsed / MB), heapTotal: Math.round(m.heapTotal / MB), external: Math.round(m.external / MB), arrayBuffers: Math.round(m.arrayBuffers / MB) };
}

/** SSE 观众与积压（字节）：hosts 是运行中的 WorldHost */
export function sseStats(hosts: Array<{ clients: Iterable<{ backlog?: number }> }>) {
  let clients = 0, backlog = 0, maxBacklog = 0;
  for (const h of hosts) {
    for (const c of h.clients) {
      clients++;
      const b = c.backlog || 0;
      backlog += b;
      if (b > maxBacklog) maxBacklog = b;
    }
  }
  return { clients, backlogKb: Math.round(backlog / 1024), maxBacklogKb: Math.round(maxBacklog / 1024) };
}

/** 完整的内存视图（管理面板「概览」） */
export function memoryView(hosts: Array<{ clients: Iterable<{ backlog?: number }> }> = []) {
  return { process: processMem(), sse: sseStats(hosts), worlds: hosts.length };
}

/**
 * 定时检查：服务进程 RSS 超过阈值时回调（同一轮高位每小时最多一次）。返回停止函数
 */
export function watchMemory({ limitMb, onHigh, everyMs = 60_000 }: { limitMb: () => number; onHigh: (mem: ProcessMem) => void; everyMs?: number }): () => void {
  let lastAlert = 0;
  const timer = setInterval(() => {
    const limit = limitMb();
    if (!(limit > 0)) return;
    const mem = processMem();
    if (mem.rss > limit && Date.now() - lastAlert > 3600_000) { lastAlert = Date.now(); onHigh(mem); }
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
