export type Provider = "claude" | "gemini" | "antigravity";

export const PROVIDER_META: Record<
  Provider,
  { name: string; defaultUrl: string; defaultColor: string }
> = {
  claude: {
    name: "Claude",
    defaultUrl: "https://claude.ai/new#settings/usage",
    defaultColor: "#e88a5a",
  },
  gemini: {
    name: "Gemini",
    defaultUrl: "https://gemini.google.com/usage",
    defaultColor: "#5b9bf8",
  },
  antigravity: {
    name: "Antigravity",
    defaultUrl:
      "https://antigravity.google.com/remote?settingsOpen=true&settingsScreen=Models",
    defaultColor: "#34d399",
  },
};

export interface UsageWindowSnapshot {
  percent: number | null;
  resetText: string | null;
  resetsAt: string | null;
}

export type FetchStatus =
  | "idle"
  | "queued"
  | "fetching"
  | "ok"
  | "needs_login"
  | "timeout"
  | "error";

export interface UsageSnapshot {
  fiveHour: UsageWindowSnapshot;
  weekly: UsageWindowSnapshot;
  status: FetchStatus;
  statusMessage: string | null;
  lastUpdatedAt: string | null;
  lastAttemptAt: string | null;
  rawSnippet: string | null;
  source: string;
}

export interface AccountConfig {
  id: string;
  provider: Provider;
  label: string;
  color: string;
  url: string;
  enabled: boolean;
  autoRefreshOnShow: boolean;
  ttlMinutes: number;
  usage: UsageSnapshot;
}

export interface NoteItem {
  id: string;
  title: string;
  content: string;
  updatedAt: string;
  archived: boolean;
  archivedAt?: string | null;
  pinned?: boolean;
}

export interface QuickLink {
  id: string;
  title: string;
  url: string;
  category: string;
  browserProfile?: string | null;
  browserExecutable?: string | null;
}

export type WidgetId =
  | "links"
  | "counter"
  | "dimmer"
  | "rnd"
  | "usage"
  | "audio"
  | "picker"
  | "timer"
  | "convert";

export interface DimmerSettings {
  enabled: boolean;
  opacityPercent: number;
  excludeFromCapture: boolean;
  keepOnTop: boolean;
}

export interface AiChatSettings {
  backend: "agy_cli" | "gemini_api" | string;
  model: string;
  effort: "auto" | "low" | "medium" | "high" | string;
}

export interface AgyModelOption {
  id: string;
  label: string;
}

export interface ChatMessage {
  role: "user" | "assistant" | string;
  content: string;
  createdAt: string;
}

export interface ChatSession {
  id: string;
  title: string;
  modelLabel: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}

export interface DockLayout {
  left: WidgetId[];
  right: WidgetId[];
  hidden: WidgetId[];
}

export interface WidgetRect {
  x: number;
  y: number;
  w: number;
  h: number;
  visible: boolean;
  z: number;
}

export interface AppSettings {
  hotkey: string;
  defaultTtlMinutes: number;
  minCooldownSeconds: number;
  captureTimeoutSeconds: number;
  hideOnBlur: boolean;
  followCursorMonitor: boolean;
  autostart: boolean;
  useOffscreenCapture: boolean;
  backgroundPollingEnabled: boolean;
  backgroundPollingMinutes: number;
  convertOutputDir?: string;
}

export interface AppData {
  settings: AppSettings;
  accounts: AccountConfig[];
  notes: NoteItem[];
  links: QuickLink[];
  counterText: string;
  widgetLayout: Record<string, WidgetRect>;
  dockLayout: DockLayout;
  dimmer: DimmerSettings;
  recentColors: string[];
  aiChat: AiChatSettings;
  chatSessions: ChatSession[];
}

export interface ManualUsageInput {
  accountId: string;
  fiveHourPercent: number | null;
  fiveHourResetText: string | null;
  fiveHourResetsAt: string | null;
  weeklyPercent: number | null;
  weeklyResetText: string | null;
  weeklyResetsAt: string | null;
}

export interface AudioDeviceInfo {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface AudioStatePayload {
  devices: AudioDeviceInfo[];
  volumePercent: number;
  muted: boolean;
}

export interface TimerSnapshot {
  running: boolean;
  ringing: boolean;
  label: string;
  remainingSeconds: number;
  totalSeconds: number;
}

export interface AiStreamChunk {
  requestId: string;
  delta: string;
  fullText: string;
}

export interface WindowPinResult {
  title: string;
  pinned: boolean;
}

export type ConvertFormat = "png" | "jpg" | "webp" | "ico" | "bmp" | "pdf";

export interface ConvertOptions {
  targetFormat: ConvertFormat;
  quality: number;
  maxWidth: number | null;
  bgFill: "white" | "black";
  mergePdf: boolean;
  pdfScale: number;
}

export interface DroppedFileInput {
  name: string;
  bytesBase64: string;
}

export interface ConvertedFileRecord {
  sourceName: string;
  outputPath: string;
  outputName: string;
  inputBytes: number;
  outputBytes: number;
  pages?: number | null;
}

export interface ConvertBatchResult {
  outputDir: string;
  items: ConvertedFileRecord[];
  errors: string[];
}
