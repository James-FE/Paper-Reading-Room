# 论文阅览室

[![CI](https://github.com/James-FE/Paper-Reading-Room/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/James-FE/Paper-Reading-Room/actions/workflows/ci.yml)

[下载正式版](https://github.com/James-FE/Paper-Reading-Room/releases/latest) · [开发与测试](CONTRIBUTING.md) · [变更记录](CHANGELOG.md) · [项目维护约定](AGENTS.md)

在 KDD 2026 的 1,407 篇论文和 CogSci 2026 的 390 条 AI 候选之间切换。两届均可按研究方向和官方日程交叉筛选。点击「看整场」即可按日程顺序阅读本库收录的同场论文。KDD 保留赛道和录用批次。CogSci 全部 390 条都有中文标题、摘要与两问解读，候选集尚未完成长文核验。逐篇看中英文标题与摘要，先理解作者要解决的问题和难点，再写下自己感兴趣的原因，给出 1–10 分的评价。支持筛选、收藏、标签、跨设备续读、版本恢复和 OneDrive 同步文件夹备份。

**这里是论文阅览室的开发主仓库，起点为可独立构建的第 4 版。** 论文内容随源码提供。个人阅读数据留在各自的浏览器、数据库和私有备份中。仓库没有绑定生产数据库，没有自动部署流程。

| 目标 | 从哪里开始 |
| --- | --- |
| 本机试用 | 按下方命令启动，使用模拟账号和内存数据库 |
| 在自己的 Cloudflare 账号部署 | [部署、导入、验证和回退](docs/CLOUDFLARE.md) |
| 理解数据和同步逻辑 | [表结构、字段、索引及备份范围](docs/DATABASE.md) · [建表 SQL](drizzle/0000_desk.sql) |
| 核对两份 JSON 导出 | [离线校验脚本](scripts/verify-migration.mjs) |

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

- [论文集清单](catalog/manifest.json) 列出各届数据、来源和分片校验值。构建时生成页面索引和按届加载的数据。详见[多会议数据约定](docs/CATALOG.md)。
- `app/index.html` 和 `app/library.js` 提供界面、交互和论文集切换。中译及问题解读用于初读，引用和判断研究缺口时请核对原文。数据来源见页面的「查看数据来源与说明」。论文及摘要权利归各自权利人所有。
- `app/sync.*` 和 `app/backup.*` 负责离线队列、冲突处理及按日备份。
- `worker/index.js` 是原托管环境的请求处理与 D1 接口，依赖受信任的身份上下文。**禁止直接将该入口或编译产物单独公开部署。**
- `cloudflare/entry.mjs` 为个人部署增加 Cloudflare Access 身份校验，配套配置是 `cloudflare/wrangler.example.json`。
- `drizzle/` 保存空库结构。启用数据库绑定名 `DB`。原站项目标识已在 `.openai/hosting.json` 中替换为占位符，个人部署不需要填写。
- `scripts/` 和 `tests/` 提供构建、校验、本机预览、模拟数据库和自动化测试。

## 复核快照

执行 `npm run check` 将生成 `dist/server/index.js`、验证模块并运行测试。原始第 4 版服务端产物的 SHA-256 为 `38cf2514d5f2502f61f1992c7404d4141a55447476c510b0946090bc9cca7c4c`。多会议开发版的产物与该历史快照不同。仅在旧版检出目录时，在 PowerShell 中执行 `Get-FileHash dist/server/index.js` 可核对未改动的快照。新增个人部署入口位于产物外部。

**长期保留数据** 请定期在「导出与备份」下载 JSON，另存到私有位置。GitHub 只保留代码和空库结构。每次推送及 PR 自动触发 Windows、Linux 和 Chromium 测试。正式版本经手动发起、自动验证后发布到 GitHub Releases。站点发布与代码同步分开执行。切勿把真实 JSON、私人 Markdown、CSV、SQL 数据、目录授权或密钥提交到公开仓库。
