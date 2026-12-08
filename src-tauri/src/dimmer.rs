#[derive(Debug, Clone)]
pub struct MonitorRect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

#[cfg(windows)]
mod imp {
    use super::MonitorRect;
    use crate::models::DimmerSettings;
    use std::collections::VecDeque;
    use std::ptr::{null, null_mut};
    use std::sync::{mpsc, Arc, Mutex};
    use std::thread;
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::Graphics::Gdi::{GetStockObject, BLACK_BRUSH};
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::System::Power::{
        SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED,
    };
    use windows_sys::Win32::System::Threading::GetCurrentThreadId;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW,
        PeekMessageW, PostThreadMessageW, RegisterClassW, SetLayeredWindowAttributes,
        SetWindowDisplayAffinity, SetWindowPos, ShowWindow, TranslateMessage, HWND_TOPMOST,
        LWA_ALPHA, MSG, PM_NOREMOVE, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
        SW_SHOWNOACTIVATE, WDA_EXCLUDEFROMCAPTURE, WDA_NONE, WM_APP, WM_QUIT, WNDCLASSW,
        WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
        WS_POPUP,
    };

    const WM_APP_WAKE: u32 = WM_APP + 101;

    enum DimmerCmd {
        Apply {
            settings: DimmerSettings,
            monitors: Vec<MonitorRect>,
            below_hwnd: Option<isize>,
            ack: Option<mpsc::SyncSender<()>>,
        },
        RaiseTopmost {
            below_hwnd: Option<isize>,
        },
        KeepAwake(bool),
        Shutdown,
    }

    pub struct DimmerController {
        thread_id: u32,
        queue: Arc<Mutex<VecDeque<DimmerCmd>>>,
    }

    unsafe extern "system" fn dimmer_wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    impl DimmerController {
        pub fn new() -> Self {
            let queue: Arc<Mutex<VecDeque<DimmerCmd>>> = Arc::new(Mutex::new(VecDeque::new()));
            let q_clone = Arc::clone(&queue);
            let (ready_tx, ready_rx) = mpsc::sync_channel::<u32>(1);

            thread::spawn(move || unsafe {
                let tid = GetCurrentThreadId();
                // Force creation of this thread's Win32 message queue before signaling ready
                let mut msg: MSG = std::mem::zeroed();
                PeekMessageW(&mut msg, null_mut(), 0, 0, PM_NOREMOVE);

                let hinstance = GetModuleHandleW(null());
                let class_name = to_wide("SpinsetDimmerOverlayClass");
                let wc = WNDCLASSW {
                    style: 0,
                    lpfnWndProc: Some(dimmer_wnd_proc),
                    cbClsExtra: 0,
                    cbWndExtra: 0,
                    hInstance: hinstance,
                    hIcon: null_mut(),
                    hCursor: null_mut(),
                    hbrBackground: GetStockObject(BLACK_BRUSH),
                    lpszMenuName: null(),
                    lpszClassName: class_name.as_ptr(),
                };
                RegisterClassW(&wc);

                let _ = ready_tx.send(tid);

                let mut hwnds: Vec<HWND> = Vec::new();
                let mut current_enabled = false;

                while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
                    if msg.message == WM_APP_WAKE {
                        loop {
                            let cmd_opt = { q_clone.lock().unwrap().pop_front() };
                            let Some(cmd) = cmd_opt else { break };
                            match cmd {
                                DimmerCmd::Apply {
                                    settings,
                                    monitors,
                                    below_hwnd,
                                    ack,
                                } => {
                                    // Safety clamp: max 85% opacity so screen can never go pitch black
                                    let pct = settings.opacity_percent.min(85);
                                    if !settings.enabled || pct == 0 || monitors.is_empty() {
                                        for h in hwnds.drain(..) {
                                            DestroyWindow(h);
                                        }
                                        current_enabled = false;
                                        if let Some(tx) = ack {
                                            let _ = tx.send(());
                                        }
                                        continue;
                                    }

                                    current_enabled = true;
                                    let alpha = ((pct as f32 / 100.0) * 255.0).round() as u8;
                                    let affinity = if settings.exclude_from_capture {
                                        WDA_EXCLUDEFROMCAPTURE
                                    } else {
                                        WDA_NONE
                                    };

                                    // Adjust number of dimmer windows to match monitor count
                                    while hwnds.len() > monitors.len() {
                                        if let Some(h) = hwnds.pop() {
                                            DestroyWindow(h);
                                        }
                                    }

                                    let ex_style = WS_EX_LAYERED
                                        | WS_EX_TRANSPARENT
                                        | WS_EX_TOPMOST
                                        | WS_EX_TOOLWINDOW
                                        | WS_EX_NOACTIVATE;

                                    while hwnds.len() < monitors.len() {
                                        let m = &monitors[hwnds.len()];
                                        let h = CreateWindowExW(
                                            ex_style,
                                            class_name.as_ptr(),
                                            null(),
                                            WS_POPUP,
                                            m.x,
                                            m.y,
                                            m.w,
                                            m.h,
                                            null_mut(),
                                            null_mut(),
                                            hinstance,
                                            null(),
                                        );
                                        if !h.is_null() {
                                            hwnds.push(h);
                                        } else {
                                            break;
                                        }
                                    }

                                    let insert_after: HWND = match below_hwnd {
                                        Some(raw) if raw != 0 => raw as HWND,
                                        _ => HWND_TOPMOST,
                                    };

                                    for (idx, h) in hwnds.iter().enumerate() {
                                        if let Some(m) = monitors.get(idx) {
                                            SetLayeredWindowAttributes(*h, 0, alpha, LWA_ALPHA);
                                            SetWindowDisplayAffinity(*h, affinity);
                                            ShowWindow(*h, SW_SHOWNOACTIVATE);
                                            SetWindowPos(
                                                *h,
                                                insert_after,
                                                m.x,
                                                m.y,
                                                m.w,
                                                m.h,
                                                SWP_NOACTIVATE | SWP_SHOWWINDOW,
                                            );
                                        }
                                    }
                                    if let Some(tx) = ack {
                                        let _ = tx.send(());
                                    }
                                }
                                DimmerCmd::RaiseTopmost { below_hwnd } => {
                                    if !current_enabled || hwnds.is_empty() {
                                        continue;
                                    }
                                    let insert_after: HWND = match below_hwnd {
                                        Some(raw) if raw != 0 => raw as HWND,
                                        _ => HWND_TOPMOST,
                                    };
                                    for h in &hwnds {
                                        SetWindowPos(
                                            *h,
                                            insert_after,
                                            0,
                                            0,
                                            0,
                                            0,
                                            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                                        );
                                    }
                                }
                                DimmerCmd::KeepAwake(active) => {
                                    if active {
                                        SetThreadExecutionState(
                                            ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED,
                                        );
                                    } else {
                                        SetThreadExecutionState(ES_CONTINUOUS);
                                    }
                                }
                                DimmerCmd::Shutdown => {
                                    SetThreadExecutionState(ES_CONTINUOUS);
                                    for h in hwnds.drain(..) {
                                        DestroyWindow(h);
                                    }
                                    return;
                                }
                            }
                        }
                    } else if msg.message == WM_QUIT {
                        for h in hwnds.drain(..) {
                            DestroyWindow(h);
                        }
                        break;
                    } else {
                        TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                }
            });

            let thread_id = ready_rx.recv().unwrap_or(0);
            Self { thread_id, queue }
        }

        fn push(&self, cmd: DimmerCmd) {
            self.queue.lock().unwrap().push_back(cmd);
            if self.thread_id != 0 {
                unsafe {
                    PostThreadMessageW(self.thread_id, WM_APP_WAKE, 0, 0);
                }
            }
        }

        pub fn apply(
            &self,
            settings: DimmerSettings,
            monitors: Vec<MonitorRect>,
            below_hwnd: Option<isize>,
        ) {
            self.push(DimmerCmd::Apply {
                settings,
                monitors,
                below_hwnd,
                ack: None,
            });
        }

        pub fn hide_sync(&self) {
            let (tx, rx) = mpsc::sync_channel::<()>(1);
            self.push(DimmerCmd::Apply {
                settings: DimmerSettings {
                    enabled: false,
                    opacity_percent: 0,
                    exclude_from_capture: true,
                    keep_on_top: false,
                },
                monitors: Vec::new(),
                below_hwnd: None,
                ack: Some(tx),
            });
            let _ = rx.recv_timeout(std::time::Duration::from_millis(500));
        }

        pub fn raise_topmost(&self, below_hwnd: Option<isize>) {
            self.push(DimmerCmd::RaiseTopmost { below_hwnd });
        }

        pub fn set_keep_awake(&self, active: bool) {
            self.push(DimmerCmd::KeepAwake(active));
        }

        pub fn shutdown(&self) {
            self.push(DimmerCmd::Shutdown);
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::MonitorRect;
    use crate::models::DimmerSettings;

    pub struct DimmerController;
    impl DimmerController {
        pub fn new() -> Self {
            Self
        }
        pub fn apply(
            &self,
            _settings: DimmerSettings,
            _monitors: Vec<MonitorRect>,
            _below_hwnd: Option<isize>,
        ) {
        }
        pub fn hide_sync(&self) {}
        pub fn raise_topmost(&self, _below_hwnd: Option<isize>) {}
        pub fn set_keep_awake(&self, _active: bool) {}
        pub fn shutdown(&self) {}
    }
}

pub use imp::DimmerController;
