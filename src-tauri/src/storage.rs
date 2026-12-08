use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

use crate::models::AppData;

pub fn data_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app_data_dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create app_data_dir: {e}"))?;
    Ok(dir.join("spinset-data.json"))
}

pub fn profile_dir(app: &AppHandle, account_id: &str) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app_data_dir: {e}"))?;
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
        fs::remove_dir_all(&profile)
            .map_err(|e| format!("Failed to clear profile directory (close any open login window first): {e}"))?;
    }
    Ok(())
}

pub fn load_data(app: &AppHandle) -> AppData {
    let path = match data_file_path(app) {
        Ok(p) => p,
        Err(_) => return AppData::default(),
    };
    if !path.exists() {
        let default_data = AppData::default();
        let _ = save_data(app, &default_data);
        return default_data;
    }
    match fs::read_to_string(&path) {
        Ok(raw) => {
            let mut data = serde_json::from_str::<AppData>(&raw).unwrap_or_default();
            let mut migrated = false;
            for acc in &mut data.accounts {
                if acc.url == "https://antigravity.google.com/remote?settingsOpen=true&settingsScreen=General" {
                    acc.url = "https://antigravity.google.com/remote?settingsOpen=true&settingsScreen=Models".to_string();
                    migrated = true;
                }
            }
            if migrated {
                let _ = save_data(app, &data);
            }
            data
        }
        Err(_) => AppData::default(),
    }
}

pub fn save_data(app: &AppHandle, data: &AppData) -> Result<(), String> {
    let path = data_file_path(app)?;
    let tmp_path = path.with_extension("json.tmp");
    let json = serde_json::to_string_pretty(data)
        .map_err(|e| format!("Failed to serialize app data: {e}"))?;
    fs::write(&tmp_path, json).map_err(|e| format!("Failed to write temp data file: {e}"))?;
    fs::rename(&tmp_path, &path).map_err(|e| format!("Failed to persist data file: {e}"))?;
    Ok(())
}
