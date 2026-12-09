import { useEffect, useRef, useState } from "react";
import {
  ArrowUpToLine,
  CheckCircle2,
  ExternalLink,
  Eye,
  FolderOpen,
  KeyRound,
  Keyboard,
  Moon,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { api } from "../api";
import {
  PROVIDER_META,
  type AccountConfig,
  type AgyModelOption,
  type AiChatSettings,
  type AppData,
  type AppSettings,
  type DimmerSettings,
  type Provider,
} from "../types";

interface SettingsPanelProps {
  data: AppData;
  onDataUpdated: (next: AppData) => void;
  onClose: () => void;
}

type SettingsTab = "general" | "accounts" | "ai" | "security";

const COLOR_PRESETS = [
  "#eca968",
  "#e08660",
  "#6b9ee8",
  "#52d196",
  "#b492e0",
  "#ec7a88",
];

const AGY_MODEL_FALLBACK: AgyModelOption[] = [
  { id: "default", label: "跟隨 agy CLI 預設模型" },
  { id: "gemini-4-hydrogen-low", label: "Gemini 4 Hydrogen (Low)" },
  { id: "gemini-4-hydrogen-medium", label: "Gemini 4 Hydrogen (Medium)" },
  { id: "gemini-4-hydrogen-high", label: "Gemini 4 Hydrogen (High)" },
  { id: "gemini-4-hydrogen-xhigh", label: "Gemini 4 Hydrogen (XHigh)" },
  { id: "gemini-4-carbon-low", label: "Gemini 4 Carbon (Low)" },
  { id: "gemini-4-carbon-medium", label: "Gemini 4 Carbon (Medium)" },
  { id: "gemini-4-carbon-high", label: "Gemini 4 Carbon (High)" },
  { id: "gemini-4-neon-low", label: "Gemini 4 Neon (Low)" },
  { id: "gemini-4-neon-medium", label: "Gemini 4 Neon (Medium)" },
  { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
  { id: "gemini-4-neon-xhigh", label: "Gemini 4 Neon (XHigh)" },
  { id: "claude-sonnet-5-5-low", label: "Claude Sonnet 5.5 (Low)" },
  { id: "claude-sonnet-5-5-medium", label: "Claude Sonnet 5.5 (Medium)" },
  { id: "claude-sonnet-5-5-high", label: "Claude Sonnet 5.5 (High)" },
  { id: "claude-opus-5-5-low", label: "Claude Opus 5.5 (Low)" },
  { id: "claude-opus-5-5-medium", label: "Claude Opus 5.5 (Medium)" },
  { id: "claude-opus-5-5-high", label: "Claude Opus 5.5 (High)" },
];

const GEMINI_API_FALLBACK: AgyModelOption[] = [
  { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash (gemini-2.5-flash)" },
  { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite (gemini-2.5-flash-lite)" },
  { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro (gemini-2.5-pro)" },
];

type DepthKey = "low" | "medium" | "high" | "xhigh";
const DEPTH_ORDER: DepthKey[] = ["low", "medium", "high", "xhigh"];
const DEPTH_LABELS: Record<DepthKey, string> = {
  low: "Low（快速）",
  medium: "Medium（平衡）",
  high: "High（深度）",
  xhigh: "XHigh（最高推理）",
};

interface GroupedAgyModel {
  baseId: string;
  label: string;
  depths: DepthKey[];
}

function splitAgyModelId(modelId: string): { baseId: string; depth: DepthKey | null } {
  const m = modelId.match(/^(.*)-(low|medium|high|xhigh)$/i);
  if (!m) return { baseId: modelId, depth: null };
  return { baseId: m[1], depth: m[2].toLowerCase() as DepthKey };
}

function groupAgyModels(raw: AgyModelOption[]): GroupedAgyModel[] {
  const map = new Map<string, GroupedAgyModel>();
  for (const item of raw) {
    const { baseId, depth } = splitAgyModelId(item.id);
    const cleanLabel = item.label
      .replace(/\s*\((Low|Medium|High|XHigh)\)\s*$/i, "")
      .trim();
    const existing = map.get(baseId);
    if (existing) {
      if (depth && !existing.depths.includes(depth)) {
        existing.depths.push(depth);
        existing.depths.sort(
          (a, b) => DEPTH_ORDER.indexOf(a) - DEPTH_ORDER.indexOf(b)
        );
      }
    } else {
      map.set(baseId, {
        baseId,
        label: cleanLabel || baseId,
        depths: depth ? [depth] : [],
      });
    }
  }
  return Array.from(map.values());
}

function IosSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
        checked ? "bg-[#eca968]" : "bg-white/15"
      }`}
    >
      <span
        className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform ${
          checked ? "translate-x-5.5" : "translate-x-1"
        }`}
      />
    </button>
  );
}

export function SettingsPanel({
  data,
  onDataUpdated,
  onClose,
}: SettingsPanelProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>("accounts");
  const [settings, setSettings] = useState<AppSettings>(data.settings);
  const [dimmerSettings, setDimmerSettings] = useState<DimmerSettings>(
    data.dimmer ?? {
      enabled: false,
      opacityPercent: 30,
      excludeFromCapture: true,
      keepOnTop: true,
    }
  );
  const [aiSettings, setAiSettings] = useState<AiChatSettings>(
    data.aiChat ?? {
      backend: "agy_cli",
      model: "gemini-4-hydrogen-low",
      effort: "auto",
    }
  );
  const [agyModels, setAgyModels] = useState<AgyModelOption[]>(() => {
    try {
      const cached = localStorage.getItem("spinset_agy_models_cache");
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore
    }
    return AGY_MODEL_FALLBACK;
  });
  const [geminiApiModels, setGeminiApiModels] = useState<AgyModelOption[]>(() => {
    try {
      const cached = localStorage.getItem("spinset_gemini_models_cache");
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore
    }
    return GEMINI_API_FALLBACK;
  });
  const [loadingModels, setLoadingModels] = useState(false);
  const [loadingApiModels, setLoadingApiModels] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [hasApiKey, setHasApiKey] = useState(false);
  const [dataDirPath, setDataDirPath] = useState("");
  const [effectiveConvertDir, setEffectiveConvertDir] = useState("");

  const [recordingHotkey, setRecordingHotkey] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const generalSaveTimerRef = useRef<number | null>(null);
  const settingsRef = useRef<AppSettings>(settings);
  settingsRef.current = settings;
  const [snippetAccId, setSnippetAccId] = useState<string | null>(null);

  const [showAccForm, setShowAccForm] = useState(false);
  const [editingAccId, setEditingAccId] = useState<string>("");
  const [accProvider, setAccProvider] = useState<Provider>("claude");
  const [accLabel, setAccLabel] = useState("");
  const [accColor, setAccColor] = useState(PROVIDER_META.claude.defaultColor);
  const [accUrl, setAccUrl] = useState(PROVIDER_META.claude.defaultUrl);
  const [accTtl, setAccTtl] = useState(5);
  const [accAutoRefresh, setAccAutoRefresh] = useState(true);
  const [accEnabled, setAccEnabled] = useState(true);

  const loadLiveAgyModels = async (showNotice = true) => {
    setLoadingModels(true);
    try {
      const list = await api.fetchAgyModels();
      if (list.length > 0) {
        const next = [{ id: "default", label: "跟隨 agy CLI 預設模型" }, ...list];
        setAgyModels(next);
        try {
          localStorage.setItem("spinset_agy_models_cache", JSON.stringify(next));
        } catch {
          // ignore
        }
        if (showNotice) notify(`已同步 ${list.length} 個 agy 模型`);
      }
    } catch (e) {
      if (showNotice) notify(String(e), true);
    } finally {
      setLoadingModels(false);
    }
  };

  const loadLiveGeminiApiModels = async (showError = false) => {
    setLoadingApiModels(true);
    try {
      const list = await api.fetchGeminiApiModels();
      if (list.length > 0) {
        setGeminiApiModels(list);
        try {
          localStorage.setItem("spinset_gemini_models_cache", JSON.stringify(list));
        } catch {
          // ignore
        }
        if (showError) notify(`已同步 ${list.length} 個 Gemini API 模型`);
      }
    } catch (e) {
      if (showError) notify(String(e), true);
    } finally {
      setLoadingApiModels(false);
    }
  };

  useEffect(() => {
    api.hasGeminiApiKey().then(setHasApiKey).catch(() => {});
    api.getDataDirPath().then(setDataDirPath).catch(() => {});
    api.getConvertOutputDir().then(setEffectiveConvertDir).catch(() => {});
  }, []);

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

    setRecordingHotkey(false);
    applyGeneralSettings({ hotkey: parts.join("+") }, true);
  };

  const persistGeneralNow = async (next: AppSettings, fallbackPrev: AppSettings) => {
    try {
      const updated = await api.saveSettings(next);
      onDataUpdated(updated);
      notify("已即時儲存");
    } catch (err) {
      setSettings(fallbackPrev);
      notify(String(err), true);
    }
  };

  const applyGeneralSettings = (
    patch: Partial<AppSettings>,
    immediate = true
  ) => {
    const prev = settingsRef.current;
    const next: AppSettings = { ...prev, ...patch };
    setSettings(next);

    if (generalSaveTimerRef.current) {
      window.clearTimeout(generalSaveTimerRef.current);
      generalSaveTimerRef.current = null;
    }

    if (immediate) {
      persistGeneralNow(next, prev);
    } else {
      generalSaveTimerRef.current = window.setTimeout(() => {
        generalSaveTimerRef.current = null;
        persistGeneralNow(settingsRef.current, prev);
      }, 350);
    }
  };

  const handleSaveAi = async () => {
    try {
      const updated = await api.saveAiSettings(aiSettings);
      onDataUpdated(updated);
      notify("AI 對話設定已儲存");
    } catch (err) {
      notify(String(err), true);
    }
  };

  const handleSaveApiKey = async () => {
    try {
      const present = await api.saveGeminiApiKey(apiKeyInput);
      setHasApiKey(present);
      setApiKeyInput("");
      if (present) {
        loadLiveGeminiApiModels(false);
      }
      notify(
        present
          ? "API Key 已加密存入 Windows 認證管理員"
          : "已清除 Windows 認證管理員中的 API Key"
      );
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
      notify(editingAccId ? "帳號已更新" : "已新增帳號，請點「登入」完成首次驗證");
    } catch (err) {
      notify(String(err), true);
    }
  };

  const tabs: { id: SettingsTab; label: string; icon: React.ReactNode }[] = [
    { id: "accounts", label: "AI 帳號", icon: <Users className="h-4 w-4" /> },
    { id: "general", label: "一般與排程", icon: <Sliders className="h-4 w-4" /> },
    { id: "ai", label: "AI 對話入口", icon: <Sparkles className="h-4 w-4" /> },
    { id: "security", label: "安全與資料", icon: <Shield className="h-4 w-4" /> },
  ];

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[999] flex items-center justify-center bg-black/25 p-6"
    >
      <div className="apple-card flex h-[78vh] max-h-[680px] w-full max-w-3xl overflow-hidden rounded-[24px]">
        <aside className="flex w-48 shrink-0 flex-col border-r border-white/[0.1] bg-white/[0.03] p-3">
          <div className="px-2.5 pt-1 pb-3 text-sm font-semibold text-zinc-100">
            Spinset 設定
          </div>
          <nav className="space-y-1">
            {tabs.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setActiveTab(t.id)}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium transition ${
                    active
                      ? "bg-white/[0.13] text-[#f5cca2] shadow-sm"
                      : "text-zinc-300 hover:bg-white/[0.06] hover:text-white"
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        <div className="flex flex-1 flex-col min-w-0">
          <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-white/[0.1] px-5">
            <div className="flex items-center gap-3 min-w-0">
              <h2 className="shrink-0 text-sm font-semibold text-zinc-100">
                {tabs.find((t) => t.id === activeTab)?.label}
              </h2>
              {statusMsg && (
                <span className="truncate rounded-lg border border-emerald-400/35 bg-emerald-400/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-200">
                  {statusMsg}
                </span>
              )}
              {errorMsg && (
                <span className="truncate rounded-lg border border-rose-400/35 bg-rose-400/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-200">
                  {errorMsg}
                </span>
              )}
            </div>
            <button
              onClick={onClose}
              className="rounded-xl p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4 custom-scroll">

            {activeTab === "accounts" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-zinc-300">
                    暫時停用的帳號會從面板隱藏並停止抓取，但完整保留設定與登入檔。
                  </p>
                  <button
                    onClick={() => openNewAccountForm("claude")}
                    className="flex shrink-0 items-center gap-1 rounded-xl bg-[#eca968] px-3 py-1.5 text-xs font-semibold text-[#1c1917] hover:bg-[#f2ba82]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新增帳號
                  </button>
                </div>

                {showAccForm && (
                  <form
                    onSubmit={handleSaveAccount}
                    className="rounded-2xl border border-white/[0.12] bg-white/[0.04] p-4 space-y-3"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <label className="space-y-1">
                        <span className="text-zinc-300">平台</span>
                        <select
                          value={accProvider}
                          onChange={(e) =>
                            handleProviderSelect(e.target.value as Provider)
                          }
                          className="w-full rounded-xl border border-white/[0.12] bg-[#2a2a30] px-3 py-2 text-xs text-zinc-100"
                        >
                          <option value="claude">Claude</option>
                          <option value="gemini">Gemini</option>
                          <option value="antigravity">Antigravity</option>
                        </select>
                      </label>

                      <label className="space-y-1">
                        <span className="text-zinc-300">帳號別名</span>
                        <input
                          required
                          value={accLabel}
                          onChange={(e) => setAccLabel(e.target.value)}
                          className="w-full rounded-xl border border-white/[0.12] bg-white/[0.05] px-3 py-2 text-xs text-zinc-100 outline-none focus:border-[#eca968]"
                        />
                      </label>

                      <label className="space-y-1 sm:col-span-2">
                        <span className="text-zinc-300">用量參考網址</span>
                        <input
                          required
                          value={accUrl}
                          onChange={(e) => setAccUrl(e.target.value)}
                          className="w-full rounded-xl border border-white/[0.12] bg-white/[0.05] px-3 py-2 font-mono text-xs text-zinc-100 outline-none focus:border-[#eca968]"
                        />
                      </label>

                      <label className="space-y-1">
                        <span className="text-zinc-300">逾時更新（分鐘）</span>
                        <input
                          type="number"
                          min={1}
                          max={1440}
                          value={accTtl}
                          onChange={(e) => setAccTtl(Number(e.target.value))}
                          className="w-full rounded-xl border border-white/[0.12] bg-white/[0.05] px-3 py-2 text-xs text-zinc-100"
                        />
                      </label>

                      <div className="space-y-1">
                        <span className="text-zinc-300">標記顏色</span>
                        <div className="flex items-center gap-2 pt-1.5">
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

                    <div className="flex flex-wrap items-center gap-5 pt-1 text-xs text-zinc-200">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={accEnabled}
                          onChange={(e) => setAccEnabled(e.target.checked)}
                        />
                        啟用此帳號
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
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
                        className="rounded-xl px-3 py-1.5 text-xs text-zinc-300 hover:bg-white/[0.08]"
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        className="rounded-xl bg-[#eca968] px-3.5 py-1.5 text-xs font-semibold text-[#1c1917] hover:bg-[#f2ba82]"
                      >
                        儲存帳號
                      </button>
                    </div>
                  </form>
                )}

                <div className="space-y-2">
                  {data.accounts.map((acc) => (
                    <div
                      key={acc.id}
                      className={`rounded-2xl border border-white/[0.09] bg-white/[0.04] px-3.5 py-2.5 transition ${
                        acc.enabled ? "" : "opacity-55"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <IosSwitch
                            checked={acc.enabled}
                            onChange={async (nextEnabled) => {
                              const updated = await api.toggleAccountEnabled(
                                acc.id,
                                nextEnabled
                              );
                              onDataUpdated(updated);
                              notify(
                                nextEnabled
                                  ? `已重新啟用 ${acc.label}`
                                  : `已暫停 ${acc.label}（保留設定檔）`
                              );
                            }}
                          />
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: acc.color }}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-[13px] font-semibold text-zinc-100">
                              <span className="truncate">{acc.label}</span>
                              <span className="rounded-md bg-white/[0.08] px-1.5 py-0.5 text-[10.5px] font-normal text-zinc-300">
                                {PROVIDER_META[acc.provider].name}
                              </span>
                              {!acc.enabled && (
                                <span className="rounded-md bg-white/[0.08] px-1.5 py-0.5 text-[10.5px] text-zinc-400">
                                  已停用
                                </span>
                              )}
                            </div>
                            <div className="truncate text-[11px] text-zinc-400 max-w-xs">
                              {acc.url}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => api.openAccountWebview(acc.id)}
                            className="flex items-center gap-1 rounded-xl border border-white/[0.12] bg-white/[0.06] px-2.5 py-1 text-xs text-zinc-100 hover:bg-white/[0.12]"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            登入
                          </button>
                          <button
                            onClick={() => api.refreshAccountNow(acc.id)}
                            className="rounded-xl p-1.5 text-zinc-300 hover:bg-white/[0.1]"
                            title="立即背景擷取"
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
                              className="rounded-xl p-1.5 text-zinc-300 hover:bg-white/[0.1]"
                              title="檢視擷取快照"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            onClick={() => openEditAccountForm(acc)}
                            className="rounded-xl px-2 py-1 text-xs text-zinc-200 hover:bg-white/[0.1]"
                          >
                            編輯
                          </button>
                          <button
                            onClick={async () => {
                              try {
                                await api.clearAccountProfile(acc.id);
                                notify(`已清除 ${acc.label} 登入資料`);
                              } catch (e) {
                                notify(String(e), true);
                              }
                            }}
                            className="rounded-xl p-1.5 text-zinc-400 hover:bg-white/[0.1] hover:text-[#eca968]"
                            title="清除登入 Cookie"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={async () => {
                              const updated = await api.deleteAccount(acc.id);
                              onDataUpdated(updated);
                              notify(`已刪除 ${acc.label}`);
                            }}
                            className="rounded-xl p-1.5 text-zinc-400 hover:bg-white/[0.1] hover:text-rose-400"
                            title="永久刪除帳號"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      {snippetAccId === acc.id && acc.usage.rawSnippet && (
                        <pre className="mt-2 max-h-28 overflow-auto rounded-xl border border-white/[0.08] bg-black/40 p-2.5 text-[11px] text-zinc-300 whitespace-pre-wrap">
                          {acc.usage.rawSnippet}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeTab === "general" && (
              <div className="space-y-4 text-[13px]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1">
                    <span className="text-xs text-zinc-300">全域喚出快捷鍵</span>
                    <button
                      type="button"
                      onClick={() => setRecordingHotkey(true)}
                      onKeyDown={handleRecordKeyDown}
                      onBlur={() => setRecordingHotkey(false)}
                      className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 font-mono text-xs transition ${
                        recordingHotkey
                          ? "border-[#eca968] bg-[#eca968]/20 text-[#f5cca2]"
                          : "border-white/[0.12] bg-white/[0.05] text-zinc-100"
                      }`}
                    >
                      <span>
                        {recordingHotkey ? "請按下組合鍵..." : settings.hotkey}
                      </span>
                      <Keyboard className="h-4 w-4 text-zinc-400" />
                    </button>
                  </div>

                  <label className="space-y-1">
                    <span className="text-xs text-zinc-300">
                      背景自動捕捉間隔（每 K 分鐘）
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      disabled={!settings.backgroundPollingEnabled}
                      value={settings.backgroundPollingMinutes ?? 5}
                      onChange={(e) =>
                        applyGeneralSettings(
                          {
                            backgroundPollingMinutes: Math.max(
                              1,
                              Number(e.target.value) || 1
                            ),
                          },
                          false
                        )
                      }
                      className="w-full rounded-xl border border-white/[0.12] bg-white/[0.05] px-3 py-2 text-xs text-zinc-100 disabled:opacity-40"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-xs text-zinc-300">展開時快取逾時（分鐘）</span>
                    <input
                      type="number"
                      min={1}
                      max={1440}
                      value={settings.defaultTtlMinutes}
                      onChange={(e) =>
                        applyGeneralSettings(
                          {
                            defaultTtlMinutes: Math.max(
                              1,
                              Number(e.target.value) || 5
                            ),
                          },
                          false
                        )
                      }
                      className="w-full rounded-xl border border-white/[0.12] bg-white/[0.05] px-3 py-2 text-xs text-zinc-100"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-xs text-zinc-300">背景擷取超時（秒）</span>
                    <input
                      type="number"
                      min={8}
                      max={60}
                      value={settings.captureTimeoutSeconds}
                      onChange={(e) =>
                        applyGeneralSettings(
                          {
                            captureTimeoutSeconds: Math.max(
                              8,
                              Number(e.target.value) || 18
                            ),
                          },
                          false
                        )
                      }
                      className="w-full rounded-xl border border-white/[0.12] bg-white/[0.05] px-3 py-2 text-xs text-zinc-100"
                    />
                  </label>
                </div>

                <div className="divide-y divide-white/[0.08] rounded-2xl border border-white/[0.09] bg-white/[0.04]">
                  {(
                    [
                      [
                        "背景自動定時捕捉用量",
                        "即使視窗收起，每 K 分鐘靜默更新啟用中的帳號",
                        settings.backgroundPollingEnabled ?? true,
                        (v: boolean) =>
                          applyGeneralSettings({ backgroundPollingEnabled: v }, true),
                      ],
                      [
                        "失焦時自動收起",
                        "點擊其他視窗時自動隱藏 Spinset",
                        settings.hideOnBlur,
                        (v: boolean) =>
                          applyGeneralSettings({ hideOnBlur: v }, true),
                      ],
                      [
                        "跟隨滑鼠所在螢幕展開",
                        "多螢幕時自動顯示在目前游標所在的螢幕",
                        settings.followCursorMonitor,
                        (v: boolean) =>
                          applyGeneralSettings({ followCursorMonitor: v }, true),
                      ],
                      [
                        "開機自動背景啟動",
                        "登入 Windows 時自動常駐於系統匣",
                        settings.autostart,
                        (v: boolean) =>
                          applyGeneralSettings({ autostart: v }, true),
                      ],
                    ] as const
                  ).map(([title, desc, val, setter]) => (
                    <div
                      key={title}
                      className="flex items-center justify-between gap-3 px-4 py-3"
                    >
                      <div>
                        <div className="font-medium text-zinc-100">{title}</div>
                        <div className="text-xs text-zinc-400">{desc}</div>
                      </div>
                      <IosSwitch checked={val} onChange={setter} />
                    </div>
                  ))}
                </div>

                <div className="rounded-2xl border border-white/[0.09] bg-white/[0.04] overflow-hidden">
                  <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-2.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                      <Moon className="h-3.5 w-3.5 text-[#eca968]" />
                      <span>螢幕遮罩（Dimmer）進階設定</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => api.raiseDimmerNow().catch(() => {})}
                      disabled={!dimmerSettings.enabled}
                      className="flex items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.06] px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.12] disabled:opacity-35 transition"
                      title="強制將螢幕遮罩重新推至所有視窗最上層"
                    >
                      <ArrowUpToLine className="h-3 w-3 text-[#eca968]" />
                      立即置頂遮罩
                    </button>
                  </div>

                  <div className="divide-y divide-white/[0.08]">
                    <div className="flex items-center justify-between gap-3 px-4 py-3">
                      <div>
                        <div className="font-medium text-zinc-100">
                          截圖與錄影時隱藏遮罩
                        </div>
                        <div className="text-xs text-zinc-400">
                          使用 Windows 截圖或錄影時自動排除遮罩（保留原始亮度）
                        </div>
                      </div>
                      <IosSwitch
                        checked={dimmerSettings.excludeFromCapture}
                        onChange={(checked) => {
                          const next = {
                            ...dimmerSettings,
                            excludeFromCapture: checked,
                          };
                          setDimmerSettings(next);
                          api
                            .updateDimmer(next)
                            .then((updated) => {
                              onDataUpdated(updated);
                              notify("已即時儲存");
                            })
                            .catch(() => {});
                        }}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3 px-4 py-3">
                      <div>
                        <div className="font-medium text-zinc-100">
                          自動保持遮罩置頂
                        </div>
                        <div className="text-xs text-zinc-400">
                          定時將遮罩維持在最上層，避免被其他強制置頂視窗蓋過
                        </div>
                      </div>
                      <IosSwitch
                        checked={dimmerSettings.keepOnTop}
                        onChange={(checked) => {
                          const next = {
                            ...dimmerSettings,
                            keepOnTop: checked,
                          };
                          setDimmerSettings(next);
                          api
                            .updateDimmer(next)
                            .then((updated) => {
                              onDataUpdated(updated);
                              notify("已即時儲存");
                            })
                            .catch(() => {});
                        }}
                      />
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl border border-white/[0.09] bg-white/[0.04] p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-zinc-100">
                        圖片 / PDF 轉檔輸出資料夾
                      </div>
                      <div className="text-xs text-zinc-400">
                        {settings.convertOutputDir
                          ? "目前使用自訂路徑"
                          : "預設輸出至 Windows 下載資料夾"}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const updated = await api.pickConvertOutputDir();
                            if (updated) {
                              setSettings(updated.settings);
                              onDataUpdated(updated);
                              api
                                .getConvertOutputDir()
                                .then(setEffectiveConvertDir)
                                .catch(() => {});
                              notify("已即時儲存");
                            }
                          } catch (err) {
                            notify(String(err), true);
                          }
                        }}
                        className="rounded-xl border border-white/[0.12] bg-white/[0.06] px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-white/[0.12] transition"
                      >
                        變更資料夾
                      </button>
                      {settings.convertOutputDir && (
                        <button
                          type="button"
                          onClick={() => {
                            applyGeneralSettings({ convertOutputDir: "" }, true);
                            window.setTimeout(() => {
                              api
                                .getConvertOutputDir()
                                .then(setEffectiveConvertDir)
                                .catch(() => {});
                            }, 150);
                          }}
                          className="rounded-xl p-1.5 text-zinc-400 hover:bg-white/[0.1] hover:text-zinc-100"
                          title="恢復預設下載資料夾"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => api.openConvertOutputDir().catch(() => {})}
                        className="flex items-center gap-1 rounded-xl bg-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-100 hover:bg-white/[0.16] transition"
                      >
                        <FolderOpen className="h-3.5 w-3.5 text-[#eca968]" />
                        開啟
                      </button>
                    </div>
                  </div>
                  <div className="truncate rounded-xl border border-white/[0.08] bg-black/25 px-3 py-2 font-mono text-xs text-zinc-300">
                    {settings.convertOutputDir || effectiveConvertDir || "下載資料夾"}
                  </div>
                </div>
              </div>
            )}

            {activeTab === "ai" && (
              <div className="space-y-4 text-[13px]">
                <div className="rounded-2xl border border-white/[0.09] bg-white/[0.04] p-4 space-y-3">
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-zinc-300">
                      自然語言後端模式
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          [
                            "agy_cli",
                            "Antigravity CLI (agy)",
                            "使用本機已安裝的 agy -p 指令",
                          ],
                          [
                            "gemini_api",
                            "Gemini 官方 API",
                            "直連 API（最快，Key 存系統保險庫）",
                          ],
                        ] as const
                      ).map(([id, title, sub]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() =>
                            setAiSettings((s) => ({
                              ...s,
                              backend: id,
                              model:
                                id === "gemini_api"
                                  ? "gemini-2.5-flash"
                                  : "gemini-4-hydrogen-low",
                            }))
                          }
                          className={`rounded-xl border p-3 text-left transition ${
                            aiSettings.backend === id
                              ? "border-[#eca968]/60 bg-white/[0.1]"
                              : "border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.06]"
                          }`}
                        >
                          <div className="font-semibold text-zinc-100">
                            {title}
                          </div>
                          <div className="mt-0.5 text-[11px] text-zinc-400">
                            {sub}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {aiSettings.backend === "agy_cli" ? (() => {
                    const grouped = groupAgyModels(agyModels);
                    const { baseId, depth } = splitAgyModelId(aiSettings.model);
                    const selectedGroup =
                      grouped.find((g) => g.baseId === baseId) ?? grouped[0];
                    const activeDepth: DepthKey | "" =
                      selectedGroup && selectedGroup.depths.length > 0
                        ? depth && selectedGroup.depths.includes(depth)
                          ? depth
                          : selectedGroup.depths[0]
                        : "";

                    return (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-xs text-zinc-300">模型</span>
                            <button
                              type="button"
                              onClick={() => loadLiveAgyModels(true)}
                              disabled={loadingModels}
                              className="flex items-center gap-1 text-[11px] text-[#eca968] hover:text-[#f2ba82] disabled:opacity-40"
                            >
                              <RefreshCw
                                className={`h-3 w-3 ${loadingModels ? "animate-spin" : ""}`}
                              />
                              {loadingModels ? "讀取中..." : "同步最新 agy 模型"}
                            </button>
                          </div>
                          <select
                            value={selectedGroup?.baseId ?? "default"}
                            onChange={(e) => {
                              const nextBase = e.target.value;
                              const grp = grouped.find((g) => g.baseId === nextBase);
                              if (!grp || grp.depths.length === 0) {
                                setAiSettings((s) => ({
                                  ...s,
                                  model: nextBase,
                                  effort: "auto",
                                }));
                              } else {
                                const keptDepth =
                                  depth && grp.depths.includes(depth)
                                    ? depth
                                    : grp.depths[0];
                                setAiSettings((s) => ({
                                  ...s,
                                  model: `${nextBase}-${keptDepth}`,
                                  effort: "auto",
                                }));
                              }
                            }}
                            className="w-full rounded-xl border border-white/[0.12] bg-[#2a2a30] px-3 py-2 text-xs text-zinc-100"
                          >
                            {grouped.map((g) => (
                              <option key={g.baseId} value={g.baseId}>
                                {g.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <label className="space-y-1">
                          <span className="text-xs text-zinc-300">思維深度</span>
                          <select
                            disabled={!selectedGroup || selectedGroup.depths.length === 0}
                            value={activeDepth}
                            onChange={(e) => {
                              const nextDepth = e.target.value as DepthKey;
                              if (selectedGroup && nextDepth) {
                                setAiSettings((s) => ({
                                  ...s,
                                  model: `${selectedGroup.baseId}-${nextDepth}`,
                                  effort: "auto",
                                }));
                              }
                            }}
                            className="w-full rounded-xl border border-white/[0.12] bg-[#2a2a30] px-3 py-2 text-xs text-zinc-100 disabled:opacity-45"
                          >
                            {!selectedGroup || selectedGroup.depths.length === 0 ? (
                              <option value="">此模型不區分深度</option>
                            ) : (
                              selectedGroup.depths.map((d) => (
                                <option key={d} value={d}>
                                  {DEPTH_LABELS[d]}
                                </option>
                              ))
                            )}
                          </select>
                        </label>
                      </div>
                    );
                  })() : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-zinc-300">Gemini API 模型</span>
                          <button
                            type="button"
                            onClick={() => loadLiveGeminiApiModels(true)}
                            disabled={loadingApiModels}
                            className="flex items-center gap-1 text-[11px] text-[#eca968] hover:text-[#f2ba82] disabled:opacity-40"
                          >
                            <RefreshCw
                              className={`h-3 w-3 ${loadingApiModels ? "animate-spin" : ""}`}
                            />
                            {loadingApiModels ? "讀取中..." : "同步最新 API 模型"}
                          </button>
                        </div>
                        <select
                          value={aiSettings.model}
                          onChange={(e) =>
                            setAiSettings((s) => ({ ...s, model: e.target.value }))
                          }
                          className="w-full rounded-xl border border-white/[0.12] bg-[#2a2a30] px-3 py-2 text-xs text-zinc-100"
                        >
                          {geminiApiModels.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <label className="space-y-1">
                        <span className="text-xs text-zinc-300">
                          思維深度（Thinking Config）
                        </span>
                        <select
                          value={aiSettings.effort || "auto"}
                          onChange={(e) =>
                            setAiSettings((s) => ({
                              ...s,
                              effort: e.target.value,
                            }))
                          }
                          className="w-full rounded-xl border border-white/[0.12] bg-[#2a2a30] px-3 py-2 text-xs text-zinc-100"
                        >
                          <option value="auto">自動（依模型預設）</option>
                          <option value="off">關閉思考（最速）</option>
                          <option value="low">Low（輕量思考）</option>
                          <option value="medium">Medium（平衡）</option>
                          <option value="high">High（深度推理）</option>
                        </select>
                      </label>
                    </div>
                  )}

                  <label className="block space-y-1">
                    <span className="text-xs text-zinc-300">
                      自訂模型 ID（選填，直接覆寫上方選擇）
                    </span>
                    <input
                      value={aiSettings.model}
                      onChange={(e) =>
                        setAiSettings((s) => ({ ...s, model: e.target.value }))
                      }
                      placeholder="例如 gemini-4-neon-high"
                      className="w-full rounded-xl border border-white/[0.12] bg-white/[0.04] px-3 py-2 font-mono text-xs text-zinc-100 outline-none focus:border-[#eca968]"
                    />
                  </label>

                  <div className="flex justify-end">
                    <button
                      onClick={handleSaveAi}
                      className="flex items-center gap-1.5 rounded-xl bg-[#eca968] px-4 py-2 text-xs font-semibold text-[#1c1917] hover:bg-[#f2ba82]"
                    >
                      <Save className="h-4 w-4" />
                      儲存 AI 設定
                    </button>
                  </div>
                </div>

                <div className="rounded-2xl border border-white/[0.09] bg-white/[0.04] p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 font-semibold text-zinc-100">
                      <KeyRound className="h-4 w-4 text-[#eca968]" />
                      <span>Gemini API Key（Windows 認證管理員加密）</span>
                    </div>
                    {hasApiKey && (
                      <span className="flex items-center gap-1 text-xs text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        已加密儲存
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-zinc-400">
                    僅在切換到「Gemini 官方 API」模式時需要。金鑰只存入 Windows Credential Manager，不會寫入設定檔 JSON，也不會暴露給前端頁面。
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder={
                        hasApiKey
                          ? "輸入新金鑰覆寫，或留空按儲存以清除..."
                          : "貼上 AIza... Gemini API Key"
                      }
                      className="flex-1 rounded-xl border border-white/[0.12] bg-white/[0.04] px-3 py-2 font-mono text-xs text-zinc-100 outline-none focus:border-[#eca968]"
                    />
                    <button
                      onClick={handleSaveApiKey}
                      className="rounded-xl bg-[#eca968] px-3.5 py-2 text-xs font-semibold text-[#1c1917] hover:bg-[#f2ba82]"
                    >
                      {apiKeyInput.trim() ? "加密儲存" : "清除金鑰"}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {activeTab === "security" && (
              <div className="space-y-3 text-[13px]">
                <div className="rounded-2xl border border-white/[0.09] bg-white/[0.04] p-4 space-y-2.5">
                  <div className="flex items-center gap-2 font-semibold text-zinc-100">
                    <Shield className="h-4 w-4 text-[#eca968]" />
                    <span>安全防護狀態</span>
                  </div>
                  <ul className="space-y-1.5 text-xs text-zinc-300 leading-relaxed">
                    <li>• <strong>嚴格 CSP 已啟用</strong>：正式版限制主視窗僅載入本機資源與 Favicon，防範 XSS 注入。</li>
                    <li>• <strong>API Key 系統保險庫加密</strong>：金鑰透過 Windows Credential Manager 保存，並由 Rust 後端直連發送，絕不寫入明文 JSON。</li>
                    <li>• <strong>外部 WebView 零 IPC 權限</strong>：登入與用量擷取視窗無法呼叫任何 Tauri 系統指令，登入檔由 WebView2 原生 DPAPI 加密。</li>
                    <li>• <strong>100% 本機運作</strong>：無任何第三方遙測或同步伺服器。</li>
                  </ul>
                </div>

                <div className="rounded-2xl border border-white/[0.09] bg-white/[0.04] p-4 space-y-2">
                  <div className="text-xs font-medium text-zinc-300">
                    本機資料拆分與儲存路徑
                  </div>
                  <div className="rounded-xl bg-black/30 px-3 py-2 font-mono text-xs text-[#f2ba82] break-all select-text">
                    {dataDirPath || "%APPDATA%\\com.spinset.overlay"}
                  </div>
                  <ul className="space-y-1 text-[11.5px] text-zinc-400 font-mono">
                    <li>• spinset-config.json（設定、帳號、連結、活動中 Memo）</li>
                    <li>• spinset-archive.json（已封存 Memo 歷史）</li>
                    <li>• spinset-chats.json（AI 對話紀錄）</li>
                  </ul>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
