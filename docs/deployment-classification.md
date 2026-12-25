# 本地版本分类（M1.1）

在干净、已审核的源码根目录使用 Node 24 和支持 `--no-lazy-fetch` 的 Git。两个参数分别是已确认的稳定提交和目标提交，均须是本地已有的完整 40 位 SHA。工具不会查找线上版本、更新基线或执行部署。

```sh
node scripts/deploy/plan.mjs <stable-sha> <target-sha>
```

同一有效提交直接返回 L0 / SKIPPED。不同提交先按两棵树的完整差异判断，重命名检查新旧路径。运行逻辑、配置、依赖、构建脚本以及本工具和工作流变更要求独立审核（L3）。目录或分桶变化归 L2，交由 M2 处理。以上均提前阻止，不执行变更后的构建代码。

对允许的路径，从 Git 对象分别提取干净输入到临时目录，检查入口、构建代码和分桶代码，执行本地构建。逐一比较静态文件路径和 SHA-256，包括目录、查找表、旧 ID 和成员映射。静态差异归 L2。仅文档或测试变化且 Worker 相同归 L0。仅内嵌样式变化归 L1 / CHECK，仍需兼容性检查。无法解释、缺少历史或不能复现的构建归 UNKNOWN。BLOCKED 退出码为 1，无强制放行参数。

命令行仅输出摘要。模块的 `plan(stable, target)` 还返回已构建的静态清单。workerHash 和 entryHash 分别对应本地生成的 Worker 和入口源码，不代表最终上传包。

`npm run check` 包含临时仓库回归。完整克隆还应运行 `node --test tests/deploy-history.mjs` 回放固定 README 差异，普通 CI 在 Linux 和 Windows 上执行两项。源码 ZIP 无需 Git 历史。
