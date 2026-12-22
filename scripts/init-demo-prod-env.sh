#!/usr/bin/env bash
# ==========================================================================
# 一键生成 VPS 公开演示站环境变量文件（deployment/.env.demo）
#
# 用法：
#   bash scripts/init-demo-prod-env.sh --domain=twin.example.com
#   bash scripts/init-demo-prod-env.sh --domain=twin.example.com --bind=127.0.0.1
#   bash scripts/init-demo-prod-env.sh --domain=twin.example.com --out=deployment/.env.demo --force
#
# 安全说明：
#   - 仅在 VPS / 测试机本地生成，deployment/.env.demo 已被 .gitignore 忽略
#   - 必须通过 --domain 显式传入真实域名，不在仓库脚本中硬编码个人域名
#   - 默认 BACKEND_BIND_HOST=127.0.0.1 + TRUST_CF_HEADER=0（适配宿主机 Caddy / CF 灰云，防伪造请求头）
#   - 自动启用 NODE_ENV=production + ALLOW_PUBLIC_DEMO_IN_PROD=1 + PUBLIC_DEMO_GETS=1
#     （免登录仅限只读 GET 接口与 WS 广播，写操作仍需管理员 JWT/RBAC）
# ==========================================================================
set -euo pipefail

cd "$(dirname "$0")/.."

DOMAIN=""
BIND_HOST="127.0.0.1"
OUT_FILE="deployment/.env.demo"
FORCE=0

while [ $# -gt 0 ]; do
  case "$1" in
    --domain=*) DOMAIN="${1#*=}" ;;
    --domain) DOMAIN="${2:?--domain 需要域名参数}"; shift ;;
    --bind=*) BIND_HOST="${1#*=}" ;;
    --bind) BIND_HOST="${2:?--bind 需要 IP 参数}"; shift ;;
    --out=*) OUT_FILE="${1#*=}" ;;
    --out) OUT_FILE="${2:?--out 需要文件路径参数}"; shift ;;
    --force) FORCE=1 ;;
    -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
    *) echo "[WARN] 忽略未知参数：$1" >&2 ;;
  esac
  shift
done

if [ -z "$DOMAIN" ]; then
  echo "[ERROR] 必须通过 --domain 指定部署域名，例如：" >&2
  echo "        bash scripts/init-demo-prod-env.sh --domain=twin.example.com" >&2
  exit 1
fi

if [ -f "$OUT_FILE" ] && [ "$FORCE" != "1" ]; then
  echo "[SKIP] 已存在 ${OUT_FILE}，跳过生成（如需覆盖请加 --force）"
  node scripts/prod-env-check.js --env-file "$OUT_FILE"
  exit 0
fi

gen_hex() {
  local bytes="${1:-24}"
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "$bytes"
  elif command -v node >/dev/null 2>&1; then
    node -e 'console.log(require("crypto").randomBytes(Number(process.argv[1])).toString("hex"))' "$bytes"
  else
    echo "[ERROR] 需要 openssl 或 node 来生成强随机密钥" >&2
    exit 1
  fi
}

mkdir -p "$(dirname "$OUT_FILE")"

JWT_SECRET="$(gen_hex 48)"
SEED_PASSWORD="TwinDemo!$(gen_hex 8)"
PG_PASSWORD="$(gen_hex 24)"
MQTT_PASSWORD="$(gen_hex 24)"
EMQX_DASHBOARD_PASSWORD="$(gen_hex 24)"
DEVICE_DEMO_PASSWORD="$(gen_hex 24)"

(
  umask 077
  cat > "$OUT_FILE" <<EOF
# ==========================================================================
# 由 scripts/init-demo-prod-env.sh 生成 —— 请勿提交到 Git
# 站点域名：https://${DOMAIN}
# ==========================================================================

NODE_ENV=production
PORT=3000

# --- backend 绑定地址（宿主机 Caddy 默认 127.0.0.1；Tailscale 反代模式可设为 <TAILSCALE_IP>）---
BACKEND_BIND_HOST=${BIND_HOST}

# --- 公开只读演示开关（仅允许 GET 只读接口免登录，写操作仍需 JWT/RBAC）---
ALLOW_PUBLIC_DEMO_IN_PROD=1
ALLOW_PUBLIC_REGISTER=0
PUBLIC_DEMO_GETS=1
DEMO_PUBLIC_SLOT_BINDING=0
WS_BROADCAST_ALL=1

# --- 反向代理与真实 IP（宿主机 Caddy / CF 灰云必须为 TRUST_CF_HEADER=0；仅 CF 橙云设为 1）---
TRUST_PROXY_HOPS=1
TRUST_CF_HEADER=0

# --- 对外访问源（生产禁止 *）---
CORS_ORIGIN=https://${DOMAIN}

# --- 安全与鉴权 ---
JWT_SECRET=${JWT_SECRET}
JWT_EXPIRES=12h
SEED_PASSWORD=${SEED_PASSWORD}
HELMET_CSP=strict

# --- PostgreSQL ---
POSTGRES_DB=iiot_db
POSTGRES_USER=iiot_user
POSTGRES_PASSWORD=${PG_PASSWORD}
PGPASSWORD=${PG_PASSWORD}
PG_POOL_MAX=20

# --- EMQX / MQTT ---
MQTT_TOPIC=factory/+/+/telemetry
MQTT_USE_SHARED_SUBSCRIPTION=false
MQTT_USERNAME=backend_ingestor
MQTT_PASSWORD=${MQTT_PASSWORD}
EMQX_DASHBOARD_PASSWORD=${EMQX_DASHBOARD_PASSWORD}
DEVICE_DEMO_PASSWORD=${DEVICE_DEMO_PASSWORD}

# --- 遥测模拟器（默认 10 秒推一轮实时数据）---
SIM_DEVICE_USERNAME=synth-device-01
SIM_INTERVAL_MS=10000

# --- 限流（仅作用于 /api，静态资源与 /healthz 不计入）---
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_MAX=180
AUTH_RATE_LIMIT_WINDOW_MS=900000
AUTH_RATE_LIMIT_MAX=10

# --- 可选监控（启用 --profile monitoring 时填写）---
GRAFANA_ADMIN_PASSWORD=
EOF
)
chmod 600 "$OUT_FILE"

echo "[OK] 已生成 ${OUT_FILE}（权限 600，域名 https://${DOMAIN}，绑定 ${BIND_HOST}）"
node scripts/prod-env-check.js --env-file "$OUT_FILE"
echo ""
echo "下一步："
echo "  1. 将 deployment/Caddyfile.demo 复制到 /etc/caddy/Caddyfile，替换为 ${DOMAIN}，校验并重载 Caddy"
echo "  2. docker compose -f docker-compose.demo.yml --env-file ${OUT_FILE} up -d --build"
echo "  3. 管理员初始密码查看（登录后首次强制改密）：grep '^SEED_PASSWORD=' ${OUT_FILE}"
