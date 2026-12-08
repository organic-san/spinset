import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { BellRing, Clock } from "lucide-react";
import { api } from "../api";
import type { TimerSnapshot } from "../types";

export function TimerAlertView() {
  const [timer, setTimer] = useState<TimerSnapshot>({
    running: false,
    ringing: true,
    label: "",
    remainingSeconds: 0,
    totalSeconds: 0,
  });

  useEffect(() => {
    let active = true;
    api
      .getTimerState()
      .then((snap) => {
        if (active) setTimer(snap);
      })
      .catch(() => {});

    const unlistenTick = listen<TimerSnapshot>("timer-tick", (event) => {
      setTimer(event.payload);
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter") {
        api.dismissTimerAlarm().catch(() => {});
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      active = false;
      unlistenTick.then((fn) => fn());
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const titleText = timer.label
    ? `「${timer.label}」時間到了！`
    : "倒數計時時間到了！";

  return (
    <div className="flex h-screen w-screen items-center justify-center bg-transparent p-3 select-none">
      <div className="alarm-banner-glow flex w-full items-center gap-3.5 rounded-[22px] bg-[#222327] px-4 py-3.5 text-zinc-100">
        {/* Animated Bell Icon */}
        <div
          data-tauri-drag-region
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#eca968]/20 border border-[#eca968]/50 text-[#eca968]"
        >
          <BellRing className="h-6 w-6 animate-bell-shake pointer-events-none" />
        </div>

        {/* Text Info */}
        <div className="min-w-0 flex-1" data-tauri-drag-region>
          <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-[#f2ba82] pointer-events-none">
            <Clock className="h-3 w-3" />
            <span>Spinset 計時結束</span>
            <span className="rounded-md bg-[#eca968]/20 px-1.5 py-0.5 font-mono text-[10px] text-[#f5cca2]">
              00:00
            </span>
          </div>
          <div
            className="mt-0.5 truncate text-[15px] font-bold text-white pointer-events-none"
            title={titleText}
          >
            {titleText}
          </div>
        </div>

        {/* Action Buttons */}
        <div
          className="flex shrink-0 items-center gap-1.5"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => api.snoozeTimer(300).catch(() => {})}
            className="cursor-pointer rounded-xl border border-white/[0.14] bg-white/[0.08] px-3 py-2 text-xs font-semibold text-zinc-200 hover:bg-white/[0.15] hover:text-white transition"
            title="延後 5 分鐘後再提醒"
          >
            +5分
          </button>
          <button
            type="button"
            onClick={() => api.dismissTimerAlarm().catch(() => {})}
            className="cursor-pointer rounded-xl bg-[#eca968] px-4 py-2 text-xs font-bold text-[#1c1917] hover:bg-[#f2ba82] transition shadow-sm"
          >
            知道了
          </button>
        </div>
      </div>
    </div>
  );
}
