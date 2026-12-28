# Cloudflare 新建站点、私有目录与迁移

[回到首页](../README.md) · [项目交接](../HANDOFF.md) · [数据库结构与备份边界](DATABASE.md)

## 已有站点日常更新

**常规更新走 [GitHub Actions 主站发布](DEPLOY.md)**。保持原 Worker、D1、Access 和备份配置。正式站已应用 0000、0001，不重复建表。只改页面或主站逻辑且索引不变时，无需运行下文命令，也不用本机登录 Wrangler。

下文专供已授权的私有目录变更、新建站点、换账号和数据迁移。示例使用 Windows PowerShell 与 Node.js 24。控制台登录和阅览室访问授权分开配置。

## 静态资源升级

原网址继续只运行身份校验与阅览室程序，直接接收 Access 登录身份。用服务绑定 `ASSETS` 访问私有目录服务，目录服务用 `FILES` 读取 Workers Static Assets。不要给目录服务添加公开路由、预览网址、D1 绑定或账号密钥。不要在主站上直接挂静态资源路由，防止影响原有身份校验。

首次配置时，主站使用以下服务绑定。现有自动发布从 production 环境生成临时配置，无需修改本机文件。完整示例见 [模板](../cloudflare/wrangler.example.json)。保持数据库 ID 和 Access 配置不变。静态资源迁移不执行 SQL。

```json
{
  "services": [
    { "binding": "ASSETS", "service": "reading-room-catalog-static" }
  ]
}
```

首次部署或目录索引改变时，在仓库根目录构建并试运行 [私有目录服务](../cloudflare/catalog.jsonc)。只有 dist/assets 可上传为静态资源。目录服务的相对路径从 cloudflare/ 开始解析。

```powershell
npm.cmd run check
# M1.9-C 在此按下方说明加入已核验的私有章节，再执行 dry-run
npx.cmd wrangler@4.177.0 deploy --config cloudflare/catalog.jsonc --dry-run
```

**M1.9-C 及以后**请先按[正文构建说明](../scripts/catalog/reading/README.md)检查分片。干净构建有章节指针，不附带章节正文。加入正文后重跑构建会清空这些文件。目录指纹相同也要单独验证正文。

1. 在 `dist/assets/catalog/directory/` 找到新索引，文件名去掉 `.json` 即 `directory`。确认本次修改需要切换目录。保留上一目录版本，先安排旧页面和回退所需的资源。直接替换同名服务可能导致旧页面缺片。
2. 核对目标账号、私有服务名与无公开入口的配置。**仅在已获目录发布授权时**，用 `npx.cmd wrangler@4.177.0 deploy --config cloudflare/catalog.jsonc` 发布目录。确认部署版本和索引及分片可读。若采用另一个服务名，须同时规划主站绑定、仓库模板和私有配置的变更，单改私有配置会被发布模块拒绝。
3. 已有正式站在验证私有目录后，按[指纹同步说明](DEPLOY.md#私有目录指纹同步)同步 production 普通变量，保留原 Secret。再按[主站流程](DEPLOY.md)发布匹配的提交。模块检查的是本次构建里是否有该索引，无法证明远端所有分片可读。新建站点则按下文完成首次配置。
4. 验收时核对 `DB`、`ASSETS`、`OWNER_EMAIL` 和未登录访问限制。回退时核对主站和相应目录版本，保留数据库。旧页面遇到路径失效时先确认同步完成再刷新。

## 先判断是更新还是新建

**从 v1 升级**　只在确认两张旧表健康、0001 尚未应用、整库备份已验证且在副本演练成功后，执行第 2 节中仅涉及 `0001_collection_position.sql` 的命令。保留旧表。Access 需覆盖首页、`/api/desk` 和 `/catalog/`。

**全新部署或换账号**　从下方第 1 节开始。首次发布主站前，按[静态资源升级](#静态资源升级)准备私有目录并确认绑定。

## 1. 先准备一份可恢复的私有备份

1. 在所有设备上联网打开旧站，解决「待核对」，等到「已同步到云端」。关闭其他设备的网页，暂停编辑。保留旧站访问权限。若还需要完整历史，请在旧站可访问时先处理下文的路径 B。
2. 在最后一台设备刷新并等同步完成。记下当前 DOI、筛选条件和评分数量。在「导出与备份」选择「下载 JSON 备份」，另存为仓库外的 before.json。可另存全量 CSV 用于分析。保留一份原件，勿上传到 GitHub。
3. 克隆仓库并本地构建。示例假设已在用户主目录的 ReadingRoomPrivate 文件夹中保存两份导出。可自行改成私有目录的实际路径。

```powershell
git clone https://github.com/James-FE/Paper-Reading-Room.git
cd Paper-Reading-Room
npm.cmd run check
$privateDir = Join-Path $HOME 'ReadingRoomPrivate'
node scripts/verify-migration.mjs "$privateDir/before.json"
```

若备份为空而旧站已有笔记，请先排查账号、离线草稿、浏览器存储和同步状态。若从未做过任何标注，可以直接使用空库。

## 2. 在目标账号新建独立 D1

安装 Node.js 24 和 Git。在项目根目录操作。已有同名数据库或 Worker 时先停下，换一个唯一名称并在后续命令及配置中保持一致。不要覆盖别的项目。

```powershell
npx.cmd wrangler@4 login
npx.cmd wrangler@4 whoami
```

在浏览器登录持有目标资源的 Cloudflare 账号并授权 Wrangler，核对 whoami 的账号。若有多个账号，用 `$env:CLOUDFLARE_ACCOUNT_ID` 在当前 PowerShell 会话指定目标 ID。确认无误后执行以下命令。

```powershell
npx.cmd wrangler@4 d1 create kdd2026-desk
Copy-Item cloudflare/wrangler.example.json wrangler.json
notepad wrangler.json
```

将 database_id 占位符替换为刚创建的 D1 ID，保留 binding 为 DB，main 为 cloudflare/entry.mjs。若 Wrangler 提示自动修改配置，选择手动设置，只保留一份本地配置。不要把账号 ID、数据库实参、密钥或私有导出写回模板。

只对刚创建的空库执行一次建表 SQL。语句没有 IF NOT EXISTS，已有表时先查明情况。若手里有包含建表语句的整库 SQL，请先看第 4 节，不要重复建表。

```powershell
npx.cmd wrangler@4 d1 execute kdd2026-desk --remote --file=drizzle/0000_desk.sql
npx.cmd wrangler@4 d1 execute kdd2026-desk --remote --file=drizzle/0001_collection_position.sql
npx.cmd wrangler@4 d1 execute kdd2026-desk --remote --command="SELECT name FROM sqlite_master WHERE type='table'"
```

确认返回 desk_history、desk_position 和 desk_collection_position。所有带 --remote 的命令都直接访问远程数据库。

## 3. 部署并限制为本人访问

```powershell
npm.cmd run check
npx.cmd wrangler@4 deploy --dry-run
```

检查构建成功、入口、绑定、压缩大小和当前套餐限制。任何一步报错就先停止。下方命令只用于首次发布。更新已有站点按页首步骤保留变量。确认目标账号和名称后才正式部署。

```powershell
npx.cmd wrangler@4 deploy
```

1. 记录 Wrangler 输出的新 workers.dev 网址。首次使用可能需要在控制台设置 workers.dev 子域。此时没有配置 OWNER_EMAIL，入口应拒绝访问。不要单独发布 dist/server/index.js、worker/index.js 或 app 目录。
2. 在 Cloudflare 的 Workers & Pages 中选择这个 Worker，打开 Access，选择 Protect this Worker behind Access，保护生产和预览。按提示完成 Zero Trust 设置。在 Access 应用的策略中只允许本人确切邮箱，移除过宽的允许规则，勿设 Bypass。按需设置邮箱一次性验证码或已配置的身份提供方。确保登录返回经过验证的邮箱。
3. 在以下交互提示中输入上一步允许的邮箱，不把实际值写进仓库。此操作会更新 Worker。

```powershell
npx.cmd wrangler@4 secret put OWNER_EMAIL
```

4. 用未登录的无痕窗口测试首页、/api/desk 与 /catalog/，未经授权只能看到登录挑战或拒绝响应。再用本人账号打开，确认两届均可加载，且云同步成功。若一直 403，检查 Access 是否覆盖正式域名、实际登录邮箱与 Secret 是否一致、请求是否直接到达 Worker。不要移除访问检查来排错。
5. 个人入口会校验 ctx.access.getIdentity()，覆盖客户端传来的身份头，映射到固定 owner 值 personal-v1。切换允许的邮箱会把同一套数据交给新邮箱，切勿将这套配置用作多人系统。每台设备应使用自己的受保护浏览器配置文件，退出 Access 不会自动删除本地缓存。

## 4. 选择一种数据迁移路径

### A. 只需要各篇的当前数据

在新的空站、干净的浏览器配置中打开「导出与备份」→「导入 JSON 备份」，选择 before.json。核对将新增的篇数，确认合并。尚未写入新数据的空站通常不应跳过记录。等待同步完成，在另一台设备打开新站，待拉取完成后立即下载 JSON 为 after.json。在核对前先不要评分、收藏或更改已读状态。新站会重建版本和修改时间，原有历史版本、最后阅读位置和旧站的每日备份时间线不会经由 JSON 恢复。

```powershell
node scripts/verify-migration.mjs "$privateDir/before.json" "$privateDir/after.json"
```

脚本在本地按 DOI 核对理由、笔记、标签、评分、已读、收藏，忽略导入时会变化的时间、标题和顺序。退出码 0 表示通过，1 表示有差异，2 表示输入有误。若有缺失或新增，请检查差异 DOI 和两端的同步状态。不要在已写入新数据的库中反复覆盖导入。通过后按之前记录的 DOI 继续阅读。

### B. 还需要全部历史与阅读位置

这条路径依赖旧站可授权导出本人完整数据。仓库和网页 JSON 均不含这些行。若原站由第三方托管，目标账号的 Wrangler 无法直接读取旧库。请在旧站仍可访问时从原托管方取得有权导出的、未截断的全部业务表记录。无法取得时只能走路径 A，并保留旧站或已有的私有快照。

1. 暂停两端写入，保留原始副本。按本人 owner 读取全部 desk_history 版本、desk_position 以及已迁移库中的 desk_collection_position，检查分页没有遗漏。单篇历史界面最多显示最近 20 条，不能代替整库导出。
2. 在私有离线环境筛出本人的行，将各业务表内的 owner 统一映射为 personal-v1。保留 rev、doi、body、saved、stamp 和适用的 collection_id 原值，核对 JSON 无截断，稳定标识与当前目录对应。不要对整份文本做全局替换，避免改坏笔记。使用 SQLite 参数绑定生成副本，再导出仅含所需业务表 INSERT 的 data-only.sql，保存在仓库外。
3. 使用第 2 节已建表、尚无任何阅读记录和位置的独立库。若登录测试写入了位置，请改用新的空库并重新绑定。**不要同时导入路径 A 的 JSON。** 先用本地 SQLite 副本试导，成功后再向目标空库写入。

```powershell
npx.cmd wrangler@4 d1 execute kdd2026-desk --remote --file="$privateDir/data-only.sql"
```

4. 按[数据核对说明](DATABASE.md)检查历史行数、最大版本、DOI 数量和位置。核对每条数据后，用全新的浏览器会话登录，抽查历史、位置和跨设备续读。再按路径 A 的比较命令复核当前状态。若输入为含建表语句的 SQL，先在本地提取并检查数据，使用同样的仅数据流程。

## 5. 切换、备份与回退

- 核对通过后把新网址加到各台电脑的收藏夹。Windows 上使用支持目录授权的 Chrome 或 Edge，在新网址重新选择 OneDrive 下的**全新子文件夹**。旧版本号与新库互不对应，保留旧文件夹不变。建议指定一台常用电脑负责写入。
- 修改一条真实笔记或评分，等云端同步和备份完成，核对本机的当日 JSON 文件及 OneDrive 同步状态。关闭网页后不能持续写入本机文件夹，重新打开并允许访问后可补写。若只改了收藏或已读，切换前仍应手动导出最新 JSON。
- 已迁入自己的 D1 后，可在有权限的电脑上额外保存私有 SQL 快照。选未使用过的文件名，存放于仓库外。

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
npx.cmd wrangler@4 d1 export kdd2026-desk --remote --output="$privateDir/d1-$stamp.sql"
```

- 验收前保留原站和备份。发现差异时暂停写入新站，另外导出新站数据，回到旧站继续。若两边都有修改，先逐篇核对不同的 DOI，再决定保留哪份。两站不会互相同步。
- 迁移完成后按[主站发布说明](DEPLOY.md)维护。不要重复执行初始建表脚本。代码回退与数据库恢复分开处理。

## 官方参考

- [Wrangler 登录与配置](https://developers.cloudflare.com/workers/wrangler/configuration/)
- [Cloudflare D1 入门](https://developers.cloudflare.com/d1/get-started/) · [D1 导入导出](https://developers.cloudflare.com/d1/best-practices/import-export-data/)
- [Worker Access 与身份读取](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) · [Access 策略](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/)
- [Workers 限额](https://developers.cloudflare.com/workers/platform/limits/) · [D1 限额](https://developers.cloudflare.com/d1/platform/limits/)
