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

科研目录由 `PAPER_TOOLKIT_HOME` 指定，使用仓库外的绝对路径，未设置时为 `~/Paper-Toolkit`。例如在 PowerShell 当前窗口设置

```powershell
$env:PAPER_TOOLKIT_HOME = Join-Path $HOME 'Paper-Toolkit'
```

采集结果存放在该目录的 `reproducibility/kdd-2026-tf/`。其中 cache/ 保存原始响应与全文，results.json、results.csv、candidates.csv、report.md 和 reproduction-plans.md 位于同级。比较时只读 baseline-a4/results.json。首次迁移先复制旧集合目录并核验文件数量、长度和 SHA-256，把原 A4 输出另存到 baseline-a4/，保留更早的基线。确认能从新缓存离线导出后再清理旧副本。请勿提交科研文件。

只用已有缓存离线重新生成报告，执行

```sh
python -B scripts/catalog/reproducibility/collect.py --offline
```

下列命令分别用于保留离线快照、联网补查和生成审查包。

```sh
python -B scripts/catalog/reproducibility/collect.py --offline --snapshot
python -B scripts/catalog/reproducibility/collect.py --enrich
python -B scripts/catalog/reproducibility/collect.py --offline --package
```

- `--offline` 只读已有采集缓存并重算输出。可用 `--snapshot` 留存 offline.json 供另行对照。已有快照不会覆盖。
- 默认复用成功和失败的请求缓存。中断后用原命令继续。同一目录只开一个进程。`--retry-failed` 重试失败请求，成功但无匹配的搜索结果仍复用。
- `--enrich` 只为未取得全文的记录补查 Semantic Scholar 提供的公开链接、OpenAlex 开放位置和较短的 arXiv 标题查询。附加记录使用 .oa.json，不覆盖原始文本。仅接受白名单 HTTPS 地址，禁用重定向，遇 401、403 或 429 暂停对应主机。不自动注册或使用个人邮箱。PDF 上限 24 MiB，其他响应上限 3 MiB。arXiv 间隔至少 3.1 秒，其他来源至少 1.1 秒。PDF 子进程限时 90 秒，无 OCR。
- `--package` 需要 baseline-a4/results.json 和集合目录内独立准备的 summary.md、migration.md、cleanup.md。三份说明与生成的 comparison.md、results.csv、results.json 一起写入同目录的 M1.8-A4.1-review.zip。打包前核对敏感信息。
- experiments.py 关联原始 README 命令、文件树、数据文件及参数。计划只引用已有命令。缺失参数、不同阶段的显存和未能区分的对照实验需要人工复核。依赖、选参风险及参数映射均单独记录，不替代训练验证。

- 同一数据集、子集和预测长度下，按 README 顺序列出有依据的阶段命令。多个备选命令有歧义时不自动拼接。运行前需复核工作目录、参数和检查点路径。
- static_checks.py 在存在实验配置且 GitHub 文件树完整时，按该树版本最多补查 5 个公开源码文本。记录模型加载失败后切换预测方法的风险、缺失的同包模块和数据文件证据。离线模式只查已缓存的文件。发现缺失的入口依赖时将 A 调整为 B。模型替代路径需在实际运行时检查加载日志。
- 配置的 inputs.status 区分 format_match（清单文件名与入口相符）、conversion_required（格式不同）、missing_files（缺文件）、unknown。公开镜像、仓库附加文件和可条件生成的分割文件分列。文件名匹配无法验证内容、版本、划分或图结构。

## 可选的 SOMEF Core

文件树中的根目录及子目录依赖文件分别记录在 code.dependencies.status 和 paths，证据保留在 code.evidence.dependencies。默认由标准库读取根目录 requirements.txt，将清单地址与去重声明保留在 code.dependencies.url 和 packages。未解析的文件仍记录存在性，CSV 的提取数量为 unknown。不解析版本兼容性，不展开其他文件或 URL。采集和导出不依赖 SOMEF 或 NLTK。

另建 Python 3.11 虚拟环境安装 `pip install somef-core==0.0.2`（[MIT](https://pypi.org/project/somef-core/0.0.2/)），提前配置 NLTK 的 wordnet、stopwords 和 punkt_tab，并执行 `somef_core configure -a`。首次联网采集时使用

```sh
python -B scripts/catalog/reproducibility/collect.py --somef /absolute/path/to/somef_core
```

只向本机可信 CLI 提供临时目录内的 requirements.txt，超时 60 秒。仅使用能在原文件逐行核对的包声明，不安装论文依赖，不根据依赖改变分级。缓存按仓库和清单内容区分。指定 `--somef` 时才额外写入 code.somef，优先复用已有分析。

[实验复现助手](../../local-experiments/README.md) 独立运行，负责本地测量。采集工具不会启动训练。

## 字段口径

- collect.py 使用已有目录加载器。全文需通过标题加作者或 DOI 关联，下载后再匹配 PDF 首页。未命中不代表资源不存在。
- sources.py 只读公开文件树、项目说明、引用文件和每仓库最多两个入口文本。evidence.py 用论文声明与仓库标题、DOI、arXiv 标识反向核对。作者姓名仅供辅助。代码状态、来源归属、入口证据分开保存。未搜索整个互联网的第三方实现。文件树命名仅作推断，进入 A 还需 README 命令与文件对应或脚本中出现训练或评估操作。
- 数据集按实验语境、表格或运行参数归一。实际使用和提及分列。public_verified 表示原始目录或镜像存在具名公开文件，public_likely 只表示有公开声明。application_required、private、unknown 不视为已取得。数据版本、使用许可、完整下载和作者划分须另核。全部主要数据采用严格的完整清单或明确单基准规则。
- 硬件区分设备容量、实际训练与推理占用、模型大小、峰值、最低要求。表格粘连修复保留表头与推断标记。明确最低要求不超过 8 GB 或至少 48 GB 分别提示低资源或高门槛，仅用于筛查。设备容量和实际卡数不决定最低配置。
- report.py 按代码、数据、算力分别记录证据。A 要求官方实现、可追溯入口、至少一个已核公开基准且无已知关键阻断。硬件未知保留待核。B 有部分资源，C 有明确不可用的核心资源，D 信息不足。A 不保证复现。

参考 [RSEF](https://github.com/SoftwareUnderstanding/RSEF) 的反向引用、[SOMEF](https://github.com/KnowledgeCaptureAndDiscovery/somef) 的文件及片段证据、[TFB](https://github.com/decisionintelligence/TFB) 与 [Time-Series-Library](https://github.com/thuml/Time-Series-Library) 的基准命名。实验关联规则独立编写，依赖声明可直接使用 SOMEF 输出。

## CogSci 调查与网站展示

保留 `PAPER_TOOLKIT_HOME/reproducibility/kdd-2026-tf/results.json` 的 84 篇旧结果，以下命令只读取这份文件。第一次调查运行第一行。已有缓存时只运行第二行。

```sh
python -B scripts/catalog/reproducibility/cogsci.py
python -B scripts/catalog/reproducibility/cogsci.py --offline
```

- 范围固定为 CogSci 2026 的 390 篇。按 eScholarship 标识和永久链接定位，校对标题和作者。arXiv 另核首页标题，预印本可能与会议版不同。未匹配时仍查目录摘要。平台请求失败或受限时跳过，可在本机各来源的 `requests.json` 查看状态。
- 用标题和摘要识别行为任务、计算模型、语言模型等可重叠的线索。招募提示只针对重做被试实验。仅在明确提到设备或运行耗时时展示算力，不能推断最低要求。实验入口按文件及说明定位，未执行。按论文明确给出的链接核对 GitHub、OSF 的文件目录。仅提及数据集、无法访问、仅有占位文件都不算公开数据。
- CogSci 优先调查要求作者代码、有公开数据文件、有入口或公开材料且未发现明确限制。仅有图表数据或合成示例时保留链接，不列入优先候选。合成示例不计入公开研究数据。公开文件可能为处理结果，不能推断完整性或使用许可。数据需申请等直接限制单列为障碍。KDD 使用原调查分级与镜像标识，不重新采集。
- 缓存、带证据的 `results.json` 和候选展示文件 `research-facts.js` 在科研目录下的 `reproducibility/cogsci-2026/`。离线模式只用现有文件，缺失缓存会降低覆盖率。发布前核对条数、链接归属、文件可访问性和敏感信息，仅将审查过的展示文件复制为 `app/research-facts.js`。禁止提交原文、片段、私有链接、缓存或实验记录。
- `npm run check` 校验展示范围和实际 Worker 产物。展示文件编入页面，目录分片不变。无需更新私有目录，不需要网站端 Python、网络采集、训练或额外数据库。未调查的论文没有评级。
