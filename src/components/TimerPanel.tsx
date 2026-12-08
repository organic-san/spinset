import { useState } from "react";
import { BellOff, BellRing, Pause, Play, RotateCcw } from "lucide-react";
import { api } from "../api";
import type { TimerSnapshot } from "../types";

interface TimerPanelProps {
  timer: TimerSnapshot;
  onTimerUpdate: (next: TimerSnapshot) => void;
}

const PRESET_MINS = [1, 5, 15, 45];

export function formatMmSs(totalSec: number): string {
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function TimerPanel({ timer, onTimerUpdate }: TimerPanelProps) {
  const [customMins, setCustomMins] = useState("10");

  const startMinutes = async (mins: number) => {
    const secs = Math.max(1, Math.round(mins * 60));
    const snap = await api.startTimer(secs, `${mins} 分鐘`);
    onTimerUpdate(snap);
  };

  const toggleRun = async () => {
    if (timer.running) {
      const snap = await api.pauseTimer();
      onTimerUpdate(snap);
    } else if (timer.remainingSeconds > 0) {
      const snap = await api.startTimer(timer.remainingSeconds, timer.label);
      onTimerUpdate(snap);
    } else {
      await startMinutes(Number(customMins) || 10);
    }
  };

  const handleReset = async () => {
    const snap = await api.resetTimer();
    onTimerUpdate(snap);
  };

  const handleDismissAlarm = async () => {
    const snap = await api.dismissTimerAlarm();
    onTimerUpdate(snap);
  };

  const handleSnooze = async () => {
    const snap = await api.snoozeTimer(300);
    onTimerUpdate(snap);
  };

  if (timer.ringing) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl border border-[#eca968] bg-[#eca968]/15 px-2.5 py-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <BellRing className="h-4 w-4 shrink-0 animate-bell-shake text-[#eca968]" />
          <span className="truncate text-xs font-bold text-white">
            {timer.label ? `${timer.label} 時間到了！` : "時間到了！"}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            onClick={handleSnooze}
            className="rounded-lg border border-white/[0.14] bg-white/[0.08] px-2 py-1 text-[11px] font-semibold text-zinc-100 hover:bg-white/[0.15]"
          >
            +5分
          </button>
          <button
            onClick={handleDismissAlarm}
            className="flex items-center gap-1 rounded-lg bg-[#eca968] px-2.5 py-1 text-[11px] font-bold text-[#1c1917] hover:bg-[#f2ba82]"
          >
            <BellOff className="h-3 w-3" />
            知道了
          </button>
        </div>
      </div>
    );
  }

  if (timer.totalSeconds > 0) {
    const pct = Math.max(
      0,
      Math.min(100, (timer.remainingSeconds / timer.totalSeconds) * 100)
    );
    return (
      <div className="flex items-center gap-2.5">
        <span className="font-mono text-base font-bold tracking-tight text-[#f5cca2] shrink-0">
          {formatMmSs(timer.remainingSeconds)}
        </span>

        <div className="h-1.5 flex-1 min-w-0 overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full rounded-full bg-[#eca968] transition-all duration-700"
            style={{ width: `${pct}%` }}
          />
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            onClick={toggleRun}
            className="flex h-7 w-7 items-center justify-center rounded-xl bg-[#eca968] text-[#1c1917] hover:bg-[#f2ba82] transition"
            title={timer.running ? "暫停" : "繼續"}
          >
            {timer.running ? (
              <Pause className="h-3.5 w-3.5" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            onClick={handleReset}
            className="flex h-7 w-7 items-center justify-center rounded-xl border border-white/[0.1] bg-white/[0.05] text-zinc-300 hover:bg-white/[0.1]"
            title="重設"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5">
      <div className="flex items-center gap-1 shrink-0">
        {PRESET_MINS.map((m) => (
          <button
            key={m}
            onClick={() => startMinutes(m)}
            className="flex h-7 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.05] px-2 font-mono text-xs text-zinc-200 hover:border-[#eca968]/50 hover:text-[#f5cca2] transition"
          >
            {m}m
          </button>
        ))}
      </div>

      <div className="h-4 w-px bg-white/[0.1] mx-0.5 shrink-0" />

      <div className="flex flex-1 min-w-0 items-center gap-1.5">
        <label className="flex h-7 flex-1 min-w-0 items-center justify-center gap-1 rounded-xl border border-white/[0.1] bg-white/[0.04] px-2 focus-within:border-[#eca968] transition">
          <input
            type="number"
            inputMode="decimal"
            min={0.1}
            max={720}
            step="any"
            value={customMins}
            onChange={(e) => setCustomMins(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                startMinutes(Number(customMins) || 10);
              }
            }}
            className="w-full min-w-0 bg-transparent text-center font-mono text-xs text-zinc-100 outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
            title="自訂分鐘數（支援小數，如 0.5 = 30 秒）"
          />
          <span className="shrink-0 text-[11px] text-zinc-400">分</span>
        </label>

        <button
          onClick={() => startMinutes(Number(customMins) || 10)}
          className="flex h-7 shrink-0 items-center justify-center rounded-xl bg-[#eca968] px-2.5 text-[#1c1917] hover:bg-[#f2ba82] transition"
          title="開始倒數"
        >
          <Play className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
