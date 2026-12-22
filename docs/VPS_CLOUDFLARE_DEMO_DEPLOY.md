# VPS 上线与 Tailscale 出口节点六层安全收口手册

本手册适用于 **VPS（`<VPS_HOST>`，公网 IP `<VPS_PUBLIC_IP>`，同时作为多台设备的 Tailscale 出口节点 / Exit Node）**，采用 **宿主机 Caddy + Cloudflare 灰云（DNS Only）+ Docker 零公网端口** 架构：

- **保 Tailscale 出口零断网**：Docker 不映射 `80`/`443`，完全不碰 `DOCKER-USER` / `FORWARD` 链，杜绝 Docker 绕过 UFW。
- **大陆访问更稳**：宿主机 Caddy 自动启用 **Let's Encrypt HTTPS + HTTP/3 QUIC + Zstd/Gzip**，避开 CF 免费橙云在大陆晚高峰的跨洋绕路丢包。
- **六层全链路收口**：公网端口收口、SSH 收口到 Tailscale、Docker 回环绑定与资源限额、关闭自助注册与公网 `/metrics`、防伪造请求头（`TRUST_CF_HEADER=0`）、只读体检脚本验收。

*(请将下文中 `example.com`、`twin.example.com`、`<VPS_HOST>`、`<VPS_PUBLIC_IP>`、`<TAILSCALE_IP>`、`<WAN_IF>` 替换为你的实际值，切勿将真实 IP、域名或私钥提交到公开仓库。)*

---

## Step 0：动手前只读体检（先记下关键参数）

在 `<VPS_HOST>` 上先跑以下只读命令，确认**公网网卡名 `<WAN_IF>`**、**Tailscale IP `<TAILSCALE_IP>`** 与**当前 SSH 端口**：

```bash
tailscale status
tailscale ip -4
ip route show default           # 记下 dev 后面的公网网卡名，例如 eth0 或 ens3
sysctl net.ipv4.ip_forward net.ipv6.conf.all.forwarding
sudo ss -tulpn | grep sshd      # 记下实际 SSH 端口（默认 22）
```

> **红线**：必须确认 `net.ipv4.ip_forward = 1`；操作防火墙与 SSH 全程**保留当前终端窗口不要关闭**，所有变更都在**新开的第二终端**验证连通后才继续。

---

## Step 1：防断网 + 防锁死的 UFW 与 SSH 收口

### 1.1 先放行 Tailscale Exit Node 路由，再启用 UFW

> **高危坑点**：Ubuntu 启用 `ufw enable` 后默认 **`FORWARD` 策略为 `DROP`**。如果不提前放行 `tailscale0 → <WAN_IF>` 的路由转发，**所有走这台 VPS 出口的设备会瞬间断网**。

```bash
# 将 <WAN_IF> 替换为 Step 0 查到的公网网卡名（如 eth0 / ens3）
# 将 22 替换为实际 SSH 端口

# 1. 保 Tailscale Exit Node 与内网访问
sudo ufw allow in on tailscale0 comment 'Tailscale internal'
sudo ufw route allow in on tailscale0 out on <WAN_IF> comment 'Tailscale Exit Node IPv4/IPv6'
sudo ufw allow 41641/udp comment 'Tailscale WireGuard direct'

# 2. 放行宿主机 Caddy 所需的公网 Web 端口（不含 1883/3000/5432/9090/18083）
sudo ufw allow 80/tcp comment 'Caddy ACME and HTTP redirect'
sudo ufw allow 443/tcp comment 'Caddy HTTPS TCP'
sudo ufw allow 443/udp comment 'Caddy HTTP/3 QUIC'

# 3. 临时保留公网 SSH（验证 Tailscale SSH 通畅后再删）
sudo ufw allow 22/tcp comment 'Temp public SSH - remove after verifying tailscale0'

# 4. 确认默认策略后启用
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw enable
sudo ufw status verbose
```

**立刻检查**：在挂着这台 Exit Node 的手机/电脑上打开网页测一次连通，确保出口流量完全正常。

### 1.2 将 SSH 彻底收口到 Tailscale 内网

1. **新开第二个终端窗口**，通过 Tailscale 内网 IP 登录确认畅通：
   ```bash
   ssh <你的用户名>@<TAILSCALE_IP>
   ```
2. 确认能稳连且**已配置 SSH 公钥登录**后，关闭公网 SSH 并加固 `sshd_config`：
   ```bash
   # 先删除公网 SSH 放行（保留 tailscale0 上的 SSH）
   sudo ufw delete allow 22/tcp
   sudo ufw status numbered
   ```
   编辑 `/etc/ssh/sshd_config`（或 `/etc/ssh/sshd_config.d/99-hardening.conf`），写入：
   ```text
   PasswordAuthentication no
   KbdInteractiveAuthentication no
   PermitRootLogin no
   ```
   *(若不需要任何公网 SSH 兜底，可再额外加上 `ListenAddress <TAILSCALE_IP>`；务必确保 Tailscale 开机自启 `systemctl is-enabled tailscaled` 为 `enabled`。)*
3. 语法校验后平滑重载（**保持第一个终端不要关**，再开第三个终端验证公钥可连）：
   ```bash
   sudo sshd -t && sudo systemctl reload ssh
   ```

> **绝对不要对外放行的端口**：`1883`、`3000`、`5432`、`8083`、`9090`、`3001`、`18083`。

---

## Step 2：Cloudflare DNS（灰云 DNS Only）

登录 Cloudflare 控制台 → 选中 **`example.com`** → **DNS → Records** → 添加/修改记录：

| 字段 | 填写值 | 说明 |
| :--- | :--- | :--- |
| Type | `A` | IPv4 地址 |
| Name | `twin` | 访问域名 `twin.example.com` |
| IPv4 address | `<VPS_PUBLIC_IP>` | VPS 公网 IP |
| Proxy status | **DNS only（灰色云朵）** | 走直连 + 宿主机 Caddy HTTP/3，避免 CF 免费橙云绕路丢包 |
| TTL | `Auto` | 默认自动 |

---

## Step 3：宿主机安装 Caddy（自动 HTTPS + HTTP/3 + 屏蔽 `/metrics`）

```bash
sudo apt-get update
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update && sudo apt-get install -y caddy
```

应用仓库里的模板配置（已内置 `encode zstd gzip`、HSTS、静态长缓存、隐藏 `Server` 指纹，以及公网入口对 `/metrics` 直接返回 `404`）：

```bash
sudo cp deployment/Caddyfile.demo /etc/caddy/Caddyfile
sudo sed -i 's/twin\.example\.com/<你的真实演示子域名>/g' /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy
```

---

## Step 4：启动资源隔离的 Docker 全栈（0 公网端口）

`docker-compose.demo.yml` 已锁定：
- `backend` 仅绑定 `127.0.0.1:3000`（不暴露 `0.0.0.0`），`emqx`/`postgres`/`simulator` 零宿主机端口；
- 全栈总资源硬上限约 **2.75 核 / 2.75 GB 内存**（其余 4C16G 算力全留给 Tailscale Exit Node）；
- 全容器开启日志轮转（单文件 `10m` × `3` 份），防日志打爆磁盘；
- 默认 `ALLOW_PUBLIC_REGISTER=0`（关闭自助注册）、`TRUST_CF_HEADER=0`（防伪造 `CF-Connecting-IP`）、`HELMET_CSP=strict`。

```bash
git pull
mkdir -p deployment/models/stations
bash scripts/init-demo-prod-env.sh --domain=<你的真实演示子域名>
docker compose -f docker-compose.demo.yml --env-file deployment/.env.demo up -d --build
docker compose -f docker-compose.demo.yml --env-file deployment/.env.demo ps
```

---

## Step 5：一键六层收口验收

```bash
# 运行只读自检脚本（必须 FAIL=0）
sudo bash scripts/vps-hardening-audit.sh --domain=<你的真实演示子域名>
```

人工核对 4 项：
1. **演示体验**：浏览器打开 `https://<你的真实演示子域名>`，点 **“游客演示模式（无需登录）”**，确认 Console 无 CSP/429 报错、Leaflet 底图正常、`wss://.../ws/telemetry` 持续收到 `simulator` 实时数据。
2. **管理员首次改密**：`grep '^SEED_PASSWORD=' deployment/.env.demo` 获取初始密码，用 `super` 登录后按提示立即改为个人强密码。
3. **Exit Node 回归**：挂这台出口的设备正常访问外网、速度无波动。
4. **模型热更新**：后续收到设计院 `.glb` 后，直接用 `scp` 放到 `deployment/models/stations/`（走 Tailscale 内网传文件更安全），无需重建镜像。

---

## Step 6：后续零改动提速方案（可选）

如果后续实测发现大陆晚高峰对 200–300ms 跨洋直连仍偏慢，只需：
1. 另购一台港/日/新优化线路小鸡（1C1G），加入同一个 Tailnet 并安装 Caddy；
2. 将主 VPS `deployment/.env.demo` 中的 `BACKEND_BIND_HOST` 改为 `<TAILSCALE_IP>`，重启 `backend`（`docker compose -f docker-compose.demo.yml --env-file deployment/.env.demo up -d backend`）；
3. 在主 VPS 的 UFW 中关闭公网 `80/tcp`、`443/tcp`、`443/udp`，实现主 VPS **彻底 0 公网入站端口**；
4. 优化小鸡上的 Caddy 执行 `reverse_proxy <TAILSCALE_IP>:3000` 并把 DNS `A` 记录改指优化小鸡 IP。
