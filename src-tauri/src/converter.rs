use base64::Engine;
use chrono::Local;
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, GenericImageView, ImageFormat, Rgb, RgbImage};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertOptions {
    pub target_format: String, // "png" | "jpg" | "webp" | "ico" | "bmp" | "pdf"
    #[serde(default = "default_quality")]
    pub quality: u8,
    #[serde(default)]
    pub max_width: Option<u32>,
    #[serde(default = "default_bg_fill")]
    pub bg_fill: String, // "white" | "black"
    #[serde(default = "default_merge_pdf")]
    pub merge_pdf: bool,
    #[serde(default = "default_pdf_scale")]
    pub pdf_scale: f32,
}

fn default_quality() -> u8 {
    88
}

fn default_bg_fill() -> String {
    "white".to_string()
}

fn default_merge_pdf() -> bool {
    true
}

fn default_pdf_scale() -> f32 {
    2.0
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DroppedFileInput {
    pub name: String,
    pub bytes_base64: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertedFileRecord {
    pub source_name: String,
    pub output_path: String,
    pub output_name: String,
    pub input_bytes: u64,
    pub output_bytes: u64,
    pub pages: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertBatchResult {
    pub output_dir: String,
    pub items: Vec<ConvertedFileRecord>,
    pub errors: Vec<String>,
}

pub fn resolve_output_dir(app: &AppHandle, configured: &str) -> Result<PathBuf, String> {
    let trimmed = configured.trim();
    let dir = if !trimmed.is_empty() {
        PathBuf::from(trimmed)
    } else if let Ok(dl) = app.path().download_dir() {
        dl
    } else if let Some(profile) = std::env::var_os("USERPROFILE") {
        PathBuf::from(profile).join("Downloads")
    } else {
        app.path()
            .app_data_dir()
            .map_err(|e| format!("無法取得下載資料夾路徑: {e}"))?
    };

    fs::create_dir_all(&dir).map_err(|e| format!("無法建立輸出資料夾 ({}): {e}", dir.display()))?;
    Ok(dir)
}

fn sanitize_stem(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "converted".to_string()
    } else {
        trimmed.to_string()
    }
}

fn unique_output_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let safe_stem = sanitize_stem(stem);
    let first = dir.join(format!("{safe_stem}.{ext}"));
    if !first.exists() {
        return first;
    }
    for n in 2..=9999 {
        let cand = dir.join(format!("{safe_stem} ({n}).{ext}"));
        if !cand.exists() {
            return cand;
        }
    }
    dir.join(format!(
        "{safe_stem}_{}.{ext}",
        Local::now().format("%H%M%S")
    ))
}

fn unique_output_subdir(dir: &Path, folder_name: &str) -> PathBuf {
    let safe = sanitize_stem(folder_name);
    let first = dir.join(&safe);
    if !first.exists() {
        return first;
    }
    for n in 2..=9999 {
        let cand = dir.join(format!("{safe} ({n})"));
        if !cand.exists() {
            return cand;
        }
    }
    dir.join(format!("{safe}_{}", Local::now().format("%H%M%S")))
}

fn normalize_target_format(fmt: &str) -> Result<&'static str, String> {
    match fmt.trim().to_ascii_lowercase().as_str() {
        "png" => Ok("png"),
        "jpg" | "jpeg" => Ok("jpg"),
        "webp" => Ok("webp"),
        "ico" => Ok("ico"),
        "bmp" => Ok("bmp"),
        "pdf" => Ok("pdf"),
        other => Err(format!("不支援的輸出格式: {other}")),
    }
}

fn is_pdf_input(name: &str, bytes: &[u8]) -> bool {
    let ext_is_pdf = Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("pdf"))
        .unwrap_or(false);
    ext_is_pdf || bytes.starts_with(b"%PDF-")
}

fn flatten_alpha(img: &DynamicImage, bg_fill: &str) -> RgbImage {
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let bg: [f32; 3] = if bg_fill.eq_ignore_ascii_case("black") {
        [0.0, 0.0, 0.0]
    } else {
        [255.0, 255.0, 255.0]
    };
    let mut out = RgbImage::new(w, h);
    for (x, y, px) in rgba.enumerate_pixels() {
        let a = px[3] as f32 / 255.0;
        let inv = 1.0 - a;
        let r = (px[0] as f32 * a + bg[0] * inv).round().clamp(0.0, 255.0) as u8;
        let g = (px[1] as f32 * a + bg[1] * inv).round().clamp(0.0, 255.0) as u8;
        let b = (px[2] as f32 * a + bg[2] * inv).round().clamp(0.0, 255.0) as u8;
        out.put_pixel(x, y, Rgb([r, g, b]));
    }
    out
}

fn maybe_resize(img: DynamicImage, max_width: Option<u32>) -> DynamicImage {
    if let Some(mw) = max_width {
        let mw = mw.max(16);
        if img.width() > mw {
            return img.resize(mw, u32::MAX, FilterType::Lanczos3);
        }
    }
    img
}

fn encode_image(
    img: DynamicImage,
    target_fmt: &str,
    options: &ConvertOptions,
) -> Result<Vec<u8>, String> {
    let img = maybe_resize(img, options.max_width);
    let quality = options.quality.clamp(10, 100);

    match target_fmt {
        "png" => {
            let mut out = Vec::new();
            img.write_to(&mut Cursor::new(&mut out), ImageFormat::Png)
                .map_err(|e| format!("PNG 編碼失敗: {e}"))?;
            Ok(out)
        }
        "jpg" => {
            let rgb = flatten_alpha(&img, &options.bg_fill);
            let mut out = Vec::new();
            let mut enc = JpegEncoder::new_with_quality(&mut out, quality);
            enc.encode(
                rgb.as_raw(),
                rgb.width(),
                rgb.height(),
                image::ExtendedColorType::Rgb8,
            )
            .map_err(|e| format!("JPG 編碼失敗: {e}"))?;
            Ok(out)
        }
        "webp" => {
            let mut out = Vec::new();
            img.write_to(&mut Cursor::new(&mut out), ImageFormat::WebP)
                .map_err(|e| format!("WebP 編碼失敗: {e}"))?;
            Ok(out)
        }
        "bmp" => {
            let rgb = DynamicImage::ImageRgb8(flatten_alpha(&img, &options.bg_fill));
            let mut out = Vec::new();
            rgb.write_to(&mut Cursor::new(&mut out), ImageFormat::Bmp)
                .map_err(|e| format!("BMP 編碼失敗: {e}"))?;
            Ok(out)
        }
        "ico" => {
            // ICO format requires dimensions <= 256x256
            let (w, h) = img.dimensions();
            let ico_img = if w > 256 || h > 256 {
                img.resize(256, 256, FilterType::Lanczos3)
            } else {
                img
            };
            let mut out = Vec::new();
            ico_img
                .write_to(&mut Cursor::new(&mut out), ImageFormat::Ico)
                .map_err(|e| format!("ICO 編碼失敗: {e}"))?;
            Ok(out)
        }
        "pdf" => write_images_to_pdf(&[img], quality, &options.bg_fill),
        other => Err(format!("不支援的輸出格式: {other}")),
    }
}

/// Pure-Rust multi-page PDF 1.4 writer embedding JPEG streams (/DCTDecode).
fn write_images_to_pdf(
    images: &[DynamicImage],
    quality: u8,
    bg_fill: &str,
) -> Result<Vec<u8>, String> {
    if images.is_empty() {
        return Err("沒有可寫入 PDF 的圖片".to_string());
    }

    let mut page_jpegs: Vec<(u32, u32, Vec<u8>)> = Vec::with_capacity(images.len());
    for img in images {
        let rgb = flatten_alpha(img, bg_fill);
        let w = rgb.width().max(1);
        let h = rgb.height().max(1);
        let mut jpeg_buf = Vec::new();
        let mut enc = JpegEncoder::new_with_quality(&mut jpeg_buf, quality.clamp(30, 100));
        enc.encode(
            rgb.as_raw(),
            w,
            h,
            image::ExtendedColorType::Rgb8,
        )
        .map_err(|e| format!("PDF 內嵌影像編碼失敗: {e}"))?;
        page_jpegs.push((w, h, jpeg_buf));
    }

    // Object numbering:
    // 1: Catalog
    // 2: Pages
    // For page i (0-based):
    //   page_obj = 3 + i*3
    //   img_obj  = 4 + i*3
    //   cnt_obj  = 5 + i*3
    let num_pages = page_jpegs.len();
    let total_objs = 2 + num_pages * 3;
    let mut offsets: Vec<usize> = vec![0; total_objs + 1];

    let mut pdf: Vec<u8> = Vec::new();
    pdf.extend_from_slice(b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

    // 1: Catalog
    offsets[1] = pdf.len();
    pdf.extend_from_slice(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

    // 2: Pages
    offsets[2] = pdf.len();
    let kids: String = (0..num_pages)
        .map(|i| format!("{} 0 R", 3 + i * 3))
        .collect::<Vec<_>>()
        .join(" ");
    pdf.extend_from_slice(
        format!("2 0 obj\n<< /Type /Pages /Kids [{kids}] /Count {num_pages} >>\nendobj\n")
            .as_bytes(),
    );

    for (i, (w, h, jpeg)) in page_jpegs.iter().enumerate() {
        let page_id = 3 + i * 3;
        let img_id = 4 + i * 3;
        let cnt_id = 5 + i * 3;

        // Convert pixel size to PDF points (72pt/inch assuming 96 DPI -> 0.75 scale, capped at 1440pt max side)
        let mut pw = *w as f64 * 0.75;
        let mut ph = *h as f64 * 0.75;
        let max_side = pw.max(ph);
        if max_side > 1440.0 {
            let s = 1440.0 / max_side;
            pw *= s;
            ph *= s;
        }

        // Page object
        offsets[page_id] = pdf.len();
        pdf.extend_from_slice(
            format!(
                "{page_id} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {pw:.2} {ph:.2}] /Resources << /XObject << /Im0 {img_id} 0 R >> >> /Contents {cnt_id} 0 R >>\nendobj\n"
            )
            .as_bytes(),
        );

        // Image XObject
        offsets[img_id] = pdf.len();
        pdf.extend_from_slice(
            format!(
                "{img_id} 0 obj\n<< /Type /XObject /Subtype /Image /Width {w} /Height {h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length {} >>\nstream\n",
                jpeg.len()
            )
            .as_bytes(),
        );
        pdf.extend_from_slice(jpeg);
        pdf.extend_from_slice(b"\nendstream\nendobj\n");

        // Content stream
        let content = format!("q {pw:.2} 0 0 {ph:.2} 0 0 cm /Im0 Do Q\n");
        offsets[cnt_id] = pdf.len();
        pdf.extend_from_slice(
            format!(
                "{cnt_id} 0 obj\n<< /Length {} >>\nstream\n{content}endstream\nendobj\n",
                content.len()
            )
            .as_bytes(),
        );
    }

    let xref_offset = pdf.len();
    pdf.extend_from_slice(format!("xref\n0 {}\n", total_objs + 1).as_bytes());
    pdf.extend_from_slice(b"0000000000 65535 f \n");
    for off in offsets.iter().skip(1) {
        pdf.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
    }
    pdf.extend_from_slice(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n",
            total_objs + 1
        )
        .as_bytes(),
    );

    Ok(pdf)
}

#[cfg(windows)]
fn decode_image_via_wic(bytes: &[u8]) -> Result<DynamicImage, String> {
    use windows::Win32::Graphics::Imaging::{
        CLSID_WICImagingFactory, GUID_WICPixelFormat32bppRGBA, IWICImagingFactory,
        WICBitmapDitherTypeNone, WICBitmapPaletteTypeCustom, WICDecodeMetadataCacheOnDemand,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_MULTITHREADED,
    };

    unsafe {
        let co_hr = CoInitializeEx(None, COINIT_MULTITHREADED);
        let should_uninit = co_hr.is_ok();
        let res = (|| -> Result<DynamicImage, String> {
            let factory: IWICImagingFactory =
                CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)
                    .map_err(|e| format!("WIC 初始化失敗: {e}"))?;
            let stream = factory
                .CreateStream()
                .map_err(|e| format!("WIC 建立串流失敗: {e}"))?;
            stream
                .InitializeFromMemory(bytes)
                .map_err(|e| format!("WIC 載入記憶體失敗: {e}"))?;
            let decoder = factory
                .CreateDecoderFromStream(
                    &stream,
                    std::ptr::null(),
                    WICDecodeMetadataCacheOnDemand,
                )
                .map_err(|e| format!("WIC 無法辨識此圖片格式: {e}"))?;
            let frame = decoder
                .GetFrame(0)
                .map_err(|e| format!("WIC 讀取影格失敗: {e}"))?;
            let converter = factory
                .CreateFormatConverter()
                .map_err(|e| format!("WIC 建立轉換器失敗: {e}"))?;
            converter
                .Initialize(
                    &frame,
                    &GUID_WICPixelFormat32bppRGBA,
                    WICBitmapDitherTypeNone,
                    None,
                    0.0,
                    WICBitmapPaletteTypeCustom,
                )
                .map_err(|e| format!("WIC 像素格式轉換失敗: {e}"))?;

            let mut w = 0u32;
            let mut h = 0u32;
            converter
                .GetSize(&mut w, &mut h)
                .map_err(|e| format!("WIC 讀取尺寸失敗: {e}"))?;
            let stride = w
                .checked_mul(4)
                .ok_or_else(|| "圖片寬度溢位".to_string())?;
            let total = (stride as usize)
                .checked_mul(h as usize)
                .ok_or_else(|| "圖片像素緩衝區溢位".to_string())?;
            let mut rgba_buf = vec![0u8; total];
            converter
                .CopyPixels(std::ptr::null(), stride, &mut rgba_buf)
                .map_err(|e| format!("WIC 複製像素失敗: {e}"))?;

            let img = image::RgbaImage::from_raw(w, h, rgba_buf)
                .ok_or_else(|| "無法組裝 RGBA 圖片".to_string())?;
            Ok(DynamicImage::ImageRgba8(img))
        })();
        if should_uninit {
            CoUninitialize();
        }
        res
    }
}

#[cfg(not(windows))]
fn decode_image_via_wic(_bytes: &[u8]) -> Result<DynamicImage, String> {
    Err("WIC 僅支援 Windows".to_string())
}

fn decode_any_image(bytes: &[u8]) -> Result<DynamicImage, String> {
    if let Ok(img) = image::load_from_memory(bytes) {
        return Ok(img);
    }
    decode_image_via_wic(bytes).map_err(|wic_err| {
        format!("無法解析此圖片檔案（若為 HEIC/AVIF 請確認已安裝 Windows 延伸模組）：{wic_err}")
    })
}

#[cfg(windows)]
fn render_pdf_bytes_to_images(pdf_bytes: &[u8], scale: f32) -> Result<Vec<DynamicImage>, String> {
    use windows::Data::Pdf::{PdfDocument, PdfPageRenderOptions};
    use windows::Storage::Streams::{DataReader, DataWriter, InMemoryRandomAccessStream};

    let in_stream = InMemoryRandomAccessStream::new()
        .map_err(|e| format!("建立 PDF 記憶體串流失敗: {e}"))?;
    let out_stream = in_stream
        .GetOutputStreamAt(0)
        .map_err(|e| format!("取得串流寫入端失敗: {e}"))?;
    let writer = DataWriter::CreateDataWriter(&out_stream)
        .map_err(|e| format!("建立 DataWriter 失敗: {e}"))?;
    writer
        .WriteBytes(pdf_bytes)
        .map_err(|e| format!("寫入 PDF 資料失敗: {e}"))?;
    writer
        .StoreAsync()
        .map_err(|e| format!("儲存 PDF 串流失敗: {e}"))?
        .join()
        .map_err(|e| format!("等候 PDF 串流失敗: {e}"))?;
    writer
        .FlushAsync()
        .map_err(|e| format!("Flush PDF 串流失敗: {e}"))?
        .join()
        .map_err(|e| format!("等候 Flush 失敗: {e}"))?;
    let _ = writer.DetachStream();

    in_stream
        .Seek(0)
        .map_err(|e| format!("重置 PDF 串流位置失敗: {e}"))?;

    let doc = PdfDocument::LoadFromStreamAsync(&in_stream)
        .map_err(|e| format!("無法載入 PDF（可能已加密或檔案損毀）: {e}"))?
        .join()
        .map_err(|e| format!("載入 PDF 失敗（可能受密碼保護）: {e}"))?;

    let page_count = doc
        .PageCount()
        .map_err(|e| format!("無法讀取 PDF 頁數: {e}"))?;
    if page_count == 0 {
        return Err("PDF 沒有任何頁面".to_string());
    }

    let safe_scale = scale.clamp(1.0, 4.0);
    let mut rendered = Vec::with_capacity(page_count as usize);

    for idx in 0..page_count {
        let page = doc
            .GetPage(idx)
            .map_err(|e| format!("讀取第 {} 頁失敗: {e}", idx + 1))?;
        let size = page
            .Size()
            .map_err(|e| format!("讀取第 {} 頁尺寸失敗: {e}", idx + 1))?;
        let page_stream = InMemoryRandomAccessStream::new()
            .map_err(|e| format!("建立頁面渲染串流失敗: {e}"))?;
        let opts = PdfPageRenderOptions::new()
            .map_err(|e| format!("建立 PDF 渲染設定失敗: {e}"))?;

        let target_w = ((size.Width as f32) * safe_scale)
            .round()
            .clamp(100.0, 8192.0) as u32;
        opts.SetDestinationWidth(target_w)
            .map_err(|e| format!("設定 PDF 渲染寬度失敗: {e}"))?;

        page.RenderWithOptionsToStreamAsync(&page_stream, &opts)
            .map_err(|e| format!("渲染第 {} 頁失敗: {e}", idx + 1))?
            .join()
            .map_err(|e| format!("等候第 {} 頁渲染失敗: {e}", idx + 1))?;

        let byte_len = page_stream
            .Size()
            .map_err(|e| format!("讀取渲染大小失敗: {e}"))? as u32;
        let read_input = page_stream
            .GetInputStreamAt(0)
            .map_err(|e| format!("開啟渲染讀取串流失敗: {e}"))?;
        let reader = DataReader::CreateDataReader(&read_input)
            .map_err(|e| format!("建立 DataReader 失敗: {e}"))?;
        reader
            .LoadAsync(byte_len)
            .map_err(|e| format!("讀取渲染資料失敗: {e}"))?
            .join()
            .map_err(|e| format!("等候渲染資料失敗: {e}"))?;
        let mut png_bytes = vec![0u8; byte_len as usize];
        reader
            .ReadBytes(&mut png_bytes)
            .map_err(|e| format!("複製渲染位元組失敗: {e}"))?;

        let img = image::load_from_memory(&png_bytes)
            .map_err(|e| format!("解析第 {} 頁渲染圖失敗: {e}", idx + 1))?;
        rendered.push(img);
    }

    Ok(rendered)
}

#[cfg(not(windows))]
fn render_pdf_bytes_to_images(_pdf_bytes: &[u8], _scale: f32) -> Result<Vec<DynamicImage>, String> {
    Err("PDF 轉圖片功能目前僅支援 Windows".to_string())
}

#[cfg(windows)]
pub fn read_clipboard_image_bytes() -> Result<Vec<u8>, String> {
    use std::ptr::null_mut;
    use windows_sys::Win32::System::DataExchange::{
        CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
        RegisterClipboardFormatW,
    };
    use windows_sys::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

    const CF_DIB: u32 = 8;

    unsafe {
        if OpenClipboard(null_mut()) == 0 {
            return Err("無法存取 Windows 剪貼簿".to_string());
        }

        let result = (|| -> Result<Vec<u8>, String> {
            // 1. Prefer PNG clipboard format (preserves transparency)
            let png_name: Vec<u16> = "PNG".encode_utf16().chain(std::iter::once(0)).collect();
            let cf_png = RegisterClipboardFormatW(png_name.as_ptr());
            if cf_png != 0 && IsClipboardFormatAvailable(cf_png) != 0 {
                let h = GetClipboardData(cf_png);
                if !h.is_null() {
                    let sz = GlobalSize(h);
                    let ptr = GlobalLock(h) as *const u8;
                    if !ptr.is_null() && sz > 0 {
                        let slice = std::slice::from_raw_parts(ptr, sz);
                        let copy = slice.to_vec();
                        GlobalUnlock(h);
                        return Ok(copy);
                    }
                    if !ptr.is_null() {
                        GlobalUnlock(h);
                    }
                }
            }

            // 2. Fallback to standard CF_DIB (Snipping Tool, PrtScn, Paint, etc.)
            if IsClipboardFormatAvailable(CF_DIB) != 0 {
                let h = GetClipboardData(CF_DIB);
                if !h.is_null() {
                    let sz = GlobalSize(h);
                    let ptr = GlobalLock(h) as *const u8;
                    if !ptr.is_null() && sz >= 40 {
                        let dib = std::slice::from_raw_parts(ptr, sz).to_vec();
                        GlobalUnlock(h);

                        // Prepend 14-byte BITMAPFILEHEADER so `image` can load it as BMP
                        let header_size =
                            u32::from_le_bytes([dib[0], dib[1], dib[2], dib[3]]);
                        let bit_count = u16::from_le_bytes([dib[14], dib[15]]);
                        let compression =
                            u32::from_le_bytes([dib[16], dib[17], dib[18], dib[19]]);
                        let clr_used =
                            u32::from_le_bytes([dib[32], dib[33], dib[34], dib[35]]);

                        let palette_bytes = if clr_used > 0 {
                            clr_used * 4
                        } else if bit_count <= 8 {
                            (1u32 << bit_count) * 4
                        } else if compression == 3 && header_size == 40 {
                            12 // BI_BITFIELDS 3 DWORD masks
                        } else {
                            0
                        };

                        let pixel_offset = 14u32 + header_size + palette_bytes;
                        let total_size = 14u32 + dib.len() as u32;
                        let mut bmp = Vec::with_capacity(total_size as usize);
                        bmp.extend_from_slice(b"BM");
                        bmp.extend_from_slice(&total_size.to_le_bytes());
                        bmp.extend_from_slice(&0u32.to_le_bytes());
                        bmp.extend_from_slice(&pixel_offset.to_le_bytes());
                        bmp.extend_from_slice(&dib);
                        return Ok(bmp);
                    }
                    if !ptr.is_null() {
                        GlobalUnlock(h);
                    }
                }
            }

            Err("剪貼簿目前沒有圖片（請先截圖或複製圖片）".to_string())
        })();

        CloseClipboard();
        result
    }
}

#[cfg(not(windows))]
pub fn read_clipboard_image_bytes() -> Result<Vec<u8>, String> {
    Err("剪貼簿讀圖僅支援 Windows".to_string())
}

pub fn convert_sources(
    sources: Vec<(String, Vec<u8>)>,
    output_dir: &Path,
    options: &ConvertOptions,
) -> Result<ConvertBatchResult, String> {
    let target_fmt = normalize_target_format(&options.target_format)?;
    let mut items = Vec::new();
    let mut errors = Vec::new();

    // Special case: multiple images merged into a single PDF
    let all_non_pdf = !sources.is_empty()
        && sources.iter().all(|(name, bytes)| !is_pdf_input(name, bytes));

    if target_fmt == "pdf" && options.merge_pdf && sources.len() > 1 && all_non_pdf {
        let mut decoded_imgs = Vec::new();
        let mut total_in = 0u64;
        let first_stem = Path::new(&sources[0].0)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("merged")
            .to_string();

        for (name, bytes) in &sources {
            total_in += bytes.len() as u64;
            match decode_any_image(bytes) {
                Ok(img) => decoded_imgs.push(maybe_resize(img, options.max_width)),
                Err(e) => errors.push(format!("{name}: {e}")),
            }
        }

        if !decoded_imgs.is_empty() {
            let pdf_bytes = write_images_to_pdf(&decoded_imgs, options.quality, &options.bg_fill)?;
            let out_path = unique_output_path(
                output_dir,
                &format!("{first_stem}_merged"),
                "pdf",
            );
            fs::write(&out_path, &pdf_bytes)
                .map_err(|e| format!("寫入合併 PDF 失敗: {e}"))?;
            let out_name = out_path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("merged.pdf")
                .to_string();
            items.push(ConvertedFileRecord {
                source_name: format!("{} 張圖片合併", decoded_imgs.len()),
                output_path: out_path.to_string_lossy().to_string(),
                output_name: out_name,
                input_bytes: total_in,
                output_bytes: pdf_bytes.len() as u64,
                pages: Some(decoded_imgs.len() as u32),
            });
        }

        return Ok(ConvertBatchResult {
            output_dir: output_dir.to_string_lossy().to_string(),
            items,
            errors,
        });
    }

    for (name, bytes) in sources {
        let input_len = bytes.len() as u64;
        let stem = Path::new(&name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("file")
            .to_string();

        if is_pdf_input(&name, &bytes) {
            if target_fmt == "pdf" {
                errors.push(format!("{name}: 檔案已經是 PDF 格式"));
                continue;
            }
            match render_pdf_bytes_to_images(&bytes, options.pdf_scale) {
                Ok(pages) => {
                    let page_count = pages.len() as u32;
                    let target_folder = if page_count > 1 {
                        let sub = unique_output_subdir(output_dir, &format!("{stem}_pages"));
                        if let Err(e) = fs::create_dir_all(&sub) {
                            errors.push(format!("{name}: 無法建立頁面資料夾 ({e})"));
                            continue;
                        }
                        sub
                    } else {
                        output_dir.to_path_buf()
                    };

                    let mut total_out = 0u64;
                    let mut first_out_path = target_folder.clone();
                    for (idx, page_img) in pages.into_iter().enumerate() {
                        match encode_image(page_img, target_fmt, options) {
                            Ok(encoded) => {
                                let p_stem = if page_count > 1 {
                                    format!("page_{:02}", idx + 1)
                                } else {
                                    stem.clone()
                                };
                                let out_path = unique_output_path(&target_folder, &p_stem, target_fmt);
                                if let Err(e) = fs::write(&out_path, &encoded) {
                                    errors.push(format!("{name} 第 {} 頁寫入失敗: {e}", idx + 1));
                                } else {
                                    total_out += encoded.len() as u64;
                                    if idx == 0 && page_count == 1 {
                                        first_out_path = out_path;
                                    }
                                }
                            }
                            Err(e) => errors.push(format!("{name} 第 {} 頁編碼失敗: {e}", idx + 1)),
                        }
                    }

                    let out_name = first_out_path
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or(&stem)
                        .to_string();
                    items.push(ConvertedFileRecord {
                        source_name: name,
                        output_path: first_out_path.to_string_lossy().to_string(),
                        output_name: if page_count > 1 {
                            format!("{out_name}/ ({page_count} 頁)")
                        } else {
                            out_name
                        },
                        input_bytes: input_len,
                        output_bytes: total_out,
                        pages: Some(page_count),
                    });
                }
                Err(e) => errors.push(format!("{name}: {e}")),
            }
        } else {
            match decode_any_image(&bytes) {
                Ok(img) => match encode_image(img, target_fmt, options) {
                    Ok(encoded) => {
                        let out_path = unique_output_path(output_dir, &stem, target_fmt);
                        if let Err(e) = fs::write(&out_path, &encoded) {
                            errors.push(format!("{name}: 寫入檔案失敗 ({e})"));
                        } else {
                            let out_name = out_path
                                .file_name()
                                .and_then(|s| s.to_str())
                                .unwrap_or(&name)
                                .to_string();
                            items.push(ConvertedFileRecord {
                                source_name: name,
                                output_path: out_path.to_string_lossy().to_string(),
                                output_name: out_name,
                                input_bytes: input_len,
                                output_bytes: encoded.len() as u64,
                                pages: None,
                            });
                        }
                    }
                    Err(e) => errors.push(format!("{name}: {e}")),
                },
                Err(e) => errors.push(format!("{name}: {e}")),
            }
        }
    }

    Ok(ConvertBatchResult {
        output_dir: output_dir.to_string_lossy().to_string(),
        items,
        errors,
    })
}

pub fn decode_dropped_inputs(
    dropped: Vec<DroppedFileInput>,
) -> Result<Vec<(String, Vec<u8>)>, String> {
    let mut out = Vec::with_capacity(dropped.len());
    for item in dropped {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(item.bytes_base64.trim())
            .map_err(|e| format!("解碼檔案 {} 失敗: {e}", item.name))?;
        out.push((item.name, bytes));
    }
    Ok(out)
}

pub fn read_path_inputs(paths: Vec<String>) -> Result<Vec<(String, Vec<u8>)>, String> {
    let mut out = Vec::with_capacity(paths.len());
    for p in paths {
        let path = Path::new(&p);
        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("file")
            .to_string();
        let bytes = fs::read(path).map_err(|e| format!("無法讀取檔案 {name}: {e}"))?;
        out.push((name, bytes));
    }
    Ok(out)
}
