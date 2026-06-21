# 备份与恢复

## 备份 PostgreSQL

```bash
./scripts/backup-postgres.sh
```

输出：`backups/iiot_db_YYYYMMDD_HHMMSS.sql.gz`

### 定时备份 (crontab)

```cron
0 2 * * * cd /opt/digital-twin && ./scripts/backup-postgres.sh >> /var/log/dt-backup.log 2>&1
```

## 恢复 PostgreSQL

```bash
./scripts/restore-postgres.sh backups/iiot_db_20260101_020000.sql.gz
```

**注意**：恢复会覆盖目标数据库现有数据，执行前请二次确认。

## 模型文件备份

模型上传目录默认位于 `backend/storage/model-uploads`（容器内 `/app/storage/model-uploads`）。建议配合 `rsync` 或对象存储同步：

```bash
rsync -avz --delete backend/storage/model-uploads/ backup-server:/dt/model-uploads/
```

## 灾难恢复清单

1. 重新拉起 Docker Compose：`docker compose -f docker-compose.prod.yml up -d`
2. 恢复 PG：`./scripts/restore-postgres.sh <latest-backup>`
3. 同步模型文件回上传目录
4. 检查 `/api/readiness` 是否全绿
5. 检查 EMQX MQTT 用户与 ACL 是否已幂等重建
