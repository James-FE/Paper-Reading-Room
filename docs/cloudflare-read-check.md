# Cloudflare 只读检查接入清单

当前工作流显式使用 `DEPLOY_TARGET=simulation`，不引用真实环境配置。生产适配器仅接受 `production` 与 `check` 的组合，拒绝发布。以下各项留给所有者在独立审查和另行授权后办理。不要把真实值放进仓库、手动输入、模拟变量或工作流输出。

## 受保护的 production 环境

- 核对已有 main 和操作人限制。确认 D1 Time Travel、最近一次成功备份时间及隔离恢复抽检结果。备份异常时暂停。检查工具不读取备份。
- Environment Secret `CF_SITE_READ_TOKEN` 仅限目标账户，授予 Workers Scripts Read 和 Access: Apps and Policies Read。核对该账户全部相关区域的 Zone Read 与 Workers Routes Read。区域可见性不完整时停止。参见[权限表](https://developers.cloudflare.com/fundamentals/api/reference/permissions/)。
- 独立 Environment Secret `CF_D1_READ_TOKEN` 仅授予目标账户 D1 Read。所有者须评估同一账户其他库的可见范围。无需任何写入、恢复、部署权限或身份 Cookie，不提供邮箱密钥值或微软授权。
- 受控 `DEPLOY_BASELINE` JSON 包含实际部署的 Git 完整 SHA `stable` 与活动版本完整 UUID `version`。仅在独立审核和干净构建等价后才可附加 [review](deployment-classification.md)。登记必须由所有者完成，不能推断 main 已上线。
- Environment Secret `CF_CHECK_CONFIG` 是一个 JSON 对象。重复上述 `stable`、`version` 与可选 `review`，并填写下表。不要在测试或构建时注入。

| 字段 | 所有者独立核对的值 |
| --- | --- |
| `account`、`zones` | 账户 ID、该账户完整的区域 ID 数组，均为 32 位小写十六进制 |
| `domain`、`accessApp`、`ownerHash` | 主站完整 workers.dev 主机名、账户级自托管 Access 应用 UUID、所有者登录邮箱去首尾空白转小写后的 SHA-256 小写十六进制 |
| `catalogVersion`、`directory` | 私有目录 Worker 活动 UUID 与经核对的目录索引文件 SHA-256 |
| `config` | 严格按[配置结构](../cloudflare/wrangler.example.json)填写主站名、固定入口、兼容日期、主站子域开启、预览关闭、唯一 DB 名称和 UUID、唯一 ASSETS 服务名。不要附加钩子或路由 |

## 后续接线约束

1. 另行审查现有手动工作流后才能接入 production。计划、CI、执行三处固定相同目标类型，只允许 check。计划与执行使用相同受控基线。L0 跳过，只有 L1 且通过原有 CI 门禁才继续。仅最终受保护的检查步骤使用上述三个 Secrets，禁用调试、缓存和产物上传。
2. 用无凭据步骤在固定 SHA 上运行 Node 24 构建，预置可信官方 Wrangler 到 `$RUNNER_TEMP/node_modules/wrangler`。[唯一版本配置](../scripts/deploy/toolchain.mjs)目前是候选值。接入前复核包来源、完整性、兼容日期和 CLI 输出，升级须评审并重跑测试。禁止自动下载或追踪 latest。
3. [本地试构建](https://developers.cloudflare.com/workers/wrangler/commands/workers/#deploy)只接受固定参数和 `--dry-run --outdir`。临时目录仅复制散列一致的入口、Worker 与受限配置，隔离凭据并[禁用遥测](https://developers.cloudflare.com/workers/wrangler/system-environment-variables/)。由运行环境限制子进程出网。检查单个 JS 模块、语法、身份校验及目录标记，计算输出散列。此检查不能证明代码语义等价。

## 证据范围

- [部署列表](https://developers.cloudflare.com/api/workers/deployments/methods/list/)首项是活动部署。两次核对两个服务各自唯一 100% 版本，检查[绑定和兼容日期](https://developers.cloudflare.com/api/workers/legacy/scripts/versions/methods/get/)、[账户子域](https://developers.cloudflare.com/api/workers/subdomains/methods/get/)、[脚本子域和预览](https://developers.cloudflare.com/api/workers/legacy/scripts/subdomain/methods/get/)、[定时触发器](https://developers.cloudflare.com/api/workers/scripts/schedules/methods/get/)、[自定义域](https://developers.cloudflare.com/api/workers/domains/methods/list/)、[区域](https://developers.cloudflare.com/api/zones/methods/list/)和[路由](https://developers.cloudflare.com/api/workers/routes/methods/list/)。[脚本内容](https://developers.cloudflare.com/api/workers/legacy/scripts/content/methods/get/)中的目录 meta 指针须匹配登记与本地静态清单。未读取线上私有文件，不能独立证明其字节内容。
- [Access 应用](https://developers.cloudflare.com/api/zero-trust/access/applications/methods/list/)仅支持精确主机名及[单一邮箱允许策略](https://developers.cloudflare.com/api/zero-trust/access/applications/policies/methods/list/)。不探测正式站。分页清单须能在一页内证明完整，缺字段、不支持的策略或冲突即阻止。还需所有者确认没有超出此范围的入口。
- 核对 [D1 库身份](https://developers.cloudflare.com/api/d1/methods/get/)。[查询接口](https://developers.cloudflare.com/api/d1/methods/query/)使用 POST，仅发送固定 SELECT。独立统计三表，按主键每页 50 行，要求主库响应和零写入，前后重复统计并逐条比较。每条查询前后独立读取[当前书签](https://developers.cloudflare.com/api/d1/time-travel/methods/get-bookmark/)，整轮必须一致。REST 查询没有逐页书签，也没有跨请求快照保证。[内部维护也可推进书签](https://developers.cloudflare.com/d1/reference/time-travel/)，此时保守阻止。书签格式仅接受已核对的示例形态，元数据缺失或格式改变须重新审核。记录和书签只留内存。
- 离线测试无法证实真实权限、接口可见范围、官方工具兼容性或真实运行效果。未授权前不得运行真实检查。
