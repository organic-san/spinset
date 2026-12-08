import { api } from "../api";
import type { DimmerSettings } from "../types";

interface DimmerPanelProps {
  dimmer: DimmerSettings;
  onChange: (next: DimmerSettings) => void;
}

export function DimmerPanel({ dimmer, onChange }: DimmerPanelProps) {
  const apply = (patch: Partial<DimmerSettings>) => {
    const next: DimmerSettings = { ...dimmer, ...patch };
    onChange(next);
    api.updateDimmer(next).catch(() => {});
  };

  return (
    <div className="flex items-center gap-2.5">
      <button
        type="button"
        onClick={() => apply({ enabled: !dimmer.enabled })}
        className={`relative inline-flex h-5.5 w-10 shrink-0 items-center rounded-full transition-colors ${
          dimmer.enabled ? "bg-[#eca968]" : "bg-white/15"
        }`}
        title={dimmer.enabled ? "關閉螢幕遮罩" : "開啟螢幕遮罩"}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
            dimmer.enabled ? "translate-x-5" : "translate-x-1"
          }`}
        />
      </button>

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
        className="papaya-slider h-1.5 flex-1 min-w-0 cursor-pointer appearance-none rounded-lg bg-white/15"
        title="調整遮罩濃度 (5%–85%)"
      />

      <span className="w-9 shrink-0 text-right font-mono text-xs font-semibold text-[#f2ba82]">
        {dimmer.opacityPercent}%
      </span>
    </div>
  );
}
