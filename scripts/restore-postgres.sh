#!/usr/bin/env bash
# PostgreSQL 逻辑恢复脚本
# 用法：
#   ./scripts/restore-postgres.sh backups/iiot_db_20260101_020000.sql.gz

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

if [ -z "${1:-}" ]; then
  echo "用法: $0 <备份文件.sql.gz>" >&2
  exit 1
fi
BACKUP_FILE="$1"

if [ ! -f "$BACKUP_FILE" ]; then
  echo "错误：备份文件不存在: $BACKUP_FILE" >&2
  exit 1
fi

# 加载 .env
if [ -f "$PROJECT_DIR/.env" ]; then
  set -a
  # shellcheck source=/dev/null
  . "$PROJECT_DIR/.env"
  set +a
fi

DB="${POSTGRES_DB:-iiot_db}"
USER="${POSTGRES_USER:-iiot_user}"
HOST="${PGHOST:-localhost}"
PORT="${PGPORT:-5432}"
PASSWORD="${POSTGRES_PASSWORD:-${PGPASSWORD:-}}"

if [ -z "$PASSWORD" ]; then
  echo "错误：未设置 POSTGRES_PASSWORD/PGPASSWORD" >&2
  exit 1
fi

read -rp "确定要恢复 ${BACKUP_FILE} 到 ${DB}@${HOST}:${PORT} 吗？现有数据将被覆盖 [y/N] " confirm
if [ "$confirm" != "y" ] && [ "$confirm" != "Y" ]; then
  echo "已取消"
  exit 0
fi

export PGPASSWORD="$PASSWORD"

echo "开始恢复 ..."
if [[ "$BACKUP_FILE" == *.gz ]]; then
  gunzip -c "$BACKUP_FILE" | psql -h "$HOST" -p "$PORT" -U "$USER" -d "$DB"
else
  psql -h "$HOST" -p "$PORT" -U "$USER" -d "$DB" < "$BACKUP_FILE"
fi

echo "恢复完成"
