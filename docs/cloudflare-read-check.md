# 主站发布

## 日常更新

1. 提交到 main。CI 运行 Linux、Windows、Chromium 测试，并用虚构的 D1 绑定执行 Wrangler 试构建。分支和拉取请求只运行测试。
2. 在 Actions 的 CI 运行中核对提交及改动。只有仓库所有者发起的 main 推送或手动运行可以进入 production。确认发布时，在 Review deployments 中批准一次。无需上线时拒绝该任务。旧提交在批准后若已落后于 main，流程会停止。
3. 发布任务只上传主站版本，保留现有变量和密钥，按上传返回的版本 ID 分配流量。它不会发布目录服务、修改登录策略、执行 D1 查询、运行迁移或变更备份。发布前后检查匿名请求是否重定向到 Cloudflare Access。该检查无法替代登录后实际的阅读测试。

## 一次性配置

保留 production 的 main 限制和审核人。发布任务只使用两个环境密钥。

- `CF_WORKER_DEPLOY_TOKEN` 用于读取部署状态和发布主站版本。优先限定为主站 Worker Editor，按有效期轮换。
- `CF_CHECK_CONFIG` 复用已有设置。只读取 account、config、domain 和 directory。配置必须与 cloudflare/wrangler.example.json 替换 D1 ID 后一致。无需登记 Git 基线或修改 review。更换目录时须先独立部署并验证目录及其索引，再同步 directory。

## 维护与验证

在 [CI 工作流](../.github/workflows/ci.yml) 中维护测试、审批条件、提交校验和密钥注入。只有通过审批且提交仍为 main 最新版本时，才调用 [publish.mjs](../scripts/deploy/publish.mjs)。更新目录、数据结构、身份或备份逻辑时单独审核。

运行 `node --test tests/deploy-publish.test.mjs` 可用虚构配置测试发布流程。Linux CI 使用 Wrangler 4.177.0 和随机 D1 ID 执行 `versions upload --dry-run`，校验生成的入口文件。不要用真实凭据在本地运行发布命令。

## 错误和回退

查看运行摘要中的提交、发布前版本前缀和核验状态。若上传或流量检查失败，先在 Workers 的 Deployments 查看当前活动版本，确认实际状态再操作。必要时由所有者确认后回退到摘要对应的上一版本。回退代码不会恢复 D1 数据。备份继续由原有独立计划维护。修复后从 main 新建一次 CI 运行。
