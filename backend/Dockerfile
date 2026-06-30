# 多阶段构建 —— 镜像自包含 web 前端 + three-editor + 后端。
# 构建上下文为仓库根 (docker-compose: context: ., dockerfile: backend/Dockerfile)。
# 解决「git clone → docker compose up」时 web/dist、editor/dist 为空导致
# /api/readiness 的 frontendDist/editorDist=false 的最大上线阻塞：dist 在镜像内构建。

# ===== Stage 1: web 前端 (Vite → dist) =====
FROM node:20-alpine AS web-builder
WORKDIR /build
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# ===== Stage 2: three-editor (Vite → dist) =====
FROM node:20-alpine AS editor-builder
WORKDIR /build
COPY editor/package.json editor/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY editor/ ./
RUN npm run build

# ===== Stage 3: 运行时 (后端 + 自包含静态产物) =====
FROM node:20-alpine
WORKDIR /app

# 后端生产依赖
COPY backend/package.json ./
RUN npm install --omit=dev --no-audit --no-fund

# 后端代码
COPY backend/server.js backend/mock-api.js ./
COPY backend/lib ./lib

# 自包含静态产物：随镜像分发，不再依赖宿主 bind-mount
COPY --from=web-builder    /build/dist ./web-dist
COPY --from=editor-builder /build/dist ./editor-dist

# 模板下载源 (frontend/templates 已入库；/models 由 web-dist/models 提供)
COPY frontend/templates ./public/templates

ENV WEB_DIST=/app/web-dist \
    EDITOR_DIST=/app/editor-dist \
    FRONTEND_PATH=/app/public

EXPOSE 3000
CMD ["npm", "start"]
