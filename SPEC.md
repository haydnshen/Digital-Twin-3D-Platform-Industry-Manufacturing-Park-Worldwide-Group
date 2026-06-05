\# 任务：生成工业数字孪生工厂项目的容器化全栈 MVP



你是工业物联网 IIoT、Web3D 数字孪生、Node.js 后端、Docker Compose 和 PostgreSQL 架构专家。请直接在当前仓库中创建/修改文件，不要只输出代码片段。目标是生成一套可本地一键运行的端到端数字孪生系统：Node-RED/Modbus 边缘采集说明、EMQX MQTT 消息中枢、PostgreSQL 数据存储、Express 历史数据 API、Three.js Web3D 实时监控前端。



请优先保证项目开箱即用、结构清晰、代码可维护、安全默认值合理，并添加必要注释。



\---



\## 一、设备参数配置



使用以下默认设备作为样例，所有代码、Topic、UI、SQL seed 均围绕该设备保持一致：



\* 设备名称：2号空压机

\* 设备 ID：air\_compressor\_02

\* 所属区域：zoneB

\* 设备位置：Factory / Zone B / Compressor Room

\* 三维外观：长 4 米、宽 2 米、高 2 米的灰色工业空压机箱体；内部有一个可旋转的圆柱转子或风扇；底部有黑色底座；整体暗色工业风。

\* 工业协议：Modbus RTU



&#x20; \* Slave ID / 站号：1

&#x20; \* 功能码：03，读取 Holding Register

&#x20; \* 寄存器地址：0x0010

&#x20; \* 数据类型：16 位无符号整数 uint16

&#x20; \* 数量：1

&#x20; \* 轮询周期：1000ms

&#x20; \* 缩放规则：原始值 1000 表示 10.00 bar，因此 scale = 0.01

&#x20; \* 业务字段：pressure

&#x20; \* 单位：bar

&#x20; \* 预警阈值：pressure > 8.5 bar

\* MQTT Topic：factory/zoneB/compressor2/telemetry

\* 后端订阅通配符：factory/+/+/telemetry

\* MQTT 浏览器 WebSocket：默认连接 ws://localhost:8083/mqtt；如果页面不是 localhost，则使用当前 hostname 拼接 ws://{hostname}:8083/mqtt。

\* 动态响应效果：



&#x20; 1. pressure 越大，空压机内部转子 X 轴旋转越快。

&#x20; 2. 禁止直接把最新 MQTT 值赋给模型。

&#x20; 3. 必须在 requestAnimationFrame 中使用 LERP：

&#x20;    current += (target - current) \* 0.05

&#x20; 4. pressure > 8.5 bar 时，模型表面颜色从工业灰平滑渐变到橙红警告色。

&#x20; 5. UI 面板显示黄色闪烁预警状态。



统一 MQTT JSON 报文格式如下：



```json

{

&#x20; "deviceId": "air\_compressor\_02",

&#x20; "timestamp": "2026-06-05T12:00:00.000Z",

&#x20; "metrics": {

&#x20;   "pressure": 6.8

&#x20; },

&#x20; "raw": {

&#x20;   "pressure": 680

&#x20; },

&#x20; "status": {

&#x20;   "alarm": false

&#x20; }

}

```



后端需要兼容旧格式，例如：



```json

{

&#x20; "deviceId": "air\_compressor\_02",

&#x20; "pressure": 6.8

}

```



\---



\## 二、请创建以下项目结构



```text

.

├── docker-compose.yml

├── .env.example

├── README.md

├── db

│   └── init.sql

├── backend

│   ├── Dockerfile

│   ├── package.json

│   └── server.js

├── frontend

│   └── index.html

└── edge

&#x20;   ├── EDGE\_GATEWAY.md

&#x20;   └── node-red-function.js

```



\---



\## 三、环境层：docker-compose.yml



请创建生产级但可本地运行的 Docker Compose 配置。



服务要求：



\### emqx



\* 使用稳定 EMQX 5.x 镜像，不要使用 latest。

\* 暴露端口：



&#x20; \* 1883:1883 MQTT TCP

&#x20; \* 8083:8083 MQTT over WebSocket

&#x20; \* 18083:18083 EMQX Dashboard，仅本地调试使用，README 中说明生产环境应限制访问。

\* 配置 restart unless-stopped。

\* 配置持久化 volume：emqx\_data、emqx\_log。

\* 配置 healthcheck。



\### postgres



\* 使用稳定 PostgreSQL 16 或 17 镜像，不要使用 latest。

\* 环境变量：



&#x20; \* POSTGRES\_DB=iiot\_db

&#x20; \* POSTGRES\_USER=iiot\_user

&#x20; \* POSTGRES\_PASSWORD=db\_password\_2026

\* 暴露 5432:5432。

\* 挂载：



&#x20; \* postgres\_data:/var/lib/postgresql/data

&#x20; \* ./db/init.sql:/docker-entrypoint-initdb.d/init.sql:ro

\* 配置 healthcheck：pg\_isready。

\* 配置 restart unless-stopped。



\### backend



\* build: ./backend

\* depends\_on 必须使用 service\_healthy，等待 emqx 和 postgres 健康后启动。

\* 暴露 3000:3000。

\* 环境变量从 Compose 注入：



&#x20; \* NODE\_ENV=production

&#x20; \* PORT=3000

&#x20; \* PGHOST=postgres

&#x20; \* PGPORT=5432

&#x20; \* PGDATABASE=iiot\_db

&#x20; \* PGUSER=iiot\_user

&#x20; \* PGPASSWORD=db\_password\_2026

&#x20; \* MQTT\_URL=mqtt://emqx:1883

&#x20; \* MQTT\_TOPIC=factory/+/+/telemetry

&#x20; \* CORS\_ORIGIN=\*

\* 配置 restart unless-stopped。

\* 配置 healthcheck，调用 /healthz。



所有服务放入同一个 bridge 网络：iiot\_net。



\---



\## 四、数据层：db/init.sql



请创建 PostgreSQL 初始化脚本。



要求：



1\. 创建 devices 表：



&#x20;  \* id TEXT PRIMARY KEY

&#x20;  \* name TEXT NOT NULL

&#x20;  \* location TEXT

&#x20;  \* status TEXT NOT NULL DEFAULT 'unknown'

&#x20;  \* created\_at TIMESTAMPTZ NOT NULL DEFAULT NOW()

&#x20;  \* updated\_at TIMESTAMPTZ NOT NULL DEFAULT NOW()



2\. 创建 telemetry\_data 表：



&#x20;  \* id BIGSERIAL PRIMARY KEY

&#x20;  \* device\_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE

&#x20;  \* metric\_name TEXT NOT NULL

&#x20;  \* metric\_value DOUBLE PRECISION NOT NULL

&#x20;  \* ts TIMESTAMPTZ NOT NULL DEFAULT NOW()

&#x20;  \* raw\_value DOUBLE PRECISION NULL

&#x20;  \* topic TEXT NULL

&#x20;  \* created\_at TIMESTAMPTZ NOT NULL DEFAULT NOW()



3\. 索引：



&#x20;  \* telemetry\_data(device\_id, ts DESC)

&#x20;  \* telemetry\_data(device\_id, metric\_name, ts DESC)

&#x20;  \* 可选：对 ts 建立 BRIN 索引，用于大数据量时序查询。



4\. 插入默认设备元数据：



&#x20;  \* id=air\_compressor\_02

&#x20;  \* name=2号空压机

&#x20;  \* location=Factory / Zone B / Compressor Room

&#x20;  \* status=online



5\. SQL 必须可重复初始化时不报错，使用 IF NOT EXISTS 和 ON CONFLICT。



\---



\## 五、业务层：backend/package.json、backend/Dockerfile、backend/server.js



\### package.json



要求：



\* scripts:



&#x20; \* start: node server.js

&#x20; \* dev: node --watch server.js

\* dependencies:



&#x20; \* express

&#x20; \* pg

&#x20; \* mqtt

&#x20; \* cors

\* 可选 dependencies：



&#x20; \* helmet

&#x20; \* morgan

\* 使用 CommonJS 即可，不要引入 TypeScript，保证简单可运行。



\### Dockerfile



要求：



\* 使用 node:20-alpine 或 node:22-alpine 稳定镜像。

\* 设置 WORKDIR /app。

\* 先 copy package.json 再 npm install --omit=dev。

\* 再 copy server.js。

\* 同时 copy ../frontend 到 /app/public，或在 Compose 中挂载/复制，确保 Express 能托管前端页面。

\* 暴露 3000。

\* CMD \["npm","start"]。



\### server.js



必须实现以下功能：



1\. 初始化 Express：



&#x20;  \* 启用 cors，读取 CORS\_ORIGIN。

&#x20;  \* 启用 express.json。

&#x20;  \* 可启用 helmet。

&#x20;  \* 静态托管 frontend/index.html 到根路径 `/`。

&#x20;  \* 提供 `/healthz`，返回数据库和 MQTT 基本状态。



2\. PostgreSQL：



&#x20;  \* 使用 pg.Pool。

&#x20;  \* 通过环境变量读取连接信息。

&#x20;  \* 启动时执行一次 `SELECT 1` 检查数据库。

&#x20;  \* 所有 SQL 必须使用参数化查询，禁止字符串拼接 SQL。

&#x20;  \* 添加 graceful shutdown：SIGINT/SIGTERM 时关闭 MQTT 和 PG pool。



3\. MQTT 后端订阅：



&#x20;  \* 使用 mqtt 包连接 MQTT\_URL，默认 mqtt://emqx:1883。

&#x20;  \* clientId 使用 backend\_ingestor\_ 加随机后缀。

&#x20;  \* 订阅 MQTT\_TOPIC，默认 factory/+/+/telemetry。

&#x20;  \* 监听 connect、reconnect、error、close、message，并输出清晰日志。

&#x20;  \* 收到消息时解析 JSON。

&#x20;  \* 支持两种 payload：



&#x20;    \* 新格式：payload.metrics 对象中的数值字段。

&#x20;    \* 兼容格式：顶层数值字段，例如 pressure。

&#x20;  \* 必须忽略 deviceId、timestamp、ts、raw、status 等非测点字段。

&#x20;  \* 只入库 number 类型且有限值的 metric。

&#x20;  \* timestamp 优先使用 payload.timestamp 或 payload.ts；不存在则使用 NOW()。

&#x20;  \* 若 devices 表中不存在 deviceId，则自动 upsert 一条设备元数据：



&#x20;    \* id=deviceId

&#x20;    \* name=deviceId

&#x20;    \* location='unknown'

&#x20;    \* status='online'

&#x20;  \* 每个 metric 插入 telemetry\_data 一行。

&#x20;  \* raw\_value 如果 payload.raw\[metricName] 存在则写入，否则为 null。

&#x20;  \* topic 写入收到消息的 MQTT topic。

&#x20;  \* 单条消息包含多个 metric 时使用事务。



4\. API：



&#x20;  \* GET /api/history



&#x20;    \* 查询参数：



&#x20;      \* deviceId 必填

&#x20;      \* metricName 可选

&#x20;      \* limit 可选，默认 100，最大 1000

&#x20;    \* 返回按 ts 倒序的最新数据。

&#x20;    \* JSON 格式：



&#x20;      ```json

&#x20;      {

&#x20;        "deviceId": "air\_compressor\_02",

&#x20;        "metricName": "pressure",

&#x20;        "limit": 100,

&#x20;        "data": \[]

&#x20;      }

&#x20;      ```

&#x20;  \* GET /api/devices



&#x20;    \* 返回 devices 列表。

&#x20;  \* GET /api/latest



&#x20;    \* 查询参数 deviceId 必填

&#x20;    \* 返回该设备每个 metric 的最新值，便于前端扩展。



5\. 错误处理：



&#x20;  \* 参数缺失返回 400。

&#x20;  \* 数据库错误返回 500。

&#x20;  \* JSON 解析失败时只记录日志，不要让服务崩溃。



\---



\## 六、前端层：frontend/index.html



创建单文件 HTML5 页面，包含 HTML、CSS、JavaScript，开箱即用。



技术要求：



1\. 引入 Three.js 和 mqtt.min.js。



&#x20;  \* 使用 CDN，但不要使用不稳定 latest。

&#x20;  \* Three.js 可以使用 ESM import map。

&#x20;  \* MQTT.js 浏览器端使用 mqtt.min.js。



2\. 3D 场景：



&#x20;  \* 工业暗色背景。

&#x20;  \* 透视相机，自适应窗口。

&#x20;  \* WebGLRenderer antialias。

&#x20;  \* HemisphereLight、DirectionalLight、AmbientLight。

&#x20;  \* 地面网格或工业地台。

&#x20;  \* 使用 BoxGeometry 创建 4m x 2m x 2m 的空压机主体。

&#x20;  \* 使用 CylinderGeometry 创建内部转子或风扇，并让它可见。

&#x20;  \* 添加简单管道、底座或状态灯，提高工业设备识别度。

&#x20;  \* 模型比例要与配置一致。



3\. UI 看板：



&#x20;  \* 左上角悬浮面板。

&#x20;  \* 暗色半透明、高科技风格、等宽字体。

&#x20;  \* 显示：



&#x20;    \* deviceId

&#x20;    \* MQTT 连接状态

&#x20;    \* pressure 当前平滑值

&#x20;    \* pressure 目标值

&#x20;    \* 更新时间

&#x20;    \* 告警状态

&#x20;  \* pressure > 8.5 时显示 WARN，黄色闪烁。

&#x20;  \* MQTT 断开时显示 OFFLINE。



4\. MQTT over WebSocket：



&#x20;  \* 浏览器连接：



&#x20;    \* 如果 location.hostname 存在，使用 `ws://${location.hostname}:8083/mqtt`

&#x20;    \* 否则使用 `ws://localhost:8083/mqtt`

&#x20;  \* 订阅 factory/zoneB/compressor2/telemetry。

&#x20;  \* 解析统一 payload 格式：



&#x20;    \* 优先读取 payload.metrics.pressure

&#x20;    \* 兼容 payload.pressure

&#x20;  \* 收到数据后只更新 targetPressure，不要直接更新模型。



5\. LERP 动画核心要求：



&#x20;  \* 定义：



&#x20;    \* targetPressure

&#x20;    \* currentPressure

&#x20;    \* targetRotorSpeed

&#x20;    \* currentRotorSpeed

&#x20;    \* currentAlarmMix

&#x20;    \* targetAlarmMix

&#x20;  \* 在 requestAnimationFrame 中执行：



&#x20;    \* currentPressure += (targetPressure - currentPressure) \* 0.05

&#x20;    \* currentRotorSpeed += (targetRotorSpeed - currentRotorSpeed) \* 0.05

&#x20;    \* currentAlarmMix += (targetAlarmMix - currentAlarmMix) \* 0.05

&#x20;  \* 使用 currentRotorSpeed 控制转子旋转。

&#x20;  \* 使用 currentAlarmMix 对主体材质颜色从灰色到橙红色做平滑插值。

&#x20;  \* UI 显示 currentPressure，而不是 targetPressure。

&#x20;  \* 保证 1\~5 秒一次 MQTT 数据时，动画依然丝滑。



6\. Demo 模式：



&#x20;  \* 页面提供一个小按钮 “Demo Data”。

&#x20;  \* 点击后每 2 秒随机生成 pressure，并走同一个 updateTargetFromPayload 逻辑。

&#x20;  \* Demo 模式不能破坏真实 MQTT 订阅。



\---



\## 七、边缘层：edge/EDGE\_GATEWAY.md 与 edge/node-red-function.js



\### EDGE\_GATEWAY.md



请写清楚边缘采集说明：



1\. Modbus RTU 采集方案：



&#x20;  \* Slave ID：1

&#x20;  \* Function Code：03 Holding Register

&#x20;  \* Register Address：0x0010

&#x20;  \* Quantity：1

&#x20;  \* Data Type：uint16

&#x20;  \* Scale：0.01

&#x20;  \* Unit：bar

&#x20;  \* Poll Interval：1000ms

&#x20;  \* 原始值 1000 -> pressure = 10.00 bar

&#x20;  \* 注意说明：不同 Modbus 工具可能存在 0-based / 1-based 地址差异，若设备手册写 40017，实际 PDU offset 可能对应 0x0010，需要现场核对。



2\. Node-RED 推荐流程：



&#x20;  \* inject/timer

&#x20;  \* modbus-read 或 modbus-flex-getter

&#x20;  \* function：数据清洗

&#x20;  \* mqtt out：发布到 factory/zoneB/compressor2/telemetry



3\. MQTT 发布配置：



&#x20;  \* Broker：emqx 或实际边缘网关 IP

&#x20;  \* Port：1883

&#x20;  \* Topic：factory/zoneB/compressor2/telemetry

&#x20;  \* QoS：1

&#x20;  \* Retain：false



4\. 给出测试 payload 示例。



\### node-red-function.js



请编写可直接复制到 Node-RED Function 节点的 JavaScript。



要求：



\* 能兼容常见 Modbus 节点输出：



&#x20; \* msg.payload 是数组，例如 \[1000]

&#x20; \* msg.payload.data 是数组

&#x20; \* msg.payload.buffer 是 Buffer 时也尽量处理

\* 解析 rawPressure。

\* 如果 rawPressure 非数字，node.warn 并 return null。

\* pressure = rawPressure \* 0.01。

\* 保留两位小数。

\* 生成统一 JSON：



&#x20; ```json

&#x20; {

&#x20;   "deviceId": "air\_compressor\_02",

&#x20;   "timestamp": "...",

&#x20;   "metrics": {

&#x20;     "pressure": 10

&#x20;   },

&#x20;   "raw": {

&#x20;     "pressure": 1000

&#x20;   },

&#x20;   "status": {

&#x20;     "alarm": true

&#x20;   }

&#x20; }

&#x20; ```

\* 设置：



&#x20; \* msg.topic = "factory/zoneB/compressor2/telemetry"

&#x20; \* msg.payload = payload

\* return msg。



\---



\## 八、README.md



请写清楚部署与验证步骤。



必须包含：



1\. 启动：



```bash

docker compose up -d --build

```



2\. 查看服务：



```bash

docker compose ps

```



3\. 使用 EMQX/任意 MQTT 客户端发布测试数据。给出至少两种方式：



方式 A：如果宿主机安装了 mosquitto\_pub：



```bash

mosquitto\_pub -h localhost -p 1883 -t factory/zoneB/compressor2/telemetry -m '{"deviceId":"air\_compressor\_02","timestamp":"2026-06-05T12:00:00.000Z","metrics":{"pressure":6.8},"raw":{"pressure":680},"status":{"alarm":false}}'

```



方式 B：使用 docker 临时容器或说明可通过 EMQX Dashboard / MQTTX 发布。



4\. 验证 API：



```bash

curl "http://localhost:3000/api/history?deviceId=air\_compressor\_02\&metricName=pressure\&limit=10"

```



5\. 打开前端：



```text

http://localhost:3000

```



6\. 说明 EMQX Dashboard：



```text

http://localhost:18083

```



并提醒默认账号密码如镜像默认值可能因版本变化，请以 EMQX 日志或官方说明为准；生产环境必须修改默认密码并限制访问。



7\. 常见问题：



&#x20;  \* 浏览器连不上 MQTT：检查 8083 是否暴露，WebSocket URL 是否为 /mqtt。

&#x20;  \* API 没数据：先发布 MQTT 测试消息，再查 /api/history。

&#x20;  \* Postgres 初始化未执行：删除 postgres\_data volume 后重启。

&#x20;  \* 生产环境不要把 Postgres 5432 和 EMQX Dashboard 18083 暴露到公网。



\---



\## 九、质量要求与验收标准



请确保：



1\. `docker compose up -d --build` 可以启动全部服务。

2\. `GET http://localhost:3000/healthz` 返回 healthy 或清晰的状态 JSON。

3\. 发布 MQTT 测试消息后，后端能写入 PostgreSQL。

4\. `/api/history?deviceId=air\_compressor\_02\&metricName=pressure\&limit=10` 能查到数据。

5\. `http://localhost:3000` 能打开 3D 页面。

6\. 前端收到 MQTT 数据后：



&#x20;  \* UI 数字平滑变化。

&#x20;  \* 转子转速平滑变化。

&#x20;  \* 超过 8.5 bar 后颜色平滑变成橙红。

&#x20;  \* 不允许直接把 targetPressure 赋给模型状态。

7\. 代码中不要硬编码数据库连接，除 Compose 默认环境变量外都应可通过 env 覆盖。

8\. 所有 SQL 使用参数化查询。

9\. 避免把异常 MQTT 消息导致服务崩溃。

10\. 文件注释清晰，但不要过度复杂化，不要引入 Kubernetes、TimescaleDB、Prisma、TypeScript 或大型前端框架。



请现在直接创建/修改上述文件。



