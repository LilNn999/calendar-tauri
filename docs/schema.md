# docs/schema.md — 数据表结构

数据库：SQLite（`@tauri-apps/plugin-sql`）。正式模式使用 `calendar.db`，测试模式使用 `test-calendar.db`，均位于应用数据目录 `com.calendar.desktop`。测试模式由 `CALENDAR_TEST_MODE=1`（`启动测试窗口.bat`）触发，测试数据不会写入正式库；正式库启动时会自动清理旧版本遗留的测试数据标记。
所有表变更需同步：`src/lib/db.ts` 迁移（`PRAGMA user_version` 递增）、本文件、`CHANGELOG.md`。
表结构与源项目（Electron + Prisma）一一对应。

## tasks — 任务

| 列 | 类型 | 说明 |
| --- | --- | --- |
| id | INTEGER PK AUTOINCREMENT | 主键 |
| projectId | INTEGER NOT NULL DEFAULT 1 | 所属待办项目，关联 projects(id)，旧任务升级时自动归入默认项目（v3 新增） |
| title | TEXT NOT NULL | 标题 |
| priority | TEXT NOT NULL DEFAULT 'none' | none / low / medium / high |
| dueDate | TEXT NOT NULL | 日期 `YYYY-MM-DD`（重复任务为每次发生日期） |
| isCompleted | INTEGER NOT NULL DEFAULT 0 | 0/1 |
| isFailed | INTEGER NOT NULL DEFAULT 0 | 过期未完成标记 0/1 |
| completedAt | TEXT | 完成时间，可空 |
| notes | TEXT | 备注，可空 |
| recurrenceType | TEXT | 重复类型 daily/weekday/weekend/weekly/monthly，可空 |
| recurrenceEnd | TEXT | 重复结束日期，可空 |
| deletedAt | TEXT | 软删除时间，NULL 表示未删除 |
| createdAt / updatedAt | TEXT | 时间戳 |

索引：`idx_tasks_dueDate (dueDate)`。

项目日期索引：`idx_tasks_project_dueDate (projectId, dueDate)`。

`tasks_project_insert` / `tasks_project_update` 触发器校验项目存在；使用触发器而不在新增列声明 REFERENCES，兼容启用外键且已有数据的 SQLite 旧库，避免重建任务表。

## companies — 公司（v4 新增）

| 列 | 类型 | 说明 |
| --- | --- | --- |
| id | INTEGER PK AUTOINCREMENT | 主键，默认公司固定为 1 |
| name | TEXT NOT NULL COLLATE NOCASE UNIQUE | 公司名全局唯一，初始名称为「默认公司」，可以重命名 |
| createdAt | TEXT NOT NULL | 创建时间 |

公司名和项目名均去除首尾空白，接受 1–40 个字。大小写比较采用 SQLite `NOCASE`，浏览器内存模式沿用相同规则。

## projects — 待办项目（v3 新增，v4 增加公司归属）

| 列 | 类型 | 说明 |
| --- | --- | --- |
| id | INTEGER PK AUTOINCREMENT | 主键，默认项目固定为 1 |
| companyId | INTEGER NOT NULL DEFAULT 1 | 所属公司，关联 companies(id) |
| name | TEXT NOT NULL | 项目名称，同一公司内唯一 |
| createdAt | TEXT NOT NULL | 创建时间 |

唯一约束为 `UNIQUE(companyId, name COLLATE NOCASE)`，不同公司可以使用相同的项目名称。`idx_projects_companyId` 索引支持按公司查找项目。`projects_company_insert` / `projects_company_update` 触发器校验新归属的公司存在。

编辑项目可同时保存名称和所属公司。项目主键与创建时间保留，现有任务、子任务和完成记录仍归属原项目。循环任务拆分默认继承原项目，编辑时可指定目标项目。

日历、任务统计和回收箱支持全部项目、公司下所有项目及单个项目。聚合范围通过 `projects.companyId` 查找任务归属。打卡定义、打卡记录和每日备注在各范围共享。新建任务始终归入具体项目，优先选择当前项目或公司内首个项目，其余情况选择默认项目或首个可用项目。

## task_occurrences — 重复任务每日状态

| 列 | 类型 | 说明 |
| --- | --- | --- |
| id | INTEGER PK AUTOINCREMENT | 主键 |
| taskId | INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE | 所属任务 |
| date | TEXT NOT NULL | 发生日期 `YYYY-MM-DD` |
| isCompleted | INTEGER NOT NULL DEFAULT 0 | 0/1 |
| isFailed | INTEGER NOT NULL DEFAULT 0 | 0/1 |
| isSkipped | INTEGER NOT NULL DEFAULT 0 | 跳过 0/1 |

唯一约束：`UNIQUE(taskId, date)`。

## subtasks — 子任务

| 列 | 类型 | 说明 |
| --- | --- | --- |
| id | INTEGER PK AUTOINCREMENT | 主键 |
| taskId | INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE | 所属任务 |
| title | TEXT NOT NULL | 内容 |
| sortOrder | INTEGER NOT NULL DEFAULT 0 | 排序 |
| createdAt / updatedAt | TEXT | 时间戳 |

索引：`idx_subtasks_taskId (taskId)`。

## subtask_occurrences — 子任务每日完成状态

| 列 | 类型 | 说明 |
| --- | --- | --- |
| id | INTEGER PK AUTOINCREMENT | 主键 |
| subtaskId | INTEGER NOT NULL REFERENCES subtasks(id) ON DELETE CASCADE | 所属子任务 |
| date | TEXT NOT NULL | 日期 `YYYY-MM-DD` |
| isCompleted | INTEGER NOT NULL DEFAULT 0 | 0/1 |

唯一约束：`UNIQUE(subtaskId, date)`。

## checkin_definitions — 打卡定义

| 列 | 类型 | 说明 |
| --- | --- | --- |
| id | INTEGER PK AUTOINCREMENT | 主键 |
| name | TEXT NOT NULL | 名称 |
| type | TEXT NOT NULL DEFAULT 'boolean' | numeric / boolean / text / time |
| unit | TEXT | 单位，可空 |
| sortOrder | INTEGER NOT NULL DEFAULT 0 | 排序 |
| archivedAt | TEXT | 归档时间，可空 |
| startDate / endDate | TEXT | 生效区间，可空 |
| frequency | TEXT DEFAULT 'daily' | daily/weekday/weekend/weekly/monthly |
| skipDates | TEXT | 单日跳过日期的 JSON 数组（`["YYYY-MM-DD", …]`，v2 新增；循环打卡范围删除「仅此日程」写入） |
| createdAt | TEXT NOT NULL | 时间戳 |

> 迁移版本：v2（`PRAGMA user_version`）。删除循环打卡的三种范围映射：仅此日程 → 追加 `skipDates`；此日程及此前所有 → `startDate` 前移到次日；此日程及未来所有 → `endDate` 前移到前一日。前移后若无剩余日期，整条定义归档。

## checkin_entries — 打卡记录

| 列 | 类型 | 说明 |
| --- | --- | --- |
| id | INTEGER PK AUTOINCREMENT | 主键 |
| definitionId | INTEGER NOT NULL REFERENCES checkin_definitions(id) ON DELETE CASCADE | 所属定义 |
| entryDate | TEXT NOT NULL | 日期 `YYYY-MM-DD` |
| value | TEXT NOT NULL DEFAULT '' | 值（数字/布尔/文本/时间字符串） |
| updatedAt | TEXT NOT NULL | 时间戳 |

唯一约束：`UNIQUE(definitionId, entryDate)`。

## daily_notes — 每日备注

| 列 | 类型 | 说明 |
| --- | --- | --- |
| id | INTEGER PK AUTOINCREMENT | 主键 |
| noteDate | TEXT NOT NULL UNIQUE | 日期 `YYYY-MM-DD` |
| content | TEXT NOT NULL DEFAULT '' | 内容 |
| updatedAt | TEXT NOT NULL | 时间戳 |

## achievement_definitions — 成就定义

| 列 | 类型 | 说明 |
| --- | --- | --- |
| id | INTEGER PK AUTOINCREMENT | 主键 |
| key | TEXT NOT NULL UNIQUE | 成就键 |
| title / description / icon | TEXT NOT NULL | 标题 / 描述 / 图标 |

种子数据见 `src/shared/constants.ts` 的 `ACHIEVEMENT_SEEDS`。

## earned_achievements — 已解锁成就

| 列 | 类型 | 说明 |
| --- | --- | --- |
| id | INTEGER PK AUTOINCREMENT | 主键 |
| definitionId | INTEGER NOT NULL UNIQUE REFERENCES achievement_definitions(id) ON DELETE CASCADE | 成就定义 |
| earnedAt | TEXT NOT NULL | 解锁时间 |

## receipt_notes — 桌面热敏小票（v5 新增）

| 列 | 类型 | 说明 |
| --- | --- | --- |
| id | INTEGER PK AUTOINCREMENT | 主键 |
| kind | TEXT NOT NULL | `freeform`（自由小票）/ `linked`（日历联动小票） |
| projectId | INTEGER NOT NULL DEFAULT 1 | 归属项目（创建时绑定当前/默认项目） |
| noteDate | TEXT NOT NULL | 绑定日期 `YYYY-MM-DD` |
| title | TEXT NOT NULL DEFAULT '' | 标题，可空 |
| listStyle | TEXT NOT NULL DEFAULT 'checklist' | 自由小票排版：`checklist`/`bullet`/`dash`/`numbered`/`plain` |
| itemsJson | TEXT NOT NULL DEFAULT '[]' | 自由小票条目数组 JSON |
| linkedMetaJson | TEXT | 联动小票来源与布尔打卡/每日备注附带选项 JSON |
| status | TEXT NOT NULL DEFAULT 'desktop' | `desktop`（桌面独立窗）/ `stacked`（小票叠）/ `archived`（归档箱） |
| stackOrder | INTEGER NOT NULL DEFAULT 0 | 小票叠排序 |
| alwaysOnTop | INTEGER NOT NULL DEFAULT 0 | 单张置顶 0/1 |
| posX / posY | INTEGER | 桌面窗口物理坐标（重启自动恢复） |
| stylePreset | TEXT | 票面版式：`classic` / `retro-pos` / `craft-letterpress` |
| paperColor / tapeStyle / paperWidth / fontFamily / fontSize | TEXT | 单张小票外观覆写（NULL 跟随全局/皮肤默认） |
| showTimestamp / showBarcode | INTEGER NOT NULL DEFAULT 1 | 时间戳与 SVG 条形码开关 0/1 |
| archiveEffect | TEXT | 归档时使用的特效（`crumple`/`tear`/`fold`/`fade`） |
| syncedToCalendarAt | TEXT | 自由小票已写入日历时间戳（防重复写入） |
| archivedAt / deletedAt | TEXT | 归档/删除时间 |
| createdAt / updatedAt | TEXT NOT NULL | 时间戳 |

索引：`idx_receipt_notes_status (status, updatedAt)`、`idx_receipt_notes_date (noteDate)`、`idx_receipt_notes_project (projectId, noteDate)`。

## receipt_task_links — 日历联动小票条目锁定（v5 新增）

| 列 | 类型 | 说明 |
| --- | --- | --- |
| id | INTEGER PK AUTOINCREMENT | 主键 |
| receiptId | INTEGER NOT NULL REFERENCES receipt_notes(id) ON DELETE CASCADE | 所属小票 |
| taskId | INTEGER NOT NULL | 关联 `tasks.id`（删除小票仅删本行，绝不删除原任务） |
| occurrenceDate | TEXT NOT NULL | 锁定的任务发生日期 `YYYY-MM-DD` |
| sortOrder | INTEGER NOT NULL DEFAULT 0 | 排序 |
| createdAt | TEXT NOT NULL | 加入时间 |

唯一约束：`UNIQUE(receiptId, taskId, occurrenceDate)`；索引：`idx_receipt_links_task`、`idx_receipt_links_receipt`。

## settings — KV 设置

| 列 | 类型 | 说明 |
| --- | --- | --- |
| key | TEXT PK | 键名 |
| value | TEXT NOT NULL | JSON 值 |

常用键：`theme`（light/dark/system）、`widgetPrefs`（悬浮窗位置/尺寸/置顶/透明度，JSON）、`receiptPrefs`（热敏小票打印机常驻、默认版式/纸色/胶带/归档特效/音效/同屏上限，JSON）、`lastFailedCheckDate`（过期失败标记日期）。

`selectedWorkspaceScope` 保存 JSON 对象。`{"type":"all"}` 表示全部项目，`{"type":"company","companyId":2}` 表示公司下所有项目，`{"type":"project","projectId":1}` 表示单个项目。

新键缺失时读取历史 `selectedProjectId`，其中 JSON `null` 映射到全部项目，有效项目主键映射到单个项目。范围失效或旧值无效时使用默认项目，默认项目缺失时选择首个可用项目，空项目列表回退到全部项目。公司或项目新增、编辑以及范围切换后通过 `push:projectsChanged` 同步主窗口和悬浮窗。

## 迁移约定

- 版本号存于 `PRAGMA user_version`，当前版本为 `5`。v2 新增打卡 `skipDates`，v3 新增项目及任务归属，v4 新增公司及项目的公司归属，v5 新增桌面热敏小票 `receipt_notes` 与 `receipt_task_links`。
- v4 获取 SQLite 写锁后检查版本及 `PRAGMA table_info(projects)`。缺少 `companyId` 时在同一事务内重建项目表，保留旧项目主键、名称、创建时间和自增上界，旧项目归入默认公司。事务同时创建默认公司、索引及公司归属触发器，恢复任务项目触发器并提交版本号。
- 每次结构变更：在 `SqliteDb.migrate()` 中递增版本并追加建表/改表 SQL。
- 已发布的迁移不可修改，只能追加。
- 由主窗口为尚无任务、打卡、备注或自定义公司与项目的测试库一次性写入示例。已有数据或种子标记的测试库保留其数据。正式库仅执行结构迁移。
