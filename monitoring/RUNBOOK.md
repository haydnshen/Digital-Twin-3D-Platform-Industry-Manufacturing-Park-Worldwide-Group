# 监控与告警运维手册

## 指标入口

- 后端 Prometheus 指标：`http://backend:3000/metrics`
- 健康检查：`http://backend:3000/healthz`
- 部署就绪检查：`http://backend:3000/api/readiness`
- EMQX 指标：`http://emqx:18083/api/v5/prometheus/stats`

## 启动监控栈

```bash
# 在项目根目录，确保主 docker compose 已创建 iiot_net 网络
docker compose up -d

# 启动 Prometheus + Grafana + Alertmanager
cd monitoring
export EMQX_DASHBOARD_PASSWORD=$(grep EMQX_DASHBOARD_PASSWORD ../.env | cut -d= -f2)
docker compose -f docker-compose.monitoring.yml up -d
```

## 关键告警与处置

### BackendDown / DatabaseUnhealthy

1. 检查后端容器：`docker logs iiot_backend`
2. 检查 PG 容器：`docker logs iiot_postgres`
3. 检查网络连通性：`docker exec iiot_backend pg_isready -h postgres -U $PGUSER`
4. 如磁盘满，清理旧遥测或扩容。

### MQTTDisconnected

1. 检查 EMQX：`docker logs iiot_emqx`
2. 检查后端日志中 MQTT 连接/订阅状态
3. 确认 `backend_ingestor` 账号在 EMQX 内置数据库中存在且密码正确
4. 检查 ACL 是否允许 backend_ingestor 订阅 `factory/#` 或 `$share/ingest/factory/#`

### IngestErrorsHigh / IngestBufferGrowing

1. 查看 `/metrics` 中 `ingest_errors_total` 增长
2. 检查 PG 写入压力、`telemetry_data` 唯一索引冲突（边缘补传幂等正常会触发 ON CONFLICT DO NOTHING）
3. 调整 `BATCH_INGEST_SIZE` / `BATCH_INGEST_FLUSH_MS`

### PublicDemoModeEnabled / JWTMisconfigured

1. 生产环境必须设置 `PUBLIC_DEMO_GETS=0`
2. 使用强随机 `JWT_SECRET`：`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
3. 重启后端容器

### ModelUploadRejected（模型上传被拒）

1. 平台仅接受 GLB/glTF 直传，其余格式（IFC/STEP/FBX 等）会返回 `415`。确认供应商按 `MODEL_UPLOAD_SOP.md` 离线转换后再上传。
2. 检查上传文件是否为合法 glTF：GLB 需以 magic `glTF` 开头，glTF 需为 JSON。伪造扩展名会被拒绝。
3. 检查 `/api/readiness` 的 `checks.storageMode`（`local` 或 `s3`），确认存储适配器可用。

## 建议日常巡检

- 每日查看 Grafana 大盘：遥测写入速率、API 延迟、告警未关闭数
- 每周检查 `/api/readiness` 是否全绿
- 每月验证备份可恢复性
