# 多会议数据约定

目前提供 KDD 2026 和 CogSci 2026 候选集。其他年份及无 DOI 样本由 tests/collections-fixture.mjs 在内存中生成。统计和搜索仅覆盖所选届，手动 JSON 默认导出全库，可选当前届。

1. 在 catalog/manifest.json 登记稳定 collectionId、venue、year、scope、source、asOf、version 和 count。tracks 与 cycles 可选。按路径规则列出分片、行数与文件原始字节 SHA-256。只收录来源和公开授权明确的数据。
2. 分片为按顺序排列的数组。t 是题名，a 是作者，b 是英文摘要，z 与 zh 是中文题名和摘要，q、g、ev 是问题、难点和证据。新来源用 paperId 及 HTTPS url，可另填 doi、sourceName 和 sourceUrl。KDD 字段 d 保留旧 DOI。标题相同不自动合并，共享键需核实，后补 DOI 只作别名。
3. scripts/catalog/load.mjs 校验路径、散列、数量、字段、键及跨集冲突。构建将轻量题名索引注入首页，受保护的同源 /catalog/ 路径按届提供详情，切换时才加载并建立搜索文本。数据仍打包在 Worker 中，新增大集前复测压缩包、启动与内存。当前没有全库全文搜索。
4. 在干净的开发目录执行 npm run check 和 npm run test:e2e。逐文件暂存后执行 npm run check:public。禁止提交个人导出、数据库、真实部署配置或凭证。部署前看 [Cloudflare 指南](CLOUDFLARE.md)。

## CogSci 2026 批量预筛

在仓库根目录用 Node.js 24 运行 `node scripts/catalog/cogsci.mjs 2026-12-24`。参数是本地快照名，刷新数据时换新名称。同一时间只运行一个实例。中断后以同名重跑即可复用已完成的页。原始响应及 screening.json 保留在被 Git 忽略的 private/cogsci-2026/快照名/。脚本不会修改正式清单、读取用户数据或部署站点。

[公开 GraphQL 接口](https://help.escholarship.org/support/solutions/articles/9000147730-escholarship-public-read-api)按发布时间查询年度总数。带日期的分页曾返回 500，因此内容按加入日期倒序，每次最多取 500 条，用原样返回的 more 继续。请求间隔 32 秒。排除其他卷期，按 ARK 合并，核对第 48 卷第 0 期条数与年度计数。若上游计数发生变化、游标停滞、同一 ID 字段冲突或作者列表截断，会停止输出。八页内未收齐时需检查上游变化。指纹用于发现题录、摘要和许可变化。标题碰撞的多个来源全部保留。

AI 筛选只确定复核顺序。标题命中明确技术词、摘要和关键词共同命中、摘要涉及多个技术类别，任一成立即优先核对。只有一个来源命中技术词的其他记录归入可能相关。宽泛的计算建模和强化学习等归入边界复核。未命中仍可回查。关键词可能来自平台，不能当作人工判定。语义复核时排除纯人类认知研究、仅提及或辅助使用 AI 的工作。

[会议投稿说明](https://cognitivesciencesociety.org/submissions/)允许录用论文仅发表摘要。当前批次缺少正式页码，统一标为待核实。不要用报告形式、同行评审标记、PDF 大小或摘要长度推断长文。入库前另核发表版本和论文类型，附依据，短摘要单列。保留 [原卷](https://escholarship.org/uc/cognitivesciencesociety/48/0)、作者、永久链接、逐项许可和文本清理说明。eScholarship 的[开放元数据政策](https://help.escholarship.org/support/solutions/articles/9000210775)不涵盖摘要，不能单凭平台开放就公开分发。

## CogSci 2026 候选集的研究方向和官方日程

390 条记录来自第 48 卷第 0 期。原作者、标题、原文链接见各记录的 a、t、url。该批记录的逐项许可均为 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。已整理文本格式，保留首批 12 条中文导读，并为其余 378 条分批补齐中文标题、中文摘要及两问解读。中文摘要根据英文摘要编译，保留主要设计、发现与限制，部分细节有压缩。每条的 ev 包含两段来自该条英文摘要的依据。难点含推断，不能据此判定当前研究空白。中文分组根据题名、摘要和关键词整理，属于阅览室编辑标签。论文 ID、分片顺序与第一版一致。

- subjects 保存叶级研究方向，manifest 的 subgroups 定义大类。按集合并集计算命中数量。同一记录可跨组。无筛选时显示各方向的去重总数。有筛选时显示「当前命中数/分类总数」，分子按所有筛选条件生效后的完整结果计算，不受分页影响。展开方向和排序不算筛选。阅读页从实际研究方向生成筛选树，初筛级别不再显示或参与筛选。旧位置中已移除的级别按未选择方向恢复。k 保留初筛标记，旧值 games 仍属于优先核对批次。top 保留预筛线索及原始关键词。KDD 的赛道、批次和数据保持原样。
- 时序研究包括序列预测、时间信号识别、行为轨迹与动态过程。语言里的时间词、时间推理以及仅采用循环网络不构成入组依据。游戏与博弈区分游戏任务与社会博弈。大模型包含语言及多模态大模型，使用模型作为分析工具的工作可在“应用与辅助分析”中查看。研究方向仅帮助选读，不能据此判定技术贡献、长文资格或 AI 相关程度。
- [官方日程](https://cognitivesciencesociety.org/program/)的[手册](https://cognitivesciencesociety.org/wp-content/uploads/2026/07/Podium-CogSci-2026-program-FINAL.pdf)是场次依据。按题名去除排版空白、标点、大小写和重音差异后匹配。361 条可直接匹配，另有 2 条受会场名前缀影响、3 条题名存在拼写差异、8 条属于专题研讨会或工作坊，均复核题名与作者后补入。
- program 记录手册编号。海报主题按印刷页 65 的字母表对应，口头报告按专场对应。闪电报告仅用报告编号，S 和 W 分别标明专题研讨会和工作坊。c 引用 cycles 中的中文日程筛选项。140 条海报、33 条口头报告、193 条闪电报告、5 条专题研讨会、3 条工作坊、16 条未匹配。日程不能证明文章篇幅。未匹配的记录保留原链接，不推断展示类型。

「看整场」清除其他筛选，展示本库已收录的同场内容，数量不代表会议手册中的场次总篇数。374 条记录对应 74 个不同的场次编号。T 与 FT 按场次编号区分，最后一段按数值排序。FT46.8 与 FT.46.6 同属 FT.46，保留原始显示。P1 至 P4 按当场展板号排序，可再按主题字母筛选。S 和 W 各自按独立活动编号归组。

## KDD 2026 研究方向和官方日程

原始分片、顺序和 DOI 不变。构建时根据 manifest 中 guide 的路径与 SHA-256 校验 catalog/kdd-2026/guide.json，再将 entries 按 DOI 合并进受保护的详情数据。方向根据题名、摘要整理，独立于官方场次。每篇可归入多个 subjects，subgroups 按集合并集计算篇数。原始 tracks 在界面中作为 venueTracks 保留，cycles 仍表示录用批次。

- [官方海报表](https://docs.google.com/spreadsheets/d/1k1nLQ-Ci_YJ-oy3D3O1Xl2wMAZ-ojOq2tXuq32oveY4/edit?gid=300395106)按题名规范化匹配 1,369 篇。另有 37 篇按题名变体、作者或研究内容核对。两晚分别关联 616 和 790 篇，合并同晚同名主题的赛道前缀和 S 编号。poster 存主题键与当晚展板号。TrustPPI 暂无可靠对应，单列待核实。
- [大会日程](https://kdd2026.kdd.org/full-program/)嵌入 Whova。口头场次依据 [KDD 2026 Explorer](https://github.com/hoonick7/kdd2026-explorer) 的 2026-07-30 公开日程快照，按 DOI 和题名关联 55 场的 283 篇报告。talk 存场次键与报告起止时间。仅展示匹配成功的报告，缺少报告记录不代表没有口头报告。
- sessions 保存中英文主题、8 月日期、韩国当地时间和场地。时间参照[官方概览](https://kdd2026.kdd.org/schedule-at-a-glance/)。海报与报告独立筛选。同一 DOI 在全集只计一次。刷新时同步更新散列并检查重复展板、报告时间区间及 DOI 全覆盖。
