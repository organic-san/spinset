import { useMemo, useRef, useState } from "react";
import { ChevronUp, ClipboardPaste, Eraser, Play } from "lucide-react";
import { api } from "../api";
import { analyzeText } from "../utils/textStats";

interface CounterPanelProps {
  text: string;
  onChangeText: (next: string) => void;
}

export function CounterPanel({ text, onChangeText }: CounterPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const timerRef = useRef<number | null>(null);
  const stats = useMemo(() => analyzeText(text), [text]);

  const update = (next: string) => {
    onChangeText(next);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      api.saveCounterText(next).catch(() => {});
    }, 400);
  };

  const handlePasteAndCount = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip) {
        update(clip);
        setExpanded(true);
      }
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-2">
      <textarea
        rows={4}
        value={text}
        onChange={(e) => update(e.target.value)}
        placeholder="貼上文字後按計算..."
        className="h-24 w-full resize-none rounded-xl border border-zinc-800/90 bg-zinc-900/60 p-2 text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-indigo-500/60 custom-scroll"
      />

      {/* Action row */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1">
          <button
            onClick={handlePasteAndCount}
            className="rounded-lg border border-zinc-800 bg-zinc-900/80 p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            title="貼上剪貼簿並立即計算"
          >
            <ClipboardPaste className="h-3.5 w-3.5" />
          </button>
          {text && (
            <button
              onClick={() => {
                update("");
                setExpanded(false);
              }}
              className="rounded-lg border border-zinc-800 bg-zinc-900/80 p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-rose-300"
              title="清空並收合"
            >
              <Eraser className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          {expanded && (
            <button
              onClick={() => setExpanded(false)}
              className="rounded-lg px-2 py-1 text-[11px] text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 flex items-center gap-0.5"
            >
              <ChevronUp className="h-3 w-3" />
              收合
            </button>
          )}
          <button
            onClick={() => setExpanded(true)}
            className="flex items-center gap-1 rounded-lg bg-indigo-600/90 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500 transition"
          >
            <Play className="h-3 w-3" />
            計算
          </button>
        </div>
      </div>

      {/* Expanded breakdown matching the user's reference layout */}
      {expanded && (
        <div className="space-y-1.5 rounded-xl border border-zinc-800/80 bg-zinc-900/75 px-3 py-2.5 text-[11px]">
          <div className="flex items-baseline gap-1">
            <span className="text-zinc-300">總數：</span>
            <span className="font-mono font-semibold text-rose-400">
              {stats.totalChars}
            </span>
          </div>
          <div className="flex items-baseline gap-1">
            <span className="text-zinc-300">數字：</span>
            <span className="font-mono font-semibold text-rose-400">
              {stats.digits}
            </span>
          </div>
          <div className="flex items-baseline gap-1 border-b border-zinc-800/70 pb-1.5">
            <span className="text-sky-300">行列（段落）數：</span>
            <span className="font-mono font-semibold text-rose-400">
              {stats.paragraphs}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-x-2 pt-0.5">
            <div className="flex items-baseline gap-1 pr-1 border-r border-zinc-800">
              <span className="text-indigo-300">中文字數：</span>
              <span className="font-mono font-semibold text-rose-400">
                {stats.cjkChars}
              </span>
            </div>
            <div className="flex items-baseline gap-1 pl-1">
              <span className="text-indigo-300">中文標點：</span>
              <span className="font-mono font-semibold text-rose-400">
                {stats.cjkPunct}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-2">
            <div className="flex items-baseline gap-1 pr-1 border-r border-zinc-800">
              <span className="text-emerald-300">英文字數：</span>
              <span className="font-mono font-semibold text-rose-400">
                {stats.latinLetters}
              </span>
            </div>
            <div className="flex items-baseline gap-1 pl-1">
              <span className="text-emerald-300">英文標點：</span>
              <span className="font-mono font-semibold text-rose-400">
                {stats.asciiPunct}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-2">
            <div className="flex items-baseline gap-1 pr-1 border-r border-zinc-800">
              <span className="text-amber-300">英文單詞：</span>
              <span className="font-mono font-semibold text-rose-400">
                {stats.englishWords}
              </span>
            </div>
            <div className="flex items-baseline gap-1 pl-1">
              <span className="text-amber-300">字節數：</span>
              <span className="font-mono font-semibold text-rose-400">
                {stats.byteWords}
              </span>
            </div>
          </div>

          <div className="flex items-baseline gap-1 border-t border-zinc-800/70 pt-1.5 text-[10px] text-zinc-400">
            <span>預估 AI Token：</span>
            <span className="font-mono font-semibold text-indigo-300">
              ~{stats.estTokens}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
