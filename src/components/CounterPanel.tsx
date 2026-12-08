import { useMemo } from "react";
import { ClipboardPaste, Eraser } from "lucide-react";
import { analyzeText } from "../utils/textStats";

interface CounterPanelProps {
  text: string;
  onChangeText: (next: string) => void;
}

export function CounterPanel({ text, onChangeText }: CounterPanelProps) {
  const hasContent = text.length > 0;
  const stats = useMemo(() => analyzeText(text), [text]);

  const handlePaste = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip) {
        onChangeText(clip);
      }
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-2.5">
      <textarea
        rows={4}
        value={text}
        onChange={(e) => onChangeText(e.target.value)}
        placeholder="輸入或貼上文字即時計算..."
        className="h-24 w-full resize-none rounded-2xl border border-white/[0.1] bg-white/[0.04] p-2.5 text-[13px] leading-relaxed text-zinc-100 placeholder:text-zinc-400 outline-none focus:border-[#eca968] custom-scroll"
      />

      <div className="flex items-center gap-1.5">
        <button
          onClick={handlePaste}
          className="flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.05] px-2.5 py-1 text-xs text-zinc-300 hover:bg-white/[0.1] hover:text-white transition"
          title="貼上剪貼簿內容"
        >
          <ClipboardPaste className="h-3.5 w-3.5" />
          <span>貼上</span>
        </button>

        {hasContent && (
          <button
            onClick={() => onChangeText("")}
            className="flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.05] px-2.5 py-1 text-xs text-zinc-300 hover:bg-white/[0.1] hover:text-rose-300 transition"
            title="清空文字"
          >
            <Eraser className="h-3.5 w-3.5" />
            <span>清空</span>
          </button>
        )}
      </div>

      {hasContent && (
        <div className="space-y-1.5 rounded-2xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-2.5 text-[12.5px]">
          <div className="flex items-baseline gap-1.5">
            <span className="text-zinc-400">總數：</span>
            <span className="font-mono font-semibold text-[#f2ba82]">
              {stats.totalChars}
            </span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-zinc-400">數字：</span>
            <span className="font-mono font-semibold text-[#f2ba82]">
              {stats.digits}
            </span>
          </div>
          <div className="flex items-baseline gap-1.5 border-b border-white/[0.08] pb-1.5">
            <span className="text-zinc-400">行列（段落）數：</span>
            <span className="font-mono font-semibold text-[#f2ba82]">
              {stats.paragraphs}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-x-2 pt-0.5">
            <div className="flex items-baseline gap-1 pr-1 border-r border-white/[0.08]">
              <span className="text-zinc-400">中文字數：</span>
              <span className="font-mono font-semibold text-[#f2ba82]">
                {stats.cjkChars}
              </span>
            </div>
            <div className="flex items-baseline gap-1 pl-1">
              <span className="text-zinc-400">中文標點：</span>
              <span className="font-mono font-semibold text-[#f2ba82]">
                {stats.cjkPunct}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-2">
            <div className="flex items-baseline gap-1 pr-1 border-r border-white/[0.08]">
              <span className="text-zinc-400">英文字數：</span>
              <span className="font-mono font-semibold text-[#f2ba82]">
                {stats.latinLetters}
              </span>
            </div>
            <div className="flex items-baseline gap-1 pl-1">
              <span className="text-zinc-400">英文標點：</span>
              <span className="font-mono font-semibold text-[#f2ba82]">
                {stats.asciiPunct}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-2">
            <div className="flex items-baseline gap-1 pr-1 border-r border-white/[0.08]">
              <span className="text-zinc-400">英文單詞：</span>
              <span className="font-mono font-semibold text-[#f2ba82]">
                {stats.englishWords}
              </span>
            </div>
            <div className="flex items-baseline gap-1 pl-1">
              <span className="text-zinc-400">字節數：</span>
              <span className="font-mono font-semibold text-[#f2ba82]">
                {stats.byteWords}
              </span>
            </div>
          </div>

          <div className="flex items-baseline gap-1.5 border-t border-white/[0.08] pt-1.5 text-xs text-zinc-400">
            <span>預估 AI Token：</span>
            <span className="font-mono font-semibold text-zinc-200">
              ~{stats.estTokens}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
