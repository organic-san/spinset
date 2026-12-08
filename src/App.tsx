import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  Activity,
  Archive,
  Bookmark,
  Check,
  Copy,
  GripVertical,
  Hash,
  History,
  Moon,
  NotebookPen,
  RefreshCw,
  RotateCcw,
  Settings,
  X,
} from "lucide-react";
import { api } from "./api";
import type { AppData, DockLayout, NoteItem, WidgetId } from "./types";
import { UsagePanel } from "./components/UsagePanel";
import { MemoComposer, MemoHistoryModal } from "./components/NotesPanel";
import { CounterPanel } from "./components/CounterPanel";
import { LinksPanel } from "./components/LinksPanel";
import { DimmerPanel } from "./components/DimmerPanel";
import { SettingsPanel } from "./components/SettingsPanel";
import { formatRelativeAge } from "./utils/textStats";

const ALL_WIDGETS: WidgetId[] = ["links", "counter", "dimmer", "usage", "memo"];

const DEFAULT_DOCK: DockLayout = {
  left: ["links", "counter", "dimmer"],
  right: ["usage", "memo"],
  hidden: [],
};

function sanitizeDock(raw?: DockLayout | null): DockLayout {
  if (!raw) return DEFAULT_DOCK;
  const seen = new Set<WidgetId>();
  const clean = (arr: unknown): WidgetId[] => {
    if (!Array.isArray(arr)) return [];
    const out: WidgetId[] = [];
    for (const item of arr) {
      if (ALL_WIDGETS.includes(item as WidgetId) && !seen.has(item as WidgetId)) {
        seen.add(item as WidgetId);
        out.push(item as WidgetId);
      }
    }
    return out;
  };
  const left = clean(raw.left);
  const right = clean(raw.right);
  const hidden = clean(raw.hidden);
  for (const w of ALL_WIDGETS) {
    if (!seen.has(w)) {
      if (w === "links" || w === "counter" || w === "dimmer") left.push(w);
      else right.push(w);
    }
  }
  return { left, right, hidden };
}

interface PointerDrag {
  id: WidgetId;
  x: number;
  y: number;
  active: boolean;
  startX: number;
  startY: number;
}

export function App() {
  const [data, setData] = useState<AppData | null>(null);
  const [dock, setDock] = useState<DockLayout>(DEFAULT_DOCK);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [linkManageMode, setLinkManageMode] = useState(false);
  const [usageShowRemaining, setUsageShowRemaining] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("spinset_usage_remaining");
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  });
  const [copiedMemoId, setCopiedMemoId] = useState<string | null>(null);

  // Pure Pointer-Event drag & drop (100% reliable in WebView2)
  const [drag, setDrag] = useState<PointerDrag | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    side: "left" | "right";
    index: number;
  } | null>(null);

  const leftColRef = useRef<HTMLElement | null>(null);
  const rightColRef = useRef<HTMLElement | null>(null);
  const dockRef = useRef(dock);
  dockRef.current = dock;
  const dropTargetRef = useRef(dropTarget);
  dropTargetRef.current = dropTarget;

  useEffect(() => {
    let active = true;
    (async () => {
      const initialData = await api.getAppData();
      if (!active) return;
      setData(initialData);
      setDock(sanitizeDock(initialData.dockLayout));
    })();

    const unlistenData = listen<AppData>("data-updated", (event) => {
      setData(event.payload);
    });

    return () => {
      active = false;
      unlistenData.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (settingsOpen) setSettingsOpen(false);
        else if (historyOpen) setHistoryOpen(false);
        else api.hideMainWindow();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [settingsOpen, historyOpen]);

  const updateDock = (next: DockLayout) => {
    setDock(next);
    api.saveDockLayout(next).catch(() => {});
  };

  // Global pointer listeners while dragging a widget
  useEffect(() => {
    if (!drag) return;

    const computeDropTarget = (
      cx: number,
      cy: number
    ): { side: "left" | "right"; index: number } | null => {
      const cols: { side: "left" | "right"; el: HTMLElement | null }[] = [
        { side: "left", el: leftColRef.current },
        { side: "right", el: rightColRef.current },
      ];

      // Allow generous horizontal hit zone around each dock column
      for (const { side, el } of cols) {
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (cx >= rect.left - 36 && cx <= rect.right + 36) {
          const cards = Array.from(
            el.querySelectorAll<HTMLElement>("[data-dock-card]")
          );
          let insertIdx = cards.length;
          for (let i = 0; i < cards.length; i++) {
            const cRect = cards[i].getBoundingClientRect();
            const midY = cRect.top + cRect.height / 2;
            if (cy < midY) {
              insertIdx = i;
              break;
            }
          }
          return { side, index: insertIdx };
        }
      }
      return null;
    };

    const onMove = (e: PointerEvent) => {
      setDrag((prev) => {
        if (!prev) return null;
        const moved =
          prev.active ||
          Math.hypot(e.clientX - prev.startX, e.clientY - prev.startY) > 5;
        if (moved) {
          const target = computeDropTarget(e.clientX, e.clientY);
          setDropTarget(target);
        }
        return { ...prev, x: e.clientX, y: e.clientY, active: moved };
      });
    };

    const onUp = () => {
      const currentTarget = dropTargetRef.current;
      const currentDock = dockRef.current;
      if (drag.active && currentTarget) {
        const draggedId = drag.id;
        const sourceSide: "left" | "right" = currentDock.left.includes(draggedId)
          ? "left"
          : "right";
        const sourceIdx =
          sourceSide === "left"
            ? currentDock.left.indexOf(draggedId)
            : currentDock.right.indexOf(draggedId);

        const nextLeft = currentDock.left.filter((w) => w !== draggedId);
        const nextRight = currentDock.right.filter((w) => w !== draggedId);
        const nextHidden = currentDock.hidden.filter((w) => w !== draggedId);

        let targetIdx = currentTarget.index;
        if (sourceSide === currentTarget.side && sourceIdx !== -1 && sourceIdx < targetIdx) {
          targetIdx -= 1;
        }

        const arr = currentTarget.side === "left" ? nextLeft : nextRight;
        const clamped = Math.max(0, Math.min(arr.length, targetIdx));
        arr.splice(clamped, 0, draggedId);

        updateDock({ left: nextLeft, right: nextRight, hidden: nextHidden });
      }
      setDrag(null);
      setDropTarget(null);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [drag?.id, drag?.active]);

  const toggleWidget = (id: WidgetId) => {
    const isHidden = dock.hidden.includes(id);
    if (isHidden) {
      const targetSide =
        id === "links" || id === "counter" || id === "dimmer" ? "left" : "right";
      updateDock({
        left: targetSide === "left" ? [...dock.left, id] : dock.left,
        right: targetSide === "right" ? [...dock.right, id] : dock.right,
        hidden: dock.hidden.filter((w) => w !== id),
      });
    } else {
      updateDock({
        left: dock.left.filter((w) => w !== id),
        right: dock.right.filter((w) => w !== id),
        hidden: [...dock.hidden, id],
      });
    }
  };

  const toggleUsageMode = () => {
    setUsageShowRemaining((v) => {
      const next = !v;
      try {
        localStorage.setItem("spinset_usage_remaining", String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  // Memo operations
  const saveNotesList = (nextNotes: NoteItem[]) => {
    setData((prev) => (prev ? { ...prev, notes: nextNotes } : prev));
    api.saveNotes(nextNotes).catch(() => {});
  };

  const handleAddMemo = (content: string) => {
    if (!data) return;
    const newMemo: NoteItem = {
      id: crypto.randomUUID(),
      title: "",
      content,
      updatedAt: new Date().toISOString(),
      archived: false,
      archivedAt: null,
    };
    saveNotesList([newMemo, ...data.notes]);
  };

  const handleArchiveMemo = (id: string) => {
    if (!data) return;
    const now = new Date().toISOString();
    saveNotesList(
      data.notes.map((n) =>
        n.id === id ? { ...n, archived: true, archivedAt: now } : n
      )
    );
  };

  const handleRestoreMemo = (id: string) => {
    if (!data) return;
    saveNotesList(
      data.notes.map((n) =>
        n.id === id ? { ...n, archived: false, archivedAt: null } : n
      )
    );
  };

  const handleDeleteMemoPermanent = (id: string) => {
    if (!data) return;
    saveNotesList(data.notes.filter((n) => n.id !== id));
  };

  const handleCopyMemo = async (note: NoteItem) => {
    try {
      await navigator.clipboard.writeText(note.content);
      setCopiedMemoId(note.id);
      window.setTimeout(() => setCopiedMemoId(null), 1200);
    } catch {
      // ignore
    }
  };

  if (!data) return null;

  const activeMemos = data.notes.filter((n) => !n.archived);
  const archivedMemos = data.notes.filter((n) => n.archived);
  const nowMs = Date.now();

  const widgetMeta: Record<
    WidgetId,
    { title: string; icon: React.ReactNode }
  > = {
    links: { title: "Link", icon: <Bookmark className="h-3.5 w-3.5" /> },
    counter: { title: "Count", icon: <Hash className="h-3.5 w-3.5" /> },
    dimmer: { title: "Dimmer", icon: <Moon className="h-3.5 w-3.5" /> },
    usage: { title: "Usage", icon: <Activity className="h-3.5 w-3.5" /> },
    memo: { title: "Memo", icon: <NotebookPen className="h-3.5 w-3.5" /> },
  };

  const renderWidgetHeaderRight = (id: WidgetId) => {
    if (id === "links") {
      return (
        <button
          onClick={() => setLinkManageMode((v) => !v)}
          className={`rounded p-1 transition ${
            linkManageMode
              ? "bg-indigo-500/25 text-indigo-200"
              : "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          }`}
          title="新增或移除連結"
        >
          <Settings className="h-3 w-3" />
        </button>
      );
    }
    if (id === "usage") {
      return (
        <>
          <button
            onClick={toggleUsageMode}
            className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-400 hover:text-zinc-100"
            title="切換顯示「剩餘 % (100→0)」或「已用 % (0→100)」"
          >
            {usageShowRemaining ? "剩餘" : "已用"}
          </button>
          <button
            onClick={() => api.refreshStaleAccounts(true)}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            title="依序更新全部啟用帳號"
          >
            <RefreshCw className="h-3 w-3" />
          </button>
          <button
            onClick={() => setSettingsOpen(true)}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            title="管理帳號與網址"
          >
            <Settings className="h-3 w-3" />
          </button>
        </>
      );
    }
    if (id === "memo") {
      return (
        <button
          onClick={() => setHistoryOpen(true)}
          className="flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          title="檢視已封存的 Memo 歷史紀錄"
        >
          <History className="h-3 w-3" />
          {archivedMemos.length > 0 && <span>{archivedMemos.length}</span>}
        </button>
      );
    }
    return null;
  };

  const renderWidgetBody = (id: WidgetId) => {
    switch (id) {
      case "links":
        return (
          <LinksPanel
            links={data.links}
            manageMode={linkManageMode}
            onLinksChange={(links) =>
              setData((prev) => (prev ? { ...prev, links } : prev))
            }
          />
        );
      case "counter":
        return (
          <CounterPanel
            text={data.counterText}
            onChangeText={(counterText) =>
              setData((prev) => (prev ? { ...prev, counterText } : prev))
            }
          />
        );
      case "dimmer":
        return (
          <DimmerPanel
            dimmer={
              data.dimmer ?? {
                enabled: false,
                opacityPercent: 30,
                excludeFromCapture: true,
                keepOnTop: true,
              }
            }
            onChange={(dimmer) =>
              setData((prev) => (prev ? { ...prev, dimmer } : prev))
            }
          />
        );
      case "usage":
        return (
          <UsagePanel
            accounts={data.accounts}
            showRemaining={usageShowRemaining}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        );
      case "memo":
        return <MemoComposer onAddMemo={handleAddMemo} />;
    }
  };

  const renderDockColumn = (side: "left" | "right", items: WidgetId[]) => {
    const isDragActive = Boolean(drag?.active);
    const colHighlight = isDragActive && dropTarget?.side === side;

    return (
      <aside
        ref={side === "left" ? leftColRef : rightColRef}
        onClick={(e) => e.stopPropagation()}
        className={`flex flex-col gap-3 shrink-0 min-h-[160px] transition-colors rounded-2xl p-1 ${
          side === "left" ? "w-[275px]" : "w-[305px]"
        } ${colHighlight ? "bg-indigo-500/10 ring-1 ring-indigo-500/35" : ""}`}
      >
        {items.map((id, idx) => {
          const isBeingDragged = drag?.active && drag.id === id;
          const showLineBefore =
            isDragActive &&
            dropTarget?.side === side &&
            dropTarget.index === idx;
          const showLineAfter =
            isDragActive &&
            dropTarget?.side === side &&
            dropTarget.index === idx + 1 &&
            idx === items.length - 1;

          return (
            <div key={id} data-dock-card={id} className="relative">
              {showLineBefore && (
                <div className="mb-2 h-1 rounded-full bg-indigo-400 shadow-[0_0_8px_rgba(129,140,248,0.85)]" />
              )}

              <div
                className={`rounded-2xl border border-zinc-700/70 bg-zinc-950/90 backdrop-blur-xl shadow-[0_14px_38px_rgba(0,0,0,0.6)] overflow-hidden transition ${
                  isBeingDragged ? "opacity-35 scale-[0.98]" : ""
                }`}
              >
                {/* Pointer-draggable header */}
                <div
                  onPointerDown={(e) => {
                    if (
                      e.button !== 0 ||
                      (e.target as HTMLElement).closest("button, input, textarea")
                    ) {
                      return;
                    }
                    e.preventDefault();
                    setDrag({
                      id,
                      x: e.clientX,
                      y: e.clientY,
                      startX: e.clientX,
                      startY: e.clientY,
                      active: false,
                    });
                  }}
                  className="flex h-8 cursor-grab active:cursor-grabbing items-center justify-between border-b border-zinc-800/80 bg-zinc-900/75 px-2.5 select-none"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                    <GripVertical className="h-3 w-3 text-zinc-500" />
                    <span className="text-indigo-400">{widgetMeta[id].icon}</span>
                    <span>{widgetMeta[id].title}</span>
                  </div>
                  <div className="flex items-center gap-0.5">
                    {renderWidgetHeaderRight(id)}
                    <button
                      onClick={() => toggleWidget(id)}
                      className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                      title="收起此工具"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                {/* Body */}
                <div className="p-2.5">{renderWidgetBody(id)}</div>
              </div>

              {showLineAfter && (
                <div className="mt-2 h-1 rounded-full bg-indigo-400 shadow-[0_0_8px_rgba(129,140,248,0.85)]" />
              )}
            </div>
          );
        })}

        {items.length === 0 && isDragActive && (
          <div className="flex h-24 items-center justify-center rounded-2xl border border-dashed border-indigo-400/50 bg-indigo-500/10 text-xs text-indigo-200">
            放開以移到此側
          </div>
        )}
      </aside>
    );
  };

  return (
    <div
      onClick={() => {
        if (!settingsOpen && !historyOpen && !drag?.active) {
          api.hideMainWindow();
        }
      }}
      className="flex h-screen w-screen flex-col overflow-hidden bg-black/30 backdrop-blur-[2px] text-zinc-100 select-none"
    >
      {/* Top Horizontal HUD Bar */}
      <header className="flex shrink-0 justify-center pt-3 pb-2 px-4">
        <div
          onClick={(e) => e.stopPropagation()}
          className="flex items-center gap-1.5 rounded-2xl border border-zinc-700/75 bg-zinc-950/92 px-3 py-1.5 shadow-[0_12px_36px_rgba(0,0,0,0.7)] backdrop-blur-xl"
        >
          <div className="flex items-center gap-2 pr-2 border-r border-zinc-800">
            <div className="flex h-5 w-5 items-center justify-center rounded-md bg-gradient-to-br from-indigo-500 to-emerald-500 text-[10px] font-bold text-white">
              S
            </div>
            <span className="text-xs font-semibold tracking-tight text-zinc-100">
              Spinset
            </span>
            <span className="rounded bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
              {data.settings.hotkey}
            </span>
          </div>

          {/* 4 Widget Toggle Pills */}
          <div className="flex items-center gap-1">
            {ALL_WIDGETS.map((id) => {
              const visible = !dock.hidden.includes(id);
              return (
                <button
                  key={id}
                  onClick={() => toggleWidget(id)}
                  className={`flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium transition ${
                    visible
                      ? "bg-indigo-600/90 text-white shadow-sm"
                      : "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                  }`}
                >
                  {widgetMeta[id].icon}
                  <span>{widgetMeta[id].title}</span>
                </button>
              );
            })}
          </div>

          {/* Global Controls */}
          <div className="flex items-center gap-1 pl-2 border-l border-zinc-800">
            <button
              onClick={() => updateDock(DEFAULT_DOCK)}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              title="重設左右工具順序"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setSettingsOpen(true)}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              title="設定與多帳號管理"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => api.hideMainWindow()}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              title="收起 (Esc)"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* 3-Column Stage: Left List | Center Memo Feed | Right List */}
      <main className="flex flex-1 min-h-0 items-start justify-between gap-5 px-5 pt-2 pb-5 overflow-hidden">
        {renderDockColumn("left", dock.left)}

        {/* Center Memo Feed */}
        <section className="flex-1 min-w-0 max-w-xl mx-auto flex flex-col gap-2.5 max-h-full overflow-y-auto custom-scroll px-1">
          {activeMemos.map((memo) => (
            <div
              key={memo.id}
              onClick={(e) => e.stopPropagation()}
              className="group flex items-start justify-between gap-3 rounded-2xl border border-zinc-700/65 bg-zinc-950/88 px-4 py-3 shadow-[0_10px_30px_rgba(0,0,0,0.5)] backdrop-blur-xl hover:border-zinc-600/80 transition select-text"
            >
              <div className="min-w-0 flex-1">
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-zinc-100">
                  {memo.content}
                </p>
                <div className="mt-1 text-[10px] text-zinc-500">
                  {formatRelativeAge(memo.updatedAt, nowMs)}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1 pt-0.5">
                <button
                  onClick={() => handleCopyMemo(memo)}
                  className="opacity-0 group-hover:opacity-100 rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 transition"
                  title="複製內容"
                >
                  {copiedMemoId === memo.id ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  onClick={() => handleArchiveMemo(memo.id)}
                  className="rounded-lg border border-zinc-800 bg-zinc-900/80 p-1.5 text-zinc-400 hover:border-amber-500/40 hover:bg-amber-500/15 hover:text-amber-300 transition"
                  title="封存此 Memo（移至歷史紀錄）"
                >
                  <Archive className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </section>

        {renderDockColumn("right", dock.right)}
      </main>

      {/* Floating Drag Ghost while Pointer-Dragging */}
      {drag?.active && (
        <div
          style={{ left: drag.x + 12, top: drag.y - 16 }}
          className="pointer-events-none fixed z-[900] flex items-center gap-2 rounded-xl border border-indigo-400/70 bg-zinc-950/95 px-3 py-1.5 text-xs font-semibold text-indigo-100 shadow-2xl backdrop-blur-xl"
        >
          <GripVertical className="h-3.5 w-3.5 text-indigo-400" />
          {widgetMeta[drag.id].icon}
          <span>{widgetMeta[drag.id].title}</span>
        </div>
      )}

      {/* Separate Popup Modals */}
      {historyOpen && (
        <MemoHistoryModal
          archivedNotes={archivedMemos}
          onRestore={handleRestoreMemo}
          onDeletePermanent={handleDeleteMemoPermanent}
          onClose={() => setHistoryOpen(false)}
        />
      )}

      {settingsOpen && (
        <SettingsPanel
          data={data}
          onDataUpdated={setData}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}

export default App;
