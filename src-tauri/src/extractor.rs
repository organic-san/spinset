use chrono::{DateTime, Duration, Utc};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tokio::sync::{mpsc, oneshot};

use crate::models::{AppData, ExtractedPayload, FetchStatus, Provider};
use crate::storage;

pub struct AppState {
    pub data: Mutex<AppData>,
    pub is_pinned: Mutex<bool>,
    pub last_foreground: Mutex<Option<(isize, isize, u32)>>, // (top_hwnd, focus_hwnd, pid)
    pub capture_tx: mpsc::UnboundedSender<CaptureJob>,
    pub active_captures: Arc<Mutex<HashSet<String>>>,
    pub running_capture_labels: Arc<Mutex<HashMap<String, String>>>,
    pub open_login_accounts: Arc<Mutex<HashSet<String>>>,
}

#[derive(Debug, Clone)]
pub struct CaptureJob {
    pub account_id: String,
    pub force: bool,
    pub override_ttl_minutes: Option<u64>,
}

const MSG_PREFIX: &str = "__SPINSET_MSG__:";

pub fn build_extractor_script(provider: &Provider, is_visible_window: bool) -> String {
    let provider_str = provider.as_str();
    let visible_flag = if is_visible_window { "true" } else { "false" };

    format!(
        r#"
(function() {{
  if (window.__spinsetExtractorLoaded) return;
  window.__spinsetExtractorLoaded = true;

  const PROVIDER = "{provider_str}";
  const IS_VISIBLE = {visible_flag};
  const PREFIX = "{MSG_PREFIX}";
  let seq = 0;
  let lastEmittedKey = "";
  let emittedUsage = false;
  let tickTimer = null;
  let apiCaptured = {{
    fiveHourPercent: null,
    fiveHourResetText: null,
    fiveHourResetsAt: null,
    weeklyPercent: null,
    weeklyResetText: null,
    weeklyResetsAt: null
  }};

  function sendMsg(payload) {{
    seq += 1;
    const prevTitle = document.title;
    const raw = JSON.stringify(Object.assign({{ _seq: seq }}, payload));
    try {{
      document.title = PREFIX + raw;
      if (IS_VISIBLE) {{
        setTimeout(() => {{
          if (document.title.startsWith(PREFIX)) {{
            document.title = prevTitle || "Spinset";
          }}
        }}, 80);
      }}
    }} catch (_e) {{}}
  }}

  function clampPct(v) {{
    if (typeof v !== "number" || Number.isNaN(v)) return null;
    if (v > 0 && v <= 1) v = v * 100;
    return Math.max(0, Math.min(100, Math.round(v * 10) / 10));
  }}

  // Passive fetch observer
  const origFetch = window.fetch;
  if (typeof origFetch === "function") {{
    window.fetch = async function(...args) {{
      const res = await origFetch.apply(this, args);
      try {{
        const reqUrl = typeof args[0] === "string" ? args[0] : (args[0] && args[0].url) || "";
        if (/usage|quota|limit|allowance|rate_limit|credit|entitlement|utilization/i.test(reqUrl)) {{
          const ct = res.headers.get("content-type") || "";
          if (ct.includes("application/json")) {{
            res.clone().json().then((json) => {{
              inspectJsonForUsage(json);
            }}).catch(() => {{}});
          }}
        }}
      }} catch (_e) {{}}
      return res;
    }};
  }}

  function inspectJsonForUsage(obj, depth = 0, parentKey = "") {{
    if (!obj || typeof obj !== "object" || depth > 5) return;
    if (Array.isArray(obj)) {{
      for (const item of obj) inspectJsonForUsage(item, depth + 1, parentKey);
      return;
    }}
    for (const [k, val] of Object.entries(obj)) {{
      const lk = k.toLowerCase();
      if (val && typeof val === "object") {{
        if (/five_hour|5h|session|short_term|burst/.test(lk)) {{
          extractWindowObj(val, "five");
        }} else if (/seven_day|weekly|week|7d/.test(lk)) {{
          extractWindowObj(val, "weekly");
        }}
        inspectJsonForUsage(val, depth + 1, lk);
      }}
    }}
  }}

  function extractWindowObj(obj, target) {{
    let pct = null;
    let resetsAt = null;
    for (const [k, v] of Object.entries(obj)) {{
      const lk = k.toLowerCase();
      if (typeof v === "number") {{
        if (/remaining_fraction|remaining_percent|percent_remaining/.test(lk)) {{
          const rem = clampPct(v);
          if (rem !== null) pct = clampPct(100 - rem);
        }} else if (/utilization|used_percent|usage_percent|percent_used|consumed/.test(lk)) {{
          pct = clampPct(v);
        }}
      }}
      if (typeof v === "string" && /reset|refresh|renew/.test(lk)) {{
        resetsAt = v;
      }}
    }}
    if (pct !== null) {{
      if (target === "five") {{
        apiCaptured.fiveHourPercent = pct;
        if (resetsAt) apiCaptured.fiveHourResetsAt = resetsAt;
      }} else {{
        apiCaptured.weeklyPercent = pct;
        if (resetsAt) apiCaptured.weeklyResetsAt = resetsAt;
      }}
    }}
  }}

  // Parse relative durations ("4 days, 12 hours", "13 minutes") AND absolute times ("20:30にリセット", "12月15日の12:30にリセットされます", "Dec 15 at 12:30 PM", "Thu 10:00 AM")
  function parseResetToIso(text) {{
    if (!text) return null;

    // 1. Relative durations (English / Chinese / Japanese)
    let totalMs = 0;
    const dayM = text.match(/(\d+)\s*(?:days?|d\b|天|日間|日)/i);
    const hrM = text.match(/(\d+)\s*(?:hours?|hrs?|hr|h\b|小時|小时|時間|時)/i);
    const minM = text.match(/(\d+)\s*(?:minutes?|mins?|min|m\b|分鐘|分钟|分間|分)/i);
    // Avoid misreading "12月15日" as relative 15 days
    const looksLikeCalendarDate = /\d{{1,2}}\s*月\s*\d{{1,2}}\s*日|\d{{1,2}}:\d{{2}}/.test(text);
    if (!looksLikeCalendarDate) {{
      if (dayM) totalMs += parseInt(dayM[1], 10) * 86400000;
      if (hrM) totalMs += parseInt(hrM[1], 10) * 3600000;
      if (minM) totalMs += parseInt(minM[1], 10) * 60000;
      if (totalMs > 0) {{
        return new Date(Date.now() + totalMs).toISOString();
      }}
    }}

    const now = new Date();

    // 2. Japanese / Chinese calendar date + time: "12月15日の12:30にリセットされます" or "12月15日 12:30"
    const cjkDateM = text.match(/(\d{{1,2}})\s*月\s*(\d{{1,2}})\s*日(?:の|\s|at|於)*(\d{{1,2}}):(\d{{2}})/);
    if (cjkDateM) {{
      const month = parseInt(cjkDateM[1], 10) - 1;
      const day = parseInt(cjkDateM[2], 10);
      const hour = parseInt(cjkDateM[3], 10);
      const minute = parseInt(cjkDateM[4], 10);
      let year = now.getFullYear();
      let candidate = new Date(year, month, day, hour, minute, 0, 0);
      if (candidate.getTime() < now.getTime() - 12 * 3600000) {{
        candidate = new Date(year + 1, month, day, hour, minute, 0, 0);
      }}
      return candidate.toISOString();
    }}

    // 3. English Month + Day + optional Time: "Dec 15 at 12:30 PM" / "Dec 15, 12:30"
    const MONTHS = {{ jan:0, feb:1, mar:2, apr:3, may:4, jun:5, jul:6, aug:7, sep:8, oct:9, nov:10, dec:11 }};
    const engDateM = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{{1,2}})(?:[,\s]+(?:at\s+)?(\d{{1,2}})(?::(\d{{2}}))?\s*(am|pm)?)?/i);
    if (engDateM) {{
      const month = MONTHS[engDateM[1].toLowerCase().slice(0, 3)];
      const day = parseInt(engDateM[2], 10);
      let hour = engDateM[3] ? parseInt(engDateM[3], 10) : 0;
      const minute = engDateM[4] ? parseInt(engDateM[4], 10) : 0;
      const ampm = (engDateM[5] || "").toLowerCase();
      if (ampm === "pm" && hour < 12) hour += 12;
      if (ampm === "am" && hour === 12) hour = 0;
      let year = now.getFullYear();
      let candidate = new Date(year, month, day, hour, minute, 0, 0);
      if (candidate.getTime() < now.getTime() - 12 * 3600000) {{
        candidate = new Date(year + 1, month, day, hour, minute, 0, 0);
      }}
      return candidate.toISOString();
    }}

    // 4. Weekday + Time: "Thu 10:00 AM" / "Thursday at 2:30 PM"
    const DAYS = {{ sun:0, mon:1, tue:2, wed:3, thu:4, fri:5, sat:6 }};
    const wdM = text.match(/\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*[,\s]+(?:at\s+)?(\d{{1,2}})(?::(\d{{2}}))?\s*(am|pm)?/i);
    if (wdM) {{
      const targetDow = DAYS[wdM[1].toLowerCase().slice(0, 3)];
      let hour = parseInt(wdM[2], 10);
      const minute = wdM[3] ? parseInt(wdM[3], 10) : 0;
      const ampm = (wdM[4] || "").toLowerCase();
      if (ampm === "pm" && hour < 12) hour += 12;
      if (ampm === "am" && hour === 12) hour = 0;
      let diffDays = (targetDow - now.getDay() + 7) % 7;
      const candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffDays, hour, minute, 0, 0);
      if (candidate.getTime() <= now.getTime()) {{
        candidate.setDate(candidate.getDate() + 7);
      }}
      return candidate.toISOString();
    }}

    // 5. Clock time only: "20:30にリセット", "at 8:30 PM", "20:30"
    const timeOnlyM = text.match(/(\d{{1,2}}):(\d{{2}})\s*(am|pm)?/i);
    if (timeOnlyM) {{
      let hour = parseInt(timeOnlyM[1], 10);
      const minute = parseInt(timeOnlyM[2], 10);
      const ampm = (timeOnlyM[3] || "").toLowerCase();
      if (ampm === "pm" && hour < 12) hour += 12;
      if (ampm === "am" && hour === 12) hour = 0;
      if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {{
        const candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, 0, 0);
        if (candidate.getTime() <= now.getTime()) {{
          candidate.setDate(candidate.getDate() + 1);
        }}
        return candidate.toISOString();
      }}
    }}

    return null;
  }}

  function extractResetText(blockText) {{
    const patterns = [
      // Antigravity: "it will fully refresh in 4 days, 12 hours." / "refresh in 13 minutes."
      /(?:fully\s+)?refresh(?:es)?\s+in\s+[^\n.;|]{{2,48}}/i,
      // Japanese Gemini: "12月15日の12:30にリセットされます" / "20:30にリセット"
      /\d{{1,2}}\s*月\s*\d{{1,2}}\s*日(?:の|\s)*\d{{1,2}}:\d{{2}}\s*にリセット[^\n。；|]{{0,12}}/,
      /\d{{1,2}}:\d{{2}}\s*にリセット[^\n。；|]{{0,12}}/,
      // English Claude / Gemini: "Resets in 2 hr 15 min" / "Resets Thu 10:00 AM" / "Resets at 20:30"
      /(?:resets?|renews?)\s+(?:in\s+|at\s+|on\s+)?[^\n.;|]{{2,48}}/i,
      // Chinese
      /(?:將於|將在|還有)\s*[^\n。；|]{{2,32}}(?:重置|刷新|恢復|歸零)/,
      /(?:重置|刷新|更新|重設)[^\n。；|]{{2,36}}/,
      /\d+\s*(?:days?|d|hours?|hrs?|h|mins?|m|天|小時|時間|分)\s*(?:,?\s*\d+\s*(?:hrs?|hours?|h|mins?|minutes?|m|小時|時間|分))?\s*(?:left|remaining|until\s+reset|後重置|後刷新)/i
    ];
    for (const re of patterns) {{
      const m = blockText.match(re);
      if (m) return m[0].trim();
    }}
    return null;
  }}

  // Standardize all providers to USED percentage (0% -> 100%)
  function extractUsedPercent(blockText) {{
    const m = blockText.match(/(\d+(?:\.\d+)?)\s*%/);
    if (!m) return null;
    let val = parseFloat(m[1]);
    if (Number.isNaN(val)) return null;

    // Antigravity ALWAYS counts down 100% -> 0% ("Limit Remaining"), even though its subtitle says "You have used some of..."
    const isRemaining =
      PROVIDER === "antigravity" ||
      /limit\s+remaining|remaining\s*limit|\d+(?:\.\d+)?\s*%\s*(?:left|remaining|剩餘|残り)/i.test(blockText) ||
      (/(?:remaining|left|available|剩餘|剩余|残り)/i.test(blockText) &&
        !/(?:used|consumed|使用中|已使用|已用)/i.test(blockText));

    if (isRemaining) {{
      val = 100 - val;
    }}
    return clampPct(val);
  }}

  // Multilingual matchers (EN / ZH / JA)
  const FIVE_RE = /five[\s-]*hour|5[\s-]*h(?:our|r)?s?|current\s+session|current\s+usage|session\s+limit|short[\s-]*term|rolling\s*5|現在の使用量|5\s*時間|5\s*小時|5\s*小时|目前工作階段|目前使用量|短期配額|五小時/i;
  const WEEK_RE = /week(?:ly)?(?:\s+limit)?|7[\s-]*d(?:ay)?s?|all\s+models|1\s*週間|週間の上限|每週|每周|本週|本周|一週|一周|7\s*天|七天/i;

  function scanTextLines() {{
    const bodyText = (document.body && document.body.innerText) ? document.body.innerText : "";
    const lines = bodyText.split(/\r?\n/).map(s => s.trim()).filter(Boolean);

    const fiveCandidates = [];
    const weekCandidates = [];
    const relevantLines = [];

    for (let i = 0; i < lines.length; i++) {{
      const line = lines[i];

      if (/usage|quota|limit|reset|refresh|%|小時|時間|每週|週間|使用量|使用中|用量|配額|額度|リセット/i.test(line)) {{
        if (relevantLines.length < 24) relevantLines.push(line);
      }}

      const isFive = FIVE_RE.test(line);
      const isWeek = WEEK_RE.test(line);

      if (isFive) {{
        const chunk = [line];
        for (let j = i + 1; j < Math.min(lines.length, i + 5); j++) {{
          if (WEEK_RE.test(lines[j]) && !FIVE_RE.test(lines[j])) break;
          if (FIVE_RE.test(lines[j])) break;
          chunk.push(lines[j]);
        }}
        const block = chunk.join(" | ");
        const pct = extractUsedPercent(block);
        if (pct !== null) {{
          fiveCandidates.push({{ pct, reset: extractResetText(block) }});
        }}
      }}

      if (isWeek) {{
        const chunk = [line];
        for (let j = i + 1; j < Math.min(lines.length, i + 5); j++) {{
          if (FIVE_RE.test(lines[j]) && !WEEK_RE.test(lines[j])) break;
          if (WEEK_RE.test(lines[j])) break;
          chunk.push(lines[j]);
        }}
        const block = chunk.join(" | ");
        const pct = extractUsedPercent(block);
        if (pct !== null) {{
          weekCandidates.push({{ pct, reset: extractResetText(block) }});
        }}
      }}
    }}

    // Pick the most active/constrained group (highest used %, breaking ties by having reset text)
    function pickBest(list) {{
      if (list.length === 0) return {{ pct: null, reset: null }};
      list.sort((a, b) => {{
        if (b.pct !== a.pct) return b.pct - a.pct;
        return (b.reset ? 1 : 0) - (a.reset ? 1 : 0);
      }});
      return list[0];
    }}

    const bestFive = pickBest(fiveCandidates);
    const bestWeek = pickBest(weekCandidates);

    const rawSnippet = (relevantLines.length > 0 ? relevantLines.join("\n") : lines.slice(0, 12).join("\n")).slice(0, 580);
    return {{
      fiveHourPercent: bestFive.pct,
      fiveHourResetText: bestFive.reset,
      weeklyPercent: bestWeek.pct,
      weeklyResetText: bestWeek.reset,
      rawSnippet,
      bodyText
    }};
  }}

  let agyTabClickedAt = 0;
  function tryNavigateAntigravityUsageTab() {{
    if (PROVIDER !== "antigravity") return;
    if (Date.now() - agyTabClickedAt < 2200) return;
    const all = Array.from(
      document.querySelectorAll('button, [role="tab"], [role="menuitem"], a, li, div, span')
    );
    let bestEl = null;
    for (const el of all) {{
      if (el.children && el.children.length > 3) continue;
      const txt = (el.textContent || "").trim();
      if (!txt || txt.length > 36) continue;
      if (/^models\s*(&|and)\s*usage$|^模型與使用量$/i.test(txt)) {{
        bestEl = el;
        break;
      }}
      if (!bestEl && /^(models|usage|使用量)$/i.test(txt)) {{
        bestEl = el;
      }}
    }}
    if (bestEl) {{
      agyTabClickedAt = Date.now();
      try {{
        const target = bestEl.closest('button, [role="tab"], [role="menuitem"], a, li') || bestEl;
        target.click();
      }} catch (_e) {{}}
    }}
  }}

  function isLikelyLoginPage(bodyText) {{
    const href = location.href || "";
    if (/accounts\.google\.com|\/login\b|\/signin\b|ServiceLogin|oauth|auth\.anthropic|challenge/i.test(href)) {{
      return true;
    }}
    if (bodyText.length < 1200) {{
      if (/continue with google|sign in to|log in to|登入以繼續|使用 Google 帳戶登入|ログイン|enter your email/i.test(bodyText)
        && !/usage|quota|5-hour|five hour|weekly|使用量|用量|配額/i.test(bodyText)) {{
        return true;
      }}
    }}
    return false;
  }}

  const startTime = Date.now();

  function tick() {{
    tickTimer = null;
    const textRes = scanTextLines();

    const fiveHourPercent = apiCaptured.fiveHourPercent ?? textRes.fiveHourPercent;
    const fiveHourResetText = apiCaptured.fiveHourResetText ?? textRes.fiveHourResetText;
    const fiveHourResetsAt = apiCaptured.fiveHourResetsAt ?? parseResetToIso(fiveHourResetText);

    const weeklyPercent = apiCaptured.weeklyPercent ?? textRes.weeklyPercent;
    const weeklyResetText = apiCaptured.weeklyResetText ?? textRes.weeklyResetText;
    const weeklyResetsAt = apiCaptured.weeklyResetsAt ?? parseResetToIso(weeklyResetText);

    const hasAnyMetric = fiveHourPercent !== null || weeklyPercent !== null;

    if (!hasAnyMetric) {{
      // If Antigravity opened on the General settings tab, click "Models & Usage" automatically
      tryNavigateAntigravityUsageTab();
    }}

    if (hasAnyMetric) {{
      const key = JSON.stringify([fiveHourPercent, fiveHourResetText, fiveHourResetsAt, weeklyPercent, weeklyResetText, weeklyResetsAt]);
      if (key !== lastEmittedKey) {{
        lastEmittedKey = key;
        emittedUsage = true;
        sendMsg({{
          kind: "usage",
          fiveHourPercent,
          fiveHourResetText,
          fiveHourResetsAt,
          weeklyPercent,
          weeklyResetText,
          weeklyResetsAt,
          rawSnippet: textRes.rawSnippet,
          message: "已從頁面擷取 (" + PROVIDER + ")"
        }});
      }}
      return;
    }}

    if (!IS_VISIBLE && !emittedUsage && Date.now() - startTime > 3200) {{
      if (isLikelyLoginPage(textRes.bodyText)) {{
        sendMsg({{
          kind: "needs_login",
          rawSnippet: textRes.rawSnippet,
          message: "偵測到登入或驗證頁面，請點擊頁面按鈕手動登入"
        }});
        return;
      }}
      if (Date.now() - startTime > 9000) {{
        sendMsg({{
          kind: "debug",
          rawSnippet: ("URL: " + location.href + "\n" + textRes.rawSnippet).slice(0, 580)
        }});
      }}
    }}
  }}

  function scheduleTick() {{
    if (tickTimer !== null) return;
    tickTimer = setTimeout(tick, 900);
  }}

  function startObserver() {{
    setInterval(tick, 1800);
    setTimeout(tick, 1000);
    if (document.body) {{
      const mo = new MutationObserver(() => {{
        if (!emittedUsage) scheduleTick();
      }});
      mo.observe(document.body, {{ childList: true, subtree: true }});
    }}
  }}

  if (document.readyState === "loading") {{
    document.addEventListener("DOMContentLoaded", startObserver);
  }} else {{
    startObserver();
  }}
}})();
"#
    )
}

pub fn apply_extracted_payload(app: &AppHandle, account_id: &str, payload: ExtractedPayload) {
    let state = app.state::<AppState>();
    let now = Utc::now().to_rfc3339();
    let updated_data = {
        let mut data = state.data.lock().unwrap();
        if let Some(acc) = data.accounts.iter_mut().find(|a| a.id == account_id) {
            if payload.kind == "needs_login" {
                acc.usage.status = FetchStatus::NeedsLogin;
                acc.usage.status_message = payload.message.or_else(|| {
                    Some("偵測到需要登入或驗證，請點擊「開啟頁面」完成登入".to_string())
                });
                acc.usage.last_attempt_at = Some(now);
                if payload.raw_snippet.is_some() {
                    acc.usage.raw_snippet = payload.raw_snippet;
                }
            } else {
                if payload.five_hour_percent.is_some() {
                    acc.usage.five_hour.percent = payload.five_hour_percent;
                }
                if payload.five_hour_reset_text.is_some() {
                    acc.usage.five_hour.reset_text = payload.five_hour_reset_text;
                }
                if payload.five_hour_resets_at.is_some() {
                    acc.usage.five_hour.resets_at = payload.five_hour_resets_at;
                }
                if payload.weekly_percent.is_some() {
                    acc.usage.weekly.percent = payload.weekly_percent;
                }
                if payload.weekly_reset_text.is_some() {
                    acc.usage.weekly.reset_text = payload.weekly_reset_text;
                }
                if payload.weekly_resets_at.is_some() {
                    acc.usage.weekly.resets_at = payload.weekly_resets_at;
                }
                acc.usage.status = FetchStatus::Ok;
                acc.usage.status_message = payload.message;
                acc.usage.last_updated_at = Some(now.clone());
                acc.usage.last_attempt_at = Some(now);
                acc.usage.raw_snippet = payload.raw_snippet;
                acc.usage.source = "webview".to_string();
            }
        }
        let cloned = data.clone();
        let _ = storage::save_data(app, &cloned);
        cloned
    };
    let _ = app.emit("data-updated", updated_data);
}

fn is_stale(last_updated_at: Option<&str>, ttl_minutes: u64) -> bool {
    let Some(ts) = last_updated_at else {
        return true;
    };
    let Ok(dt) = DateTime::parse_from_rfc3339(ts) else {
        return true;
    };
    let age = Utc::now().signed_duration_since(dt.with_timezone(&Utc));
    age >= Duration::minutes(ttl_minutes.max(1) as i64)
}

fn within_cooldown(last_attempt_at: Option<&str>, cooldown_secs: u64) -> bool {
    let Some(ts) = last_attempt_at else {
        return false;
    };
    let Ok(dt) = DateTime::parse_from_rfc3339(ts) else {
        return false;
    };
    let age = Utc::now().signed_duration_since(dt.with_timezone(&Utc));
    age < Duration::seconds(cooldown_secs as i64)
}

pub fn spawn_capture_worker(app: AppHandle, mut rx: mpsc::UnboundedReceiver<CaptureJob>) {
    tauri::async_runtime::spawn(async move {
        while let Some(job) = rx.recv().await {
            process_single_job(&app, job).await;
        }
    });
}

async fn process_single_job(app: &AppHandle, job: CaptureJob) {
    let state = app.state::<AppState>();

    if state
        .open_login_accounts
        .lock()
        .unwrap()
        .contains(&job.account_id)
    {
        state.active_captures.lock().unwrap().remove(&job.account_id);
        return;
    }

    let (account_opt, settings) = {
        let data = state.data.lock().unwrap();
        let acc = data
            .accounts
            .iter()
            .find(|a| a.id == job.account_id)
            .cloned();
        (acc, data.settings.clone())
    };

    let Some(account) = account_opt else {
        state.active_captures.lock().unwrap().remove(&job.account_id);
        return;
    };

    if !job.force {
        if !account.enabled {
            state.active_captures.lock().unwrap().remove(&job.account_id);
            return;
        }
        // For overlay-show triggers (override_ttl_minutes == None), respect per-account auto_refresh_on_show
        if job.override_ttl_minutes.is_none() && !account.auto_refresh_on_show {
            state.active_captures.lock().unwrap().remove(&job.account_id);
            return;
        }
        if account.usage.status == FetchStatus::NeedsLogin {
            state.active_captures.lock().unwrap().remove(&job.account_id);
            return;
        }
        let ttl = job.override_ttl_minutes.unwrap_or_else(|| {
            if account.ttl_minutes > 0 {
                account.ttl_minutes
            } else {
                settings.default_ttl_minutes
            }
        });
        let effective_cooldown = settings
            .min_cooldown_seconds
            .min(ttl.saturating_mul(60).saturating_sub(10).max(15));
        if within_cooldown(account.usage.last_attempt_at.as_deref(), effective_cooldown) {
            state.active_captures.lock().unwrap().remove(&job.account_id);
            return;
        }
        if !is_stale(account.usage.last_updated_at.as_deref(), ttl) {
            state.active_captures.lock().unwrap().remove(&job.account_id);
            return;
        }
    }

    {
        let mut data = state.data.lock().unwrap();
        if let Some(acc) = data.accounts.iter_mut().find(|a| a.id == job.account_id) {
            acc.usage.status = FetchStatus::Fetching;
            acc.usage.status_message = Some("背景擷取中...".to_string());
            acc.usage.last_attempt_at = Some(Utc::now().to_rfc3339());
        }
        let cloned = data.clone();
        let _ = app.emit("data-updated", cloned);
    }

    let parsed_url = match url::Url::parse(&account.url) {
        Ok(u) => u,
        Err(e) => {
            mark_error(app, &job.account_id, FetchStatus::Error, format!("網址無效: {e}"));
            state.active_captures.lock().unwrap().remove(&job.account_id);
            return;
        }
    };

    let profile_path = match storage::profile_dir(app, &account.id) {
        Ok(p) => p,
        Err(e) => {
            mark_error(app, &job.account_id, FetchStatus::Error, e);
            state.active_captures.lock().unwrap().remove(&job.account_id);
            return;
        }
    };

    let (result_tx, result_rx) = oneshot::channel::<ExtractedPayload>();
    let tx_holder = Arc::new(Mutex::new(Some(result_tx)));
    let last_debug: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));

    let label = format!(
        "capture-{}-{}",
        &account.id.chars().take(8).collect::<String>(),
        Utc::now().timestamp_millis() % 100000
    );

    let script = build_extractor_script(&account.provider, false);
    let tx_for_title = Arc::clone(&tx_holder);
    let debug_for_title = Arc::clone(&last_debug);

    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(parsed_url))
        .title("Spinset Capture")
        .data_directory(profile_path)
        .initialization_script(&script)
        .skip_taskbar(true)
        .decorations(false)
        .focused(false)
        .inner_size(1100.0, 820.0)
        .on_document_title_changed(move |_win, title| {
            if let Some(json_part) = title.strip_prefix(MSG_PREFIX) {
                if let Ok(payload) = serde_json::from_str::<ExtractedPayload>(json_part) {
                    if payload.kind == "debug" {
                        if let Some(snip) = payload.raw_snippet {
                            *debug_for_title.lock().unwrap() = Some(snip);
                        }
                        return;
                    }
                    if let Some(sender) = tx_for_title.lock().unwrap().take() {
                        let _ = sender.send(payload);
                    }
                }
            }
        });

    if settings.use_offscreen_capture {
        builder = builder.visible(true).position(-24000.0, -24000.0);
    } else {
        builder = builder.visible(false);
    }

    let capture_win = match builder.build() {
        Ok(w) => w,
        Err(e) => {
            mark_error(
                app,
                &job.account_id,
                FetchStatus::Error,
                format!("無法建立背景 WebView: {e}"),
            );
            state.active_captures.lock().unwrap().remove(&job.account_id);
            return;
        }
    };

    state
        .running_capture_labels
        .lock()
        .unwrap()
        .insert(job.account_id.clone(), label.clone());

    let mut timeout_secs = settings.capture_timeout_seconds.clamp(8, 60);
    if account.provider == Provider::Antigravity {
        timeout_secs = timeout_secs.max(25);
    }
    let outcome = tokio::time::timeout(
        std::time::Duration::from_secs(timeout_secs),
        result_rx,
    )
    .await;

    state
        .running_capture_labels
        .lock()
        .unwrap()
        .remove(&job.account_id);

    let _ = capture_win.destroy();

    match outcome {
        Ok(Ok(payload)) => {
            apply_extracted_payload(app, &job.account_id, payload);
        }
        Ok(Err(_)) => {
            let is_login_open = state
                .open_login_accounts
                .lock()
                .unwrap()
                .contains(&job.account_id);
            if !is_login_open {
                mark_error(
                    app,
                    &job.account_id,
                    FetchStatus::Idle,
                    "背景擷取已取消".to_string(),
                );
            }
        }
        Err(_) => {
            let debug_snip = last_debug.lock().unwrap().take();
            if let Some(snip) = debug_snip {
                let mut data = state.data.lock().unwrap();
                if let Some(acc) = data.accounts.iter_mut().find(|a| a.id == job.account_id) {
                    acc.usage.raw_snippet = Some(snip);
                }
            }
            mark_error(
                app,
                &job.account_id,
                FetchStatus::Timeout,
                format!("超過 {timeout_secs} 秒未偵測到用量，請點開頁面確認登入狀態"),
            );
        }
    }

    state.active_captures.lock().unwrap().remove(&job.account_id);
}

fn mark_error(app: &AppHandle, account_id: &str, status: FetchStatus, msg: String) {
    let state = app.state::<AppState>();
    let updated_data = {
        let mut data = state.data.lock().unwrap();
        if let Some(acc) = data.accounts.iter_mut().find(|a| a.id == account_id) {
            acc.usage.status = status;
            acc.usage.status_message = Some(msg);
            acc.usage.last_attempt_at = Some(Utc::now().to_rfc3339());
        }
        let cloned = data.clone();
        let _ = storage::save_data(app, &cloned);
        cloned
    };
    let _ = app.emit("data-updated", updated_data);
}

pub fn enqueue_account(
    app: &AppHandle,
    account_id: String,
    force: bool,
    override_ttl_minutes: Option<u64>,
) {
    let state = app.state::<AppState>();
    if state.open_login_accounts.lock().unwrap().contains(&account_id) {
        return;
    }
    {
        let mut active = state.active_captures.lock().unwrap();
        if active.contains(&account_id) {
            return;
        }
        active.insert(account_id.clone());
    }
    let _ = state.capture_tx.send(CaptureJob {
        account_id,
        force,
        override_ttl_minutes,
    });
}

pub fn enqueue_stale_accounts(app: &AppHandle, force: bool) {
    let state = app.state::<AppState>();
    let ids: Vec<String> = {
        let data = state.data.lock().unwrap();
        data.accounts
            .iter()
            .filter(|a| a.enabled && (force || a.auto_refresh_on_show))
            .map(|a| a.id.clone())
            .collect()
    };
    for id in ids {
        enqueue_account(app, id, force, None);
    }
}

pub fn enqueue_background_poll(app: &AppHandle, interval_minutes: u64) {
    let state = app.state::<AppState>();
    let ids: Vec<String> = {
        let data = state.data.lock().unwrap();
        data.accounts
            .iter()
            .filter(|a| a.enabled && a.usage.status != FetchStatus::NeedsLogin)
            .map(|a| a.id.clone())
            .collect()
    };
    for id in ids {
        enqueue_account(app, id, false, Some(interval_minutes.max(1)));
    }
}

pub async fn open_login_webview(app: AppHandle, account_id: String) -> Result<(), String> {
    let state = app.state::<AppState>();
    let account = {
        let data = state.data.lock().unwrap();
        data.accounts
            .iter()
            .find(|a| a.id == account_id)
            .cloned()
            .ok_or_else(|| "找不到指定的帳號".to_string())?
    };

    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.hide();
    }

    let running_label = state
        .running_capture_labels
        .lock()
        .unwrap()
        .remove(&account.id);
    if let Some(cap_label) = running_label {
        if let Some(cap_win) = app.get_webview_window(&cap_label) {
            let _ = cap_win.destroy();
        }
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }

    let safe_id: String = account
        .id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(16)
        .collect();
    let label = format!("login-{safe_id}");

    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.show();
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }

    let parsed_url = url::Url::parse(&account.url).map_err(|e| format!("網址無效: {e}"))?;
    let profile_path = storage::profile_dir(&app, &account.id)?;
    let script = build_extractor_script(&account.provider, true);

    state
        .open_login_accounts
        .lock()
        .unwrap()
        .insert(account.id.clone());

    let app_for_title = app.clone();
    let acc_id_for_title = account.id.clone();

    let win = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(parsed_url))
        .title(format!("Spinset · {} (登入 / 檢視用量)", account.label))
        .data_directory(profile_path)
        .initialization_script(&script)
        .inner_size(1120.0, 780.0)
        .center()
        .on_document_title_changed(move |_win, title| {
            if let Some(json_part) = title.strip_prefix(MSG_PREFIX) {
                if let Ok(payload) = serde_json::from_str::<ExtractedPayload>(json_part) {
                    if payload.kind == "usage" {
                        apply_extracted_payload(&app_for_title, &acc_id_for_title, payload);
                    }
                }
            }
        })
        .build()
        .map_err(|e| {
            state.open_login_accounts.lock().unwrap().remove(&account.id);
            format!("無法開啟帳號視窗: {e}")
        })?;

    let app_for_close = app.clone();
    let acc_id_for_close = account.id.clone();
    win.on_window_event(move |event| {
        if let WindowEvent::Destroyed = event {
            let st = app_for_close.state::<AppState>();
            st.open_login_accounts
                .lock()
                .unwrap()
                .remove(&acc_id_for_close);
        }
    });

    let _ = win.set_focus();
    Ok(())
}
