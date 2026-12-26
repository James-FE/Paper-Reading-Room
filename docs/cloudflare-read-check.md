# Cloudflare 只读检查接入清单

手动工作流固定为 `production` 和 `check`，不提供发布选项。仅 main 上的仓库所有者首次运行可进入受保护的计划与核验任务。CLI 仅在指定工作流显式传入 `--check-only` 时启用生产适配器。计划与 CI 阶段禁止 Cloudflare 请求，只有最后一步映射三个环境密钥。L0 跳过全部线上读取，L1 需同 SHA 的 CI 通过及环境审核，其他级别停止。禁止将真实配置、记录、书签或令牌写入仓库和日志。

## 受保护的 production 环境

- 沿用已有 main 和操作人限制。所有者核实 Time Travel 后，还须记录最近一次成功备份时间和隔离恢复抽检结果。仅配置定时任务不足以完成 E01。检查工具不读取备份。
- Environment Secret `CF_SITE_READ_TOKEN` 仅限目标账户，授予 Workers Scripts Read 和 Access: Apps and Policies Read。核对该账户全部相关区域的 Zone Read 与 Workers Routes Read。区域可见性不完整时停止。参见[权限表](https://developers.cloudflare.com/fundamentals/api/reference/permissions/)。
- 独立 Environment Secret `CF_D1_READ_TOKEN` 仅授予目标账户 D1 Read。所有者须评估同一账户其他库的可见范围。无需任何写入、恢复、部署权限或身份 Cookie，不提供邮箱密钥值或微软授权。
- production 环境变量 `DEPLOY_BASELINE` 为 JSON，包含实际部署的 Git 完整 SHA `stable` 与活动版本完整 UUID `version`。仅在独立审核和干净构建等价后才可附加 [review](deployment-classification.md)。由所有者登记，禁止同名仓库或组织变量替代。检查与跳过均不推进基线。
- Environment Secret `CF_CHECK_CONFIG` 是一个 JSON 对象。重复上述 `stable`、`version` 与可选 `review`，并填写下表。不要在测试或构建时注入。

| 字段 | 所有者独立核对的值 |
| --- | --- |
| `account`、`zones` | 账户 ID、该账户完整的区域 ID 数组，均为 32 位小写十六进制 |
| `domain`、`accessApp`、`ownerHash` | 主站完整 workers.dev 主机名、账户级自托管 Access 应用 UUID、所有者登录邮箱去首尾空白转小写后的 SHA-256 小写十六进制 |
| `catalogVersion`、`directory` | 私有目录 Worker 活动 UUID 与经核对的目录索引文件 SHA-256 |
| `config` | 严格按[配置结构](../cloudflare/wrangler.example.json)填写主站名、固定入口、兼容日期、主站子域开启、预览关闭、唯一 DB 名称和 UUID、唯一 ASSETS 服务名。不要附加钩子或路由 |

## E02 只读演练

1. 待 E01 完成且获得明确只读授权，再审查接线变更。计划和核验任务须绑定 production 并使用同一受控基线，固定目标和 check 模式。仅最终只读步骤映射三个 Secrets，显式接入只读请求接口。禁用调试、缓存和产物上传。验证 L0 跳过和已审核 L1 通过 CI 后仅检查。没有合适目标时保留待验证状态。
2. 在核验任务的无凭据步骤预置可信官方 Wrangler 到 `$RUNNER_TEMP/node_modules/wrangler`。普通 Linux CI 已按[唯一版本配置](../scripts/deploy/toolchain.mjs)独立安装并运行 `node --test tests/deploy-wrangler.mjs`，使用虚构绑定。CI 与手动工作流的临时目录不共享。升级须人工复核包来源、完整性、兼容日期和 CLI 输出，禁止追踪 latest。
3. [本地试构建](https://developers.cloudflare.com/workers/wrangler/commands/workers/#deploy)只接受固定参数和 `--dry-run --outdir`。临时目录仅复制散列一致的入口、Worker 与受限配置，隔离凭据并[禁用遥测](https://developers.cloudflare.com/workers/wrangler/system-environment-variables/)。Linux CI 与生产试构建均通过 Python 3 和 libseccomp 对 Wrangler 进程及其子进程限制网络。只允许本地 Unix 套接字，禁用 io_uring，启动前自检 IPv4 与 IPv6 套接字均被拒绝，隔离失败即停止。阻止时仅记录预定义阶段名和可用的 HTTP 状态码，不输出任何请求或响应内容。检查单个 JS 模块、语法、身份校验及目录标记，计算输出散列。此检查不能证明代码语义等价。

## 证据范围

- [部署列表](https://developers.cloudflare.com/api/workers/deployments/methods/list/)首项是活动部署。两次核对两个服务各自唯一 100% 版本，检查[绑定和兼容日期](https://developers.cloudflare.com/api/workers/legacy/scripts/versions/methods/get/)、[账户子域](https://developers.cloudflare.com/api/workers/subdomains/methods/get/)、[脚本子域和预览](https://developers.cloudflare.com/api/workers/legacy/scripts/subdomain/methods/get/)、[定时触发器](https://developers.cloudflare.com/api/workers/scripts/schedules/methods/get/)、[自定义域](https://developers.cloudflare.com/api/workers/domains/methods/list/)、[区域](https://developers.cloudflare.com/api/zones/methods/list/)和[路由](https://developers.cloudflare.com/api/workers/routes/methods/list/)。[脚本内容](https://developers.cloudflare.com/api/workers/legacy/scripts/content/methods/get/)中的目录 meta 指针须匹配登记与本地静态清单。未读取线上私有文件，不能独立证明其字节内容。
- [Access 应用](https://developers.cloudflare.com/api/zero-trust/access/applications/methods/list/)仅支持精确主机名及[单一邮箱允许策略](https://developers.cloudflare.com/api/zero-trust/access/applications/policies/methods/list/)。不探测正式站。分页清单须能在一页内证明完整。仅对 Workers 自定义域名接口，若空数组缺少分页信息，须对主站和目录服务分别按 service 查询，三次结果都为空且已有字段无矛盾，并要求登记与实时完整 Zone 清单均为空。拒绝、非空、冲突或其他清单证据不足均阻止。还需所有者确认没有超出此范围的入口。
- 核对 [D1 库身份](https://developers.cloudflare.com/api/d1/methods/get/)。[查询接口](https://developers.cloudflare.com/api/d1/methods/query/)使用 POST，仅发送固定 SELECT。独立统计三表，按主键每页 50 行，要求主库响应和零写入，前后重复统计并逐条比较。每条查询前后独立读取[当前书签](https://developers.cloudflare.com/api/d1/time-travel/methods/get-bookmark/)，整轮必须一致。REST 查询没有逐页书签，也没有跨请求快照保证。[内部维护也可推进书签](https://developers.cloudflare.com/d1/reference/time-travel/)，此时保守阻止。书签格式仅接受已核对的示例形态，元数据缺失或格式改变须重新审核。记录和书签只留内存。
- 目录检查支持本地 JSON 页面及已测 Wrangler 静态模板，拒绝动态插值、注释中的假指针和未使用的目录。SHA 在适配器内部核对，试构建不传 CLI 不支持的 `--message`。本地构建通过不能证明线上脚本格式、真实权限、运行时兼容性或接口可见范围。
