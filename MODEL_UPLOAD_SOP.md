# 模型交付与上传 SOP（仅 GLB/glTF 直传）

> 运行时已移除自动模型转换。此前 IFC/STEP/FBX 在服务端 worker 中被「伪转换」成改名 `.glb`，
> 导致观众端加载必崩（静默故障）。自本版起，平台**只接受 Web 原生可渲染的 glTF 2.0 容器格式（.glb / .gltf）**，
> 一切格式转换一律在**交付端离线完成**后上传成品。

## 1. 原则

- 上传入口只接受 `.glb` / `.gltf`，其余格式（IFC/STEP/FBX/OBJ/ZIP）直接 `415` 拒绝。
- 上传时校验文件头、完整性、glTF 2.0 版本、是否含构件、贴图与数据是否内嵌，不合格直接拒绝并给出中文原因。
- glTF 是 Khronos 的 Web 3D 事实标准，Blender/IfcOpenShell 等专业工具原生导出，交付端转换是行业惯例。

## 2. 离线转换（交付端，一次性）

| 源格式 | 推荐工具 | 命令示例 |
|---|---|---|
| IFC / BIM | IfcOpenShell (`IfcConvert`) | `IfcConvert input.ifc output.glb` |
| FBX / OBJ / 通用 | Blender（glTF 2.0 导出） | 文件 → 导出 → glTF 2.0 (.glb) |
| 压缩 / 优化 | gltf-transform / gltfpack | `gltf-transform optimize in.glb out.glb --compress draco` |

转换后务必在浏览器 Three.js 场景验证几何、材质、坐标与单位（米）正确后再上传。

## 3. 上传路径

### A. 页面内上传替换（推荐，客户管理员自己操作）

不需要 SSH、不改文件、不重启，替换后立即生效。

| 项目 | 说明 |
|---|---|
| 账户 | `admin`（角色 ADMIN，客户管理员）；`super`（SUPER_ADMIN，开发方）也可以。只读账号和访客不能操作 |
| 首次登录 | 用初始密码登录后，页面会要求先设置自己的密码（至少 8 位） |
| 入口 | 首页右上角 **登录** → 自动打开三维页并展开 **工具** 面板 → **系统管理** → **站房模型（上传 / 替换）** |
| 可替换的站房 | 苏州园区：总变电站、换热站、制冷机站、空压机站 |

步骤：

1. 在对应站房右侧点 **上传模型 / 上传替换**，选择设计院交付的 `.glb`。
2. 页面先在本机打开预览，并显示尺寸和面数；尺寸像是毫米单位、面数或体积过大时会给出提醒。
3. 确认外观正常、站房没选错，点 **确认替换**。看到「已替换，立即生效」即完成。
4. 验收：用无痕窗口（不登录）打开三维页 → 工具 → 专题图层（电力 / 热网 / 供冷）→ 点图例里的站房名，应能看到新模型。

出问题时：

| 情况 | 线上影响 | 处理 |
|---|---|---|
| 文件打不开、不完整、贴图没内嵌、格式不对 | 无，仍是原模型 | 按页面提示让设计院重新导出 |
| 上传中断网或超时 | 无，仍是原模型 | 点 **重试** |
| 替换后发现不对 | 已生效 | **历史版本与撤下** → **恢复此版本**，立即生效 |
| 暂时不想展示模型 | 已生效 | **历史版本与撤下** → **撤下**，站房只显示数据，之后仍可恢复 |

> 公开演示站上，访客能看到的模型文件也能被下载。涉密或未获授权公开的模型不要上传到公开演示站。
> 原始文件名和上传账号只对管理员可见。

### A2. 接口上传（自动化用，与页面等价）

```http
POST /api/model-uploads
Authorization: Bearer <token>
Content-Type: multipart/form-data
# 字段：file=<.glb 文件>，assetCode=SUBSTATION-01
```

- 成功后在同一事务里创建 `model_versions` 记录、切换 `assets.model_ref`、写审计日志；失败则全部回滚。
- 公开 URI：`/uploaded-models/{siteCode}/{assetCode}/{uploadId}/model.glb`，存放在 `model-uploads` 卷，重建镜像或重启不会丢。
- `GET /api/models/stations` 查看各站房当前模型与历史版本；`POST /api/models/activate`（`{assetCode, versionId}`，`versionId` 为空表示撤下）切换版本。

### B. 批量绑定（UAIR 映射，适合园区级分批交付）

先上传 GLB（或经对象存储/CDN 分发），再一次性把 `assetCode → modelRef` 映射写入：

```http
POST /api/models/bind
Authorization: Bearer <token>
Content-Type: application/json

{
  "bindings": [
    { "assetCode": "SUBSTATION-01", "modelRef": "/uploaded-models/SITE-EAST-01/SUBSTATION-01/upload-xxx/substation.glb" },
    { "assetCode": "CHILLER-01", "modelRef": "/models/suzhou_campus/main_plant/floor_11/chiller.glb" }
  ]
}
```

- `modelRef` 仅允许 `/uploaded-models/...`、`/models/...` 或 `http(s)://` URI。
- 绑定后前端 `loadOverride` 优先用后端 `model_ref`，3D 拾取、告警高亮、传感器槽位即命中真实精模。

## 4. glTF 优化建议

- 网格压缩：Draco 或 meshopt（前端均已内置解码器）。
- 纹理：KTX2/Basis（前端已内置 KTX2Loader），避免超大 PNG/JPG。
- LOD：近/中/远三级，最远级可复用程序化切片兜底。
- 单文件建议 < 50MB，超大模型按楼宇/设备拆分上传。

## 5. 验证

1. `GET /api/model-versions?assetCode=SUBSTATION-01` → `status=CONVERTED`、`file_available=true`。
2. 浏览器打开 `/uploaded-models/.../model.glb` 应能下载。
3. 前端 `twin-3d` 中确认精模替换占位、可拾取、告警可高亮。
4. `GET /api/readiness` → `checks.storageMode` 为 `s3`（启用对象存储）或 `local`。

## 6. 存储

- 默认本地卷（`model-uploads`）；生产建议启用对象存储（S3/MinIO/OSS），见 `.env.example` 的 `S3_*` 变量。
