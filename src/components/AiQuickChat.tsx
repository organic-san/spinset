import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowLeft,
  BookmarkPlus,
  Check,
  Copy,
  History,
  Loader2,
  Plus,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api";
import type { AiChatSettings, AiStreamChunk, ChatSession } from "../types";
import { formatRelativeAge } from "../utils/textStats";
import { MarkdownView } from "./MarkdownView";

interface AiQuickChatProps {
  aiSettings: AiChatSettings;
  sessions: ChatSession[];
  pendingDraft?: { id: number; text: string } | null;
  onSaveAsMemo: (text: string) => void;
  onDataUpdated: (sessions: ChatSession[]) => void;
  onChatOpenChange: (open: boolean) => void;
}

export function AiQuickChat({
  aiSettings,
  sessions,
  pendingDraft,
  onSaveAsMemo,
  onDataUpdated,
  onChatOpenChange,
}: AiQuickChatProps) {
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [pendingUserText, setPendingUserText] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [savedMemoIdx, setSavedMemoIdx] = useState<number | null>(null);

  const activeReqIdRef = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Start a fresh conversation every time Spinset expands
  useEffect(() => {
    const unlistenShow = listen("overlay-shown", () => {
      if (!sending) {
        setActiveSessionId(null);
        setPendingUserText(null);
        setStreamingText("");
        setError(null);
      }
      setHistoryOpen(false);
    });

    const unlistenChunk = listen<AiStreamChunk>("ai-stream-chunk", (event) => {
      if (
        activeReqIdRef.current &&
        event.payload.requestId === activeReqIdRef.current
      ) {
        setStreamingText(event.payload.fullText);
      }
    });

    return () => {
      unlistenShow.then((fn) => fn());
      unlistenChunk.then((fn) => fn());
    };
  }, [sending]);

  // Accept external draft from OCR ("問 AI")
  useEffect(() => {
    if (pendingDraft && pendingDraft.text) {
      setInput(`請幫我整理或解釋以下文字：\n${pendingDraft.text}`);
      inputRef.current?.focus();
    }
  }, [pendingDraft?.id]);

  const activeSession =
    activeSessionId
      ? sessions.find((s) => s.id === activeSessionId) ?? null
      : null;

  const isChatVisible = Boolean(
    activeSession || sending || pendingUserText || streamingText || error
  );

  useEffect(() => {
    onChatOpenChange(isChatVisible);
  }, [isChatVisible, onChatOpenChange]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [activeSession?.messages.length, streamingText, sending]);

  const handleSend = async () => {
    const prompt = input.trim();
    if (!prompt || sending) return;
    const reqId = crypto.randomUUID();
    activeReqIdRef.current = reqId;
    setSending(true);
    setPendingUserText(prompt);
    setStreamingText("");
    setError(null);
    setInput("");
    try {
      const updated = await api.sendAiPrompt(reqId, activeSessionId, prompt);
      setActiveSessionId(updated.id);
    } catch (e) {
      setError(String(e));
      setInput(prompt);
    } finally {
      activeReqIdRef.current = null;
      setSending(false);
      setPendingUserText(null);
      setStreamingText("");
    }
  };

  const handleCopy = async (text: string, idx: number) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIdx(idx);
      window.setTimeout(() => setCopiedIdx(null), 1200);
    } catch {
      // ignore
    }
  };

  const handleClearAllSessions = async () => {
    try {
      const next = await api.clearChatSessions();
      onDataUpdated(next.chatSessions);
      setActiveSessionId(null);
    } catch {
      // ignore
    }
  };

  const modelBadge =
    aiSettings.backend === "gemini_api"
      ? `API · ${aiSettings.model === "default" ? "gemini-2.5-flash" : aiSettings.model}`
      : `agy · ${aiSettings.model === "default" ? "預設" : aiSettings.model}`;

  return (
    <>
      {isChatVisible && (
        <div className="flex flex-1 min-h-0 flex-col gap-2.5">
          <div className="flex items-center justify-between px-1 shrink-0">
            <button
              onClick={(e) => {
                e.stopPropagation();
                setActiveSessionId(null);
                setPendingUserText(null);
                setStreamingText("");
                setError(null);
              }}
              className="apple-pill flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-zinc-200 hover:text-[#eca968] transition"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              返回 Memo
            </button>

            <span className="apple-pill rounded-xl px-2.5 py-1 text-[11px] text-zinc-300">
              {activeSession?.modelLabel ?? modelBadge}
            </span>
          </div>

          <div
            ref={scrollRef}
            className="flex-1 min-h-0 overflow-y-auto px-1 custom-scroll select-text"
          >
            <div className="min-h-full flex flex-col justify-end gap-3">
              {activeSession?.messages.map((msg, idx) => (
                <div
                  key={idx}
                  className={`flex flex-col ${
                    msg.role === "user" ? "items-end" : "items-start"
                  }`}
                >
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className={`max-w-[92%] rounded-[20px] px-4 py-3 shadow-lg ${
                      msg.role === "user"
                        ? "bg-[#eca968] text-[14px] leading-relaxed text-[#1c1917] font-medium whitespace-pre-wrap break-words"
                        : "apple-card text-zinc-100"
                    }`}
                  >
                    {msg.role === "user" ? (
                      msg.content
                    ) : (
                      <>
                        <MarkdownView content={msg.content} />
                        <div className="mt-2.5 flex items-center gap-2 border-t border-white/[0.08] pt-2">
                          <button
                            onClick={() => handleCopy(msg.content, idx)}
                            className="flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11.5px] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100"
                          >
                            {copiedIdx === idx ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            複製
                          </button>
                          <button
                            onClick={() => {
                              onSaveAsMemo(msg.content);
                              setSavedMemoIdx(idx);
                              window.setTimeout(() => {
                                setSavedMemoIdx((cur) => (cur === idx ? null : cur));
                              }, 1200);
                            }}
                            className={`flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11.5px] transition ${
                              savedMemoIdx === idx
                                ? "text-emerald-400"
                                : "text-zinc-400 hover:bg-white/[0.08] hover:text-[#eca968]"
                            }`}
                          >
                            {savedMemoIdx === idx ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-400" />
                                已存入 Memo
                              </>
                            ) : (
                              <>
                                <BookmarkPlus className="h-3.5 w-3.5" />
                                存成 Memo
                              </>
                            )}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              ))}

              {/* In-flight user bubble + live streaming assistant bubble */}
              {pendingUserText && (
                <div className="flex flex-col items-end">
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="max-w-[92%] rounded-[20px] bg-[#eca968] px-4 py-3 text-[14px] leading-relaxed font-medium text-[#1c1917] whitespace-pre-wrap break-words shadow-lg"
                  >
                    {pendingUserText}
                  </div>
                </div>
              )}

              {sending && (
                <div className="flex flex-col items-start">
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="apple-card max-w-[92%] rounded-[20px] px-4 py-3 shadow-lg"
                  >
                    {streamingText ? (
                      <>
                        <MarkdownView content={streamingText} />
                        <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-[#eca968]">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          <span>生成中...</span>
                        </div>
                      </>
                    ) : (
                      <div className="flex items-center gap-2 text-xs text-[#eca968]">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>正在思考回覆...</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {error && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="rounded-2xl border border-rose-400/40 bg-[#2c1f22] px-4 py-3 text-xs text-rose-200 shadow-lg"
                >
                  {error}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Standalone Floating Prompt Pill */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="apple-pill flex shrink-0 items-center gap-2.5 rounded-[20px] px-3.5 py-2.5"
      >
        <Sparkles className="h-4 w-4 shrink-0 text-[#eca968]" />
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
          placeholder="輸入訊息..."
          className="flex-1 bg-transparent text-[13.5px] text-zinc-100 placeholder:text-zinc-400 outline-none"
        />

        <div className="flex items-center gap-1 shrink-0">
          {activeSession && (
            <button
              onClick={() => {
                setActiveSessionId(null);
                setError(null);
              }}
              className="rounded-xl p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100"
              title="開啟新對話"
            >
              <Plus className="h-4 w-4" />
            </button>
          )}
          <button
            onClick={() => setHistoryOpen(true)}
            className="rounded-xl p-1.5 text-zinc-300 hover:bg-white/[0.08] hover:text-white"
            title="回溯歷史對話"
          >
            <History className="h-4 w-4" />
          </button>
          <button
            onClick={handleSend}
            disabled={sending || !input.trim()}
            className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#eca968] text-[#1c1917] hover:bg-[#f2ba82] disabled:opacity-35 transition"
            title="送出"
          >
            {sending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Chat History Modal */}
      {historyOpen && (
        <div
          onClick={(e) => {
            e.stopPropagation();
            if (e.target === e.currentTarget) setHistoryOpen(false);
          }}
          className="fixed inset-0 z-[997] flex items-center justify-center bg-black/25 p-6"
        >
          <div className="apple-card flex max-h-[75vh] w-full max-w-lg flex-col overflow-hidden rounded-[22px]">
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/[0.1] bg-white/[0.04] px-4">
              <span className="text-sm font-semibold text-zinc-100">
                AI 對話紀錄
              </span>
              <div className="flex items-center gap-1.5">
                {sessions.length > 0 && (
                  <button
                    onClick={handleClearAllSessions}
                    className="flex items-center gap-1 rounded-xl border border-white/[0.1] bg-white/[0.05] px-2.5 py-1 text-xs text-zinc-300 hover:border-rose-400/40 hover:bg-rose-500/15 hover:text-rose-200 transition"
                    title="清除所有歷史對話"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    清除全部
                  </button>
                )}
                <button
                  onClick={() => setHistoryOpen(false)}
                  className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-3.5 space-y-2 custom-scroll">
              {sessions.length === 0 ? (
                <p className="py-10 text-center text-sm text-zinc-400">
                  尚無歷史對話
                </p>
              ) : (
                sessions.map((s) => (
                  <div
                    key={s.id}
                    onClick={() => {
                      setActiveSessionId(s.id);
                      setHistoryOpen(false);
                    }}
                    className="flex items-center justify-between gap-2 rounded-2xl border border-white/[0.08] bg-white/[0.05] px-3.5 py-2.5 cursor-pointer hover:border-[#eca968]/50 hover:bg-white/[0.09] transition"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-zinc-100">
                        {s.title}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-zinc-400">
                        <span>{s.modelLabel}</span>
                        <span>·</span>
                        <span>{formatRelativeAge(s.updatedAt, Date.now())}</span>
                      </div>
                    </div>
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        const next = await api.deleteChatSession(s.id);
                        onDataUpdated(next.chatSessions);
                        if (activeSessionId === s.id) setActiveSessionId(null);
                      }}
                      className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.1] hover:text-rose-400"
                      title="刪除此對話"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
