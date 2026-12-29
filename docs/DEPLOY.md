# 主站发布与私有目录同步

[M1.10-B 发布记录](../HANDOFF.md#正式部署回执)覆盖首次生产目录变量自动写入及读回。后续升级前独立归档当前完整的 `dist/assets`、`dist/server` 和对应提交。已有译文的版本不能仅靠重建旧英文索引恢复。先按[私有暂存说明](../scripts/catalog/reading/README.md#私有目录与发布前核验)确认保留历史资源，再运行 `npm run catalog:check`。缺少回退资源时停止上传。

**一般更新只需看这段和本次 PR。** 本机 Codex 写代码、测试、开 PR。GPT 审差异和 CI。用户明确同意合并并上线后，GPT 合并，等新 `main` 的检查通过，在 [Actions → CI](https://github.com/James-FE/Paper-Reading-Room/actions/workflows/ci.yml) 对这次提交批准一次 `production`，最后核对发布摘要。

**先判断是否需要上线。** 仅修改 Markdown 文档时，三项检查照常运行，生产发布自动跳过。仅更新本机维护工具且站点产物未变时，等三项检查全部通过，再取消等待审批的工作流。取消后整次运行会显示 Cancelled，请分别查看测试和 release 的结果。

[首次上线记录](https://github.com/James-FE/Paper-Reading-Room/actions/runs/51926104162) · [工作流](../.github/workflows/ci.yml) · [发布模块](../scripts/deploy/publish.mjs) · [专项测试](../tests/deploy-publish.test.mjs)

### 可直接复用的短指令

| 给谁 | 发什么 |
| --- | --- |
| 本机 Codex | 按 AGENTS.md 从最新 main 实现〈需求〉。补测试并开 PR，只报链接、影响和未测项，不合并、不上线。 |
| GPT 审查 | 审查 PR #N 的差异和 CI。只列阻塞项、未测项和结论，等我确认再合并发布。 |
| GPT 上线 | 确认合并已审查的 PR #N 并发布主站。核对新 main 的 CI，批准一次，按改动验收并简报。 |

## 按改动选择操作

| 改动 | 该做什么 |
| --- | --- |
| 纯 Markdown 文档 | 整次推送只改 `.md` 文件（含子目录，忽略大小写）时，三项检查照常运行，`release` 自动跳过。混合提交、测试代码和手动运行保留原审批规则。 |
| 界面、主站 API、发布工具，且目录与表结构不变 | 走下方主站流程。只改发布工具时，按需求决定是否实发验证。 |
| 新会议、论文、导读、分片或编译规则影响目录 | 对照构建产物 `dist/assets/catalog/directory/`。索引变了，先按[目录升级](CLOUDFLARE.md#静态资源升级)单独发布并验证私有目录，再执行下方的私有目录指纹同步。仅批准主站无法上传论文。 |
| SQL 迁移、身份策略、备份服务 | 另列影响、回退办法和授权范围。分别看[数据库](DATABASE.md)、[个人部署](CLOUDFLARE.md)、[每周备份](../onedrive-worker/OPERATIONS.md)。主站任务不处理这些变更。 |
| 用户要下载版、标签和校验文件 | 走 [GitHub Release](../CONTRIBUTING.md#正式发布)。站点维护里程碑与下载版分开管理，不用据此修改 npm 版本或创建标签。 |

## 谁负责哪一步

1. **本机 Codex** 从最新 `origin/main` 开分支，集中修改和补测试。检查暂存差异，运行 `npm run check:public`、`npm run check`。改交互再跑[浏览器测试](../CONTRIBUTING.md#浏览器端到端测试)。提交并开 PR，报告未测项，不自行批准生产。
2. **GPT** 先看 PR 文件清单、关键补丁和对应提交的 CI。核实是否影响目录、D1、身份、备份及发布入口。只展开有疑点的上下文和失败步骤。给出阻塞项或可合并结论。仅获审查授权时停在 PR。
3. **用户决定是否上线**。明确授权可一次涵盖合并、正式发布和验收。若 PR 新增提交，先审增量。超出原授权范围时重新确认。合并时锁定已审查的 PR 头提交。仅授权合并时不批准生产。
4. **GPT** 取合并后的 `main` SHA，找到对应 CI。确认 Linux、Windows、Chromium 成功，且目标是最新 `main`，选择 **Review deployments → production → Approve and deploy**。这是唯一一次环境审批。不要批准旧运行、其他提交或其他环境。
5. **GPT** 核对同一运行中 `release` 成功，摘要显示对应提交、前一版本、`Published` 新版本、`100% traffic` 和 `Access redirect verified`。报告结果及实际未测项。PR 绿色、版本上传成功、标题显示 CI 成功都不能单独证明已上线。

### 最省 Token 的交接

- Codex → GPT 传一行即可。例如 `PR #N · head <短 SHA> · 改了什么 · 目录/数据/登录/备份影响 · 测试结果及缺口`。已有 PR 描述时只发链接和新增信息。
- GPT 优先通过 GitHub 读差异和任务状态。只有审批、现场核验或工具缺失时才打开浏览器。相同提交的成功检查直接复用。合并后的 CI 由 GitHub 自动执行，不额外手动触发。
- 回执用一行。例如 `main <SHA> · CI <链接> · Worker <版本前缀> / 流量 · Access · 数据与备份核验范围 · 遗留项`。不要复制完整日志、历史交接或论文集。

## 网站架构与发布边界

| 位置 | 职责 |
| --- | --- |
| [app/](../app/) 与 [worker/index.js](../worker/index.js) | 浏览器负责阅读、筛选、离线队列与同步。Worker 提供网页、目录代理和阅读 API。[编译器](../scripts/compile.mjs) 将网页与服务端合成 `dist/server/index.js`。 |
| [cloudflare/entry.mjs](../cloudflare/entry.mjs) | 生产唯一主站入口。Cloudflare Access 登录后，入口核对已验证邮箱与 `OWNER_EMAIL`，再以固定个人身份调用内部 Worker。不要单独公开内部入口。 |
| [catalog/](../catalog/) 与 [私有目录 Worker](../cloudflare/catalog.mjs) | 主站通过 `ASSETS` 服务绑定取目录，目录用 `FILES` 读取静态分片。目录构建和主站构建共用源码，部署目标分开。 |
| [D1](DATABASE.md) 与 [备份 Worker](../onedrive-worker/OPERATIONS.md) | 主站通过 `DB` 保存历史和阅读位置。独立 Worker 每周日北京时间 03:00 备份 SQL 到 OneDrive。浏览器每日 JSON 另行运行，不能恢复完整历史。 |

## 维护发布模块时再读

- **调度归 CI**。push、PR 和手动运行都会测试。Linux 用虚构 D1 绑定做 Wrangler 4.177.0 试构建。生产任务只接受仓库所有者在 `main` 上发起的 push 或手动运行，要求触发人一致且 `run_attempt == 1`。审批后检出指定 SHA、无生产凭据构建，再检查远端 `main` 是否仍指向该 SHA。
- **密钥只给最后一步**。保留 `production` 的分支和审核人限制。`CF_CHECK_CONFIG` 映射到 `SITE_SETTINGS`，含 `account/config/domain/directory`。配置须与替换 D1 占位符后的[模板](../cloudflare/wrangler.example.json)一致。`CF_WORKER_DEPLOY_TOKEN` 映射到 `CLOUDFLARE_API_TOKEN`，权限限主站。轮换时按新到期日更新个人提醒，建议提前一周。不要贴出值、在本机用真凭据试跑或向测试传递密钥。
- **发布归模块**。`node scripts/deploy/publish.mjs` 检查绑定、域名及本地目录索引，读取独占 100% 流量的旧版本并检查匿名首页跳转。用 `versions upload --keep-vars` 上传，确认新 ID 有效且旧版本仍在线，再按新 ID 切换 100% 流量。每隔 3 秒复核，最多 6 次。模块不查询 D1，不修改 Access、域名、目录或备份。修改后用 `node --test tests/deploy-publish.test.mjs` 和模拟输入验证。
- **旧流程已退役**。无需 E02 分级、基线登记、历史构建比对、全量读库或第二次审批。不要恢复旧的可复用生产工作流。`CF_CHECK_CONFIG` 沿用原名。

## 验收与故障处理

- 日常先看发布摘要，再按改动抽查。匿名首页跳转只能证明登录挑战存在。登录后的搜索、跨届续读、同步要单独验证，写入测试放在本机模拟库。
- 若用户要求核验现有数据和备份，在批准前记录主站绑定、备份版本及定时计划，按[只读核对](DATABASE.md#只读核对)获取三表计数和历史最大版本。切流后比对，结果只留内存。计数一致不能证明逐行相同，定时计划正常不能证明备份已恢复成功。有差异先查并发阅读或同步。
- 若代码待发布期间 main 又合入纯文档，旧运行的 SHA 已过期。获准后从最新 main 手动新建 CI。其他未发布情况先查触发人、分支、运行次数和 SHA。密钥缺失查环境映射，目录不符查索引，登录检查失败查 Access。不要跳过校验。
- 若出现 `Verification incomplete`、超时或切流后失败，**先查 Cloudflare → 主站 → Deployments 的实际版本和流量**。已切换就先核验，别重复写入。需要回退时核对上一版本和对应目录，经确认后回退主站。数据库恢复另行决定。修复后使用新的 main 推送或在 main 上新建 CI 运行，旧运行的 Re-run 不会发布。

## 私有目录指纹同步

主站仍只审批一次。普通变量 `production / CATALOG_DIRECTORY_SHA256` 记录已验证的目录。仅在变量不存在时使用原 `CF_CHECK_CONFIG.directory`。不要创建同名组织或仓库变量，以免混淆 Actions 变量来源。空值、格式错误、Worker 指向其他目录、索引缺失或内容不符均阻止发布。原 Secret 和部署令牌不变。只要目录及所需分片没有变化，跳过目录上传和变量同步。

| 当前任务 | 本机命令 | 写入范围 |
| --- | --- | --- |
| 上传前检查完整暂存目录 | `npm run catalog:check` | 离线检查 |
| 复核线上资源或排查上次执行结果 | `npm run catalog:verify` | 只读，发现差异时提示需要同步 |
| 已获授权并完成上传，准备切换主站 | `npm run catalog:sync` | 内含完整核验，仅在必要时写入目录变量并读回 |

三条命令都不会上传目录或部署主站。常规同步无需先跑一遍线上只读核验。切换前保留上一版完整文件清单，尤其要检查旧 Worker 单独引用的 `members` 和 `legacy` 分片。仅核对旧索引无法发现这些文件的遗漏。

### 本机流程

只在已审查的目标提交运行。先按[目录升级](CLOUDFLARE.md)生成完整 dist，保留旧版资源及回退点。涉及正文时先完成[许可和独立暂存检查](../scripts/catalog/reading/README.md#私有目录与发布前核验)。M1.10-B 先保留既有两版目录，再加入译文和新索引。目录哈希变更须单独授权上传，完成 catalog:sync 后才能发布匹配的主站。暂存后不要重新构建。可设置 CATALOG_DIST 指向已有 dist 目录，必须同时包含匹配的 server/index.js 和 assets。不要将私人目录提交到 Git。

离线运行 `npm run catalog:check` 核对源码、Worker、所有分片哈希、保留索引的论文顺序和正文指纹。members 和 legacy 也按编译产物校验。仅在明确授权后单独执行原有私有目录上传流程。若不确定是否已上传，先只读检查。

线上操作需要以下本机准备。

- 使用项目 Node 环境，在可信终端准备 Wrangler 4.177.0（npx 离线缓存），检查登录账号及两个 Worker 的部署读取权限。
- 安装官方 [cloudflared](https://developers.cloudflare.com/cloudflare-one/tutorials/cli/)，加入 PATH 或将 CLOUDFLARED_BIN 设为其可信绝对路径。设 CATALOG_ORIGIN 为核实的主站 workers.dev HTTPS 地址，不带尾斜杠，也可追加 `-- --origin "$origin"`。按需启用 NODE_USE_ENV_PROXY=1。
- 通过进程环境 GITHUB_TOKEN 提供本仓库 production 普通变量所需的 Environments 权限。只读核验只需读权限，同步需要写权限。不要将凭证写入命令或仓库。

```powershell
npm run catalog:verify
# 仅在已获配置同步授权后使用，可直接运行，内含完整核验
npm run catalog:sync
```

Wrangler 登录与 Access 会话独立。首次或缓存过期时，cloudflared 会打开系统默认浏览器，请在六分钟内完成授权，随后自动继续。短期会话由官方 CLI 管理。若超时或中途失效，先重新运行只读核验。若缓存被提前撤销，使用官方 CLI 按会话失效流程重新登录，再核实所有者权限。无需复制 Cookie 或令牌。

程序直接请求主站 HTML 和所有暂存文件，最多四路并发，拒绝重定向。请求超时或限流时有限重试，等待过长则停止。核验前后对比两项 Worker 部署、主站索引和普通变量。摘要中 requests 为主站 HTTP 请求次数，githubReads 为变量查询次数，logins 为 CLI 登录发起次数。核验失败时检查对应路径、权限和版本，保留旧资源。只有同步模式才会在需要时创建或更新变量并读回。若写入结果不明，先只读检查，禁止盲目重试。暂停并发发布，检查和写入不具备事务隔离。

变量就绪后再触发匹配的主站发布。旧主站不读取此变量，发布失败仍保留双版本目录。回退时先恢复已核验的旧主站及对应目录指针，保留双版本资源。若变量指向未完成的另一版本，工具将停止，由所有者核实发布记录并恢复原变量值（首次创建前为不存在）。不修改 Secret。不要在目录切换期间并发审批其他主站提交。
