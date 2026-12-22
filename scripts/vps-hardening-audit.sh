#!/usr/bin/env bash
# ==========================================================================
# VPS 演示栈收口只读自检脚本（不修改任何防火墙 / SSH / 文件 / 容器）
# 说明：本脚本严格遵守主力机防锁死规范，不检查也不建议改动或关闭 SSH 端口。
#
# 用法：
#   sudo bash scripts/vps-hardening-audit.sh
#   sudo bash scripts/vps-hardening-audit.sh --mode=edge-proxy --domain=twin.example.com
#   sudo bash scripts/vps-hardening-audit.sh --mode=single-host --domain=twin.example.com --env-file=deployment/.env.demo
#   sudo bash scripts/vps-hardening-audit.sh --backend-url=http://<MAIN_VPS_TAILSCALE_IP>:3000 --domain=twin.example.com
#
# 参数：
#   --mode=edge-proxy|single-host  默认 single-host；edge-proxy（方案 2）额外检查主力机未对公网暴露 80/443
#   --domain=<host>                可选，探测公网 https://<host>/metrics 是否返回 404/403
#   --env-file=<path>              默认 deployment/.env.demo
#   --backend-url=<url>            可选，默认从 --env-file 读取 BACKEND_BIND_HOST 和 PORT
#
# 检查项：
#   1. Docker 零公网端口（所有 iiot_* 容器不得映射 0.0.0.0: 或 :::）
#   2. 宿主机公网监听口最小化（1883/3000/5432/8083/9090/3001/18083 不得对公网监听；edge-proxy 模式提醒 80/443）
#   3. Tailscale Exit Node 转发（ip_forward=1）与 UFW 防火墙状态/tailscale0 放行规则
#   4. 密钥文件权限（必须 600）
#   5. 应用层收口（/api/readiness、未授权 PATCH 401、/api/auth/register 403、公网 /metrics 非 200）
# ==========================================================================
set -u

cd "$(dirname "$0")/.."

MODE="single-host"
DOMAIN=""
ENV_FILE="deployment/.env.demo"
BACKEND_URL=""

while [ $# -gt 0 ]; do
  case "$1" in
    --mode=*) MODE="${1#*=}" ;;
    --mode) MODE="${2:-}"; shift ;;
    --domain=*) DOMAIN="${1#*=}" ;;
    --domain) DOMAIN="${2:-}"; shift ;;
    --env-file=*) ENV_FILE="${1#*=}" ;;
    --env-file) ENV_FILE="${2:-}"; shift ;;
    --backend-url=*) BACKEND_URL="${1#*=}" ;;
    --backend-url) BACKEND_URL="${2:-}"; shift ;;
    -h|--help) sed -n '2,23p' "$0"; exit 0 ;;
    *) echo "[WARN] 忽略未知参数：$1" >&2 ;;
  esac
  shift
done

if [ "$MODE" != "single-host" ] && [ "$MODE" != "edge-proxy" ]; then
  echo "[ERROR] --mode 仅支持 single-host 或 edge-proxy（当前：${MODE}）" >&2
  exit 1
fi

PASS=0
WARN=0
FAIL=0

ok()   { echo "[PASS] $*"; PASS=$((PASS + 1)); }
warn() { echo "[WARN] $*"; WARN=$((WARN + 1)); }
fail() { echo "[FAIL] $*"; FAIL=$((FAIL + 1)); }

# 动态解析本机/Tailscale 后端检测地址（未显式传 --backend-url 时读取 env 文件）
if [ -z "$BACKEND_URL" ]; then
  BIND_HOST="127.0.0.1"
  BIND_PORT="3000"
  if [ -f "$ENV_FILE" ]; then
    RAW_HOST="$(grep -E '^BACKEND_BIND_HOST=' "$ENV_FILE" | tail -n 1 | cut -d= -f2- | tr -d ' "\r' || true)"
    RAW_PORT="$(grep -E '^PORT=' "$ENV_FILE" | tail -n 1 | cut -d= -f2- | tr -d ' "\r' || true)"
    if [ -n "$RAW_HOST" ]; then BIND_HOST="$RAW_HOST"; fi
    if [ -n "$RAW_PORT" ]; then BIND_PORT="$RAW_PORT"; fi
  fi
  BACKEND_URL="http://${BIND_HOST}:${BIND_PORT}"
fi

echo "=== VPS 演示栈收口只读体检（模式：${MODE}）==="
echo "    后端探测地址：${BACKEND_URL}"

echo ""
echo "--- 1. Docker 容器端口暴露检查 ---"
if command -v docker >/dev/null 2>&1; then
  DOCKER_OUT="$(docker ps --format '{{.Names}}\t{{.Ports}}' 2>/dev/null | grep '^iiot_' || true)"
  if [ -z "$DOCKER_OUT" ]; then
    warn "未检测到运行中的 iiot_* 容器"
  else
    BAD_PORTS="$(echo "$DOCKER_OUT" | grep -E '0\.0\.0\.0:|:::' || true)"
    if [ -n "$BAD_PORTS" ]; then
      fail "发现容器映射了公网端口（会绕过 UFW）："
      echo "$BAD_PORTS" | sed 's/^/       /'
    else
      ok "所有 iiot_* 容器均未绑定公网端口（无 0.0.0.0 / ::: 映射）"
    fi
  fi
else
  warn "未安装 docker，跳过容器端口检查"
fi

echo ""
echo "--- 2. 宿主机公网监听端口检查（不改动 SSH）---"
if command -v ss >/dev/null 2>&1; then
  SS_OUT="$(ss -tulpn 2>/dev/null || true)"
  DANGEROUS="$(echo "$SS_OUT" | grep -E '(0\.0\.0\.0:|\[::\]:|\*:)(1883|3000|5432|8083|9090|3001|18083)\b' || true)"
  if [ -n "$DANGEROUS" ]; then
    fail "发现高危内部端口对公网监听："
    echo "$DANGEROUS" | sed 's/^/       /'
  else
    ok "内部端口（1883/3000/5432/8083/9090/3001/18083）均未对公网监听"
  fi
  if [ "$MODE" = "edge-proxy" ]; then
    WEB_PUB="$(echo "$SS_OUT" | grep -E '(0\.0\.0\.0:|\[::\]:|\*:)(80|443)\b' || true)"
    if [ -n "$WEB_PUB" ]; then
      warn "edge-proxy 模式下主力机仍检测到 80/443 对公网监听；确认入口小鸡就绪后建议关闭以保持 0 公网 Web 端口："
      echo "$WEB_PUB" | sed 's/^/       /'
    else
      ok "edge-proxy 模式下主力机无公网 80/443 监听（0 公网 Web 端口）"
    fi
  fi
else
  warn "未找到 ss 命令，跳过监听端口检查"
fi

echo ""
echo "--- 3. Tailscale Exit Node 与 UFW 状态检查 ---"
IP_FWD="$(sysctl -n net.ipv4.ip_forward 2>/dev/null || echo 'unknown')"
if [ "$IP_FWD" = "1" ]; then
  ok "net.ipv4.ip_forward = 1（Exit Node 转发正常开启）"
else
  fail "net.ipv4.ip_forward = ${IP_FWD}（Tailscale Exit Node 转发可能受损，应为 1）"
fi

if command -v ufw >/dev/null 2>&1; then
  UFW_OUT="$(ufw status verbose 2>/dev/null || true)"
  if [ -z "$UFW_OUT" ]; then
    warn "无权限读取 ufw status verbose（请使用 sudo 运行以核对防火墙规则）"
  else
    if echo "$UFW_OUT" | grep -q 'Status: active'; then
      ok "UFW 已启用（Status: active）"
    else
      fail "UFW 未启用"
    fi
    if echo "$UFW_OUT" | grep -qi 'deny (incoming)'; then
      ok "UFW 默认入站策略为 deny"
    else
      fail "UFW 默认入站策略不是 deny"
    fi
    if echo "$UFW_OUT" | grep -q 'tailscale0'; then
      ok "UFW 包含 tailscale0 放行/路由规则"
    else
      warn "UFW 中未检测到 tailscale0 规则，请确认 Exit Node 流量未被默认的 forward DROP 拦截"
    fi
  fi
else
  warn "未安装 ufw，跳过防火墙检查"
fi

echo ""
echo "--- 4. 密钥文件权限检查 ---"
if [ -f "$ENV_FILE" ]; then
  PERM="$(stat -c '%a' "$ENV_FILE" 2>/dev/null || echo 'unknown')"
  if [ "$PERM" = "600" ]; then
    ok "${ENV_FILE} 权限为 600"
  else
    fail "${ENV_FILE} 当前权限为 ${PERM}（应执行 chmod 600 ${ENV_FILE}）"
  fi
else
  warn "未找到 ${ENV_FILE}，跳过权限检查"
fi

echo ""
echo "--- 5. 应用层与公网边界收口检查 ---"
if command -v curl >/dev/null 2>&1; then
  READY_TMP="$(mktemp)"
  LOCAL_READY="$(curl -sS -o "$READY_TMP" -w '%{http_code}' --max-time 5 "${BACKEND_URL}/api/readiness" 2>/dev/null || echo '000')"
  if [ "$LOCAL_READY" = "200" ] && grep -q '"ready":true' "$READY_TMP" 2>/dev/null; then
    ok "${BACKEND_URL}/api/readiness 返回 200 且 ready=true"
  else
    fail "${BACKEND_URL}/api/readiness 异常（HTTP ${LOCAL_READY}）"
  fi
  rm -f "$READY_TMP"

  PATCH_CODE="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 -X PATCH "${BACKEND_URL}/api/assets/B01-F1-D01/slot-binding" -H 'Content-Type: application/json' -d '{"slotRef":"audit"}' 2>/dev/null || echo '000')"
  if [ "$PATCH_CODE" = "401" ]; then
    ok "未授权写接口 PATCH 正确返回 401"
  else
    fail "未授权写接口 PATCH 返回 ${PATCH_CODE}（预期 401）"
  fi

  REG_CODE="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 -X POST "${BACKEND_URL}/api/auth/register" -H 'Content-Type: application/json' -d '{"username":"audituser","password":"AuditPassword123"}' 2>/dev/null || echo '000')"
  if [ "$REG_CODE" = "403" ]; then
    ok "自助注册接口 POST /api/auth/register 已关闭（返回 403）"
  else
    fail "POST /api/auth/register 返回 ${REG_CODE}（预期 403，确认 ALLOW_PUBLIC_REGISTER=0）"
  fi

  if [ -n "$DOMAIN" ]; then
    METRICS_CODE="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 8 "https://${DOMAIN}/metrics" 2>/dev/null || echo '000')"
    if [ "$METRICS_CODE" = "404" ] || [ "$METRICS_CODE" = "403" ]; then
      ok "公网 https://${DOMAIN}/metrics 已屏蔽（HTTP ${METRICS_CODE}）"
    else
      fail "公网 https://${DOMAIN}/metrics 返回 ${METRICS_CODE}（预期 404 或 403，禁止返回 200）"
    fi
  else
    warn "未传 --domain，跳过公网 /metrics 探测"
  fi
else
  warn "未安装 curl，跳过接口探测"
fi

echo ""
echo "=== 体检汇总：PASS=${PASS}  WARN=${WARN}  FAIL=${FAIL} ==="
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
