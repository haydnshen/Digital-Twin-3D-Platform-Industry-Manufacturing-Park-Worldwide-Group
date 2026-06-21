#!/usr/bin/env bash
# ==========================================================================
# PostgreSQL 备份脚本（建议在宿主机 cron 中每日运行）
# 用法：
#   ./scripts/backup-postgres.sh          # 备份到 ./backups/iiot_db_YYYYMMDD_HHMMSS.sql.gz
#   ./scripts/backup-postgres.sh /tmp     # 备份到指定目录
# ==========================================================================
set -euo pipefail

OUT_DIR="${1:-./backups}"
mkdir -p "$OUT_DIR"

CONTAINER="${PG_CONTAINER:-iiot_postgres}"
DB="${PGDATABASE:-iiot_db}"
USER="${PGUSER:-iiot_user}"
TS=$(date +%Y%m%d_%H%M%S)
FILE="$OUT_DIR/${DB}_${TS}.sql.gz"

echo "[BACKUP] 正在备份 $DB -> $FILE ..."
docker exec -i "$CONTAINER" pg_dump -U "$USER" -d "$DB" --no-owner --no-privileges | gzip > "$FILE"
echo "[BACKUP] 完成：$FILE"
