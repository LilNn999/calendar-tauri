use tauri::{AppHandle, Manager};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::{floating, receipt_windows, tray};

/// 测试模式：批处理脚本通过环境变量标记后，前端据此写入示例数据。
#[tauri::command]
pub fn is_test_mode() -> bool {
    std::env::var("CALENDAR_TEST_MODE").as_deref() == Ok("1")
}

/// 应用版本号
#[tauri::command]
pub fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// 设置开机自启
#[tauri::command]
pub fn set_autostart(app: AppHandle, enabled: bool) -> Result<(), String> {
    let autostart = app.autolaunch();
    if enabled {
        autostart
            .enable()
            .map_err(|e| format!("启用自启失败: {e}"))?;
    } else {
        autostart
            .disable()
            .map_err(|e| format!("关闭自启失败: {e}"))?;
    }
    Ok(())
}

/// 查询开机自启状态
#[tauri::command]
pub fn get_autostart(app: AppHandle) -> Result<bool, String> {
    app.autolaunch()
        .is_enabled()
        .map_err(|e| format!("查询自启状态失败: {e}"))
}

/// 切换悬浮窗
#[tauri::command]
pub fn toggle_floating(app: AppHandle) -> Result<(), String> {
    floating::toggle(&app).map_err(|e| e.to_string())
}

/// 设置悬浮窗置顶
#[tauri::command]
pub fn set_floating_always_on_top(app: AppHandle, enabled: bool) -> Result<(), String> {
    floating::set_always_on_top(&app, enabled).map_err(|e| e.to_string())
}

/// 设置悬浮窗开关
#[tauri::command]
pub fn set_floating_enabled(app: AppHandle, enabled: bool) -> Result<(), String> {
    floating::set_enabled(&app, enabled).map_err(|e| e.to_string())
}

/// 注册全局快捷键：逐键独立注册、互不连坐；单个快捷键被其他应用（如显卡浮层或正式版）占用时仅记录日志，不阻断启动。
/// 注意：不依赖 `Shortcut::to_string()` 做字符串匹配（`global-hotkey` 会格式化为 `"alt+KeyR"` 而非 `"Alt+R"`）。
pub fn register_shortcuts(app: &AppHandle) -> tauri::Result<()> {
    use tauri_plugin_global_shortcut::Shortcut;

    // Alt+Q：唤起/隐藏悬浮窗
    if let Ok(alt_q) = "Alt+Q".parse::<Shortcut>() {
        if let Err(err) = app
            .global_shortcut()
            .on_shortcut(alt_q, |app, _shortcut, event| {
                if event.state == ShortcutState::Pressed {
                    let _ = floating::toggle(app);
                }
            })
        {
            crate::diag::log(&format!("全局快捷键 Alt+Q 注册跳过（可能已被占用）: {err}"));
        }
    }

    // Alt+R：唤起/隐藏小票打印机；若被显卡驱动或另一实例占用，自动兜底注册 Alt+Shift+R
    let mut printer_registered = false;
    if let Ok(alt_r) = "Alt+R".parse::<Shortcut>() {
        match app
            .global_shortcut()
            .on_shortcut(alt_r, |app, _shortcut, event| {
                if event.state == ShortcutState::Pressed {
                    receipt_windows::toggle_printer_async(app.clone());
                }
            }) {
            Ok(()) => printer_registered = true,
            Err(err) => {
                crate::diag::log(&format!(
                    "全局快捷键 Alt+R 注册跳过（可能被显卡驱动或正式版占用）: {err}"
                ));
            }
        }
    }
    if !printer_registered {
        if let Ok(alt_shift_r) = "Alt+Shift+R".parse::<Shortcut>() {
            if let Err(err) =
                app.global_shortcut()
                    .on_shortcut(alt_shift_r, |app, _shortcut, event| {
                        if event.state == ShortcutState::Pressed {
                            receipt_windows::toggle_printer_async(app.clone());
                        }
                    })
            {
                crate::diag::log(&format!("兜底全局快捷键 Alt+Shift+R 注册跳过: {err}"));
            }
        }
    }

    // Ctrl+Shift+M：显示/隐藏主窗口
    if let Ok(ctrl_shift_m) = "Ctrl+Shift+M".parse::<Shortcut>() {
        if let Err(err) =
            app.global_shortcut()
                .on_shortcut(ctrl_shift_m, |app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        if let Some(win) = app.get_webview_window("main") {
                            match win.is_visible() {
                                Ok(true) => {
                                    let _ = win.hide();
                                }
                                _ => tray::show_main_window(app),
                            }
                        }
                    }
                })
        {
            crate::diag::log(&format!(
                "全局快捷键 Ctrl+Shift+M 注册跳过（可能已被占用）: {err}"
            ));
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use tauri_plugin_global_shortcut::Shortcut;

    #[test]
    fn shortcuts_parse_cleanly() {
        for raw in ["Alt+Q", "Alt+R", "Alt+Shift+R", "Ctrl+Shift+M"] {
            let parsed: Shortcut = raw
                .parse()
                .unwrap_or_else(|e| panic!("解析快捷键 {raw} 失败: {e}"));
            assert!(parsed.id() != 0);
        }
    }
}

/// 彻底退出应用（设置退出标记，绕过关闭时隐藏到托盘）
#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.manage(crate::tray::Quitting::default());
    app.exit(0);
}
