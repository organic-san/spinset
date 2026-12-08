import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { api } from "../api";
import type { QuickLink } from "../types";
import { getFaviconUrl } from "../utils/textStats";

interface LinksPanelProps {
  links: QuickLink[];
  manageMode: boolean;
  onLinksChange: (next: QuickLink[]) => void;
}

function FaviconTile({
  link,
  manageMode,
  onDelete,
}: {
  link: QuickLink;
  manageMode: boolean;
  onDelete: () => void;
}) {
  const [imgErr, setImgErr] = useState(false);
  const favicon = getFaviconUrl(link.url);
  const initial = (link.title.trim()[0] || "?").toUpperCase();

  return (
    <div className="relative group">
      <button
        onClick={() => {
          if (manageMode) return;
          api.openQuickLink(
            link.url,
            link.browserProfile,
            link.browserExecutable
          );
        }}
        title={`${link.title}${link.browserProfile ? ` (${link.browserProfile})` : ""}\n${link.url}`}
        className="flex h-11 w-full items-center justify-center rounded-xl border border-zinc-800/90 bg-zinc-900/75 hover:border-indigo-500/60 hover:bg-zinc-800/90 transition"
      >
        {favicon && !imgErr ? (
          <img
            src={favicon}
            alt={link.title}
            onError={() => setImgErr(true)}
            className="h-5 w-5 rounded-sm object-contain"
          />
        ) : (
          <span className="text-xs font-bold text-indigo-300">{initial}</span>
        )}
      </button>

      {manageMode && (
        <button
          onClick={onDelete}
          title={`刪除 ${link.title}`}
          className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-rose-600 text-white shadow hover:bg-rose-500"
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
    <div className="space-y-2">
      {/* Compact icon-only grid */}
      <div className="grid grid-cols-4 gap-2">
        {links.map((link) => (
          <FaviconTile
            key={link.id}
            link={link}
            manageMode={manageMode}
            onDelete={() => handleDelete(link.id)}
          />
        ))}
      </div>

      {/* Inline Add form shown only when manageMode is toggled via header gear */}
      {manageMode && (
        <form
          onSubmit={handleAdd}
          className="space-y-1.5 border-t border-zinc-800/80 pt-2"
        >
          <input
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="網址（自動抓圖示，例：https://github.com）"
            className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-100 outline-none focus:border-indigo-500"
          />
          <div className="flex gap-1.5">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="名稱（選填）"
              className="flex-1 min-w-0 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-100 outline-none"
            />
            <input
              value={browserProfile}
              onChange={(e) => setBrowserProfile(e.target.value)}
              placeholder="Profile"
              title="選填 Chrome/Edge Profile（例如 Profile 1）"
              className="w-20 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-100 outline-none"
            />
            <button
              type="submit"
              className="flex shrink-0 items-center justify-center rounded-lg bg-indigo-600 px-2 py-1 text-white hover:bg-indigo-500"
              title="新增連結"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
