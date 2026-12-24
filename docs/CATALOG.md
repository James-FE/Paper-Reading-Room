# 多会议数据约定

目前仅提供 KDD 2026。其他年份及无 DOI 样本由 tests/collections-fixture.mjs 在内存中生成。统计和搜索仅覆盖所选届，手动 JSON 默认导出全库，可选当前届。

1. 在 catalog/manifest.json 登记稳定 collectionId、venue、year、scope、source、asOf、version 和 count。tracks 与 cycles 可选。按路径规则列出分片、行数与文件原始字节 SHA-256。只收录来源和公开授权明确的数据。
2. 分片为按顺序排列的数组。t 是题名，a 是作者，b 是英文摘要，z 与 zh 是中文题名和摘要，q、g、ev 是问题、难点和证据。新来源用 paperId 及 HTTPS url，可另填 doi、sourceName 和 sourceUrl。KDD 字段 d 保留旧 DOI。标题相同不自动合并，共享键需核实，后补 DOI 只作别名。
3. scripts/catalog/load.mjs 校验路径、散列、数量、字段、键及跨集冲突。构建将轻量题名索引注入首页，受保护的同源 /catalog/ 路径按届提供详情，切换时才加载并建立搜索文本。数据仍打包在 Worker 中，新增大集前复测压缩包、启动与内存。当前没有全库全文搜索。
4. 在干净的开发目录执行 npm run check 和 npm run test:e2e。逐文件暂存后执行 npm run check:public。禁止提交个人导出、数据库、真实部署配置或凭证。部署前看 [Cloudflare 指南](CLOUDFLARE.md)。

## CogSci 2026 批量预筛

在仓库根目录用 Node.js 24 运行 `node scripts/catalog/cogsci.mjs 2026-12-24`。参数是本地快照名，刷新数据时换新名称。同一时间只运行一个实例。中断后以同名重跑即可复用已完成的页。原始响应及 screening.json 保留在被 Git 忽略的 private/cogsci-2026/快照名/。脚本不会修改正式清单、读取用户数据或部署站点。

[公开 GraphQL 接口](https://help.escholarship.org/support/solutions/articles/9000147730-escholarship-public-read-api)按发布时间查询年度总数。带日期的分页曾返回 500，因此内容按加入日期倒序，每次最多取 500 条，用原样返回的 more 继续。请求间隔 32 秒。排除其他卷期，按 ARK 合并，核对第 48 卷第 0 期条数与年度计数。若上游计数发生变化、游标停滞、同一 ID 字段冲突或作者列表截断，会停止输出。八页内未收齐时需检查上游变化。指纹用于发现题录、摘要和许可变化。标题碰撞的多个来源全部保留。

AI 筛选只确定复核顺序。标题命中明确技术词、摘要和关键词共同命中、摘要涉及多个技术类别，任一成立即优先核对。只有一个来源命中技术词的其他记录归入可能相关。宽泛的计算建模和强化学习等归入边界复核。未命中仍可回查。关键词可能来自平台，不能当作人工判定。语义复核时排除纯人类认知研究、仅提及或辅助使用 AI 的工作。

[会议投稿说明](https://cognitivesciencesociety.org/submissions/)允许录用论文仅发表摘要。当前批次缺少正式页码，统一标为待核实。不要用报告形式、同行评审标记、PDF 大小或摘要长度推断长文。入库前另核发表版本和论文类型，附依据，短摘要单列。保留 [原卷](https://escholarship.org/uc/cognitivesciencesociety/48/0)、作者、永久链接、逐项许可和文本清理说明。eScholarship 的[开放元数据政策](https://help.escholarship.org/support/solutions/articles/9000210775)不涵盖摘要，不能单凭平台开放就公开分发。
