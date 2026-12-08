import { useState } from "react";
import { Check, Copy } from "lucide-react";

interface MarkdownViewProps {
  content: string;
}

type Block =
  | { kind: "code"; lang: string; code: string }
  | { kind: "text"; text: string };

function splitCodeBlocks(src: string): Block[] {
  const blocks: Block[] = [];
  const regex = /```([A-Za-z0-9_+-]*)\n?([\s\S]*?)```/g;
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(src)) !== null) {
    if (m.index > lastIndex) {
      blocks.push({ kind: "text", text: src.slice(lastIndex, m.index) });
    }
    blocks.push({
      kind: "code",
      lang: m[1] || "code",
      code: m[2].replace(/\n$/, ""),
    });
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < src.length) {
    blocks.push({ kind: "text", text: src.slice(lastIndex) });
  }
  return blocks;
}

function renderInline(line: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRe.exec(line)) !== null) {
    if (match.index > last) {
      parts.push(line.slice(last, match.index));
    }
    const tok = match[0];
    if (tok.startsWith("`")) {
      parts.push(
        <code
          key={key++}
          className="rounded-md bg-white/[0.1] px-1.5 py-0.5 font-mono text-[12.5px] text-[#f5cca2]"
        >
          {tok.slice(1, -1)}
        </code>
      );
    } else if (tok.startsWith("**")) {
      parts.push(
        <strong key={key++} className="font-semibold text-white">
          {tok.slice(2, -2)}
        </strong>
      );
    } else if (tok.startsWith("*")) {
      parts.push(
        <em key={key++} className="italic text-zinc-200">
          {tok.slice(1, -1)}
        </em>
      );
    }
    last = tokenRe.lastIndex;
  }
  if (last < line.length) {
    parts.push(line.slice(last));
  }
  return parts;
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      // ignore
    }
  };

  return (
    <div className="my-2 overflow-hidden rounded-xl border border-white/[0.1] bg-[#16171a]">
      <div className="flex items-center justify-between border-b border-white/[0.08] bg-white/[0.03] px-3 py-1 text-[11px] text-zinc-400">
        <span className="font-mono uppercase">{lang}</span>
        <button
          onClick={handleCopy}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-zinc-300 hover:bg-white/[0.08] hover:text-white"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" />
              <span>已複製</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>複製</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[12.5px] leading-relaxed text-zinc-100 custom-scroll">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function MarkdownView({ content }: MarkdownViewProps) {
  const blocks = splitCodeBlocks(content);

  return (
    <div className="space-y-1.5 text-[14px] leading-relaxed text-zinc-100">
      {blocks.map((block, bi) => {
        if (block.kind === "code") {
          return <CodeBlock key={bi} lang={block.lang} code={block.code} />;
        }

        const lines = block.text.split(/\r?\n/);
        return (
          <div key={bi} className="space-y-1">
            {lines.map((line, li) => {
              const trimmed = line.trim();
              if (!trimmed) return <div key={li} className="h-1" />;

              if (trimmed.startsWith("### ")) {
                return (
                  <h4 key={li} className="pt-1 text-[14px] font-semibold text-[#f5cca2]">
                    {renderInline(trimmed.slice(4))}
                  </h4>
                );
              }
              if (trimmed.startsWith("## ")) {
                return (
                  <h3 key={li} className="pt-1 text-[15px] font-semibold text-white">
                    {renderInline(trimmed.slice(3))}
                  </h3>
                );
              }
              if (trimmed.startsWith("# ")) {
                return (
                  <h2 key={li} className="pt-1 text-[16px] font-bold text-white">
                    {renderInline(trimmed.slice(2))}
                  </h2>
                );
              }
              if (/^[-*•]\s+/.test(trimmed)) {
                return (
                  <div key={li} className="flex items-start gap-2 pl-1">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#eca968]" />
                    <span className="flex-1 break-words">
                      {renderInline(trimmed.replace(/^[-*•]\s+/, ""))}
                    </span>
                  </div>
                );
              }
              const numM = trimmed.match(/^(\d+\.)\s+(.*)$/);
              if (numM) {
                return (
                  <div key={li} className="flex items-start gap-2 pl-1">
                    <span className="shrink-0 font-mono text-xs text-[#eca968] pt-0.5">
                      {numM[1]}
                    </span>
                    <span className="flex-1 break-words">
                      {renderInline(numM[2])}
                    </span>
                  </div>
                );
              }
              return (
                <p key={li} className="break-words">
                  {renderInline(line)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
