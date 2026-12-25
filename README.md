# 日历 · Calendar

本地优先的桌面日历应用：集日历视图、公司与项目两级管理、任务/子任务、每日打卡、备注、数据分析、纯日历（农历/节气/节假日）、桌面热敏小票便签系统与未完成任务 PDF 导出于一体，集成系统托盘、置顶悬浮窗与开机自启。基于 **Tauri v2 + React + Vite + Tailwind CSS v4 + Shadcn/ui**，全部数据存储在本机 SQLite，无任何云服务。

## 下载与安装

| 平台 | 版本 / 适用场景 | 最新版本 | 文件大小 | 下载链接 |
| --- | --- | --- | --- | --- |
| **Windows x64（推荐）** | 标准安装版（NSIS `.exe`，支持覆盖升级） | **v0.15.0** | 2.27 MiB | [下载 Windows x64 安装包](https://github.com/LilNn999/calendar-tauri/releases/download/v0.15.0/calendar-tauri_0.15.0_x64-setup.exe) |
| **Windows ARM64** | 适配 Surface / Snapdragon ARM 设备（NSIS `.exe`） | **v0.15.0** | 约 2.08 MiB | [下载 Windows ARM64 安装包](https://github.com/LilNn999/calendar-tauri/releases/download/v0.15.0/calendar-tauri_0.15.0_arm64-setup.exe) |
| **macOS（Apple Silicon）** | M1–M4 芯片（`.dmg`） | **v0.15.0** | 约 5.55 MiB | [下载 macOS ARM64](https://github.com/LilNn999/calendar-tauri/releases/download/v0.15.0/calendar-tauri_0.15.0_aarch64.dmg) |
| **Linux（Debian / Ubuntu）** | x64 安装包（`.deb`） | **v0.15.0** | 约 3.15 MiB | [下载 Linux .deb](https://github.com/LilNn999/calendar-tauri/releases/download/v0.15.0/calendar-tauri_0.15.0_amd64.deb) |
| **全部历史版本与校验码** | GitHub Releases | Latest | — | [前往 GitHub Releases](https://github.com/LilNn999/calendar-tauri/releases/latest) |

> **各平台安装与升级说明**
> - **Windows（`.exe`）**：支持直接覆盖升级并自动停止旧进程，**不会删除 `%APPDATA%\com.calendar.desktop\calendar.db` 中的正式数据**；从 v0.13.0 之前版本升级时，已有项目与任务将自动无损归入「默认公司」。首次运行若遇到 SmartScreen 提示，点击「更多信息 → 仍要运行」即可。
> - **macOS（Apple Silicon）**：当前安装包未附带 Apple 付费开发者签名，拖入「应用程序」后首次打开若提示“已损坏”或“无法验证开发者”，在终端执行一次 `xattr -cr /Applications/日历.app` 后即可正常打开。
> - **Linux（`.deb`）**：执行 `sudo apt install ./calendar-tauri_0.15.0_amd64.deb` 即可完成安装。
> - **PDF 导出平台说明**：当前原生 PDF 导出基于 Windows WebView2 实现，macOS / Linux 端暂提示仅支持 Windows 版，其余日历、公司/项目层级、桌面热敏小票便签、打卡、备注、统计与悬浮窗功能三端完整可用。
> - **多平台自动构建**：仓库已配置 [.github/workflows/release.yml](.github/workflows/release.yml)，推送 `v*` 标签即可由 GitHub Actions 自动产出上述 4 个平台的标准安装包。

## 界面预览

### 主日历视图与「公司 → 项目」两级切换（极简留白 · 浅色）

按「公司 → 项目」两级管理待办，支持查看「全部项目」「单家公司聚合视图」或「单个项目」，新建/编辑项目时可随时调整所属公司。

![主日历与公司项目两级切换](docs/screenshots/calendar-hierarchy.png)

### 桌面热敏小票便签系统（迷你打印机、三套质感版式与微型扇形小票叠）

`Alt+R` 随时呼出迷你热敏打印机（可设桌面常驻），支持自由小票（完成后一键写入日历）与日历联动小票（任务、子任务与开关/数值/文字/时间四类每日打卡实时双向同步），内置「经典极简 / 复古热敏 / 棉纸活版」三套质感版式、三手势切纸、4 种 60fps 物理归档动画与默认停靠桌面右下角且联动当前日历皮肤的微型扇形小票叠（可在设置中单独关闭显示；收进时带实体纸张滑飞与扇形接住动画，支持滚轮翻票、双击抽出或打票与单击展开列表）。

> 灵感来源：桌面热敏纸打印机与便签小票交互创意借鉴自 **[Receipt Note (`00-fish/receipt-note-downloads`)](https://github.com/00-fish/receipt-note-downloads)**，并在此基础上独立重构实现，与本应用的日历任务、打卡和本地 SQLite 数据流深度融合。

![桌面热敏小票打印机与三套质感小票](docs/screenshots/receipt-printer-desktop.png)

### 顶部「小票墙」Tab 与 2× 高清 PNG 长图导出

主窗顶部 Tab 栏可直接切换「日历 / 数据分析 / 小票墙」，整页宽幅画廊支持按状态（桌面中 / 小票叠 / 已归档）、类型、工作区与关键词筛选，随时一键贴回桌面、收进小票叠或导出 2× 高清 PNG 长图；删除小票绝不影响日历原任务。

![小票墙标签页管理与筛选导出](docs/screenshots/receipt-box.png)

### 纯日历模式、法定节假日角标与月度天数统计（新年中国红 · 浅色）

内置 1900–2100 年农历、二十四节气及 2025–2027 年国务院办公厅放假调休数据，月历标题旁可悬停/点击查看当月工作日、休息日、法定节假日与补班详情。

![新年中国红纯日历与月度天数统计](docs/screenshots/calendar-pure-cny.png)

### 未完成任务 PDF 导出与皮肤实时预览（温暖原木 · 浅色）

支持按全部、单家公司或单个项目导出未完成母任务及其全部子任务（保留已完成子任务的勾选与划线），弹窗预览自动适配六套皮肤与深浅主题，PDF 输出保持白底 A4 排版。

![未完成任务导出与温暖原木皮肤预览](docs/screenshots/task-export-wood.png)

### 数据分析与习惯趋势统计（极简留白 · 浅色）

内置完成率环形图、每日完成率柱状图、连续完成天数、循环任务趋势与数值/时间型打卡折线图，全部使用自绘 SVG，零重型图表库依赖。

![日间模式数据分析页](docs/screenshots/analytics-light.png)

## 功能一览

- 🏢 **公司与项目两级管理**：点击标题栏切换器按「公司 → 项目」两级管理待办，支持新建/重命名公司、新建项目、编辑项目名称与所属公司；支持全部、单公司聚合与单项目三种视图范围，日历、统计、回收箱、悬浮窗与 PDF 导出全端联动，打卡与每日备注全局共享。
- 🗓️ **多模式日历**：月视图、周视图与纯日历模式（农历、二十四节气、传统节日及 2025–2027 法定节假日「休/班」角标），支持年月面板快速跨年跳转。
- 📈 **月度天数统计**：悬停或点击月历标题旁的统计图标，查看当月工作日、休息日、法定节假日天数与假期、调休补班安排；未收录年度自动标注为按周末估算。
- ✅ **任务与子任务**：高/中/低优先级、普通与循环任务（每日/工作日/周末/每周/每月，支持按单日/此前/此后范围编辑与删除）、子任务拖拽排序与母子完成状态全端联动、30 天回收箱。
- 🧾 **桌面热敏小票便签系统**：`Alt+R`（或系统托盘/界面按钮）呼出迷你热敏打印机（可设桌面常驻），保留原有悬浮窗；支持**自由小票**（桌面双击编辑、回车追加、全部完成后一键写入对应项目当日日历）与**日历联动小票**（实时双向同步任务、子任务及开关/数值/文字/时间四类每日打卡与备注，删除小票不删原任务）；内置 60fps 阻尼弹簧走纸、三手势切纸、3 套票面质感（经典极简 / 复古热敏 / 棉纸活版）、4 种物理归档动画（揉成纸团 / 斜向撕裂 / 双次 3D 对折 / 盖戳淡出，设置页可试看）及 Web Audio 合成音效，支持单张桌面置顶、默认停靠桌面右下角且联动当前日历皮肤的微型扇形小票叠（可在设置中单独隐藏，带收进过渡动画、滚轮翻票与双击抽出）、顶部「小票墙」Tab 整页检索与 2× 高清 PNG 长图导出。
- 📄 **未完成任务导出（PDF）**：任务总览一键预览并导出 A4 PDF 清单，支持按全部/公司/项目筛选及可选包含循环任务，纯只读快照不影响现有任务状态。
- 🔥 **每日打卡与备注**：支持开关、数值、文字、时间四种打卡类型与灵活生效周期；按日期关联每日备注卡片。
- 📊 **数据统计**：按周/月/季/年维度统计完成率、每日完成趋势、连续天数、循环任务达成度与数值打卡曲线（自绘 SVG）。
- 🎨 **六套皮肤 × 深浅双主题**：内置极简留白、新拟态、温暖原木、新年中国红、报纸印刷、蒸汽波六套皮肤，均支持浅色/深色/跟随系统并跨窗口实时同步。
- 🪟 **系统集成**：系统托盘菜单、`Alt+Q` 置顶透明悬浮窗、`Alt+R` 迷你热敏打印机、`Ctrl+Shift+M` 显隐主窗、开机自启、单实例与窗口位置记忆。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 桌面壳 | Tauri v2（Rust） |
| 前端 | React 19 + TypeScript + Vite |
| 样式 | Tailwind CSS v4（CSS-first 主题令牌） |
| 组件 | Shadcn/ui（Radix UI + CVA） |
| 状态 | Zustand |
| 存储 | SQLite（`tauri-plugin-sql`，正式 `calendar.db` / 测试 `test-calendar.db`，位于应用数据目录） |
| 打包 | NSIS 安装包（当前约 2.27 MiB，目标 5~10 MB） |

## 环境要求

| 依赖 | 版本 | 用途 |
| --- | --- | --- |
| Node.js | ≥ 20 | 前端构建 |
| Rust 工具链 | stable（≥ 1.77.2） | Tauri 后端编译 |
| Visual Studio Build Tools | 2022（含"使用 C++ 的桌面开发"） | Windows MSVC 链接器 |
| WebView2 Runtime | 已随 Win10/11 预装 | 渲染 WebView |

> 尚未安装 Rust / VS Build Tools 时，请先完成安装：
> 1. 安装 [Rust](https://rustup.rs)：`winget install Rustlang.Rustup`，重启终端
> 2. 安装 VS Build Tools：`winget install Microsoft.VisualStudio.2022.BuildTools`，勾选 *使用 C++ 的桌面开发* 工作负载
> 3. 验证：`rustc -V && cargo -V` 可用

## 快速开始

```bash
# 1. 安装前端依赖
npm install

# 2. 浏览器预览（数据走内存模拟，可完整体验 UI）
npm run dev          # http://localhost:1420

# 3. 桌面开发模式（需 Rust 工具链）
npm run tauri dev

# 4. 运行单元测试与前端生产构建
npm test
npm run build

# 5. 打包 NSIS 安装包（产物在 src-tauri/target/release/bundle/nsis/）
npm run tauri build
```

## 打包体积优化（5~10 MB 目标）

- `Cargo.toml`：release 开启 `lto = true`、`opt-level = "s"`、`strip = true`、`codegen-units = 1`
- `tauri.conf.json`：仅 NSIS 目标、LZMA 压缩、`installMode: currentUser`
- WebView2 采用 `downloadBootstrapper`：安装器不再内嵌运行时（大幅减小体积）
- 前端不引入图表等重依赖，统计图表全部自绘 SVG
- 若安装器仍需减重，可将 `bundle.windows.nsis.compression` 保持 LZMA 并移除多余语言

## 项目结构

```text
├── AGENTS.md / PROJECT_MAP.md / CHANGELOG.md   # 开发规范、项目地图与变更记录
├── docs/
│   ├── schema.md                               # SQLite 数据表结构与迁移说明
│   ├── build-notes.md                          # 版本构建与安装包校验记录
│   └── screenshots/                            # README 界面展示截图
├── src/                                        # React 前端
│   ├── components/                             #   calendar / projects / tasks / checkins / analytics / layout / ui
│   ├── receipt/                                #   桌面热敏小票（打印机、桌面卡片窗、微型扇形小票叠、物理归档舞台）
│   ├── lib/                                    #   db / ipc-bridge / projects / holidays / lunar / task-export-* / receipt-*
│   ├── store/                                  #   Zustand 全局状态（含 useReceiptStore）
│   ├── pages/                                  #   CalendarPage / AnalyticsPage / ReceiptWallPage
│   └── widget/                                 #   置顶悬浮窗组件
├── src-tauri/                                  # Rust 后端
│   ├── src/                                    #   lib.rs / tray.rs / floating.rs / receipt_windows.rs / commands.rs / project_migration.rs / task_export.rs
│   ├── capabilities/                           #   最小权限集
│   ├── windows/                                #   NSIS 模板与安装清理钩子
│   └── tauri.conf.json
└── scripts/                                    # 构建检测与图标生成脚本
```

## 常见问题

- **`cargo` 不是内部或外部命令**：未安装 Rust 工具链，见上文环境要求。
- **链接失败 / 找不到 `link.exe`**：未安装 VS Build Tools 的 C++ 桌面开发负载。
- **`npm run tauri dev` 白屏**：确认 `npm run dev` 先行启动或端口 1420 未被占用。
- **托盘不显示**：Windows 需重新登录或等待 Explorer 刷新托盘图标。

## 数据与隐私

- 正式模式数据保存在应用数据目录 `com.calendar.desktop\calendar.db`（SQLite），无任何云服务。测试模式由 `启动测试窗口.bat` 启动，使用独立的 `test-calendar.db`，不会写入正式库。
- 安装包不捆绑数据库或用户数据；卸载/升级不会删除应用数据目录中的正式库，如需彻底清除请先备份后再手动删除对应数据库。
- 版本升级时安装器会停止旧进程、清空安装目录后写入新版本文件，应用数据目录中的正式数据保留不变。

## 致谢与灵感来源

- 桌面热敏纸打印机与小票便签的交互创意借鉴自项目 **[Receipt Note](https://github.com/00-fish/receipt-note-downloads)**（作者 [@00-fish](https://github.com/00-fish)）。本项目基于该灵感独立设计与编码实现，并将其与日历待办、子任务联动、每日四类打卡及本地 SQLite 存储进行了深度整合，特此致谢。
