# 本机署名和英文章节处理

所有命令在仓库根目录运行。网站构建只读取公开元数据和译文指针。CI 通过 Python 标准库模拟推理，无需 GPU、科研目录或凭证。参见[本机增量翻译](TRANSLATION.md)。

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

章节按原题和边界提取，格式、版面或边界可疑时仅提供定位。正文须同时通过质量和对应版本许可检查，本次仅接受明确的 CC BY 线索，发布前再次核对适用条款、署名、来源、许可链接与改动标记。开放获取本身不代表许可。结构化 records 保留源文件哈希、日期、章节 ID、段落 ID、英文 en、hash、可选 zh 和 translation 状态。译文依据已发布英文分片中的正文及指纹按段配对。正文不进入 Git。

## 增量质量检查

通讯作者、共同贡献和图表标题按标记及段落上下文处理。只修复有明确断句证据的插入项，其他高风险章节保留定位。短结论按实际边界评估。机构按同一原始署名片段核对。缺少展开证据的缩写、同名跨国冲突和单一机构文字对应多个国家的情况暂缓进入筛选。多段独立证据保留。

## 私有目录与发布前核验

先审查新索引差异和质量报告。只取 reading-index.js 到 app 同名文件。仅构建已审查版本时无需复制索引。以下为 M1.10-B 的离线准备步骤。先生成并审查译文指针。旧指纹须与实际线上版本核对。

```powershell
$old = 'c2e09e6d43da460d67ea845846b2ae5d2f0da9572c1ee3d3946d20ead083d88f'
$legacy = 'd3552d84b320fe1bd7baaddbb9e3ca50385f0f9ccd966edfd1cb9ba0d07f143f'
npm.cmd run check
node scripts/catalog/reading/stage.mjs --previous $old --legacy $legacy
# 将输出中的 target 赋给 $stage，再执行
node scripts/catalog/reading/stage.mjs --previous $old --legacy $legacy --verify "$stage"
node scripts/dev.mjs --reader-assets "$stage"
```

stage 在仓库外生成独立目录，保留旧索引和旧页面仍需的所有分片。当前按未变的基础目录重建英文版及更早的无正文版，保留 members 和 legacy。后续若论文集或译文指针再次变化，须另行保留上一版完整暂存目录，当前复建选项不能还原任意历史版本。旧指纹复建失败时停止，另行核对已归档的上一版本，不能去掉参数继续发布。单独本机预览新目录可省略 --previous。--verify 只读，不依赖原始正文缓存。它按源码重算目录和所有分片，逐项检查路径、哈希、论文和章节 ID、段落指纹及额外文件，缺件直接报错。

### 后续获准准备正式目录时

在刚通过 check 和 stage 的同一工作树执行。将完整合并目录的增量补入干净构建，遇到不同内容或失败先停止。不要只复制 reading 子目录。

```powershell
$ErrorActionPreference = 'Stop'
node scripts/catalog/reading/stage.mjs --previous $old --legacy $legacy --verify "$stage"
if ($LASTEXITCODE) { throw 'invalid stage' }
if (Test-Path dist/assets/catalog/reading) { throw 'unexpected existing chapters' }
node -e "require('node:fs').cpSync(process.argv[1], 'dist/assets', {recursive:true,force:false})" "$stage"
if ($LASTEXITCODE) { throw 'copy failed' }
node scripts/catalog/reading/stage.mjs --previous $old --legacy $legacy --verify dist/assets
if ($LASTEXITCODE) { throw 'invalid release assets' }
npm.cmd run validate
```

本机构建检测到 dist/assets/catalog/reading 会在清空 dist 前停止。若需重新构建，先核验并将 dist/assets 移到仓库外的新目录，保留独立 stage。重新生成后再次校验。普通 CI 不包含正文。

按[私有目录流程](../../../docs/CLOUDFLARE.md)执行 dry-run。另获授权后先记录旧目录服务版本、旧主站版本及 directory，保留离线副本，再发布合并目录。通过受保护的入口验证新旧索引和各自的详情、旧标签页、正文分片与未登录拒绝，再按[目录同步说明](../../../docs/DEPLOY.md)运行获授权的 catalog:sync，读回普通变量后再审批主站。保留原 Secret。回退时先保留双版本目录并恢复旧主站与对应 directory，确认新页面不再使用后再按需恢复原私有服务版本。不得公开托管 dist/assets。
