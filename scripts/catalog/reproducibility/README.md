# 本机复现条件调查

从仓库根目录运行。需要 Node.js 24 读取并校验目录，Python 3.11+ 解析 PDF 与生成报告。工具独立于站点和发布任务。默认只选 KDD 2026 的 `tf`（时间序列预测），按 DOI 忽略大小写去重并校验 84 篇。不会重写目录。

```sh
python -m pip install -r scripts/catalog/reproducibility/requirements.txt
python -B scripts/catalog/reproducibility/collect.py --limit 5
python -B scripts/catalog/reproducibility/collect.py
python -B scripts/catalog/reproducibility/collect.py --retry-failed
python -B scripts/catalog/reproducibility/collect.py --offline
python -B -m unittest discover -s scripts/catalog/reproducibility
```

- 需要联网时只发匿名 GET。第一轮先看目录摘要，用题名前八个词查 arXiv，核对规范化标题和作者。缺失时尝试 Semantic Scholar 的 DOI 映射，要求标题、DOI 一致。仅下载匹配的 arXiv PDF，并核验首页标题。无 OCR。遇到访问限制暂停对应主机，重定向不自动跟随。arXiv 请求间隔至少 3.1 秒，其他主机至少 1.1 秒。元数据和 PDF 分别限制 3 和 24 MiB。
- 用作者声明附近的链接访问仓库。GitHub 只读公开首页、README 和 HEAD 文件树，其他支持的链接仅记录来源。用 Hugging Face 文件目录复用基准数据证据。无需令牌，不执行外部代码，不下载训练数据或权重。
- 默认复用成功和失败记录。中断后运行同一命令即可续跑。`--retry-failed` 重新处理未匹配、下载或解析失败的项目，复用已成功的 HTTP 响应（包括空搜索结果）。`--offline` 从本机缓存重算，要求已有对应论文记录。同一目录只运行一个采集进程。缓存是试验快照，没有自动过期，调查新版本请另存旧缓存后从空目录开始。
- `--collection` 和 `--subject` 可指定其他已有 DOI 及分类标识的集合。扩充 `ALIASES` 和 `MIRRORS` 时同时检查领域关键词的歧义。

## 结果与证据

默认写入已忽略的 `private/reproducibility/kdd-2026-tf/`。小样本在 `sample-5/` 等子目录中，共用上级缓存。报告成本和请求统计覆盖共用缓存，比例按本次选取的论文计算。只在本机保留输出。

- `results.csv` 为带 BOM 的 UTF-8，面向 Excel。多值用竖线分隔。可能触发公式的文本前加单引号。
- `results.json` 每项带 DOI、核查日期、全文匹配来源、仓库证据、数据集、仅提及的名称、资源和分类依据。证据的日期默认沿用论文核查日，独立请求日期见 checks 和镜像记录。confirmed 表示直接观察，inferred 表示规则推断，unknown 表示证据不足。未命中信号均按未知处理。
- `report.md` 汇总覆盖率、请求失败、资源、成本和候选。可把抽查和推广建议写入同目录 `review.md`，再用离线模式生成报告。未抽查时不会自动填入人工结论。

## 解读边界

1. 官方链接要求作者归属语句。仓库可访问但只有说明时保留待核。脚本文件名或 README 命令与文件树匹配只代表可能的入口。许可证、依赖、权重同样只查线索。无独立第三方搜索，无法据此断言作者未开源。
2. 数据集需有实验、结果表或运行参数上下文。每个公开镜像都要有非私有、无申请门槛的文件清单。只有论文列举的数量和识别到的名称相符、均有公开版本且未发现私有或申请限制，才标记主要基准公开。实际实验划分和下载权限仍需核验。
3. 作者硬件、峰值用量和明示最低要求分列。多组记录请按页检查对应实验。训练时间不换算 GPU 小时。
4. 明确私有数据或未公开代码标为障碍。优先调查要求公开实现、训练入口和主要基准公开。多卡、单卡容量至少 48 GB、显式硬件门槛或商业 API 线索会留待核查。其余按已有资源分为部分具备或信息不足。分类用于筛查，不能证明可复现。
