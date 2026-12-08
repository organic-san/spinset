import { useEffect, useState } from "react";
import { AlertTriangle, ExternalLink, Loader2 } from "lucide-react";
import { api } from "../api";
import { PROVIDER_META, type AccountConfig } from "../types";
import { formatRelativeAge, formatShortCountdown } from "../utils/textStats";

interface UsagePanelProps {
  accounts: AccountConfig[];
  showRemaining: boolean;
  onOpenSettings: () => void;
}

function UsageRing({
  usedPct,
  showRemaining,
  countdown,
  label,
  tooltip,
}: {
  usedPct: number | null;
  showRemaining: boolean;
  countdown: string;
  label: string;
  tooltip: string;
}) {
  const displayPct =
    usedPct === null
      ? null
      : showRemaining
      ? Math.max(0, Math.min(100, Math.round(100 - usedPct)))
      : Math.max(0, Math.min(100, Math.round(usedPct)));

  const r = 14;
  const circ = 2 * Math.PI * r;
  const fillRatio = displayPct !== null ? displayPct / 100 : 0;
  const dashOffset = circ * (1 - fillRatio);

  // Color always reflects quota health (based on usedPct): green = plenty left, amber = medium, rose = nearly exhausted
  let stroke = "#3f3f46";
  let textColor = "text-zinc-500";
  if (usedPct !== null) {
    if (usedPct >= 85) {
      stroke = "#f43f5e";
      textColor = "text-rose-300";
    } else if (usedPct >= 60) {
      stroke = "#fbbf24";
      textColor = "text-amber-300";
    } else {
      stroke = "#34d399";
      textColor = "text-emerald-300";
    }
  }

  return (
    <div className="flex flex-col items-center w-11 shrink-0" title={tooltip}>
      <div className="relative flex h-9 w-9 items-center justify-center">
        <svg className="h-9 w-9 -rotate-90" viewBox="0 0 36 36">
          <circle
            cx="18"
            cy="18"
            r={r}
            fill="none"
            stroke="#27272a"
            strokeWidth="3.2"
          />
          {displayPct !== null && (
            <circle
              cx="18"
              cy="18"
              r={r}
              fill="none"
              stroke={stroke}
              strokeWidth="3.2"
              strokeLinecap="round"
              strokeDasharray={circ}
              strokeDashoffset={dashOffset}
              className="transition-all duration-500"
            />
          )}
        </svg>
        <span
          className={`absolute font-mono text-[9px] font-bold leading-none ${textColor}`}
        >
          {displayPct !== null ? `${displayPct}%` : "—"}
        </span>
      </div>
      <span className="mt-0.5 max-w-[46px] truncate font-mono text-[9px] leading-tight text-zinc-400">
        {countdown !== "—" ? countdown : label}
      </span>
    </div>
  );
}

export function UsagePanel({
  accounts,
  showRemaining,
  onOpenSettings,
}: UsagePanelProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const enabledAccounts = accounts.filter((a) => a.enabled);

  if (enabledAccounts.length === 0) {
    return (
      <div className="py-4 text-center">
        <button
          onClick={onOpenSettings}
          className="rounded-lg bg-zinc-800 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-zinc-700"
        >
          + 設定帳號
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      {/* Legend aligned pixel-for-pixel with the two rings inside each card */}
      <div className="flex items-center justify-between gap-2 px-2.5 text-[9px] uppercase tracking-wider text-zinc-500">
        <span className="flex-1" />
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="w-11 text-center">5H</span>
          <span className="w-11 text-center">7D</span>
          <span className="w-6 shrink-0" />
        </div>
      </div>

      {enabledAccounts.map((acc) => {
        const fiveCd = formatShortCountdown(
          acc.usage.fiveHour.resetsAt,
          acc.usage.fiveHour.resetText,
          nowMs
        );
        const weekCd = formatShortCountdown(
          acc.usage.weekly.resetsAt,
          acc.usage.weekly.resetText,
          nowMs
        );
        const fiveUsed = fiveCd.expired ? 0 : acc.usage.fiveHour.percent;
        const weekUsed = weekCd.expired ? 0 : acc.usage.weekly.percent;

        const isFetching =
          acc.usage.status === "fetching" || acc.usage.status === "queued";
        const needsLogin = acc.usage.status === "needs_login";
        const hasWarn =
          needsLogin ||
          acc.usage.status === "timeout" ||
          acc.usage.status === "error";

        const fiveTip =
          fiveUsed !== null
            ? `5 小時：已用 ${fiveUsed}% / 剩餘 ${Math.round((100 - fiveUsed) * 10) / 10}%${acc.usage.fiveHour.resetText ? ` (${acc.usage.fiveHour.resetText})` : ""}`
            : "5 小時：尚未擷取";
        const weekTip =
          weekUsed !== null
            ? `1 週：已用 ${weekUsed}% / 剩餘 ${Math.round((100 - weekUsed) * 10) / 10}%${acc.usage.weekly.resetText ? ` (${acc.usage.weekly.resetText})` : ""}`
            : "1 週：尚未擷取";

        return (
          <div
            key={acc.id}
            className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/75 bg-zinc-900/55 px-2.5 py-1.5 hover:border-zinc-700/80 transition"
          >
            {/* Account label (click to refresh single account) */}
            <button
              onClick={() => api.refreshAccountNow(acc.id)}
              disabled={isFetching}
              title={`點擊立即更新 ${acc.label} (${PROVIDER_META[acc.provider].name}) · ${formatRelativeAge(acc.usage.lastUpdatedAt, nowMs)}`}
              className="flex min-w-0 flex-1 flex-col items-start text-left group"
            >
              <div className="flex w-full items-center gap-1.5">
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: acc.color }}
                />
                <span className="truncate text-xs font-medium text-zinc-100 group-hover:text-indigo-200">
                  {acc.label}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-1 pl-3.5 text-[9px] text-zinc-500">
                {isFetching ? (
                  <span className="flex items-center gap-0.5 text-indigo-300">
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                    更新中
                  </span>
                ) : hasWarn ? (
                  <span
                    className="flex items-center gap-0.5 text-amber-300"
                    title={acc.usage.statusMessage ?? ""}
                  >
                    <AlertTriangle className="h-2.5 w-2.5" />
                    {needsLogin ? "需登入" : "逾時"}
                  </span>
                ) : (
                  <span>{formatRelativeAge(acc.usage.lastUpdatedAt, nowMs)}</span>
                )}
              </div>
            </button>

            {/* Circular Rings: 5h & 1w */}
            <div className="flex items-center gap-1.5 shrink-0">
              <UsageRing
                usedPct={fiveUsed}
                showRemaining={showRemaining}
                countdown={fiveCd.text}
                label="5h"
                tooltip={fiveTip}
              />
              <UsageRing
                usedPct={weekUsed}
                showRemaining={showRemaining}
                countdown={weekCd.text}
                label="1w"
                tooltip={weekTip}
              />
              <button
                onClick={() => api.openAccountWebview(acc.id)}
                className={`flex h-6 w-6 items-center justify-center rounded-md transition ${
                  needsLogin
                    ? "bg-amber-500/20 text-amber-300 hover:bg-amber-500/30"
                    : "text-zinc-500 hover:bg-zinc-800 hover:text-zinc-100"
                }`}
                title="開啟官網頁面（登入或直接檢視）"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
