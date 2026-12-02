// 内存相关的防护（重构方案 §6.2~6.5）：Town 替换时的资源释放、内存视图
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { SETTINGS } = await import('../server/settings/schema.ts');
for (const k of Object.keys(SETTINGS)) delete process.env[k];
const { memoryView, sseStats } = await import('../server/memstat.ts');
const { Town } = await import('../server/sim.ts');
const { WorldHost } = await import('../server/worlds/host.ts');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'town-mem-'));

test('Town 替换：连续重置 20 次，计时器与活动句柄不增长', async () => {
  const dir = tmp();
  const host = new WorldHost({ id: 'yunxi', makeTown: () => new Town({ dataDir: dir }) });
  // 让一段对话停在「等待说完」的计时器上，并让世界进入休眠（休眠时计时器不倒计时）
  const town0 = host.town;
  town0.sleepReal(60_000);
  town0.idle = true;
  const count = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
  host.reload({ save: false });
  const before = count();
  for (let i = 0; i < 20; i++) host.reload({ save: false });
  assert.ok(count() <= before, `计时器 ${before} → ${count()}`);
  assert.equal(town0.stopped, true);
  assert.equal(town0.sleepers!.size, 0, '旧 Town 的对话计时器已释放');
  host.close({ save: false });
});

test('内存视图：服务进程、SSE 积压', () => {
  const v = memoryView([{ clients: new Set([{ backlog: 2048 }, { backlog: 1024 }]) }]);
  assert.ok(v.process.rss > 0 && v.process.heapUsed > 0);
  assert.deepEqual(v.sse, { clients: 2, backlogKb: 3, maxBacklogKb: 2 });
  assert.equal(sseStats([]).clients, 0);
});
