# 数据库与备份范围

[回到首页](../README.md) · [Cloudflare 迁移步骤](CLOUDFLARE.md) · [基础表](../drizzle/0000_desk.sql) · [分集位置](../drizzle/0001_collection_position.sql) · [备份和恢复](../HANDOFF.md#备份与恢复)

## 数据放在哪里

| 内容 | 存放位置 | 如何迁移 |
| --- | --- | --- |
| 各届题录、译文、两问导读、方向和日程 | catalog 清单和分片 | 随项目构建，稳定 paperId 是关联键 |
| 评分、兴趣理由、笔记、标签、已读、收藏 | 浏览器缓存及同步后的 desk_history | 当下状态用 JSON，全部版本需原数据库行 |
| 上次看的论文、筛选和检索条件 | desk_collection_position、旧版 desk_position 和本地状态 | 整库备份保留两张位置表，JSON 不含位置 |
| 尚未同步的草稿、冲突、界面偏好 | 旧域名下的浏览器存储 | 逐设备同步并处理冲突，偏好在新站重设 |
| 每日备份目录授权 | 该浏览器的 IndexedDB | 新域名重新授权，不在数据库中 |

个人部署使用 Cloudflare D1，绑定名为 `DB`。本地测试用内存 SQLite。所有时间字段采用 Unix 毫秒。所有列均非空，JSON 内部允许空评分。数据库只存阅读记录，空数据库也能列出全部论文。

## desk_history

每次成功保存一篇论文，追加一个版本。最新状态取同一 owner 和 doi 下最大的 rev。清空笔记也会生成新版本，旧内容仍可能存在于历史和私有备份中。

| 列 | SQLite 类型 | 含义 |
| --- | --- | --- |
| rev | INTEGER PRIMARY KEY AUTOINCREMENT | 全表递增版本号，可有间隔 |
| owner | TEXT | 受信任的用户标识，个人部署固定为 personal-v1 |
| doi | TEXT | 稳定 paperId，KDD 沿用原 DOI，其他来源可用命名空间键 |
| body | TEXT | 下述七个字段组成的 JSON 字符串 |
| saved | INTEGER | 服务端实际写入时间，用于按日备份 |

- `desk_history_paper(owner,doi,rev)` 用于查单篇的最新版本和历史。
- `desk_history_changes(owner,rev)` 用于增量同步和快照。

| body 字段 | 类型 | 约束 |
| --- | --- | --- |
| score | 整数或 null | 1–10 或未评分 |
| why / note / tag | 字符串 | 兴趣理由、笔记、标签，各最多 100,000 个 JavaScript 字符单元 |
| read / star | 布尔值 | 已读和收藏 |
| time | 非负安全整数 | 客户端修改时间，JSON 合并时用来判新旧 |

## desk_collection_position

[0001](../drizzle/0001_collection_position.sql) 只新增表。owner 与 collection_id 组成主键，stamp 最大者指示最后活动集。body 存储含 collectionId 的位置 JSON。X-Desk 4 读取所有集合的标注，缺失 KDD 位置时读取旧表。X-Desk 3 只读写 KDD 标注和旧表位置，分页前按兼容 ID 过滤。

## desk_position

| 列 | SQLite 类型 | 含义 |
| --- | --- | --- |
| owner | TEXT PRIMARY KEY | 每人一行 |
| stamp | INTEGER | 位置的时间戳，只有更新的时间戳才能覆盖 |
| body | TEXT | 含 doi、stamp、视图、筛选、排序、搜索词等的 JSON |

位置 JSON 序列化后最多 6,000 个字符单元，服务器将过于超前的时间限制到当前时间加 30 秒。检索词也可能包含私人内容。

## 同步与恢复

浏览器通过同源 POST 请求访问 `/api/desk`。可见页面空闲时约每 20 秒同步一次。读取按 rev 翻页，每次最多 80 篇。写入每批最多 40 篇，只有基准版本与当前版本一致时才追加。过期写入会返回零确认值，客户端通过后续拉取合并不同字段，同时修改同一字段时保留冲突供核对。历史界面一次展示单篇最近 20 个版本。

手动 JSON 为 `reading-room-2`，包括 scope 和 collections。entries 每项包含 paperId、可空 doi、title、成员集合和七个 body 字段。兼容 `kdd26-desk-1` 的旧 KDD DOI。每日全库快照采用独立的 ReadingRoom-v2 文件名。导入会跳过待核对和时间不新的记录，按整篇合并。导入写入会产生新的修改时间和版本号。CSV 与 Markdown 用于分析，不能直接恢复。

独立云端备份见[每周 SQL 备份与恢复](../onedrive-worker/OPERATIONS.md)，可恢复历史及阅读位置。

浏览器端 OneDrive 每日 JSON 备份把变化按服务器保存时间折算到上海自然日。兴趣理由、笔记或评分变化会触发备份，包括清空。只改已读、收藏、标签或阅读位置不会触发。按该日最后一次触发的版本生成全量快照，每页 60 篇，同一天更新同一文件，附带 daily 元数据。关闭浏览器后没有后台写文件的进程。遇到离线或授权失效，重新打开网页、联网并恢复授权后才能补写。

## 只读核对

以下查询只返回计数、集合标识、时间戳和最大版本号，可分别对已授权的原库副本和新库运行。将参数绑定到相应站点的本人标识。不要公开查询结果或数据文件。

```sql
SELECT COUNT(*) AS versions, COUNT(DISTINCT doi) AS papers,
       COALESCE(MAX(rev),0) AS last_rev
FROM desk_history WHERE owner = ?;
SELECT COUNT(*) AS positions FROM desk_position WHERE owner = ?;
-- 仅在确认已应用 0001 后查询
SELECT collection_id, COUNT(*) AS positions, MAX(stamp) AS last_stamp
FROM desk_collection_position WHERE owner = ? GROUP BY collection_id;
```

整库迁移还应在私有环境按 rev 比较每行 doi、body、saved 和位置内容。仅通过计数无法发现字段错配。走网页 JSON 路径时历史行数和 rev 会变化，改用离线脚本核对六项阅读数据。
