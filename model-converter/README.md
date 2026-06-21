# 模型转换微服务 (Model Converter Worker)

将供应商提供的 IFC / STEP / FBX / OBJ / ZIP 等非原生 3D 文件异步转换为前端 Three.js 可直接加载的 GLB。

## 运行方式

作为独立容器与 backend 共享 `model-uploads` 卷与 PostgreSQL：

```bash
docker compose up -d model-converter
```

本地开发（需已配置 PGHOST/PGDATABASE 等环境变量）：

```bash
cd model-converter
npm install
npm start
```

## 配置

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `CONVERTER_COMMAND` | 外部转换命令模板，`{input}` 和 `{output}` 会被替换。为空时使用内置 no-op 占位，仅复制文件。 | (空) |
| `CONVERTER_POLL_MS` | 轮询间隔 | 5000 |
| `CONVERTER_PARALLEL` | 并发任务数 | 1 |
| `MODEL_UPLOAD_ROOT` | 与 backend 一致的上传根目录 | `/app/storage/model-uploads` |

## 接入真实转换器示例

### IfcConvert (IFC -> GLB/DAE/OBJ)

```yaml
environment:
  CONVERTER_COMMAND: "IfcConvert {input} {output}"
```

### Blender (通用脚本)

```yaml
environment:
  CONVERTER_COMMAND: "blender --background --python /app/scripts/convert_to_glb.py -- {input} {output}"
```

## 状态流转

上传后：

```
QUEUED_FOR_CONVERSION -> CONVERTING -> CONVERTED
                                     -> FAILED
```

转换完成后，`model_versions.model_ref` 与 `file_uri` 会指向生成的 GLB，前端即可通过 `/uploaded-models/...` 加载。
