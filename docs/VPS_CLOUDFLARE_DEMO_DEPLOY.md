# `twin.example.com` 公网演示站部署手册（VPS + Cloudflare 橙云）

本手册用于在 **VPS（`<VPS_HOST>`，公网 IP `<VPS_PUBLIC_IP>`）** 上通过 Docker Compose 部署公开只读数字孪生演示站，并接入 **Cloudflare 橙云代理 + 15 年源站证书（`Full (strict)`）**。

*(请将下文中 `example.com`、`twin.example.com`、`<VPS_HOST>`、`<VPS_PUBLIC_IP>` 替换为你的实际信息，切勿将真实源站 IP 或私钥提交到公开仓库。)*

---

## 1. Cloudflare DNS 配置

登录 Cloudflare 控制台 → 选中域名 **`example.com`** → **DNS → Records** → 添加记录：

| 字段 | 填写值 | 说明 |
| :--- | :--- | :--- |
| Type | `A` | IPv4 地址 |
| Name | `twin` | 对应访问域名 `twin.example.com`（与运维主机名隔离） |
| IPv4 address | `<VPS_PUBLIC_IP>` | VPS 公网 IP |
| Proxy status | **Proxied（橙色云朵）** | 隐藏源站 IP、启用免费 CDN 加速 3D 模型 |
| TTL | `Auto` | 橙云模式下默认自动 |

> **WebSockets 检查**：进入 Cloudflare **Network** 页面，确认 **WebSockets** 处于 **ON** 状态（默认开启，确保 `/ws/telemetry` 实时推流正常）。

---

## 2. Cloudflare SSL/TLS 配置（15 年源站证书）

1. 进入 **SSL/TLS → Overview**，加密模式选择 **`Full (strict)`**（完全严格）。
2. 进入 **SSL/TLS → Origin Server → Create Certificate**：
   - 私钥类型：默认 `RSA (2048)`（或 `ECC`）
   - Hostnames：保留默认的 `*.example.com` 和 `example.com`（或仅填 `twin.example.com`）
   - 有效期：**`15 years`**
   - Key Format：**`PEM`**
3. 点击 Create 后，将页面显示的**两段内容**分别保存到 VPS 仓库目录（均已被 `.gitignore` 忽略，绝不提交到 Git）：
   - Origin Certificate → `deployment/ssl/origin.pem`
   - Private Key → `deployment/ssl/origin.key`
4. 收紧私钥权限：

```bash
chmod 600 deployment/ssl/origin.key
```

*(提示：也可顺手在 **SSL/TLS → Edge Certificates** 中打开 **Always Use HTTPS**。)*

---

## 3. VPS 防火墙（UFW）收口

在 `<VPS_HOST>` 上仅放行 **SSH** 与 **443**，不要对外暴露 `80`、`1883`、`3000`、`5432`、`18083`（内部由 `simulator` 造数，Nginx 反代后端）。

**推荐（严格回源保护）：仅允许 Cloudflare 官方 IP 段访问 `443/tcp`，彻底防止源站被扫描或直连：**

```bash
# 1. 先放行实际 SSH 端口（若不是 22 请替换为实际端口，避免锁死自己）
sudo ufw allow 22/tcp

# 2. 仅允许 Cloudflare 官方 IPv4 / IPv6 段访问 443 端口
for ip in $(curl -fsSL https://www.cloudflare.com/ips-v4); do
  sudo ufw allow from "$ip" to any port 443 proto tcp comment 'Cloudflare IPv4'
done
for ip in $(curl -fsSL https://www.cloudflare.com/ips-v6); do
  sudo ufw allow from "$ip" to any port 443 proto tcp comment 'Cloudflare IPv6'
done

# 3. 启用防火墙并核对规则
sudo ufw enable
sudo ufw status numbered
```

*(若测试阶段暂不限制回源 IP，可临时改用 `sudo ufw allow 443/tcp`，验证完后再切换为上述 Cloudflare IP 白名单。)*

---

## 4. 生成配置并启动 Docker 全栈

在 VPS 仓库根目录执行：

```bash
# 1. 拉取最新代码
git pull

# 2. 确认证书就位
ls -la deployment/ssl/origin.pem deployment/ssl/origin.key

# 3. 确保模型热挂载目录存在
mkdir -p deployment/models/stations

# 4. 一键生成强随机环境变量（必须通过 --domain 指定实际域名，自动跑安全预检）
bash scripts/init-demo-prod-env.sh --domain=twin.example.com

# 5. 构建并后台启动（emqx + postgres + backend + simulator + nginx）
docker compose -f docker-compose.demo.yml --env-file deployment/.env.demo up -d --build

# 6. 查看容器健康状态
docker compose -f docker-compose.demo.yml --env-file deployment/.env.demo ps
```

> **提示**：如后续需要启用 Prometheus/Grafana 监控，先在 `deployment/.env.demo` 填写 `GRAFANA_ADMIN_PASSWORD`，再加 `--profile monitoring` 启动。

---

## 5. 上线验收清单

1. **健康检查与就绪状态**：
   ```bash
   curl -s https://twin.example.com/healthz
   curl -s https://twin.example.com/api/readiness
   ```
   预期：`healthz` 返回 `healthy`；`/api/readiness` 返回 `ready: true` 且 `mode: "public-demo"`。
2. **浏览器游客演示体验**：
   - 打开 `https://twin.example.com`，点击 **“游客演示模式（无需登录）”**。
   - 打开开发者工具检查 **Console** 与 **Network**：无 CSP 报错、无 `429` 限流、Leaflet 地图底图正常加载。
   - 确认 **`wss://twin.example.com/ws/telemetry`** 连接状态为 `101 Switching Protocols`，并持续收到 `simulator` 实时遥测数据。
3. **安全边界验证（免登录写操作必须被拒）**：
   ```bash
   curl -i -X PATCH https://twin.example.com/api/assets/B01-F1-D01/slot-binding \
     -H "Content-Type: application/json" -d '{"slotRef":"test"}'
   ```
   预期：返回 **`401 Unauthorized`**。
4. **管理员首次改密**：
   - 查看初始管理员密码：`grep '^SEED_PASSWORD=' deployment/.env.demo`
   - 使用账号 `super` 登录网页后台，按强制流程修改为个人强密码。
5. **后续热更新 3D 模型（无需重建镜像）**：
   - Cloudflare Free 单次上传上限为 **100 MB**，设计院交回 `.glb` 后建议直接通过 `scp` 放到 `deployment/models/stations/`，即可立即通过 `https://twin.example.com/models/stations/<文件名>.glb` 访问。
   - 模型在 Cloudflare CDN 上默认长缓存 7 天，替换同名模型后记得在 Cloudflare 控制台执行 **Purge Cache**。

---

## 6. 常用运维命令

```bash
# 查看实时遥测仿真日志
docker logs -f --tail 50 iiot_simulator

# 查看后端日志
docker logs -f --tail 100 iiot_backend

# 更新代码后平滑重建后端镜像
git pull && docker compose -f docker-compose.demo.yml --env-file deployment/.env.demo up -d --build backend simulator
```
