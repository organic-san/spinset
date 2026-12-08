import { ArrowUpToLine, CameraOff, Power, ShieldCheck } from "lucide-react";
import { api } from "../api";
import type { DimmerSettings } from "../types";

interface DimmerPanelProps {
  dimmer: DimmerSettings;
  onChange: (next: DimmerSettings) => void;
}

const PRESETS = [20, 30, 40, 50];

export function DimmerPanel({ dimmer, onChange }: DimmerPanelProps) {
  const apply = (patch: Partial<DimmerSettings>) => {
    const next: DimmerSettings = { ...dimmer, ...patch };
    onChange(next);
    api.updateDimmer(next).catch(() => {});
  };

  return (
    <div className="space-y-2.5">
      {/* Power Toggle + Percentage + Re-raise button */}
      <div className="flex items-center justify-between gap-2">
        <button
          onClick={() => apply({ enabled: !dimmer.enabled })}
          className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
            dimmer.enabled
              ? "bg-indigo-600 text-white shadow-sm hover:bg-indigo-500"
              : "border border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800"
          }`}
        >
          <Power className="h-3.5 w-3.5" />
          <span>{dimmer.enabled ? "遮罩已開啟" : "遮罩已關閉"}</span>
        </button>

        <div className="flex items-center gap-1.5">
          <span className="font-mono text-sm font-bold text-indigo-300 w-9 text-right">
            {dimmer.opacityPercent}%
          </span>
          <button
            onClick={() => api.raiseDimmerNow()}
            disabled={!dimmer.enabled}
            className="flex items-center gap-1 rounded-lg border border-zinc-700/80 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800 disabled:opacity-35 transition"
            title="強制重新將遮罩移到所有視窗最前面（例如小畫家等強制置頂軟體蓋住時）"
          >
            <ArrowUpToLine className="h-3 w-3 text-indigo-400" />
            置頂
          </button>
        </div>
      </div>

      {/* Opacity Slider (capped at 85% for safety) */}
      <div className="space-y-1.5">
        <input
          type="range"
          min={5}
          max={85}
          step={1}
          value={dimmer.opacityPercent}
          onChange={(e) =>
            apply({
              opacityPercent: Number(e.target.value),
              enabled: true,
            })
          }
          className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-indigo-500"
        />
        <div className="flex items-center justify-between gap-1">
          {PRESETS.map((p) => (
            <button
              key={p}
              onClick={() => apply({ opacityPercent: p, enabled: true })}
              className={`flex-1 rounded-md py-0.5 font-mono text-[10px] transition ${
                dimmer.enabled && dimmer.opacityPercent === p
                  ? "bg-indigo-500/25 text-indigo-200 border border-indigo-500/40"
                  : "bg-zinc-900 text-zinc-400 border border-zinc-800 hover:text-zinc-200"
              }`}
            >
              {p}%
            </button>
          ))}
        </div>
      </div>

      {/* Behavior Flags */}
      <div className="flex items-center justify-between gap-2 border-t border-zinc-800/80 pt-2 text-[11px] text-zinc-300">
        <label
          className="flex items-center gap-1.5 cursor-pointer"
          title="透過 Windows WDA_EXCLUDEFROMCAPTURE，截圖工具與螢幕錄影會自動忽略遮罩"
        >
          <input
            type="checkbox"
            checked={dimmer.excludeFromCapture}
            onChange={(e) => apply({ excludeFromCapture: e.target.checked })}
          />
          <CameraOff className="h-3 w-3 text-zinc-400" />
          <span>截圖時隱藏</span>
        </label>

        <label
          className="flex items-center gap-1.5 cursor-pointer"
          title="每 2 秒自動維持最上層，防止其他置頂視窗蓋過遮罩"
        >
          <input
            type="checkbox"
            checked={dimmer.keepOnTop}
            onChange={(e) => apply({ keepOnTop: e.target.checked })}
          />
          <ShieldCheck className="h-3 w-3 text-zinc-400" />
          <span>自動置頂</span>
        </label>
      </div>
    </div>
  );
}
