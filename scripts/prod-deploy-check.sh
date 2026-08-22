#!/usr/bin/env bash
# ==========================================================================
# 生产部署预检：在 docker compose -f docker-compose.prod.yml up 之前运行
#
# 用法：
#   bash scripts/prod-deploy-check.sh [--env-file=.env]
#
# 检查项：
#   1. env 文件存在且 NODE_ENV=production
#   2. node scripts/prod-env-check.js 全项 PASS
#   3. docker-compose.prod.yml config 可解析
#   4. TLS 证书存在；若为自签证书给出明确告警
#   5. 打印上线验收命令（readiness / 登录改密 / MQTT 遥测）
# ==========================================================================
set -euo pipefail

cd "$(dirname "$0")/.."

ENV_FILE=".env"
while [ $# -gt 0 ]; do
  case "$1" in
    --env-file=*) ENV_FILE="${1#*=}" ;;
    --env-file) ENV_FILE="${2:?--env-file 需要一个参数}"; shift ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "[WARN] 忽略未知参数：$1" >&2 ;;
  esac
  shift
done

if [ ! -f "$ENV_FILE" ]; then
  echo "[FAIL] 未找到 env 文件：$ENV_FILE（生产请复制 .env.example 或使用 deployment/.env.production）" >&2
  exit 1
fi

echo "==> [1/5] 检查 env 文件：$ENV_FILE"
NODE_ENV_VALUE="$(grep -E '^NODE_ENV=' "$ENV_FILE" | head -1 | cut -d= -f2 || true)"
if [ "$NODE_ENV_VALUE" != "production" ]; then
  echo "[FAIL] NODE_ENV 必须为 production（当前：${NODE_ENV_VALUE:-未设置}）" >&2
  exit 1
fi
echo "    NODE_ENV=production  OK"

echo "==> [2/5] 生产环境变量安全预检"
node scripts/prod-env-check.js --env-file="$ENV_FILE"

echo "==> [3/5] 生产 Compose 配置校验"
docker compose -f docker-compose.prod.yml --env-file "$ENV_FILE" config > /dev/null
echo "    docker-compose.prod.yml config VALID"

echo "==> [4/5] TLS 证书检查"
CRT="deployment/ssl/iiot.local.crt"
KEY="deployment/ssl/iiot.local.key"
if [ ! -f "$CRT" ] || [ ! -f "$KEY" ]; then
  echo "[WARN] 未找到证书 $CRT / $KEY —— nginx 会启动失败；请放入真实证书"
else
  echo "    证书文件存在"
  if command -v openssl >/dev/null 2>&1; then
    ISSUER="$(openssl x509 -in "$CRT" -noout -issuer 2>/dev/null | sed 's/^issuer=//')"
    SUBJECT="$(openssl x509 -in "$CRT" -noout -subject 2>/dev/null | sed 's/^subject=//')"
    if [ -n "$ISSUER" ] && [ "$ISSUER" = "$SUBJECT" ]; then
      echo "[WARN] 当前为自签证书（issuer==subject）：$SUBJECT"
      echo "       生产请替换为真实证书（Let's Encrypt / 企业 CA）并覆盖 deployment/ssl/ 下同名文件"
    else
      echo "    非自签证书"
    fi
  fi
fi

echo "==> [5/5] 上线验收命令"
cat <<EOF
    # 启动
    docker compose -f docker-compose.prod.yml --env-file $ENV_FILE up -d --build
    # 就绪检查（必须 ready=true）
    curl -s http://localhost:3000/api/readiness
    # 登录（首次登录会强制改密）
    curl -X POST http://localhost:3000/api/auth/login -H "Content-Type: application/json" \\
      -d '{"username":"super","password":"<SEED_PASSWORD>"}'
    # 防火墙：只放 8443；1883 仅限边缘网关来源 IP
EOF

echo ""
echo "[PASS] 生产部署预检完成。若上面出现 [WARN]，请按提示处理后再次运行本脚本。"
