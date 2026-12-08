import { useState } from "react";
import { ArchiveRestore, History, NotebookPen, Plus, Trash2, X } from "lucide-react";
import type { NoteItem } from "../types";
import { formatRelativeAge } from "../utils/textStats";

interface MemoComposerProps {
  onAddMemo: (content: string) => void;
  onOpenHistory: () => void;
}

export function MemoComposer({ onAddMemo, onOpenHistory }: MemoComposerProps) {
  const [draft, setDraft] = useState("");

  const submit = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    onAddMemo(trimmed);
    setDraft("");
  };

  const lineCount = draft.includes("\n")
    ? Math.min(4, draft.split("\n").length)
    : 1;

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="apple-card flex items-center gap-2 rounded-[20px] px-3.5 py-2.5"
    >
      <NotebookPen className="h-4 w-4 shrink-0 text-[#eca968]" />

      <textarea
        rows={lineCount}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
        placeholder="紀錄備忘..."
        className="flex-1 min-w-0 resize-none bg-transparent text-[13.5px] leading-relaxed text-zinc-100 placeholder:text-zinc-400 outline-none custom-scroll"
      />

      <div className="flex shrink-0 items-center gap-1">
        {draft.trim() && (
          <button
            onClick={submit}
            title="新增備忘 (Enter)"
            className="flex h-7 w-7 items-center justify-center rounded-full bg-[#eca968] text-[#1c1917] shadow-sm hover:bg-[#f2ba82] transition"
          >
            <Plus className="h-4 w-4" />
          </button>
        )}
        <button
          onClick={onOpenHistory}
          className="rounded-xl p-1.5 text-zinc-400 hover:bg-white/[0.1] hover:text-zinc-100 transition"
          title="檢視已封存的 Memo 歷史紀錄"
        >
          <History className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

interface MemoHistoryModalProps {
  archivedNotes: NoteItem[];
  onRestore: (id: string) => void;
  onDeletePermanent: (id: string) => void;
  onClearAll: () => void;
  onClose: () => void;
}

export function MemoHistoryModal({
  archivedNotes,
  onRestore,
  onDeletePermanent,
  onClearAll,
  onClose,
}: MemoHistoryModalProps) {
  const nowMs = Date.now();

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[998] flex items-center justify-center bg-black/25 p-6"
    >
      <div className="apple-card flex max-h-[75vh] w-full max-w-lg flex-col overflow-hidden rounded-[22px]">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/[0.1] bg-white/[0.04] px-4">
          <span className="text-sm font-semibold text-zinc-100">
            Memo 封存歷史紀錄
          </span>
          <div className="flex items-center gap-1.5">
            {archivedNotes.length > 0 && (
              <button
                onClick={onClearAll}
                className="flex items-center gap-1 rounded-xl border border-white/[0.1] bg-white/[0.05] px-2.5 py-1 text-xs text-zinc-300 hover:border-rose-400/40 hover:bg-rose-500/15 hover:text-rose-200 transition"
                title="清除所有已封存的 Memo"
              >
                <Trash2 className="h-3.5 w-3.5" />
                清除全部
              </button>
            )}
            <button
              onClick={onClose}
              className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 space-y-2 custom-scroll">
          {archivedNotes.length === 0 ? (
            <p className="py-10 text-center text-sm text-zinc-400">
              目前沒有已封存的 Memo
            </p>
          ) : (
            archivedNotes.map((note) => (
              <div
                key={note.id}
                className="flex items-start justify-between gap-2.5 rounded-2xl border border-white/[0.08] bg-white/[0.05] px-3.5 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-zinc-100">
                    {note.content}
                  </p>
                  <div className="mt-1 text-[11px] text-zinc-400">
                    封存於 {formatRelativeAge(note.archivedAt ?? note.updatedAt, nowMs)}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    onClick={() => onRestore(note.id)}
                    className="rounded-lg p-1.5 text-zinc-300 hover:bg-white/[0.1] hover:text-emerald-300"
                    title="還原到中央清單"
                  >
                    <ArchiveRestore className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => onDeletePermanent(note.id)}
                    className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.1] hover:text-rose-400"
                    title="永久刪除"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
