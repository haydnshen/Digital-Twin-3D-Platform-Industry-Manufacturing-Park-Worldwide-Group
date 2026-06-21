# 使用稳定的 Node.js Alpine 镜像
FROM node:20-alpine

# 设置工作目录
WORKDIR /app

# 复制 package.json 并安装生产依赖
COPY package.json ./
RUN npm install --omit=dev

# 复制后端代码
COPY server.js ./
COPY mock-api.js ./
COPY lib ./lib

# 前端文件将通过 docker-compose.yml 挂载到 /app/public，此处无需 COPY

# 暴露端口
EXPOSE 3000

# 启动命令
CMD ["npm", "start"]
