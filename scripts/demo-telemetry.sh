#!/usr/bin/env bash
# ==========================================================================
# 一键演示遥测：把 MQTT 仿真器拷入 backend 容器并以正确环境运行。
# 前置：已通过 scripts/init-demo-env.sh 生成 .env 并 docker compose up -d
#
# 用法：
#   bash scripts/demo-telemetry.sh
# 停止：
#   docker exec iiot_backend pkill -f simulate-mqtt-telemetry
# ==========================================================================
set -euo pipefail

cd "$(dirname "$0")/.."

CONTAINER="${BACKEND_CONTAINER:-iiot_backend}"

# 从 .env 读取（与 init-demo-env.sh 生成的演示值对齐；缺失时用演示默认值）
if [ -f .env ]; then
  # shellcheck disable=SC1091
  set -a; . ./.env; set +a
fi

EMQX_DASHBOARD_PASSWORD="${EMQX_DASHBOARD_PASSWORD:-emqx_admin_2026}"
DEVICE_DEMO_PASSWORD="${DEVICE_DEMO_PASSWORD:-device_2026}"

if ! docker ps --format '{{.Names}}' | grep -q "^${CONTAINER}$"; then
  echo "[ERROR] 未找到运行中的 backend 容器 ${CONTAINER}。请先执行：docker compose up -d --build" >&2
  exit 1
fi

# 拷贝到 /app（与 node_modules 同目录，容器内 node 才能 require('mqtt')）
docker cp scripts/simulate-mqtt-telemetry.js "${CONTAINER}:/app/sim.js"
echo "[OK] 仿真器已拷贝到 ${CONTAINER}:/app/sim.js"

# 容器内 EMQX 地址是 http://emqx:18083 / mqtt://emqx:1883（不是 localhost）
docker exec \
  -w /app \
  -e EMQX_API=http://emqx:18083/api/v5 \
  -e MQTT_URL=mqtt://emqx:1883 \
  -e EMQX_DASHBOARD_PASSWORD="${EMQX_DASHBOARD_PASSWORD}" \
  -e DEVICE_PASSWORD="${DEVICE_DEMO_PASSWORD}" \
  "${CONTAINER}" node sim.js
