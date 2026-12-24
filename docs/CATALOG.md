# 多会议数据约定

目前仅提供 KDD 2026。其他年份及无 DOI 样本由 tests/collections-fixture.mjs 在内存中生成。统计和搜索仅覆盖所选届，手动 JSON 默认导出全库，可选当前届。

1. 在 catalog/manifest.json 登记稳定 collectionId、venue、year、scope、source、asOf、version 和 count。tracks 与 cycles 可选。按路径规则列出分片、行数与文件原始字节 SHA-256。只收录来源和公开授权明确的数据。
2. 分片为按顺序排列的数组。t 是题名，a 是作者，b 是英文摘要，z 与 zh 是中文题名和摘要，q、g、ev 是问题、难点和证据。新来源用 paperId 及 HTTPS url，可另填 doi、sourceName 和 sourceUrl。KDD 字段 d 保留旧 DOI。标题相同不自动合并，共享键需核实，后补 DOI 只作别名。
3. scripts/catalog/load.mjs 校验路径、散列、数量、字段、键及跨集冲突。构建将轻量题名索引注入首页，受保护的同源 /catalog/ 路径按届提供详情，切换时才加载并建立搜索文本。数据仍打包在 Worker 中，新增大集前复测压缩包、启动与内存。当前没有全库全文搜索。
4. 在干净的开发目录执行 npm run check 和 npm run test:e2e。逐文件暂存后执行 npm run check:public。禁止提交个人导出、数据库、真实部署配置或凭证。部署前看 [Cloudflare 指南](CLOUDFLARE.md)。
