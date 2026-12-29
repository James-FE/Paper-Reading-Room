# 论文阅览室

[![CI](https://github.com/James-FE/Paper-Reading-Room/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/James-FE/Paper-Reading-Room/actions/workflows/ci.yml)

一个面向个人选题的中英双语论文阅读工具。按研究方向找论文，按会议日程看整场，用评分、标签和笔记整理下一步想读、想复现的工作。

[本机试用](#本机试用) · [使用指南](#使用指南) · [数据与备份](#数据与备份) · [主站发布与 Agent 交接](docs/DEPLOY.md) · [新建与迁移](docs/CLOUDFLARE.md) · [项目交接](HANDOFF.md) · [变更记录](CHANGELOG.md)

## 收录范围

| 会议 | 本库收录 | 浏览入口 |
| --- | ---: | --- |
| KDD 2026 | 1,407 篇 | 10 个研究方向、63 个小方向、会议赛道、录用批次、口头报告与海报 |
| CogSci 2026 | 390 条 | 研究方向、口头报告、闪电报告、海报、专题研讨会与工作坊 |

共 **1,797 条**，均提供中文标题、中文摘要和两问导读。CogSci 从 1,131 条会议记录中初筛出与 AI 相关的候选，包含会议活动，尚未逐条核实论文篇幅。其中 374 条已匹配官方日程，另外 16 条可通过「未匹配日程」查看。详见[数据来源与收录口径](docs/CATALOG.md)。

**CogSci 阅读覆盖**　390 条记录中，308 条至少有一位作者关联机构，235 条覆盖全部作者。可在「组合筛选」按机构和所在国家或地区缩小范围，再叠加关键词。[M1.10-B](https://github.com/James-FE/Paper-Reading-Room/pull/19) 已上线，38 篇提供双语正文，共 17 节引言和 31 节结论。现有 128 段均可逐段对照，其中 15 段经过定向校订。其余记录可按页面提示前往原文。

## 使用指南

在「会议与年份」展开会议，选择年份。年份从新到旧排列，旁边显示收录数量。窄屏上点击顶部的会议名即可打开同一侧栏。切换会议后，每届分别保留上次阅读的论文、检索词和筛选条件。

### 找适合复现的论文

以 KDD 2026 为例，先重置筛选，再按以下步骤操作。

1. 展开「组合筛选」，将作者人数的最少和最多都填为 2，署名机构数最多填 1。查看预计命中数，再点击「应用」。
2. 当前数据下有 **45 篇**符合条件。再选择「时序研究」，范围缩小至 **8 篇**。
3. 展开小方向继续筛选，或点击列表顶部的条件标签单独取消限制。一篇论文可以属于多个方向，父级按论文去重。未筛选时显示总数，筛选后显示「命中数 / 总数」。

| 组合条件 | 使用说明 |
| --- | --- |
| 作者人数 | 两届均可用。上下限可单独填写，留空表示不限 |
| 署名机构数 | KDD 根据署名估算并去重。指定数量时排除未知，也可单独查看机构未知的论文。CogSci 单独按机构线索筛选 |
| 作者机构 | CogSci 可搜索机构名称、部分原始署名缩写及国家或地区。同类多选取并集，跨类和其他条件取交集。数量按论文去重 |
| 会议赛道、录用批次 | KDD 可用，可与研究方向、日程和兴趣评分叠加 |
| 兴趣评分 | 两届均可按未评分、已评分、分数区间或具体分数筛选 |

作者与机构数量只能帮助初筛团队规模。判断个人能否复现，还要核对作者贡献、代码、数据和算力需求。

CogSci 在作者名旁用编号关联机构。展开「作者与机构」可核对 OpenAlex 作品及作者档案，会议展示或其他版本的署名仅作线索。国家或地区指机构所在地。摘要后的引言和结论可独立展开。中文、EN、对照同时控制摘要与正文，对照模式按自然段排列。中文为 HY-MT 机器翻译，缺失或待核时显示英文，研究引用请以原文为准。仅有定位时请查看原文。公开构建不附带章节文件，详见[本地处理与私有目录构建](scripts/catalog/reading/README.md)。

### 按会议日程看整场

- **KDD** 可按时段和场次浏览口头报告或海报。可搜索 `TS-Memory:`，从论文详情进入对应场次。
- **CogSci** 在「官方日程」先选报告类型，再选中文主题。选择「闪电报告 → 决策策略与有限理性」，可按手册顺序阅读 FT.12 的 4 篇已收录论文。海报支持主题与场次交叉筛选。
- **看整场** 会清除其他筛选，按手册编号、报告时间或展板顺序列出本库收录的同场内容。CogSci 海报还可选择「同场同主题」。

闪电报告的中文主题由阅览室根据[官方手册](https://cognitivesciencesociety.org/wp-content/uploads/2026/07/Podium-CogSci-2026-program-FINAL.pdf)中 52 场、436 条报告的题目归纳，供浏览参考。菜单保留官方编号，只展示本库有记录的 46 场、193 篇。菜单篇数仅统计本库收录。

### 从初读到选题清单

切换「中文」「EN」或「对照」，结合摘要阅读两问导读 **“这篇论文在研究什么问题？”** 和 **“这个问题为什么还没解决？”**。难点解读可能包含推断，可展开「查看英文依据」并回到原文核实。论文及摘要权利归各自权利人所有。

- 在论文详情添加多个标签，例如「复现候选」「公开数据」。展开或收起侧栏「我的标签」，点击标签查看本届对应论文。不同会议可以复用同一个标签名。
- 编辑论文标签时取消选中，只影响当前论文。在侧栏确认删除标签，会从本届所有相关论文移除，包括筛选结果以外的论文。
- 用 1–10 分记录兴趣，写下理由和笔记。结合收藏、已读状态和兴趣分布，回顾哪些研究问题值得继续跟进。

## 本地科研工具

网站负责阅读、筛选、收藏和管理。[论文采集工具](scripts/catalog/reproducibility/README.md) 调查全文、代码、数据及算力证据。[实验复现助手](scripts/local-experiments/README.md) 提供单独使用的阶段计时与显存测量。两者使用仓库外的 `PAPER_TOOLKIT_HOME`，默认位于用户主目录下的 `Paper-Toolkit`。

网站不执行训练，也不管理 CUDA、Python 或科研依赖。由本机 Codex 和本地工具完成实验检查、适配、训练和评估。网站构建只读取经审查的公开事实与来源链接，不读取科研目录。

CogSci 2026 的 390 篇论文和 KDD 2026 时间序列预测方向的 84 篇论文可在论文解读下方展开「复现条件」。在「组合筛选」中勾选官方代码、公开数据、公开实验材料、优先调查候选或明确障碍，可与研究方向、关键词和评分取交集。未调查的论文不显示该区域。公开数据可能只有部分标注、处理结果或图表数据，优先调查仅表示值得核查。

## 本机试用

准备 Git 和 Node.js 24（含 npm）。基础构建只需 Node。完整测试另需 Python 3.10+ 标准库（模拟翻译）。[本机增量翻译说明](scripts/catalog/reading/TRANSLATION.md)。

```sh
git clone https://github.com/James-FE/Paper-Reading-Room.git
cd Paper-Reading-Room
npm run check
npm run dev
```

打开 [本地阅览室](http://127.0.0.1:4173)，按 Ctrl+C 停止。端口被占用时运行 `npm run dev -- --port 4174`。Windows PowerShell 可将 `npm` 换为 `npm.cmd`。[浏览器端到端测试](CONTRIBUTING.md#浏览器端到端测试)另需 Playwright 和 Chromium。

本机服务只监听回环地址，使用模拟身份和内存数据库。重启进程后模拟数据库清空，浏览器可能仍保留缓存。请使用测试数据，勿将本机服务暴露到公网。

## 数据与备份

| 要保留的内容 | 存放位置与备份方式 |
| --- | --- |
| 论文、翻译、导读、方向与日程 | 随源码和[论文集清单](catalog/manifest.json)构建，论文标识用于关联个人记录 |
| 当前评分、兴趣理由、笔记、标签、已读与收藏 | 在「导出与备份」下载全库或当前届 JSON，可用于恢复，也兼容旧版 KDD 备份 |
| 历史版本与每届阅读位置 | 保留 D1 完整 SQL 备份。JSON 不含阅读位置，CSV 和 Markdown 适合分析及整理笔记 |
| 尚未同步的编辑 | 留在原设备的浏览器中。迁移或清理缓存前，逐台联网、核对冲突并确认同步完成 |

浏览器可按日写入用户授权的本地同步目录，关闭网页后无法继续写入。另行部署的[每周备份 Worker](onedrive-worker/OPERATIONS.md)在每周日北京时间 03:00 将明文 SQL 保存到个人 OneDrive 应用文件夹，无需电脑开机。请保护备份文件和目录权限。

[数据库表结构](docs/DATABASE.md) · [备份与恢复](HANDOFF.md#备份与恢复) · [离线核对 JSON](scripts/verify-migration.mjs)

## Cloudflare 生产架构

个人站由 Cloudflare Access 保护。主站完成身份校验后，分别访问只读论文目录和个人阅读数据库。

```mermaid
flowchart LR
  Reader[浏览器] --> Access[Cloudflare Access] --> App[主站 Worker]
  App -->|ASSETS| Catalog[私有目录 Worker]
  Catalog -->|FILES| Assets[Static Assets]
  App -->|DB| D1[(D1 阅读记录)]
  D1 --> Backup[每周备份 Worker] --> Drive[OneDrive]
```

- **按需加载**　打开会议时加载该届列表索引，阅读时按需获取正文，每片最多 80 篇。首次全文检索再加载该届搜索数据。论文数据与主站程序分别构建。
- **访问控制**　生产入口为 [cloudflare/entry.mjs](cloudflare/entry.mjs)，通过服务绑定访问[私有目录](cloudflare/catalog.jsonc)。请勿直接公开部署 [worker/index.js](worker/index.js) 或单独暴露编译后的内部入口。
- **已有站点更新**　使用 [主站发布流程](docs/DEPLOY.md)。索引与所需分片均未变时复用私有目录。目录变更须先获授权上传，再按[目录核验与同步](docs/DEPLOY.md#私有目录指纹同步)运行 `npm run catalog:sync`，无需手改 Secret。建表与迁移另行执行。

## 开发与维护

本文介绍 `main` 功能。推送和 PR 均运行 Linux、Windows、Chromium 检查。只改 `.md` 的推送自动跳过生产审批。仓库所有者向 `main` 推送其他改动或手动发起主站 CI 后，需在 `production` 批准一次才会发布主站。查看 [CI 记录](https://github.com/James-FE/Paper-Reading-Room/actions/workflows/ci.yml) 中的 `release` 摘要确认实际上线版本。工作空间预览和 [GitHub Release 下载包](https://github.com/James-FE/Paper-Reading-Room/releases) 各自独立。

| 任务 | 入口 |
| --- | --- |
| 开发、审查与上线 | [Agent 约定](AGENTS.md) · [主站发布说明](docs/DEPLOY.md) · [发布模块](scripts/deploy/publish.mjs) |
| 新增会议或年份 | [批量收录流程](HANDOFF.md#批量新增一届会议) · [数据规范](docs/CATALOG.md) |
| 修改导航、筛选或标签 | [页面](app/index.html) · [会议与日程](app/library.js) · [组合筛选](app/team.js) · [我的标签](app/tags.js) · [闪电报告主题](app/cogsci-flash.js) |
| 排查同步或备份 | [同步与冲突处理](app/sync.js) · [浏览器备份](app/backup.js) · [数据库迁移](drizzle/) · [云端备份](onedrive-worker/) |
| 构建、测试与交接 | [构建程序](scripts/compile.mjs) · [自动化测试](tests/) · [浏览器测试](e2e/) · [贡献指南](CONTRIBUTING.md) · [维护约定](AGENTS.md) |

公开仓库只提供配置示例和占位符。请勿提交个人阅读记录、生产备份、目录授权、真实部署配置或密钥。
