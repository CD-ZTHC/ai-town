// 部署文件：服务总是被拉起、卡死检测计时器存在，部署脚本会同步 unit（只检查文本，不跑 systemd）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f: string) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('ai-town.service：Restart=always，有启动次数上限，StartLimit* 写在 [Unit] 里', () => {
  const s = read('deploy/ai-town.service');
  assert.match(s, /^Restart=always$/m);
  assert.match(s, /^RestartSec=\d+$/m);
  const unit = s.slice(s.indexOf('[Unit]'), s.indexOf('[Service]'));
  assert.match(unit, /^StartLimitIntervalSec=\d+$/m);
  assert.match(unit, /^StartLimitBurst=\d+$/m);
});

test('卡死检测：计时器每分钟触发 watchdog.sh，脚本只在服务 active 时才重启', () => {
  assert.match(read('deploy/ai-town-watchdog.timer'), /^OnUnitActiveSec=1min$/m);
  assert.match(read('deploy/ai-town-watchdog.service'), /^ExecStart=\/opt\/ai-town\/deploy\/watchdog\.sh$/m);
  const sh = read('deploy/watchdog.sh');
  assert.match(sh, /is-active/);
  assert.match(sh, /\/healthz/);
  assert.ok(fs.statSync(new URL('../deploy/watchdog.sh', import.meta.url)).mode & 0o100, 'watchdog.sh 要可执行');
});

test('deploy.sh：同步 unit 前备份、回滚时恢复', () => {
  const s = read('tools/deploy.sh');
  assert.match(s, /sync_units\n/);
  assert.match(s, /\.bak-\$TS/);
  assert.match(s, /restore_units\n/);
  assert.ok(s.indexOf('sync_units\necho "▶ 启动新版本"') > 0, '要在启动新版本之前同步 unit');
});

test('deploy.sh：verify 只看本 unit 的报错，别的 unit 的警告不拦部署', () => {
  const s = read('tools/deploy.sh');
  assert.match(s, /systemd-analyze verify "\$DIR\/deploy\/\$f" 2>&1 \| grep -F "\$f" \|/);
});
