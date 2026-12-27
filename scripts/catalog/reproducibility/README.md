# 本机复现条件调查

只读目录、公开元数据与文本，不运行外部代码，不下载训练数据或权重，不调用语言模型。需要 Node.js 24、Python 3.11+。在仓库根目录操作。

```sh
python -m pip install -r scripts/catalog/reproducibility/requirements.txt
python -B -m unittest discover -s scripts/catalog/reproducibility
python -B scripts/catalog/reproducibility/collect.py --limit 5
python -B scripts/catalog/reproducibility/collect.py --enrich
```

默认选择 KDD 2026 的 tf（时间序列预测），按 DOI 去重，校验 84 篇。其他有 DOI 的集合可指定 `--collection` 和 `--subject`。小样本写入独立的 sample-N 子目录，共用缓存。

## 既有缓存与版本比较

结果留在 `private/reproducibility/kdd-2026-tf/`。覆盖原结果之前，把原 results.json、results.csv、report.md 和 review.md 复制到该目录下的 baseline/。不要移动 cache/。比较过程只读取基线。可选的 baseline/inventory.json 是补查前以 cache/ 相对路径为键、文件字节数为值的 JSON 字典，用于统计新增文件。不要提交这些内容。

```sh
python -B scripts/catalog/reproducibility/collect.py --offline --snapshot
python -B scripts/catalog/reproducibility/collect.py --enrich
python -B scripts/catalog/reproducibility/collect.py --offline --package
```

- `--offline` 只读已有采集缓存并重算输出。补查前使用一次 `--snapshot` 留存 offline.json，分开统计规则和补证净变化。已有快照不会覆盖。
- 默认复用成功和失败的请求缓存。中断后用原命令继续。同一目录只开一个进程。`--retry-failed` 重试失败请求，成功但无匹配的搜索结果仍复用。
- `--enrich` 只为未取得全文的记录补查 Semantic Scholar 提供的公开链接、OpenAlex 开放位置和较短的 arXiv 标题查询。附加记录使用 .oa.json，不覆盖原始文本。仅接受白名单 HTTPS 地址，禁用重定向，遇 401、403 或 429 暂停对应主机。不自动注册或使用个人邮箱。PDF 上限 24 MiB，其他响应上限 3 MiB。arXiv 间隔至少 3.1 秒，其他来源至少 1.1 秒。PDF 子进程限时 90 秒，无 OCR。
- `--package` 要求完整基线，只打包 report.md、comparison.md、results.json、results.csv 和 candidates.csv。这两份 CSV 使用 UTF-8 BOM，防止公式误读。review-a2.md 的内容会写入报告，分享前检查抽查笔记与公开证据片段，简单的敏感信息检测无法覆盖所有格式。

## 字段口径

- collect.py 使用已有目录加载器。全文需通过标题加作者或 DOI 关联，下载后再匹配 PDF 首页。未命中不代表资源不存在。
- sources.py 只读公开文件树、项目说明、引用文件和每仓库最多两个入口文本。evidence.py 用论文声明与仓库标题、DOI、arXiv 标识反向核对。作者姓名仅供辅助。代码状态、来源归属、入口证据分开保存。未搜索整个互联网的第三方实现。文件树命名仅作推断，进入 A 还需 README 命令与文件对应或脚本中出现训练或评估操作。
- 数据集按实验语境、表格或运行参数归一。实际使用和提及分列。public_verified 表示原始目录或镜像存在具名公开文件，public_likely 只表示有公开声明。application_required、private、unknown 不视为已取得。数据版本、使用许可、完整下载和作者划分须另核。全部主要数据采用严格的完整清单或明确单基准规则。
- 硬件区分设备容量、实际训练与推理占用、模型大小、峰值、最低要求。表格粘连修复保留表头与推断标记。明确最低要求不超过 8 GB 或至少 48 GB 分别提示低资源或高门槛，仅用于筛查。设备容量和实际卡数不决定最低配置。
- report.py 按代码、数据、算力分别记录证据。A 要求官方实现、可追溯入口、至少一个已核公开基准且无已知关键阻断。硬件未知保留待核。B 有部分资源，C 有明确不可用的核心资源，D 信息不足。A 不保证复现。

参考 [RSEF](https://github.com/SoftwareUnderstanding/RSEF) 的反向引用、[SOMEF](https://github.com/KnowledgeCaptureAndDiscovery/somef) 的文件及片段证据、[TFB](https://github.com/decisionintelligence/TFB) 与 [Time-Series-Library](https://github.com/thuml/Time-Series-Library) 的基准命名。独立编写规则，无新增运行依赖。
