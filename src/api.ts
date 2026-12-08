import { invoke } from "@tauri-apps/api/core";
import type {
  AccountConfig,
  AppData,
  AppSettings,
  DimmerSettings,
  DockLayout,
  ManualUsageInput,
  NoteItem,
  QuickLink,
  WidgetRect,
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
  saveLinks: (links: QuickLink[]) => invoke<AppData>("save_links", { links }),
  upsertAccount: (account: AccountConfig) =>
    invoke<AppData>("upsert_account", { account }),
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
