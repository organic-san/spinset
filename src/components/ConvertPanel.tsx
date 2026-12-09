import { useEffect, useState } from "react";
import {
  CheckCircle2,
  ClipboardPaste,
  FileUp,
  FolderOpen,
  Loader2,
  Pin,
  RotateCcw,
  Upload,
  X,
} from "lucide-react";
import { api } from "../api";
import type {
  AppData,
  ConvertBatchResult,
  ConvertFormat,
  ConvertOptions,
  DroppedFileInput,
} from "../types";

const QUICK_FORMATS: { id: ConvertFormat; label: string }[] = [
  { id: "png", label: "PNG" },
  { id: "jpg", label: "JPG" },
  { id: "webp", label: "WebP" },
  { id: "ico", label: "ICO" },
  { id: "pdf", label: "PDF" },
];

const ALL_FORMATS: { id: ConvertFormat; label: string }[] = [
  { id: "png", label: "PNG" },
  { id: "jpg", label: "JPG" },
  { id: "webp", label: "WebP" },
  { id: "ico", label: "ICO" },
  { id: "bmp", label: "BMP" },
  { id: "pdf", label: "PDF" },
];

export const DEFAULT_CONVERT_OPTIONS: ConvertOptions = {
  targetFormat: "webp",
  quality: 88,
  maxWidth: null,
  bgFill: "white",
  mergePdf: true,
  pdfScale: 2.0,
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const chunk = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function svgFileToPngBase64(file: File): Promise<string> {
  const text = await file.text();
  const blob = new Blob([text], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("SVG 載入失敗"));
      el.src = url;
    });
    const w = Math.max(1, img.naturalWidth || 1024);
    const h = Math.max(1, img.naturalHeight || 1024);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("無法初始化 Canvas");
    ctx.drawImage(img, 0, 0, w, h);
    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png")
    );
    if (!pngBlob) throw new Error("SVG 點陣化失敗");
    return arrayBufferToBase64(await pngBlob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function filesToDroppedInputs(files: FileList | File[]): Promise<DroppedFileInput[]> {
  const arr = Array.from(files);
  const out: DroppedFileInput[] = [];
  for (const f of arr) {
    if (f.name.toLowerCase().endsWith(".svg") || f.type === "image/svg+xml") {
      const b64 = await svgFileToPngBase64(f);
      const renamed = f.name.replace(/\.svg$/i, ".png");
      out.push({ name: renamed, bytesBase64: b64 });
    } else {
      const b64 = arrayBufferToBase64(await f.arrayBuffer());
      out.push({ name: f.name, bytesBase64: b64 });
    }
  }
  return out;
}

interface ConvertPanelProps {
  options: ConvertOptions;
  onChangeOptions: (next: ConvertOptions) => void;
}

export function ConvertPanel({ options, onChangeOptions }: ConvertPanelProps) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{
    text: string;
    isError?: boolean;
    clickable?: boolean;
  } | null>(null);

  const showNotice = (
    text: string,
    isError = false,
    clickable = false,
    ms = 4500
  ) => {
    setNotice({ text, isError, clickable });
    window.setTimeout(() => {
      setNotice((cur) => (cur?.text === text ? null : cur));
    }, ms);
  };

  const summarizeBatch = (res: ConvertBatchResult) => {
    if (res.items.length > 0) {
      const totalIn = res.items.reduce((a, b) => a + b.inputBytes, 0);
      const totalOut = res.items.reduce((a, b) => a + b.outputBytes, 0);
      const warn = res.errors.length > 0 ? `（${res.errors.length} 筆略過）` : "";
      showNotice(
        `已轉存 ${res.items.length} 項（${formatBytes(totalIn)} → ${formatBytes(totalOut)}）${warn}`,
        false,
        true
      );
    } else if (res.errors.length > 0) {
      showNotice(res.errors[0], true, false, 5000);
    }
  };

  const handlePickFiles = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await api.pickAndConvertFiles(options, true);
      if (res) summarizeBatch(res);
    } catch (e) {
      showNotice(String(e), true, false, 5000);
    } finally {
      setBusy(false);
    }
  };

  const handleClipboard = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await api.convertClipboardImage(options);
      summarizeBatch(res);
    } catch (e) {
      showNotice(String(e), true, false, 4500);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      {/* Row 1: Target Format Selector */}
      <div className="grid grid-cols-5 gap-1">
        {QUICK_FORMATS.map((f) => {
          const active = options.targetFormat === f.id;
          return (
            <button
              key={f.id}
              onClick={() =>
                onChangeOptions({ ...options, targetFormat: f.id })
              }
              className={`h-7 rounded-xl font-mono text-[11px] font-semibold transition ${
                active
                  ? "bg-[#eca968]/20 border border-[#eca968]/55 text-[#f5cca2]"
                  : "bg-white/[0.05] border border-white/[0.07] text-zinc-300 hover:bg-white/[0.1] hover:text-white"
              }`}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      {/* Row 2: Pick Files + Clipboard Paste */}
      <div className="flex items-center gap-1.5">
        <button
          onClick={handlePickFiles}
          disabled={busy}
          className="flex flex-1 h-8 items-center justify-center gap-1.5 rounded-xl bg-[#eca968] px-3 text-xs font-semibold text-[#1c1917] shadow-sm hover:bg-[#f2ba82] disabled:opacity-50 transition"
          title="選擇一張或多張圖片／PDF，轉換後存到輸出資料夾"
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <FileUp className="h-3.5 w-3.5" />
          )}
          <span>{busy ? "轉換中..." : "選擇圖片 / PDF"}</span>
        </button>

        <button
          onClick={handleClipboard}
          disabled={busy}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.06] px-2.5 text-xs font-medium text-zinc-200 hover:bg-white/[0.12] hover:text-white disabled:opacity-50 transition"
          title="直接將剪貼簿中的圖片轉存為選定格式"
        >
          <ClipboardPaste className="h-3.5 w-3.5 text-[#eca968]" />
          <span>貼上</span>
        </button>
      </div>

      {/* Transient feedback */}
      {notice && (
        <button
          type="button"
          onClick={() => {
            if (notice.clickable) api.openConvertOutputDir().catch(() => {});
          }}
          className={`flex w-full items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-left text-[11px] transition ${
            notice.isError
              ? "border-rose-400/35 bg-rose-500/15 text-rose-200 cursor-default"
              : "border-emerald-400/35 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
          }`}
          title={notice.clickable ? "點擊開啟輸出資料夾" : undefined}
        >
          {!notice.isError && (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          )}
          <span className="truncate flex-1">{notice.text}</span>
          {notice.clickable && (
            <FolderOpen className="h-3.5 w-3.5 shrink-0 opacity-80" />
          )}
        </button>
      )}
    </div>
  );
}

interface ConvertModalProps {
  options: ConvertOptions;
  customOutputDir: string;
  onChangeOptions: (next: ConvertOptions) => void;
  onDataUpdated: (next: AppData) => void;
  onClose: () => void;
}

export function ConvertModal({
  options,
  customOutputDir,
  onChangeOptions,
  onDataUpdated,
  onClose,
}: ConvertModalProps) {
  const [effectiveDir, setEffectiveDir] = useState("");
  const [busy, setBusy] = useState(false);
  const [draggingOver, setDraggingOver] = useState(false);
  const [customWidthText, setCustomWidthText] = useState(
    options.maxWidth ? String(options.maxWidth) : ""
  );
  const [lastResult, setLastResult] = useState<ConvertBatchResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Pin Spinset while modal is open so user can drag files directly from Windows Explorer without hideOnBlur!
  useEffect(() => {
    api.setPinned(true).catch(() => {});
    return () => {
      api.setPinned(false).catch(() => {});
    };
  }, []);

  useEffect(() => {
    api.getConvertOutputDir().then(setEffectiveDir).catch(() => {});
  }, [customOutputDir]);

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDraggingOver(false);
    if (busy) return;
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;

    setBusy(true);
    setErrorMsg(null);
    try {
      const inputs = await filesToDroppedInputs(files);
      const res = await api.convertDroppedFiles(inputs, options);
      setLastResult(res);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handlePickFiles = async () => {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await api.pickAndConvertFiles(options);
      if (res) setLastResult(res);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleClipboard = async () => {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await api.convertClipboardImage(options);
      setLastResult(res);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handlePickDir = async () => {
    try {
      const updated = await api.pickConvertOutputDir();
      if (updated) {
        onDataUpdated(updated);
      }
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleResetDir = async () => {
    try {
      const appData = await api.getAppData();
      const updated = await api.saveSettings({
        ...appData.settings,
        convertOutputDir: "",
      });
      onDataUpdated(updated);
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleOpenOutputDir = () => {
    onClose();
    api.openConvertOutputDir().catch(() => {});
  };

  const widthPresets: { label: string; value: number | null }[] = [
    { label: "原尺寸", value: null },
    { label: "1920px", value: 1920 },
    { label: "1280px", value: 1280 },
    { label: "800px", value: 800 },
  ];

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[998] flex items-center justify-center bg-black/25 p-6"
    >
      <div className="apple-card flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-[24px]">
        {/* Header */}
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/[0.1] bg-white/[0.03] px-5">
          <div className="flex items-center gap-2.5">
            <span className="text-sm font-semibold text-zinc-100">
              圖片 / PDF 格式轉換
            </span>
            <span className="inline-flex items-center gap-1 rounded-lg border border-[#eca968]/35 bg-[#eca968]/15 px-2 py-0.5 text-[11px] font-medium text-[#f5cca2]">
              <Pin className="h-3 w-3" />
              拖曳模式已鎖定
            </span>
          </div>
          <button
            onClick={onClose}
            className="rounded-xl p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 custom-scroll text-[13px]">
          {/* Format + Parameters */}
          <div className="rounded-2xl border border-white/[0.09] bg-white/[0.04] p-4 space-y-3.5">
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-zinc-300">目標輸出格式</span>
              <div className="grid grid-cols-6 gap-1.5">
                {ALL_FORMATS.map((f) => {
                  const active = options.targetFormat === f.id;
                  return (
                    <button
                      key={f.id}
                      onClick={() =>
                        onChangeOptions({ ...options, targetFormat: f.id })
                      }
                      className={`h-8 rounded-xl font-mono text-xs font-semibold transition ${
                        active
                          ? "bg-[#eca968] text-[#1c1917] shadow-sm"
                          : "bg-white/[0.05] border border-white/[0.08] text-zinc-200 hover:bg-white/[0.1]"
                      }`}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
              {/* Quality slider (JPG / PDF) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-zinc-300">JPG / PDF 壓縮品質</span>
                  <span className="font-mono font-semibold text-[#f2ba82]">
                    {options.quality}%
                  </span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={100}
                  step={1}
                  value={options.quality}
                  onChange={(e) =>
                    onChangeOptions({
                      ...options,
                      quality: Number(e.target.value),
                    })
                  }
                  className="papaya-slider h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-white/15"
                />
              </div>

              {/* PDF render scale */}
              <div className="space-y-1.5">
                <span className="text-xs text-zinc-300">PDF 轉圖片解析度倍率</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {[1.5, 2.0, 3.0].map((s) => (
                    <button
                      key={s}
                      onClick={() => onChangeOptions({ ...options, pdfScale: s })}
                      className={`h-7 rounded-xl font-mono text-xs transition ${
                        options.pdfScale === s
                          ? "bg-white/[0.15] border border-[#eca968]/50 text-[#f5cca2] font-semibold"
                          : "bg-white/[0.04] border border-white/[0.08] text-zinc-300 hover:bg-white/[0.09]"
                      }`}
                    >
                      {s}x
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Max width resize */}
            <div className="space-y-1.5">
              <span className="text-xs text-zinc-300">最大寬度限制（等比縮小）</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {widthPresets.map((p) => {
                  const active = options.maxWidth === p.value;
                  return (
                    <button
                      key={p.label}
                      onClick={() => {
                        setCustomWidthText(p.value ? String(p.value) : "");
                        onChangeOptions({ ...options, maxWidth: p.value });
                      }}
                      className={`h-7 rounded-xl px-2.5 text-xs transition ${
                        p.value !== null ? "font-mono" : ""
                      } ${
                        active
                          ? "bg-white/[0.15] border border-[#eca968]/50 text-[#f5cca2] font-semibold"
                          : "bg-white/[0.04] border border-white/[0.08] text-zinc-300 hover:bg-white/[0.09]"
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
                <input
                  type="number"
                  min={64}
                  max={8192}
                  value={customWidthText}
                  onChange={(e) => {
                    setCustomWidthText(e.target.value);
                    const n = Number(e.target.value);
                    onChangeOptions({
                      ...options,
                      maxWidth: n >= 64 ? Math.round(n) : null,
                    });
                  }}
                  placeholder="自訂 px"
                  className="h-7 w-24 rounded-xl border border-white/[0.1] bg-white/[0.04] px-2.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-[#eca968]"
                />
              </div>
            </div>

            {/* Background fill + Merge PDF */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-3 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-zinc-300">透明背景補色：</span>
                {(
                  [
                    ["white", "白底"],
                    ["black", "黑底"],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    onClick={() => onChangeOptions({ ...options, bgFill: val })}
                    className={`rounded-lg px-2.5 py-1 transition ${
                      options.bgFill === val
                        ? "bg-white/[0.15] border border-[#eca968]/50 text-[#f5cca2]"
                        : "bg-white/[0.04] border border-white/[0.08] text-zinc-300"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <label className="flex items-center gap-2 cursor-pointer text-zinc-200">
                <input
                  type="checkbox"
                  checked={options.mergePdf}
                  onChange={(e) =>
                    onChangeOptions({ ...options, mergePdf: e.target.checked })
                  }
                />
                <span>多張圖片轉 PDF 時合併為單一檔案</span>
              </label>
            </div>
          </div>

          {/* Drag & Drop Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDraggingOver(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              setDraggingOver(false);
            }}
            onDrop={handleDrop}
            className={`flex flex-col items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed p-5 text-center transition ${
              draggingOver
                ? "border-[#eca968] bg-[#eca968]/15"
                : "border-white/[0.14] bg-white/[0.03] hover:border-white/[0.24]"
            }`}
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#eca968]/15 text-[#eca968]">
              {busy ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <Upload className="h-5 w-5" />
              )}
            </div>
            <div>
              <div className="font-semibold text-zinc-100">
                {busy
                  ? "正在轉換中，請稍候..."
                  : "直接從檔案總管拖曳圖片或 PDF 到這裡"}
              </div>
              <div className="mt-0.5 text-xs text-zinc-400">
                支援 PNG、JPG、WebP、BMP、GIF、ICO、TIFF、SVG、HEIC 與 PDF 批次轉換
              </div>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                onClick={handlePickFiles}
                disabled={busy}
                className="flex items-center gap-1.5 rounded-xl bg-[#eca968] px-3.5 py-1.5 text-xs font-semibold text-[#1c1917] hover:bg-[#f2ba82] disabled:opacity-50 transition"
              >
                <FileUp className="h-3.5 w-3.5" />
                選擇檔案...
              </button>
              <button
                onClick={handleClipboard}
                disabled={busy}
                className="flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/[0.12] disabled:opacity-50 transition"
              >
                <ClipboardPaste className="h-3.5 w-3.5 text-[#eca968]" />
                貼上剪貼簿圖片
              </button>
            </div>
          </div>

          {/* Output Directory Bar */}
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-white/[0.09] bg-white/[0.04] px-3.5 py-2.5 text-xs">
            <div className="min-w-0 flex-1">
              <div className="text-[11px] text-zinc-400">
                輸出位置{customOutputDir ? "（自訂）" : "（預設：下載資料夾）"}
              </div>
              <div
                className="truncate font-mono text-zinc-200"
                title={effectiveDir}
              >
                {effectiveDir || "讀取中..."}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                onClick={handlePickDir}
                className="rounded-xl border border-white/[0.1] bg-white/[0.06] px-2.5 py-1.5 text-zinc-200 hover:bg-white/[0.12] transition"
              >
                變更路徑
              </button>
              {customOutputDir && (
                <button
                  onClick={handleResetDir}
                  className="rounded-xl p-1.5 text-zinc-400 hover:bg-white/[0.1] hover:text-zinc-100"
                  title="恢復預設下載資料夾"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                onClick={handleOpenOutputDir}
                className="flex items-center gap-1 rounded-xl bg-white/[0.1] px-2.5 py-1.5 text-zinc-100 hover:bg-white/[0.16] transition"
              >
                <FolderOpen className="h-3.5 w-3.5 text-[#eca968]" />
                開啟
              </button>
            </div>
          </div>

          {/* Errors */}
          {errorMsg && (
            <div className="rounded-xl border border-rose-400/35 bg-rose-500/15 px-3.5 py-2 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {/* Conversion Results */}
          {lastResult && (
            <div className="rounded-2xl border border-white/[0.09] bg-white/[0.04] p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-emerald-300">
                  本次轉換完成（{lastResult.items.length} 項）
                </span>
                <button
                  onClick={handleOpenOutputDir}
                  className="flex items-center gap-1 text-[#eca968] hover:text-[#f2ba82]"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  開啟輸出資料夾
                </button>
              </div>

              {lastResult.items.length > 0 && (
                <div className="space-y-1.5 max-h-36 overflow-y-auto custom-scroll">
                  {lastResult.items.map((item, idx) => (
                    <div
                      key={`${item.outputPath}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.04] px-3 py-1.5 text-xs"
                    >
                      <span
                        className="truncate text-zinc-100"
                        title={item.outputPath}
                      >
                        {item.outputName}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-zinc-400">
                        {formatBytes(item.inputBytes)} →{" "}
                        <span className="text-[#f2ba82]">
                          {formatBytes(item.outputBytes)}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {lastResult.errors.length > 0 && (
                <div className="space-y-1 pt-1">
                  {lastResult.errors.map((err, i) => (
                    <div key={i} className="text-[11px] text-rose-300">
                      • {err}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
