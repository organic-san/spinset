use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Claude,
    Gemini,
    Antigravity,
}

impl Provider {
    pub fn default_url(&self) -> &'static str {
        match self {
            Provider::Claude => "https://claude.ai/new#settings/usage",
            Provider::Gemini => "https://gemini.google.com/usage",
            Provider::Antigravity => {
                "https://antigravity.google.com/remote?settingsOpen=true&settingsScreen=Models"
            }
        }
    }

    pub fn default_color(&self) -> &'static str {
        match self {
            Provider::Claude => "#e88a5a",
            Provider::Gemini => "#5b9bf8",
            Provider::Antigravity => "#34d399",
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Provider::Claude => "claude",
            Provider::Gemini => "gemini",
            Provider::Antigravity => "antigravity",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UsageWindowSnapshot {
    pub percent: Option<f64>,
    pub reset_text: Option<String>,
    pub resets_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum FetchStatus {
    #[default]
    Idle,
    Queued,
    Fetching,
    Ok,
    NeedsLogin,
    Timeout,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UsageSnapshot {
    pub five_hour: UsageWindowSnapshot,
    pub weekly: UsageWindowSnapshot,
    pub status: FetchStatus,
    pub status_message: Option<String>,
    pub last_updated_at: Option<String>,
    pub last_attempt_at: Option<String>,
    pub raw_snippet: Option<String>,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountConfig {
    pub id: String,
    pub provider: Provider,
    pub label: String,
    pub color: String,
    pub url: String,
    pub enabled: bool,
    pub auto_refresh_on_show: bool,
    pub ttl_minutes: u64,
    #[serde(default)]
    pub usage: UsageSnapshot,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteItem {
    pub id: String,
    #[serde(default)]
    pub title: String,
    pub content: String,
    pub updated_at: String,
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub archived_at: Option<String>,
    #[serde(default)]
    pub pinned: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickLink {
    pub id: String,
    pub title: String,
    pub url: String,
    pub category: String,
    #[serde(default)]
    pub browser_profile: Option<String>,
    #[serde(default)]
    pub browser_executable: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub visible: bool,
    pub z: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DimmerSettings {
    pub enabled: bool,
    pub opacity_percent: u8,
    pub exclude_from_capture: bool,
    pub keep_on_top: bool,
}

impl Default for DimmerSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            opacity_percent: 30,
            exclude_from_capture: true,
            keep_on_top: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChatSettings {
    /// "agy_cli" | "gemini_api"
    pub backend: String,
    /// Model ID ("default" omits --model for agy_cli)
    pub model: String,
    /// "low" | "medium" | "high" (used by agy_cli)
    pub effort: String,
}

impl Default for AiChatSettings {
    fn default() -> Self {
        Self {
            backend: "agy_cli".to_string(),
            model: "gemini-4-hydrogen-low".to_string(),
            effort: "auto".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyModelOption {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub role: String, // "user" | "assistant"
    pub content: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSession {
    pub id: String,
    pub title: String,
    pub model_label: String,
    pub created_at: String,
    pub updated_at: String,
    pub messages: Vec<ChatMessage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DockLayout {
    pub left: Vec<String>,
    pub right: Vec<String>,
    #[serde(default)]
    pub hidden: Vec<String>,
}

impl Default for DockLayout {
    fn default() -> Self {
        Self {
            left: vec![
                "links".to_string(),
                "counter".to_string(),
                "dimmer".to_string(),
                "rnd".to_string(),
            ],
            right: vec![
                "usage".to_string(),
                "audio".to_string(),
                "picker".to_string(),
                "timer".to_string(),
                "convert".to_string(),
            ],
            hidden: vec![],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub hotkey: String,
    pub default_ttl_minutes: u64,
    pub min_cooldown_seconds: u64,
    pub capture_timeout_seconds: u64,
    pub hide_on_blur: bool,
    pub follow_cursor_monitor: bool,
    pub autostart: bool,
    #[serde(default)]
    pub use_offscreen_capture: bool,
    #[serde(default = "default_bg_polling_enabled")]
    pub background_polling_enabled: bool,
    #[serde(default = "default_bg_polling_minutes")]
    pub background_polling_minutes: u64,
    #[serde(default)]
    pub convert_output_dir: String,
}

fn default_bg_polling_enabled() -> bool {
    true
}

fn default_bg_polling_minutes() -> u64 {
    5
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            hotkey: "Alt+Space".to_string(),
            default_ttl_minutes: 5,
            min_cooldown_seconds: 45,
            capture_timeout_seconds: 18,
            hide_on_blur: true,
            follow_cursor_monitor: true,
            autostart: false,
            use_offscreen_capture: false,
            background_polling_enabled: true,
            background_polling_minutes: 5,
            convert_output_dir: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppData {
    pub settings: AppSettings,
    pub accounts: Vec<AccountConfig>,
    pub notes: Vec<NoteItem>,
    pub links: Vec<QuickLink>,
    #[serde(default)]
    pub counter_text: String,
    #[serde(default)]
    pub widget_layout: HashMap<String, WidgetRect>,
    #[serde(default)]
    pub dock_layout: DockLayout,
    #[serde(default)]
    pub dimmer: DimmerSettings,
    #[serde(default)]
    pub recent_colors: Vec<String>,
    #[serde(default)]
    pub ai_chat: AiChatSettings,
    #[serde(default)]
    pub chat_sessions: Vec<ChatSession>,
}

impl Default for AppData {
    fn default() -> Self {
        let now = Utc::now().to_rfc3339();
        Self {
            settings: AppSettings::default(),
            accounts: vec![
                AccountConfig {
                    id: Uuid::new_v4().to_string(),
                    provider: Provider::Claude,
                    label: "Claude".to_string(),
                    color: Provider::Claude.default_color().to_string(),
                    url: Provider::Claude.default_url().to_string(),
                    enabled: true,
                    auto_refresh_on_show: true,
                    ttl_minutes: 5,
                    usage: UsageSnapshot {
                        source: "none".to_string(),
                        ..Default::default()
                    },
                },
                AccountConfig {
                    id: Uuid::new_v4().to_string(),
                    provider: Provider::Gemini,
                    label: "Gemini".to_string(),
                    color: Provider::Gemini.default_color().to_string(),
                    url: Provider::Gemini.default_url().to_string(),
                    enabled: true,
                    auto_refresh_on_show: true,
                    ttl_minutes: 5,
                    usage: UsageSnapshot {
                        source: "none".to_string(),
                        ..Default::default()
                    },
                },
                AccountConfig {
                    id: Uuid::new_v4().to_string(),
                    provider: Provider::Antigravity,
                    label: "Antigravity".to_string(),
                    color: Provider::Antigravity.default_color().to_string(),
                    url: Provider::Antigravity.default_url().to_string(),
                    enabled: true,
                    auto_refresh_on_show: true,
                    ttl_minutes: 5,
                    usage: UsageSnapshot {
                        source: "none".to_string(),
                        ..Default::default()
                    },
                },
            ],
            notes: vec![NoteItem {
                id: Uuid::new_v4().to_string(),
                title: String::new(),
                content: "歡迎使用 Spinset！在上方輸入即可快速記下備忘，下方可直接透過 AI 快問。".to_string(),
                updated_at: now,
                archived: false,
                archived_at: None,
                pinned: false,
            }],
            links: vec![
                QuickLink {
                    id: Uuid::new_v4().to_string(),
                    title: "Claude".to_string(),
                    url: "https://claude.ai".to_string(),
                    category: "AI".to_string(),
                    browser_profile: None,
                    browser_executable: None,
                },
                QuickLink {
                    id: Uuid::new_v4().to_string(),
                    title: "Gemini".to_string(),
                    url: "https://gemini.google.com".to_string(),
                    category: "AI".to_string(),
                    browser_profile: None,
                    browser_executable: None,
                },
                QuickLink {
                    id: Uuid::new_v4().to_string(),
                    title: "Antigravity".to_string(),
                    url: "https://antigravity.google.com".to_string(),
                    category: "AI".to_string(),
                    browser_profile: None,
                    browser_executable: None,
                },
            ],
            counter_text: String::new(),
            widget_layout: HashMap::new(),
            dock_layout: DockLayout::default(),
            dimmer: DimmerSettings::default(),
            recent_colors: vec!["#F6A85E".to_string(), "#34D399".to_string(), "#60A5FA".to_string()],
            ai_chat: AiChatSettings::default(),
            chat_sessions: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualUsageInput {
    pub account_id: String,
    pub five_hour_percent: Option<f64>,
    pub five_hour_reset_text: Option<String>,
    pub five_hour_resets_at: Option<String>,
    pub weekly_percent: Option<f64>,
    pub weekly_reset_text: Option<String>,
    pub weekly_resets_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractedPayload {
    pub kind: String,
    pub five_hour_percent: Option<f64>,
    pub five_hour_reset_text: Option<String>,
    pub five_hour_resets_at: Option<String>,
    pub weekly_percent: Option<f64>,
    pub weekly_reset_text: Option<String>,
    pub weekly_resets_at: Option<String>,
    pub raw_snippet: Option<String>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceInfo {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioStatePayload {
    pub devices: Vec<AudioDeviceInfo>,
    pub volume_percent: u8,
    pub muted: bool,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TimerSnapshot {
    pub running: bool,
    pub ringing: bool,
    pub label: String,
    pub remaining_seconds: u64,
    pub total_seconds: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiStreamChunk {
    pub request_id: String,
    pub delta: String,
    pub full_text: String,
}
