import { useState } from "react";
import { Check, Pipette } from "lucide-react";
import { api } from "../api";

interface ColorPickerPanelProps {
  recentColors: string[];
}

function hexToRgbTuple(hex: string): [number, number, number] | null {
  const clean = hex.replace(/^#/, "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
}

export function ColorPickerPanel({ recentColors }: ColorPickerPanelProps) {
  const [picking, setPicking] = useState(false);
  const [copiedInfo, setCopiedInfo] = useState<{
    hex: string;
    label: string;
  } | null>(null);

  const visibleColors = recentColors.slice(0, 6);

  const flashCopied = (hex: string, label: string, ms = 1500) => {
    setCopiedInfo({ hex, label });
    window.setTimeout(() => {
      setCopiedInfo((cur) => (cur?.label === label ? null : cur));
    }, ms);
  };

  const handlePick = async () => {
    setPicking(true);
    try {
      const hex = await api.pickScreenColor();
      if (hex) {
        flashCopied(hex, hex, 1600);
      }
    } finally {
      setPicking(false);
    }
  };

  const handleCopyHex = async (hex: string) => {
    try {
      await navigator.clipboard.writeText(hex);
      flashCopied(hex, hex);
    } catch {
      // ignore
    }
  };

  const handleCopyRgb = async (e: React.MouseEvent, hex: string) => {
    e.preventDefault();
    const rgb = hexToRgbTuple(hex);
    if (!rgb) return;
    const text = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
    try {
      await navigator.clipboard.writeText(text);
      flashCopied(hex, `${rgb[0]},${rgb[1]},${rgb[2]}`);
    } catch {
      // ignore
    }
  };

  return (
    <div className="flex items-center justify-between gap-2">
      <button
        onClick={handlePick}
        disabled={picking}
        className="flex shrink-0 items-center gap-1.5 rounded-xl bg-[#eca968] px-3 py-1.5 text-xs font-semibold text-[#1c1917] shadow-sm hover:bg-[#f2ba82] disabled:opacity-50 transition"
        title="擷取螢幕原始像素色碼（自動避開遮罩）"
      >
        {copiedInfo ? (
          <>
            <Check className="h-3.5 w-3.5" />
            <span className="font-mono">{copiedInfo.label}</span>
          </>
        ) : (
          <>
            <Pipette className="h-3.5 w-3.5" />
            <span>{picking ? "取色中..." : "取色"}</span>
          </>
        )}
      </button>

      <div className="flex flex-1 items-center justify-end gap-1.5 min-w-0">
        {visibleColors.length === 0 ? (
          <span className="truncate text-[11px] text-zinc-500">
            尚無歷史色碼
          </span>
        ) : (
          visibleColors.map((hex) => {
            const rgb = hexToRgbTuple(hex);
            const tip = rgb
              ? `左鍵複製 ${hex} · 右鍵複製 rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
              : `點擊複製 ${hex}`;
            return (
              <button
                key={hex}
                onClick={() => handleCopyHex(hex)}
                onContextMenu={(e) => handleCopyRgb(e, hex)}
                title={tip}
                className={`h-6 w-6 shrink-0 rounded-full border transition hover:scale-110 ${
                  copiedInfo?.hex === hex
                    ? "border-[#eca968] ring-2 ring-[#eca968]/50 scale-110"
                    : "border-white/25 hover:border-white/60"
                }`}
                style={{ backgroundColor: hex }}
              />
            );
          })
        )}
      </div>
    </div>
  );
}
