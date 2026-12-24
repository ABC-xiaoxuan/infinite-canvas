# 存储服务构建：TypeScript 编译 + 生产依赖。
FROM node:22-alpine AS server-build

WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server ./
RUN npm run build && npm prune --omit=dev

# 运行镜像：只跑编译后的 Node 服务。
FROM node:22-alpine

WORKDIR /app/server
ENV NODE_ENV=production
COPY --from=server-build /app/server/node_modules ./node_modules
COPY --from=server-build /app/server/dist ./dist
COPY --from=server-build /app/server/assets ./assets

ENV DATA_DIR=/app/data
VOLUME /app/data

EXPOSE 8787
CMD ["node", "dist/index.js"]
