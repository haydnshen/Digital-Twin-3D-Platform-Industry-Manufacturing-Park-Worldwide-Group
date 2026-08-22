#!/usr/bin/env bash
# ==========================================================================
# 本地演示环境初始化：生成 .env（NODE_ENV=development + 随机强密钥）
#
# 用法：
#   bash scripts/init-demo-env.sh          # 已有 .env 时跳过
#   bash scripts/init-demo-env.sh --force  # 强制重新生成
#
# 说明：
#   - 仅供本地/演示快速起步，绝不用于生产。
#   - 生产部署请使用 .env.example + docker-compose.prod.yml，并执行
#     node scripts/prod-env-check.js 通过后再启动。
# ==========================================================================
set -euo pipefail

cd "$(dirname "$0")/.."

ENV_FILE=".env"
FORCE=0
if [ "${1:-}" = "--force" ]; then
  FORCE=1
fi

if [ -f "$ENV_FILE" ] && [ "$FORCE" != "1" ]; then
  echo "[SKIP] 已存在 .env，跳过生成（如需重新生成：bash scripts/init-demo-env.sh --force）"
  echo "       下一步：docker compose up -d --build"
  exit 0
fi

# 优先用 node，其次 openssl，生成随机密钥
gen_secret() {
  if command -v node >/dev/null 2>&1; then
    node -e 'console.log(require("crypto").randomBytes(Number(process.argv[1])).toString("hex"))' "$1"
  elif command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "$1"
  else
    echo "[ERROR] 需要 node 或 openssl 来生成密钥" >&2
    exit 1
  fi
}

PG_PASSWORD="$(gen_secret 16)"
MQTT_PASSWORD="$(gen_secret 16)"
JWT_SECRET="$(gen_secret 48)"

# 演示环境固定值（仅开发模式；生产必须全部换掉）
EMQX_DASHBOARD_PASSWORD="emqx_admin_2026"
DEVICE_DEMO_PASSWORD="device_2026"
SEED_PASSWORD="Twin@Demo2026!"

cat > "$ENV_FILE" <<EOF
# ==========================================================================
# 由 scripts/init-demo-env.sh 生成 —— 仅限本地演示（NODE_ENV=development）
# 生产部署：cp .env.example .env 并修改为真实强密钥/域名，再使用
# docker compose -f docker-compose.prod.yml up -d --build
# ==========================================================================

# --- 运行环境 ---
NODE_ENV=development
PORT=3000

# --- PostgreSQL (容器 initdb 使用) ---
POSTGRES_DB=iiot_db
POSTGRES_USER=iiot_user
POSTGRES_PASSWORD=${PG_PASSWORD}

# --- 后端连接 PostgreSQL (容器内 host=postgres) ---
PGHOST=postgres
PGPORT=5432
PGDATABASE=iiot_db
PGUSER=iiot_user
PGPASSWORD=${PG_PASSWORD}
PG_POOL_MAX=20

# --- MQTT (容器内 host=emqx) ---
MQTT_URL=mqtt://emqx:1883
MQTT_TOPIC=factory/+/+/telemetry
MQTT_USE_SHARED_SUBSCRIPTION=false
MQTT_USERNAME=backend_ingestor
MQTT_PASSWORD=${MQTT_PASSWORD}

# --- 批量摄入 ---
BATCH_INGEST_SIZE=100
BATCH_INGEST_FLUSH_MS=500

# --- EMQX 管理（仅本地演示固定值，生产必须替换） ---
EMQX_API=http://emqx:18083/api/v5
EMQX_DASHBOARD_PASSWORD=${EMQX_DASHBOARD_PASSWORD}
DEVICE_DEMO_PASSWORD=${DEVICE_DEMO_PASSWORD}

# --- 安全 / 鉴权 ---
CORS_ORIGIN=http://localhost:3000
JWT_SECRET=${JWT_SECRET}
JWT_EXPIRES=12h
SEED_PASSWORD=${SEED_PASSWORD}

# --- 公开演示模式（开发模式放开只读 API，方便免登录看三维） ---
PUBLIC_DEMO_GETS=1
DEMO_PUBLIC_SLOT_BINDING=0
ENABLE_MOCK_API=0

# --- WebSocket / 限流 / CSP（开发默认值） ---
WS_BROADCAST_ALL=1
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_MAX=100
AUTH_RATE_LIMIT_WINDOW_MS=900000
AUTH_RATE_LIMIT_MAX=5
HELMET_CSP=false

# --- 模型上传（仅 GLB/glTF 直传） ---
MODEL_UPLOAD_ROOT=/app/storage/model-uploads
MODEL_UPLOAD_LIMIT=209715200
EOF

echo "=========================================================="
echo "[OK] 已生成 .env（随机密钥，NODE_ENV=development）"
echo ""
echo "  下一步：docker compose up -d --build"
echo "  初始账号：super / admin   密码：${SEED_PASSWORD}"
echo "  （首次登录会强制改密；不改密也可直接打开三维看板，"
echo "    开发模式 PUBLIC_DEMO_GETS=1 允许免登录查看）"
echo ""
echo "  30 秒演示遥测：bash scripts/demo-telemetry.sh"
echo "=========================================================="
