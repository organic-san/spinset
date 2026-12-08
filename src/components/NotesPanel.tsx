import { useState } from "react";
import { ArchiveRestore, Plus, Trash2, X } from "lucide-react";
import type { NoteItem } from "../types";
import { formatRelativeAge } from "../utils/textStats";

interface MemoComposerProps {
  onAddMemo: (content: string) => void;
}

export function MemoComposer({ onAddMemo }: MemoComposerProps) {
  const [draft, setDraft] = useState("");

  const submit = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    onAddMemo(trimmed);
    setDraft("");
  };

  return (
    <div className="relative">
      <textarea
        rows={3}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            submit();
          }
        }}
        placeholder="輸入快速紀錄... (Ctrl+Enter 送出)"
        className="w-full resize-none rounded-xl border border-zinc-800/90 bg-zinc-900/60 p-2.5 pr-9 text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-indigo-500/60 custom-scroll"
      />
      <button
        onClick={submit}
        disabled={!draft.trim()}
        title="新增到中央 Memo 清單 (Ctrl+Enter)"
        className="absolute bottom-2.5 right-2 flex h-6 w-6 items-center justify-center rounded-full bg-indigo-600 text-white shadow hover:bg-indigo-500 disabled:opacity-35 transition"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

interface MemoHistoryModalProps {
  archivedNotes: NoteItem[];
  onRestore: (id: string) => void;
  onDeletePermanent: (id: string) => void;
  onClose: () => void;
}

export function MemoHistoryModal({
  archivedNotes,
  onRestore,
  onDeletePermanent,
  onClose,
}: MemoHistoryModalProps) {
  const nowMs = Date.now();

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[998] flex items-center justify-center bg-black/55 backdrop-blur-sm p-6"
    >
      <div className="flex max-h-[75vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-zinc-700/80 bg-zinc-950/96 shadow-2xl">
        <div className="flex h-10 shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-900/80 px-4">
          <span className="text-xs font-semibold text-zinc-100">
            Memo 封存歷史紀錄（{archivedNotes.length}）
          </span>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 space-y-2 custom-scroll">
          {archivedNotes.length === 0 ? (
            <p className="py-10 text-center text-xs text-zinc-500">
              目前沒有已封存的 Memo
            </p>
          ) : (
            archivedNotes.map((note) => (
              <div
                key={note.id}
                className="flex items-start justify-between gap-2.5 rounded-xl border border-zinc-800/80 bg-zinc-900/60 px-3 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-zinc-200">
                    {note.content}
                  </p>
                  <div className="mt-1 text-[10px] text-zinc-500">
                    封存於 {formatRelativeAge(note.archivedAt ?? note.updatedAt, nowMs)}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    onClick={() => onRestore(note.id)}
                    className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-emerald-300"
                    title="還原到中央清單"
                  >
                    <ArchiveRestore className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => onDeletePermanent(note.id)}
                    className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-rose-400"
                    title="永久刪除"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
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
