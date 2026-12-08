import { useEffect, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { api } from "../api";
import type { QuickLink } from "../types";
import { getFaviconUrl } from "../utils/textStats";

interface LinksPanelProps {
  links: QuickLink[];
  manageMode: boolean;
  onLinksChange: (next: QuickLink[]) => void;
}

interface LinkDragState {
  index: number;
  title: string;
  x: number;
  y: number;
  startX: number;
  startY: number;
  active: boolean;
}

function FaviconTile({
  link,
  index,
  manageMode,
  isDragged,
  isHoverTarget,
  onStartDrag,
  onDelete,
}: {
  link: QuickLink;
  index: number;
  manageMode: boolean;
  isDragged: boolean;
  isHoverTarget: boolean;
  onStartDrag: (e: React.PointerEvent) => void;
  onDelete: () => void;
}) {
  const [imgErr, setImgErr] = useState(false);
  const favicon = getFaviconUrl(link.url);
  const initial = (link.title.trim()[0] || "?").toUpperCase();

  return (
    <div
      data-link-index={index}
      onPointerDown={(e) => {
        if (!manageMode) return;
        if (e.button !== 0 || (e.target as HTMLElement).closest("button[data-del]")) {
          return;
        }
        onStartDrag(e);
      }}
      className={`relative group flex flex-col items-center min-w-0 rounded-2xl transition ${
        manageMode ? "cursor-grab active:cursor-grabbing" : ""
      } ${isDragged ? "opacity-35 scale-95" : ""} ${
        isHoverTarget ? "ring-2 ring-[#eca968] bg-[#eca968]/10" : ""
      }`}
    >
      <button
        type="button"
        onClick={() => {
          if (manageMode) return;
          api.openQuickLink(
            link.url,
            link.browserProfile,
            link.browserExecutable
          );
        }}
        title={`${link.title}${link.browserProfile ? ` (${link.browserProfile})` : ""}\n${link.url}`}
        className="flex flex-col items-center gap-1 w-full rounded-2xl px-1 py-1.5 hover:bg-white/[0.07] transition"
      >
        <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-white/[0.09] bg-white/[0.05] shadow-sm group-hover:border-[#eca968]/55 group-hover:scale-[1.03] transition">
          {favicon && !imgErr ? (
            <img
              src={favicon}
              alt={link.title}
              draggable={false}
              onError={() => setImgErr(true)}
              className="h-5 w-5 rounded-sm object-contain pointer-events-none"
            />
          ) : (
            <span className="text-sm font-semibold text-[#eca968]">
              {initial}
            </span>
          )}
        </div>
        <span className="w-full truncate text-center text-[10.5px] font-medium text-zinc-300 group-hover:text-zinc-100 leading-tight">
          {link.title}
        </span>
      </button>

      {manageMode && (
        <button
          type="button"
          data-del="true"
          onClick={onDelete}
          title={`刪除 ${link.title}`}
          className="absolute right-1 top-0.5 flex h-4.5 w-4.5 items-center justify-center rounded-full bg-rose-500/90 text-white shadow hover:bg-rose-400"
        >
          <Trash2 className="h-2.5 w-2.5" />
        </button>
      )}
    </div>
  );
}

export function LinksPanel({
  links,
  manageMode,
  onLinksChange,
}: LinksPanelProps) {
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [browserProfile, setBrowserProfile] = useState("");

  const gridRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<LinkDragState | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const linksRef = useRef(links);
  linksRef.current = links;
  const hoverIdxRef = useRef(hoverIdx);
  hoverIdxRef.current = hoverIdx;

  useEffect(() => {
    if (!manageMode) {
      setDrag(null);
      setHoverIdx(null);
    }
  }, [manageMode]);

  useEffect(() => {
    if (!drag) return;

    const findHoverTile = (cx: number, cy: number): number | null => {
      const container = gridRef.current;
      if (!container) return null;
      const tiles = Array.from(
        container.querySelectorAll<HTMLElement>("[data-link-index]")
      );
      for (const tile of tiles) {
        const rect = tile.getBoundingClientRect();
        if (
          cx >= rect.left &&
          cx <= rect.right &&
          cy >= rect.top &&
          cy <= rect.bottom
        ) {
          const idx = Number(tile.dataset.linkIndex);
          return Number.isNaN(idx) ? null : idx;
        }
      }
      return null;
    };

    const onMove = (e: PointerEvent) => {
      setDrag((prev) => {
        if (!prev) return null;
        const active =
          prev.active ||
          Math.hypot(e.clientX - prev.startX, e.clientY - prev.startY) > 5;
        if (active) {
          setHoverIdx(findHoverTile(e.clientX, e.clientY));
        }
        return { ...prev, x: e.clientX, y: e.clientY, active };
      });
    };

    const onUp = () => {
      const target = hoverIdxRef.current;
      if (drag.active && target !== null && target !== drag.index) {
        const next = [...linksRef.current];
        const [moved] = next.splice(drag.index, 1);
        next.splice(target, 0, moved);
        onLinksChange(next);
        api.saveLinks(next).catch(() => {});
      }
      setDrag(null);
      setHoverIdx(null);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [drag?.index, drag?.active, onLinksChange]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    const normalizedUrl = /^https?:\/\//i.test(url.trim())
      ? url.trim()
      : `https://${url.trim()}`;

    let fallbackTitle = title.trim();
    if (!fallbackTitle) {
      try {
        fallbackTitle = new URL(normalizedUrl).hostname.replace(/^www\./, "");
      } catch {
        fallbackTitle = "連結";
      }
    }

    const next: QuickLink[] = [
      ...links,
      {
        id: crypto.randomUUID(),
        title: fallbackTitle,
        url: normalizedUrl,
        category: "常用",
        browserProfile: browserProfile.trim() || null,
        browserExecutable: null,
      },
    ];
    onLinksChange(next);
    await api.saveLinks(next);
    setTitle("");
    setUrl("");
    setBrowserProfile("");
  };

  const handleDelete = async (id: string) => {
    const next = links.filter((l) => l.id !== id);
    onLinksChange(next);
    await api.saveLinks(next);
  };

  return (
    <div className="space-y-2.5">
      {manageMode && links.length > 1 && (
        <div className="text-[11px] text-zinc-400">
          拖曳下方連結圖示可調整順序
        </div>
      )}

      <div ref={gridRef} className="grid grid-cols-3 gap-1.5">
        {links.map((link, idx) => (
          <FaviconTile
            key={link.id}
            link={link}
            index={idx}
            manageMode={manageMode}
            isDragged={Boolean(drag?.active && drag.index === idx)}
            isHoverTarget={Boolean(
              drag?.active && hoverIdx === idx && drag.index !== idx
            )}
            onStartDrag={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDrag({
                index: idx,
                title: link.title,
                x: e.clientX,
                y: e.clientY,
                startX: e.clientX,
                startY: e.clientY,
                active: false,
              });
            }}
            onDelete={() => handleDelete(link.id)}
          />
        ))}
      </div>

      {manageMode && (
        <form
          onSubmit={handleAdd}
          className="space-y-2 border-t border-white/[0.08] pt-2.5"
        >
          <input
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="網址（例：https://github.com）"
            className="w-full rounded-xl border border-white/[0.1] bg-white/[0.04] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-[#eca968]"
          />
          <div className="flex gap-1.5">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="顯示名稱（選填）"
              className="flex-1 min-w-0 rounded-xl border border-white/[0.1] bg-white/[0.04] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-[#eca968]"
            />
            <input
              value={browserProfile}
              onChange={(e) => setBrowserProfile(e.target.value)}
              placeholder="瀏覽器分身"
              title="選填：指定 Chrome/Edge 使用者設定檔資料夾名稱（如 Default 或 Profile 1），留空則以預設瀏覽器開啟"
              className="w-24 rounded-xl border border-white/[0.1] bg-white/[0.04] px-2 py-1.5 text-xs text-zinc-100 outline-none"
            />
            <button
              type="submit"
              className="flex shrink-0 items-center justify-center rounded-xl bg-[#eca968] px-2.5 py-1.5 text-[#1c1917] hover:bg-[#f2ba82]"
              title="新增連結"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </form>
      )}

      {drag?.active && (
        <div
          style={{ left: drag.x + 10, top: drag.y - 14 }}
          className="apple-pill pointer-events-none fixed z-[950] rounded-xl border-[#eca968]/70 px-2.5 py-1 text-xs font-medium text-[#f5cca2]"
        >
          {drag.title}
        </div>
      )}
    </div>
  );
}
