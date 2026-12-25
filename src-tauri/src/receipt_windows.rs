//! 桌面热敏小票系统的原生多窗口管理与 PNG 长图保存。
//!
//! 窗口标签约定：
//! - `receipt-printer`：迷你热敏打印机透明窗（启动时预创建为隐藏，按需瞬开；空闲紧贴机身，出纸自动展开）
//! - `receipt-<id>`：每张撕下的独立桌面小票透明窗
//! - `receipt-stack`：桌面小票叠窗（收拢后的小票合集）
//!
//! 关键约束（Windows WebView2）：
//! 任何在运行期可能调用 `WebviewWindowBuilder::build()` 的命令都必须是 `async fn`
//! 并在 `spawn_blocking` 工作线程中执行；绝不能在同步 command / 托盘回调 / 全局快捷键回调
//! 的主事件循环线程里直接调用 `.build()`，否则会触发 WebView2 经典主线程永久死锁。

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use tauri_plugin_dialog::DialogExt;

pub const PRINTER_LABEL: &str = "receipt-printer";
const STACK_LABEL: &str = "receipt-stack";
const CARD_PREFIX: &str = "receipt-";
const PRINTER_WIDTH: f64 = 376.0;
const PRINTER_IDLE_HEIGHT: f64 = 470.0;
const STACK_COMPACT_WIDTH: f64 = 156.0;
const STACK_COMPACT_HEIGHT: f64 = 148.0;
const STACK_EXPANDED_WIDTH: f64 = 308.0;
const STACK_EXPANDED_HEIGHT: f64 = 436.0;
/// 快捷键与窗口内 keydown 之间的防抖窗口（毫秒），防止同一按键触发两次导致开完即关
const TOGGLE_DEBOUNCE_MS: u64 = 180;

pub struct ReceiptWindowState {
    pub desktop_hidden: AtomicBool,
    pub printer_pinned: AtomicBool,
    pub stack_enabled: AtomicBool,
    last_toggle_ms: AtomicU64,
    pending_preset: Mutex<Option<String>>,
    create_lock: Mutex<()>,
}

impl Default for ReceiptWindowState {
    fn default() -> Self {
        Self {
            desktop_hidden: AtomicBool::new(false),
            printer_pinned: AtomicBool::new(false),
            stack_enabled: AtomicBool::new(true),
            last_toggle_ms: AtomicU64::new(0),
            pending_preset: Mutex::new(None),
            create_lock: Mutex::new(()),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum ReceiptPngSaveResult {
    Saved { path: String },
    Cancelled,
}

/// 判断窗口标签是否属于小票系统（用于 window-state 插件排除与事件过滤）
pub fn is_receipt_window_label(label: &str) -> bool {
    label == PRINTER_LABEL
        || label == STACK_LABEL
        || label
            .strip_prefix(CARD_PREFIX)
            .is_some_and(|rest| !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit()))
}

pub fn card_label(id: i64) -> String {
    format!("{CARD_PREFIX}{id}")
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn lock_unpoisoned<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    match m.lock() {
        Ok(g) => g,
        Err(poisoned) => poisoned.into_inner(),
    }
}

/// 通过防抖判断本次 toggle 是否应执行（避免系统热键与 WebView keydown 同帧双触发）
fn allow_toggle(app: &AppHandle) -> bool {
    let state = app.state::<ReceiptWindowState>();
    let now = now_millis();
    let prev = state.last_toggle_ms.load(Ordering::Acquire);
    if now.saturating_sub(prev) < TOGGLE_DEBOUNCE_MS {
        return false;
    }
    state
        .last_toggle_ms
        .compare_exchange(prev, now, Ordering::AcqRel, Ordering::Acquire)
        .is_ok()
}

/// 启动初始化：注册状态，并像 floating 一样预先创建隐藏的打印机窗，呼出时 0ms 瞬开不阻塞。
pub fn init(app: &AppHandle) -> tauri::Result<()> {
    app.manage(ReceiptWindowState::default());
    if let Err(err) = ensure_printer_blocking(app) {
        crate::diag::log(&format!("预创建小票打印机窗失败（将按需异步创建）: {err}"));
    }
    Ok(())
}

/// Windows WebView2 透明窗口初绘白底修复（与 floating.rs 保持一致）
#[cfg(windows)]
fn apply_windows_transparent_fix(win: &WebviewWindow, width: f64, height: f64) {
    let _ = win.set_size(LogicalSize::new(0.0, 0.0));
    let _ = win.set_size(LogicalSize::new(width, height));
}

#[cfg(not(windows))]
fn apply_windows_transparent_fix(_win: &WebviewWindow, _width: f64, _height: f64) {}

/// 仅可在 `.setup()` 或 `spawn_blocking` 工作线程中调用，禁止在主事件循环同步回调中调用。
fn ensure_printer_blocking(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    if let Some(win) = app.get_webview_window(PRINTER_LABEL) {
        return Ok(win);
    }
    let state = app.state::<ReceiptWindowState>();
    let _guard = lock_unpoisoned(&state.create_lock);
    if let Some(win) = app.get_webview_window(PRINTER_LABEL) {
        return Ok(win);
    }
    let win = WebviewWindowBuilder::new(app, PRINTER_LABEL, WebviewUrl::App("index.html".into()))
        .title("日历 · 小票打印机")
        .inner_size(PRINTER_WIDTH, PRINTER_IDLE_HEIGHT)
        .center()
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .build()?;
    apply_windows_transparent_fix(&win, PRINTER_WIDTH, PRINTER_IDLE_HEIGHT);
    Ok(win)
}

fn toggle_existing_printer(win: &WebviewWindow) -> tauri::Result<()> {
    if win.is_visible()? {
        win.hide()?;
    } else {
        win.show()?;
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
    Ok(())
}

/// 供托盘菜单与全局快捷键回调调用：绝不在主事件循环线程上同步创建窗口。
pub fn toggle_printer_async(app: AppHandle) {
    if !allow_toggle(&app) {
        return;
    }
    if let Some(win) = app.get_webview_window(PRINTER_LABEL) {
        if let Err(err) = toggle_existing_printer(&win) {
            crate::diag::log(&format!("切换小票打印机显隐失败: {err}"));
        }
        return;
    }
    tauri::async_runtime::spawn_blocking(move || match ensure_printer_blocking(&app) {
        Ok(win) => {
            let _ = win.show();
            let _ = win.unminimize();
            let _ = win.set_focus();
        }
        Err(err) => crate::diag::log(&format!("异步创建小票打印机失败: {err}")),
    });
}

pub fn toggle_all_desktop(app: &AppHandle) -> tauri::Result<()> {
    let state = app.state::<ReceiptWindowState>();
    let next_hidden = !state.desktop_hidden.load(Ordering::Relaxed);
    state.desktop_hidden.store(next_hidden, Ordering::Relaxed);
    for (label, win) in app.webview_windows() {
        if label == STACK_LABEL {
            if next_hidden || !state.stack_enabled.load(Ordering::Relaxed) {
                let _ = win.hide();
            } else {
                let _ = win.show();
            }
        } else if label.starts_with(CARD_PREFIX) && label != PRINTER_LABEL {
            if next_hidden {
                let _ = win.hide();
            } else {
                let _ = win.show();
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn receipt_toggle_printer(app: AppHandle) -> Result<(), String> {
    if !allow_toggle(&app) {
        return Ok(());
    }
    if let Some(win) = app.get_webview_window(PRINTER_LABEL) {
        return toggle_existing_printer(&win).map_err(|e| format!("切换小票打印机失败: {e}"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let win = ensure_printer_blocking(&app).map_err(|e| format!("创建小票打印机失败: {e}"))?;
        win.show().map_err(|e| format!("显示小票打印机失败: {e}"))?;
        let _ = win.unminimize();
        let _ = win.set_focus();
        Ok(())
    })
    .await
    .map_err(|e| format!("切换小票打印机任务失败: {e}"))?
}

#[tauri::command]
pub async fn receipt_show_printer(
    app: AppHandle,
    preset_json: Option<String>,
) -> Result<(), String> {
    if let Some(ref payload) = preset_json {
        let state = app.state::<ReceiptWindowState>();
        *lock_unpoisoned(&state.pending_preset) = Some(payload.clone());
    }
    let app_clone = app.clone();
    let payload_clone = preset_json.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let win =
            ensure_printer_blocking(&app_clone).map_err(|e| format!("创建小票打印机失败: {e}"))?;
        win.show().map_err(|e| format!("显示小票打印机失败: {e}"))?;
        let _ = win.unminimize();
        let _ = win.set_focus();
        if let Some(payload) = payload_clone {
            let _ = app_clone.emit_to(PRINTER_LABEL, "push:receiptPrinterPreset", payload);
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("显示小票打印机任务失败: {e}"))?
}

/// 供打印机前端挂载完成后取走尚未消费的预设（避免首次建窗时事件早于监听器发出）
#[tauri::command]
pub fn receipt_take_printer_preset(app: AppHandle) -> Option<String> {
    let state = app.state::<ReceiptWindowState>();
    let value = lock_unpoisoned(&state.pending_preset).take();
    value
}

#[tauri::command]
pub async fn receipt_hide_printer(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(PRINTER_LABEL) {
        let _ = win.hide();
    }
    Ok(())
}

#[tauri::command]
pub async fn receipt_set_printer_pinned(app: AppHandle, pinned: bool) -> Result<(), String> {
    app.state::<ReceiptWindowState>()
        .printer_pinned
        .store(pinned, Ordering::Relaxed);
    if pinned {
        tauri::async_runtime::spawn_blocking(move || {
            let win =
                ensure_printer_blocking(&app).map_err(|e| format!("创建常驻打印机失败: {e}"))?;
            let _ = win.show();
            Ok::<(), String>(())
        })
        .await
        .map_err(|e| format!("设置常驻打印机任务失败: {e}"))??;
    }
    Ok(())
}

#[tauri::command]
pub async fn receipt_open_card(
    app: AppHandle,
    id: i64,
    width: f64,
    height: f64,
    pos_x: Option<i32>,
    pos_y: Option<i32>,
    always_on_top: bool,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let label = card_label(id);
        let safe_w = width.clamp(240.0, 420.0);
        let safe_h = height.clamp(220.0, 760.0);
        let win = if let Some(existing) = app.get_webview_window(&label) {
            existing
        } else {
            let state = app.state::<ReceiptWindowState>();
            let _guard = lock_unpoisoned(&state.create_lock);
            if let Some(existing) = app.get_webview_window(&label) {
                existing
            } else {
                let created =
                    WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html".into()))
                        .title(format!("日历 · 小票 #{id}"))
                        .inner_size(safe_w, safe_h)
                        .resizable(false)
                        .maximizable(false)
                        .minimizable(false)
                        .decorations(false)
                        .transparent(true)
                        .shadow(false)
                        .always_on_top(always_on_top)
                        .skip_taskbar(true)
                        .visible(false)
                        .build()
                        .map_err(|e| format!("创建桌面小票窗失败: {e}"))?;
                apply_windows_transparent_fix(&created, safe_w, safe_h);
                if let (Some(x), Some(y)) = (pos_x, pos_y) {
                    let _ = created.set_position(PhysicalPosition::new(x, y));
                } else if let Some(printer) = app.get_webview_window(PRINTER_LABEL) {
                    if let Ok(p) = printer.outer_position() {
                        let offset = ((id.abs() % 5) as i32) * 28;
                        let _ = created.set_position(PhysicalPosition::new(
                            p.x + 368 + offset,
                            p.y + 32 + offset,
                        ));
                    }
                }
                created
            }
        };
        let _ = win.set_always_on_top(always_on_top);
        if !app
            .state::<ReceiptWindowState>()
            .desktop_hidden
            .load(Ordering::Relaxed)
        {
            win.show().map_err(|e| format!("显示桌面小票窗失败: {e}"))?;
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("打开桌面小票窗任务失败: {e}"))?
}

#[tauri::command]
pub async fn receipt_close_card(app: AppHandle, id: i64) -> Result<(), String> {
    let label = card_label(id);
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.close();
    }
    Ok(())
}

#[tauri::command]
pub async fn receipt_set_card_top(
    app: AppHandle,
    id: i64,
    always_on_top: bool,
) -> Result<(), String> {
    let label = card_label(id);
    if let Some(win) = app.get_webview_window(&label) {
        win.set_always_on_top(always_on_top)
            .map_err(|e| format!("设置小票置顶失败: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn receipt_sync_stack_window(app: AppHandle, visible: bool) -> Result<(), String> {
    app.state::<ReceiptWindowState>()
        .stack_enabled
        .store(visible, Ordering::Relaxed);
    if !visible {
        if let Some(win) = app.get_webview_window(STACK_LABEL) {
            let _ = win.hide();
        }
        return Ok(());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let win = if let Some(existing) = app.get_webview_window(STACK_LABEL) {
            existing
        } else {
            let state = app.state::<ReceiptWindowState>();
            let _guard = lock_unpoisoned(&state.create_lock);
            if let Some(existing) = app.get_webview_window(STACK_LABEL) {
                existing
            } else {
                let created = WebviewWindowBuilder::new(
                    &app,
                    STACK_LABEL,
                    WebviewUrl::App("index.html".into()),
                )
                .title("日历 · 小票叠")
                .inner_size(STACK_COMPACT_WIDTH, STACK_COMPACT_HEIGHT)
                .resizable(false)
                .maximizable(false)
                .minimizable(false)
                .decorations(false)
                .transparent(true)
                .shadow(false)
                .always_on_top(false)
                .skip_taskbar(true)
                .visible(false)
                .build()
                .map_err(|e| format!("创建小票叠窗失败: {e}"))?;
                apply_windows_transparent_fix(&created, STACK_COMPACT_WIDTH, STACK_COMPACT_HEIGHT);
                // 首次停靠到主屏工作区右下角，避免占用中央桌面
                if let Ok(Some(mon)) = created.primary_monitor() {
                    let sf = mon.scale_factor();
                    let area = mon.work_area();
                    let w_phys = (STACK_COMPACT_WIDTH * sf).round() as i32;
                    let h_phys = (STACK_COMPACT_HEIGHT * sf).round() as i32;
                    let margin_x = (24.0 * sf).round() as i32;
                    let margin_y = (28.0 * sf).round() as i32;
                    let target_x = area.position.x + area.size.width as i32 - w_phys - margin_x;
                    let target_y = area.position.y + area.size.height as i32 - h_phys - margin_y;
                    let _ = created.set_position(PhysicalPosition::new(target_x, target_y));
                }
                created
            }
        };
        if !app
            .state::<ReceiptWindowState>()
            .desktop_hidden
            .load(Ordering::Relaxed)
            && !win.is_visible().unwrap_or(false)
        {
            win.show().map_err(|e| format!("显示小票叠窗失败: {e}"))?;
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("同步小票叠窗任务失败: {e}"))?
}

/// 切换小票叠窗口展开/收起尺寸：以右下角为锚点向上/向左扩容，收起后回归紧凑角落纸堆不占桌面
#[tauri::command]
pub async fn receipt_set_stack_expanded(app: AppHandle, expanded: bool) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(STACK_LABEL) {
        let (target_w, target_h) = if expanded {
            (STACK_EXPANDED_WIDTH, STACK_EXPANDED_HEIGHT)
        } else {
            (STACK_COMPACT_WIDTH, STACK_COMPACT_HEIGHT)
        };
        let sf = win.scale_factor().unwrap_or(1.0);
        let cur_pos = win.outer_position().ok();
        let cur_size = win.outer_size().ok();
        let new_w_phys = (target_w * sf).round() as i32;
        let new_h_phys = (target_h * sf).round() as i32;

        if let (Some(pos), Some(size)) = (cur_pos, cur_size) {
            let mut next_x = pos.x + size.width as i32 - new_w_phys;
            let mut next_y = pos.y + size.height as i32 - new_h_phys;
            if let Ok(Some(mon)) = win.current_monitor().or_else(|_| win.primary_monitor()) {
                let area = mon.work_area();
                let min_x = area.position.x + (8.0 * sf).round() as i32;
                let min_y = area.position.y + (8.0 * sf).round() as i32;
                let max_x = area.position.x + area.size.width as i32
                    - new_w_phys
                    - (8.0 * sf).round() as i32;
                let max_y = area.position.y + area.size.height as i32
                    - new_h_phys
                    - (8.0 * sf).round() as i32;
                next_x = next_x.clamp(min_x, max_x.max(min_x));
                next_y = next_y.clamp(min_y, max_y.max(min_y));
            }
            let _ = win.set_size(LogicalSize::new(target_w, target_h));
            let _ = win.set_position(PhysicalPosition::new(next_x, next_y));
        } else {
            let _ = win.set_size(LogicalSize::new(target_w, target_h));
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn receipt_toggle_all_desktop(app: AppHandle) -> Result<(), String> {
    toggle_all_desktop(&app).map_err(|e| format!("切换桌面小票显示失败: {e}"))
}

fn validate_png_name(raw: &str) -> Result<String, String> {
    let name = raw.trim();
    if name.is_empty()
        || name.len() > 120
        || name.contains("..")
        || name.chars().any(|c| "\\/:*?\"<>|".contains(c))
        || !name.to_ascii_lowercase().ends_with(".png")
    {
        return Err("无效的 PNG 文件名".into());
    }
    Ok(name.to_string())
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let clean = input.split_once(',').map(|(_, b)| b).unwrap_or(input);
    let mut out = Vec::with_capacity(clean.len() * 3 / 4);
    let mut buf: u32 = 0;
    let mut bits: u8 = 0;
    for b in clean.bytes() {
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' | b'\r' | b'\n' | b' ' | b'\t' => continue,
            _ => return Err("PNG 数据编码无效".into()),
        };
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn save_receipt_png(
    app: AppHandle,
    window: WebviewWindow,
    base64_png: String,
    default_file_name: String,
) -> Result<ReceiptPngSaveResult, String> {
    let file_name = validate_png_name(&default_file_name)?;
    let bytes = decode_base64(&base64_png)?;
    const PNG_MAGIC: [u8; 8] = [137, 80, 78, 71, 13, 10, 26, 10];
    if bytes.len() < 8 || bytes[..8] != PNG_MAGIC {
        return Err("生成的 PNG 图像签名无效".into());
    }
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let (tx, rx) = std::sync::mpsc::channel();
        app.dialog()
            .file()
            .set_parent(&window)
            .set_title("导出小票长图")
            .set_file_name(&file_name)
            .add_filter("PNG 图片", &["png"])
            .save_file(move |p| {
                let _ = tx.send(p.and_then(|f| f.into_path().ok()));
            });
        rx.recv()
            .map_err(|_| "保存对话框异常结束，请重试".to_string())
    })
    .await
    .map_err(|e| format!("保存任务失败: {e}"))??;

    let Some(target) = picked else {
        return Ok(ReceiptPngSaveResult::Cancelled);
    };
    std::fs::write(&target, &bytes).map_err(|e| format!("写入 PNG 文件失败: {e}"))?;
    Ok(ReceiptPngSaveResult::Saved {
        path: target.to_string_lossy().to_string(),
    })
}
