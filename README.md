<h1 align="center">无限画布 (infinite-canvas)</h1>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-111111?style=flat-square" alt="License"></a>
  <a href="https://vite.dev/"><img src="https://img.shields.io/badge/Vite-7-111111?style=flat-square&logo=vite&logoColor=white" alt="Vite"></a>
  <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-19-111111?style=flat-square&logo=react&logoColor=white" alt="React 19"></a>
  <a href="https://hono.dev/"><img src="https://img.shields.io/badge/Hono-Server-111111?style=flat-square&logo=hono&logoColor=white" alt="Hono"></a>
</p>

**无限画布**是一款开源的 AI 视觉创作与电商商品套图工作室平台，将**极简灵感创作台、无限画布节点编排、电商商品套图流水线、多图批量处理、生图/视频工作台、统一模型托管与团队用量计费后台**整合在同一套黑白画廊双主题工作台内。

> [!NOTE]
> **二次开发与开源归属说明**：本项目基于 [`basketikun/infinite-canvas`](https://github.com/basketikun/infinite-canvas)（MIT License）进行二次开发，并在商品套图工作台模块中融合改编了 [`linbei0/EcomGen`](https://github.com/linbei0/EcomGen)（MIT License）的电商模板清单、平台规范、分镜策划契约与 1,173 套内置套图库。完整版权声明与第三方许可请见 [LICENSE](LICENSE) 与 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。

> [!CAUTION]
> 项目仍在持续迭代中，部分实验性功能与本地缓存结构可能随版本调整，生产部署建议保留定时备份。

---

## 页面与功能一览

| 入口 | 路径 | 核心能力 |
| --- | --- | --- |
| **创作首页** | `/` | 居中大创作框（支持输入提示词 + 拖拽/上传最多 4 张参考图，直达无限画布/商品套图/快速生图/AI 视频）、最近项目缩略图续做、支持分类筛选与「做同款 / 进画布」的高清灵感瀑布流 |
| **无限画布** | `/canvas` | 多画布项目封面管理、节点拖拽缩放、连线引用、打组、小地图、撤销重做、插件扩展与 ZIP 导入导出 |
| **套图广场** | `/suites` | 1,173 套全品类电商分镜库（24 大行业、二级细分、真实配色色卡、收藏夹、完整分镜抽屉）与 25 种商业单图模板多选组合，一键带入商品套图台或送入无限画布 |
| **商品套图** | `/ecom` | 5 步电商套图流水线（上传 → 分析 → 确认规划 → 并发生成 → 完成），含 25 模板、6 大平台规则与 1,173 套内置套图库 |
| **AI 婚纱照** | `/wedding` | 基于 `ai-wedding-photo-skill` 的 9 大精选婚纱风格样片、双人/单人/宠物参考照保真、防重复导演分镜策划、先试拍 1 张再整套生成、多平台提示词适配与一键进画布精修 |
| **多图到多图** | `/batch` | 快捷词批量处理（淘宝 SKU 图、尺寸标注、多场景图），支持先预览前两张再确认批量，结果成组放回画布 |
| **生图工作台** | `/image` | 文生图、多参考图编辑、历史生成日志与自定义脚本调用 |
| **视频创作台** | `/video` | 首尾帧 / 全能参考视频生成、任务轮询与历史记录 |
| **提示词库 & 我的资产** | `/prompts`、`/assets` | 开源提示词检索收藏；「我的资产」自动汇聚生图/视频/商品套图/画布全部历史作品与个人收藏库，支持一键进画布、做同款与跨设备云端同步 |
| **管理后台** | `/admin` | 仅管理员可见：用户管理与批量操作、注册与运营（开放/邀请码/关闭三档模式、人工审核、批次邀请码与推广链接、新手默认额度/试用期、全站公告）、统一模型与密钥托管、每日限额、单价估算费用 CSV 报表、存储与备份、审计日志 |

---

## 核心特性与二开亮点

### 1. 极简工作室 UI 与双主题视觉体系
- **极简黑白画廊双主题**：支持 **暗黑工作室模式**（`#0B0B0D` 深底 + `#141418` 卡片 + 纯白主按钮）与 **极净亮色画廊模式**（`#FFFFFF` 纯白画布 + `#F7F7F8` 浅灰卡片 + 纯黑主按钮）一键切换，并同步联动无限画布与全站工作台视觉层。
- **左侧可展开/收起工作室导航栏**：桌面端默认展开显示图标与文字，一键可收起为 `64px` 极简图标栏并带即时文字悬停提示，将登录头像、今日调用额度、主题切换与设置收纳于左下角。
- **首页一句话 + 参考图直达干活**：首页居中创作框支持同时输入提示词并拖拽/上传最多 4 张参考图，按所选模式自动带入「无限画布 / 商品套图 / 快速生图 / AI 视频」；下方直接展示最近画布封面与高清多列灵感瀑布流，悬停即可一键「做同款」或「进画布」。
- **按需懒加载与打包分包**：各工作台路由按需异步加载并拆离核心第三方依赖包，首屏加载更轻快。

### 2. 电商商品套图工作台（`/ecom`）与多图批量处理（`/batch`）
- **完整 5 步商业套图流水线**：支持最多 30 张商品实拍图与 10 张可选风格参考图（支持拖拽上传），多模态模型自动识别材质结构并生成「全局风格锁 + 可编辑分镜清单」。
- **三种策划模式**：AI 智能规划、25 种商业模板自选、服务端只读托管的 **1,173 套全品类分镜套图库**（免登录即可浏览检索）。
- **稳定性与工作流细节**：支持 1/2/3 路并发选择（默认 2 路）、发送前 1536px 参考图等比压缩、502/503/504 瞬时错误自动重试 1 次、结果页单张「一键修图（纯白底 / AI 高清修复 / 去字去水印 / 棚拍提亮 / 换高级场景）」与「改词重绘」、ZIP 打包下载、IndexedDB 本地草稿自动持久化，以及**单张/整套一键连线送入无限画布精修**（无限画布图片节点悬浮条同步内置「一键修图」与一句话快修，并配有全站防白屏错误边界与热更新自动兜底）。
- **多图到多图批量处理**：内置淘宝 SKU 图、尺寸标注、多场景图三个快捷词，支持先预览前两张再确认批量生成。

### 3. 团队级管理后台、统一模型托管与费用核算（`/admin` & `server/`）
- **批量账号分配与安全控制**：支持单个或按前缀/名单批量创建账号，自动生成高强度随机密码并导出 CSV 交付表；支持归属备注、账号到期自动拦截、最近登录时间追踪、强制踢下线与成员自助改密。
- **管理员统一配置模型，前台成员零配置使用**：管理员在后台集中维护上游接口地址、API Key、模型清单与全员默认模型，保存后全员实时生效；真实 API Key 仅存储在服务端 SQLite，永不下发浏览器，并内置域名白名单与私网 SSRF 防护。
- **按人按天调用限额与多维用量统计**：支持设置全员默认每日限额（北京时间 00:00 清零）与单账号专属额度/不限制，自动统计 OpenAI / Gemini 文本、生图、视频调用次数与流式 Token 消耗；成员在左下角账号菜单即可查看今日已用进度。
- **模型单价配置与估算费用报表**：后台支持按人民币 `¥` / 美元 `$` 配置各模型按次或按百万输入/输出 Token 单价，实时核算今日与指定区间估算费用、单价覆盖率，并支持一键导出带 UTF-8 BOM 的汇总与分维度 CSV 报表。

### 4. 服务端存储、AI 代理与跨设备同步（`server/`）
- 基于 Hono + SQLite（`better-sqlite3`），支持画布项目、图片/视频/音频文件本体、我的资产与生成日志跨设备自动同步，退出或切换账号时自动清理本地残留防止串号。
- 服务端 AI 代理（`/api/ai/proxy`）采用 Node 原生 `http/https` 实现长超时与非流式响应完整缓冲，彻底避免大响应超时断流，并支持同域名多渠道/多密钥精准匹配。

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

启动后访问 `http://localhost:3000` 即可直接进入创作首页；点击左下角 **「登录」** 可初始化首个管理员账号，随后进入 **「管理后台 → 模型与渠道」** 集中配置 OpenAI / Gemini 兼容渠道与模型即可全员免配置使用。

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
- **[wenyachen/ai-wedding-photo-skill](https://github.com/wenyachen/ai-wedding-photo-skill)**（MIT License）—— 为 `/wedding` AI 婚纱照工作台提供了 9 套精选婚纱风格体系、实拍风格样片、导演级防重复分镜规范与多平台提示词适配规则。

完整的原始版权声明与许可条款请查阅 [LICENSE](LICENSE) 与 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。
