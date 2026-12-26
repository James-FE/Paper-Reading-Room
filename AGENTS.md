# 论文阅览室 Agent 工作约定

公开主仓库为 [James-FE/Paper-Reading-Room](https://github.com/James-FE/Paper-Reading-Room)。先看用户本轮目标。只讨论、审查或整理私人笔记时不改仓库。用户明确限定本机工作时不推送。

## 最短工作路径

- **本机 Codex 开发**。核对工作树和最新 `origin/main`，保留他人改动。功能或发布模块修改默认开分支和 PR，补对应回归测试。用户明确要求直接更新仓库的纯文档小改可直接提交 main。只暂存本次文件，检查差异，运行 `npm run check:public` 和 `npm run check`。交互变更再跑 `npm run test:e2e`。同步 GitHub 后核对远端 SHA 及对应 CI，不强推。
- **GPT 独立审查**。从 PR 链接查文件清单、关键差异和该提交的 Linux、Windows、Chromium 结果。只读相关代码与失败日志。指出具体风险和未测项。新提交只复核增量。未获合并或上线授权时，停在相应步骤前。
- **获准上线后**。按[主站发布说明](docs/DEPLOY.md)核对已审查的提交、合并后的 main 和对应 CI。只批准一次 `production`，以发布任务摘要和针对性验收为准。纯文档不部署。CI 没有路径过滤，文档提交也可能出现待审批任务。
- **交接只传增量**。PR 或提交链接、测试与缺口、是否涉及目录或数据。上线后补运行链接、版本前缀、流量和已核验范围。已有结果不重跑，不默认读整份交接、论文集或历史日志。

## 按需阅读

- 发布模块与故障处理见 [docs/DEPLOY.md](docs/DEPLOY.md)。审批和密钥映射在 [ci.yml](.github/workflows/ci.yml)，发布逻辑在 [publish.mjs](scripts/deploy/publish.mjs)。无需 E02 登记，也不用手动部署主站。
- 本机测试、可选预览比对和 GitHub Release 见 [CONTRIBUTING.md](CONTRIBUTING.md)。仅在明确要求发行下载包时创建标签。功能变化更新 [CHANGELOG.md](CHANGELOG.md)，流程变化同步对应说明。
- 新会议看 [HANDOFF.md](HANDOFF.md#批量新增一届会议)。数据结构变更追加编号迁移，保留旧迁移与导入兼容性。主站发布不执行迁移，也不更新私有目录、Access 或独立备份。
- 公开仓库只放示例配置。不提交生产标识、登录信息、密钥、阅读记录、导出、备份、日志或构建产物。不要用生产数据做写入测试。
