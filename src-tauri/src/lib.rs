mod commands;
mod diag;
mod floating;
mod project_migration;
mod receipt_windows;
mod task_export;
mod tray;

use tauri::Manager;
use tauri_plugin_window_state::{Builder as WindowStateBuilder, StateFlags};

pub fn run() {
    // 最先安装崩溃诊断钩子：release 使用 panic = "abort"，没有它崩溃后不留任何线索。
    diag::install_panic_hook();

    let test_mode = std::env::var("CALENDAR_TEST_MODE").as_deref() == Ok("1");

    let mut builder = tauri::Builder::default()
        // 数据层：SQLite
        .plugin(tauri_plugin_sql::Builder::default().build())
        // 开机自启
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        // 保存对话框：必须在 Rust 侧注册插件，`app.dialog()` 取的是插件注册的状态；
        // 未注册就调用会 panic（release 下 panic = "abort"，表现为点击导出直接闪退）。
        // 这里只注册插件本体，不新增任何前端 dialog/fs 权限。
        .plugin(tauri_plugin_dialog::init())
        // 全局快捷键
        .plugin(tauri_plugin_global_shortcut::Builder::new().build());

    // 测试模式不注册单实例：允许与正式版并行，测试窗口使用独立 test-calendar.db
    if !test_mode {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.show();
                let _ = win.set_focus();
            }
        }));
    }

    // 主窗口位置/大小记忆（不保存/恢复可见性，避免上次隐藏到托盘后启动无窗口；测试模式跳过，避免与正式版争用状态文件）
    if !test_mode {
        builder = builder.plugin(
            WindowStateBuilder::default()
                .with_state_flags(
                    StateFlags::SIZE
                        | StateFlags::POSITION
                        | StateFlags::MAXIMIZED
                        | StateFlags::DECORATIONS
                        | StateFlags::FULLSCREEN,
                )
                // 导出 PDF 的隐藏打印窗与小票系统窗口不参与状态记忆，避免污染主窗/悬浮窗记录
                .with_filter(|label| {
                    !task_export::is_print_window_label(label)
                        && !receipt_windows::is_receipt_window_label(label)
                })
                .build(),
        );
    }

    builder
        .invoke_handler(tauri::generate_handler![
            commands::app_version,
            commands::set_autostart,
            commands::get_autostart,
            commands::toggle_floating,
            commands::set_floating_enabled,
            commands::set_floating_always_on_top,
            commands::quit_app,
            commands::is_test_mode,
            project_migration::migrate_companies,
            task_export::export_task_pdf,
            receipt_windows::receipt_toggle_printer,
            receipt_windows::receipt_show_printer,
            receipt_windows::receipt_take_printer_preset,
            receipt_windows::receipt_hide_printer,
            receipt_windows::receipt_set_printer_pinned,
            receipt_windows::receipt_open_card,
            receipt_windows::receipt_close_card,
            receipt_windows::receipt_set_card_top,
            receipt_windows::receipt_sync_stack_window,
            receipt_windows::receipt_set_stack_expanded,
            receipt_windows::receipt_toggle_all_desktop,
            receipt_windows::save_receipt_png,
        ])
        .setup(move |app| {
            task_export::init_state(app.handle())?;
            receipt_windows::init(app.handle())?;
            tray::create_tray(app.handle())?;
            // 启动时显式显示主窗口，避免 window-state 将“上次隐藏到托盘”状态恢复后无窗口可见
            tray::show_main_window(app.handle());
            floating::init(app.handle())?;
            // 逐键容错注册全局快捷键：正式版与测试版均可用，冲突时仅记录日志不阻断启动
            commands::register_shortcuts(app.handle())?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // 主窗口与预创建的小票打印机关闭时隐藏而非销毁，保持瞬开且避免重建开销
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let label = window.label();
                if (label == "main" || label == receipt_windows::PRINTER_LABEL)
                    && !window.app_handle().try_state::<tray::Quitting>().is_some()
                {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("日历应用启动失败");
}
