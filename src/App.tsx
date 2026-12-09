import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  Activity,
  Archive,
  ArrowLeftRight,
  ArrowUpToLine,
  BellRing,
  Bookmark,
  Check,
  ChevronDown,
  Coffee,
  Copy,
  Dices,
  FolderOpen,
  GripVertical,
  Hash,
  LayoutGrid,
  Moon,
  Pin,
  Pipette,
  RefreshCw,
  Settings,
  Timer,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { api } from "./api";
import type {
  AppData,
  ConvertOptions,
  DockLayout,
  NoteItem,
  TimerSnapshot,
  WidgetId,
} from "./types";
import { UsagePanel } from "./components/UsagePanel";
import { MemoComposer, MemoHistoryModal } from "./components/NotesPanel";
import { CounterPanel } from "./components/CounterPanel";
import { LinksPanel } from "./components/LinksPanel";
import { DimmerPanel } from "./components/DimmerPanel";
import { ColorPickerPanel } from "./components/ColorPickerPanel";
import { AudioPanel } from "./components/AudioPanel";
import { RandomPanel } from "./components/RandomPanel";
import { TimerPanel, formatMmSs } from "./components/TimerPanel";
import {
  ConvertModal,
  ConvertPanel,
  DEFAULT_CONVERT_OPTIONS,
} from "./components/ConvertPanel";
import { AiQuickChat } from "./components/AiQuickChat";
import { SettingsPanel } from "./components/SettingsPanel";
import { formatRelativeAge } from "./utils/textStats";

const ALL_WIDGETS: WidgetId[] = [
  "links",
  "counter",
  "dimmer",
  "rnd",
  "usage",
  "audio",
  "picker",
  "timer",
  "convert",
];

const LEFT_DEFAULTS: WidgetId[] = ["links", "counter", "dimmer", "rnd"];
const RIGHT_DEFAULTS: WidgetId[] = [
  "usage",
  "audio",
  "picker",
  "timer",
  "convert",
];

const DEFAULT_DOCK: DockLayout = {
  left: LEFT_DEFAULTS,
  right: RIGHT_DEFAULTS,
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
      if (LEFT_DEFAULTS.includes(w)) left.push(w);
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
  const [convertModalOpen, setConvertModalOpen] = useState(false);
  const [convertOptions, setConvertOptions] = useState<ConvertOptions>(
    DEFAULT_CONVERT_OPTIONS
  );
  const [toolsDrawerOpen, setToolsDrawerOpen] = useState(false);
  const [aiChatActive, setAiChatActive] = useState(false);
  const [linkManageMode, setLinkManageMode] = useState(false);
  const [audioRefreshNonce, setAudioRefreshNonce] = useState(0);
  const [keepAwake, setKeepAwake] = useState(false);
  const [counterText, setCounterText] = useState("");
  const [timer, setTimer] = useState<TimerSnapshot>({
    running: false,
    ringing: false,
    label: "",
    remainingSeconds: 0,
    totalSeconds: 0,
  });
  const [usageShowRemaining, setUsageShowRemaining] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("spinset_usage_remaining");
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  });
  const [copiedMemoId, setCopiedMemoId] = useState<string | null>(null);
  const [editingMemoId, setEditingMemoId] = useState<string | null>(null);
  const [editingMemoDraft, setEditingMemoDraft] = useState("");
  const [pinningWindow, setPinningWindow] = useState(false);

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
      const [initialData, initialAwake, initialTimer] = await Promise.all([
        api.getAppData(),
        api.getKeepAwake(),
        api.getTimerState(),
      ]);
      if (!active) return;
      setData(initialData);
      setDock(sanitizeDock(initialData.dockLayout));
      setKeepAwake(initialAwake);
      setTimer(initialTimer);
    })();

    const unlistenData = listen<AppData>("data-updated", (event) => {
      setData(event.payload);
    });
    const unlistenAwake = listen<boolean>("keep-awake-changed", (event) => {
      setKeepAwake(event.payload);
    });
    const unlistenTimer = listen<TimerSnapshot>("timer-tick", (event) => {
      setTimer(event.payload);
    });
    const unlistenShown = listen("overlay-shown", () => {
      setCounterText("");
    });
    const unlistenHidden = listen("overlay-hidden", () => {
      setCounterText("");
      setEditingMemoId(null);
    });

    return () => {
      active = false;
      unlistenData.then((fn) => fn());
      unlistenAwake.then((fn) => fn());
      unlistenTimer.then((fn) => fn());
      unlistenShown.then((fn) => fn());
      unlistenHidden.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (editingMemoId) setEditingMemoId(null);
        else if (convertModalOpen) setConvertModalOpen(false);
        else if (settingsOpen) setSettingsOpen(false);
        else if (historyOpen) setHistoryOpen(false);
        else if (toolsDrawerOpen) setToolsDrawerOpen(false);
        else api.hideMainWindow();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editingMemoId, convertModalOpen, settingsOpen, historyOpen, toolsDrawerOpen]);

  const updateDock = (next: DockLayout) => {
    setDock(next);
    api.saveDockLayout(next).catch(() => {});
  };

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
      for (const { side, el } of cols) {
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (cx >= rect.left - 40 && cx <= rect.right + 40) {
          const cards = Array.from(
            el.querySelectorAll<HTMLElement>("[data-dock-card]")
          );
          let insertIdx = cards.length;
          for (let i = 0; i < cards.length; i++) {
            const cRect = cards[i].getBoundingClientRect();
            if (cy < cRect.top + cRect.height / 2) {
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
          setDropTarget(computeDropTarget(e.clientX, e.clientY));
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
        if (
          sourceSide === currentTarget.side &&
          sourceIdx !== -1 &&
          sourceIdx < targetIdx
        ) {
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
      const targetSide = LEFT_DEFAULTS.includes(id) ? "left" : "right";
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

  const toggleKeepAwake = async () => {
    const next = await api.setKeepAwake(!keepAwake);
    setKeepAwake(next);
  };

  const handlePickWindowToPin = async () => {
    if (pinningWindow) return;
    setPinningWindow(true);
    try {
      await api.pickWindowToPin();
    } catch {
      // ignore
    } finally {
      setPinningWindow(false);
    }
  };

  const handleStartEditMemo = (memo: NoteItem) => {
    setEditingMemoId(memo.id);
    setEditingMemoDraft(memo.content);
  };

  const handleSaveEditMemo = (id: string) => {
    if (!data) return;
    const trimmed = editingMemoDraft.trim();
    if (!trimmed) {
      setEditingMemoId(null);
      return;
    }
    const now = new Date().toISOString();
    saveNotesList(
      data.notes.map((n) =>
        n.id === id ? { ...n, content: trimmed, updatedAt: now } : n
      )
    );
    setEditingMemoId(null);
  };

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
      pinned: false,
    };
    saveNotesList([newMemo, ...data.notes]);
  };

  const handleTogglePinMemo = (id: string) => {
    if (!data) return;
    saveNotesList(
      data.notes.map((n) => (n.id === id ? { ...n, pinned: !n.pinned } : n))
    );
  };

  const handleArchiveMemo = (id: string) => {
    if (!data) return;
    const now = new Date().toISOString();
    saveNotesList(
      data.notes.map((n) =>
        n.id === id ? { ...n, archived: true, archivedAt: now, pinned: false } : n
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

  const handleClearArchivedMemos = () => {
    if (!data) return;
    saveNotesList(data.notes.filter((n) => !n.archived));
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

  const activeMemos = data.notes
    .filter((n) => !n.archived)
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  const archivedMemos = data.notes.filter((n) => n.archived);
  const nowMs = Date.now();

  const widgetMeta: Record<
    WidgetId,
    { title: string; icon: React.ReactNode }
  > = {
    links: { title: "Link", icon: <Bookmark className="h-3.5 w-3.5" /> },
    counter: { title: "Count", icon: <Hash className="h-3.5 w-3.5" /> },
    dimmer: { title: "Dimmer", icon: <Moon className="h-3.5 w-3.5" /> },
    rnd: { title: "RND", icon: <Dices className="h-3.5 w-3.5" /> },
    usage: { title: "Usage", icon: <Activity className="h-3.5 w-3.5" /> },
    audio: { title: "Audio", icon: <Volume2 className="h-3.5 w-3.5" /> },
    picker: { title: "Picker", icon: <Pipette className="h-3.5 w-3.5" /> },
    timer: { title: "Timer", icon: <Timer className="h-3.5 w-3.5" /> },
    convert: { title: "Convert", icon: <ArrowLeftRight className="h-3.5 w-3.5" /> },
  };

  const renderWidgetHeaderRight = (id: WidgetId) => {
    if (id === "links") {
      return (
        <button
          onClick={() => setLinkManageMode((v) => !v)}
          className={`rounded-lg p-1 transition ${
            linkManageMode
              ? "bg-[#eca968]/20 text-[#eca968]"
              : "text-zinc-400 hover:bg-white/[0.1] hover:text-white"
          }`}
          title="新增、排序或移除連結"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>
      );
    }
    if (id === "dimmer" && data.dimmer?.enabled) {
      return (
        <button
          onClick={() => api.raiseDimmerNow().catch(() => {})}
          className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.1] hover:text-[#eca968]"
          title="重新將遮罩推至最上層"
        >
          <ArrowUpToLine className="h-3.5 w-3.5" />
        </button>
      );
    }
    if (id === "audio") {
      return (
        <button
          onClick={() => setAudioRefreshNonce((n) => n + 1)}
          className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.1] hover:text-white"
          title="重新掃描音訊裝置"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      );
    }
    if (id === "picker" && (data.recentColors?.length ?? 0) > 0) {
      return (
        <button
          onClick={() => {
            api
              .clearRecentColors()
              .then((updated) => setData(updated))
              .catch(() => {});
          }}
          className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.1] hover:text-rose-300"
          title="清除全部歷史色碼"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      );
    }
    if (id === "convert") {
      return (
        <>
          <button
            onClick={() => api.openConvertOutputDir().catch(() => {})}
            className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.1] hover:text-[#eca968]"
            title="開啟輸出資料夾"
          >
            <FolderOpen className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setConvertModalOpen(true)}
            className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.1] hover:text-white"
            title="進階轉檔模式（支援批次拖曳、壓縮品質與尺寸縮放）"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </>
      );
    }
    if (id === "usage") {
      return (
        <>
          <button
            onClick={toggleUsageMode}
            className="rounded-lg border border-white/[0.12] bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-zinc-200 hover:text-white"
            title="切換顯示「剩餘 % (100→0)」或「已用 % (0→100)」"
          >
            {usageShowRemaining ? "剩餘" : "已用"}
          </button>
          <button
            onClick={() => api.refreshStaleAccounts(true)}
            className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.1] hover:text-white"
            title="依序更新全部啟用帳號"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setSettingsOpen(true)}
            className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.1] hover:text-white"
            title="管理帳號與網址"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </>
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
            text={counterText}
            onChangeText={setCounterText}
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
      case "rnd":
        return <RandomPanel />;
      case "usage":
        return (
          <UsagePanel
            accounts={data.accounts}
            showRemaining={usageShowRemaining}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        );
      case "audio":
        return <AudioPanel refreshNonce={audioRefreshNonce} />;
      case "picker":
        return <ColorPickerPanel recentColors={data.recentColors ?? []} />;
      case "timer":
        return <TimerPanel timer={timer} onTimerUpdate={setTimer} />;
      case "convert":
        return (
          <ConvertPanel
            options={convertOptions}
            onChangeOptions={setConvertOptions}
          />
        );
    }
  };

  const renderDockColumn = (side: "left" | "right", items: WidgetId[]) => {
    const isDragActive = Boolean(drag?.active);
    const colHighlight = isDragActive && dropTarget?.side === side;

    return (
      <aside
        ref={side === "left" ? leftColRef : rightColRef}
        className={`flex flex-col gap-3 shrink-0 max-h-full overflow-y-auto custom-scroll rounded-2xl p-1 transition-colors ${
          side === "left" ? "w-[325px]" : "w-[360px]"
        } ${colHighlight ? "bg-[#eca968]/10 ring-1 ring-[#eca968]/45" : ""}`}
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
            <div key={id} data-dock-card={id} className="relative shrink-0">
              {showLineBefore && (
                <div className="mb-2 h-1 rounded-full bg-[#eca968] shadow-[0_0_8px_rgba(236,169,104,0.75)]" />
              )}

              <div
                onClick={(e) => e.stopPropagation()}
                className={`apple-card rounded-[20px] overflow-hidden transition ${
                  isBeingDragged ? "opacity-35 scale-[0.98]" : ""
                }`}
              >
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
                  className="flex h-9 cursor-grab active:cursor-grabbing items-center justify-between border-b border-white/[0.08] bg-white/[0.04] px-3 select-none"
                >
                  <div className="flex items-center gap-1.5 text-[13px] font-semibold text-zinc-100">
                    <GripVertical className="h-3.5 w-3.5 text-zinc-500" />
                    <span className="text-[#eca968]">{widgetMeta[id].icon}</span>
                    <span>{widgetMeta[id].title}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    {renderWidgetHeaderRight(id)}
                    <button
                      onClick={() => toggleWidget(id)}
                      className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.1] hover:text-white"
                      title="收起此工具"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="p-3">{renderWidgetBody(id)}</div>
              </div>

              {showLineAfter && (
                <div className="mt-2 h-1 rounded-full bg-[#eca968] shadow-[0_0_8px_rgba(236,169,104,0.75)]" />
              )}
            </div>
          );
        })}

        {items.length === 0 && isDragActive && (
          <div className="flex h-24 items-center justify-center rounded-2xl border border-dashed border-[#eca968]/50 bg-[#eca968]/10 text-xs text-[#f5cca2]">
            放開以移到此側
          </div>
        )}
      </aside>
    );
  };

  return (
    <div
      onClick={() => {
        if (toolsDrawerOpen) {
          setToolsDrawerOpen(false);
          return;
        }
        if (!settingsOpen && !historyOpen && !convertModalOpen && !drag?.active) {
          api.hideMainWindow();
        }
      }}
      className="flex h-screen w-screen flex-col overflow-hidden bg-black/20 text-zinc-100 select-none"
    >
      {/* Slim Apple Dynamic-Island Style Top HUD Bar */}
      <header className="relative z-[600] flex shrink-0 justify-center pt-3 pb-2 px-4">
        <div
          onClick={(e) => e.stopPropagation()}
          className="apple-pill relative flex items-center gap-2 rounded-2xl px-3.5 py-1.5"
        >
          {/* Brand + Hotkey */}
          <div className="flex items-center gap-2 pr-2 border-r border-white/[0.1]">
            <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#eca968] text-xs font-bold text-[#1c1917] shadow-sm">
              S
            </div>
            <span className="text-[13px] font-semibold tracking-tight text-zinc-100">
              Spinset
            </span>
            <span className="rounded-lg bg-white/[0.06] border border-white/[0.09] px-2 py-0.5 font-mono text-[11px] text-zinc-300">
              {data.settings.hotkey}
            </span>
          </div>

          {/* Live Timer Pill (Dynamic Island style when countdown is active or ringing) */}
          {(timer.totalSeconds > 0 || timer.ringing) && (
            <button
              onClick={() => {
                if (timer.ringing) {
                  api.dismissTimerAlarm().then(setTimer).catch(() => {});
                } else if (dock.hidden.includes("timer")) {
                  toggleWidget("timer");
                }
              }}
              className={`flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-xs font-semibold transition ${
                timer.ringing
                  ? "bg-[#eca968] text-[#1c1917] shadow-[0_0_16px_rgba(236,169,104,0.6)] animate-pulse"
                  : timer.running
                    ? "bg-[#eca968]/20 border border-[#eca968]/45 font-mono text-[#f5cca2]"
                    : "bg-white/[0.08] font-mono text-zinc-300"
              }`}
              title={
                timer.ringing
                  ? "點擊關閉計時提醒"
                  : timer.label || "倒數計時器"
              }
            >
              {timer.ringing ? (
                <>
                  <BellRing className="h-3.5 w-3.5 animate-bell-shake" />
                  <span>
                    {timer.label ? `${timer.label} 時間到了` : "時間到了！"}
                  </span>
                </>
              ) : (
                <>
                  <Timer className="h-3.5 w-3.5 text-[#eca968]" />
                  <span>{formatMmSs(timer.remainingSeconds)}</span>
                </>
              )}
            </button>
          )}

          {/* Compact Tools Drawer Button */}
          <button
            onClick={() => setToolsDrawerOpen((v) => !v)}
            className={`flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-xs font-medium transition ${
              toolsDrawerOpen
                ? "bg-white/[0.15] text-[#f5cca2]"
                : "bg-white/[0.07] text-zinc-200 hover:bg-white/[0.12]"
            }`}
            title="開啟工具開關選單"
          >
            <LayoutGrid className="h-3.5 w-3.5 text-[#eca968]" />
            <span>工具</span>
            <ChevronDown
              className={`h-3 w-3 transition-transform ${
                toolsDrawerOpen ? "rotate-180" : ""
              }`}
            />
          </button>

          {/* Keep Awake (Caffeine) Toggle */}
          <button
            onClick={toggleKeepAwake}
            className={`flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium transition ${
              keepAwake
                ? "bg-[#eca968] text-[#1c1917] font-semibold shadow-sm"
                : "text-zinc-300 hover:bg-white/[0.08] hover:text-white"
            }`}
            title={
              keepAwake
                ? "防休眠已開啟（螢幕與系統不會自動休眠），點擊關閉"
                : "一鍵防休眠（防止螢幕關閉或電腦進入睡眠）"
            }
          >
            <Coffee className="h-3.5 w-3.5" />
            {keepAwake && <span>防休眠</span>}
          </button>

          {/* Always-on-Top Window Pin Picker */}
          <button
            onClick={handlePickWindowToPin}
            disabled={pinningWindow}
            className="flex items-center gap-1 rounded-xl px-2 py-1 text-xs font-medium text-zinc-300 hover:bg-white/[0.08] hover:text-[#eca968] disabled:opacity-40 transition"
            title="任意視窗置頂釘選器（點擊後點選任一視窗即可置頂或取消置頂）"
          >
            <Pin className="h-3.5 w-3.5" />
          </button>

          {/* Settings + Hide */}
          <div className="flex items-center gap-1 pl-1.5 border-l border-white/[0.1]">
            <button
              onClick={() => {
                setToolsDrawerOpen(false);
                setSettingsOpen(true);
              }}
              className="rounded-xl p-1.5 text-zinc-300 hover:bg-white/[0.1] hover:text-[#eca968]"
              title="開啟設定"
            >
              <Settings className="h-4 w-4" />
            </button>
            <button
              onClick={() => api.hideMainWindow()}
              className="rounded-xl p-1.5 text-zinc-300 hover:bg-white/[0.1] hover:text-white"
              title="收起 (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Floating Tools Toggle Popover */}
          {toolsDrawerOpen && (
            <div className="apple-card absolute left-1/2 top-12 -translate-x-1/2 w-[310px] rounded-2xl p-2.5 shadow-2xl">
              <div className="px-1 pb-2 text-[11px] font-medium text-zinc-400">
                顯示或隱藏桌面工具（拖曳卡片標題可排左右順序）
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {ALL_WIDGETS.map((id) => {
                  const visible = !dock.hidden.includes(id);
                  return (
                    <button
                      key={id}
                      onClick={() => toggleWidget(id)}
                      className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-medium transition ${
                        visible
                          ? "bg-white/[0.11] text-zinc-100 border border-[#eca968]/40"
                          : "bg-white/[0.03] text-zinc-400 border border-white/[0.06] hover:bg-white/[0.07] hover:text-zinc-200"
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <span className={visible ? "text-[#eca968]" : "text-zinc-500"}>
                          {widgetMeta[id].icon}
                        </span>
                        <span>{widgetMeta[id].title}</span>
                      </span>
                      <span
                        className={`h-2 w-2 rounded-full ${
                          visible ? "bg-[#eca968]" : "bg-zinc-600"
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </header>

      <main className="flex flex-1 min-h-0 items-stretch justify-between gap-5 px-5 pt-2 pb-5 overflow-hidden">
        {renderDockColumn("left", dock.left)}

        <section className="flex flex-1 min-w-0 max-w-2xl mx-auto flex-col justify-between gap-3 min-h-0">
          {!aiChatActive && (
            <div className="flex flex-1 min-h-0 flex-col gap-2.5 px-1">
              <MemoComposer
                onAddMemo={handleAddMemo}
                onOpenHistory={() => setHistoryOpen(true)}
              />

              <div className="flex-1 min-h-0 overflow-y-auto custom-scroll space-y-2.5">
                {activeMemos.map((memo) => {
                  const isEditing = editingMemoId === memo.id;
                  const editRows = Math.min(
                    8,
                    Math.max(2, editingMemoDraft.split("\n").length)
                  );
                  return (
                    <div
                      key={memo.id}
                      onClick={(e) => e.stopPropagation()}
                      className={`apple-card group flex items-start justify-between gap-3 rounded-[20px] px-4 py-3.5 transition select-text ${
                        memo.pinned
                          ? "!border-[#eca968]/45 shadow-[0_12px_32px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(236,169,104,0.16)]"
                          : "hover:border-white/[0.2]"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        {isEditing ? (
                          <div className="space-y-2">
                            <textarea
                              autoFocus
                              rows={editRows}
                              value={editingMemoDraft}
                              onChange={(e) => setEditingMemoDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (
                                  e.key === "Enter" &&
                                  !e.shiftKey &&
                                  !e.nativeEvent.isComposing
                                ) {
                                  e.preventDefault();
                                  handleSaveEditMemo(memo.id);
                                } else if (e.key === "Escape") {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setEditingMemoId(null);
                                }
                              }}
                              className="w-full resize-none rounded-xl border border-[#eca968]/60 bg-white/[0.05] p-2.5 text-[14px] leading-relaxed text-zinc-100 outline-none custom-scroll"
                            />
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                onClick={() => setEditingMemoId(null)}
                                className="rounded-lg px-2.5 py-1 text-xs text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200"
                              >
                                取消
                              </button>
                              <button
                                onClick={() => handleSaveEditMemo(memo.id)}
                                className="rounded-lg bg-[#eca968] px-3 py-1 text-xs font-semibold text-[#1c1917] hover:bg-[#f2ba82]"
                              >
                                儲存
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <p
                              onDoubleClick={() => handleStartEditMemo(memo)}
                              title="雙擊編輯內容"
                              className="cursor-text whitespace-pre-wrap break-words text-[14px] leading-relaxed text-zinc-100"
                            >
                              {memo.content}
                            </p>
                            <div className="mt-1.5 flex items-center gap-2 text-[11px] text-zinc-400">
                              {memo.pinned && (
                                <span className="inline-flex items-center gap-0.5 text-[#eca968] font-medium">
                                  <Pin className="h-3 w-3" />
                                  已釘選
                                </span>
                              )}
                              <span>{formatRelativeAge(memo.updatedAt, nowMs)}</span>
                            </div>
                          </>
                        )}
                      </div>

                      {!isEditing && (
                        <div className="flex shrink-0 items-center gap-1 pt-0.5">
                          <button
                            onClick={() => handleCopyMemo(memo)}
                            className="opacity-0 group-hover:opacity-100 rounded-xl p-1.5 text-zinc-300 hover:bg-white/[0.1] hover:text-white transition"
                            title="複製內容"
                          >
                            {copiedMemoId === memo.id ? (
                              <Check className="h-4 w-4 text-emerald-400" />
                            ) : (
                              <Copy className="h-4 w-4" />
                            )}
                          </button>
                          <button
                            onClick={() => handleTogglePinMemo(memo.id)}
                            className={`rounded-xl p-1.5 transition ${
                              memo.pinned
                                ? "border border-[#eca968]/40 bg-[#eca968]/15 text-[#eca968] hover:bg-[#eca968]/25"
                                : "opacity-0 group-hover:opacity-100 text-zinc-400 hover:bg-white/[0.1] hover:text-[#eca968]"
                            }`}
                            title={memo.pinned ? "取消釘選" : "釘選在最上方"}
                          >
                            <Pin className="h-4 w-4" />
                          </button>
                          <button
                            onClick={() => handleArchiveMemo(memo.id)}
                            className="rounded-xl border border-white/[0.1] bg-white/[0.05] p-1.5 text-zinc-300 hover:border-[#eca968]/50 hover:bg-[#eca968]/15 hover:text-[#eca968] transition"
                            title="封存此 Memo（移至歷史紀錄）"
                          >
                            <Archive className="h-4 w-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <AiQuickChat
            aiSettings={
              data.aiChat ?? {
                backend: "agy_cli",
                model: "gemini-4-hydrogen-low",
                effort: "auto",
              }
            }
            sessions={data.chatSessions ?? []}
            onSaveAsMemo={handleAddMemo}
            onChatOpenChange={setAiChatActive}
            onDataUpdated={(chatSessions) =>
              setData((prev) => (prev ? { ...prev, chatSessions } : prev))
            }
          />
        </section>

        {renderDockColumn("right", dock.right)}
      </main>

      {drag?.active && (
        <div
          style={{ left: drag.x + 12, top: drag.y - 16 }}
          className="apple-pill pointer-events-none fixed z-[900] flex items-center gap-2 rounded-xl border-[#eca968]/60 px-3 py-1.5 text-xs font-semibold text-[#f5cca2]"
        >
          <GripVertical className="h-3.5 w-3.5 text-[#eca968]" />
          {widgetMeta[drag.id].icon}
          <span>{widgetMeta[drag.id].title}</span>
        </div>
      )}

      {historyOpen && (
        <MemoHistoryModal
          archivedNotes={archivedMemos}
          onRestore={handleRestoreMemo}
          onDeletePermanent={handleDeleteMemoPermanent}
          onClearAll={handleClearArchivedMemos}
          onClose={() => setHistoryOpen(false)}
        />
      )}

      {convertModalOpen && (
        <ConvertModal
          options={convertOptions}
          customOutputDir={data.settings.convertOutputDir ?? ""}
          onChangeOptions={setConvertOptions}
          onDataUpdated={setData}
          onClose={() => setConvertModalOpen(false)}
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
