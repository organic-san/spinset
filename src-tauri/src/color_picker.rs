/// Pure Win32 multi-monitor screen color picker.
/// Captures the original desktop pixels (with Dimmer excluded/suspended),
/// renders a live magnified pixel loupe with Papaya Milk border + HEX readout,
/// and copies the picked #RRGGBB color to the clipboard on left click.

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};
    use std::sync::OnceLock;
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
    use windows_sys::Win32::Graphics::Gdi::{
        BeginPaint, BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, CreateFontW, CreatePen,
        CreateSolidBrush, DeleteDC, DeleteObject, DrawTextW, Ellipse, EndPaint, FillRect, GetDC,
        GetDIBits, InvalidateRect, Rectangle, ReleaseDC, RoundRect, SelectObject, SetBkMode,
        SetTextColor, StretchBlt, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
        DT_CENTER, DT_SINGLELINE, DT_VCENTER, FW_SEMIBOLD, HDC, PAINTSTRUCT, PS_SOLID,
        SRCCOPY, TRANSPARENT,
    };
    use windows_sys::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
    };
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{SetCapture, VK_ESCAPE};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetCursorPos,
        GetMessageW, GetSystemMetrics, GetWindowLongPtrW, LoadCursorW, PostQuitMessage,
        RegisterClassW, SetWindowLongPtrW, SetWindowPos, ShowWindow, TranslateMessage,
        GWLP_USERDATA, HWND_TOPMOST, IDC_CROSS, MSG, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN,
        SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SWP_SHOWWINDOW, SW_SHOW, WM_KEYDOWN,
        WM_LBUTTONDOWN, WM_MOUSEMOVE, WM_PAINT, WM_RBUTTONDOWN, WNDCLASSW, WS_EX_TOOLWINDOW,
        WS_EX_TOPMOST, WS_POPUP,
    };

    const CF_UNICODETEXT: u32 = 13;

    struct PickerState {
        vx: i32,
        vy: i32,
        vw: i32,
        vh: i32,
        mem_dc: HDC,
        pixels: Vec<u8>, // BGRA top-down
        cursor_x: i32,   // window-local
        cursor_y: i32,
        picked_hex: Option<String>,
    }

    impl PickerState {
        fn sample_rgb(&self, lx: i32, ly: i32) -> (u8, u8, u8) {
            let x = lx.clamp(0, (self.vw - 1).max(0)) as usize;
            let y = ly.clamp(0, (self.vh - 1).max(0)) as usize;
            let idx = (y * (self.vw as usize) + x) * 4;
            if idx + 2 < self.pixels.len() {
                (self.pixels[idx + 2], self.pixels[idx + 1], self.pixels[idx])
            } else {
                (0, 0, 0)
            }
        }
    }

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn rgb(r: u8, g: u8, b: u8) -> u32 {
        (r as u32) | ((g as u32) << 8) | ((b as u32) << 16)
    }

    unsafe fn copy_to_clipboard(text: &str) {
        if OpenClipboard(null_mut()) == 0 {
            return;
        }
        EmptyClipboard();
        let wide = to_wide(text);
        let bytes = wide.len() * 2;
        let hmem = GlobalAlloc(GMEM_MOVEABLE, bytes);
        if !hmem.is_null() {
            let ptr = GlobalLock(hmem) as *mut u16;
            if !ptr.is_null() {
                std::ptr::copy_nonoverlapping(wide.as_ptr(), ptr, wide.len());
                GlobalUnlock(hmem);
                SetClipboardData(CF_UNICODETEXT, hmem);
            }
        }
        CloseClipboard();
    }

    unsafe extern "system" fn picker_wnd_proc(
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
                    InvalidateRect(hwnd, null(), 0);
                }
                0
            }
            WM_LBUTTONDOWN => {
                if !state_ptr.is_null() {
                    let st = &mut *state_ptr;
                    let mut pt = POINT { x: 0, y: 0 };
                    GetCursorPos(&mut pt);
                    let (r, g, b) = st.sample_rgb(pt.x - st.vx, pt.y - st.vy);
                    let hex = format!("#{:02X}{:02X}{:02X}", r, g, b);
                    copy_to_clipboard(&hex);
                    st.picked_hex = Some(hex);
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
                    // Double-buffer paint to avoid flicker
                    let buf_dc = CreateCompatibleDC(hdc);
                    let buf_bmp = CreateCompatibleBitmap(hdc, st.vw, st.vh);
                    let old_buf = SelectObject(buf_dc, buf_bmp as *mut c_void);

                    // Draw captured original desktop
                    BitBlt(buf_dc, 0, 0, st.vw, st.vh, st.mem_dc, 0, 0, SRCCOPY);

                    // Draw magnified loupe near cursor
                    let grid_cells = 11; // 11x11 pixels
                    let zoom = 12;
                    let loupe_size = grid_cells * zoom; // 132px
                    let half = grid_cells / 2;

                    let mut lx = st.cursor_x + 22;
                    let mut ly = st.cursor_y + 22;
                    if lx + loupe_size + 16 > st.vw {
                        lx = st.cursor_x - loupe_size - 22;
                    }
                    if ly + loupe_size + 52 > st.vh {
                        ly = st.cursor_y - loupe_size - 56;
                    }

                    // Loupe dark card frame
                    let card_brush = CreateSolidBrush(rgb(28, 28, 32));
                    let card_pen = CreatePen(PS_SOLID, 2, rgb(236, 169, 104)); // Soft papaya milk accent
                    let old_br = SelectObject(buf_dc, card_brush as *mut c_void);
                    let old_pen = SelectObject(buf_dc, card_pen as *mut c_void);
                    RoundRect(
                        buf_dc,
                        lx - 6,
                        ly - 6,
                        lx + loupe_size + 6,
                        ly + loupe_size + 36,
                        16,
                        16,
                    );
                    SelectObject(buf_dc, old_br);
                    SelectObject(buf_dc, old_pen);
                    DeleteObject(card_brush as *mut c_void);
                    DeleteObject(card_pen as *mut c_void);

                    // Blit zoomed pixel grid
                    StretchBlt(
                        buf_dc,
                        lx,
                        ly,
                        loupe_size,
                        loupe_size,
                        st.mem_dc,
                        st.cursor_x - half,
                        st.cursor_y - half,
                        grid_cells,
                        grid_cells,
                        SRCCOPY,
                    );

                    // Center target pixel box
                    let cx0 = lx + half * zoom;
                    let cy0 = ly + half * zoom;
                    let box_pen = CreatePen(PS_SOLID, 2, rgb(236, 169, 104));
                    let old_p2 = SelectObject(buf_dc, box_pen as *mut c_void);
                    let null_br = windows_sys::Win32::Graphics::Gdi::GetStockObject(
                        windows_sys::Win32::Graphics::Gdi::NULL_BRUSH,
                    );
                    let old_b2 = SelectObject(buf_dc, null_br);
                    Rectangle(buf_dc, cx0, cy0, cx0 + zoom, cy0 + zoom);
                    SelectObject(buf_dc, old_p2);
                    SelectObject(buf_dc, old_b2);
                    DeleteObject(box_pen as *mut c_void);

                    // Sampled swatch + HEX label below loupe
                    let (r, g, b) = st.sample_rgb(st.cursor_x, st.cursor_y);
                    let sw_brush = CreateSolidBrush(rgb(r, g, b));
                    let sw_pen = CreatePen(PS_SOLID, 1, rgb(255, 255, 255));
                    let old_sb = SelectObject(buf_dc, sw_brush as *mut c_void);
                    let old_sp = SelectObject(buf_dc, sw_pen as *mut c_void);
                    Ellipse(
                        buf_dc,
                        lx + 4,
                        ly + loupe_size + 8,
                        lx + 24,
                        ly + loupe_size + 28,
                    );
                    SelectObject(buf_dc, old_sb);
                    SelectObject(buf_dc, old_sp);
                    DeleteObject(sw_brush as *mut c_void);
                    DeleteObject(sw_pen as *mut c_void);

                    let hex_str = to_wide(&format!("#{:02X}{:02X}{:02X}", r, g, b));
                    let font_face = to_wide("Consolas");
                    let font = CreateFontW(
                        17,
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
                    let mut text_rect = RECT {
                        left: lx + 30,
                        top: ly + loupe_size + 6,
                        right: lx + loupe_size,
                        bottom: ly + loupe_size + 30,
                    };
                    DrawTextW(
                        buf_dc,
                        hex_str.as_ptr(),
                        -1,
                        &mut text_rect,
                        DT_CENTER | DT_VCENTER | DT_SINGLELINE,
                    );
                    SelectObject(buf_dc, old_f);
                    DeleteObject(font as *mut c_void);

                    BitBlt(hdc, 0, 0, st.vw, st.vh, buf_dc, 0, 0, SRCCOPY);
                    SelectObject(buf_dc, old_buf);
                    DeleteObject(buf_bmp as *mut c_void);
                    DeleteDC(buf_dc);
                } else {
                    let black = CreateSolidBrush(0);
                    FillRect(hdc, &ps.rcPaint, black);
                    DeleteObject(black as *mut c_void);
                }
                EndPaint(hwnd, &mut ps);
                0
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    static REGISTERED: OnceLock<()> = OnceLock::new();

    pub fn pick_screen_color_blocking() -> Result<Option<String>, String> {
        unsafe {
            let hinstance = GetModuleHandleW(null());
            let class_name = to_wide("SpinsetColorPickerOverlayClass");
            REGISTERED.get_or_init(|| {
                let wc = WNDCLASSW {
                    style: 0,
                    lpfnWndProc: Some(picker_wnd_proc),
                    cbClsExtra: 0,
                    cbWndExtra: 0,
                    hInstance: hinstance,
                    hIcon: null_mut(),
                    hCursor: LoadCursorW(null_mut(), IDC_CROSS),
                    hbrBackground: null_mut(),
                    lpszMenuName: null(),
                    lpszClassName: class_name.as_ptr(),
                };
                RegisterClassW(&wc);
            });

            let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
            let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
            let vw = GetSystemMetrics(SM_CXVIRTUALSCREEN);
            let vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);
            if vw <= 0 || vh <= 0 {
                return Err("無法取得虛擬螢幕尺寸".to_string());
            }

            // Capture original un-dimmed virtual desktop
            let screen_dc = GetDC(null_mut());
            let mem_dc = CreateCompatibleDC(screen_dc);
            let bmp = CreateCompatibleBitmap(screen_dc, vw, vh);
            let old_bmp = SelectObject(mem_dc, bmp as *mut c_void);
            BitBlt(mem_dc, 0, 0, vw, vh, screen_dc, vx, vy, SRCCOPY);

            let mut bmi: BITMAPINFO = std::mem::zeroed();
            bmi.bmiHeader = BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: vw,
                biHeight: -vh, // top-down
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                biSizeImage: 0,
                biXPelsPerMeter: 0,
                biYPelsPerMeter: 0,
                biClrUsed: 0,
                biClrImportant: 0,
            };
            let mut pixels = vec![0u8; (vw as usize) * (vh as usize) * 4];
            GetDIBits(
                mem_dc,
                bmp,
                0,
                vh as u32,
                pixels.as_mut_ptr() as *mut c_void,
                &mut bmi,
                DIB_RGB_COLORS,
            );
            ReleaseDC(null_mut(), screen_dc);

            let mut pt = POINT { x: 0, y: 0 };
            GetCursorPos(&mut pt);

            let mut state = Box::new(PickerState {
                vx,
                vy,
                vw,
                vh,
                mem_dc,
                pixels,
                cursor_x: pt.x - vx,
                cursor_y: pt.y - vy,
                picked_hex: None,
            });

            let hwnd = CreateWindowExW(
                WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
                class_name.as_ptr(),
                null(),
                WS_POPUP,
                vx,
                vy,
                vw,
                vh,
                null_mut(),
                null_mut(),
                hinstance,
                null(),
            );
            if hwnd.is_null() {
                SelectObject(mem_dc, old_bmp);
                DeleteObject(bmp as *mut c_void);
                DeleteDC(mem_dc);
                return Err("無法建立螢幕取色視窗".to_string());
            }

            SetWindowLongPtrW(hwnd, GWLP_USERDATA, (&mut *state as *mut PickerState) as isize);
            ShowWindow(hwnd, SW_SHOW);
            SetWindowPos(hwnd, HWND_TOPMOST, vx, vy, vw, vh, SWP_SHOWWINDOW);
            SetCapture(hwnd);

            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }

            SelectObject(mem_dc, old_bmp);
            DeleteObject(bmp as *mut c_void);
            DeleteDC(mem_dc);

            Ok(state.picked_hex)
        }
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn pick_screen_color_blocking() -> Result<Option<String>, String> {
        Ok(None)
    }
}

pub use imp::pick_screen_color_blocking;
