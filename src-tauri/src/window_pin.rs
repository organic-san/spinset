/// Pure Win32 multi-monitor Always-on-Top window picker.
/// Lets the user click any visible desktop window to toggle its WS_EX_TOPMOST state,
/// with a pixel-accurate DWM highlight border and live status badge.
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowPinResult {
    pub title: String,
    pub pinned: bool,
}

#[cfg(windows)]
mod imp {
    use super::WindowPinResult;
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};
    use std::sync::OnceLock;
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
    use windows_sys::Win32::Graphics::Dwm::{
        DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
    };
    use windows_sys::Win32::Graphics::Gdi::{
        BeginPaint, BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, CreateFontW, CreatePen,
        CreateSolidBrush, DeleteDC, DeleteObject, DrawTextW, EndPaint, GetDC, GetStockObject,
        InvalidateRect, Rectangle, ReleaseDC, RoundRect, SelectObject, SetBkMode, SetTextColor,
        DT_LEFT, DT_NOPREFIX, DT_SINGLELINE, DT_VCENTER, FW_SEMIBOLD, HDC, NULL_BRUSH,
        PAINTSTRUCT, PS_SOLID, SRCCOPY, TRANSPARENT,
    };
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::System::Threading::GetCurrentProcessId;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{SetCapture, VK_ESCAPE};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, EnumWindows,
        GetClassNameW, GetCursorPos, GetMessageW, GetSystemMetrics, GetWindowLongPtrW,
        GetWindowRect, GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
        LoadCursorW, PostQuitMessage, RegisterClassW, SetWindowLongPtrW, SetWindowPos,
        ShowWindow, TranslateMessage, GWLP_USERDATA, GWL_EXSTYLE, HWND_NOTOPMOST, HWND_TOPMOST,
        IDC_HAND, MSG, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
        SM_YVIRTUALSCREEN, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_SHOW,
        WM_KEYDOWN, WM_LBUTTONDOWN, WM_MOUSEMOVE, WM_PAINT, WM_RBUTTONDOWN, WNDCLASSW,
        WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
    };

    #[derive(Clone)]
    struct CandidateWindow {
        hwnd: isize,
        rect: RECT,
        title: String,
        is_topmost: bool,
    }

    struct EnumCtx {
        self_pid: u32,
        list: Vec<CandidateWindow>,
    }

    struct PickerState {
        vx: i32,
        vy: i32,
        vw: i32,
        vh: i32,
        mem_dc: HDC,
        candidates: Vec<CandidateWindow>,
        hovered_idx: Option<usize>,
        cursor_x: i32,
        cursor_y: i32,
        chosen: Option<CandidateWindow>,
    }

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn rgb(r: u8, g: u8, b: u8) -> u32 {
        (r as u32) | ((g as u32) << 8) | ((b as u32) << 16)
    }

    unsafe extern "system" fn enum_windows_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam as *mut EnumCtx);

        if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
            return 1;
        }

        // Skip our own Spinset windows (HUD, dimmer, alert)
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == ctx.self_pid {
            return 1;
        }

        // Skip cloaked UWP / other virtual desktop windows
        let mut cloaked: u32 = 0;
        let hr = DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED as u32,
            &mut cloaked as *mut u32 as *mut c_void,
            std::mem::size_of::<u32>() as u32,
        );
        if hr == 0 && cloaked != 0 {
            return 1;
        }

        // Skip desktop shell / taskbar classes
        let mut class_buf = [0u16; 128];
        let clen = GetClassNameW(hwnd, class_buf.as_mut_ptr(), class_buf.len() as i32);
        if clen > 0 {
            let cls = String::from_utf16_lossy(&class_buf[..clen as usize]);
            if matches!(
                cls.as_str(),
                "Progman"
                    | "WorkerW"
                    | "Shell_TrayWnd"
                    | "Shell_SecondaryTrayWnd"
                    | "Windows.UI.Core.CoreWindow"
                    | "Xaml_WindowedPopupClass"
            ) {
                return 1;
            }
        }

        // Require a non-empty title so we don't pick hidden helper overlays
        let mut title_buf = [0u16; 256];
        let tlen = GetWindowTextW(hwnd, title_buf.as_mut_ptr(), title_buf.len() as i32);
        if tlen <= 0 {
            return 1;
        }
        let title = String::from_utf16_lossy(&title_buf[..tlen as usize])
            .trim()
            .to_string();
        if title.is_empty() {
            return 1;
        }

        // Skip pure tool windows unless they are normal visible windows
        let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        if (ex_style & WS_EX_TOOLWINDOW) != 0 && (ex_style & WS_EX_TOPMOST) == 0 {
            return 1;
        }

        let mut rect = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        let dwm_hr = DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS as u32,
            &mut rect as *mut RECT as *mut c_void,
            std::mem::size_of::<RECT>() as u32,
        );
        if dwm_hr != 0 {
            if GetWindowRect(hwnd, &mut rect) == 0 {
                return 1;
            }
        }
        if rect.right - rect.left < 40 || rect.bottom - rect.top < 30 {
            return 1;
        }

        ctx.list.push(CandidateWindow {
            hwnd: hwnd as isize,
            rect,
            title,
            is_topmost: (ex_style & WS_EX_TOPMOST) != 0,
        });
        1
    }

    fn find_hovered(candidates: &[CandidateWindow], screen_x: i32, screen_y: i32) -> Option<usize> {
        candidates.iter().position(|c| {
            screen_x >= c.rect.left
                && screen_x <= c.rect.right
                && screen_y >= c.rect.top
                && screen_y <= c.rect.bottom
        })
    }

    fn truncate_title(s: &str, max_chars: usize) -> String {
        let mut chars = s.chars();
        let collected: String = chars.by_ref().take(max_chars).collect();
        if chars.next().is_some() {
            format!("{collected}…")
        } else {
            collected
        }
    }

    unsafe extern "system" fn wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        let state_ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut PickerState;

        match msg {
            WM_MOUSEMOVE => {
                if !state_ptr.is_null() {
                    let st = &mut *state_ptr;
                    let mut pt = POINT { x: 0, y: 0 };
                    GetCursorPos(&mut pt);
                    st.cursor_x = pt.x - st.vx;
                    st.cursor_y = pt.y - st.vy;
                    st.hovered_idx = find_hovered(&st.candidates, pt.x, pt.y);
                    InvalidateRect(hwnd, null(), 0);
                }
                0
            }
            WM_LBUTTONDOWN => {
                if !state_ptr.is_null() {
                    let st = &mut *state_ptr;
                    let mut pt = POINT { x: 0, y: 0 };
                    GetCursorPos(&mut pt);
                    if let Some(idx) = find_hovered(&st.candidates, pt.x, pt.y) {
                        st.chosen = Some(st.candidates[idx].clone());
                    }
                }
                DestroyWindow(hwnd);
                PostQuitMessage(0);
                0
            }
            WM_RBUTTONDOWN => {
                DestroyWindow(hwnd);
                PostQuitMessage(0);
                0
            }
            WM_KEYDOWN => {
                if wparam as u16 == VK_ESCAPE {
                    DestroyWindow(hwnd);
                    PostQuitMessage(0);
                }
                0
            }
            WM_PAINT => {
                let mut ps: PAINTSTRUCT = std::mem::zeroed();
                let hdc = BeginPaint(hwnd, &mut ps);
                if !state_ptr.is_null() {
                    let st = &*state_ptr;
                    let buf_dc = CreateCompatibleDC(hdc);
                    let buf_bmp = CreateCompatibleBitmap(hdc, st.vw, st.vh);
                    let old_buf = SelectObject(buf_dc, buf_bmp as *mut c_void);

                    // Draw captured desktop
                    BitBlt(buf_dc, 0, 0, st.vw, st.vh, st.mem_dc, 0, 0, SRCCOPY);

                    // Highlight hovered window border
                    let (accent_color, badge_text) = if let Some(idx) = st.hovered_idx {
                        let c = &st.candidates[idx];
                        let color = if c.is_topmost {
                            rgb(82, 209, 150) // emerald for already pinned (click to unpin)
                        } else {
                            rgb(236, 169, 104) // papaya milk for click to pin
                        };

                        let pen = CreatePen(PS_SOLID, 4, color);
                        let old_pen = SelectObject(buf_dc, pen as *mut c_void);
                        let old_br = SelectObject(buf_dc, GetStockObject(NULL_BRUSH));
                        Rectangle(
                            buf_dc,
                            c.rect.left - st.vx + 2,
                            c.rect.top - st.vy + 2,
                            c.rect.right - st.vx - 2,
                            c.rect.bottom - st.vy - 2,
                        );
                        SelectObject(buf_dc, old_pen);
                        SelectObject(buf_dc, old_br);
                        DeleteObject(pen as *mut c_void);

                        let action = if c.is_topmost {
                            "點擊取消置頂"
                        } else {
                            "點擊釘選置頂"
                        };
                        (color, format!("{action}：{}", truncate_title(&c.title, 26)))
                    } else {
                        (
                            rgb(180, 180, 190),
                            "請移動到要釘選的視窗上點擊（Esc / 右鍵取消）".to_string(),
                        )
                    };

                    // Floating pill badge near cursor
                    let pill_w = 340;
                    let pill_h = 36;
                    let mut bx = st.cursor_x + 18;
                    let mut by = st.cursor_y + 18;
                    if bx + pill_w + 12 > st.vw {
                        bx = st.cursor_x - pill_w - 18;
                    }
                    if by + pill_h + 12 > st.vh {
                        by = st.cursor_y - pill_h - 18;
                    }

                    let card_br = CreateSolidBrush(rgb(34, 35, 39));
                    let card_pen = CreatePen(PS_SOLID, 2, accent_color);
                    let old_br = SelectObject(buf_dc, card_br as *mut c_void);
                    let old_pen = SelectObject(buf_dc, card_pen as *mut c_void);
                    RoundRect(buf_dc, bx, by, bx + pill_w, by + pill_h, 14, 14);
                    SelectObject(buf_dc, old_br);
                    SelectObject(buf_dc, old_pen);
                    DeleteObject(card_br as *mut c_void);
                    DeleteObject(card_pen as *mut c_void);

                    let font_face = to_wide("Microsoft JhengHei UI");
                    let font = CreateFontW(
                        16,
                        0,
                        0,
                        0,
                        FW_SEMIBOLD as i32,
                        0,
                        0,
                        0,
                        0,
                        0,
                        0,
                        0,
                        0,
                        font_face.as_ptr(),
                    );
                    let old_f = SelectObject(buf_dc, font as *mut c_void);
                    SetBkMode(buf_dc, TRANSPARENT as i32);
                    SetTextColor(buf_dc, rgb(245, 245, 248));
                    let wide_txt = to_wide(&badge_text);
                    let mut text_rect = RECT {
                        left: bx + 14,
                        top: by + 2,
                        right: bx + pill_w - 12,
                        bottom: by + pill_h - 2,
                    };
                    DrawTextW(
                        buf_dc,
                        wide_txt.as_ptr(),
                        -1,
                        &mut text_rect,
                        DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX,
                    );
                    SelectObject(buf_dc, old_f);
                    DeleteObject(font as *mut c_void);

                    BitBlt(hdc, 0, 0, st.vw, st.vh, buf_dc, 0, 0, SRCCOPY);
                    SelectObject(buf_dc, old_buf);
                    DeleteObject(buf_bmp as *mut c_void);
                    DeleteDC(buf_dc);
                }
                EndPaint(hwnd, &ps);
                0
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    pub fn run_picker() -> Result<Option<WindowPinResult>, String> {
        unsafe {
            let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
            let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
            let vw = GetSystemMetrics(SM_CXVIRTUALSCREEN);
            let vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);
            if vw <= 0 || vh <= 0 {
                return Err("無法取得螢幕尺寸".to_string());
            }

            let mut enum_ctx = EnumCtx {
                self_pid: GetCurrentProcessId(),
                list: Vec::new(),
            };
            EnumWindows(
                Some(enum_windows_proc),
                &mut enum_ctx as *mut EnumCtx as LPARAM,
            );

            // Capture current desktop snapshot
            let screen_dc = GetDC(null_mut());
            let mem_dc = CreateCompatibleDC(screen_dc);
            let mem_bmp = CreateCompatibleBitmap(screen_dc, vw, vh);
            let old_bmp = SelectObject(mem_dc, mem_bmp as *mut c_void);
            BitBlt(mem_dc, 0, 0, vw, vh, screen_dc, vx, vy, SRCCOPY);
            ReleaseDC(null_mut(), screen_dc);

            static CLASS_REGISTERED: OnceLock<()> = OnceLock::new();
            let class_name = to_wide("SpinsetWindowPinOverlay");
            let hinst = GetModuleHandleW(null());

            CLASS_REGISTERED.get_or_init(|| {
                let wc = WNDCLASSW {
                    style: 0,
                    lpfnWndProc: Some(wnd_proc),
                    cbClsExtra: 0,
                    cbWndExtra: 0,
                    hInstance: hinst,
                    hIcon: null_mut(),
                    hCursor: LoadCursorW(null_mut(), IDC_HAND),
                    hbrBackground: null_mut(),
                    lpszMenuName: null(),
                    lpszClassName: class_name.as_ptr(),
                };
                RegisterClassW(&wc);
            });

            let mut pt = POINT { x: 0, y: 0 };
            GetCursorPos(&mut pt);
            let initial_hover = find_hovered(&enum_ctx.list, pt.x, pt.y);

            let mut state = PickerState {
                vx,
                vy,
                vw,
                vh,
                mem_dc,
                candidates: enum_ctx.list,
                hovered_idx: initial_hover,
                cursor_x: pt.x - vx,
                cursor_y: pt.y - vy,
                chosen: None,
            };

            let hwnd = CreateWindowExW(
                WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
                class_name.as_ptr(),
                class_name.as_ptr(),
                WS_POPUP,
                vx,
                vy,
                vw,
                vh,
                null_mut(),
                null_mut(),
                hinst,
                null_mut(),
            );

            if hwnd.is_null() {
                SelectObject(mem_dc, old_bmp);
                DeleteObject(mem_bmp as *mut c_void);
                DeleteDC(mem_dc);
                return Err("無法建立視窗釘選覆蓋層".to_string());
            }

            SetWindowLongPtrW(hwnd, GWLP_USERDATA, &mut state as *mut PickerState as isize);
            ShowWindow(hwnd, SW_SHOW);
            SetWindowPos(hwnd, HWND_TOPMOST, vx, vy, vw, vh, SWP_SHOWWINDOW);
            SetCapture(hwnd);

            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }

            SelectObject(mem_dc, old_bmp);
            DeleteObject(mem_bmp as *mut c_void);
            DeleteDC(mem_dc);

            if let Some(target) = state.chosen {
                let target_hwnd = target.hwnd as HWND;
                let new_pinned = !target.is_topmost;
                let insert_after = if new_pinned {
                    HWND_TOPMOST
                } else {
                    HWND_NOTOPMOST
                };
                SetWindowPos(
                    target_hwnd,
                    insert_after,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                );
                Ok(Some(WindowPinResult {
                    title: target.title,
                    pinned: new_pinned,
                }))
            } else {
                Ok(None)
            }
        }
    }
}

pub fn pick_and_toggle_window_pin() -> Result<Option<WindowPinResult>, String> {
    #[cfg(windows)]
    {
        imp::run_picker()
    }
    #[cfg(not(windows))]
    {
        Err("視窗置頂釘選器僅支援 Windows".to_string())
    }
}
