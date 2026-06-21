# model-converter: 异步模型转换 Worker
# 生产使用时应基于包含 IfcConvert/Blender/FBX2glTF 的镜像，并设置 CONVERTER_COMMAND。
FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --only=production && npm cache clean --force

COPY index.js ./

# 与 backend 共享上传目录
VOLUME ["/app/storage/model-uploads"]

ENV MODEL_UPLOAD_ROOT=/app/storage/model-uploads
ENV CONVERTER_POLL_MS=5000
ENV CONVERTER_PARALLEL=1

CMD ["node", "index.js"]
