# Receipt Note × 日历融合功能设计

- 日期：2026-12-25（Asia/Shanghai）
- 状态：已完成需求访谈与设计共识，待结合高保真交互原型确认手感后按 P1 → P2 分期实施
- 参考灵感：[00-fish/receipt-note-downloads](https://github.com/00-fish/receipt-note-downloads)（Receipt Note v0.2.35 桌面复古热敏小票便签形态）
- 配套原型：[receipt-note-fusion.html](../../mockups/receipt-note-fusion.html)
- 关联基准：[AGENTS.md](../../../AGENTS.md) · [PROJECT_MAP.md](../../../PROJECT_MAP.md) · [schema.md](../../schema.md)

## 1. 产品定位与已确认共识

在完整保留现有桌面悬浮窗（`WidgetShell`）的前提下，为日历引入一套**桌面热敏小票便签系统**，将「复古打印/切刀撕票的轻量实体仪式感」与「日历任务/子任务/打卡/每日备注」双向融合，形成独立桌面便签与日历执行清单互补的双轨体验。

| 决策维度 | 已确认规则 |
| --- | --- |
| 产品形态 | 独立桌面小票便签系统 + 与日历双向联动；保留现有悬浮窗不替换 |
| 桌面窗口载体 | 按需呼出迷你打印机浮窗（设置支持开启「桌面常驻」摆件模式）；每张撕下的小票为独立透明桌面窗，支持任意拖拽、跨多屏与单张置顶；多张小票支持叠放（Stack）合并为 1 个小票叠窗 |
| 多窗保护与恢复 | 默认同屏展开独立小票上限 8 张（超限自动将最早的未置顶小票收进小票叠）；软件重启自动恢复桌面未归档小票与小票叠位置及置顶状态；`window-state` 插件排除 `receipt-*` 窗口 |
| 双轨小票模型 | **自由小票**：独立存储不污染日历，创建时即绑定日期（默认当天）与默认项目（默认当前工作区项目）；全部勾选完成后可选择一键把完成项写入该项目那一天。**日历联动小票**：从日历打印到桌面，勾选与日历/悬浮窗实时双向同步 |
| 日历联动同步策略 | 固定条目 + 状态实时双向同步：打印时锁定所选条目保证纸面稳定不乱跳；每条任务/子任务/打卡的完成态、改名与删除实时同步（严格遵守 `AGENTS.md` 第 11 条全端一致语义）；当日日历新增任务时仅亮轻量角标供手动拉入；跨天保留原打印日期不覆盖；删除小票绝不删原任务 |
| 日历小票内容范围 | 任务 + 子任务为主，支持 4 种打印源（今日 / 指定某日 / 当前工作区未完成 / 单条含子任务的母任务）；打印前可勾选附带「今日布尔打卡（双向同步）」与「每日备注（票尾附注）」 |
| 核心实体感玩法 | ① 打印机出纸动画 + 点击/横向滑动切纸刀撕票；② 桌面小票叠放（Stack）；③ 自由小票桌面直接双击编辑与增删条目；④ 票面细节定制（日期时间戳、自绘 SVG 条形码、清单/圆点/短横/编号排版、顶部胶带或贴纸）；⑤ Web Audio 纯代码合成音效（0 音频文件，可静音）；⑥ 宽幅小票归档箱 + 导出 PNG 长图 |
| 完成归档特效 | 全部勾选完成或手动归档时播放可切换特效，设置内支持切换并带默认项：**揉成纸团（默认）/ 撕裂 / 折叠收起 / 极简淡出**，配对应纸张音效 |
| 外观与皮肤融合 | 默认联动现有 6 套皮肤（极简留白/新拟态/温暖原木/新年中国红/报纸印刷/蒸汽波）与深浅模式；同时允许在打印机/设置里独立覆盖机身色、纸色、字体/字号/纸宽与贴纸；单张打印时可随手换纸色/胶带区分优先级 |
| 入口与归档箱位置 | 主窗顶栏保持「日历 \| 数据分析」双 Tab；顶栏右侧工具区新增入口打开宽幅「小票箱」管理弹窗；在某日详情弹窗、任务总览、现有悬浮窗、系统托盘与全局快捷键 `Alt+R` 均布置呼出/打印入口 |
| 体积与跨平台红线 | 零新增重型依赖，安装包体积维持 5~10 MB；兼容 Win x64/ARM64、macOS Apple Silicon、Linux deb；正式库 `calendar.db` 与测试库 `test-calendar.db` 严格分离 |

## 2. 桌面多窗口架构与生命周期（Tauri v2）

### 2.1 窗口拓扑与命名约定

沿用现有 `src-tauri/src/floating.rs` 已验证的透明无边框置顶窗方案，新增独立模块 `src-tauri/src/receipt_windows.rs` 管理三类小票窗口：

| 窗口 Label | 职责 | 窗口属性 | 生命周期 |
| --- | --- | --- | --- |
| `receipt-printer` | 迷你热敏打印机浮窗（输入/选任务/预览/出纸/切刀） | `decorations(false)`、`transparent(true)`、`shadow(false)`、`skip_taskbar(true)`、`resizable(false)`，约 `340×540` | 默认按需呼出，撕票或失焦/点关闭后隐藏；开启「桌面常驻」时保持常驻桌面 |
| `receipt-<id>` | 单张撕下的独立桌面小票透明窗 | `decorations(false)`、`transparent(true)`、`shadow(false)`、`skip_taskbar(true)`、`resizable(false)`，宽度按纸宽（240/280/320px），高度随内容自适应上限 | 撕票时在打印机下方偏移位置创建；支持拖动跨屏、单独置顶、收进叠放、播完归档特效后销毁窗口 |
| `receipt-stack` | 桌面小票叠窗（收拢后的小票合集） | 透明无边框置顶可选窗，折叠态约 `296×148`，展开翻阅态自适应 | 至少存在 1 张 `status='stacked'` 小票时可见；全部抽出或归档后自动隐藏 |

### 2.2 前端路由与权限最小化

1. **前端入口复用 `src/main.tsx`**：根据 `getCurrentWindow().label`（浏览器预览兼容 `?preview=receipt-printer|receipt-card|receipt-stack`）分发渲染：
   - `main` → `<App />`
   - `floating` → `<FloatingApp />`
   - `receipt-printer` → `<ReceiptPrinterApp />`
   - `receipt-stack` → `<ReceiptStackApp />`
   - `receipt-<id>` → `<ReceiptCardApp receiptId={id} />`
2. **Capabilities 扩展**：`src-tauri/capabilities/default.json` 的 `windows` 数组追加 `"receipt-printer"`、`"receipt-stack"`、`"receipt-*"`，权限集完全复用既有窗口/事件/SQL 最小权限，不新增 `fs` 或前端 `dialog` 权限（PNG 长图保存由 Rust 命令复用 `tauri_plugin_dialog` 落盘，与 `task_export.rs` 一致）。
3. **状态记忆隔离**：`src-tauri/src/lib.rs` 中 `WindowStateBuilder::with_filter` 同步排除 `receipt_windows::is_receipt_window_label(label)`，避免污染 `window-state` 插件文件；小票窗位置 `(posX, posY)`、置顶 `alwaysOnTop` 统一由 SQLite 维护。
4. **Windows 透明窗修复与跨平台降级**：
   - Windows WebView2 复用 `floating.rs` 的 `0×0 → 目标尺寸` 重置技巧解决透明窗初绘白底问题。
   - Linux 非合成桌面环境通过 `data-transparent-fallback` 类退化为不透明圆角纸卡+边框阴影，确保文字清晰可读。
5. **同屏窗口上限与生命周期规则**：
   - 同屏展开的 `receipt-<id>` 默认上限为 `maxOpenDesktopReceipts = 8`（可在设置中调整 4~12）。
   - 撕下新小票触发超限时，自动挑选**最早创建且未置顶**的桌面小票收拢进 `receipt-stack` 并弹出轻提示；若全部置顶则挑最早的 1 张收拢。
   - 主窗口点关闭隐藏至托盘时，不隐藏已贴在桌面的小票与小票叠；仅在用户触发托盘「隐藏/显示全部小票」或彻底「退出」时统一隐藏/销毁。
   - 托盘菜单新增「打开小票打印机」「显示/隐藏桌面小票」；全局快捷键新增 `Alt+R` 唤起/隐藏迷你打印机（测试模式按既有规则跳过注册，避免与正式版冲突）。

## 3. 数据架构与 SQLite v5 迁移

### 3.1 新增数据表（`PRAGMA user_version = 5`）

变更遵循 `docs/schema.md` 规范，仅追加 v5 迁移脚本，`SqliteDb` 与 `MemoryDb` 同接口双实现，正式库 `calendar.db` 与测试库 `test-calendar.db` 自动隔离。

#### `receipt_notes` — 小票主表

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `INTEGER PK AUTOINCREMENT` | 主键 |
| `kind` | `TEXT NOT NULL` | `'freeform'`（自由小票）或 `'linked'`（日历联动小票） |
| `projectId` | `INTEGER NOT NULL DEFAULT 1` | 归属项目（创建时锁定当前项目或默认项目，触发器校验项目存在，与 `tasks` 一致） |
| `noteDate` | `TEXT NOT NULL` | 小票绑定日期 `YYYY-MM-DD`（创建/打印默认今日，联动票可为指定日期） |
| `title` | `TEXT NOT NULL DEFAULT ''` | 标题（自由小票可空；联动小票如「今日行动小票」或项目名） |
| `listStyle` | `TEXT NOT NULL DEFAULT 'checklist'` | 自由小票条目排版：`checklist` / `bullet` / `dash` / `numbered` / `plain` |
| `itemsJson` | `TEXT NOT NULL DEFAULT '[]'` | 自由小票结构化条目数组 JSON：`[{ id, text, done, sortOrder }]` |
| `linkedMetaJson` | `TEXT` | 日历联动小票元数据 JSON：`{ sourceType, scope, includeBooleanCheckins, checkinDefIds, includeDailyNote, lockedDate }` |
| `status` | `TEXT NOT NULL DEFAULT 'desktop'` | 状态：`desktop`（桌面独立窗）/ `stacked`（小票叠）/ `archived`（归档箱）/ `deleted`（已软删） |
| `stackOrder` | `INTEGER NOT NULL DEFAULT 0` | 在小票叠中的排序 |
| `alwaysOnTop` | `INTEGER NOT NULL DEFAULT 0` | 桌面单张置顶开关 `0/1` |
| `posX` / `posY` | `INTEGER` | 桌面窗口左上角物理坐标（可空表示首次自动排布） |
| `stylePreset` | `TEXT` | 票面质感版式：`classic`（经典极简）/ `retro-pos`（复古收银热敏）/ `craft-letterpress`（棉纸活版），NULL 跟随全局/皮肤默认 |
| `paperColor` | `TEXT` | 单张覆写纸色键（NULL 表示跟随全局/皮肤默认） |
| `tapeStyle` | `TEXT` | 顶部胶带/贴纸样式键（NULL 表示跟随全局默认或无装饰） |
| `paperWidth` | `TEXT` | 纸宽档位 `narrow` / `standard` / `wide`（NULL 跟随全局） |
| `fontFamily` | `TEXT` | 字体档位 `mono` / `sans` / `hand`（NULL 跟随全局） |
| `fontSize` | `TEXT` | 字号档位 `sm` / `md` / `lg`（NULL 跟随全局） |
| `showTimestamp` | `INTEGER NOT NULL DEFAULT 1` | 票头显示日期时间 `0/1` |
| `showBarcode` | `INTEGER NOT NULL DEFAULT 1` | 票尾显示 SVG 条形码 `0/1` |
| `archiveEffect` | `TEXT` | 本张归档时使用的特效记录（`crumple`/`tear`/`fold`/`fade`） |
| `syncedToCalendarAt` | `TEXT` | 自由小票已写入日历的时间戳（非空表示已入历，严防重复导入） |
| `archivedAt` | `TEXT` | 归档时间，可空 |
| `deletedAt` | `TEXT` | 软删除时间，可空 |
| `createdAt` / `updatedAt` | `TEXT NOT NULL` | ISO 时间戳 |

索引：`idx_receipt_notes_status (status, updatedAt)`、`idx_receipt_notes_date (noteDate)`、`idx_receipt_notes_project (projectId, noteDate)`。

#### `receipt_task_links` — 日历联动小票条目锁定表

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `INTEGER PK AUTOINCREMENT` | 主键 |
| `receiptId` | `INTEGER NOT NULL REFERENCES receipt_notes(id) ON DELETE CASCADE` | 所属小票 |
| `taskId` | `INTEGER NOT NULL` | 关联日历 `tasks.id`（故意不建 `ON DELETE CASCADE` 反向删任务，删除小票仅删本链接行） |
| `occurrenceDate` | `TEXT NOT NULL` | 锁定的任务发生日期 `YYYY-MM-DD`（普通任务为 `dueDate`，循环任务为该次发生日） |
| `sortOrder` | `INTEGER NOT NULL DEFAULT 0` | 票面排序 |
| `createdAt` | `TEXT NOT NULL` | 加入时间 |

唯一约束：`UNIQUE(receiptId, taskId, occurrenceDate)`；索引：`idx_receipt_links_task (taskId, occurrenceDate)`。

#### `settings` 新增偏好键 `receiptPrefs`

```ts
export interface ReceiptPrefs {
  printerPinnedToDesktop: boolean      // 迷你打印机是否常驻桌面（默认 false）
  printerPosX: number | null
  printerPosY: number | null
  followSkin: boolean                  // 默认联动当前日历皮肤（默认 true）
  stylePreset: 'classic' | 'retro-pos' | 'craft-letterpress' // 默认票面版式质感
  housingColor: string | null          // 手动覆盖机身色（null 随皮肤）
  paperColor: string | null            // 手动覆盖纸色（null 随皮肤）
  fontFamily: 'mono' | 'sans' | 'hand' // 默认 'mono'
  fontSize: 'sm' | 'md' | 'lg'         // 默认 'md'
  paperWidth: 'narrow' | 'standard' | 'wide' // 默认 'standard'
  defaultTape: string                  // 默认装饰胶带/贴纸（默认 'washi-cream'）
  showTimestamp: boolean               // 默认 true
  showBarcode: boolean                 // 默认 true
  archiveEffect: 'crumple' | 'tear' | 'fold' | 'fade' // 默认 'crumple'
  soundEnabled: boolean                // 默认 true
  maxOpenDesktopReceipts: number       // 默认 8
}
```

### 3.2 新增 IPC 通道与跨窗口同步协议

在 `src/shared/ipc-channels.ts` 中追加数据与系统通道，统一经 `src/lib/ipc-bridge.ts` 路由（浏览器预览走 `MemoryDb` 降级）：

- **数据通道（`receipts:*`）**：
  - `RECEIPTS_LIST`（按状态/工作区/日期/关键词筛选）、`RECEIPTS_GET`（含联动票实时水合的任务/子任务/打卡/每日备注及「当日新增未入票任务计数」）、`RECEIPTS_CREATE`、`RECEIPTS_UPDATE`、`RECEIPTS_DELETE`（软删或彻底删除小票，严禁删日历原任务）、`RECEIPTS_SYNC_NEW_TASKS`（联动票点击新增角标后追加缺失任务链接）、`RECEIPTS_COMMIT_FREEFORM_TO_CALENDAR`（自由小票全部完成后原子写入目标项目+目标日期的日历任务并设置 `syncedToCalendarAt`）、`RECEIPTS_GET_PREFS` / `RECEIPTS_SAVE_PREFS`。
- **系统窗口通道（`system:receipt*`）**：
  - `SYSTEM_RECEIPT_TOGGLE_PRINTER`、`SYSTEM_RECEIPT_SET_PRINTER_PINNED`、`SYSTEM_RECEIPT_OPEN_CARD`、`SYSTEM_RECEIPT_CLOSE_CARD`、`SYSTEM_RECEIPT_SET_CARD_TOP`、`SYSTEM_RECEIPT_TOGGLE_STACK`、`SYSTEM_RECEIPT_TOGGLE_ALL_DESKTOP`、`SYSTEM_RECEIPT_EXPORT_PNG`（前端 Canvas 渲染 DataURL/PNG 字节，Rust 侧弹系统保存框安全写入）。
- **跨窗推送事件（`push:*`）**：
  - 新增 `PUSH_RECEIPTS_CHANGED`（任何小票打印/编辑/叠放/归档/偏好变更时广播给 `main`、`receipt-printer`、`receipt-stack` 及所有 `receipt-*`）。
  - 复用既有 `PUSH_WIDGET_DATA_REFRESH` 与 `PUSH_PROJECTS_CHANGED`：
    - 在桌面联动小票上勾选母任务、子任务或布尔打卡时，直接复用 `tasksApi.update` / `tasksApi.updateOccurrence` / `tasksApi.toggleSubtask` / `checkinsApi.upsertEntry` 同一套底层数据入口，严格执行 **AGENTS.md 第 11 条**（完成母任务展示层联动划掉子任务不改子任务库表，取消完成时恢复子任务真实状态），并立即广播刷新主日历与悬浮窗。
    - 主日历或悬浮窗更新任务/打卡/每日备注后，所有展开的 `receipt-*` 联动窗口自动重新水合状态与「当日新增任务角标」。

## 4. 核心交互流与细节规格

### 4.1 打印机出纸与切纸刀撕票仪式

1. **打印机面板与物理结构**：上方为可配置颜色的复古热敏机身，底部为带内凹投影与待机纸头（paper lip）的出纸槽，槽口下沿直接集成**拉丝金属锯齿切纸条 + 滚花推刀滑块**；中部为自由/联动编辑选单区与紧凑样式条。
2. **步进式热敏吐纸**：点击「打印出纸」（或 `Ctrl+Enter`）后，经历约 100ms 压纸轮咬合预热，随后由 `requestAnimationFrame` 驱动**逐行步进进纸**（时长随纸长自适应 720–1380ms，叠加热敏步进微节奏与机身 0.6px 细腻震动、出纸口热敏微光与凹槽投射阴影），吐纸末段伴随自然纸张垂坠弹性回摆；走纸完成时锯齿刀口流光提示就绪。
3. **三手势物理切纸撕票（实时进度耦合）**：
   - **横向滑刀**：按住金属推刀沿锯齿右滑，纸顶沿锯齿随刀口进度（`0→100%`）实时切出裂口，已切开的左半边受重力绕右侧未断角自然倾垂（最高约 `-8.5°` + 下垂位移），并触发与划切速度耦合的连续撕纸颗粒声；过 74% 阈值后自动清脆绷断。
   - **抓纸斜拉撕断（Pull-to-Tear）**：直接按住垂出的纸条向下/斜下拉扯，先呈现纸张张力阻尼微拉长，再沿锯齿渐进撕裂并顺势绷断。
   - **单击自动扫刀**：单击锯齿刀口触发 300ms 顺滑自动滑刀动画（刀块从左滑至右、纸张同步倾垂撕断），绝不瞬间消失。
4. **零瞬移 FLIP 物理落纸**：撕断瞬间按纸张实际屏幕坐标无缝接管，先在切口处微坠弹离，再以 GPU 60fps 弧线飞向桌面目标位置（伴随悬浮投影抬升→落定回正与轻拍桌面声），最后顶部胶带/贴纸以轻按压动效贴合落定，正式变为独立桌面透明窗 `receipt-<id>`；若打印机未常驻，则待纸条飞离槽口后再柔和隐藏机身。

### 4.2 双轨小票桌面交互与日历联动细节

1. **自由小票（`kind='freeform'`）**：
   - 创建时绑定 `noteDate`（默认今日，可修改）和 `projectId`（默认当前激活项目或默认项目 `id=1`）。
   - 贴在桌面后支持**双击正文或条目直接编辑**、回车新增条目、拖拽排序或勾选完成。
   - **全部完成写入日历**：当清单所有非空条目均变为 `done=true` 且 `syncedToCalendarAt IS NULL` 时，票底淡入轻量确认条：「全部完成！写入「项目名 · M月d日」日历？ [加入日历并归档] [仅归档]」。
   - 映射规则：
     - 有标题 + 清单条目 → 在 `projectId` 的 `noteDate` 创建 1 条已完成母任务（标题=小票标题，`isCompleted=true`）+ 对应已完成子任务；
     - 无标题 + 多条清单 → 每条清单在该项目该日分别创建 1 条独立已完成任务；
     - 纯文本无清单 → 创建 1 条已完成任务（首行作标题、全文作 notes）。
     - 写入成功后立即设置 `syncedToCalendarAt = nowIso()` 防止重复写入，并触发选定的归档特效收窗归档。
2. **日历联动小票（`kind='linked'`）**：
   - 4 种打印源：`today`（今日待办）/ `date`（指定日期）/ `scope`（当前工作区未完成）/ `singleTask`（单条母任务及全部子任务）；打印前默认勾选未完成项，允许手动取消不想上票的条目。
   - 可选附带项：默认关闭，勾选「附带今日布尔打卡」时展示当日生效的 `type='boolean'` 打卡项（可直接点选双向回写）；勾选「附带每日备注」时将当日 `daily_notes` 打印在票尾附注区。
   - 锁定与同步：打印后仅展示 `receipt_task_links` 中的条目，纸长稳定；若日历中对应任务被修改标题、勾选完成/取消、增删子任务或软删除，小票实时同步（软删的任务显示灰化划除标记，不突兀跳行）；若该绑定日期的日历新增了任务，票头右上角出现「+N 新增」轻量角标，点击后勾选追加进本张小票。
   - 跨天与收尾：跨天后 `noteDate` 保持原日期不覆盖；票内所有任务/勾选的打卡全部完成时，票底同样提示「本张小票已全部完成，收进归档？」，点确认即播放归档特效进入小票箱。

### 4.3 归档特效与 Web Audio 合成音效

所有特效纯前端 CSS 3D / SVG `clip-path` / Canvas 轻量实现，音效全部基于浏览器原生 `AudioContext` 合成（不打包 `.mp3`/`.wav`）：

| 特效键 | 名称 | 视觉动画（约 520–680ms） | Web Audio 合成音色 |
| --- | --- | --- | --- |
| `crumple`（默认） | 揉成纸团 | 多段褶皱阴影叠现 → 纸张向中心不规则多边形坍缩成纸团 → 轻微弹跳弧线飞入右下角归档方向消失 | 滤波粉红噪声短促搓揉包络（3 段褶皱脉冲） |
| `tear` | 撕裂 | 中部锯齿裂纹高光划过 → 上下半张分别向斜左/斜右旋转分离并重力下坠淡出 | 高通白噪声扫频撕裂声（前脆后轻） |
| `fold` | 折叠收起 | 纸张沿水平中线 3D `rotateX` 两次精准对折成小方块 → 向上/侧滑缩进归档位 | 两段低频柔纸折压沙沙声 + 清脆收口滴声 |
| `fade` | 极简淡出 | 纸张轻微上浮 10px 并平滑透明消失（适配低配设备或安静办公偏好） | 柔和单音完成提示（静音时无声） |

另有**热敏步进走纸声**（滤波机械齿轮脉冲 + 细腻热敏纸摩擦嘶声）、**速度耦合动态撕纸声**（随推刀/拉纸速度实时触发纤维裂口颗粒声 + 断口清脆绷断尾音）、**纸片落桌轻拍声**与**打勾轻击声**，统一受 `receiptPrefs.soundEnabled` 控制。

### 4.4 外观与 6 套日历皮肤联动映射

当 `receiptPrefs.followSkin = true` 且未手动覆写时，自动套用对应皮肤预设（深色模式下机身跟随暗色调，纸张默认保持温暖可读的物理纸面感，也可切至深墨纸）：

| 日历皮肤 | 默认打印机机身 | 默认纸色 | 特色纹理/装饰建议 |
| --- | --- | --- | --- |
| `minimal` 极简留白 | 哑光浅灰白 / 暗夜碳黑 | 经典热敏纯白 `#ffffff` | 细灰虚线、无胶带或半透明磨砂胶带 |
| `neu` 新拟态 | 雾蓝灰柔光机身 `#dde5f0` | 柔和冷白 `#f7f9fc` | 柔和内凹卡槽与柔影纸边 |
| `warm-wood` 温暖原木 | 胡桃木棕机身 `#5a3e28` | 复古奶油米黄 `#faf3e3` | 牛皮纸胶带 + 暖棕油墨字 |
| `cny` 新年中国红 | 朱砂漆红机身 `#9e2a2b` | 宣纸暖米 `#fbf5e6` | 鎏金暗纹胶带 + 印章风票头 |
| `press` 报纸印刷 | 铅字炭黑机身 `#242320` | 复古新闻纸 `#f3efe4` | 铅字等宽粗分割线 + 复古条码 |
| `vapor` 蒸汽波 | 赛博紫粉渐变机身 `#311857` | 霓虹浅粉纸 `#fff0fa` | 渐变霓虹胶带 + 青粉双色标识 |

单张小票打印前与贴上桌面后均可随时切换 **3 套票面质感版式**（`classic` 经典极简普通日常版 / `retro-pos` 复古收银热敏版含纸卷曲率明暗与汇总尾注 / `craft-letterpress` 高质感棉纸活版含纤维纸纹、双线内框与四角花饰），并可临时点击更换纸色（经典白/复古米黄/樱花粉/薄荷绿/淡天蓝/牛皮纸/暗夜黑）与顶部胶带/贴纸（无/米白和纸胶带/格纹胶带/红印章贴纸/星星贴纸/图钉），仅作用于该张小票。

### 4.5 入口分布与宽幅「小票箱」管理弹窗

- **主窗顶栏**：保持中间「日历 \| 数据分析」双 Tab 不动；右侧工具区在「日历模式」左侧新增小票按钮（点击打开宽幅「小票箱」弹窗，右键或弹窗内按钮可直接呼出打印机）。
- **宽幅「小票箱」弹窗（参考 `TaskExportDialog` 960–1020px 宽幅 Radix Dialog）**：
  - 顶部筛选条：状态标签（全部 / 桌面中 / 小票叠 / 已归档）、类型（全部 / 自由小票 / 日历联动）、工作区范围（默认跟随当前工作区，支持一键切回「全部」）、日期与关键词搜索。
  - 卡片墙：多列瀑布流/网格展示缩略热敏纸票面，单张支持：**重贴回桌面**、**移入小票叠**、**导出 PNG 长图**（原生 Canvas 2D 按 2× Retina 分辨率精确重绘锯齿边、胶带、排版与条形码，零外部截图库）、**永久删除**（日历小票再次提示不删原任务）。
- **全域快捷打印入口**：`DayDetailPopup` 头部新增「打印今日小票」图标按钮；`TaskOverviewPanel` 工具栏新增「打印小票」图标；`WidgetShell` 顶栏新增「打成小票」图标；系统托盘菜单追加「打开小票打印机」与「显示/隐藏桌面小票」；全局快捷键 `Alt+R` 唤起/隐藏打印机。

## 5. 体积、性能与跨平台红线

1. **零重型新增依赖**：不引入 `html2canvas`、`framer-motion`、`howler`、`jsbarcode` 等重库；条形码自绘 SVG、长图导出走原生 Canvas 2D、音效走 Web Audio API、特效走 CSS 3D + SVG/Canvas，增量体积 < 60 KB（gzipped），严格保证 NSIS 安装包留在 **5~10 MB** 区间。
2. **跨平台矩阵**：按 `AGENTS.md` 固定 4 平台矩阵（Windows x64/ARM64、macOS Apple Silicon、Linux amd64）保持无平台硬编码依赖；Rust 侧 Windows 专用 WebView2 透明重置继续使用 `#[cfg(windows)]` 条件编译。
3. **测试与正式隔离**：所有迁移与示例数据遵循既有 `CALENDAR_TEST_MODE=1` 机制，绝不向正式 `calendar.db` 写入测试样本，安装包不包含任何 `.db` 文件。

## 6. 两期实施计划与涉及文件清单

### 第一期（P1）：核心闭环与双轨联动
目标：打通「打印 → 切刀撕票 → 独立桌面小票 → 日历双向实时同步 → 自由小票完成入历 → 4 种归档特效 → 宽幅小票箱」完整闭环。

- **Rust 后端**：新增 `src-tauri/src/receipt_windows.rs`；改动 `src-tauri/src/lib.rs`、`commands.rs`、`tray.rs`、`src-tauri/capabilities/default.json`。
- **数据与状态**：新增 `src/lib/receipts.ts`（模型/校验/默认外观/条形码编码）、`src/lib/receipt-audio.ts`（基础走纸/撕纸/归档 Web Audio 合成）、`src/store/useReceiptStore.ts`；改动 `src/shared/types.ts`、`src/shared/ipc-channels.ts`、`src/lib/db.ts`（v5 迁移 + SqliteDb/MemoryDb 双实现）、`src/lib/ipc-bridge.ts`、`src/api/index.ts`、`docs/schema.md`。
- **前端界面**：新增 `src/receipt/` 目录（`ReceiptPrinterApp.tsx`、`ReceiptCardApp.tsx`、`ReceiptPaper.tsx`、`ReceiptCutter.tsx`、`ReceiptArchiveAnimation.tsx`、`ReceiptBoxDialog.tsx`、`ReceiptSettingsSection.tsx`）；改动 `src/main.tsx`、`src/components/layout/TabBar.tsx`、`SettingsDialog.tsx`、`src/components/calendar/DayDetailPopup.tsx`、`src/components/sidebar/TaskOverviewPanel.tsx`、`src/widget/WidgetShell.tsx`。

### 第二期（P2）：小票叠放、完整装饰与 PNG 长图导出
目标：补齐多票桌面收纳、完整视觉装饰定制、音效润色与离线长图导出。

- **叠放窗**：新增 `src/receipt/ReceiptStackApp.tsx` 与 Rust 侧 `receipt-stack` 窗口协同、同屏超限自动入叠、右键/托盘一键散开与收拢。
- **装饰与外观**：补全 6 套皮肤专属机身与胶带贴纸套件、单票覆写面板与预览联动。
- **长图与保存**：新增 `src/lib/receipt-png-export.ts`（Canvas 2D 2× 锯齿长图绘制）及 Rust 侧 `save_receipt_png` 系统保存命令（复用 `tauri_plugin_dialog`）。

### 验收标准
1. `npm run build` 与 `npm test`（含 v5 迁移、双轨映射、防重复入历与同屏上限纯函数单测）零报错通过；`cargo check` 通过。
2. 桌面日历联动小票与主日历（月/周/详情/总览）、悬浮窗勾选母任务与子任务表现 100% 一致（完成联动划掉、取消恢复子任务真实状态）。
3. 自由小票全部完成确认写入日历后准确落入目标项目与目标日期，且二次操作不重复写入；删除日历小票不删原任务。
4. 4 种归档特效（揉纸团/撕裂/折叠/淡出）流畅无残留窗口，音效可静音，安装包体积仍在 5~10 MB。
