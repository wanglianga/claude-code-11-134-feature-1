# ---- 构建阶段 ----
FROM node:22-alpine AS build
WORKDIR /app

# 本环境使用国内镜像源；如在其他网络构建可通过 --build-arg REGISTRY 覆盖
ARG NPM_REGISTRY=https://registry.npmmirror.com
ENV npm_config_registry=${NPM_REGISTRY}
# npm 缓存放到可写目录，避免 root 家目录权限问题
ENV npm_config_cache=/tmp/.npm

COPY package.json package-lock.json ./
# 优先使用 lockfile 做可复现安装；若 lockfile 尚未生成则回退 npm install
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi

COPY . .
RUN npm run build

# ---- 运行阶段：静态资源 + nginx ----
FROM nginx:1.27-alpine AS runtime
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=5s --retries=6 \
  CMD wget -qO- http://127.0.0.1/ >/dev/null 2>&1 || exit 1
CMD ["nginx", "-g", "daemon off;"]
