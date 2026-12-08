import { useState } from "react";
import {
  ExternalLink,
  Eye,
  Keyboard,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api";
import {
  PROVIDER_META,
  type AccountConfig,
  type AppData,
  type AppSettings,
  type Provider,
} from "../types";

interface SettingsPanelProps {
  data: AppData;
  onDataUpdated: (next: AppData) => void;
  onClose: () => void;
}

const COLOR_PRESETS = [
  "#d97757",
  "#4e8df5",
  "#10b981",
  "#a855f7",
  "#f59e0b",
  "#ec4899",
];

export function SettingsPanel({
  data,
  onDataUpdated,
  onClose,
}: SettingsPanelProps) {
  const [settings, setSettings] = useState<AppSettings>(data.settings);
  const [recordingHotkey, setRecordingHotkey] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [snippetAccId, setSnippetAccId] = useState<string | null>(null);

  // Account editor state
  const [showAccForm, setShowAccForm] = useState(false);
  const [editingAccId, setEditingAccId] = useState<string>("");
  const [accProvider, setAccProvider] = useState<Provider>("claude");
  const [accLabel, setAccLabel] = useState("");
  const [accColor, setAccColor] = useState(PROVIDER_META.claude.defaultColor);
  const [accUrl, setAccUrl] = useState(PROVIDER_META.claude.defaultUrl);
  const [accTtl, setAccTtl] = useState(5);
  const [accAutoRefresh, setAccAutoRefresh] = useState(true);
  const [accEnabled, setAccEnabled] = useState(true);

  const notify = (msg: string, isError = false) => {
    if (isError) {
      setErrorMsg(msg);
      setStatusMsg(null);
    } else {
      setStatusMsg(msg);
      setErrorMsg(null);
    }
    window.setTimeout(() => {
      setStatusMsg(null);
      setErrorMsg(null);
    }, 3500);
  };

  const handleRecordKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!recordingHotkey) return;
    e.preventDefault();
    e.stopPropagation();

    const key = e.key;
    if (["Control", "Alt", "Shift", "Meta"].includes(key)) return;

    const parts: string[] = [];
    if (e.ctrlKey) parts.push("Ctrl");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");
    if (e.metaKey) parts.push("Super");
    if (parts.length === 0) return;

    let mainKey = key;
    if (key === " ") mainKey = "Space";
    else if (key.length === 1) mainKey = key.toUpperCase();
    parts.push(mainKey);

    setSettings((prev) => ({ ...prev, hotkey: parts.join("+") }));
    setRecordingHotkey(false);
  };

  const handleSaveSettings = async () => {
    try {
      const updated = await api.saveSettings(settings);
      onDataUpdated(updated);
      notify("設定已儲存並套用");
    } catch (err) {
      notify(String(err), true);
    }
  };

  const openNewAccountForm = (provider: Provider = "claude") => {
    setEditingAccId("");
    setAccProvider(provider);
    setAccLabel(
      `${PROVIDER_META[provider].name} 帳號 ${data.accounts.length + 1}`
    );
    setAccColor(PROVIDER_META[provider].defaultColor);
    setAccUrl(PROVIDER_META[provider].defaultUrl);
    setAccTtl(settings.defaultTtlMinutes);
    setAccAutoRefresh(true);
    setAccEnabled(true);
    setShowAccForm(true);
  };

  const openEditAccountForm = (acc: AccountConfig) => {
    setEditingAccId(acc.id);
    setAccProvider(acc.provider);
    setAccLabel(acc.label);
    setAccColor(acc.color);
    setAccUrl(acc.url);
    setAccTtl(acc.ttlMinutes);
    setAccAutoRefresh(acc.autoRefreshOnShow);
    setAccEnabled(acc.enabled);
    setShowAccForm(true);
  };

  const handleProviderSelect = (p: Provider) => {
    setAccProvider(p);
    if (!editingAccId) {
      setAccUrl(PROVIDER_META[p].defaultUrl);
      setAccColor(PROVIDER_META[p].defaultColor);
    }
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accLabel.trim()) return;
    try {
      const existing = data.accounts.find((a) => a.id === editingAccId);
      const updated = await api.upsertAccount({
        id: editingAccId,
        provider: accProvider,
        label: accLabel.trim(),
        color: accColor,
        url: accUrl.trim() || PROVIDER_META[accProvider].defaultUrl,
        enabled: accEnabled,
        autoRefreshOnShow: accAutoRefresh,
        ttlMinutes: Math.max(1, Number(accTtl) || 5),
        usage: existing?.usage ?? {
          fiveHour: { percent: null, resetText: null, resetsAt: null },
          weekly: { percent: null, resetText: null, resetsAt: null },
          status: "idle",
          statusMessage: null,
          lastUpdatedAt: null,
          lastAttemptAt: null,
          rawSnippet: null,
          source: "none",
        },
      });
      onDataUpdated(updated);
      setShowAccForm(false);
      notify(editingAccId ? "帳號設定已更新" : "已新增帳號，請點「登入/檢視」完成登入");
    } catch (err) {
      notify(String(err), true);
    }
  };

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[999] flex items-center justify-center bg-black/55 backdrop-blur-sm p-6"
    >
      <div className="flex max-h-[84vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-700/80 bg-zinc-950/96 shadow-2xl">
        {/* Modal Header */}
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-900/80 px-4">
          <span className="text-sm font-semibold text-zinc-100">
            Spinset 設定與多帳號管理
          </span>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 custom-scroll">
          {statusMsg && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-3 py-1.5 text-xs text-emerald-200">
              {statusMsg}
            </div>
          )}
          {errorMsg && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/15 px-3 py-1.5 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {/* Multi-Account Section */}
          <section className="rounded-xl border border-zinc-800/90 bg-zinc-900/60 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-semibold text-zinc-100">
                  AI 多帳號管理（獨立 Profile 隔離）
                </h3>
                <p className="text-[11px] text-zinc-400">
                  點「登入/檢視」會暫時收起全螢幕層並開啟該帳號獨立登入視窗，登入後自動同步數值。
                </p>
              </div>
              <button
                onClick={() => openNewAccountForm("claude")}
                className="flex items-center gap-1 rounded-lg bg-indigo-600/90 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
              >
                <Plus className="h-3.5 w-3.5" />
                新增帳號
              </button>
            </div>

            {showAccForm && (
              <form
                onSubmit={handleSaveAccount}
                className="rounded-lg border border-zinc-700 bg-zinc-950/90 p-3 space-y-2.5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <label className="space-y-1">
                    <span className="text-[11px] text-zinc-400">平台</span>
                    <select
                      value={accProvider}
                      onChange={(e) =>
                        handleProviderSelect(e.target.value as Provider)
                      }
                      className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100"
                    >
                      <option value="claude">Claude</option>
                      <option value="gemini">Gemini</option>
                      <option value="antigravity">Antigravity</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] text-zinc-400">帳號別名</span>
                    <input
                      required
                      value={accLabel}
                      onChange={(e) => setAccLabel(e.target.value)}
                      className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100"
                    />
                  </label>

                  <label className="space-y-1 sm:col-span-2">
                    <span className="text-[11px] text-zinc-400">用量參考網址</span>
                    <input
                      required
                      value={accUrl}
                      onChange={(e) => setAccUrl(e.target.value)}
                      className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 font-mono"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] text-zinc-400">
                      逾時更新間隔（分鐘）
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={1440}
                      value={accTtl}
                      onChange={(e) => setAccTtl(Number(e.target.value))}
                      className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100"
                    />
                  </label>

                  <div className="space-y-1">
                    <span className="text-[11px] text-zinc-400">標記顏色</span>
                    <div className="flex items-center gap-2 pt-1">
                      {COLOR_PRESETS.map((c) => (
                        <button
                          type="button"
                          key={c}
                          onClick={() => setAccColor(c)}
                          className={`h-5 w-5 rounded-full transition ${
                            accColor === c ? "ring-2 ring-white scale-110" : "opacity-75"
                          }`}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-zinc-300">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={accEnabled}
                      onChange={(e) => setAccEnabled(e.target.checked)}
                    />
                    在用量視窗顯示
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={accAutoRefresh}
                      onChange={(e) => setAccAutoRefresh(e.target.checked)}
                    />
                    展開且逾時自動背景擷取
                  </label>
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAccForm(false)}
                    className="rounded-lg px-3 py-1 text-xs text-zinc-400 hover:bg-zinc-800"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-500"
                  >
                    儲存帳號
                  </button>
                </div>
              </form>
            )}

            <div className="space-y-1.5">
              {data.accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-2.5 py-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: acc.color }}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-100">
                          <span className="truncate">{acc.label}</span>
                          <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
                            {PROVIDER_META[acc.provider].name}
                          </span>
                          <span className="text-[10px] text-zinc-500">
                            TTL {acc.ttlMinutes}m
                          </span>
                        </div>
                        <div className="truncate text-[10px] text-zinc-500 max-w-sm">
                          {acc.url}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => api.openAccountWebview(acc.id)}
                        className="flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800"
                      >
                        <ExternalLink className="h-3 w-3" />
                        登入/檢視
                      </button>
                      <button
                        onClick={() => api.refreshAccountNow(acc.id)}
                        className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                        title="測試背景擷取"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                      {acc.usage.rawSnippet && (
                        <button
                          onClick={() =>
                            setSnippetAccId(
                              snippetAccId === acc.id ? null : acc.id
                            )
                          }
                          className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                          title="查看擷取到的頁面文字快照"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        onClick={() => openEditAccountForm(acc)}
                        className="rounded px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800"
                      >
                        編輯
                      </button>
                      <button
                        onClick={async () => {
                          try {
                            await api.clearAccountProfile(acc.id);
                            notify(`已清除 ${acc.label} 登入狀態`);
                          } catch (e) {
                            notify(String(e), true);
                          }
                        }}
                        className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-amber-300"
                        title="清除此帳號登入資料"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={async () => {
                          const updated = await api.deleteAccount(acc.id);
                          onDataUpdated(updated);
                          notify(`已刪除 ${acc.label}`);
                        }}
                        className="rounded p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-rose-400"
                        title="刪除帳號"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  {snippetAccId === acc.id && acc.usage.rawSnippet && (
                    <pre className="mt-2 max-h-28 overflow-auto rounded border border-zinc-800 bg-black/60 p-2 text-[10px] text-zinc-400 whitespace-pre-wrap">
                      {acc.usage.rawSnippet}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* General Settings Section */}
          <section className="rounded-xl border border-zinc-800/90 bg-zinc-900/60 p-3.5 space-y-3">
            <h3 className="text-xs font-semibold text-zinc-100">
              快捷鍵、全螢幕層與排程設定
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="space-y-1">
                <span className="text-[11px] text-zinc-400">全域喚出快捷鍵</span>
                <button
                  type="button"
                  onClick={() => setRecordingHotkey(true)}
                  onKeyDown={handleRecordKeyDown}
                  onBlur={() => setRecordingHotkey(false)}
                  className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 font-mono text-xs transition ${
                    recordingHotkey
                      ? "border-indigo-400 bg-indigo-500/20 text-indigo-100"
                      : "border-zinc-700 bg-zinc-950 text-zinc-100"
                  }`}
                >
                  <span>
                    {recordingHotkey ? "請按下組合鍵..." : settings.hotkey}
                  </span>
                  <Keyboard className="h-3.5 w-3.5 text-zinc-400" />
                </button>
              </div>

              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">預設快取逾時（分鐘）</span>
                <input
                  type="number"
                  min={1}
                  max={1440}
                  value={settings.defaultTtlMinutes}
                  onChange={(e) =>
                    setSettings((s) => ({
                      ...s,
                      defaultTtlMinutes: Math.max(1, Number(e.target.value) || 5),
                    }))
                  }
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">防重複冷卻（秒）</span>
                <input
                  type="number"
                  min={10}
                  max={600}
                  value={settings.minCooldownSeconds}
                  onChange={(e) =>
                    setSettings((s) => ({
                      ...s,
                      minCooldownSeconds: Math.max(10, Number(e.target.value) || 45),
                    }))
                  }
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">背景擷取超時（秒）</span>
                <input
                  type="number"
                  min={8}
                  max={60}
                  value={settings.captureTimeoutSeconds}
                  onChange={(e) =>
                    setSettings((s) => ({
                      ...s,
                      captureTimeoutSeconds: Math.max(8, Number(e.target.value) || 18),
                    }))
                  }
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-zinc-300 pt-1">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.hideOnBlur}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, hideOnBlur: e.target.checked }))
                  }
                />
                失焦時自動收起
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.followCursorMonitor}
                  onChange={(e) =>
                    setSettings((s) => ({
                      ...s,
                      followCursorMonitor: e.target.checked,
                    }))
                  }
                />
                跟隨滑鼠所在螢幕展開
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.autostart}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, autostart: e.target.checked }))
                  }
                />
                開機自動背景啟動
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.useOffscreenCapture}
                  onChange={(e) =>
                    setSettings((s) => ({
                      ...s,
                      useOffscreenCapture: e.target.checked,
                    }))
                  }
                />
                螢幕外視窗擷取（防 SPA 節流）
              </label>
            </div>

            <div className="flex justify-end pt-1">
              <button
                onClick={handleSaveSettings}
                className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
              >
                <Save className="h-3.5 w-3.5" />
                儲存並套用
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
