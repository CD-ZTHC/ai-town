// 长期运行不无限增长：日记篇数上限、地图压力的按天记录只留 14 天、快照份数可以设置（旧存档读档时一并裁剪）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { SETTINGS } = await import('../server/settings/schema.ts');
for (const k of Object.keys(SETTINGS)) delete process.env[k];
const settings = await import('../server/settings/index.ts');
const { Town } = await import('../server/sim.ts');
const { DIARY_KEEP } = await import('../server/sim/util.ts');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'town-caps-'));

test('日记：旧存档里超出上限的日记在读档时裁掉，只留最近的', () => {
  const dir = tmp();
  const a = new Town({ dataDir: dir });
  a.byId.lin.diary = Array.from({ length: DIARY_KEEP + 25 }, (_, i) => ({ day: i + 1, text: `第${i + 1}天` }));
  a.save();
  a.stop();
  const b = new Town({ dataDir: dir });
  assert.equal(b.byId.lin.diary.length, DIARY_KEEP);
  assert.equal(b.byId.lin.diary.at(-1)!.day, DIARY_KEEP + 25, '最新的一篇还在');
  assert.equal(b.byId.lin.diary[0]!.day, 26);
  b.stop();
});

test('地图压力：每天结算时到访与走路记录只留最近 14 天（旧存档里堆积的也会被清掉）', () => {
  const town = new Town({ dataDir: tmp() });
  const st = town.mapPressure.st;
  for (let d = 1; d <= 60; d++) { st.visits[d] = { plaza: 1 }; st.walks[d] = { n: 1, sum: 10 }; }
  st.walkBaseDay = 1;
  town.t = 59 * 1440 + 7 * 60; // 第 60 天早上
  town.mapPressure.daily();
  const days = Object.keys(st.visits).map(Number);
  assert.ok(days.length <= 14, `留下了 ${days.length} 天`);
  assert.ok(Math.min(...days) > 60 - 14);
  assert.ok(st.walks[1], '走路的基准日保留（用来比较走得远不远）');
  assert.ok(Object.keys(st.walks).length <= 15);
  town.stop();
});

test('快照份数：SNAPSHOT_KEEP 可以设置，超出的从最旧的开始删', async (t) => {
  settings._setForTest({ SNAPSHOT_KEEP: 3 });
  t.after(() => settings._setForTest({}));
  const dir = tmp();
  const town = new Town({ dataDir: dir });
  for (let h = 0; h < 6; h++) { town.t = 1440 + h * 60; town.save(); await town.snapWriting; }
  const names = fs.readdirSync(path.join(dir, 'snapshots')).sort();
  assert.equal(names.length, 3);
  assert.deepEqual(names, ['d002-03.db.gz', 'd002-04.db.gz', 'd002-05.db.gz']);
  town.stop();
});
