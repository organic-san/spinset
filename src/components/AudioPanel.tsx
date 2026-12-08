import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Volume2, VolumeX } from "lucide-react";
import { api } from "../api";
import type { AudioStatePayload } from "../types";

interface AudioPanelProps {
  refreshNonce?: number;
}

export function AudioPanel({ refreshNonce = 0 }: AudioPanelProps) {
  const [audio, setAudio] = useState<AudioStatePayload | null>(null);

  const loadAudio = useCallback(async () => {
    try {
      const state = await api.getAudioState();
      setAudio(state);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadAudio();
  }, [loadAudio, refreshNonce]);

  useEffect(() => {
    const unlisten = listen("overlay-shown", () => {
      loadAudio();
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [loadAudio]);

  const switchDevice = async (id: string) => {
    try {
      const next = await api.setDefaultAudioDevice(id);
      setAudio(next);
    } catch {
      // ignore
    }
  };

  const changeVolume = async (vol: number, muted?: boolean) => {
    if (audio) {
      setAudio({ ...audio, volumePercent: vol, muted: muted ?? audio.muted });
    }
    try {
      const next = await api.setMasterVolume(vol, muted);
      setAudio(next);
    } catch {
      // ignore
    }
  };

  if (!audio) {
    return (
      <div className="py-1 text-center text-xs text-zinc-400">
        讀取音訊裝置中...
      </div>
    );
  }

  const activeDeviceId =
    audio.devices.find((d) => d.isDefault)?.id ?? audio.devices[0]?.id ?? "";

  return (
    <div className="space-y-2">
      <select
        value={activeDeviceId}
        onChange={(e) => switchDevice(e.target.value)}
        disabled={audio.devices.length === 0}
        title="切換系統預設音訊輸出裝置"
        className="w-full truncate rounded-xl border border-white/[0.1] bg-[#2a2b30] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-[#eca968] disabled:opacity-45"
      >
        {audio.devices.length === 0 ? (
          <option value="">無可用輸出裝置</option>
        ) : (
          audio.devices.map((dev) => (
            <option
              key={dev.id}
              value={dev.id}
              className="bg-[#222327] text-zinc-100"
            >
              {dev.name}
            </option>
          ))
        )}
      </select>

      <div className="flex items-center gap-2">
        <button
          onClick={() => changeVolume(audio.volumePercent, !audio.muted)}
          className={`shrink-0 rounded-lg p-1 transition ${
            audio.muted
              ? "text-rose-300 hover:bg-white/[0.08]"
              : "text-[#eca968] hover:bg-white/[0.08]"
          }`}
          title={audio.muted ? "取消靜音" : "靜音"}
        >
          {audio.muted ? (
            <VolumeX className="h-4 w-4" />
          ) : (
            <Volume2 className="h-4 w-4" />
          )}
        </button>

        <input
          type="range"
          min={0}
          max={100}
          value={audio.volumePercent}
          onChange={(e) => changeVolume(Number(e.target.value), false)}
          className="papaya-slider h-1.5 flex-1 min-w-0 cursor-pointer appearance-none rounded-lg bg-white/15"
          title="主音量"
        />

        <span className="w-9 shrink-0 text-right font-mono text-xs font-semibold text-zinc-200">
          {audio.volumePercent}%
        </span>
      </div>
    </div>
  );
}
