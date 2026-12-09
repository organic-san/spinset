import { invoke } from "@tauri-apps/api/core";
import type {
  AccountConfig,
  AgyModelOption,
  AiChatSettings,
  AppData,
  AppSettings,
  AudioStatePayload,
  ChatSession,
  ConvertBatchResult,
  ConvertOptions,
  DimmerSettings,
  DockLayout,
  DroppedFileInput,
  ManualUsageInput,
  NoteItem,
  QuickLink,
  TimerSnapshot,
  WidgetRect,
  WindowPinResult,
} from "./types";

export const api = {
  getAppData: () => invoke<AppData>("get_app_data"),
  saveSettings: (settings: AppSettings) =>
    invoke<AppData>("save_settings", { settings }),
  saveNotes: (notes: NoteItem[]) => invoke<AppData>("save_notes", { notes }),
  saveCounterText: (text: string) => invoke<void>("save_counter_text", { text }),
  saveWidgetLayout: (layout: Record<string, WidgetRect>) =>
    invoke<void>("save_widget_layout", { layout }),
  saveDockLayout: (layout: DockLayout) =>
    invoke<void>("save_dock_layout", { layout }),
  updateDimmer: (dimmer: DimmerSettings) =>
    invoke<AppData>("update_dimmer", { dimmer }),
  raiseDimmerNow: () => invoke<void>("raise_dimmer_now"),
  pickScreenColor: () => invoke<string | null>("pick_screen_color"),
  pickWindowToPin: () => invoke<WindowPinResult | null>("pick_window_to_pin"),
  getConvertOutputDir: () => invoke<string>("get_convert_output_dir"),
  openConvertOutputDir: () => invoke<void>("open_convert_output_dir"),
  pickConvertOutputDir: () => invoke<AppData | null>("pick_convert_output_dir"),
  pickAndConvertFiles: (options: ConvertOptions, hideOverlay = false) =>
    invoke<ConvertBatchResult | null>("pick_and_convert_files", {
      options,
      hideOverlay,
    }),
  convertDroppedFiles: (files: DroppedFileInput[], options: ConvertOptions) =>
    invoke<ConvertBatchResult>("convert_dropped_files", { files, options }),
  convertClipboardImage: (options: ConvertOptions) =>
    invoke<ConvertBatchResult>("convert_clipboard_image", { options }),
  clearRecentColors: () => invoke<AppData>("clear_recent_colors"),
  fetchAgyModels: () => invoke<AgyModelOption[]>("fetch_agy_models"),
  fetchGeminiApiModels: () => invoke<AgyModelOption[]>("fetch_gemini_api_models"),
  setKeepAwake: (active: boolean) => invoke<boolean>("set_keep_awake", { active }),
  getKeepAwake: () => invoke<boolean>("get_keep_awake"),
  getTimerState: () => invoke<TimerSnapshot>("get_timer_state"),
  startTimer: (seconds: number, label?: string | null) =>
    invoke<TimerSnapshot>("start_timer", { seconds, label: label ?? null }),
  pauseTimer: () => invoke<TimerSnapshot>("pause_timer"),
  resetTimer: () => invoke<TimerSnapshot>("reset_timer"),
  dismissTimerAlarm: () => invoke<TimerSnapshot>("dismiss_timer_alarm"),
  snoozeTimer: (seconds: number) =>
    invoke<TimerSnapshot>("snooze_timer", { seconds }),
  getAudioState: () => invoke<AudioStatePayload>("get_audio_state"),
  setDefaultAudioDevice: (deviceId: string) =>
    invoke<AudioStatePayload>("set_default_audio_device", { deviceId }),
  setMasterVolume: (volumePercent: number, muted?: boolean | null) =>
    invoke<AudioStatePayload>("set_master_volume", {
      volumePercent,
      muted: muted ?? null,
    }),
  saveAiSettings: (aiChat: AiChatSettings) =>
    invoke<AppData>("save_ai_settings", { aiChat }),
  saveGeminiApiKey: (key: string) =>
    invoke<boolean>("save_gemini_api_key", { key }),
  hasGeminiApiKey: () => invoke<boolean>("has_gemini_api_key"),
  sendAiPrompt: (
    requestId: string,
    sessionId: string | null,
    prompt: string
  ) => invoke<ChatSession>("send_ai_prompt", { requestId, sessionId, prompt }),
  deleteChatSession: (sessionId: string) =>
    invoke<AppData>("delete_chat_session", { sessionId }),
  clearChatSessions: () => invoke<AppData>("clear_chat_sessions"),
  getDataDirPath: () => invoke<string>("get_data_dir_path"),
  saveLinks: (links: QuickLink[]) => invoke<AppData>("save_links", { links }),
  upsertAccount: (account: AccountConfig) =>
    invoke<AppData>("upsert_account", { account }),
  toggleAccountEnabled: (accountId: string, enabled: boolean) =>
    invoke<AppData>("toggle_account_enabled", { accountId, enabled }),
  deleteAccount: (accountId: string) =>
    invoke<AppData>("delete_account", { accountId }),
  updateManualUsage: (input: ManualUsageInput) =>
    invoke<AppData>("update_manual_usage", { input }),
  clearAccountProfile: (accountId: string) =>
    invoke<void>("clear_account_profile", { accountId }),
  refreshStaleAccounts: (force: boolean) =>
    invoke<void>("refresh_stale_accounts", { force }),
  refreshAccountNow: (accountId: string) =>
    invoke<void>("refresh_account_now", { accountId }),
  openAccountWebview: (accountId: string) =>
    invoke<void>("open_account_webview", { accountId }),
  openQuickLink: (
    url: string,
    browserProfile?: string | null,
    browserExecutable?: string | null
  ) =>
    invoke<void>("open_quick_link", {
      url,
      browserProfile: browserProfile ?? null,
      browserExecutable: browserExecutable ?? null,
    }),
  setPinned: (pinned: boolean) => invoke<void>("set_pinned", { pinned }),
  getPinned: () => invoke<boolean>("get_pinned"),
  hideMainWindow: () => invoke<void>("hide_main_window"),
  quitApp: () => invoke<void>("quit_app"),
};
