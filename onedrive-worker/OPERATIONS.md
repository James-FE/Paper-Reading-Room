# 论文阅览室 SQL 备份

2026-12-25 版本。独立 Worker 每周日北京时间 03:00 将阅览室 D1 的应用表、索引和历史记录自增序号写入个人 OneDrive 的 Apps / Reading Room Backup。保留历史版本，文件名含北京时间日期及随机标识。SQL 是明文，请勿公开分享。旧 .rrbackup 仍需旧私钥和原恢复包。

## 恢复

从 OneDrive 下载目标 .sql，先在独立空库中执行。可用 SQLite 命令行运行下列命令，检查返回 ok、外键无异常，并核对笔记和阅读进度。

    sqlite3 check-new.sqlite ".read backup.sql"
    sqlite3 check-new.sqlite "PRAGMA integrity_check; PRAGMA foreign_key_check; SELECT count(*) FROM desk_history; SELECT count(*) FROM desk_position; SELECT count(*) FROM desk_collection_position;"

迁回 D1 时先建空库，使用 wrangler d1 execute 新库名 --remote --file=backup.sql。确认内容后再考虑切换绑定。不要直接覆盖正式库。静态论文、网站代码和云端配置需另行保留。

## 维护

仅 scheduled 入口。保留 VAULT 绑定、Vault 类和 weekly 对象。D1 绑定具有读写能力，程序只执行 SELECT。新增表或列需同步更新 job/snapshot.mjs。待传文件在 Cloudflare Durable Object 暂存，上传后逐字节回读，通过后释放缓存。每轮最多处理三个待传文件。STATE_KEY 仍用于保护微软刷新令牌。请保留现有云端 Secrets。日志 uploaded and verified 表示上传校验成功。

## 部署与更新

以下 Bash 命令从仓库根目录开始，使用 Node.js 24。将两个示例名替换为自己的资源名。更新时在 Cloudflare 的 Cron 触发器中确认现有备份 Worker，再从 SOURCE 绑定核对库名。不要使用网站 Worker 名。

```bash
cd onedrive-worker
umask 077
mkdir -p secrets
npm install --prefix . --no-save --package-lock=false wrangler@4.177.0 miniflare@5.20261217.1
export PATH="$PWD/node_modules/.bin:$PATH"
VAULT_NAME='your-backup-worker'
DB_NAME='your-reading-database'
wrangler login
wrangler whoami
wrangler d1 info "$DB_NAME" --json > secrets/db.json
node configure.mjs "$VAULT_NAME" "$DB_NAME"
wrangler deploy --dry-run --outdir dist
```

检查生成的 wrangler.json，确认只有一个计划 `0 19 * * SAT`（UTC），且未开放公共网址。测试使用仓库迁移和虚构记录，模拟微软接口、重复触发、令牌轮换、回读恢复及积压补传。

```bash
node tests/integration.mjs
WAITING=1 node tests/integration.mjs
```

### 已有授权

确认原有 CLIENT_ID、GRANT_VERSION、REFRESH_SEED、FOLDER_ID 和 STATE_KEY 仍在，再执行 `wrangler deploy --keep-vars`。保留现有迁移与 Durable Object。仅更新 GitHub 不会触发部署。

### 首次部署或重新授权

在 Microsoft Entra 注册供个人微软账号使用的专用应用，启用公共客户端流，允许委派权限 Files.ReadWrite.AppFolder 和 offline_access。文件夹名由应用名决定。使用干净的私有目录，勿复用旧 grant.json。

```bash
export READING_ROOM_CLIENT_ID='your-application-client-id'
node connect.mjs
```

脚本等待时，在另一个本机窗口查看 secrets/pair.json，在微软验证页输入临时代码，核对个人账号、应用名和权限。脚本验证离线刷新和应用文件夹后生成 secrets/grant.json。不要分享代码、文件或截图。

```bash
wrangler deploy --dry-run --secrets-file secrets/grant.json
wrangler deploy --secrets-file secrets/grant.json
```

两种部署方式完成后均执行 `wrangler logout`，清理本机临时授权文件。下次触发后在 Cloudflare 核对事件和日志，检查 OneDrive 的日期文件并按上文抽检恢复。旧 .rrbackup 的私钥和恢复程序不包含在本仓库。
