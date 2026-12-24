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
