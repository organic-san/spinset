mod dimmer;
mod extractor;
mod models;
mod storage;

use chrono::Utc;
use std::collections::{HashMap, HashSet};
use std::process::Command;
use std::sync::{Arc, Mutex};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_opener::OpenerExt;
use tokio::sync::mpsc;
use uuid::Uuid;

use crate::dimmer::{DimmerController, MonitorRect};
use crate::extractor::{enqueue_account, enqueue_stale_accounts, open_login_webview, AppState};
use crate::models::{
    AccountConfig, AppData, AppSettings, DimmerSettings, DockLayout, FetchStatus, ManualUsageInput,
    NoteItem, QuickLink, UsageSnapshot, WidgetRect,
};

/// Fits the transparent HUD overlay across the active monitor's work area (Win+G style).
/// Using the work area avoids Windows DWM turning exclusive-fullscreen transparent windows black
/// while keeping the taskbar accessible.
fn fit_overlay_to_monitor(app: &AppHandle, window: &tauri::WebviewWindow, follow_cursor: bool) {
    let target_monitor = if follow_cursor {
        app.cursor_position()
            .ok()
            .and_then(|cursor| {
                window.available_monitors().ok().and_then(|monitors| {
                    monitors.into_iter().find(|m| {
                        let pos = m.position();
                        let size = m.size();
                        let x0 = pos.x as f64;
                        let y0 = pos.y as f64;
                        cursor.x >= x0
                            && cursor.x <= x0 + size.width as f64
                            && cursor.y >= y0
                            && cursor.y <= y0 + size.height as f64
                    })
                })
            })
            .or_else(|| window.primary_monitor().ok().flatten())
    } else {
        window.primary_monitor().ok().flatten()
    };

    if let Some(monitor) = target_monitor {
        let wa = monitor.work_area();
        let _ = window.set_position(PhysicalPosition::new(wa.position.x, wa.position.y));
        let _ = window.set_size(PhysicalSize::new(wa.size.width, wa.size.height));
    }
}

fn collect_all_monitors(app: &AppHandle) -> Vec<MonitorRect> {
    let Some(win) = app.get_webview_window("main") else {
        return Vec::new();
    };
    let Ok(monitors) = win.available_monitors() else {
        return Vec::new();
    };
    monitors
        .into_iter()
        .map(|m| {
            let pos = m.position();
            let size = m.size();
            MonitorRect {
                x: pos.x,
                y: pos.y,
                w: size.width as i32,
                h: size.height as i32,
            }
        })
        .collect()
}

#[cfg(windows)]
fn visible_main_hwnd(app: &AppHandle) -> Option<isize> {
    let win = app.get_webview_window("main")?;
    if !win.is_visible().unwrap_or(false) {
        return None;
    }
    win.hwnd().ok().map(|h| h.0 as isize)
}

#[cfg(not(windows))]
fn visible_main_hwnd(_app: &AppHandle) -> Option<isize> {
    None
}

fn sync_dimmer(app: &AppHandle) {
    let settings = {
        let state = app.state::<AppState>();
        let data = state.data.lock().unwrap();
        data.dimmer.clone()
    };
    let monitors = collect_all_monitors(app);
    let below = visible_main_hwnd(app);
    app.state::<DimmerController>()
        .apply(settings, monitors, below);
}

fn raise_dimmer(app: &AppHandle) {
    let enabled = {
        let state = app.state::<AppState>();
        let data = state.data.lock().unwrap();
        data.dimmer.enabled
    };
    if enabled {
        let below = visible_main_hwnd(app);
        app.state::<DimmerController>().raise_topmost(below);
    }
}

fn show_main_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let follow = {
        let state = app.state::<AppState>();
        let data = state.data.lock().unwrap();
        data.settings.follow_cursor_monitor
    };
    fit_overlay_to_monitor(app, &window, follow);
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_always_on_top(true);
    let _ = window.set_focus();
    raise_dimmer(app);
    let _ = app.emit("overlay-shown", ());
    enqueue_stale_accounts(app, false);
}

fn toggle_main_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if window.is_visible().unwrap_or(false) {
        let _ = window.hide();
        app.state::<DimmerController>().raise_topmost(None);
    } else {
        show_main_window(app);
    }
}

fn register_overlay_hotkey(app: &AppHandle, hotkey_str: &str) -> Result<(), String> {
    let shortcut: Shortcut = hotkey_str
        .parse()
        .map_err(|e| format!("快捷鍵格式無效 ({hotkey_str}): {e}"))?;

    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    gs.on_shortcut(shortcut, |app_handle, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            toggle_main_window(app_handle);
        }
    })
    .map_err(|e| format!("無法註冊全域快捷鍵 ({hotkey_str})，可能已被其他程式佔用: {e}"))?;
    Ok(())
}

#[tauri::command]
fn get_app_data(state: State<'_, AppState>) -> AppData {
    state.data.lock().unwrap().clone()
}

#[tauri::command]
fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<AppData, String> {
    let prev_hotkey = {
        let data = state.data.lock().unwrap();
        data.settings.hotkey.clone()
    };

    if settings.hotkey != prev_hotkey {
        register_overlay_hotkey(&app, &settings.hotkey)?;
    }

    let autostart_mgr = app.autolaunch();
    if settings.autostart {
        let _ = autostart_mgr.enable();
    } else {
        let _ = autostart_mgr.disable();
    }

    let updated = {
        let mut data = state.data.lock().unwrap();
        data.settings = settings;
        let cloned = data.clone();
        storage::save_data(&app, &cloned)?;
        cloned
    };

    let _ = app.emit("data-updated", updated.clone());
    Ok(updated)
}

#[tauri::command]
fn save_notes(
    app: AppHandle,
    state: State<'_, AppState>,
    notes: Vec<NoteItem>,
) -> Result<AppData, String> {
    let updated = {
        let mut data = state.data.lock().unwrap();
        data.notes = notes;
        let cloned = data.clone();
        storage::save_data(&app, &cloned)?;
        cloned
    };
    Ok(updated)
}

#[tauri::command]
fn save_counter_text(
    app: AppHandle,
    state: State<'_, AppState>,
    text: String,
) -> Result<(), String> {
    let mut data = state.data.lock().unwrap();
    data.counter_text = text;
    storage::save_data(&app, &data)
}

#[tauri::command]
fn save_widget_layout(
    app: AppHandle,
    state: State<'_, AppState>,
    layout: HashMap<String, WidgetRect>,
) -> Result<(), String> {
    let mut data = state.data.lock().unwrap();
    data.widget_layout = layout;
    storage::save_data(&app, &data)
}

#[tauri::command]
fn save_dock_layout(
    app: AppHandle,
    state: State<'_, AppState>,
    layout: DockLayout,
) -> Result<(), String> {
    let mut data = state.data.lock().unwrap();
    data.dock_layout = layout;
    storage::save_data(&app, &data)
}

#[tauri::command]
fn update_dimmer(
    app: AppHandle,
    state: State<'_, AppState>,
    mut dimmer: DimmerSettings,
) -> Result<AppData, String> {
    dimmer.opacity_percent = dimmer.opacity_percent.min(85);
    let updated = {
        let mut data = state.data.lock().unwrap();
        data.dimmer = dimmer;
        let cloned = data.clone();
        storage::save_data(&app, &cloned)?;
        cloned
    };
    sync_dimmer(&app);
    let _ = app.emit("data-updated", updated.clone());
    Ok(updated)
}

#[tauri::command]
fn raise_dimmer_now(app: AppHandle) {
    sync_dimmer(&app);
}

#[tauri::command]
fn save_links(
    app: AppHandle,
    state: State<'_, AppState>,
    links: Vec<QuickLink>,
) -> Result<AppData, String> {
    let updated = {
        let mut data = state.data.lock().unwrap();
        data.links = links;
        let cloned = data.clone();
        storage::save_data(&app, &cloned)?;
        cloned
    };
    let _ = app.emit("data-updated", updated.clone());
    Ok(updated)
}

#[tauri::command]
fn upsert_account(
    app: AppHandle,
    state: State<'_, AppState>,
    mut account: AccountConfig,
) -> Result<AppData, String> {
    if account.id.trim().is_empty() {
        account.id = Uuid::new_v4().to_string();
    }
    if account.url.trim().is_empty() {
        account.url = account.provider.default_url().to_string();
    }
    if account.color.trim().is_empty() {
        account.color = account.provider.default_color().to_string();
    }

    let updated = {
        let mut data = state.data.lock().unwrap();
        if let Some(existing) = data.accounts.iter_mut().find(|a| a.id == account.id) {
            existing.provider = account.provider;
            existing.label = account.label;
            existing.color = account.color;
            existing.url = account.url;
            existing.enabled = account.enabled;
            existing.auto_refresh_on_show = account.auto_refresh_on_show;
            existing.ttl_minutes = account.ttl_minutes;
        } else {
            account.usage = UsageSnapshot {
                source: "none".to_string(),
                ..Default::default()
            };
            data.accounts.push(account);
        }
        let cloned = data.clone();
        storage::save_data(&app, &cloned)?;
        cloned
    };
    let _ = app.emit("data-updated", updated.clone());
    Ok(updated)
}

#[tauri::command]
fn delete_account(
    app: AppHandle,
    state: State<'_, AppState>,
    account_id: String,
) -> Result<AppData, String> {
    let updated = {
        let mut data = state.data.lock().unwrap();
        data.accounts.retain(|a| a.id != account_id);
        let cloned = data.clone();
        storage::save_data(&app, &cloned)?;
        cloned
    };
    let _ = storage::clear_profile_dir(&app, &account_id);
    let _ = app.emit("data-updated", updated.clone());
    Ok(updated)
}

#[tauri::command]
fn update_manual_usage(
    app: AppHandle,
    state: State<'_, AppState>,
    input: ManualUsageInput,
) -> Result<AppData, String> {
    let now = Utc::now().to_rfc3339();
    let updated = {
        let mut data = state.data.lock().unwrap();
        if let Some(acc) = data.accounts.iter_mut().find(|a| a.id == input.account_id) {
            acc.usage.five_hour.percent = input.five_hour_percent;
            acc.usage.five_hour.reset_text = input.five_hour_reset_text;
            acc.usage.five_hour.resets_at = input.five_hour_resets_at;
            acc.usage.weekly.percent = input.weekly_percent;
            acc.usage.weekly.reset_text = input.weekly_reset_text;
            acc.usage.weekly.resets_at = input.weekly_resets_at;
            acc.usage.status = FetchStatus::Ok;
            acc.usage.status_message = Some("已手動校準".to_string());
            acc.usage.last_updated_at = Some(now.clone());
            acc.usage.last_attempt_at = Some(now);
            acc.usage.source = "manual".to_string();
        }
        let cloned = data.clone();
        storage::save_data(&app, &cloned)?;
        cloned
    };
    let _ = app.emit("data-updated", updated.clone());
    Ok(updated)
}

#[tauri::command]
fn clear_account_profile(app: AppHandle, account_id: String) -> Result<(), String> {
    storage::clear_profile_dir(&app, &account_id)
}

#[tauri::command]
fn refresh_stale_accounts(app: AppHandle, force: bool) {
    enqueue_stale_accounts(&app, force);
}

#[tauri::command]
fn refresh_account_now(app: AppHandle, account_id: String) {
    enqueue_account(&app, account_id, true);
}

/// MUST be async on Windows so creating a WebviewWindow never deadlocks the WebView2 UI thread!
#[tauri::command]
async fn open_account_webview(app: AppHandle, account_id: String) -> Result<(), String> {
    open_login_webview(app, account_id).await
}

#[tauri::command]
fn open_quick_link(
    app: AppHandle,
    url: String,
    browser_profile: Option<String>,
    browser_executable: Option<String>,
) -> Result<(), String> {
    let trimmed_profile = browser_profile.as_deref().map(str::trim).unwrap_or("");
    if !trimmed_profile.is_empty() {
        let custom_exe = browser_executable.as_deref().map(str::trim).unwrap_or("");
        let candidates: Vec<&str> = if !custom_exe.is_empty() {
            vec![custom_exe]
        } else {
            vec![
                r"C:\Program Files\Google\Chrome\Application\chrome.exe",
                r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
                r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
            ]
        };

        for exe in candidates {
            if std::path::Path::new(exe).exists() {
                Command::new(exe)
                    .arg(format!("--profile-directory={trimmed_profile}"))
                    .arg(&url)
                    .spawn()
                    .map_err(|e| format!("無法以指定瀏覽器設定檔開啟連結: {e}"))?;
                return Ok(());
            }
        }
    }

    app.opener()
        .open_url(&url, None::<&str>)
        .map_err(|e| format!("開啟連結失敗: {e}"))
}

#[tauri::command]
fn set_pinned(app: AppHandle, state: State<'_, AppState>, pinned: bool) {
    *state.is_pinned.lock().unwrap() = pinned;
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_always_on_top(true);
    }
    let _ = app.emit("pin-changed", pinned);
}

#[tauri::command]
fn get_pinned(state: State<'_, AppState>) -> bool {
    *state.is_pinned.lock().unwrap()
}

#[tauri::command]
fn hide_main_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.hide();
    }
    app.state::<DimmerController>().raise_topmost(None);
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.state::<DimmerController>().shutdown();
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--hidden"]),
        ))
        .setup(|app| {
            let handle = app.handle().clone();
            let initial_data = storage::load_data(&handle);
            let initial_hotkey = initial_data.settings.hotkey.clone();
            let follow_cursor = initial_data.settings.follow_cursor_monitor;

            let (tx, rx) = mpsc::unbounded_channel();
            let active_captures = Arc::new(Mutex::new(HashSet::new()));
            let running_capture_labels = Arc::new(Mutex::new(HashMap::new()));
            let open_login_accounts = Arc::new(Mutex::new(HashSet::new()));

            app.manage(DimmerController::new());
            app.manage(AppState {
                data: Mutex::new(initial_data),
                is_pinned: Mutex::new(false),
                capture_tx: tx,
                active_captures,
                running_capture_labels,
                open_login_accounts,
            });

            extractor::spawn_capture_worker(handle.clone(), rx);

            // Periodic keep-on-top watchdog for the screen dimmer (counters aggressive topmost apps like Paint)
            let handle_for_dimmer = handle.clone();
            tauri::async_runtime::spawn(async move {
                let mut ticker = tokio::time::interval(std::time::Duration::from_secs(2));
                loop {
                    ticker.tick().await;
                    let should_keep = {
                        let st = handle_for_dimmer.state::<AppState>();
                        let d = st.data.lock().unwrap();
                        d.dimmer.enabled && d.dimmer.keep_on_top
                    };
                    if should_keep {
                        raise_dimmer(&handle_for_dimmer);
                    }
                }
            });

            if let Err(err) = register_overlay_hotkey(&handle, &initial_hotkey) {
                eprintln!("Hotkey registration warning: {err}");
            }

            let show_item =
                MenuItem::with_id(app, "toggle", "展開 / 收起 Spinset", true, None::<&str>)?;
            let dimmer_item =
                MenuItem::with_id(app, "toggle_dimmer", "開啟 / 關閉螢幕遮罩", true, None::<&str>)?;
            let raise_dimmer_item =
                MenuItem::with_id(app, "raise_dimmer", "重新將螢幕遮罩置頂", true, None::<&str>)?;
            let refresh_item =
                MenuItem::with_id(app, "refresh", "立即更新全部 AI 用量", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "結束 Spinset", true, None::<&str>)?;
            let menu = Menu::with_items(
                app,
                &[
                    &show_item,
                    &dimmer_item,
                    &raise_dimmer_item,
                    &refresh_item,
                    &quit_item,
                ],
            )?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Spinset 螢幕懸浮工具")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "toggle" => toggle_main_window(app),
                    "toggle_dimmer" => {
                        let updated = {
                            let st = app.state::<AppState>();
                            let mut data = st.data.lock().unwrap();
                            data.dimmer.enabled = !data.dimmer.enabled;
                            let cloned = data.clone();
                            let _ = storage::save_data(app, &cloned);
                            cloned
                        };
                        sync_dimmer(app);
                        let _ = app.emit("data-updated", updated);
                    }
                    "raise_dimmer" => sync_dimmer(app),
                    "refresh" => enqueue_stale_accounts(app, true),
                    "quit" => {
                        app.state::<DimmerController>().shutdown();
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(app)?;

            if let Some(main_win) = app.get_webview_window("main") {
                fit_overlay_to_monitor(&handle, &main_win, follow_cursor);

                let args: Vec<String> = std::env::args().collect();
                if args.iter().any(|a| a == "--hidden") {
                    let _ = main_win.hide();
                } else {
                    let _ = main_win.show();
                    let _ = main_win.set_focus();
                }

                // Apply persisted dimmer state on startup
                sync_dimmer(&handle);

                let app_for_win = handle.clone();
                let win_clone = main_win.clone();
                main_win.on_window_event(move |event| match event {
                    WindowEvent::Focused(false) => {
                        let state = app_for_win.state::<AppState>();
                        let pinned = *state.is_pinned.lock().unwrap();
                        let hide_on_blur = state.data.lock().unwrap().settings.hide_on_blur;
                        if !pinned && hide_on_blur {
                            let _ = win_clone.hide();
                            app_for_win.state::<DimmerController>().raise_topmost(None);
                        }
                    }
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        let _ = win_clone.hide();
                        app_for_win.state::<DimmerController>().raise_topmost(None);
                    }
                    _ => {}
                });
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_data,
            save_settings,
            save_notes,
            save_counter_text,
            save_widget_layout,
            save_dock_layout,
            update_dimmer,
            raise_dimmer_now,
            save_links,
            upsert_account,
            delete_account,
            update_manual_usage,
            clear_account_profile,
            refresh_stale_accounts,
            refresh_account_now,
            open_account_webview,
            open_quick_link,
            set_pinned,
            get_pinned,
            hide_main_window,
            quit_app
        ])
        .run(tauri::generate_context!())
        .expect("error while running Spinset");
}
