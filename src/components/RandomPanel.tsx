import { useState } from "react";
import { Check, Copy, Dices } from "lucide-react";

type Mode = "number" | "pick" | "password";

export function RandomPanel() {
  const [mode, setMode] = useState<Mode>("number");
  const [diceCount, setDiceCount] = useState("1");
  const [diceSides, setDiceSides] = useState("100");
  const [listText, setListText] = useState("拉麵\n咖哩\n漢堡\n壽司");
  const [pwLen, setPwLen] = useState(16);
  const [pwSymbols, setPwSymbols] = useState(true);
  const [result, setResult] = useState<string>("");
  const [resultDetail, setResultDetail] = useState<string>("");
  const [copied, setCopied] = useState(false);

  const cryptoRandInt = (maxExclusive: number) => {
    if (maxExclusive <= 1) return 0;
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return arr[0] % maxExclusive;
  };

  const generate = () => {
    setResultDetail("");
    if (mode === "number") {
      const count = Math.max(1, Math.min(100, Math.floor(Number(diceCount) || 1)));
      const sides = Math.max(
        2,
        Math.min(1_000_000_000, Math.floor(Number(diceSides) || 6))
      );
      const rolls: number[] = [];
      let sum = 0;
      for (let i = 0; i < count; i++) {
        const r = 1 + cryptoRandInt(sides);
        rolls.push(r);
        sum += r;
      }
      setResult(sum.toLocaleString("en-US"));
      if (count > 1) {
        const shown = rolls.slice(0, 12).join(" + ");
        setResultDetail(
          rolls.length > 12 ? `(${shown} + ... 共 ${rolls.length} 顆)` : `(${shown})`
        );
      }
    } else if (mode === "pick") {
      const items = listText
        .split(/[\r\n,，、]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (items.length === 0) {
        setResult("請先輸入選項");
      } else {
        setResult(items[cryptoRandInt(items.length)]);
      }
    } else {
      const base =
        "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
      const syms = "!@#$%^&*-_=+?";
      const pool = pwSymbols ? base + syms : base;
      let out = "";
      for (let i = 0; i < pwLen; i++) {
        out += pool[cryptoRandInt(pool.length)];
      }
      setResult(out);
    }
  };

  const copyResult = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-3 rounded-xl bg-white/[0.06] p-0.5 text-xs">
        {(
          [
            ["number", "擲骰"],
            ["pick", "抽籤"],
            ["password", "密碼"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => {
              setMode(id);
              setResult("");
              setResultDetail("");
            }}
            className={`rounded-lg py-1 font-medium transition ${
              mode === id
                ? "bg-white/[0.14] text-[#f2ba82] shadow-sm"
                : "text-zinc-400 hover:text-zinc-100"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* [ ] d [ ] Dice mode (no native spin arrows) */}
      {mode === "number" && (
        <div className="flex items-center gap-2 text-xs">
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={100}
            value={diceCount}
            onChange={(e) => setDiceCount(e.target.value)}
            title="骰子數量（1~100）"
            className="w-16 rounded-xl border border-white/[0.1] bg-white/[0.04] px-2 py-1.5 text-center font-mono text-zinc-100 outline-none focus:border-[#eca968] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
          />
          <span className="font-mono text-sm font-bold text-[#eca968]">d</span>
          <input
            type="number"
            inputMode="numeric"
            min={2}
            max={1000000000}
            value={diceSides}
            onChange={(e) => setDiceSides(e.target.value)}
            title="面數（例如 6、20、100）"
            className="flex-1 min-w-0 rounded-xl border border-white/[0.1] bg-white/[0.04] px-2.5 py-1.5 text-center font-mono text-zinc-100 outline-none focus:border-[#eca968] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
          />
          <button
            onClick={generate}
            className="shrink-0 flex items-center gap-1 rounded-xl bg-[#eca968] px-3 py-1.5 text-xs font-semibold text-[#1c1917] hover:bg-[#f2ba82] transition"
          >
            <Dices className="h-3.5 w-3.5" />
            擲骰
          </button>
        </div>
      )}

      {mode === "pick" && (
        <div className="space-y-1.5">
          <textarea
            rows={5}
            value={listText}
            onChange={(e) => setListText(e.target.value)}
            placeholder="以換行或逗號分隔選項..."
            className="h-28 w-full resize-none rounded-xl border border-white/[0.1] bg-white/[0.04] p-2.5 text-xs leading-relaxed text-zinc-100 outline-none focus:border-[#eca968] custom-scroll"
          />
          <button
            onClick={generate}
            className="flex w-full items-center justify-center gap-1 rounded-xl bg-[#eca968] py-1.5 text-xs font-semibold text-[#1c1917] hover:bg-[#f2ba82] transition"
          >
            <Dices className="h-3.5 w-3.5" />
            隨機抽出一個
          </button>
        </div>
      )}

      {mode === "password" && (
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-zinc-300">長度 {pwLen}</span>
            <input
              type="range"
              min={8}
              max={32}
              value={pwLen}
              onChange={(e) => setPwLen(Number(e.target.value))}
              className="papaya-slider w-20"
            />
            <label className="flex items-center gap-1 text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={pwSymbols}
                onChange={(e) => setPwSymbols(e.target.checked)}
              />
              符號
            </label>
          </div>
          <button
            onClick={generate}
            className="rounded-xl bg-[#eca968] px-3 py-1.5 text-xs font-semibold text-[#1c1917] hover:bg-[#f2ba82] transition"
          >
            產生
          </button>
        </div>
      )}

      {result && (
        <div className="flex items-start justify-between gap-2 rounded-xl border border-[#eca968]/40 bg-[#eca968]/12 px-3 py-2">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="font-mono text-sm font-semibold text-[#f5cca2] break-all select-text">
              {result}
            </div>
            {resultDetail && (
              <div className="font-mono text-[11px] leading-snug text-zinc-300 break-words select-text">
                {resultDetail}
              </div>
            )}
          </div>
          <button
            onClick={copyResult}
            className="shrink-0 rounded-lg p-1 text-[#eca968] hover:bg-white/[0.1]"
            title="複製結果"
          >
            {copied ? (
              <Check className="h-4 w-4 text-emerald-400" />
            ) : (
              <Copy className="h-4 w-4" />
            )}
          </button>
        </div>
      )}
    </div>
  );
}
