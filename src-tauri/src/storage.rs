use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

use crate::models::{
    AccountConfig, AiChatSettings, AppData, AppSettings, ChatSession, DimmerSettings, DockLayout,
    NoteItem, QuickLink, WidgetRect,
};

/// Core config file (lightweight, excludes archived notes & chat sessions)
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CoreConfigFile {
    pub settings: AppSettings,
    pub accounts: Vec<AccountConfig>,
    pub active_notes: Vec<NoteItem>,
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
}

pub fn app_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app_data_dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create app_data_dir: {e}"))?;
    Ok(dir)
}

fn legacy_data_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app_dir(app)?.join("spinset-data.json"))
}

pub fn config_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app_dir(app)?.join("spinset-config.json"))
}

fn archive_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app_dir(app)?.join("spinset-archive.json"))
}

fn chats_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app_dir(app)?.join("spinset-chats.json"))
}

pub fn profile_dir(app: &AppHandle, account_id: &str) -> Result<PathBuf, String> {
    let dir = app_dir(app)?;
    let safe_id: String = account_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let profile = dir.join("profiles").join(if safe_id.is_empty() {
        "default".to_string()
    } else {
        safe_id
    });
    fs::create_dir_all(&profile).map_err(|e| format!("Failed to create profile dir: {e}"))?;
    Ok(profile)
}

pub fn clear_profile_dir(app: &AppHandle, account_id: &str) -> Result<(), String> {
    let profile = profile_dir(app, account_id)?;
    if profile.exists() {
        fs::remove_dir_all(&profile).map_err(|e| {
            format!("Failed to clear profile directory (close any open login window first): {e}")
        })?;
    }
    Ok(())
}

fn write_atomic_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let tmp_path = path.with_extension("json.tmp");
    let json =
        serde_json::to_string_pretty(value).map_err(|e| format!("Failed to serialize JSON: {e}"))?;
    fs::write(&tmp_path, json).map_err(|e| format!("Failed to write temp file: {e}"))?;
    fs::rename(&tmp_path, path).map_err(|e| format!("Failed to persist file: {e}"))?;
    Ok(())
}

pub fn load_data(app: &AppHandle) -> AppData {
    let Ok(cfg_path) = config_file_path(app) else {
        return AppData::default();
    };
    let Ok(arch_path) = archive_file_path(app) else {
        return AppData::default();
    };
    let Ok(chats_path) = chats_file_path(app) else {
        return AppData::default();
    };

    // Seamless one-time migration from legacy monolithic spinset-data.json
    if !cfg_path.exists() {
        if let Ok(legacy_path) = legacy_data_path(app) {
            if legacy_path.exists() {
                if let Ok(raw) = fs::read_to_string(&legacy_path) {
                    if let Ok(mut data) = serde_json::from_str::<AppData>(&raw) {
                        migrate_urls(&mut data);
                        let _ = save_all(app, &data);
                        return data;
                    }
                }
            }
        }
        let default_data = AppData::default();
        let _ = save_all(app, &default_data);
        return default_data;
    }

    let core = fs::read_to_string(&cfg_path)
        .ok()
        .and_then(|raw| serde_json::from_str::<CoreConfigFile>(&raw).ok());

    let Some(core) = core else {
        return AppData::default();
    };

    let archived_notes: Vec<NoteItem> = fs::read_to_string(&arch_path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();

    let chat_sessions: Vec<ChatSession> = fs::read_to_string(&chats_path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();

    let mut notes = core.active_notes;
    notes.extend(archived_notes);

    let mut data = AppData {
        settings: core.settings,
        accounts: core.accounts,
        notes,
        links: core.links,
        counter_text: core.counter_text,
        widget_layout: core.widget_layout,
        dock_layout: core.dock_layout,
        dimmer: core.dimmer,
        recent_colors: core.recent_colors,
        ai_chat: core.ai_chat,
        chat_sessions,
    };

    if migrate_urls(&mut data) {
        let _ = save_config(app, &data);
    }
    data
}

fn migrate_urls(data: &mut AppData) -> bool {
    let mut migrated = false;
    for acc in &mut data.accounts {
        if acc.url
            == "https://antigravity.google.com/remote?settingsOpen=true&settingsScreen=General"
        {
            acc.url =
                "https://antigravity.google.com/remote?settingsOpen=true&settingsScreen=Models"
                    .to_string();
            migrated = true;
        }
    }
    migrated
}

pub fn save_config(app: &AppHandle, data: &AppData) -> Result<(), String> {
    let active_notes: Vec<NoteItem> = data
        .notes
        .iter()
        .filter(|n| !n.archived)
        .cloned()
        .collect();
    let core = CoreConfigFile {
        settings: data.settings.clone(),
        accounts: data.accounts.clone(),
        active_notes,
        links: data.links.clone(),
        counter_text: data.counter_text.clone(),
        widget_layout: data.widget_layout.clone(),
        dock_layout: data.dock_layout.clone(),
        dimmer: data.dimmer.clone(),
        recent_colors: data.recent_colors.clone(),
        ai_chat: data.ai_chat.clone(),
    };
    write_atomic_json(&config_file_path(app)?, &core)
}

pub fn save_archive(app: &AppHandle, notes: &[NoteItem]) -> Result<(), String> {
    let archived: Vec<NoteItem> = notes.iter().filter(|n| n.archived).cloned().collect();
    write_atomic_json(&archive_file_path(app)?, &archived)
}

pub fn save_chats(app: &AppHandle, sessions: &[ChatSession]) -> Result<(), String> {
    write_atomic_json(&chats_file_path(app)?, &sessions)
}

pub fn save_all(app: &AppHandle, data: &AppData) -> Result<(), String> {
    save_config(app, data)?;
    save_archive(app, &data.notes)?;
    save_chats(app, &data.chat_sessions)?;
    Ok(())
}

/// Backward-compatible alias that writes only the lightweight config file (used by usage/settings/links updates)
pub fn save_data(app: &AppHandle, data: &AppData) -> Result<(), String> {
    save_config(app, data)
}
