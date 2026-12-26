# 开发与发布

[项目首页](README.md) · [CI 运行记录](https://github.com/James-FE/Paper-Reading-Room/actions/workflows/ci.yml) · [变更记录](CHANGELOG.md)

## 从 GitHub 开始

用 Node.js 24，从最新 `origin/main` 开分支。本机 Codex 提交代码、测试及相关文档并开 PR。GPT 审查差异和 CI，在用户明确授权后合并并执行[主站发布](docs/DEPLOY.md)。只需提交链接、影响范围和测试缺口。纯文档更新无需上线。

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 本机预览，使用内存数据库 |
| `npm run check` | 重新构建、验证 Worker 并运行 Node 测试 |
| `npm run check:public` | 对 Git 暂存快照检查常见私人文件、真实配置及密钥特征 |
| `npm run verify:site -- "../hosted-checkout"` | 仅在另有托管预览副本时，比对核心 Worker、静态资源、SQL 和 D1 绑定名 |

Windows PowerShell 若限制执行 npm.ps1，可将 npm 换为 npm.cmd。`npm run build` 和预览用的 `bash scripts/build.sh` 都会重建 dist，不要在其中保存手工修改或备份。日常 Cloudflare 发布不需要额外的托管副本或跨仓库比对。

## 同步代码的两种方式

**默认走 PR**。先看 `git status --short`，保留现有改动。从最新 main 创建分支，按 [Agent 约定](AGENTS.md) 提交、推送并核查该 SHA 的 CI。若同时维护托管预览，只合并可公开的改动，保留各环境独立配置。

**直接同步 main**。仅用于经授权直接提交的任务。`npm run sync` 不适用于 PR 分支。先逐个暂存并核对准备公开的文件，示例中的路径换成实际修改。

```powershell
git add -- README.md docs/DEPLOY.md
git diff --cached
npm.cmd run sync -- --dry-run
npm.cmd run sync -- "更新主站发布说明"
```

最后一行会执行检查、提交并推送到指定公开仓库的 main，随后验证远端提交号。只支持该仓库标准 HTTPS 或 SSH 地址，使用本机 Git 身份。预演不提交、不联网推送。脚本不会自动暂存文件。未暂存的改动、未跟踪文件、错误仓库或远端分叉会阻止提交。若提交已生成但推送失败，请先核对 git status、git log 与远端差异，保留本地提交，解决冲突后正常推送。不要强推。使用 PR 时直接走标准 Git 分支流程。

## 测试和发布

[CI](.github/workflows/ci.yml) 使用只读仓库权限。Windows 与 Linux 检查公开文件、构建和 Node 测试。Linux 另用虚构 D1 绑定试构建并比较两种构建的核心 Worker。Chromium 在本地模拟环境跑端到端测试。上述检查都不读取生产密钥。PR 和非 main 分支跳过发布。

仅改 `.md` 的推送会跳过 `release`，保留测试。其他符合条件的 main 推送或手动运行可进入生产审批。审批后重新构建、核对 main SHA，只有调用独立发布模块的步骤接收生产配置和令牌。修改模块时先用 `node --test tests/deploy-publish.test.mjs` 验证。详见[上线与故障处理](docs/DEPLOY.md)。

公开文件检查只覆盖常见模式，提交前需人工检查差异。推送后的 CI 无法撤回已公开的信息。真实密钥一旦误传，应先吊销或轮换，再处理历史记录。

网页改动用测试数据检查搜索、中英文切换、评分和刷新恢复。同步或备份改动再检查两台设备编辑、冲突处理和 JSON 往返。异常时暂停写入，保留数据副本。代码回退和数据库恢复分别决策。

## 浏览器端到端测试

准备 Node.js 24，首次运行或 Playwright 锁定版本更新后，在项目根目录执行以下命令。基本运行和单元测试仍无需安装额外依赖。

```powershell
npm.cmd ci --ignore-scripts
npx.cmd playwright install --only-shell chromium
npm.cmd run test:e2e
```

Linux CI 使用 `npx playwright install --with-deps --only-shell chromium`。若已有兼容的 Chromium，可通过环境变量 E2E_CHROMIUM_PATH 指定本地可执行文件，跳过浏览器下载。运行时使用回环地址和操作系统分配的临时端口。每个用例启动一个全新的本地预览进程和内存 SQLite 数据库。跨设备使用不同浏览器上下文，导入测试另开空数据库。

| 用例 | 关键断言 |
| --- | --- |
| 浏览与检索 | 通过 DOI 找到指定论文，切换语言及对照视图，键盘切换论文 |
| 标注与续读 | 评分、理由、笔记、标签、已读、收藏，在刷新和新会话后保持一致 |
| 断网重连 | 两个会话分别修改评分和理由，重连后两端看到相同结果 |
| JSON 往返 | 实际点击下载和文件选择器，在另一空库导入，刷新复核 |
| 手机尺寸 | 在 390 × 844 视口打开论文、翻到下一篇再返回列表 |

仅使用合成记录。测试走实际浏览器、页面、Worker 接口和本地 SQLite 适配层。尚未覆盖真实 Cloudflare 身份登录、线上 D1 或 OneDrive 客户端。失败截图和追踪文件位于 test-results，不要推送到公开仓库。CI 每次自动执行 Chromium 测试。

## 正式发布

本节仅用于 **GitHub Release 下载包**。用户要求更新 Cloudflare 正式站时，走[主站发布流程](docs/DEPLOY.md)，无需改包版本、建标签或制作 ZIP。

1. 从 main 创建版本改动。按语义化版本规则选定尚未发布的版本，例如用 `npm version 1.0.1 --no-git-tag-version` 同步更新两个包文件。编写 releases/v1.0.1.md 和 CHANGELOG.md，按正常流程提交到 main。不要提前创建标签。
2. 确认同一提交的 Linux、Windows、Chromium 检查通过。在 [GitHub Release 流水线](https://github.com/James-FE/Paper-Reading-Room/actions/workflows/release.yml) 选择 Run workflow、main，输入同一版本号（带 v 前缀）。仅在明确要发布正式版本时操作。
3. 流水线检查标签、版本、说明，重跑 Windows、Linux、Chromium 三项任务。测试全部通过后，对该次提交用 git archive 打包并解压复测。仅发布任务具备写入 GitHub Release 所需的仓库权限。若 main 已前移，先核对新版后再发。
4. 查看 [Releases](https://github.com/James-FE/Paper-Reading-Room/releases)，确认标签指向测试过的提交，下载命名 ZIP 并核验 SHA256SUMS.txt。工作流会自动回读资产并校验。若发布后验证失败，先查 GitHub 是否已经创建标签、草稿或正式版。保留已发布版本及其标签，修复后发新的补丁版本。

普通 push、PR 和 CI 手动重跑都不会创建 Release。发布包只从 Git 已跟踪文件生成。该操作不登录 Cloudflare、不部署站点、不读取用户数据库。
