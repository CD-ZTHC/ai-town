#!/usr/bin/env bash
# ai-town 卡死检测（由 ai-town-watchdog.timer 每分钟调用一次）：
#   服务在运行（active）却连续 3 次探不通 /healthz（每次最多等 10 秒，间隔 15 秒）→ 记一条日志并重启服务。
#   服务没在运行（手动 stop、正在部署、启动中）时什么也不做：退出后的拉起交给 Restart=always。
# 端口取自 /opt/ai-town/.env 的 PORT（没有就 3000）。只读 PORT 这一行，不读其他设置。
set -uo pipefail
UNIT=${WATCHDOG_UNIT:-ai-town}
ENV_FILE=${WATCHDOG_ENV:-/opt/ai-town/.env}
PORT=$(grep -E '^PORT=[0-9]+' "$ENV_FILE" 2>/dev/null | head -1 | sed -E 's/^PORT=([0-9]+).*/\1/')
PORT=${PORT:-3000}
[ "$(systemctl is-active "$UNIT" 2>/dev/null)" = active ] || exit 0
# 刚启动的 2 分钟内不判（加载世界、迁移存档可能比较慢）
since=$(systemctl show -p ActiveEnterTimestampMonotonic --value "$UNIT" 2>/dev/null || echo 0)
now=$(awk '{print int($1*1000000)}' /proc/uptime)
[ "${since:-0}" -gt 0 ] && [ $(( (now - since) / 1000000 )) -lt 120 ] && exit 0
for i in 1 2 3; do
  curl -sf -o /dev/null --max-time 10 "http://127.0.0.1:$PORT/healthz" && exit 0
  [ "$i" -lt 3 ] && sleep 15
done
echo "ai-town-watchdog: /healthz 连续 3 次无响应（端口 $PORT），重启 $UNIT"
systemctl restart "$UNIT"
