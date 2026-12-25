# 论文阅览室

[![CI](https://github.com/James-FE/Paper-Reading-Room/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/James-FE/Paper-Reading-Room/actions/workflows/ci.yml)

[接手项目](HANDOFF.md) · [新增会议](HANDOFF.md#批量新增一届会议) · [开发与测试](CONTRIBUTING.md) · [变更记录](CHANGELOG.md) · [维护约定](AGENTS.md)

论文阅览室是一个单人使用的中英双语选题工具。可以从研究方向或会议日程进入，读摘要、看英文依据，回答「为什么感兴趣」，再用 1–10 分评分和笔记积累自己的选题清单。

## 已收录的会议

| 会议 | 规模 | 可用的浏览方式 |
| --- | ---: | --- |
| KDD 2026 | 1,407 篇 | 10 个研究方向、63 个小方向、赛道、录用批次、口头报告和海报 |
| CogSci 2026 | 390 条 AI 候选 | 时序、游戏与博弈、大模型等研究方向，以及已匹配的会议日程 |

两届共 1,797 条，均含中文标题、中文摘要和两问导读。两问分别解释论文研究什么问题、作者当时面临什么困难。译文是初读辅助，难点可能包含推断，引用时请核对原文。CogSci 的 390 条来自 1,131 条会议记录的初筛，含会议活动，尚未逐条确认篇幅。[数据来源和筛选口径](docs/CATALOG.md)

- **找方向**　展开大类再选小类。论文可跨方向归类，父级按论文去重。筛选后显示「当前命中数 / 该分类总数」。
- **看整场**　在论文详情点击场次，清除其他过滤条件，按日程次序查看本库收录的同场内容。试试在 KDD 搜索 `TS-Memory:`，或在 CogSci 搜索 `Co-Overcooked`。
- **接着读**　每届独立保存阅读位置和筛选条件。支持搜索、兴趣分布、收藏、已读、标签、笔记、历史版本、离线队列及冲突核对。
- **带走记录**　可导出全库或当前届 JSON，并兼容旧版 KDD 备份。CSV 和 Markdown 用于分析。需要完整历史和阅读位置时请另外备份 D1。

## 当前部署

以下记录为静态资源迁移前的部署基线。2026-12-25 已将 [应用版本 3b94978](https://github.com/James-FE/Paper-Reading-Room/commit/3b9497889bf22842714302e08f4ec99964d82097) 部署到原有 Cloudflare Worker，并通过双会议、身份验证、云同步和原记录验收。个人站受 Access 保护。仓库不保存个人站登录信息或生产数据库。合并 GitHub、更新工作空间预览、部署个人站和创建 [Release](https://github.com/James-FE/Paper-Reading-Room/releases) 是独立操作。

| 目的 | 入口 |
| --- | --- |
| 交给下一位 GPT | [项目交接、验收基线和批处理流程](HANDOFF.md) |
| 更新现有站点或部署新站 | [Cloudflare 分场景操作](docs/CLOUDFLARE.md) |
| 查阅数据与恢复方案 | [D1 表结构](docs/DATABASE.md) · [备份选择](HANDOFF.md#备份与恢复) · [离线比对 JSON](scripts/verify-migration.mjs) |
| 电脑关机后备份 | [每周 SQL 备份与恢复](onedrive-worker/OPERATIONS.md) · [独立 Worker 源码](onedrive-worker/) |
| 本机试用 | 下方命令启动模拟账号和内存数据库 |

## 本机试用

准备 Git 和 Node.js 24（含 npm）。构建和基础测试只用 Node 内置模块。浏览器端到端测试另需 [Playwright 与 Chromium](CONTRIBUTING.md#浏览器端到端测试)。以下命令适用于 Windows PowerShell。

```powershell
git clone https://github.com/James-FE/Paper-Reading-Room.git
cd Paper-Reading-Room
npm.cmd run check
npm.cmd run dev
```

打开 [本地阅览室](http://127.0.0.1:4173)，按 Ctrl+C 停止。macOS 和 Linux 将 npm.cmd 换成 npm。若端口被占用，可运行 `npm run dev -- --port 4174`。

本机预览只监听回环地址。重启进程会清空模拟数据库，浏览器可能仍保留缓存，建议用单独的浏览器配置文件和测试数据。请勿将本机预览暴露到公网，或将其作为唯一备份。

## 仓库内容

- [论文集清单](catalog/manifest.json) 列出各届数据、来源和分片校验值。构建时把论文写入独立的 Workers Static Assets。打开会议时加载该届列表，阅读时每片最多 80 篇，首次全文检索才加载该届搜索数据。详见[多会议数据约定](docs/CATALOG.md)。
- `app/index.html` 和 `app/library.js` 提供界面、交互和论文集切换。中译及问题解读用于初读，引用和判断研究缺口时请核对原文。数据来源见页面的「查看数据来源与说明」。论文及摘要权利归各自权利人所有。
- `app/sync.*` 和 `app/backup.*` 负责离线队列、冲突处理及按日备份。
- `worker/index.js` 是原托管环境的请求处理与 D1 接口，依赖受信任的身份上下文。**禁止直接将该入口或编译产物单独公开部署。**
- `cloudflare/entry.mjs` 为个人部署增加 Cloudflare Access 身份校验，通过 ASSETS 服务绑定访问[私有论文目录](cloudflare/catalog.jsonc)。主站配置见 `cloudflare/wrangler.example.json`。
- `drizzle/` 保存空库结构。启用数据库绑定名 `DB`。原站项目标识已在 `.openai/hosting.json` 中替换为占位符，个人部署不需要填写。
- `scripts/` 和 `tests/` 提供构建、校验、本机预览、模拟数据库和自动化测试。

## 维护边界

推送和 PR 会触发 Windows、Linux、Chromium 检查，不会自动部署。每次更新生产前先保留可恢复的私有 SQL 备份。浏览器的 OneDrive 功能写入用户授权的本地同步目录，网页关闭后不能持续写入。独立部署的云端 Worker 每周日北京时间 03:00 将三张应用表及索引以明文 SQL 保存到个人 OneDrive 应用文件夹，无需打开浏览器。不要把生产备份、个人记录、目录授权、真实部署配置或密钥放入公开仓库。
