# 开发与发布

[项目首页](README.md) · [CI 运行记录](https://github.com/James-FE/Paper-Reading-Room/actions/workflows/ci.yml) · [变更记录](CHANGELOG.md)

## 从 GitHub 开始

每次从最新的 main 开始。将网站改动、测试和说明放在一起提交。涉及同步冲突、备份格式、身份认证或数据库结构时，建议走分支和 PR，写清测试和回退方法。CI 运行时不读取生产数据，不发布站点。main 没有由本流程强制开启合并限制。

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 本机预览，使用内存数据库 |
| `npm run check` | 重新构建、验证 Worker 并运行 Node 测试 |
| `npm run check:public` | 对 Git 暂存快照检查常见私人文件、真实配置及密钥特征 |
| `npm run verify:site -- "../hosted-checkout"` | 比较刚构建的两个 dist 目录中的 Worker、SQL 和 D1 绑定名 |

使用 Node.js 24。Windows PowerShell 如限制执行 npm.ps1，可将 npm 换成 npm.cmd。跨平台构建使用 npm run build，托管构建使用 bash scripts/build.sh。两者都会重建 dist，不要在其中保存手工修改或备份。两个项目的真实身份配置应当不同，因此产物核对只比对应用代码、迁移文件和绑定名，不比较项目 ID 或数据库行。

## 同步代码的两种方式

在对话中委托开发时，按 [AGENTS.md](AGENTS.md) 在同次任务内提交、验证和报告。当前托管环境和 GitHub 各有独立仓库。直接从其他工具修改托管端，或只在本机保存文件，不会自动推送到这里。若双方有独立修改，应先合并差异，不能用旧快照覆盖较新的提交。

在具备 Git 推送权限的个人克隆中，可以使用以下可选命令。先逐个暂存并核对准备公开的文件，示例中的路径换成实际修改。

```powershell
git add -- app/sync.js tests/desk.test.mjs CHANGELOG.md
git diff --cached
npm.cmd run sync -- --dry-run
npm.cmd run sync -- "修复离线同步并补充回归测试"
```

最后一行会执行检查、提交并推送到指定公开仓库的 main，随后验证远端提交号。只支持该仓库标准 HTTPS 或 SSH 地址，使用本机 Git 身份。预演不提交、不联网推送。脚本不会自动暂存文件。未暂存的改动、未跟踪文件、错误仓库或远端分叉会阻止提交。若提交已生成但推送失败，请先核对 git status、git log 与远端差异，保留本地提交，解决冲突后正常推送。不要强推。使用 PR 时直接走标准 Git 分支流程。

## 测试和发布

GitHub Actions 对 push、pull_request 和手动运行使用只读权限。Windows 与 Linux 分别执行公开文件检查、构建、模块验证和测试。Linux 额外核对两种构建的 Worker 是否逐字节相同。流水线不会修改仓库，也不会持有 Cloudflare 部署凭据。

公开文件检查只覆盖常见模式，提交前需人工检查差异。推送后的 CI 无法撤回已公开的信息。真实密钥一旦误传，应先吊销或轮换，再处理历史记录。

每次发布前记录最后一个正常的提交及对应的站点版本。网页改动检查搜索、中英文切换、填写评分和理由、刷新恢复。同步或备份改动再检查两台设备编辑、冲突处理和 JSON 往返。只用测试数据。上线后如发现异常，先暂停写入，保留新旧数据副本。可用 git revert 回退代码，单独处理已应用的数据库迁移。不要删除阅读数据来回退代码。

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

1. 从 main 创建版本改动。按语义化版本规则选定尚未发布的版本，例如用 `npm version 1.0.1 --no-git-tag-version` 同步更新两个包文件。编写 releases/v1.0.1.md 和 CHANGELOG.md，按正常流程提交到 main。不要提前创建标签。
2. 确认 CI 通过。在 [GitHub Release 流水线](https://github.com/James-FE/Paper-Reading-Room/actions/workflows/release.yml) 选择 Run workflow、main，输入同一版本号（带 v 前缀）。仅在明确要发布正式版本时操作。
3. 流水线检查标签、版本、说明，重跑 Windows、Linux、Chromium 三项任务。测试全部通过后，对该次提交用 git archive 打包并解压复测。仅发布任务具备写入 GitHub Release 所需的仓库权限。若 main 已前移，先核对新版后再发。
4. 查看 [Releases](https://github.com/James-FE/Paper-Reading-Room/releases)，确认标签指向测试过的提交，下载命名 ZIP 并核验 SHA256SUMS.txt。工作流会自动回读资产并校验。若发布后验证失败，先查 GitHub 是否已经创建标签、草稿或正式版。保留已发布版本及其标签，修复后发新的补丁版本。

普通 push、PR 和 CI 手动重跑都不会创建 Release。发布包只从 Git 已跟踪文件生成。该操作不登录 Cloudflare、不部署站点、不读取用户数据库。
