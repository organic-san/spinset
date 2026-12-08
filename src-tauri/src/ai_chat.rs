use crate::models::{AgyModelOption, AiChatSettings, AiStreamChunk, ChatMessage};
use futures_util::StreamExt;
use std::ffi::OsString;
use std::path::PathBuf;
use std::process::Stdio;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;

const KEYRING_SERVICE: &str = "com.spinset.overlay";
const KEYRING_USER_GEMINI: &str = "gemini_api_key";

pub fn save_gemini_api_key(key: &str) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER_GEMINI)
        .map_err(|e| format!("無法存取 Windows 認證管理員: {e}"))?;
    let trimmed = key.trim();
    if trimmed.is_empty() {
        let _ = entry.delete_credential();
        return Ok(());
    }
    entry
        .set_password(trimmed)
        .map_err(|e| format!("無法加密儲存 API Key: {e}"))
}

pub fn has_gemini_api_key() -> bool {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER_GEMINI)
        .ok()
        .and_then(|e| e.get_password().ok())
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false)
}

fn load_gemini_api_key() -> Result<String, String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER_GEMINI)
        .map_err(|e| format!("無法存取 Windows 認證管理員: {e}"))?;
    entry
        .get_password()
        .map_err(|_| "尚未在設定頁「AI 對話入口」儲存 Gemini API Key".to_string())
}

fn format_prompt_with_history(history: &[ChatMessage], prompt: &str) -> String {
    if history.is_empty() {
        return prompt.to_string();
    }
    let mut out = String::from("以下是先前的簡短對話紀錄，請延續語境簡潔回答最後一題：\n\n");
    let start = history.len().saturating_sub(6);
    for msg in &history[start..] {
        let who = if msg.role == "user" { "User" } else { "Assistant" };
        out.push_str(&format!("{who}: {}\n", msg.content));
    }
    out.push_str(&format!("User: {prompt}\nAssistant:"));
    out
}

/// Resolves the `agy` executable robustly even on cold Windows autostart
/// when user PATH might not yet expose `%LOCALAPPDATA%\agy\bin`.
fn resolve_agy_program() -> OsString {
    #[cfg(windows)]
    {
        if let Some(path_var) = std::env::var_os("PATH") {
            for dir in std::env::split_paths(&path_var) {
                for name in ["agy.exe", "agy.cmd", "agy"] {
                    let cand = dir.join(name);
                    if cand.is_file() {
                        return cand.into_os_string();
                    }
                }
            }
        }
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
            let cand = PathBuf::from(local_app_data)
                .join("agy")
                .join("bin")
                .join("agy.exe");
            if cand.is_file() {
                return cand.into_os_string();
            }
        }
        if let Some(user_profile) = std::env::var_os("USERPROFILE") {
            let cand = PathBuf::from(user_profile)
                .join("AppData")
                .join("Local")
                .join("agy")
                .join("bin")
                .join("agy.exe");
            if cand.is_file() {
                return cand.into_os_string();
            }
        }
    }
    OsString::from("agy")
}

pub async fn list_agy_models() -> Result<Vec<AgyModelOption>, String> {
    let mut cmd = Command::new(resolve_agy_program());
    cmd.arg("models")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let output = tokio::time::timeout(std::time::Duration::from_secs(20), cmd.output())
        .await
        .map_err(|_| "取得 agy 模型清單超時".to_string())?
        .map_err(|e| format!("無法執行 agy models: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut models = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with("Fetching") {
            continue;
        }
        if let Some((id, label)) = trimmed.split_once('\t') {
            let id_s = id.trim().to_string();
            let label_s = label.trim().to_string();
            if !id_s.is_empty() {
                models.push(AgyModelOption {
                    id: id_s.clone(),
                    label: if label_s.is_empty() { id_s } else { label_s },
                });
            }
        }
    }

    if models.is_empty() {
        return Err("未能從 agy models 解析出模型清單".to_string());
    }
    Ok(models)
}

fn is_non_text_model(id: &str) -> bool {
    let lower = id.to_lowercase();
    let blocked = [
        "imagen",
        "veo",
        "embedding",
        "aqa",
        "tts",
        "audio",
        "live",
        "image",
        "robotics",
        "computer-use",
        "deep-research",
        "vision",
        "bisheng",
        "lyria",
        "chirp",
    ];
    blocked.iter().any(|kw| lower.contains(kw))
}

pub async fn list_gemini_api_models() -> Result<Vec<AgyModelOption>, String> {
    let api_key = load_gemini_api_key()?;
    let client = reqwest::Client::new();
    let resp = client
        .get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=100")
        .header("x-goog-api-key", api_key)
        .timeout(std::time::Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| format!("連線 Gemini Models API 失敗: {e}"))?;

    let status = resp.status();
    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("解析 Gemini Models 回應失敗: {e}"))?;

    if !status.is_success() {
        let msg = body["error"]["message"]
            .as_str()
            .unwrap_or("未知 API 錯誤");
        return Err(format!("Gemini API 錯誤 ({status}): {msg}"));
    }

    let mut models = Vec::new();
    if let Some(arr) = body["models"].as_array() {
        for item in arr {
            let supports_gen = item["supportedGenerationMethods"]
                .as_array()
                .map(|methods| {
                    methods
                        .iter()
                        .any(|m| m.as_str() == Some("generateContent"))
                })
                .unwrap_or(false);
            if !supports_gen {
                continue;
            }
            let Some(raw_name) = item["name"].as_str() else {
                continue;
            };
            let id = raw_name.strip_prefix("models/").unwrap_or(raw_name).to_string();
            if (!id.starts_with("gemini") && !id.starts_with("gemma")) || is_non_text_model(&id) {
                continue;
            }
            let display = item["displayName"]
                .as_str()
                .map(|s| format!("{s} ({id})"))
                .unwrap_or_else(|| id.clone());
            models.push(AgyModelOption { id, label: display });
        }
    }

    if models.is_empty() {
        return Err("未從 Gemini API 取得可用的純文字對話模型".to_string());
    }
    models.reverse();
    Ok(models)
}

pub async fn send_ai_message_stream(
    app: &AppHandle,
    request_id: &str,
    settings: &AiChatSettings,
    history: &[ChatMessage],
    prompt: &str,
) -> Result<String, String> {
    if settings.backend == "gemini_api" {
        run_gemini_api_stream(app, request_id, settings, history, prompt).await
    } else {
        run_agy_cli_stream(app, request_id, settings, history, prompt).await
    }
}

async fn run_agy_cli_stream(
    app: &AppHandle,
    request_id: &str,
    settings: &AiChatSettings,
    history: &[ChatMessage],
    prompt: &str,
) -> Result<String, String> {
    let full_prompt = format_prompt_with_history(history, prompt);

    let mut cmd = Command::new(resolve_agy_program());
    cmd.arg("-p")
        .arg(&full_prompt)
        .arg("--output-format")
        .arg("stream-json")
        .arg("--disable-slash-commands")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let model = settings.model.trim();
    if !model.is_empty() && model != "default" {
        cmd.arg("--model").arg(model);
    }
    let effort = settings.effort.trim();
    if matches!(effort, "low" | "medium" | "high") {
        cmd.arg("--effort").arg(effort);
    }

    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("無法執行 agy CLI（請確認 agy 已安裝在 PATH）: {e}"))?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "無法取得 agy stdout 串流".to_string())?;
    let mut reader = BufReader::new(stdout).lines();

    let mut accumulated = String::new();
    let mut final_result_text: Option<String> = None;

    let stream_loop = async {
        while let Ok(Some(line)) = reader.next_line().await {
            let trimmed = line.trim();
            if trimmed.is_empty() || !trimmed.starts_with('{') {
                continue;
            }
            let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) else {
                continue;
            };
            let ev = val["event"].as_str().unwrap_or("");
            if ev == "step_update" {
                let su = &val["step_update"];
                if su["step_type"].as_str() == Some("agent_response") {
                    if let Some(delta) = su["text_delta"].as_str() {
                        if !delta.is_empty() {
                            accumulated.push_str(delta);
                            let _ = app.emit(
                                "ai-stream-chunk",
                                AiStreamChunk {
                                    request_id: request_id.to_string(),
                                    delta: delta.to_string(),
                                    full_text: accumulated.clone(),
                                },
                            );
                        }
                    }
                }
            } else if ev == "result" {
                if let Some(resp) = val["result"]["response"].as_str() {
                    final_result_text = Some(resp.to_string());
                }
            }
        }
    };

    if tokio::time::timeout(std::time::Duration::from_secs(120), stream_loop)
        .await
        .is_err()
    {
        let _ = child.kill().await;
        return Err("agy CLI 回應超時（超過 120 秒）".to_string());
    }

    let status = child
        .wait()
        .await
        .map_err(|e| format!("等待 agy CLI 結束失敗: {e}"))?;

    let final_text = if !accumulated.trim().is_empty() {
        accumulated.trim().to_string()
    } else if let Some(res) = final_result_text {
        res.trim().to_string()
    } else {
        String::new()
    };

    if !status.success() && final_text.is_empty() {
        return Err(format!("agy CLI 執行失敗 (exit: {status})"));
    }
    if final_text.is_empty() {
        return Err("agy CLI 未回傳任何內容".to_string());
    }
    Ok(final_text)
}

fn build_gemini_thinking_config(model: &str, effort: &str) -> Option<serde_json::Value> {
    let lower = model.to_lowercase();
    let eff = effort.trim().to_lowercase();
    if eff.is_empty() || eff == "auto" {
        return None;
    }
    // Only apply thinkingConfig to thinking-capable Gemini 2.5+ / 3+ / 4+ models
    let supports_thinking = lower.contains("gemini-2.5")
        || lower.contains("gemini-3")
        || lower.contains("gemini-4")
        || lower.contains("thinking");
    if !supports_thinking {
        return None;
    }

    if lower.contains("gemini-3") || lower.contains("gemini-4") {
        let level = match eff.as_str() {
            "off" | "low" => "LOW",
            "medium" => "MEDIUM",
            "high" | "xhigh" => "HIGH",
            _ => return None,
        };
        Some(serde_json::json!({ "thinkingLevel": level }))
    } else {
        let budget: i32 = match eff.as_str() {
            "off" => 0,
            "low" => 1024,
            "medium" => 8192,
            "high" | "xhigh" => 24576,
            _ => return None,
        };
        Some(serde_json::json!({ "thinkingBudget": budget }))
    }
}

async fn run_gemini_api_stream(
    app: &AppHandle,
    request_id: &str,
    settings: &AiChatSettings,
    history: &[ChatMessage],
    prompt: &str,
) -> Result<String, String> {
    let api_key = load_gemini_api_key()?;
    let model = if settings.model.trim().is_empty() || settings.model == "default" {
        "gemini-2.5-flash"
    } else {
        settings.model.trim()
    };

    let mut contents = Vec::new();
    let start = history.len().saturating_sub(8);
    for msg in &history[start..] {
        let role = if msg.role == "user" { "user" } else { "model" };
        contents.push(serde_json::json!({
            "role": role,
            "parts": [{ "text": msg.content }]
        }));
    }
    contents.push(serde_json::json!({
        "role": "user",
        "parts": [{ "text": prompt }]
    }));

    let mut payload = serde_json::json!({ "contents": contents });
    if let Some(tc) = build_gemini_thinking_config(model, &settings.effort) {
        payload["generationConfig"] = serde_json::json!({ "thinkingConfig": tc });
    }

    let endpoint = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse"
    );

    let client = reqwest::Client::new();
    let resp = client
        .post(&endpoint)
        .header("x-goog-api-key", api_key)
        .json(&payload)
        .timeout(std::time::Duration::from_secs(90))
        .send()
        .await
        .map_err(|e| format!("連線 Gemini API 失敗: {e}"))?;

    let status = resp.status();
    if !status.is_success() {
        let err_body = resp.text().await.unwrap_or_default();
        let msg = serde_json::from_str::<serde_json::Value>(&err_body)
            .ok()
            .and_then(|v| v["error"]["message"].as_str().map(String::from))
            .unwrap_or(err_body);
        return Err(format!("Gemini API 錯誤 ({status}): {msg}"));
    }

    let mut stream = resp.bytes_stream();
    let mut line_buf = String::new();
    let mut accumulated = String::new();

    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| format!("讀取串流失敗: {e}"))?;
        line_buf.push_str(&String::from_utf8_lossy(&chunk));

        while let Some(nl_pos) = line_buf.find('\n') {
            let line = line_buf[..nl_pos].trim().to_string();
            line_buf.drain(..=nl_pos);

            if let Some(json_str) = line.strip_prefix("data:") {
                let json_str = json_str.trim();
                if json_str.is_empty() || json_str == "[DONE]" {
                    continue;
                }
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(json_str) {
                    if let Some(parts) = val["candidates"][0]["content"]["parts"].as_array() {
                        for part in parts {
                            // Skip internal thought summaries if flagged with thought: true
                            if part["thought"].as_bool() == Some(true) {
                                continue;
                            }
                            if let Some(delta) = part["text"].as_str() {
                                if !delta.is_empty() {
                                    accumulated.push_str(delta);
                                    let _ = app.emit(
                                        "ai-stream-chunk",
                                        AiStreamChunk {
                                            request_id: request_id.to_string(),
                                            delta: delta.to_string(),
                                            full_text: accumulated.clone(),
                                        },
                                    );
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let final_text = accumulated.trim().to_string();
    if final_text.is_empty() {
        return Err("Gemini API 回傳空白內容".to_string());
    }
    Ok(final_text)
}
