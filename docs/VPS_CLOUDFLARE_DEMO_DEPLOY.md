# 主力机演示上线与 Tailscale 安全防护手册（方案 2 解耦优先 · 绝不动 SSH 版）

本手册适用于**兼任业务派发、资产存储与 Tailscale 出口节点（Exit Node）的主力机 `<MAIN_VPS_HOST>`**。正式面向客户演示推荐采用 **方案 2（入口小鸡解耦）**：由香港 / 新加坡 / 日本优化线路小鸡承担公网 HTTPS/HTTP3 入口，经 Tailscale 内网回源至主力机；主力机保持 **0 公网 Web 端口、不改 SSH、不暴露源站 IP**。

*(请将下文中 `example.com`、`twin.example.com`、`<MAIN_VPS_HOST>`、`<MAIN_VPS_TAILSCALE_IP>`、`<EDGE_PROXY_IP>`、`<WAN_IF>` 替换为你的实际值，切勿将真实 IP、域名或私钥提交到公开仓库。)*

---

## 前置安全铁律（红线）

1. **绝不改动 SSH**：不修改 SSH 监听配置、不重启 SSH 服务、不删除现有 SSH 放行规则，防止主力机锁死失联。
2. **先只读体检再动防火墙**：启用或调整 UFW 前必须先查看现状并备份规则，且确保 `tailscale0 → <WAN_IF>` 的 Exit Node 转发规则已放行，避免挂出口的设备断网。
3. **Docker 零公网端口 + 资源限额**：`docker-compose.demo.yml` 中 `backend` 仅绑定 `127.0.0.1` 或 `<MAIN_VPS_TAILSCALE_IP>`，绝不映射 `0.0.0.0`；默认核心 4 容器上限为 **`2.75C / 2.75GB`** + 日志轮转 `10m × 3`（可按主力机实际核数与并发需求微调）。
4. **演示后干净收口**：公网入口随时可一键停用，不留长期公网暴露面。

---

## 推荐主路线：方案 2（主力机 + 优化线路入口小鸡解耦）

### Step 0：主力机只读体检

先确认**公网网卡名 `<WAN_IF>`**、**Tailscale IP `<MAIN_VPS_TAILSCALE_IP>`**、**IP 转发状态**与**现有防火墙/端口现状**：

```bash
tailscale status
tailscale ip -4
ip route show default           # 记下 dev 后的公网网卡名，例如 eth0 或 ens3
sysctl net.ipv4.ip_forward net.ipv6.conf.all.forwarding
sudo ufw status verbose
sudo ss -tulpn
```

> 确认 `net.ipv4.ip_forward = 1`。若现有 UFW 未备份，先保存一份现状：
> `sudo ufw status numbered | tee ~/ufw-before-demo.txt`

### Step 1：主力机纯本机试跑验通（不动 UFW、不动 SSH、不开 80/443）

先在主力机仅绑定 `127.0.0.1:3000` 拉起演示栈并验通全部功能：

```bash
git pull
mkdir -p deployment/models/stations
bash scripts/init-demo-prod-env.sh --domain=twin.example.com
docker compose -f docker-compose.demo.yml --env-file deployment/.env.demo up -d --build
docker compose -f docker-compose.demo.yml --env-file deployment/.env.demo ps
```

本机快速检查与隧道预览：

```bash
curl -s http://127.0.0.1:3000/healthz
curl -s http://127.0.0.1:3000/api/readiness
docker logs --tail 30 iiot_simulator
```

在自己电脑开一条临时端口转发即可浏览器预览 3D 与实时数据（不碰公网端口）：

```bash
ssh -L 3000:127.0.0.1:3000 <你的用户名>@<MAIN_VPS_TAILSCALE_IP>
# 浏览器打开 http://127.0.0.1:3000 ，打开即为访客，直接浏览 (无登录步骤)
```

### Step 2：主力机切换为仅监听 Tailscale 内网（0 公网 Web 端口）

确认 Step 1 功能正常后，将 `backend` 改绑到主力机 Tailscale IP（无需改代码）：

```bash
# 方式 A：直接修改 deployment/.env.demo 中的 BACKEND_BIND_HOST=<MAIN_VPS_TAILSCALE_IP>
# 方式 B：重新生成（仅未改密/未定制其他变量时使用）
bash scripts/init-demo-prod-env.sh --domain=twin.example.com --bind=<MAIN_VPS_TAILSCALE_IP> --force

# 仅重建/重启 backend 使绑定地址生效
docker compose -f docker-compose.demo.yml --env-file deployment/.env.demo up -d backend
```

如主力机启用了 UFW，确认仅放行 Tailscale 内网访问与 Exit Node 转发（**绝不开放公网 `80`/`443`，绝不动现有 SSH 规则**）：

```bash
sudo ufw allow in on tailscale0 comment 'Tailscale internal (allow edge proxy to :3000)'
sudo ufw route allow in on tailscale0 out on <WAN_IF> comment 'Tailscale Exit Node forwarding'
sudo ufw status verbose
```

> **绝对不要对外放行的内部端口**：`1883`、`3000`、`5432`、`8083`、`9090`、`3001`、`18083`。

### Step 3：入口小鸡（香港 / 新加坡 / 日本优化线）部署 Caddy

1. 将入口小鸡加入同一 Tailnet，并测试内网回源主力机连通性：
   ```bash
   curl -s http://<MAIN_VPS_TAILSCALE_IP>:3000/healthz
   ```
2. 在 Cloudflare DNS 选中 `example.com`，添加/修改 `A` 记录：`twin → <EDGE_PROXY_IP>`，Proxy status 设为 **DNS only（灰云）**（避开免费橙云大陆绕路丢包）。
3. 在入口小鸡放行 Web 端口（保留入口小鸡自己的管理连接）：
   ```bash
   sudo ufw allow 80/tcp comment 'Caddy ACME and HTTP redirect'
   sudo ufw allow 443/tcp comment 'Caddy HTTPS TCP'
   sudo ufw allow 443/udp comment 'Caddy HTTP/3 QUIC'
   ```
4. 安装 Caddy 并套用方案 2 专用模板 `deployment/Caddyfile.edge-proxy.demo`：
   ```bash
   sudo apt-get update
   sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
   curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
   curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
   sudo apt-get update && sudo apt-get install -y caddy

   sudo cp deployment/Caddyfile.edge-proxy.demo /etc/caddy/Caddyfile
   sudo sed -i 's/twin\.example\.com/<你的真实演示子域名>/g' /etc/caddy/Caddyfile
   sudo sed -i 's/<MAIN_VPS_TAILSCALE_IP>/<主力机实际Tailscale_IP>/g' /etc/caddy/Caddyfile
   sudo caddy validate --config /etc/caddy/Caddyfile
   sudo systemctl enable --now caddy
   sudo systemctl reload caddy
   ```

### Step 4：上线验收

在主力机运行只读收口体检脚本（**不检查也不建议改动 SSH**，自动从 `.env.demo` 读取 `BACKEND_BIND_HOST` 与 `PORT`）：

```bash
sudo bash scripts/vps-hardening-audit.sh --mode=edge-proxy --domain=<你的真实演示子域名>
```

人工核对 4 项（预期 `FAIL=0`）：
1. **演示体验**：无痕窗口打开 `https://<你的真实演示子域名>`，应直接进入页面 (打开链接即访客，不弹登录框)；确认 Console 无 CSP/429 报错，Network 里 `api/live/snapshot` 约每 10 秒返回 200 且 `source` 为 `mqtt`，页面标注“模拟数据”。
2. **管理员首次改密**：点页面右上角“登录”。`grep '^SEED_PASSWORD=' deployment/.env.demo` 查看初始密码，使用 `super` 登录后按提示立即改为个人强密码 (已改过密的现网无需再做)。
3. **Exit Node 回归**：挂主力机出口的设备外网连通与延迟正常。
4. **站房模型替换**：收到设计院 `.glb` 后，用 `admin` 登录页面 → 工具 → 系统管理 → **站房模型（上传 / 替换）**，预览确认后立即生效，可随时恢复历史版本，见 `MODEL_UPLOAD_SOP.md`。

### Step 5：演示后干净收口

演示结束后执行以下任一或全部动作即可彻底消除公网暴露面：

```bash
# 在入口小鸡上停用 Caddy
sudo systemctl disable --now caddy

# （可选）在 Cloudflare DNS 删除 twin.example.com 的 A 记录

# （可选）在主力机将 backend 切回纯本机 127.0.0.1 或停止演示栈
# 停止演示栈（保留数据卷）：docker compose -f docker-compose.demo.yml --env-file deployment/.env.demo down
```

---

## 园区模型版本：访客流程、环境变量、升级与回滚

### 访客与管理员

- **打开链接即访客**：没有登录步骤。访客只能读 (`GET`/`HEAD`) 公开接口，响应中的口令字段会被剔除；所有写操作与私有接口 (用户、测点、审计、历史数据等) 返回 401。公开演示站已关闭自助注册。
- **管理员**：页面右上角“登录” (即 `cockpit.html?login=1`)。
- 两个园区的数值全部是**模拟数据**：仿真器按园区模型 (`web/src/model/plant-model.mjs`) 每 10 秒发布一拍，页面轮询 `/api/live/snapshot`。某园区任一编码超过 45 秒没有新数据时，接口自动回退到模型推算 (`source: "model"`)，页面数值不中断。

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DEMO_PLANT_SYNC` | `1` (编排内固定) | 启动时把园区模型幂等写入 `sites` / `assets` / `telemetry_points`，并关闭指向非模型测点的遗留阈值告警 |
| `TELEMETRY_PERSIST_MS` | `60000` | 每个资产指标在该时间窗内最多落库一条；实时快照与告警仍逐条处理。`0` = 每条都落库 |
| `TELEMETRY_RETENTION_HOURS` | `72` | 超过该时长的 `telemetry_data` 每小时分批删除 (**不区分来源，全部删除**)。`0` = 不删除 |
| `WS_BROADCAST_ALL` | `0` (编排内固定) | 不再向每个 WebSocket 客户端广播全部遥测 |
| `SIM_INTERVAL_MS` | `10000` | 仿真节拍；必须明显小于 45000，否则快照会回退到模型推算 |
| `SIM_DEVICE_USERNAME` / `DEVICE_DEMO_PASSWORD` | `synth-device-01` / 无 | 仿真器的 MQTT 账号；口令以及 `EMQX_DASHBOARD_PASSWORD` 为必填，缺失时仿真器直接退出 |

不需要改现有的 `deployment/.env.demo`：新变量在编排文件里都有默认值。

磁盘：两个园区约 3052 行/分钟，72 小时稳态约 1300 万行、约 5 GB (含索引)。需要更小可调大 `TELEMETRY_PERSIST_MS` 或调小 `TELEMETRY_RETENTION_HOURS`。

### 升级

> **注意**：`iiot_simulator` 直接挂载工作区里的 `scripts/simulate-mqtt-telemetry.js`，新脚本依赖新镜像里的园区模型。代码更新后、重建镜像之前，**不要单独重启仿真器或整机**，否则它会反复启动失败。

```bash
# 1. 备份数据库，保留旧镜像 (回滚用)
bash scripts/backup-postgres.sh
docker tag iiot-backend:local iiot-backend:pre-plant
# 2. 更新代码后构建并切换 (镜像构建时会先跑园区模型单元测试)
docker compose -f docker-compose.demo.yml --env-file deployment/.env.demo up -d --build
# 3. 验收
docker compose -f docker-compose.demo.yml --env-file deployment/.env.demo ps
docker logs iiot_backend 2>&1 | grep -E "PLANT|RETENTION|INGEST|Subscribed"
docker logs --tail 5 iiot_simulator
curl -s 'http://127.0.0.1:3000/api/live/snapshot?site=SITE-EAST-01' | head -c 80   # source 应为 mqtt
```

`backend` 改绑了 Tailscale IP 时，`curl` 用该地址代替 `127.0.0.1`。

过程与耗时 (测试环境实测，库内 500 万行)：EMQX 因健康检查变更被重建，约 30 秒转为 healthy (账号保存在数据卷中)；后端约 5 秒通过 `/healthz`；启动约 30 秒后后台并发创建索引 `idx_telemetry_ts` (约 8 秒，不阻塞写入)。期间页面会有不到 1 分钟的中断。PostgreSQL 不重建。

从旧版首次升级时后端应依次输出：

```
[PLANT] 模型已加载: SITE-EAST-01, SITE-DE-01 (636 个编码)
[PLANT] 资产同步完成: 写入/更新 site=2 asset=676 point=3052 关闭遗留告警=<N> (...)
[INGEST] 落库节流：每个资产指标每 60000ms 最多一条 (...)
[MQTT] Subscribed to factory/+/+/telemetry (shared=false)
[RETENTION] 已创建索引 idx_telemetry_ts (...)
[RETENTION] 删除 <N> 行 (...)
```

之后每次重启应为 `site=0 asset=0 point=0`。

对现有数据的影响：

- 不删除任何资产行。旧的 `B01-F01-D01` 等 300 台设备原地改名、改类型，从“未分配设备”移到苏州园区对应产线；`SITE-EAST-01` 改用模型里的园区名称，新增 `SITE-DE-01`。
- 模型编码的名称、类型、父节点以模型为准，手工改过的会在下次启动时被覆盖。
- 这些设备的旧随机历史数据仍保留，最多 72 小时后随保留策略清除。

### 回滚

数据库无需还原 (旧版本可直接运行在升级后的库上；改过的名称与层级会保留)。

```bash
git checkout <升级前的提交>          # 编排文件与仿真器脚本必须一起回到旧版
BACKEND_IMAGE=iiot-backend:pre-plant \
  docker compose -f docker-compose.demo.yml --env-file deployment/.env.demo up -d --no-build --no-deps backend simulator
```

务必带 `--no-deps`：不带时 Compose 会按旧编排重建 EMQX，而旧的 `emqx ctl status` 健康检查在 0.5 CPU 限额下经常超时，会卡在依赖检查上。

---

## 备选路线：方案 1（主力机临时试跑 —— 绝不动 SSH 版）

仅在暂时没有入口小鸡、需要短期公网试跑时使用：

1. **先做 Step 0 只读体检并备份 UFW**；**全程保持现有 SSH 规则与配置完全不动**。
2. 若需启用 UFW，先放行 `in on tailscale0`、`route allow in on tailscale0 out on <WAN_IF>` 与 `41641/udp`，确认出口设备不断网。
3. 临时放行 `80/tcp`、`443/tcp`、`443/udp`，Cloudflare DNS 灰云 `A` 记录临时指向主力机公网 IP。
4. 主力机保持 `BACKEND_BIND_HOST=127.0.0.1`、`TRUST_CF_HEADER=0`，安装 Caddy 并套用 `deployment/Caddyfile.demo`（`twin.example.com` 替换为真实域名），校验后重载。
5. 运行验收：`sudo bash scripts/vps-hardening-audit.sh --mode=single-host --domain=<你的真实演示子域名>`。
6. **试跑结束务必收口**：
   ```bash
   sudo systemctl disable --now caddy
   sudo ufw delete allow 80/tcp
   sudo ufw delete allow 443/tcp
   sudo ufw delete allow 443/udp
   ```
   然后删除或改指 DNS 记录，恢复主力机零公网 Web 端口状态。
