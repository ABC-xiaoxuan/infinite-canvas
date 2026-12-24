<h1 align="center">无限画布 (infinite-canvas)</h1>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-4f46e5?style=flat-square" alt="License"></a>
  <a href="https://vite.dev/"><img src="https://img.shields.io/badge/Vite-7-646cff?style=flat-square&logo=vite&logoColor=white" alt="Vite"></a>
  <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-19-149eca?style=flat-square&logo=react&logoColor=white" alt="React 19"></a>
  <a href="https://hono.dev/"><img src="https://img.shields.io/badge/Hono-Server-e36002?style=flat-square" alt="Hono"></a>
</p>

**无限画布**是一款开源的 AI 视觉创作与电商套图工作台，将无限画布编排、文生图/图生图、视频创作、多图批量处理、电商商品套图流水线、提示词库与跨设备云端存储整合在同一界面中。

> [!NOTE]
> **二次开发与开源归属说明**：本项目基于开源项目 [`basketikun/infinite-canvas`](https://github.com/basketikun/infinite-canvas)（MIT License）进行二次开发，并在商品套图工作台模块中融合改编了 [`linbei0/EcomGen`](https://github.com/linbei0/EcomGen)（MIT License）的模板体系、平台规范与套图库数据。完整版权声明与第三方许可请见 [LICENSE](LICENSE) 与 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。

> [!CAUTION]
> 项目仍在持续迭代中，部分实验性功能与本地缓存结构可能随版本调整，生产使用建议开启定时备份。

---

## 核心功能

### 1. 无限画布与多模态创作（继承并增强自上游）
- **无限画布（`/canvas`）**：多画布项目管理、节点拖拽缩放、连线引用、打组、小地图、撤销重做与项目导入导出。
- **生图 / 视频工作台（`/image`、`/video`）**：兼容 OpenAI 与 Gemini 接口格式，支持文生图、多参考图编辑、音频及视频生成，并支持自定义调用脚本适配各类中转站。
- **插件系统 & 提示词库（`/prompts`、`/assets`）**：支持远程节点插件与本地素材/资产沉淀。

### 2. 二次开发新增能力
- **商品套图工作台（`/ecom`）**：
  - 完整 5 步商业套图流水线：`上传商品图（最多 30 张 + 10 张可选风格图，支持拖拽） → 多模态商品分析与风格锁定 → 可编辑分镜确认 → 并发批量出图 → 成品管理`。
  - 支持 **AI 智能规划**、**25 种电商商业模板** 与服务端只读托管的 **1,173 套全品类分镜套图库**，覆盖淘宝/天猫、京东、拼多多、抖音、Amazon、Shopify 等 6 大平台规范。
  - 支持 1/2/3 路并发调节、发送前 1536px 参考图压缩、502/503/504 瞬时网关错误自动重试、结果页单张「改词重绘」、ZIP 批量打包、IndexedDB 本地草稿与最近任务恢复，以及**单张/整套一键连线送入无限画布精修**。
- **多图到多图批量工作台（`/batch`）**：
  - 快捷词驱动、支持拖拽多图上传、先预览前两张再确认批量执行，内置淘宝 SKU 图、尺寸标注、多场景图等快捷词并支持自定义保存。
- **服务端存储、AI 代理与管理后台（`server/`）**：
  - 基于 Hono + SQLite（`better-sqlite3`），支持账号体系、模型配置/画布/日志/资产跨设备同步与每日自动备份。
  - 服务端 AI 代理（`/api/ai/proxy`）支持 API Key 仅存服务端不暴露到浏览器、同域名多密钥按凭证精准匹配，并采用 Node 原生 `http/https` 实现长超时与非流式响应完整缓冲。
  - 管理后台（`/admin`）提供用户管理、邀请码控制、存储配额、AI 用量统计、审计日志与备份管理。
- **直达主页面 & 现代视觉体验**：
  - 打开站点直接进入主页面（仅管理后台强制鉴权），登录/账号菜单置于顶部导航与画布左上角；全站采用 Apple HIG 语义层级与工作室极简靛蓝亮/暗双主题。

---

## 目录结构

```text
.
├── web/          # 前端应用（Vite 7 + React 19 + Ant Design 6 + Tailwind CSS v4）
├── server/       # 存储、鉴权、管理后台、AI 代理与只读套图库服务（Hono + SQLite）
├── docs/         # 文档站点
├── plugins/      # 画布扩展插件与 SDK
├── LICENSE       # 项目 MIT 许可证（保留原作者与二开版权声明）
└── THIRD_PARTY_LICENSES.md  # 第三方开源项目许可与归属明细
```

---

## 快速开始

### 方式一：本地开发

```bash
# 1. 启动后端存储与代理服务（默认端口 8787）
cd server
npm install
npm run build
npm start

# 2. 启动前端开发服务器（默认端口 3000）
cd ../web
npm install --legacy-peer-deps   # 或使用 bun install
npm run dev                      # 或 bun run dev
```

启动后访问 `http://localhost:3000` 即可直接进入主页面；点击左上角 **「登录」** 可初始化首个管理员账号并开启云端同步与服务端 AI 代理。

### 方式二：Docker Compose 部署

```bash
docker compose up -d
```

- 默认监听 `3000` 端口，数据持久化在 `server-data` 卷中；如需 HTTPS 自动反代可参考 `docker-compose.https.yml` 与 `Caddyfile`。
- 在环境变量中设置 `INVITE_CODE` 可开放邀请码注册（留空则仅管理员可在后台创建用户）；`BACKUP_KEEP` 可控制自动备份保留份数（默认 `7`）。
- 登录后点击右上角 **「配置」** 添加 OpenAI / Gemini 兼容渠道的 `Base URL` 与 `API Key` 即可使用全部功能。

---

## 致谢与开源协议

本项目采用 **[MIT License](LICENSE)** 开源发布。

衷心感谢以下优秀开源项目为本项目提供的底层架构与领域知识基础：
- **[basketikun/infinite-canvas](https://github.com/basketikun/infinite-canvas)**（MIT License）—— 本仓库的上游原型项目，提供了无限画布、节点编排、插件系统与多模态创作基础框架。
- **[linbei0/EcomGen](https://github.com/linbei0/EcomGen)**（MIT License）—— 为 `/ecom` 商品套图工作台提供了电商模板清单、平台规范、分镜策划契约及 1,173 套内置套图数据源。

详细的原始版权声明与许可条款请查阅 [LICENSE](LICENSE) 与 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。
