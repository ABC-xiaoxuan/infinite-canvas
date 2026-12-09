<h1 align="center">无限画布 (infinite-canvas)</h1>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-f97316?style=flat-square" alt="License"></a>
  <a href="https://vite.dev/"><img src="https://img.shields.io/badge/Vite-7-646cff?style=flat-square&logo=vite&logoColor=white" alt="Vite"></a>
  <a href="https://reactrouter.com/"><img src="https://img.shields.io/badge/React_Router-7-ca4245?style=flat-square&logo=reactrouter&logoColor=white" alt="React Router"></a>
</p>

无限画布是一款面向图片创作的开源工作台。它把画布编排、AI 图片生成、参考图编辑、对话助手、提示词库和素材沉淀放在同一个界面里，适合用来探索视觉方案并连续迭代图片结果。

> [!CAUTION]
> 项目目前处于开发阶段，不保证历史数据兼容。各种本地存储格式都可能直接调整，欢迎关注后续更新。

## 核心功能

- 无限画布：多画布项目、节点拖拽缩放、连线、小地图、撤销重做、导入导出。
- AI 创作：浏览器前台直连你配置的 OpenAI 兼容接口，支持文生图、图生图、参考图编辑、文本问答、音频和视频生成。
- 存储服务：账号登录，模型配置、画布项目、生成日志和资产同步保存到服务器 SQLite，换浏览器或设备登录后自动恢复。
- 插件系统：支持通过 URL 动态安装 / 启用 / 更新 / 卸载远程节点插件，并提供 TypeScript SDK 自行开发画布节点插件。
- 自定义接口调用：可自定义生图 / 视频接口的调用方式，灵活适配各类中转站与自建服务。
- 提示词库：内置多个开源提示词来源并支持自定义标准 JSON 来源，由浏览器前端直连并缓存到 IndexedDB。

## 快速开始

### 本地开发

```bash
# 启动存储服务
cd server
npm install
npm run build
npm start

# 启动前端
cd ../web
bun install
bun run dev
```

运行后访问 `http://localhost:3000`，首次打开在登录页初始化管理员账号。

### Docker 运行

```bash
docker compose up -d
```

运行后默认端口 3000，可访问 `http://localhost:3000`。模型配置、画布和资产数据保存在 `server-data` 卷中。

首次打开后进入登录页初始化管理员；在 compose 中设置 `INVITE_CODE` 可开放邀请码注册。随后在右上角配置里填入自己的 OpenAI 兼容 `Base URL` 和 `API Key`。

如果默认的 OpenAI 接口调用方式与您的 API 不同，可自定义生图/视频脚本调用。

## 开源协议

本项目使用 [MIT License](LICENSE)。
