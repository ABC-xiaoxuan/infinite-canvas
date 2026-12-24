<h1 align="center">无限画布 (infinite-canvas)</h1>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-4f46e5?style=flat-square" alt="License"></a>
  <a href="https://vite.dev/"><img src="https://img.shields.io/badge/Vite-7-646cff?style=flat-square&logo=vite&logoColor=white" alt="Vite"></a>
  <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-19-149eca?style=flat-square&logo=react&logoColor=white" alt="React 19"></a>
  <a href="https://hono.dev/"><img src="https://img.shields.io/badge/Hono-Server-e36002?style=flat-square&logo=hono&logoColor=white" alt="Hono"></a>
</p>

**无限画布**是一款开源的 AI 视觉创作与电商套图工作台，将**创作启动台、无限画布编排、电商商品套图流水线、多图批量处理、生图/视频创作、提示词库与跨设备云端存储**整合在同一套统一设计语言的工作台内。

> [!NOTE]
> **二次开发与开源归属说明**：本项目基于 [`basketikun/infinite-canvas`](https://github.com/basketikun/infinite-canvas)（MIT License）进行二次开发，并在商品套图工作台模块中融合改编了 [`linbei0/EcomGen`](https://github.com/linbei0/EcomGen)（MIT License）的电商模板清单、平台规范、分镜策划契约与 1,173 套内置套图库。完整版权声明与第三方许可请见 [LICENSE](LICENSE) 与 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。

> [!CAUTION]
> 项目仍在持续迭代中，部分实验性功能与本地缓存结构可能随版本调整，生产部署建议保留定时备份。

---

## 页面与功能一览

| 入口 | 路径 | 核心能力 |
| --- | --- | --- |
| **创作启动台** | `/` | 打开即达主页面：四大工作台快速入口、「最近画布项目 / 最近商品套图任务」一键续做、灵感提示词画廊 |
| **无限画布** | `/canvas` | 多画布项目管理、节点拖拽缩放、连线引用、打组、小地图、撤销重做、插件扩展与 ZIP 导入导出 |
| **商品套图** | `/ecom` | 5 步电商套图流水线（上传 → 分析 → 确认规划 → 并发生成 → 完成），含 25 模板、6 大平台规则与 1,173 套内置套图库 |
| **多图到多图** | `/batch` | 快捷词批量处理（淘宝 SKU 图、尺寸标注、多场景图），支持先预览前两张再确认批量，结果成组放回画布 |
| **生图工作台** | `/image` | 文生图、多参考图编辑、历史生成日志与自定义脚本调用 |
| **视频创作台** | `/video` | 首尾帧 / 全能参考视频生成、任务轮询与历史记录 |
| **提示词库 & 我的资产** | `/prompts`、`/assets` | 开源提示词检索收藏，图片/视频/文本资产沉淀与跨设备同步 |
| **管理后台** | `/admin` | 仅管理员可见：用户管理、邀请码控制、存储配额、AI 用量统计、审计日志与数据库备份 |

---

## 核心特性与二开亮点

### 1. 电商商品套图工作台（`/ecom`）
- **完整 5 步商业流水线**：支持最多 30 张商品实拍图与 10 张可选风格参考图（支持拖拽上传），多模态模型自动识别材质结构并生成「全局风格锁 + 可编辑分镜清单」。
- **三种策划模式**：AI 智能规划、25 种商业模板自选、服务端只读托管的 **1,173 套全品类分镜套图库**（免登录即可浏览检索）。
- **稳定性与工作流打磨**：支持 1/2/3 路并发选择（默认 2 路）、发送前 1536px 参考图等比压缩、502/503/504 瞬时错误自动重试 1 次、结果页单张「改词重绘」、ZIP 打包下载、IndexedDB 本地草稿与最近任务自动持久化，以及**单张/整套一键连线送入无限画布精修**。

### 2. 多图到多图批量工作台（`/batch`）
- 快捷词驱动与拖拽多图上传，先预览前两张原图结果确认无误后再批量处理。
- 同步采用可折叠左侧配置栏 + 底部吸底主操作栏，内置淘宝 SKU 图、尺寸标注、多场景图三个快捷词并支持自定义保存。

### 3. Apple HIG 视觉与交互统一
- **直达主页 + 左上角登录**：取消未登录强制跳转登录页，访客打开即进入主页面（仅 `/admin` 强制鉴权）；顶部导航与画布左上角提供苹果黑「登录 / 账号菜单」入口。
- **清爽导航与全站统一材质**：顶部导航精简为「创作区 / 资料库」分组胶囊态与高饱和毛玻璃顶栏；全站统一 Apple HIG 语义层级（亮色 `#F5F5F7` + 纯白卡片、暗色 `#111216` 深石板底 + `#1A1C22` / `#22252E` 抬升卡片 + 工作室靛蓝主色与纯净中性文字）、毛玻璃弹窗遮罩与卡片微浮微交互。

### 4. 服务端存储、AI 代理与管理后台（`server/`）
- 基于 Hono + SQLite（`better-sqlite3`），支持账号登录、模型配置/画布/日志/资产跨设备同步与每日自动备份。
- 服务端 AI 代理（`/api/ai/proxy`）确保 API Key 仅保存在服务端不暴露到浏览器，支持同域名多渠道/多密钥精准匹配，并采用 Node 原生 `http/https` 实现长超时与非流式响应完整缓冲。

---

## 目录结构

```text
.
├── web/                     # 前端应用（Vite 7 + React 19 + Ant Design 6 + Tailwind CSS v4）
├── server/                  # 存储、鉴权、管理后台、AI 代理与只读套图库服务（Hono + SQLite）
│   └── assets/              # 内置 1,173 套只读电商套图库（builtin-suites.db）
├── docs/                    # 文档站点
├── plugins/                 # 画布扩展插件与 SDK
├── LICENSE                  # 项目 MIT 许可证（保留原作者与二开版权声明）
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

启动后访问 `http://localhost:3000` 即可直接进入创作启动台；点击左上角 **「登录」** 可初始化首个管理员账号，并在右上角齿轮（配置）中填入 OpenAI / Gemini 兼容渠道的 `Base URL` 与 `API Key`。

### 方式二：Docker Compose 部署

```bash
docker compose up -d
```

- 默认映射端口 `3000`，数据持久化在 `server-data` 卷中；如需 HTTPS 自动反代请参考 `docker-compose.https.yml` 与 `Caddyfile`。

### 服务端常用环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | 后端服务监听端口 |
| `DATA_DIR` | `./data`（容器内 `/app/data`） | SQLite 数据库、上传文件与备份存放目录 |
| `INVITE_CODE` | 空 | 设置后开放邀请码注册；留空则仅管理员可在后台创建账号 |
| `SESSION_TTL_DAYS` | `30` | 登录会话 Cookie 有效天数 |
| `BACKUP_KEEP` | `7` | 每日自动数据库备份保留份数 |
| `ECOM_SUITES_DB_PATH` | `server/assets/builtin-suites.db` | 内置电商套图库只读 SQLite 路径 |

---

## 致谢与开源协议

本项目采用 **[MIT License](LICENSE)** 开源发布。

衷心感谢以下开源项目为本项目提供的底层架构与领域知识基础：
- **[basketikun/infinite-canvas](https://github.com/basketikun/infinite-canvas)**（MIT License）—— 本仓库的上游原型项目，提供了无限画布、节点编排、插件系统与多模态创作基础框架。
- **[linbei0/EcomGen](https://github.com/linbei0/EcomGen)**（MIT License）—— 为 `/ecom` 商品套图工作台提供了电商模板清单、平台规范、分镜策划契约及 1,173 套内置套图数据源。

完整的原始版权声明与许可条款请查阅 [LICENSE](LICENSE) 与 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。
