# 本机署名和英文章节处理

所有命令在仓库根目录运行。网站和 CI 只读取 `app/reading-index.js`，不需要 Python、科研目录或网络凭证。模型训练、翻译和线上采集均不在流程中。

## 本地输入和重算

Python 3.10 以上。先将 `PAPER_TOOLKIT_HOME` 指向仓库外的私人目录，默认是用户主目录下的 Paper-Toolkit。以下路径都相对该目录。

- `reports/M1.9-C` 保留调查的 results.json、关联 Work 的原始分页响应和 W数字.xml。每行需有 id、title、url、byline、local_pdf、records（按首选排序，每个版本含 scope、work、year、similarity、authors、locations 和 content）。原始分页文件名见 affiliations.py 的 raw_index。只处理已核验关联的作品。
- `reproducibility/cogsci-2026/cache` 存放原解析文本及 arxiv 子目录。只读。原 74 份 PDF 可选用独立的 PyMuPDF 恢复双栏，本次本机版本 2.3（AGPL 或商业许可），放在输出下的 parser 中。无 parser 时使用已有文本，不保证版面和指纹相同。
- `reports/M1.9-C-dev` 存放新 XML、layout、逐篇 records、符合发布条件的 bodies、费用记录和候选索引。禁止把此目录整体复制到网站。保留旧报告，单进程执行。

```powershell
python -B -m unittest discover -s scripts/catalog/reading
python -B scripts/catalog/reading/build.py --offline
python -B scripts/catalog/reading/build.py --paper escholarship:6jj2p8fs
python -B scripts/catalog/reading/build.py --retry
```

默认离线。输入、署名、解析程序和源文件指纹不变则跳过，单篇重算要求其余输入未变。逐篇原子落盘，异常见 records 中的 errors，修复后可重试。其他会议用 `--collection`、`--source` 和独立 `--output`，需先准备同格式调查与原始分页，按该会议调整本地来源映射。网站本次仅挂载一届的索引。

补样仅限获得授权的 CogSci 试验。额外选项 `--download` 依赖 requests、OPENALEX_API_KEY 环境变量、原调查 preprints74.json 和复现调查 results.json。只请求指定范围内的 [TEI](https://help.openalex.org/access/fulltext/)，核对[费用](https://help.openalex.org/access/example-costs/)和免费余额，限 15 次尝试、预算 0.15 美元。保留 cost.json，禁止通过清除记录重置预算。本批已完成，无需再次下载。

## 证据与公开边界

用作品署名、姓名和原始对齐记录交叉检查。A 对应会议论文，B 对应会议展示，C 来自其他关联版本。多机构按规范 ID 保留。不同版本机构不相交时仅提示冲突，部分重合保留优先版本。作者 ID 不一致时隐藏档案。未规范化文本和排除项只供本机审查。

章节按原题和边界提取，格式、版面或边界可疑时仅提供定位。正文须同时通过质量和对应版本许可检查，本次仅接受明确的 CC BY 线索，发布前再次核对适用条款、署名、来源、许可链接与改动标记。开放获取本身不代表许可。结构化 records 保留源文件哈希、日期、章节 ID、段落 ID、英文 en、hash、可选 zh 和 translation 状态。未来可按段落 ID 配对，原文 hash 不同须重译，可追加模型与版本。正文不进入 Git。

## 私有目录与发布前核验

先审查新索引差异和质量报告。更新索引时只取 reading-index.js 到 app 同名文件，再运行公开文件检查及全套测试。仅构建已审查版本时无需复制索引。

```powershell
npm.cmd run check
node scripts/catalog/reading/stage.mjs
# 将上一步输出的 target 赋给 $stage
node scripts/dev.mjs --reader-assets "$stage"
```

stage 按当前源码重新计算分片并核对 Worker、正文哈希、段落指纹和论文 ID，在私人目录生成 assets-目录指纹。检查英文展开、原文链接及未授权降级。普通 CI 和 npm run build 只生成目录元数据，缺少私有正文时网页保留来源。

获准准备正式目录时，在刚通过 check 和 stage 的同一工作树执行以下步骤。确认目标不存在，发现旧文件先停止核对。

```powershell
if (Test-Path dist/assets/catalog/reading) { throw "unexpected existing chapters" }
Copy-Item -LiteralPath (Join-Path $stage 'catalog/reading') -Destination dist/assets/catalog/reading -Recurse -ErrorAction Stop
npm.cmd run validate
```

此后不要再次 build 或 check。按[私有目录流程](../../../docs/CLOUDFLARE.md)执行 dry-run。另获授权后先保留旧资源和回退版本，发布并验证私有目录和正文，再更新 production 中 CF_CHECK_CONFIG 的 directory，最后走主站审批。当前索引一致性检查不验证远程正文存在性。不得公开托管 dist/assets。
