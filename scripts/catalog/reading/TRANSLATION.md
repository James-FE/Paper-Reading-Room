# HY-MT 本机段落翻译

M1.10-B 已发布 48 节、128 段，其中 15 段应用了定向校订。维护时一起保留英文分片、原始模型缓存、翻译结果和 `corrections.jsonl`。新增正文按下方命令增量翻译，再离线导出并核对校订绑定。指针有变化时按[发布说明](../../../docs/DEPLOY.md)单独升级私有目录。普通阅读无需启动模型。

Academic Radar Stage3 的 m3_dossier.py（fd947da）由项目所有者授权定向移植。沿用 zh_lab_talk_translation_v1 的通用约束、消息封装、SHA-256 内容缓存和有限重试。去掉研究判断、卡片及客户端配置，改用 zh_reading_paragraph_v2，另有 _abbr 缩写提示。最初试译 v1 的缓存不会命中新版本。Python 3.10+，只用标准库，两个项目独立维护。无需导入原项目。模型及容器不在仓库内。

从项目根目录执行，先把 PAPER_TOOLKIT_HOME 指向仓库外的科研目录，默认使用用户主目录下的 Paper-Toolkit。只读 app/reading-index.js 中已有内容指纹和 CC BY 许可的 intro / conclusion 及 reports/M1.9-C-dev/bodies。可用 --bodies 指定其他已核实的英文分片目录。仅开放获取不足以证明允许改编，请核实具体版本的许可、作者和来源。译文属于机器翻译改编，沿用原文署名与许可链接，不替代原文。

```powershell
docker ps
nvidia-smi
# 已有容器停止且资源足够时才启动，避免与其他模型争用
docker start hy-mt15-trtllm
$t = 'scripts/catalog/reading/translate.py'
python -B $t --health
python -B $t --jobs 2
```

日常增量只需最后一条。新增论文先通过英文正文审核并生成对应指纹和分片。只访问本机 127.0.0.1:8001，服务不可用时保留任务清单，恢复后重跑。一次只运行一个进程，默认串行，最多三路。--timeout 默认 180 秒，--retries 默认 1。每个唯一输入完成后立即原子写入缓存，重跑从有效缓存恢复。长段落按句界切分，依次合并。

```powershell
python -B $t --paper escholarship:0md843zn
python -B $t --section escholarship:0md843zn/intro --force
python -B $t --failed
python -B $t --repair --jobs 2
python -B $t --preserve --jobs 2
python -B $t --offline
# 私下检查 results.jsonl 和风险清单后生成本地指针，不上传
python -B $t --offline --index
python -B scripts/catalog/reading/test_translate.py
```

- --force 仅用于指定范围重新翻译。相同内容共用译文，重译也会影响其他引用位置。--failed 重试常规队列失败项。中断、指纹不符或缓存损坏时直接重跑默认增量。
- --repair 对高风险段落尝试较短分块，--preserve 为缩写问题生成额外候选。只有符合检查条件才采用。修改 terms.py 或提示后缓存键随之变化，变更模型权重、生成策略或切分规则时也应升级提示版本。
- reports/M1.10-B 下的 cache、queue.json、history.jsonl、runs.jsonl、results.jsonl、translations 均为私人文件。--offline 重建审计与展示分片，不发请求。quality_flags 中异常数字、引文、统计、截断、循环或格式等阻止展示。缩写、名称、术语差异需结合语境抽查。程序不能保证语义准确。
- --index 在无失败和待处理项时仅导出 app/translation-index.js 中的英文分片哈希到译文分片哈希映射。译文按 paperId、sectionId、英文分片及段落 SHA-256 加同内容出现序号绑定。旧指纹不能匹配变更的原文。重复运行不会追加重复展示记录，运行审计独立追加。
- [私有暂存与回退](README.md#私有目录与发布前核验)须包含英文正文、译文和保留版本。应用在展开时按需获取，模型不参与构建或网站运行。不得将正文、缓存、审查包或任何登录配置提交到仓库。

### 本轮定向校订

私人输出目录中的可选 `corrections.jsonl` 保存已核对的校订，每行对应一处段落。导出时仅在 paperId、sectionId、paragraphId、source_hash 和选中机器译文的 machine_hash 全部匹配时应用。重复绑定或校订译文哈希错误会中止导出。英文或机器译文更换后旧校订不再适用，应重新核对。校订保留 editor、revision、reason 和两个译文指纹，继续使用原质量规则。网页沿用机器翻译标记。

用 `python -B $t --offline --index` 重建指针。备份私人校订文件及原模型缓存，两者均不得提交。覆盖率按每个 sectionId 的 ready 段数分别统计全部、部分、无译文，不能由首段状态推断整节。
