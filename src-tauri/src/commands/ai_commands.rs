use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::State;

pub const DEFAULT_GEMINI_MODEL: &str = "gemini-flash-latest";
pub const MAX_TRANSIENT_RETRIES: u32 = 2;
pub const CONNECT_TIMEOUT_SECS: u64 = 10;
pub const LIST_MODELS_TIMEOUT_SECS: u64 = 20;
pub const GENERATE_ATTEMPT_TIMEOUT_SECS: u64 = 35;
pub const HEALTH_CHECK_ATTEMPT_TIMEOUT_SECS: u64 = 20;
pub const HEALTH_CHECK_TOTAL_BUDGET_SECS: u64 = 40;
pub const GENERATE_TOTAL_BUDGET_SECS: u64 = 45;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiStatusResponse {
    pub configured: bool,
    pub masked_key: String,
    pub model: String,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GeminiModelInfo {
    pub id: String,
    pub display_name: String,
    pub description: String,
    pub recommended: bool,
    pub recommendation_tag: Option<String>,
    pub input_token_limit: Option<u64>,
    pub output_token_limit: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiModelListResponse {
    pub models: Vec<GeminiModelInfo>,
    pub recommended_model: Option<String>,
    pub active_model: String,
    pub active_model_available: bool,
    pub fetched_from_google_api: bool,
    pub http_status: u16,
    pub latency_ms: u64,
    pub attempts: u32,
    pub raw_model_count: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiPartInput {
    pub text: Option<String>,
    pub mime_type: Option<String>,
    pub base64_data: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiGenerateRequest {
    pub model: Option<String>,
    pub parts: Vec<GeminiPartInput>,
    pub system_instruction: Option<String>,
    pub response_mime_type: Option<String>,
    pub temperature: Option<f32>,
    pub max_output_tokens: Option<u32>,
    pub is_health_check: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiUsageMetadata {
    pub prompt_token_count: Option<u64>,
    pub candidates_token_count: Option<u64>,
    pub total_token_count: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiGenerateResponse {
    pub text: String,
    pub model: String,
    pub usage_metadata: Option<GeminiUsageMetadata>,
    pub latency_ms: u64,
    pub attempts: u32,
}

pub struct GeminiConfigState {
    api_key: Mutex<Option<String>>,
    key_source: Mutex<String>,
    model: Mutex<String>,
    http_client: reqwest::Client,
}

impl Default for GeminiConfigState {
    fn default() -> Self {
        Self::new()
    }
}

impl GeminiConfigState {
    pub fn new() -> Self {
        let (initial_key, source) = Self::load_initial_api_key();
        let initial_model = Self::load_initial_model();
        let http_client = Self::build_http_client();
        Self {
            api_key: Mutex::new(initial_key),
            key_source: Mutex::new(source),
            model: Mutex::new(initial_model),
            http_client,
        }
    }

    fn build_http_client() -> reqwest::Client {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(CONNECT_TIMEOUT_SECS))
            .timeout(Duration::from_secs(GENERATE_ATTEMPT_TIMEOUT_SECS))
            .pool_idle_timeout(Duration::from_secs(60))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    }

    pub fn is_placeholder_key(val: &str) -> bool {
        let upper = val.trim().to_uppercase();
        upper.is_empty()
            || upper.len() < 10
            || upper.contains("YOUR_GEMINI_API_KEY")
            || upper.contains("YOUR_API_KEY")
            || upper.contains("PLACEHOLDER")
            || upper.contains("REPLACE_ME")
    }

    pub fn mask_api_key(key: &str) -> String {
        let trimmed = key.trim();
        if trimmed.is_empty() {
            return String::new();
        }
        if trimmed.len() <= 8 {
            return "****".to_string();
        }
        format!("{}...{}", &trimmed[..4], &trimmed[trimmed.len() - 4..])
    }

    pub fn validate_model_name(model: &str) -> Result<String, String> {
        let trimmed = model.trim().trim_start_matches("models/");
        if trimmed.is_empty()
            || trimmed.len() > 80
            || !trimmed
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.' || c == '_')
        {
            return Err(format!("INVALID_MODEL: Invalid Gemini model identifier: '{}'", model));
        }
        Ok(trimmed.to_string())
    }

    fn read_dotenv_var(var_name: &str) -> Option<String> {
        let candidates = [
            std::path::PathBuf::from(".env"),
            std::path::PathBuf::from("../.env"),
            std::env::current_dir().map(|p| p.join(".env")).unwrap_or_default(),
            std::env::current_dir().map(|p| p.join("../.env")).unwrap_or_default(),
        ];

        for path in &candidates {
            if path.exists() && path.is_file() {
                if let Ok(content) = std::fs::read_to_string(path) {
                    for line in content.lines() {
                        let trimmed = line.trim();
                        if trimmed.is_empty() || trimmed.starts_with('#') {
                            continue;
                        }
                        if let Some((k, v)) = trimmed.split_once('=') {
                            if k.trim() == var_name {
                                let clean = v.trim().trim_matches('"').trim_matches('\'').to_string();
                                if !clean.is_empty() {
                                    return Some(clean);
                                }
                            }
                        }
                    }
                    break;
                }
            }
        }
        None
    }

    fn load_initial_api_key() -> (Option<String>, String) {
        if let Ok(val) = std::env::var("GEMINI_API_KEY") {
            if !Self::is_placeholder_key(&val) {
                return (Some(val.trim().to_string()), "ENV".to_string());
            }
        }
        if let Some(val) = Self::read_dotenv_var("GEMINI_API_KEY") {
            if !Self::is_placeholder_key(&val) {
                return (Some(val), "DOTENV".to_string());
            }
        }
        (None, "NONE".to_string())
    }

    fn load_initial_model() -> String {
        if let Ok(m) = std::env::var("GEMINI_MODEL") {
            if let Ok(valid) = Self::validate_model_name(&m) {
                return valid;
            }
        }
        if let Some(m) = Self::read_dotenv_var("GEMINI_MODEL") {
            if let Ok(valid) = Self::validate_model_name(&m) {
                return valid;
            }
        }
        DEFAULT_GEMINI_MODEL.to_string()
    }

    pub fn status(&self) -> GeminiStatusResponse {
        let key_guard = self.api_key.lock().unwrap();
        let src_guard = self.key_source.lock().unwrap();
        let model_guard = self.model.lock().unwrap();

        match key_guard.as_deref() {
            Some(k) if !Self::is_placeholder_key(k) => GeminiStatusResponse {
                configured: true,
                masked_key: Self::mask_api_key(k),
                model: model_guard.clone(),
                source: src_guard.clone(),
            },
            _ => GeminiStatusResponse {
                configured: false,
                masked_key: String::new(),
                model: model_guard.clone(),
                source: "NONE".to_string(),
            },
        }
    }

    pub fn set_session_key(&self, raw_key: &str) -> Result<GeminiStatusResponse, String> {
        let trimmed = raw_key.trim();
        let mut key_guard = self.api_key.lock().unwrap();
        let mut src_guard = self.key_source.lock().unwrap();

        if trimmed.is_empty() {
            *key_guard = None;
            *src_guard = "NONE".to_string();
        } else if Self::is_placeholder_key(trimmed) {
            return Err("Provided value looks like an invalid or placeholder API key.".to_string());
        } else {
            *key_guard = Some(trimmed.to_string());
            *src_guard = "SESSION_MEMORY".to_string();
        }
        drop(key_guard);
        drop(src_guard);
        Ok(self.status())
    }

    pub fn set_model(&self, model: &str) -> Result<GeminiStatusResponse, String> {
        let valid = Self::validate_model_name(model)?;
        let mut model_guard = self.model.lock().unwrap();
        *model_guard = valid;
        drop(model_guard);
        Ok(self.status())
    }

    pub fn get_key_internal(&self) -> Option<String> {
        self.api_key.lock().unwrap().clone()
    }

    pub fn get_model_internal(&self) -> String {
        self.model.lock().unwrap().clone()
    }

    pub fn http_client(&self) -> &reqwest::Client {
        &self.http_client
    }
}

/// Ensures raw API keys can never leak into error strings or diagnostics.
pub fn redact_key_from_text(input: &str, api_key: &str) -> String {
    let trimmed = api_key.trim();
    if trimmed.is_empty() {
        return input.to_string();
    }
    input.replace(trimmed, "[REDACTED_API_KEY]")
}

/// Returns true ONLY for transient server/timeout HTTP status codes.
/// Auth (401/403), missing model (404), bad request (400), and quota (429) are never retried.
pub fn is_retryable_http_status(status: u16) -> bool {
    matches!(status, 408 | 500 | 502 | 503 | 504)
}

/// Deterministic bounded exponential backoff between retries:
/// retry 0 -> 700 ms, retry 1 -> 1600 ms.
pub fn retry_backoff_ms(retry_index: u32) -> u64 {
    match retry_index {
        0 => 700,
        1 => 1600,
        _ => 2500,
    }
}

fn classify_reqwest_error(err: &reqwest::Error, api_key: &str, attempt: u32, timeout_secs: u64) -> (String, bool) {
    let raw = redact_key_from_text(&err.to_string(), api_key);
    let lower = raw.to_ascii_lowercase();

    if err.is_timeout() || lower.contains("timed out") || lower.contains("deadline has elapsed") {
        return (
            format!(
                "GEMINI_TIMEOUT: Backend request to generativelanguage.googleapis.com timed out after {}s (attempt {}).",
                timeout_secs, attempt
            ),
            true,
        );
    }

    if lower.contains("dns") || lower.contains("failed to lookup address") || lower.contains("no such host") {
        return (
            format!("GEMINI_DNS_ERROR: DNS lookup failed for generativelanguage.googleapis.com ({}).", raw),
            true,
        );
    }

    if lower.contains("tls") || lower.contains("ssl") || lower.contains("certificate") || lower.contains("handshake") {
        return (
            format!("GEMINI_TLS_ERROR: TLS handshake/certificate error communicating with Google API ({}).", raw),
            false,
        );
    }

    if err.is_connect() || lower.contains("connection refused") || lower.contains("connection reset") || lower.contains("proxy") {
        return (
            format!("GEMINI_CONNECT_ERROR: Could not connect to generativelanguage.googleapis.com ({}).", raw),
            true,
        );
    }

    (
        format!("GEMINI_NETWORK_ERROR: Network error while calling Google API ({}).", raw),
        true,
    )
}

fn format_http_error(status: u16, body: &str, api_key: &str) -> String {
    let clean_body = redact_key_from_text(body, api_key);
    let compact: String = clean_body.chars().take(420).collect();
    format!("GEMINI_HTTP_{}: {}", status, compact)
}

/// Extracts `(major, minor)` version from identifiers like `gemini-2.5-flash-lite` or `gemini-3-flash`.
fn parse_gemini_version(id: &str) -> (u32, u32) {
    let lower = id.to_ascii_lowercase();
    let rest = lower.strip_prefix("gemini-").unwrap_or(&lower);
    let token = rest.split('-').next().unwrap_or("");
    if let Some((maj, min)) = token.split_once('.') {
        if let (Ok(a), Ok(b)) = (maj.parse::<u32>(), min.parse::<u32>()) {
            return (a, b);
        }
    } else if let Ok(a) = token.parse::<u32>() {
        return (a, 0);
    }
    (0, 0)
}

fn is_usable_generate_content_model(id: &str, description: &str) -> bool {
    let lower = id.to_ascii_lowercase();
    if !lower.starts_with("gemini-") {
        return false;
    }

    let excluded_tokens = [
        "embedding",
        "aqa",
        "imagen",
        "veo",
        "tts",
        "audio",
        "image-generation",
        "image-preview",
        "robotics",
        "computer-use",
        "deep-research",
        "live-",
        "-live",
        "gemma",
    ];
    if excluded_tokens.iter().any(|tok| lower.contains(tok)) {
        return false;
    }

    let desc_lower = description.to_ascii_lowercase();
    if desc_lower.contains("deprecated")
        || desc_lower.contains("discontinued")
        || desc_lower.contains("legacy model")
        || desc_lower.contains("no longer available")
    {
        return false;
    }

    true
}

/// Lower rank tuple = higher priority in UI and default recommendation.
/// Prioritizes stable, economical Flash models over previews, dated snapshots, and Pro models.
fn model_sort_key(id: &str) -> (u8, std::cmp::Reverse<(u32, u32)>, u8, String) {
    let lower = id.to_ascii_lowercase();
    let version = parse_gemini_version(&lower);
    let is_preview = lower.contains("preview") || lower.contains("-exp") || lower.contains("experimental");
    let is_flash = lower.contains("flash");
    let is_flash_lite = lower.contains("flash-lite") || lower.contains("flash_lite");
    let is_pro = lower.contains("-pro");
    let is_latest_alias = lower.ends_with("-latest");
    let has_dated_suffix = lower
        .rsplit('-')
        .next()
        .map(|seg| seg.len() >= 2 && seg.chars().all(|c| c.is_ascii_digit()))
        .unwrap_or(false);

    let tier: u8 = if is_flash && !is_flash_lite && !is_preview && !is_latest_alias {
        1
    } else if is_flash_lite && !is_preview && !is_latest_alias {
        2
    } else if is_flash && is_latest_alias {
        3
    } else if is_flash && is_preview {
        4
    } else if is_pro && !is_preview {
        5
    } else if is_pro {
        6
    } else {
        7
    };

    let snapshot_penalty: u8 = if has_dated_suffix { 1 } else { 0 };
    (tier, std::cmp::Reverse(version), snapshot_penalty, lower)
}

fn build_recommendation_tag(id: &str, is_recommended: bool) -> Option<String> {
    if is_recommended {
        return Some("Recommended Flash".to_string());
    }
    let lower = id.to_ascii_lowercase();
    if lower.contains("flash-lite") {
        Some("Economical Flash".to_string())
    } else if lower.contains("flash") && (lower.contains("preview") || lower.contains("exp")) {
        Some("Preview Flash".to_string())
    } else if lower.contains("flash") {
        Some("Fast Flash".to_string())
    } else if lower.contains("-pro") {
        Some("Pro".to_string())
    } else {
        None
    }
}

/// Pure parser & ranker for Google Gemini `GET /v1beta/models` payloads.
pub fn parse_and_rank_gemini_models(
    raw_models: &[Value],
    current_active_model: &str,
) -> GeminiModelListResponse {
    let mut collected: Vec<GeminiModelInfo> = Vec::new();
    let mut seen = std::collections::HashSet::new();

    for item in raw_models {
        let supports_generate = item
            .get("supportedGenerationMethods")
            .and_then(|v| v.as_array())
            .map(|methods| {
                methods
                    .iter()
                    .any(|m| m.as_str() == Some("generateContent"))
            })
            .unwrap_or(false);

        if !supports_generate {
            continue;
        }

        let raw_name = match item.get("name").and_then(|v| v.as_str()) {
            Some(n) => n,
            None => continue,
        };
        let id = match GeminiConfigState::validate_model_name(raw_name) {
            Ok(valid) => valid,
            Err(_) => continue,
        };

        let description = item
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();

        if !is_usable_generate_content_model(&id, &description) {
            continue;
        }
        if !seen.insert(id.clone()) {
            continue;
        }

        let display_name = item
            .get("displayName")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| id.clone());

        collected.push(GeminiModelInfo {
            id,
            display_name,
            description,
            recommended: false,
            recommendation_tag: None,
            input_token_limit: item.get("inputTokenLimit").and_then(|v| v.as_u64()),
            output_token_limit: item.get("outputTokenLimit").and_then(|v| v.as_u64()),
        });
    }

    collected.sort_by_key(|m| model_sort_key(&m.id));

    let recommended_model = collected.first().map(|m| m.id.clone());
    for (idx, model) in collected.iter_mut().enumerate() {
        let is_rec = idx == 0;
        model.recommended = is_rec;
        model.recommendation_tag = build_recommendation_tag(&model.id, is_rec);
    }

    let normalized_active = current_active_model
        .trim()
        .trim_start_matches("models/")
        .to_string();
    let active_model_available = collected.iter().any(|m| m.id == normalized_active);

    GeminiModelListResponse {
        models: collected,
        recommended_model,
        active_model: normalized_active,
        active_model_available,
        fetched_from_google_api: false,
        http_status: 0,
        latency_ms: 0,
        attempts: 0,
        raw_model_count: raw_models.len(),
    }
}

#[tauri::command]
pub fn get_gemini_status(state: State<'_, GeminiConfigState>) -> Result<GeminiStatusResponse, String> {
    Ok(state.status())
}

#[tauri::command]
pub fn set_gemini_api_key(
    api_key: String,
    state: State<'_, GeminiConfigState>,
) -> Result<GeminiStatusResponse, String> {
    state.set_session_key(&api_key)
}

#[tauri::command]
pub fn set_gemini_model(
    model: String,
    state: State<'_, GeminiConfigState>,
) -> Result<GeminiStatusResponse, String> {
    state.set_model(&model)
}

#[tauri::command]
pub async fn list_gemini_models(
    state: State<'_, GeminiConfigState>,
) -> Result<GeminiModelListResponse, String> {
    let api_key = state
        .get_key_internal()
        .ok_or_else(|| "API_KEY_MISSING: Gemini API key is not configured in backend memory or .env.".to_string())?;

    let active_model = state.get_model_internal();
    let client = state.http_client();
    let started = Instant::now();

    let mut all_raw_models: Vec<Value> = Vec::new();
    let mut next_page_token: Option<String> = None;
    let mut total_attempts: u32 = 0;
    let mut last_http_status: u16 = 0;

    for _page in 0..3 {
        let mut query_params: Vec<(&str, &str)> = vec![("pageSize", "100")];
        if let Some(ref token) = next_page_token {
            query_params.push(("pageToken", token.as_str()));
        }
        let endpoint = reqwest::Url::parse_with_params(
            "https://generativelanguage.googleapis.com/v1beta/models",
            &query_params,
        )
        .map_err(|e| format!("URL_BUILD_ERROR: {}", e))?;

        let mut page_parsed: Option<Value> = None;
        let mut last_err = String::new();

        for retry in 0..=MAX_TRANSIENT_RETRIES {
            total_attempts += 1;
            let resp_res = client
                .get(endpoint.clone())
                .header("x-goog-api-key", &api_key)
                .timeout(Duration::from_secs(LIST_MODELS_TIMEOUT_SECS))
                .send()
                .await;

            match resp_res {
                Ok(resp) => {
                    let status = resp.status().as_u16();
                    last_http_status = status;
                    let resp_text = match resp.text().await {
                        Ok(t) => t,
                        Err(e) => {
                            let (msg, retryable) = classify_reqwest_error(
                                &e,
                                &api_key,
                                total_attempts,
                                LIST_MODELS_TIMEOUT_SECS,
                            );
                            last_err = msg;
                            if retryable && retry < MAX_TRANSIENT_RETRIES {
                                tokio::time::sleep(Duration::from_millis(retry_backoff_ms(retry))).await;
                                continue;
                            }
                            return Err(last_err);
                        }
                    };

                    if (200..300).contains(&status) {
                        let parsed: Value = serde_json::from_str(&resp_text)
                            .map_err(|e| format!("RESPONSE_PARSE_ERROR: {}", e))?;
                        page_parsed = Some(parsed);
                        break;
                    }

                    let formatted = format_http_error(status, &resp_text, &api_key);
                    if is_retryable_http_status(status) && retry < MAX_TRANSIENT_RETRIES {
                        last_err = formatted;
                        tokio::time::sleep(Duration::from_millis(retry_backoff_ms(retry))).await;
                        continue;
                    }
                    return Err(formatted);
                }
                Err(e) => {
                    let (msg, retryable) = classify_reqwest_error(
                        &e,
                        &api_key,
                        total_attempts,
                        LIST_MODELS_TIMEOUT_SECS,
                    );
                    last_err = msg;
                    if retryable && retry < MAX_TRANSIENT_RETRIES {
                        tokio::time::sleep(Duration::from_millis(retry_backoff_ms(retry))).await;
                        continue;
                    }
                    return Err(last_err);
                }
            }
        }

        let parsed = match page_parsed {
            Some(v) => v,
            None => return Err(last_err),
        };

        if let Some(arr) = parsed.get("models").and_then(|v| v.as_array()) {
            all_raw_models.extend(arr.iter().cloned());
        }

        match parsed
            .get("nextPageToken")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
        {
            Some(tok) => next_page_token = Some(tok.to_string()),
            None => break,
        }
    }

    let mut ranked = parse_and_rank_gemini_models(&all_raw_models, &active_model);
    ranked.fetched_from_google_api = true;
    ranked.http_status = last_http_status;
    ranked.latency_ms = started.elapsed().as_millis() as u64;
    ranked.attempts = total_attempts;
    ranked.raw_model_count = all_raw_models.len();
    Ok(ranked)
}

fn build_generate_body(request: &GeminiGenerateRequest, disable_thinking: bool) -> Value {
    let mut content_parts: Vec<Value> = Vec::new();
    for part in &request.parts {
        if let Some(ref txt) = part.text {
            content_parts.push(json!({ "text": txt }));
        } else if let (Some(ref mime), Some(ref b64)) = (&part.mime_type, &part.base64_data) {
            content_parts.push(json!({
                "inline_data": {
                    "mime_type": mime,
                    "data": b64
                }
            }));
        }
    }

    let mut body = json!({
        "contents": [
            {
                "role": "user",
                "parts": content_parts
            }
        ]
    });

    if let Some(ref sys_inst) = request.system_instruction {
        if !sys_inst.trim().is_empty() {
            body["system_instruction"] = json!({
                "parts": [{ "text": sys_inst }]
            });
        }
    }

    let mut gen_cfg = serde_json::Map::new();
    if let Some(ref mime) = request.response_mime_type {
        if !mime.trim().is_empty() {
            gen_cfg.insert("responseMimeType".to_string(), json!(mime));
        }
    }
    if let Some(temp) = request.temperature {
        gen_cfg.insert("temperature".to_string(), json!(temp));
    }
    if let Some(max_tok) = request.max_output_tokens {
        if max_tok > 0 {
            gen_cfg.insert("maxOutputTokens".to_string(), json!(max_tok));
        }
    }
    if disable_thinking {
        gen_cfg.insert("thinkingConfig".to_string(), json!({ "thinkingBudget": 0 }));
    }
    if !gen_cfg.is_empty() {
        body["generationConfig"] = Value::Object(gen_cfg);
    }

    body
}

#[tauri::command]
pub async fn gemini_generate_content(
    request: GeminiGenerateRequest,
    state: State<'_, GeminiConfigState>,
) -> Result<GeminiGenerateResponse, String> {
    let api_key = state
        .get_key_internal()
        .ok_or_else(|| "API_KEY_MISSING: Gemini API key is not configured in backend memory or .env.".to_string())?;

    let raw_model = request
        .model
        .clone()
        .unwrap_or_else(|| state.get_model_internal());
    let model = GeminiConfigState::validate_model_name(&raw_model)?;

    if request.parts.is_empty() {
        return Err("INVALID_REQUEST: Prompt parts cannot be empty.".to_string());
    }

    let is_health_check = request.is_health_check.unwrap_or(false);
    let attempt_timeout_secs = if is_health_check {
        HEALTH_CHECK_ATTEMPT_TIMEOUT_SECS
    } else {
        GENERATE_ATTEMPT_TIMEOUT_SECS
    };
    let total_budget_secs = if is_health_check {
        HEALTH_CHECK_TOTAL_BUDGET_SECS
    } else {
        GENERATE_TOTAL_BUDGET_SECS
    };

    // For health checks on Flash models, disable hidden thinking tokens first to keep latency minimal
    // (automatically falls back without thinkingConfig if a model rejects the field with HTTP 400).
    let mut use_zero_thinking = is_health_check && model.to_ascii_lowercase().contains("flash");

    let endpoint = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent",
        model
    );

    let client = state.http_client();
    let started = Instant::now();
    let mut attempts: u32 = 0;
    let mut last_err = String::new();

    for retry in 0..=MAX_TRANSIENT_RETRIES {
        let elapsed_secs = started.elapsed().as_secs();
        if retry > 0 && elapsed_secs >= total_budget_secs.saturating_sub(5) {
            break;
        }

        let remaining_budget = total_budget_secs.saturating_sub(elapsed_secs).max(5);
        let this_timeout = attempt_timeout_secs.min(remaining_budget);

        let body = build_generate_body(&request, use_zero_thinking);
        attempts += 1;

        let resp_res = client
            .post(&endpoint)
            .header("x-goog-api-key", &api_key)
            .header("content-type", "application/json")
            .timeout(Duration::from_secs(this_timeout))
            .json(&body)
            .send()
            .await;

        match resp_res {
            Ok(resp) => {
                let status = resp.status().as_u16();
                let resp_text = match resp.text().await {
                    Ok(t) => t,
                    Err(e) => {
                        let (msg, retryable) =
                            classify_reqwest_error(&e, &api_key, attempts, this_timeout);
                        last_err = msg;
                        if retryable && retry < MAX_TRANSIENT_RETRIES {
                            tokio::time::sleep(Duration::from_millis(retry_backoff_ms(retry))).await;
                            continue;
                        }
                        return Err(last_err);
                    }
                };

                if (200..300).contains(&status) {
                    let parsed: Value = serde_json::from_str(&resp_text)
                        .map_err(|e| format!("RESPONSE_PARSE_ERROR: {}", e))?;

                    let mut combined_text = String::new();
                    if let Some(parts) = parsed["candidates"][0]["content"]["parts"].as_array() {
                        for p in parts {
                            if let Some(t) = p["text"].as_str() {
                                combined_text.push_str(t);
                            }
                        }
                    }

                    let usage_metadata = parsed.get("usageMetadata").map(|u| GeminiUsageMetadata {
                        prompt_token_count: u.get("promptTokenCount").and_then(|v| v.as_u64()),
                        candidates_token_count: u.get("candidatesTokenCount").and_then(|v| v.as_u64()),
                        total_token_count: u.get("totalTokenCount").and_then(|v| v.as_u64()),
                    });

                    return Ok(GeminiGenerateResponse {
                        text: combined_text,
                        model,
                        usage_metadata,
                        latency_ms: started.elapsed().as_millis() as u64,
                        attempts,
                    });
                }

                // Graceful fallback if a specific model does not support thinkingConfig
                if status == 400
                    && use_zero_thinking
                    && resp_text.to_ascii_lowercase().contains("thinking")
                {
                    use_zero_thinking = false;
                    continue;
                }

                let formatted = format_http_error(status, &resp_text, &api_key);
                if is_retryable_http_status(status) && retry < MAX_TRANSIENT_RETRIES {
                    last_err = formatted;
                    tokio::time::sleep(Duration::from_millis(retry_backoff_ms(retry))).await;
                    continue;
                }
                return Err(formatted);
            }
            Err(e) => {
                let (msg, retryable) =
                    classify_reqwest_error(&e, &api_key, attempts, this_timeout);
                last_err = msg;
                if retryable && retry < MAX_TRANSIENT_RETRIES {
                    let next_delay_ms = retry_backoff_ms(retry);
                    if started.elapsed().as_secs() + 5 < total_budget_secs {
                        tokio::time::sleep(Duration::from_millis(next_delay_ms)).await;
                        continue;
                    }
                }
                return Err(last_err);
            }
        }
    }

    Err(last_err)
}

#[cfg(test)]
mod tests {
    use super::{
        is_retryable_http_status, parse_and_rank_gemini_models, redact_key_from_text,
        retry_backoff_ms, GeminiConfigState, DEFAULT_GEMINI_MODEL,
    };
    use serde_json::json;

    #[test]
    fn test_validate_model_name_prevents_url_injection() {
        assert_eq!(
            GeminiConfigState::validate_model_name("models/gemini-2.5-flash-lite").unwrap(),
            "gemini-2.5-flash-lite"
        );
        assert!(GeminiConfigState::validate_model_name("gemini-flash-latest").is_ok());
        assert!(GeminiConfigState::validate_model_name("../evil").is_err());
        assert!(GeminiConfigState::validate_model_name("gemini?key=123").is_err());
        assert!(GeminiConfigState::validate_model_name("").is_err());
    }

    #[test]
    fn test_session_key_is_never_returned_raw_in_status() {
        let state = GeminiConfigState {
            api_key: std::sync::Mutex::new(None),
            key_source: std::sync::Mutex::new("NONE".to_string()),
            model: std::sync::Mutex::new(DEFAULT_GEMINI_MODEL.to_string()),
            http_client: reqwest::Client::new(),
        };

        assert!(!state.status().configured);
        assert!(state.set_session_key("your_gemini_api_key_here").is_err());

        let synthetic_key = ["TEST", "SYNTHETIC", "KEY", "1234567890"].join("_");
        let st = state.set_session_key(&synthetic_key).expect("Should store key in memory");
        assert!(st.configured);
        assert_eq!(st.source, "SESSION_MEMORY");
        assert!(!st.masked_key.contains("SYNTHETIC_KEY"));
        assert_eq!(st.masked_key, "TEST...7890");

        let cleared = state.set_session_key("").expect("Should clear key");
        assert!(!cleared.configured);
        assert_eq!(cleared.masked_key, "");
    }

    #[test]
    fn test_retry_policy_never_retries_auth_model_or_quota_errors() {
        assert!(!is_retryable_http_status(400));
        assert!(!is_retryable_http_status(401));
        assert!(!is_retryable_http_status(403));
        assert!(!is_retryable_http_status(404));
        assert!(!is_retryable_http_status(429));

        assert!(is_retryable_http_status(408));
        assert!(is_retryable_http_status(500));
        assert!(is_retryable_http_status(502));
        assert!(is_retryable_http_status(503));
        assert!(is_retryable_http_status(504));

        assert!(retry_backoff_ms(1) > retry_backoff_ms(0));
    }

    #[test]
    fn test_redact_key_from_text_scrubs_secrets() {
        let fake = ["FAKE", "SECRET", "TOKEN", "9999"].join("_");
        let raw = format!("Error calling endpoint with key={}", fake);
        let safe = redact_key_from_text(&raw, &fake);
        assert!(!safe.contains(&fake));
        assert!(safe.contains("[REDACTED_API_KEY]"));
    }

    #[test]
    fn test_parse_and_rank_gemini_models_filters_and_recommends_stable_flash() {
        let payload = vec![
            json!({
                "name": "models/text-embedding-004",
                "displayName": "Text Embedding",
                "description": "Embedding model",
                "supportedGenerationMethods": ["embedContent"]
            }),
            json!({
                "name": "models/gemini-2.5-pro",
                "displayName": "Gemini 2.5 Pro",
                "description": "High-reasoning Pro model",
                "supportedGenerationMethods": ["generateContent"],
                "inputTokenLimit": 1048576,
                "outputTokenLimit": 65536
            }),
            json!({
                "name": "models/gemini-2.5-flash-lite",
                "displayName": "Gemini 2.5 Flash-Lite",
                "description": "Fast economical flash-lite model",
                "supportedGenerationMethods": ["generateContent"]
            }),
            json!({
                "name": "models/gemini-3.0-flash",
                "displayName": "Gemini 3.0 Flash",
                "description": "Current stable flash model",
                "supportedGenerationMethods": ["generateContent"]
            }),
            json!({
                "name": "models/gemini-2.5-flash-preview-tts",
                "displayName": "Gemini TTS",
                "description": "Audio synthesis model",
                "supportedGenerationMethods": ["generateContent"]
            }),
            json!({
                "name": "models/gemini-1.5-flash",
                "displayName": "Gemini 1.5 Flash",
                "description": "Deprecated legacy model",
                "supportedGenerationMethods": ["generateContent"]
            }),
        ];

        let ranked = parse_and_rank_gemini_models(&payload, "gemini-2.5-flash");
        assert_eq!(ranked.recommended_model.as_deref(), Some("gemini-3.0-flash"));
        assert!(!ranked.active_model_available);

        let ids: Vec<&str> = ranked.models.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(
            ids,
            vec!["gemini-3.0-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro"]
        );
        assert!(ranked.models[0].recommended);
        assert_eq!(
            ranked.models[0].recommendation_tag.as_deref(),
            Some("Recommended Flash")
        );
        assert!(!ranked.models[1].recommended);
    }

    #[test]
    fn test_parse_and_rank_recommends_flash_lite_when_standard_flash_unavailable() {
        let payload = vec![
            json!({
                "name": "models/gemini-2.5-pro",
                "displayName": "Gemini 2.5 Pro",
                "description": "Pro model",
                "supportedGenerationMethods": ["generateContent"]
            }),
            json!({
                "name": "models/gemini-2.5-flash-lite",
                "displayName": "Gemini 2.5 Flash-Lite",
                "description": "Stable economical Flash-Lite",
                "supportedGenerationMethods": ["generateContent"]
            }),
            json!({
                "name": "models/gemini-3-flash-preview",
                "displayName": "Gemini 3 Flash Preview",
                "description": "Preview model",
                "supportedGenerationMethods": ["generateContent"]
            }),
        ];

        let ranked = parse_and_rank_gemini_models(&payload, "gemini-2.5-flash-lite");
        assert_eq!(ranked.recommended_model.as_deref(), Some("gemini-2.5-flash-lite"));
        assert!(ranked.active_model_available);
    }
}
