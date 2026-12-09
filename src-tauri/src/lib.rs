mod ai_chat;
mod alarm;
mod audio;
mod color_picker;
mod converter;
mod dimmer;
mod extractor;
mod models;
mod storage;
mod window_pin;

use chrono::Utc;
use std::collections::{HashMap, HashSet};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl,
    WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tokio::sync::mpsc;
use uuid::Uuid;

use crate::alarm::AlarmController;
use crate::dimmer::{DimmerController, MonitorRect};
use crate::extractor::{
    enqueue_account, enqueue_background_poll, enqueue_stale_accounts, open_login_webview, AppState,
};
use crate::models::{
    AccountConfig, AgyModelOption, AiChatSettings, AppData, AppSettings, AudioStatePayload,
    ChatMessage, ChatSession, DimmerSettings, DockLayout, FetchStatus, ManualUsageInput, NoteItem,
    QuickLink, TimerSnapshot, UsageSnapshot, WidgetRect,
};

struct PickingGuard(Arc<AtomicBool>);
impl Drop for PickingGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

struct PickerActiveFlag(Arc<AtomicBool>);
struct DialogActiveFlag(Arc<AtomicBool>);
struct KeepAwakeFlag(Arc<AtomicBool>);
struct TimerRuntime(Arc<Mutex<TimerSnapshot>>);

struct AgyActivityInner {
    active_count: AtomicUsize,
    last_spawn_ms: AtomicU64,
}

struct AgyActivityState(Arc<AgyActivityInner>);

struct AgyActivityGuard(Arc<AgyActivityInner>);

impl Drop for AgyActivityGuard {
    fn drop(&mut self) {
        self.0.active_count.fetch_sub(1, Ordering::SeqCst);
    }
}

fn epoch_millis_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn begin_agy_activity(app: &AppHandle) -> AgyActivityGuard {
    let inner = Arc::clone(&app.state::<AgyActivityState>().0);
    inner.active_count.fetch_add(1, Ordering::SeqCst);
    inner
        .last_spawn_ms
        .store(epoch_millis_now(), Ordering::SeqCst);
    AgyActivityGuard(inner)
}

#[cfg(windows)]
fn suppress_spurious_agy_blur(app: &AppHandle) -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, VK_LBUTTON, VK_LWIN, VK_RBUTTON, VK_RWIN, VK_TAB,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetForegroundWindow, ShowWindow, SW_HIDE,
    };

    let inner = &app.state::<AgyActivityState>().0;
    let active = inner.active_count.load(Ordering::SeqCst) > 0;
    let last_spawn = inner.last_spawn_ms.load(Ordering::SeqCst);
    let recently_spawned = epoch_millis_now().saturating_sub(last_spawn) < 4500;

    if !active && !recently_spawned {
        return false;
    }

    unsafe {
        let fg = GetForegroundWindow();
        let mut is_console_flash = false;
        if !fg.is_null() {
            let mut cls_buf = [0u16; 64];
            let len = GetClassNameW(fg, cls_buf.as_mut_ptr(), cls_buf.len() as i32);
            if len > 0 {
                let cls = String::from_utf16_lossy(&cls_buf[..len as usize]);
                if cls == "ConsoleWindowClass" {
                    is_console_flash = true;
                    // Immediately hide the stray console window spawned by agy's child process
                    ShowWindow(fg, SW_HIDE);
                }
            }
        }

        let user_switching = (GetAsyncKeyState(VK_LBUTTON as i32) as u16 & 0x8000) != 0
            || (GetAsyncKeyState(VK_RBUTTON as i32) as u16 & 0x8000) != 0
            || (GetAsyncKeyState(VK_TAB as i32) as u16 & 0x8000) != 0
            || (GetAsyncKeyState(VK_LWIN as i32) as u16 & 0x8000) != 0
            || (GetAsyncKeyState(VK_RWIN as i32) as u16 & 0x8000) != 0;

        if is_console_flash || (recently_spawned && !user_switching) {
            let app_clone = app.clone();
            std::thread::spawn(move || {
                // Re-focus Spinset immediately and once more after the stray console closes
                for delay_ms in [0u64, 45u64] {
                    if delay_ms > 0 {
                        std::thread::sleep(std::time::Duration::from_millis(delay_ms));
                    }
                    if let Some(win) = app_clone.get_webview_window("main") {
                        if win.is_visible().unwrap_or(false) {
                            let _ = win.set_always_on_top(true);
                            let _ = win.set_focus();
                        }
                    }
                }
            });
            return true;
        }
    }

    false
}

#[cfg(not(windows))]
fn suppress_spurious_agy_blur(_app: &AppHandle) -> bool {
    false
}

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
    keep_timer_alert_on_top(app);
}

#[cfg(windows)]
fn keep_timer_alert_on_top(app: &AppHandle) {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        IsWindowVisible, SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    };
    if let Some(win) = app.get_webview_window("timer-alert") {
        if let Ok(hwnd) = win.hwnd() {
            unsafe {
                if IsWindowVisible(hwnd.0 as HWND) != 0 {
                    SetWindowPos(
                        hwnd.0 as HWND,
                        HWND_TOPMOST,
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                    );
                }
            }
        }
    }
}

#[cfg(not(windows))]
fn keep_timer_alert_on_top(_app: &AppHandle) {}

fn position_timer_alert_window(app: &AppHandle, alert_win: &tauri::WebviewWindow) {
    let follow = {
        let state = app.state::<AppState>();
        let data = state.data.lock().unwrap();
        data.settings.follow_cursor_monitor
    };
    let ref_win = app
        .get_webview_window("main")
        .unwrap_or_else(|| alert_win.clone());

    let target_monitor = if follow {
        app.cursor_position()
            .ok()
            .and_then(|cursor| {
                ref_win.available_monitors().ok().and_then(|monitors| {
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
            .or_else(|| ref_win.primary_monitor().ok().flatten())
    } else {
        ref_win.primary_monitor().ok().flatten()
    };

    if let Some(monitor) = target_monitor {
        let wa = monitor.work_area();
        let scale = monitor.scale_factor();
        let phys_w = (480.0 * scale).round() as i32;
        let top_margin = (24.0 * scale).round() as i32;
        let x = wa.position.x + ((wa.size.width as i32 - phys_w) / 2).max(0);
        let y = wa.position.y + top_margin;
        let _ = alert_win.set_position(PhysicalPosition::new(x, y));
    }
}

fn show_timer_alert_window(app: &AppHandle) {
    let win = if let Some(existing) = app.get_webview_window("timer-alert") {
        existing
    } else {
        match WebviewWindowBuilder::new(
            app,
            "timer-alert",
            WebviewUrl::App("index.html#timer-alert".into()),
        )
        .title("Spinset 計時提醒")
        .inner_size(480.0, 118.0)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(false)
        .focused(false)
        .visible(false)
        .build()
        {
            Ok(w) => w,
            Err(err) => {
                eprintln!("Failed to create timer-alert window: {err}");
                return;
            }
        }
    };

    position_timer_alert_window(app, &win);

    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, ShowWindow, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
            SW_SHOWNOACTIVATE,
        };
        if let Ok(hwnd) = win.hwnd() {
            unsafe {
                ShowWindow(hwnd.0 as HWND, SW_SHOWNOACTIVATE);
                SetWindowPos(
                    hwnd.0 as HWND,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
            }
        } else {
            let _ = win.show();
        }
    }
    #[cfg(not(windows))]
    {
        let _ = win.show();
    }
}

fn hide_timer_alert_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("timer-alert") {
        #[cfg(windows)]
        {
            use windows_sys::Win32::Foundation::HWND;
            use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
            if let Ok(hwnd) = win.hwnd() {
                unsafe {
                    ShowWindow(hwnd.0 as HWND, SW_HIDE);
                }
            }
        }
        let _ = win.hide();
    }
}

#[cfg(windows)]
fn cancel_alt_menu_latch() {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_NONAME,
    };
    // Injecting a harmless VK_NONAME tap tells Windows & Electron/VS Code that Alt was part of a chord,
    // preventing Alt key-up from latching focus onto the application's menu bar.
    let inputs = [
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VK_NONAME,
                    wScan: 0,
                    dwFlags: 0,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        },
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VK_NONAME,
                    wScan: 0,
                    dwFlags: KEYEVENTF_KEYUP,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        },
    ];
    unsafe {
        SendInput(
            inputs.len() as u32,
            inputs.as_ptr(),
            std::mem::size_of::<INPUT>() as i32,
        );
    }
}

#[cfg(not(windows))]
fn cancel_alt_menu_latch() {}

#[cfg(windows)]
fn capture_previous_foreground(app: &AppHandle) {
    use windows_sys::Win32::System::Threading::GetCurrentProcessId;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetGUIThreadInfo, GetWindowThreadProcessId, GUITHREADINFO,
    };
    let fg = unsafe { GetForegroundWindow() };
    if fg.is_null() {
        return;
    }
    let mut pid: u32 = 0;
    let tid = unsafe { GetWindowThreadProcessId(fg, &mut pid) };
    let self_pid = unsafe { GetCurrentProcessId() };
    if pid != 0 && pid != self_pid {
        let mut focus_hwnd: isize = 0;
        if tid != 0 {
            let mut gui: GUITHREADINFO = unsafe { std::mem::zeroed() };
            gui.cbSize = std::mem::size_of::<GUITHREADINFO>() as u32;
            if unsafe { GetGUIThreadInfo(tid, &mut gui) } != 0 && !gui.hwndFocus.is_null() {
                focus_hwnd = gui.hwndFocus as isize;
            }
        }
        let state = app.state::<AppState>();
        *state.last_foreground.lock().unwrap() = Some((fg as isize, focus_hwnd, pid));
    }
}

#[cfg(not(windows))]
fn capture_previous_foreground(_app: &AppHandle) {}

#[cfg(windows)]
fn dismiss_and_restore_windows(app: AppHandle, prev: Option<(isize, isize, u32)>, restore_focus: bool) {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, SetFocus, VK_MENU,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        AllowSetForegroundWindow, BringWindowToTop, GetForegroundWindow, GetGUIThreadInfo,
        GetWindowThreadProcessId, IsWindow, SetForegroundWindow, GUITHREADINFO,
    };

    if !restore_focus {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.hide();
        }
        app.state::<DimmerController>().raise_topmost(None);
        return;
    }

    // Run on a short-lived thread so we can cleanly absorb Alt key-up BEFORE hiding Spinset,
    // ensuring VS Code / Electron never sees a stray Alt key-up that activates its menubar!
    std::thread::spawn(move || unsafe {
        if (GetAsyncKeyState(VK_MENU as i32) as u16 & 0x8000) != 0 {
            cancel_alt_menu_latch();
            for _ in 0..16 {
                if (GetAsyncKeyState(VK_MENU as i32) as u16 & 0x8000) == 0 {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
        }

        if let Some((top_raw, _, pid)) = prev {
            if pid != 0 {
                AllowSetForegroundWindow(pid);
            }
            let top_hwnd = top_raw as HWND;
            if !top_hwnd.is_null() && IsWindow(top_hwnd) != 0 {
                // Hand foreground directly to target while Spinset still holds foreground rights
                SetForegroundWindow(top_hwnd);
            }
        }

        if let Some(window) = app.get_webview_window("main") {
            let _ = window.hide();
        }
        app.state::<DimmerController>().raise_topmost(None);

        let Some((top_raw, focus_raw, _)) = prev else {
            return;
        };
        let top_hwnd = top_raw as HWND;
        let focus_hwnd = focus_raw as HWND;

        std::thread::sleep(std::time::Duration::from_millis(30));
        if top_hwnd.is_null() || IsWindow(top_hwnd) == 0 {
            return;
        }

        let target_tid = GetWindowThreadProcessId(top_hwnd, std::ptr::null_mut());
        let need_fg = GetForegroundWindow() != top_hwnd;
        let need_focus = if target_tid != 0 {
            let mut gui: GUITHREADINFO = std::mem::zeroed();
            gui.cbSize = std::mem::size_of::<GUITHREADINFO>() as u32;
            GetGUIThreadInfo(target_tid, &mut gui) != 0 && gui.hwndFocus.is_null()
        } else {
            false
        };

        // Only attach & intervene if foreground or focus actually dropped
        if need_fg || need_focus {
            let cur_tid = GetCurrentThreadId();
            let fg_now = GetForegroundWindow();
            let fg_tid = if !fg_now.is_null() {
                GetWindowThreadProcessId(fg_now, std::ptr::null_mut())
            } else {
                0
            };

            let attached_fg = fg_tid != 0
                && fg_tid != cur_tid
                && AttachThreadInput(cur_tid, fg_tid, 1) != 0;
            let attached_target = target_tid != 0
                && target_tid != cur_tid
                && target_tid != fg_tid
                && AttachThreadInput(cur_tid, target_tid, 1) != 0;

            if need_fg {
                BringWindowToTop(top_hwnd);
                SetForegroundWindow(top_hwnd);
            }
            if need_focus {
                if !focus_hwnd.is_null() && IsWindow(focus_hwnd) != 0 {
                    SetFocus(focus_hwnd);
                } else {
                    SetFocus(top_hwnd);
                }
            }

            if attached_target {
                AttachThreadInput(cur_tid, target_tid, 0);
            }
            if attached_fg {
                AttachThreadInput(cur_tid, fg_tid, 0);
            }
        }
    });
}

fn dismiss_main_window(app: &AppHandle, restore_focus: bool) {
    let _ = app.emit("overlay-hidden", ());
    let prev = {
        let state = app.state::<AppState>();
        let val = state.last_foreground.lock().unwrap().take();
        val
    };
    #[cfg(windows)]
    {
        dismiss_and_restore_windows(app.clone(), prev, restore_focus);
    }
    #[cfg(not(windows))]
    {
        let _ = (prev, restore_focus);
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.hide();
        }
    }
}

fn show_main_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    // Cancel any Alt-menu latch in the currently active window (e.g. VS Code) before taking focus
    cancel_alt_menu_latch();
    capture_previous_foreground(app);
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
        dismiss_main_window(app, true);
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
        autostart_mgr
            .enable()
            .map_err(|e| format!("啟用開機自動啟動失敗: {e}"))?;
    } else if autostart_mgr.is_enabled().unwrap_or(false) {
        autostart_mgr
            .disable()
            .map_err(|e| format!("關閉開機自動啟動失敗: {e}"))?;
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
        storage::save_config(&app, &cloned)?;
        storage::save_archive(&app, &cloned.notes)?;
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
async fn pick_screen_color(app: AppHandle) -> Result<Option<String>, String> {
    let pick_flag = Arc::clone(&app.state::<PickerActiveFlag>().0);
    pick_flag.store(true, Ordering::SeqCst);
    let _guard = PickingGuard(pick_flag);

    // Hide main HUD and synchronously destroy Dimmer windows so DWM completely removes both overlays
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.hide();
    }
    let saved_dimmer = {
        let st = app.state::<AppState>();
        let d = st.data.lock().unwrap();
        d.dimmer.clone()
    };
    if saved_dimmer.enabled {
        app.state::<DimmerController>().hide_sync();
    }

    // Wait for Windows 11 DWM fade-out animation to fully clear before BitBlt capture
    tokio::time::sleep(std::time::Duration::from_millis(280)).await;

    let picked = tauri::async_runtime::spawn_blocking(color_picker::pick_screen_color_blocking)
        .await
        .map_err(|e| format!("取色執行緒錯誤: {e}"))??;

    // Restore Dimmer & Spinset HUD
    if saved_dimmer.enabled {
        sync_dimmer(&app);
    }
    show_main_window(&app);

    if let Some(ref hex) = picked {
        let updated = {
            let st = app.state::<AppState>();
            let mut data = st.data.lock().unwrap();
            data.recent_colors.retain(|c| !c.eq_ignore_ascii_case(hex));
            data.recent_colors.insert(0, hex.clone());
            data.recent_colors.truncate(6);
            let cloned = data.clone();
            let _ = storage::save_data(&app, &cloned);
            cloned
        };
        let _ = app.emit("data-updated", updated);
    }

    Ok(picked)
}

#[tauri::command]
async fn pick_window_to_pin(
    app: AppHandle,
) -> Result<Option<window_pin::WindowPinResult>, String> {
    let flag = Arc::clone(&app.state::<PickerActiveFlag>().0);
    flag.store(true, Ordering::SeqCst);
    let _guard = PickingGuard(flag);

    let saved_dimmer = {
        let st = app.state::<AppState>();
        let d = st.data.lock().unwrap();
        d.dimmer.clone()
    };

    if let Some(win) = app.get_webview_window("main") {
        let _ = win.hide();
    }
    if saved_dimmer.enabled {
        app.state::<DimmerController>().hide_sync();
    }

    tokio::time::sleep(std::time::Duration::from_millis(220)).await;

    let result = tauri::async_runtime::spawn_blocking(window_pin::pick_and_toggle_window_pin)
        .await
        .map_err(|e| format!("視窗釘選執行緒錯誤: {e}"))??;

    if saved_dimmer.enabled {
        sync_dimmer(&app);
    }

    // If user cancelled (Esc / right click), return to Spinset HUD;
    // if user pinned/unpinned a window, stay on desktop so they can immediately use it!
    if result.is_none() {
        show_main_window(&app);
    }

    Ok(result)
}

#[tauri::command]
fn get_convert_output_dir(app: AppHandle) -> Result<String, String> {
    let configured = {
        let st = app.state::<AppState>();
        let d = st.data.lock().unwrap();
        d.settings.convert_output_dir.clone()
    };
    let dir = converter::resolve_output_dir(&app, &configured)?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
fn open_convert_output_dir(app: AppHandle) -> Result<(), String> {
    let configured = {
        let st = app.state::<AppState>();
        let d = st.data.lock().unwrap();
        d.settings.convert_output_dir.clone()
    };
    let dir = converter::resolve_output_dir(&app, &configured)?;
    dismiss_main_window(&app, false);
    #[cfg(windows)]
    {
        Command::new("explorer")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("無法開啟輸出資料夾: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        app.opener()
            .open_path(dir.to_string_lossy(), None::<&str>)
            .map_err(|e| format!("無法開啟輸出資料夾: {e}"))
    }
}

#[tauri::command]
async fn pick_convert_output_dir(app: AppHandle) -> Result<Option<AppData>, String> {
    let flag = Arc::clone(&app.state::<DialogActiveFlag>().0);
    flag.store(true, Ordering::SeqCst);
    let _guard = PickingGuard(flag);

    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_always_on_top(false);
    }

    let current_dir = get_convert_output_dir(app.clone()).ok();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new().set_title("選擇轉檔輸出資料夾");
        if let Some(dir) = current_dir {
            dialog = dialog.set_directory(dir);
        }
        dialog.pick_folder()
    })
    .await
    .map_err(|e| format!("選取資料夾錯誤: {e}"))?;

    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_always_on_top(true);
        let _ = win.set_focus();
    }

    let Some(folder) = picked else {
        return Ok(None);
    };

    let updated = {
        let st = app.state::<AppState>();
        let mut data = st.data.lock().unwrap();
        data.settings.convert_output_dir = folder.to_string_lossy().to_string();
        let cloned = data.clone();
        storage::save_data(&app, &cloned)?;
        cloned
    };
    let _ = app.emit("data-updated", updated.clone());
    Ok(Some(updated))
}

#[tauri::command]
async fn pick_and_convert_files(
    app: AppHandle,
    options: converter::ConvertOptions,
    hide_overlay: Option<bool>,
) -> Result<Option<converter::ConvertBatchResult>, String> {
    let should_hide = hide_overlay.unwrap_or(false);
    let flag = Arc::clone(&app.state::<DialogActiveFlag>().0);
    flag.store(true, Ordering::SeqCst);
    let _guard = PickingGuard(flag);

    if should_hide {
        dismiss_main_window(&app, false);
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    } else if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_always_on_top(false);
    }

    let picked = tauri::async_runtime::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_title("選擇要轉換的圖片或 PDF（可多選）")
            .add_filter(
                "圖片與 PDF",
                &[
                    "png", "jpg", "jpeg", "webp", "bmp", "gif", "ico", "tif", "tiff", "heic",
                    "heif", "avif", "pdf",
                ],
            )
            .add_filter("所有檔案", &["*"])
            .pick_files()
    })
    .await
    .map_err(|e| format!("開啟選檔視窗失敗: {e}"))?;

    if !should_hide {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.set_always_on_top(true);
            let _ = win.set_focus();
        }
    }

    let Some(paths) = picked else {
        return Ok(None);
    };
    if paths.is_empty() {
        return Ok(None);
    }

    let configured = {
        let st = app.state::<AppState>();
        let d = st.data.lock().unwrap();
        d.settings.convert_output_dir.clone()
    };
    let out_dir = converter::resolve_output_dir(&app, &configured)?;
    let path_strings: Vec<String> = paths
        .into_iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect();

    let result = tauri::async_runtime::spawn_blocking(move || {
        let sources = converter::read_path_inputs(path_strings)?;
        converter::convert_sources(sources, &out_dir, &options)
    })
    .await
    .map_err(|e| format!("轉檔執行緒錯誤: {e}"))??;

    if should_hide && !result.items.is_empty() {
        let _ = app
            .notification()
            .builder()
            .title("Spinset 轉檔完成")
            .body(&format!(
                "已轉存 {} 個項目至 {}",
                result.items.len(),
                result.output_dir
            ))
            .show();
    }

    Ok(Some(result))
}

#[tauri::command]
async fn convert_dropped_files(
    app: AppHandle,
    files: Vec<converter::DroppedFileInput>,
    options: converter::ConvertOptions,
) -> Result<converter::ConvertBatchResult, String> {
    if files.is_empty() {
        return Err("沒有可轉換的檔案".to_string());
    }
    let configured = {
        let st = app.state::<AppState>();
        let d = st.data.lock().unwrap();
        d.settings.convert_output_dir.clone()
    };
    let out_dir = converter::resolve_output_dir(&app, &configured)?;

    tauri::async_runtime::spawn_blocking(move || {
        let sources = converter::decode_dropped_inputs(files)?;
        converter::convert_sources(sources, &out_dir, &options)
    })
    .await
    .map_err(|e| format!("轉檔執行緒錯誤: {e}"))?
}

#[tauri::command]
async fn convert_clipboard_image(
    app: AppHandle,
    options: converter::ConvertOptions,
) -> Result<converter::ConvertBatchResult, String> {
    let configured = {
        let st = app.state::<AppState>();
        let d = st.data.lock().unwrap();
        d.settings.convert_output_dir.clone()
    };
    let out_dir = converter::resolve_output_dir(&app, &configured)?;

    tauri::async_runtime::spawn_blocking(move || {
        let bytes = converter::read_clipboard_image_bytes()?;
        let name = format!("clipboard_{}.png", chrono::Local::now().format("%Y%m%d_%H%M%S"));
        converter::convert_sources(vec![(name, bytes)], &out_dir, &options)
    })
    .await
    .map_err(|e| format!("剪貼簿轉檔執行緒錯誤: {e}"))?
}

#[tauri::command]
fn clear_recent_colors(app: AppHandle, state: State<'_, AppState>) -> Result<AppData, String> {
    let updated = {
        let mut data = state.data.lock().unwrap();
        data.recent_colors.clear();
        let cloned = data.clone();
        storage::save_data(&app, &cloned)?;
        cloned
    };
    let _ = app.emit("data-updated", updated.clone());
    Ok(updated)
}

#[tauri::command]
async fn fetch_agy_models(app: AppHandle) -> Result<Vec<AgyModelOption>, String> {
    let _agy_guard = begin_agy_activity(&app);
    ai_chat::list_agy_models().await
}

#[tauri::command]
async fn fetch_gemini_api_models() -> Result<Vec<AgyModelOption>, String> {
    ai_chat::list_gemini_api_models().await
}

#[tauri::command]
fn set_keep_awake(app: AppHandle, active: bool) -> bool {
    app.state::<KeepAwakeFlag>().0.store(active, Ordering::SeqCst);
    app.state::<DimmerController>().set_keep_awake(active);
    let _ = app.emit("keep-awake-changed", active);
    active
}

#[tauri::command]
fn get_keep_awake(app: AppHandle) -> bool {
    app.state::<KeepAwakeFlag>().0.load(Ordering::SeqCst)
}

#[tauri::command]
fn get_timer_state(app: AppHandle) -> TimerSnapshot {
    app.state::<TimerRuntime>().0.lock().unwrap().clone()
}

#[tauri::command]
fn start_timer(app: AppHandle, seconds: u64, label: Option<String>) -> TimerSnapshot {
    app.state::<AlarmController>().stop();
    hide_timer_alert_window(&app);
    let secs = seconds.max(1).min(86400);
    let snap = {
        let rt = app.state::<TimerRuntime>();
        let mut t = rt.0.lock().unwrap();
        t.ringing = false;
        if t.remaining_seconds > 0 && !t.running && seconds == t.remaining_seconds {
            t.running = true;
        } else {
            t.running = true;
            t.total_seconds = secs;
            t.remaining_seconds = secs;
            t.label = label
                .unwrap_or_default()
                .trim()
                .to_string();
        }
        t.clone()
    };
    let _ = app.emit("timer-tick", snap.clone());
    snap
}

#[tauri::command]
fn pause_timer(app: AppHandle) -> TimerSnapshot {
    let snap = {
        let rt = app.state::<TimerRuntime>();
        let mut t = rt.0.lock().unwrap();
        t.running = false;
        t.clone()
    };
    let _ = app.emit("timer-tick", snap.clone());
    snap
}

#[tauri::command]
fn reset_timer(app: AppHandle) -> TimerSnapshot {
    app.state::<AlarmController>().stop();
    hide_timer_alert_window(&app);
    let snap = {
        let rt = app.state::<TimerRuntime>();
        let mut t = rt.0.lock().unwrap();
        *t = TimerSnapshot::default();
        t.clone()
    };
    let _ = app.emit("timer-tick", snap.clone());
    snap
}

#[tauri::command]
fn dismiss_timer_alarm(app: AppHandle) -> TimerSnapshot {
    app.state::<AlarmController>().stop();
    hide_timer_alert_window(&app);
    let snap = {
        let rt = app.state::<TimerRuntime>();
        let mut t = rt.0.lock().unwrap();
        t.ringing = false;
        if !t.running && t.remaining_seconds == 0 {
            *t = TimerSnapshot::default();
        }
        t.clone()
    };
    let _ = app.emit("timer-tick", snap.clone());
    snap
}

#[tauri::command]
fn snooze_timer(app: AppHandle, seconds: u64) -> TimerSnapshot {
    let prev_label = {
        let rt = app.state::<TimerRuntime>();
        let t = rt.0.lock().unwrap();
        t.label.clone()
    };
    let label = if prev_label.is_empty() {
        "延後提醒".to_string()
    } else {
        prev_label
    };
    start_timer(app, seconds, Some(label))
}

#[tauri::command]
fn get_audio_state() -> Result<AudioStatePayload, String> {
    audio::get_audio_state()
}

#[tauri::command]
fn set_default_audio_device(device_id: String) -> Result<AudioStatePayload, String> {
    audio::set_default_audio_device(&device_id)?;
    audio::get_audio_state()
}

#[tauri::command]
fn set_master_volume(volume_percent: u8, muted: Option<bool>) -> Result<AudioStatePayload, String> {
    audio::set_master_volume(volume_percent, muted)?;
    audio::get_audio_state()
}

#[tauri::command]
fn save_ai_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    ai_chat: AiChatSettings,
) -> Result<AppData, String> {
    let updated = {
        let mut data = state.data.lock().unwrap();
        data.ai_chat = ai_chat;
        let cloned = data.clone();
        storage::save_data(&app, &cloned)?;
        cloned
    };
    let _ = app.emit("data-updated", updated.clone());
    Ok(updated)
}

#[tauri::command]
fn save_gemini_api_key(key: String) -> Result<bool, String> {
    ai_chat::save_gemini_api_key(&key)?;
    Ok(ai_chat::has_gemini_api_key())
}

#[tauri::command]
fn has_gemini_api_key() -> bool {
    ai_chat::has_gemini_api_key()
}

#[tauri::command]
async fn send_ai_prompt(
    app: AppHandle,
    request_id: String,
    session_id: Option<String>,
    prompt: String,
) -> Result<ChatSession, String> {
    let trimmed = prompt.trim().to_string();
    if trimmed.is_empty() {
        return Err("請輸入訊息內容".to_string());
    }

    let (ai_settings, existing_history) = {
        let st = app.state::<AppState>();
        let data = st.data.lock().unwrap();
        let hist = session_id
            .as_deref()
            .and_then(|sid| data.chat_sessions.iter().find(|s| s.id == sid))
            .map(|s| s.messages.clone())
            .unwrap_or_default();
        (data.ai_chat.clone(), hist)
    };

    let _agy_guard = if ai_settings.backend != "gemini_api" {
        Some(begin_agy_activity(&app))
    } else {
        None
    };

    let reply = ai_chat::send_ai_message_stream(
        &app,
        &request_id,
        &ai_settings,
        &existing_history,
        &trimmed,
    )
    .await?;
    let now = Utc::now().to_rfc3339();
    let model_label = if ai_settings.backend == "gemini_api" {
        format!(
            "API · {}",
            if ai_settings.model == "default" || ai_settings.model.trim().is_empty() {
                "gemini-2.5-flash"
            } else {
                ai_settings.model.trim()
            }
        )
    } else if ai_settings.model == "default" || ai_settings.model.trim().is_empty() {
        "agy · 預設模型".to_string()
    } else {
        format!("agy · {}", ai_settings.model.trim())
    };

    let (saved_session, updated_data) = {
        let st = app.state::<AppState>();
        let mut data = st.data.lock().unwrap();
        let target_id = session_id.unwrap_or_else(|| Uuid::new_v4().to_string());

        if let Some(pos) = data.chat_sessions.iter().position(|s| s.id == target_id) {
            let mut sess = data.chat_sessions.remove(pos);
            sess.messages.push(ChatMessage {
                role: "user".to_string(),
                content: trimmed,
                created_at: now.clone(),
            });
            sess.messages.push(ChatMessage {
                role: "assistant".to_string(),
                content: reply,
                created_at: now.clone(),
            });
            sess.updated_at = now;
            sess.model_label = model_label;
            let ret = sess.clone();
            data.chat_sessions.insert(0, sess);
            data.chat_sessions.truncate(50);
            let cloned = data.clone();
            storage::save_chats(&app, &cloned.chat_sessions)?;
            (ret, cloned)
        } else {
            let title: String = trimmed.chars().take(28).collect();
            let sess = ChatSession {
                id: target_id,
                title,
                model_label,
                created_at: now.clone(),
                updated_at: now.clone(),
                messages: vec![
                    ChatMessage {
                        role: "user".to_string(),
                        content: trimmed,
                        created_at: now.clone(),
                    },
                    ChatMessage {
                        role: "assistant".to_string(),
                        content: reply,
                        created_at: now,
                    },
                ],
            };
            let ret = sess.clone();
            data.chat_sessions.insert(0, sess);
            data.chat_sessions.truncate(50);
            let cloned = data.clone();
            storage::save_chats(&app, &cloned.chat_sessions)?;
            (ret, cloned)
        }
    };

    let _ = app.emit("data-updated", updated_data);
    Ok(saved_session)
}

#[tauri::command]
fn delete_chat_session(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
) -> Result<AppData, String> {
    let updated = {
        let mut data = state.data.lock().unwrap();
        data.chat_sessions.retain(|s| s.id != session_id);
        let cloned = data.clone();
        storage::save_chats(&app, &cloned.chat_sessions)?;
        cloned
    };
    let _ = app.emit("data-updated", updated.clone());
    Ok(updated)
}

#[tauri::command]
fn clear_chat_sessions(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<AppData, String> {
    let updated = {
        let mut data = state.data.lock().unwrap();
        data.chat_sessions.clear();
        let cloned = data.clone();
        storage::save_chats(&app, &cloned.chat_sessions)?;
        cloned
    };
    let _ = app.emit("data-updated", updated.clone());
    Ok(updated)
}

#[tauri::command]
fn get_data_dir_path(app: AppHandle) -> String {
    storage::app_dir(&app)
        .map(|d| d.display().to_string())
        .unwrap_or_default()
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
fn toggle_account_enabled(
    app: AppHandle,
    state: State<'_, AppState>,
    account_id: String,
    enabled: bool,
) -> Result<AppData, String> {
    let updated = {
        let mut data = state.data.lock().unwrap();
        if let Some(acc) = data.accounts.iter_mut().find(|a| a.id == account_id) {
            acc.enabled = enabled;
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
    enqueue_account(&app, account_id, true, None);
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
    dismiss_main_window(&app, true);
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.state::<AlarmController>().stop();
    app.state::<DimmerController>().shutdown();
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--hidden"]),
        ))
        .setup(|app| {
            let handle = app.handle().clone();
            let mut initial_data = storage::load_data(&handle);
            if let Ok(actual_autostart) = app.autolaunch().is_enabled() {
                initial_data.settings.autostart = actual_autostart;
            }
            let initial_hotkey = initial_data.settings.hotkey.clone();
            let follow_cursor = initial_data.settings.follow_cursor_monitor;

            let (tx, rx) = mpsc::unbounded_channel();
            let active_captures = Arc::new(Mutex::new(HashSet::new()));
            let running_capture_labels = Arc::new(Mutex::new(HashMap::new()));
            let open_login_accounts = Arc::new(Mutex::new(HashSet::new()));

            let picker_active = Arc::new(AtomicBool::new(false));
            let dialog_active = Arc::new(AtomicBool::new(false));
            let keep_awake = Arc::new(AtomicBool::new(false));
            let timer_rt = Arc::new(Mutex::new(TimerSnapshot::default()));
            app.manage(PickerActiveFlag(Arc::clone(&picker_active)));
            app.manage(DialogActiveFlag(Arc::clone(&dialog_active)));
            app.manage(KeepAwakeFlag(Arc::clone(&keep_awake)));
            app.manage(TimerRuntime(Arc::clone(&timer_rt)));
            app.manage(AgyActivityState(Arc::new(AgyActivityInner {
                active_count: AtomicUsize::new(0),
                last_spawn_ms: AtomicU64::new(0),
            })));
            app.manage(AlarmController::new());
            app.manage(DimmerController::new());

            // 1-second background countdown timer loop with melodic chime + floating alert banner + notification
            let handle_for_timer = handle.clone();
            let timer_for_loop = Arc::clone(&timer_rt);
            tauri::async_runtime::spawn(async move {
                let mut ticker = tokio::time::interval(std::time::Duration::from_secs(1));
                loop {
                    ticker.tick().await;
                    let (finished_label, tick_snap) = {
                        let mut t = timer_for_loop.lock().unwrap();
                        if !t.running {
                            continue;
                        }
                        if t.remaining_seconds > 1 {
                            t.remaining_seconds -= 1;
                            (None, Some(t.clone()))
                        } else {
                            t.remaining_seconds = 0;
                            t.running = false;
                            t.ringing = true;
                            let lbl = if t.label.is_empty() {
                                "倒數計時完成！".to_string()
                            } else {
                                format!("「{}」時間到了！", t.label)
                            };
                            (Some(lbl), Some(t.clone()))
                        }
                    };
                    if let Some(snap) = tick_snap {
                        let _ = handle_for_timer.emit("timer-tick", snap);
                    }
                    if let Some(msg) = finished_label {
                        let _ = handle_for_timer.emit("timer-finished", msg.clone());
                        handle_for_timer.state::<AlarmController>().start_chime_loop();
                        show_timer_alert_window(&handle_for_timer);
                        let _ = handle_for_timer
                            .notification()
                            .builder()
                            .title("Spinset 計時器")
                            .body(&msg)
                            .show();
                    }
                }
            });
            app.manage(AppState {
                data: Mutex::new(initial_data),
                is_pinned: Mutex::new(false),
                last_foreground: Mutex::new(None),
                capture_tx: tx,
                active_captures,
                running_capture_labels,
                open_login_accounts,
            });

            extractor::spawn_capture_worker(handle.clone(), rx);

            // Background K-minute automatic usage polling scheduler (runs one account at a time in background)
            let handle_for_poll = handle.clone();
            tauri::async_runtime::spawn(async move {
                // Short initial grace delay so startup stays snappy
                tokio::time::sleep(std::time::Duration::from_secs(12)).await;
                let mut ticker = tokio::time::interval(std::time::Duration::from_secs(20));
                loop {
                    ticker.tick().await;
                    let (enabled, interval_mins) = {
                        let st = handle_for_poll.state::<AppState>();
                        let d = st.data.lock().unwrap();
                        (
                            d.settings.background_polling_enabled,
                            d.settings.background_polling_minutes.max(1),
                        )
                    };
                    if enabled {
                        enqueue_background_poll(&handle_for_poll, interval_mins);
                    }
                }
            });

            // Periodic keep-on-top watchdog for the screen dimmer (counters aggressive topmost apps like Paint)
            let handle_for_dimmer = handle.clone();
            let picker_flag_for_watchdog = Arc::clone(&picker_active);
            tauri::async_runtime::spawn(async move {
                let mut ticker = tokio::time::interval(std::time::Duration::from_secs(2));
                loop {
                    ticker.tick().await;
                    if picker_flag_for_watchdog.load(Ordering::SeqCst) {
                        continue;
                    }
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
            let awake_item =
                MenuItem::with_id(app, "toggle_awake", "開啟 / 關閉防休眠", true, None::<&str>)?;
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
                    &awake_item,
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
                    "toggle_awake" => {
                        let cur = app.state::<KeepAwakeFlag>().0.load(Ordering::SeqCst);
                        let next = !cur;
                        app.state::<KeepAwakeFlag>().0.store(next, Ordering::SeqCst);
                        app.state::<DimmerController>().set_keep_awake(next);
                        let _ = app.emit("keep-awake-changed", next);
                    }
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
                main_win.on_window_event(move |event| match event {
                    WindowEvent::Focused(false) => {
                        if app_for_win
                            .state::<DialogActiveFlag>()
                            .0
                            .load(Ordering::SeqCst)
                        {
                            return;
                        }
                        if suppress_spurious_agy_blur(&app_for_win) {
                            return;
                        }
                        let state = app_for_win.state::<AppState>();
                        let pinned = *state.is_pinned.lock().unwrap();
                        let hide_on_blur = state.data.lock().unwrap().settings.hide_on_blur;
                        if !pinned && hide_on_blur {
                            dismiss_main_window(&app_for_win, false);
                        }
                    }
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        dismiss_main_window(&app_for_win, true);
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
            pick_screen_color,
            pick_window_to_pin,
            get_convert_output_dir,
            open_convert_output_dir,
            pick_convert_output_dir,
            pick_and_convert_files,
            convert_dropped_files,
            convert_clipboard_image,
            clear_recent_colors,
            fetch_agy_models,
            fetch_gemini_api_models,
            set_keep_awake,
            get_keep_awake,
            get_timer_state,
            start_timer,
            pause_timer,
            reset_timer,
            dismiss_timer_alarm,
            snooze_timer,
            get_audio_state,
            set_default_audio_device,
            set_master_volume,
            save_ai_settings,
            save_gemini_api_key,
            has_gemini_api_key,
            send_ai_prompt,
            delete_chat_session,
            clear_chat_sessions,
            get_data_dir_path,
            save_links,
            upsert_account,
            toggle_account_enabled,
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
