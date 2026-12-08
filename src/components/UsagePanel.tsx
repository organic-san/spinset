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

  const r = 16;
  const circ = 2 * Math.PI * r;
  const fillRatio = displayPct !== null ? displayPct / 100 : 0;
  const dashOffset = circ * (1 - fillRatio);

  let stroke = "#52525b";
  let textColor = "text-zinc-400";
  if (usedPct !== null) {
    if (usedPct >= 85) {
      stroke = "#ec7a88";
      textColor = "text-rose-200";
    } else if (usedPct >= 60) {
      stroke = "#eca968";
      textColor = "text-[#f5cca2]";
    } else {
      stroke = "#52d196";
      textColor = "text-emerald-200";
    }
  }

  return (
    <div className="flex flex-col items-center w-14 shrink-0" title={tooltip}>
      <div className="relative flex h-11 w-11 items-center justify-center">
        <svg className="h-11 w-11 -rotate-90" viewBox="0 0 40 40">
          <circle
            cx="20"
            cy="20"
            r={r}
            fill="none"
            stroke="rgba(255,255,255,0.1)"
            strokeWidth="3.5"
          />
          {displayPct !== null && (
            <circle
              cx="20"
              cy="20"
              r={r}
              fill="none"
              stroke={stroke}
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeDasharray={circ}
              strokeDashoffset={dashOffset}
              className="transition-all duration-500"
            />
          )}
        </svg>
        <span
          className={`absolute font-mono text-[10.5px] font-bold leading-none ${textColor}`}
        >
          {displayPct !== null ? `${displayPct}%` : "—"}
        </span>
      </div>
      <span className="mt-0.5 max-w-[56px] truncate font-mono text-[10.5px] leading-tight text-zinc-300">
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
          className="rounded-xl bg-[#eca968] px-3 py-1.5 text-xs font-semibold text-[#1c1917] hover:bg-[#f2ba82]"
        >
          + 啟用或新增帳號
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 px-3 text-[10.5px] font-medium uppercase tracking-wider text-zinc-400">
        <span className="flex-1" />
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="w-14 text-center">5H</span>
          <span className="w-14 text-center">7D</span>
          <span className="w-7 shrink-0" />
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
            className="flex items-center justify-between gap-2 rounded-2xl border border-white/[0.08] bg-white/[0.04] px-3 py-2 hover:border-white/[0.16] hover:bg-white/[0.06] transition"
          >
            <button
              onClick={() => api.refreshAccountNow(acc.id)}
              disabled={isFetching}
              title={`點擊立即更新 ${acc.label} (${PROVIDER_META[acc.provider].name}) · ${formatRelativeAge(acc.usage.lastUpdatedAt, nowMs)}`}
              className="flex min-w-0 flex-1 flex-col items-start text-left group"
            >
              <div className="flex w-full items-center gap-2">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: acc.color }}
                />
                <span className="truncate text-[13.5px] font-semibold text-zinc-100 group-hover:text-[#eca968] transition">
                  {acc.label}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-1 pl-4 text-[11px] text-zinc-400">
                {isFetching ? (
                  <span className="flex items-center gap-1 text-[#eca968]">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    更新中
                  </span>
                ) : hasWarn ? (
                  <span
                    className="flex items-center gap-1 text-[#eca968]"
                    title={acc.usage.statusMessage ?? ""}
                  >
                    <AlertTriangle className="h-3 w-3" />
                    {needsLogin ? "需登入" : "逾時"}
                  </span>
                ) : (
                  <span>{formatRelativeAge(acc.usage.lastUpdatedAt, nowMs)}</span>
                )}
              </div>
            </button>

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
                label="7d"
                tooltip={weekTip}
              />
              <button
                onClick={() => api.openAccountWebview(acc.id)}
                className={`flex h-7 w-7 items-center justify-center rounded-xl transition ${
                  needsLogin
                    ? "bg-[#eca968]/20 text-[#eca968] hover:bg-[#eca968]/30"
                    : "text-zinc-400 hover:bg-white/[0.1] hover:text-white"
                }`}
                title="開啟官網頁面（登入或直接檢視）"
              >
                <ExternalLink className="h-4 w-4" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
