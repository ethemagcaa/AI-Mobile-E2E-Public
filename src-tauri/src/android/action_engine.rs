use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex;

use super::driver::AndroidDriver;
use super::inspector::{ElementMatchResult, ElementRole, ScreenInspector, ScreenModel, UIElement};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ActionType {
    #[default]
    #[serde(alias = "OPEN", alias = "OPEN_APP", alias = "open", alias = "open_app")]
    Open,
    #[serde(alias = "TAP", alias = "tap", alias = "CLICK", alias = "click")]
    Tap,
    #[serde(alias = "TYPE", alias = "INPUT_TEXT", alias = "INPUTTEXT", alias = "input_text", alias = "type")]
    Type,
    #[serde(alias = "SWIPE", alias = "swipe")]
    Swipe,
    #[serde(alias = "SWIPE_UP", alias = "SWIPEUP", alias = "swipe_up")]
    SwipeUp,
    #[serde(alias = "SWIPE_DOWN", alias = "SWIPEDOWN", alias = "swipe_down")]
    SwipeDown,
    #[serde(alias = "SWIPE_LEFT", alias = "SWIPELEFT", alias = "swipe_left")]
    SwipeLeft,
    #[serde(alias = "SWIPE_RIGHT", alias = "SWIPERIGHT", alias = "swipe_right")]
    SwipeRight,
    #[serde(alias = "BACK", alias = "back")]
    Back,
    #[serde(alias = "HOME", alias = "home")]
    Home,
    #[serde(alias = "WAIT", alias = "wait")]
    Wait,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Action {
    #[serde(rename = "type")]
    pub action_type: ActionType,
    pub target: Option<String>,
    pub text: Option<String>,
    #[serde(default)]
    pub x: Option<u32>,
    #[serde(default)]
    pub y: Option<u32>,
    #[serde(default)]
    pub coordinates: Option<[u32; 2]>,
    #[serde(default)]
    pub from_x: Option<u32>,
    #[serde(default)]
    pub from_y: Option<u32>,
    #[serde(default)]
    pub to_x: Option<u32>,
    #[serde(default)]
    pub to_y: Option<u32>,
    #[serde(default)]
    pub value_ref: Option<String>,
    #[serde(default)]
    pub duration_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "UPPERCASE")]
pub enum ActionStatus {
    Pass,
    Fail,
    Blocked,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionTraceStep {
    pub step: String, // "OBSERVE", "RESOLVE", "ACT", "VERIFY"
    pub description: String,
    pub details: Option<String>,
    pub timestamp: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionResult {
    pub id: String,
    pub action: Action,
    pub status: ActionStatus,
    pub error_code: Option<String>,
    pub message: String,
    pub adb_command: Option<String>,
    pub matched_element: Option<UIElement>,
    pub match_reason: Option<String>,
    pub match_score: Option<u32>,
    pub before_package: String,
    pub after_package: String,
    pub before_elements_count: usize,
    pub after_elements_count: usize,
    pub screen_changed: bool,
    pub package_changed: bool,
    pub duration_ms: u64,
    pub timestamp: u64,
    pub trace: Vec<ActionTraceStep>,
}

#[derive(Clone)]
pub struct ActionEngine {
    driver: Arc<AndroidDriver>,
    inspector: Arc<ScreenInspector>,
    history: Arc<Mutex<Vec<ActionResult>>>,
}

impl ActionEngine {
    pub fn new(driver: Arc<AndroidDriver>, inspector: Arc<ScreenInspector>) -> Self {
        Self {
            driver,
            inspector,
            history: Arc::new(Mutex::new(Vec::new())),
        }
    }

    fn now_millis() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64
    }

    /// Basit Türkçe doğal komut ayrıştırıcı (Deterministic Regex / String Normalizer).
    pub fn parse_turkish_command(input: &str) -> Result<Action, String> {
        let trimmed = input.trim();
        let lower = trimmed.to_lowercase();

        // 1. Navigation Commands
        if lower == "geri" || lower == "geri dön" || lower == "geri git" || lower == "back" {
            return Ok(Action {
                action_type: ActionType::Back,
                ..Default::default()
            });
        }

        if lower == "ana ekrana dön" || lower == "ana ekran" || lower == "ana sayfa" || lower == "home" {
            return Ok(Action {
                action_type: ActionType::Home,
                ..Default::default()
            });
        }

        if lower == "aşağı kaydır" || lower == "aşağı" || lower == "swipe down" {
            return Ok(Action {
                action_type: ActionType::SwipeDown,
                ..Default::default()
            });
        }

        if lower == "yukarı kaydır" || lower == "yukarı" || lower == "swipe up" {
            return Ok(Action {
                action_type: ActionType::SwipeUp,
                ..Default::default()
            });
        }

        if lower == "sola kaydır" || lower == "sola" || lower == "swipe left" {
            return Ok(Action {
                action_type: ActionType::SwipeLeft,
                ..Default::default()
            });
        }

        if lower == "sağa kaydır" || lower == "sağa" || lower == "swipe right" {
            return Ok(Action {
                action_type: ActionType::SwipeRight,
                ..Default::default()
            });
        }

        // 2. Open Commands: "Play Store'u aç", "Play Store aç", "Ayarlar aç"
        if lower.ends_with(" aç") || lower.ends_with(" açın") || lower.ends_with(" calistir") || lower.ends_with(" çalıştır") {
            let mut target = trimmed;
            for suffix in &["'u aç", "'i aç", "'ı aç", "'ü aç", " uygulamasını aç", " uygulamasını açın", " aç", " açın", " çalıştır"] {
                if let Some(stripped) = target.strip_suffix(suffix) {
                    target = stripped;
                    break;
                }
            }
            if !target.trim().is_empty() {
                return Ok(Action {
                    action_type: ActionType::Open,
                    target: Some(target.trim().to_string()),
                    ..Default::default()
                });
            }
        }

        // 3. Tap Commands: "Play Store'a dokun", "Play Store'a tıkla", "Paketler tabı tıklanır.", "Giriş yap butonuna bas"
        let norm = Self::normalize_turkish(trimmed);
        if norm.contains("tikla") || norm.contains("dokun") || norm.contains("bas") || norm.contains("sec") {
            let cleaned = Self::clean_target_query(trimmed);
            if !cleaned.trim().is_empty() {
                return Ok(Action {
                    action_type: ActionType::Tap,
                    target: Some(cleaned),
                    ..Default::default()
                });
            }
        }

        // 4. Input Text Commands: "Metin yaz: merhaba", "merhaba yaz"
        if lower.starts_with("yaz:") || lower.starts_with("metin yaz:") {
            let parts: Vec<&str> = trimmed.splitn(2, ':').collect();
            if parts.len() == 2 && !parts[1].trim().is_empty() {
                return Ok(Action {
                    action_type: ActionType::Type,
                    text: Some(parts[1].trim().to_string()),
                    ..Default::default()
                });
            }
        } else if lower.ends_with(" yaz") {
            if let Some(text) = trimmed.strip_suffix(" yaz") {
                if !text.trim().is_empty() {
                    return Ok(Action {
                        action_type: ActionType::Type,
                        text: Some(text.trim().to_string()),
                        ..Default::default()
                    });
                }
            }
        }

        Err(format!("UNSUPPORTED_COMMAND: '{}' anlaşılamadı. Desteklenen örnekler: 'Play Store'u aç', 'Geri dön', 'Ana ekrana dön', 'Aşağı kaydır'", trimmed))
    }

    pub fn mask_credential(s: &str) -> String {
        let trimmed = s.trim();
        if trimmed.is_empty() {
            return String::new();
        }
        if trimmed.len() >= 10 {
            format!("{}******{}", &trimmed[..2], &trimmed[trimmed.len()-2..])
        } else {
            "••••••".to_string()
        }
    }

    pub fn normalize_turkish(s: &str) -> String {
        s.chars()
            .map(|c| match c {
                'ı' | 'I' | 'i' | 'İ' => 'i',
                'ğ' | 'Ğ' => 'g',
                'ü' | 'Ü' => 'u',
                'ş' | 'Ş' => 's',
                'ö' | 'Ö' => 'o',
                'ç' | 'Ç' => 'c',
                other => {
                    let mut lower_chars = other.to_lowercase();
                    lower_chars.next().unwrap_or(other)
                }
            })
            .map(|c| if c.is_alphanumeric() || c.is_whitespace() { c } else { ' ' })
            .collect::<String>()
            .split_whitespace()
            .collect::<Vec<&str>>()
            .join(" ")
    }

    pub fn clean_target_query(query: &str) -> String {
        let mut q = query.trim()
            .trim_matches(|c: char| c == '.' || c == ',' || c == ';' || c == ':' || c == '!' || c == '?' || c == '\'' || c == '"' || c == '“' || c == '”' || c == '’' || c == '`')
            .trim()
            .to_string();

        let suffixes = [
            " uygulamasını aç", " uygulamasını başlat", " uygulamasını", " uygulaması", " uygulamayı aç", " uygulamasını açın",
            " butonuna basılır", " butonu tıklanır", " butonuna tıklanır", " butonuna tıkla",
            " butonu tıkla", " butonuna bas", " butonu seçilir", " butonunu seç", " butonu",
            " tabına tıklanır", " tabı tıklanır", " tabına basılır", " tabı basılır",
            " tabına tıkla", " tabı tıkla", " tabı seçilir", " tabını seç", " tabı", " tab",
            " alanına yazılır", " alanına tıkla", " alanına dokun", " alanına", " alanı",
            " tıklanır", " tıkla", " basılır", " bas", " dokunulur", " dokun",
            " seçilir", " seç", " açılır", " aç", " açın", " çalıştırılır", " çalıştır"
        ];

        let q_norm = Self::normalize_turkish(&q);
        for suffix in &suffixes {
            let s_norm = Self::normalize_turkish(suffix);
            if q_norm.ends_with(&s_norm) {
                if let Some(idx) = q_norm.rfind(&s_norm) {
                    if idx > 0 {
                        let words: Vec<&str> = q.split_whitespace().collect();
                        let suffix_word_count = suffix.split_whitespace().count();
                        if words.len() >= suffix_word_count {
                            q = words[..words.len() - suffix_word_count].join(" ");
                            break;
                        }
                    }
                }
            }
        }

        let mut cleaned = q.trim_matches(|c: char| c == '\'' || c == '"' || c == '“' || c == '”' || c == '’' || c == '`' || c == '.' || c == ',' || c == '!').trim().to_string();

        // Strip Turkish accusative suffixes after apostrophe (e.g. "Play Store'u" -> "Play Store")
        if let Some(pos) = cleaned.rfind('\'') {
            let suffix = &cleaned[pos+1..];
            if ["u", "ü", "ı", "i", "a", "e", "ya", "ye", "yu", "yü", "nı", "ni", "nu", "nü", "da", "de", "ta", "te"].contains(&suffix.to_lowercase().as_str()) {
                cleaned = cleaned[..pos].trim().to_string();
            }
        }

        cleaned.trim_matches(|c: char| c == '\'' || c == '"' || c == '“' || c == '”' || c == '’' || c == '`').trim().to_string()
    }

    /// Sibling entity clusters where members are mutually exclusive distinct entities
    pub fn is_conflicting_sibling(query_norm: &str, candidate_norm: &str) -> bool {
        if candidate_norm.is_empty() || query_norm.is_empty() {
            return false;
        }

        let clusters: &[&[&str]] = &[
            &["giris", "cikis", "login", "logout"],
            &["ac", "kapat", "open", "close"],
            &["evet", "hayir", "iptal", "vazgec", "onayla", "reddet"],
            &["yukle", "ode", "satin al"],
            &["kaydet", "sil", "save", "delete"],
        ];

        let q_toks: Vec<&str> = query_norm.split_whitespace().collect();
        let cand_toks: Vec<&str> = candidate_norm.split_whitespace().collect();

        for cluster in clusters {
            let q_members: Vec<&str> = cluster.iter().copied().filter(|m| q_toks.iter().any(|t| *t == *m || t.contains(m))).collect();
            let c_members: Vec<&str> = cluster.iter().copied().filter(|m| cand_toks.iter().any(|t| *t == *m || t.contains(m))).collect();

            if !q_members.is_empty() && !c_members.is_empty() {
                let has_overlap = q_members.iter().any(|qm| c_members.contains(qm));
                if !has_overlap {
                    return true;
                }
            }
        }
        false
    }

    /// Semantik ve Deterministik Element Çözümleme ve Belirsizlik (Ambiguity) Denetimi
    pub fn resolve_target(screen: &ScreenModel, query: &str) -> Result<ElementMatchResult, (String, Option<String>)> {
        let raw_q = query.trim();
        if raw_q.is_empty() {
            return Err(("TARGET_NOT_FOUND".to_string(), Some("Hedef arama sorgusu boş.".to_string())));
        }

        let cleaned_q = Self::clean_target_query(raw_q);
        let target_query = if !cleaned_q.is_empty() { &cleaned_q } else { raw_q };

        let q_norm = Self::normalize_turkish(target_query);
        let q_tokens: Vec<&str> = q_norm.split_whitespace().collect();

        let mut scored_matches: Vec<(UIElement, String, u32)> = Vec::new();

        for el in &screen.elements {
            if !el.visible {
                continue;
            }

            // Zero-size filter
            let width = el.bounds[2].saturating_sub(el.bounds[0]);
            let height = el.bounds[3].saturating_sub(el.bounds[1]);
            if width == 0 || height == 0 {
                continue;
            }

            let el_text_norm = Self::normalize_turkish(&el.text);
            let el_desc_norm = Self::normalize_turkish(&el.content_description);
            let res_name = el.resource_id.split('/').last().unwrap_or("");
            let res_name_norm = Self::normalize_turkish(res_name);

            // Conflicting sibling entity guard (e.g. Save vs Delete)
            if Self::is_conflicting_sibling(&q_norm, &el_text_norm) || Self::is_conflicting_sibling(&q_norm, &el_desc_norm) {
                continue;
            }

            let mut base_score: u32 = 0;
            let mut reason = String::new();

            // 1. Exact verbatim text/desc match (Fast path)
            if el.text == raw_q || el.text == target_query {
                base_score = 100;
                reason = "Tam metin eşleşmesi (Exact text)".to_string();
            } else if el.content_description == raw_q || el.content_description == target_query {
                base_score = 98;
                reason = "Tam açıklama eşleşmesi (Exact contentDescription)".to_string();
            }
            // 2. Normalized exact text/desc match
            else if el_text_norm == q_norm && !q_norm.is_empty() {
                base_score = 95;
                reason = "Harf ve Türkçe karakter duyarsız tam eşleşme".to_string();
            } else if el_desc_norm == q_norm && !q_norm.is_empty() {
                base_score = 93;
                reason = "Açıklamada Türkçe karakter duyarsız tam eşleşme".to_string();
            }
            // 3. Exact token match in element (e.g. Query "Giris", Element "Giris Yap")
            else if q_tokens.len() == 1 && (el_text_norm.split_whitespace().any(|w| w == q_tokens[0]) || el_desc_norm.split_whitespace().any(|w| w == q_tokens[0])) {
                base_score = 88;
                reason = format!("Kelime seviyesinde tam eşleşme ('{}')", q_tokens[0]);
            }
            // 4. All query tokens contained in element
            else if !q_tokens.is_empty() && q_tokens.iter().all(|tok| el_text_norm.contains(tok) || el_desc_norm.contains(tok)) {
                base_score = 85;
                reason = "Tüm hedef kelimeler elementte mevcut".to_string();
            }
            // 5. Resource-ID exact or segment match
            else if res_name_norm == q_norm && !q_norm.is_empty() {
                base_score = 82;
                reason = "Resource-ID tam eşleşmesi".to_string();
            } else if !res_name_norm.is_empty() && res_name_norm.contains(&q_norm) && q_norm.len() >= 3 {
                base_score = 75;
                reason = "Resource-ID içerik eşleşmesi".to_string();
            }
            // 6. Substring match (Contains)
            else if (!el_text_norm.is_empty() && el_text_norm.contains(&q_norm)) || (!el_desc_norm.is_empty() && el_desc_norm.contains(&q_norm)) {
                base_score = 68;
                reason = "İçeren metin eşleşmesi (Contains match)".to_string();
            }
            // 7. Token overlap calculation (Fuzzy semantic token overlap)
            else if !q_tokens.is_empty() {
                let matched_tokens = q_tokens.iter().filter(|tok| el_text_norm.contains(**tok) || el_desc_norm.contains(**tok)).count();
                if matched_tokens > 0 {
                    let ratio = (matched_tokens as f32) / (q_tokens.len() as f32);
                    if ratio >= 0.5 {
                        base_score = (60.0 + ratio * 15.0) as u32;
                        reason = format!("Kısmi semantik kelime eşleşmesi (%{:.0})", ratio * 100.0);
                    }
                }
            }

            if base_score > 0 {
                // Interactive boost: Clickable, focusable, or Button role
                let is_interactive = el.clickable || el.focusable || el.role == ElementRole::Button || el.role == ElementRole::ImageButton;
                let final_score = if is_interactive && base_score < 95 {
                    (base_score + 5).min(96)
                } else {
                    base_score
                };

                scored_matches.push((el.clone(), reason, final_score));
            }
        }

        if scored_matches.is_empty() {
            return Err(("TARGET_NOT_FOUND".to_string(), Some(format!("Ekrandaki {} öğe arasında '{}' semantik olarak bulunamadı.", screen.element_count, raw_q))));
        }

        // Sort descending by score
        scored_matches.sort_by(|a, b| b.2.cmp(&a.2));

        let top_match = &scored_matches[0];
        let top_score = top_match.2;

        if top_score < 60 {
            return Err(("TARGET_NOT_FOUND".to_string(), Some(format!("Yeterli güvenilirlikte eşleşen öğe bulunamadı (En yüksek skor: %{}, eşik: %60).", top_score))));
        }

        // Check for ambiguous multiple candidates with identical top score
        let high_candidates: Vec<&(UIElement, String, u32)> = scored_matches.iter().filter(|m| m.2 == top_score && m.2 >= 80).collect();
        if high_candidates.len() > 1 && top_score < 100 {
            let names: Vec<String> = high_candidates.iter().map(|c| c.0.text.clone()).collect();
            return Err(("AMBIGUOUS_TARGET".to_string(), Some(format!("Birden fazla benzer öğe bulundu ({})", names.join(", ")))));
        }

        Ok(ElementMatchResult {
            element: top_match.0.clone(),
            match_reason: top_match.1.clone(),
            confidence_score: top_match.2,
        })
    }

    /// Tekil ve deterministik Eylem Yürütme Hattı (OBSERVE -> RESOLVE -> ACT -> OBSERVE -> VERIFY)
    pub async fn execute_action(&self, device_id: &str, action: Action) -> Result<ActionResult, String> {
        let start_time = Instant::now();
        let timestamp = Self::now_millis();
        let action_id = format!("ACT-{:04}", (timestamp % 10000));
        let mut trace: Vec<ActionTraceStep> = Vec::new();

        println!("\n========== [ACTION_ENGINE] START: {:?} ==========", action.action_type);

        // 1. OBSERVE BEFORE
        let before_screen = match self.inspector.inspect_screen(device_id).await {
            Ok(s) => {
                trace.push(ActionTraceStep {
                    step: "OBSERVE".to_string(),
                    description: format!("Mevcut ekran hiyerarşisi yakalandı ({} öğe)", s.element_count),
                    details: Some(format!("Paket: {}", s.package_name)),
                    timestamp: Self::now_millis(),
                });
                s
            }
            Err(e) => {
                let err_msg = format!("Ekran yakalama başarısız: {}", e);
                trace.push(ActionTraceStep {
                    step: "OBSERVE_ERROR".to_string(),
                    description: err_msg.clone(),
                    details: None,
                    timestamp: Self::now_millis(),
                });

                let res = ActionResult {
                    id: action_id,
                    action,
                    status: ActionStatus::Blocked,
                    error_code: Some("INSPECTION_FAILED".to_string()),
                    message: err_msg,
                    adb_command: None,
                    matched_element: None,
                    match_reason: None,
                    match_score: None,
                    before_package: "".to_string(),
                    after_package: "".to_string(),
                    before_elements_count: 0,
                    after_elements_count: 0,
                    screen_changed: false,
                    package_changed: false,
                    duration_ms: start_time.elapsed().as_millis() as u64,
                    timestamp,
                    trace,
                };
                self.record_history(res.clone()).await;
                return Ok(res);
            }
        };

        let before_package = before_screen.package_name.clone();
        let before_count = before_screen.element_count;

        let mut matched_element: Option<UIElement> = None;
        let mut match_reason: Option<String> = None;
        let mut match_score: Option<u32> = None;

        // 2. RESOLVE
        match action.action_type {
            ActionType::Open => {
                let target_pkg = action.target.as_deref().unwrap_or("");
                trace.push(ActionTraceStep {
                    step: "RESOLVE".to_string(),
                    description: format!("Uygulama başlatma hedefi: '{}'", target_pkg),
                    details: Some(format!("Paket: {}", target_pkg)),
                    timestamp: Self::now_millis(),
                });
            }
            ActionType::Tap => {
                let direct_coords = action.coordinates.or_else(|| action.x.zip(action.y).map(|(x, y)| [x, y]));
                if let Some([cx, cy]) = direct_coords {
                    trace.push(ActionTraceStep {
                        step: "RESOLVE".to_string(),
                        description: format!("Doğrudan koordinat dokunma eylemi: ({}, {})", cx, cy),
                        details: Some(format!("Merkez: ({}, {})", cx, cy)),
                        timestamp: Self::now_millis(),
                    });
                } else {
                    let target_query = action.target.as_deref().unwrap_or("");
                    if target_query.is_empty() {
                        let err_msg = "Hedef öğe adı (target) veya koordinat belirtilmedi.".to_string();
                        let res = self.create_failed_result(action_id, action, "TARGET_NOT_FOUND", &err_msg, &before_package, before_count, start_time, timestamp, trace).await;
                        return Ok(res);
                    }

                    match Self::resolve_target(&before_screen, target_query) {
                        Ok(matched) => {
                            trace.push(ActionTraceStep {
                                step: "RESOLVE".to_string(),
                                description: format!("'{}' bulundu (Skor: %{})", target_query, matched.confidence_score),
                                details: Some(format!("Düğüm: {} | Neden: {} | Merkez: ({}, {})", 
                                    matched.element.text, matched.match_reason, matched.element.center_x, matched.element.center_y)),
                                timestamp: Self::now_millis(),
                            });
                            matched_element = Some(matched.element);
                            match_reason = Some(matched.match_reason);
                            match_score = Some(matched.confidence_score);
                        }
                        Err((err_code, err_details)) => {
                            let err_msg = err_details.unwrap_or_else(|| format!("Hedef bulunamadı: '{}'", target_query));
                            trace.push(ActionTraceStep {
                                step: "RESOLVE_FAILED".to_string(),
                                description: err_msg.clone(),
                                details: Some(err_code.clone()),
                                timestamp: Self::now_millis(),
                            });
                            let status = if err_code == "AMBIGUOUS_TARGET" { ActionStatus::Blocked } else { ActionStatus::Fail };
                            let res = ActionResult {
                                id: action_id,
                                action,
                                status,
                                error_code: Some(err_code),
                                message: err_msg,
                                adb_command: None,
                                matched_element: None,
                                match_reason: None,
                                match_score: None,
                                before_package: before_package.clone(),
                                after_package: before_package,
                                before_elements_count: before_count,
                                after_elements_count: before_count,
                                screen_changed: false,
                                package_changed: false,
                                duration_ms: start_time.elapsed().as_millis() as u64,
                                timestamp,
                                trace,
                            };
                            self.record_history(res.clone()).await;
                            return Ok(res);
                        }
                    }
                }
            }
            ActionType::Type => {
                if let Some(target_query) = &action.target {
                    if !target_query.trim().is_empty() {
                        if let Ok(matched) = Self::resolve_target(&before_screen, target_query) {
                            trace.push(ActionTraceStep {
                                step: "RESOLVE".to_string(),
                                description: format!("Girdi hedefi '{}' bulundu", target_query),
                                details: Some(format!("Merkez: ({}, {})", matched.element.center_x, matched.element.center_y)),
                                timestamp: Self::now_millis(),
                            });
                            matched_element = Some(matched.element);
                            match_reason = Some(matched.match_reason);
                            match_score = Some(matched.confidence_score);
                        }
                    }
                }
            }
            _ => {
                trace.push(ActionTraceStep {
                    step: "RESOLVE".to_string(),
                    description: "Doğrudan cihaz navigasyon eylemi (Element gerektirmez)".to_string(),
                    details: None,
                    timestamp: Self::now_millis(),
                });
            }
        }

        // 3. ACT (AndroidDriver)
        let act_result = match action.action_type {
            ActionType::Open => {
                let pkg = action.target.as_deref().unwrap_or("");
                if pkg.is_empty() {
                    return Ok(self.create_failed_result(action_id, action, "TARGET_NOT_FOUND", "Açılacak paket adı (target) belirtilmedi.", &before_package, before_count, start_time, timestamp, trace).await);
                }
                self.driver.launch_app(device_id, pkg, false).await
            }
            ActionType::Tap => {
                let direct_coords = action.coordinates.or_else(|| action.x.zip(action.y).map(|(x, y)| [x, y]));
                let (tap_x, tap_y) = if let Some([cx, cy]) = direct_coords {
                    (cx, cy)
                } else if let Some(el) = &matched_element {
                    (el.center_x, el.center_y)
                } else {
                    (0, 0)
                };
                let bounds_desc = matched_element.as_ref().map(|e| format!("{:?}", e.bounds)).unwrap_or_else(|| format!("[{}, {}, {}, {}]", tap_x.saturating_sub(20), tap_y.saturating_sub(20), tap_x + 20, tap_y + 20));
                println!("[ACT:START] Target={:?} Bounds={} Coordinate=({}, {})", action.target.as_deref().unwrap_or("Coordinate Tap"), bounds_desc, tap_x, tap_y);
                println!("[ACT:ADB] input tap {} {}", tap_x, tap_y);
                let tap_res = self.driver.tap(device_id, tap_x, tap_y).await;
                println!("[ACT:COMPLETE] Command completed");
                tap_res
            }
            ActionType::Type => {
                if let Some(el) = &matched_element {
                    // Tap to focus first
                    let _ = self.driver.tap(device_id, el.center_x, el.center_y).await;
                    tokio::time::sleep(tokio::time::Duration::from_millis(250)).await;
                }
                let txt = action.text.as_deref().unwrap_or("");
                let masked = Self::mask_credential(txt);
                println!("[ACTION_ENGINE] ACT: Type '{}'", masked);
                self.driver.input_text(device_id, txt).await
            }
            ActionType::Swipe | ActionType::SwipeUp | ActionType::SwipeDown | ActionType::SwipeLeft | ActionType::SwipeRight => {
                let explicit_start_x = action.from_x.or(action.x);
                let explicit_start_y = action.from_y.or(action.y);
                let explicit_end_x = action.to_x.or_else(|| action.coordinates.map(|c| c[0]));
                let explicit_end_y = action.to_y.or_else(|| action.coordinates.map(|c| c[1]));
                let dur = action.duration_ms.map(|d| d as u32).unwrap_or(500);

                let (start_x, start_y, end_x, end_y) = if let (Some(sx), Some(sy), Some(ex), Some(ey)) = (explicit_start_x, explicit_start_y, explicit_end_x, explicit_end_y) {
                    (sx, sy, ex, ey)
                } else {
                    let w = before_screen.screen_width;
                    let h = before_screen.screen_height;
                    let cx = w / 2;
                    let cy = h / 2;
                    match action.action_type {
                        ActionType::SwipeLeft => ((w as f32 * 0.85) as u32, cy, (w as f32 * 0.15) as u32, cy),
                        ActionType::SwipeRight => ((w as f32 * 0.15) as u32, cy, (w as f32 * 0.85) as u32, cy),
                        ActionType::SwipeDown => (cx, (h as f32 * 0.25) as u32, cx, (h as f32 * 0.75) as u32),
                        _ => (cx, (h as f32 * 0.75) as u32, cx, (h as f32 * 0.25) as u32),
                    }
                };

                println!("[ACT:START] SWIPE ({}, {}) -> ({}, {}) duration={}ms", start_x, start_y, end_x, end_y, dur);
                println!("[ACT:ADB] input swipe {} {} {} {} {}", start_x, start_y, end_x, end_y, dur);
                let res = self.driver.swipe(device_id, start_x, start_y, end_x, end_y, Some(dur)).await;
                println!("[ACT:COMPLETE] Command completed");
                res
            }
            ActionType::Back => {
                println!("[ACTION_ENGINE] ACT: Back key");
                self.driver.back(device_id).await
            }
            ActionType::Home => {
                println!("[ACTION_ENGINE] ACT: Home key");
                self.driver.home(device_id).await
            }
            ActionType::Wait => {
                let ms = action.duration_ms.unwrap_or(1000);
                println!("[ACTION_ENGINE] ACT: Wait {}ms", ms);
                tokio::time::sleep(tokio::time::Duration::from_millis(ms)).await;
                Ok(crate::android::DeviceActionResult {
                    success: true,
                    action: "WAIT".to_string(),
                    message: format!("{} ms beklendi", ms),
                    command: Some(format!("sleep {}ms", ms)),
                    evidence_path: None,
                })
            }
        };

        let executed_adb_command = act_result.as_ref().ok().and_then(|r| r.command.clone());

        match act_result {
            Ok(act) => {
                trace.push(ActionTraceStep {
                    step: "ACT".to_string(),
                    description: format!("Eylem yürütüldü: {:?}", action.action_type),
                    details: Some(act.message),
                    timestamp: Self::now_millis(),
                });
            }
            Err(e) => {
                let err_msg = format!("Eylem yürütme başarısız: {}", e);
                trace.push(ActionTraceStep {
                    step: "ACT_ERROR".to_string(),
                    description: err_msg.clone(),
                    details: None,
                    timestamp: Self::now_millis(),
                });
                let res = self.create_failed_result(action_id, action, "ACTION_EXECUTION_FAILED", &err_msg, &before_package, before_count, start_time, timestamp, trace).await;
                return Ok(res);
            }
        }

        // Brief UI Transition Wait
        tokio::time::sleep(tokio::time::Duration::from_millis(700)).await;

        // 4. OBSERVE AFTER
        let after_screen = match self.inspector.inspect_screen(device_id).await {
            Ok(s) => {
                trace.push(ActionTraceStep {
                    step: "OBSERVE".to_string(),
                    description: format!("Yeni ekran hiyerarşisi yakalandı ({} öğe)", s.element_count),
                    details: Some(format!("Paket: {}", s.package_name)),
                    timestamp: Self::now_millis(),
                });
                s
            }
            Err(e) => {
                trace.push(ActionTraceStep {
                    step: "OBSERVE_WARN".to_string(),
                    description: format!("Sonrası ekran inceleme uyarısı: {}", e),
                    details: None,
                    timestamp: Self::now_millis(),
                });
                before_screen.clone()
            }
        };

        let after_package = after_screen.package_name.clone();
        let after_count = after_screen.element_count;

        // 5. VERIFY
        let is_swipe = matches!(action.action_type, ActionType::SwipeLeft | ActionType::SwipeRight | ActionType::SwipeUp | ActionType::SwipeDown);
        let mut swipe_moved = false;

        if is_swipe {
            let min_delta = ((before_screen.screen_width as f32 * 0.04) as i32).max(40);
            let mut displacement_found = false;
            let mut moved_item_desc = String::new();

            // Check physical coordinate displacement of matched semantic elements
            for b_el in before_screen.elements.iter().filter(|e| e.visible && (!e.text.is_empty() || !e.content_description.is_empty())) {
                let key = if !b_el.text.is_empty() { &b_el.text } else { &b_el.content_description };
                if let Some(a_el) = after_screen.elements.iter().find(|e| e.visible && (e.id == b_el.id || (!e.text.is_empty() && e.text == *key) || (!e.content_description.is_empty() && e.content_description == *key))) {
                    let dx = (a_el.center_x as i32 - b_el.center_x as i32).abs();
                    let dy = (a_el.center_y as i32 - b_el.center_y as i32).abs();
                    if dx >= min_delta || dy >= min_delta {
                        displacement_found = true;
                        moved_item_desc = format!("\"{}\" ({} -> {}px, Δ{}px)", key, b_el.center_x, a_el.center_x, a_el.center_x as i32 - b_el.center_x as i32);
                        break;
                    }
                }
            }

            // Check element membership difference in viewport
            let before_texts: std::collections::HashSet<String> = before_screen.elements.iter().filter(|e| e.visible).map(|e| e.text.clone()).filter(|t| !t.is_empty()).collect();
            let after_texts: std::collections::HashSet<String> = after_screen.elements.iter().filter(|e| e.visible).map(|e| e.text.clone()).filter(|t| !t.is_empty()).collect();
            let membership_changed = before_texts != after_texts;

            swipe_moved = displacement_found || membership_changed;
            let swipe_detail = if displacement_found {
                format!("Fiziksel yer değişimi doğrulandı: {}", moved_item_desc)
            } else if membership_changed {
                "Konteyner görünür öğe kümesi değişti".to_string()
            } else {
                format!("Fiziksel hareket algılanamadı (Yerdeğişim < {}px)", min_delta)
            };

            trace.push(ActionTraceStep {
                step: "VERIFY_SWIPE".to_string(),
                description: if swipe_moved { "SWIPE_EFFECT_CONFIRMED".to_string() } else { "SWIPE_NO_EFFECT".to_string() },
                details: Some(swipe_detail),
                timestamp: Self::now_millis(),
            });
        }

        let package_changed = before_package != after_package;
        let screen_changed = package_changed || before_count != after_count || swipe_moved;

        trace.push(ActionTraceStep {
            step: "VERIFY".to_string(),
            description: "Doğrulama tamamlandı".to_string(),
            details: Some(format!("Ekran Değişimi: {} | Paket Değişimi: {} ({} -> {})", 
                screen_changed, package_changed, before_package, after_package)),
            timestamp: Self::now_millis(),
        });

        println!("[ACTION_ENGINE] FINISH: Result=PASS, Duration={}ms", start_time.elapsed().as_millis());

        let final_result = ActionResult {
            id: action_id,
            action,
            status: ActionStatus::Pass,
            error_code: None,
            message: format!("Eylem başarıyla tamamlandı ({}ms)", start_time.elapsed().as_millis()),
            adb_command: executed_adb_command,
            matched_element,
            match_reason,
            match_score,
            before_package,
            after_package,
            before_elements_count: before_count,
            after_elements_count: after_count,
            screen_changed,
            package_changed,
            duration_ms: start_time.elapsed().as_millis() as u64,
            timestamp,
            trace,
        };

        self.record_history(final_result.clone()).await;
        Ok(final_result)
    }

    async fn create_failed_result(
        &self,
        id: String,
        action: Action,
        error_code: &str,
        message: &str,
        package: &str,
        count: usize,
        start: Instant,
        timestamp: u64,
        trace: Vec<ActionTraceStep>,
    ) -> ActionResult {
        let res = ActionResult {
            id,
            action,
            status: ActionStatus::Fail,
            error_code: Some(error_code.to_string()),
            message: message.to_string(),
            adb_command: None,
            matched_element: None,
            match_reason: None,
            match_score: None,
            before_package: package.to_string(),
            after_package: package.to_string(),
            before_elements_count: count,
            after_elements_count: count,
            screen_changed: false,
            package_changed: false,
            duration_ms: start.elapsed().as_millis() as u64,
            timestamp,
            trace,
        };
        self.record_history(res.clone()).await;
        res
    }

    async fn record_history(&self, result: ActionResult) {
        let mut hist = self.history.lock().await;
        hist.push(result);
        if hist.len() > 100 {
            hist.remove(0);
        }
    }

    pub async fn get_history(&self) -> Vec<ActionResult> {
        self.history.lock().await.clone()
    }

    pub async fn clear_history(&self) {
        self.history.lock().await.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_turkish_command_parser() {
        let a1 = ActionEngine::parse_turkish_command("Play Store'u aç").unwrap();
        assert_eq!(a1.action_type, ActionType::Open);
        assert_eq!(a1.target.as_deref(), Some("Play Store"));

        let a2 = ActionEngine::parse_turkish_command("geri dön").unwrap();
        assert_eq!(a2.action_type, ActionType::Back);

        let a3 = ActionEngine::parse_turkish_command("ana ekrana dön").unwrap();
        assert_eq!(a3.action_type, ActionType::Home);

        let a4 = ActionEngine::parse_turkish_command("aşağı kaydır").unwrap();
        assert_eq!(a4.action_type, ActionType::SwipeDown);

        let a5 = ActionEngine::parse_turkish_command("Play Store'a dokun").unwrap();
        assert_eq!(a5.action_type, ActionType::Tap);
        assert_eq!(a5.target.as_deref(), Some("Play Store"));
    }

    #[test]
    fn test_element_resolver_ranking() {
        let inspector = ScreenInspector::new();
        let sample_xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.sec.android.app.launcher" bounds="[0,0][1080,2340]">
    <node index="1" text="Galeri" resource-id="com.sec.android.app.launcher:id/icon" class="android.widget.TextView" package="com.sec.android.app.launcher" content-desc="Galeri" bounds="[290,1541][539,1824]" />
    <node index="2" text="Play Store" resource-id="com.sec.android.app.launcher:id/icon" class="android.widget.TextView" package="com.sec.android.app.launcher" content-desc="Play Store" bounds="[539,1541][788,1824]" />
    <node index="3" text="Ayarlar" resource-id="com.android.settings:id/title" class="android.widget.TextView" package="com.android.settings" content-desc="Ayarlar" bounds="[100,200][400,300]" />
  </node>
</hierarchy>"#;

        let screen = inspector.parse_xml_hierarchy("test_device", sample_xml).unwrap();
        assert_eq!(screen.element_count, 4);

        // 1. Resolve Play Store
        let resolved = ActionEngine::resolve_target(&screen, "Play Store").unwrap();
        assert_eq!(resolved.element.text, "Play Store");
        assert_eq!(resolved.element.center_x, 663); // (539 + 788) / 2
        assert_eq!(resolved.element.center_y, 1682); // (1541 + 1824) / 2
        assert_eq!(resolved.confidence_score, 100);

        // 2. Resolve Non-existent element
        let err = ActionEngine::resolve_target(&screen, "NON_EXISTENT_BUTTON").unwrap_err();
        assert_eq!(err.0, "TARGET_NOT_FOUND");
    }

    #[test]
    fn test_semantic_login_and_tab_resolution() {
        let inspector = ScreenInspector::new();
        let sample_xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.example.app" bounds="[0,0][1080,2400]">
    <node index="1" text="Giriş Yap" resource-id="com.example.app:id/btn_login" class="android.widget.Button" package="com.example.app" bounds="[100,1000][980,1150]" clickable="true" />
    <node index="2" text="Telefon Numaranız" resource-id="com.example.app:id/et_phone" class="android.widget.EditText" package="com.example.app" bounds="[100,700][980,850]" clickable="true" />
    <node index="3" text="Paketler" resource-id="com.example.app:id/tab_packages" class="android.widget.TextView" package="com.example.app" content-desc="Paketler Sekmesi" bounds="[270,2200][540,2380]" clickable="true" />
  </node>
</hierarchy>"#;

        let screen = inspector.parse_xml_hierarchy("test_device", sample_xml).unwrap();

        // 1. "Giriş yap butonuna bas" -> resolves to Giriş Yap button
        let res_login = ActionEngine::resolve_target(&screen, "Giriş yap butonuna bas").unwrap();
        assert_eq!(res_login.element.text, "Giriş Yap");
        assert!(res_login.confidence_score >= 90);

        // 2. "Paketler tabı tıklanır." -> resolves to Paketler
        let res_pkg = ActionEngine::resolve_target(&screen, "Paketler tabı tıklanır.").unwrap();
        assert_eq!(res_pkg.element.text, "Paketler");
        assert!(res_pkg.confidence_score >= 90);

        // 3. "Telefon Numaranız" input -> resolves to EditText
        let res_phone = ActionEngine::resolve_target(&screen, "Telefon Numaranız").unwrap();
        assert_eq!(res_phone.element.text, "Telefon Numaranız");
        assert_eq!(res_phone.element.class_name, "android.widget.EditText");

        // 4. Low-confidence random text -> TARGET_NOT_FOUND (No false pass / random clicks)
        let err = ActionEngine::resolve_target(&screen, "Bilinmeyen Başlık").unwrap_err();
        assert_eq!(err.0, "TARGET_NOT_FOUND");
    }

    #[tokio::test]
    #[ignore]
    async fn test_real_device_action_engine_flow() {
        let driver = Arc::new(AndroidDriver::new());
        let inspector = Arc::new(ScreenInspector::new());
        let engine = ActionEngine::new(driver.clone(), inspector.clone());

        // Find connected device
        let devices = driver.list_devices().await.unwrap();
        if devices.is_empty() {
            println!("No real device connected for live test.");
            return;
        }
        let device_id = &devices[0].id;
        let _ = driver.home(device_id).await;
        tokio::time::sleep(tokio::time::Duration::from_millis(1000)).await;

        // Inspect current screen to find an actual visible target (e.g. Play Store, Galeri, Ayarlar, etc.)
        let screen = inspector.inspect_screen(device_id).await.unwrap();
        let target = screen.elements.iter()
            .find(|e| !e.text.trim().is_empty() && e.text.len() >= 3 && e.visible && e.clickable);

        if let Some(elem) = target {
            let target_name = elem.text.clone();
            println!("\n--- RUNNING TEST 1: OPEN Target '{}' ---", target_name);
            let res1 = engine.execute_action(device_id, Action {
                action_type: ActionType::Open,
                target: Some(target_name.clone()),
                ..Default::default()
            }).await.unwrap();

            println!("TEST 1 RESULT: {:?}", res1.status);
            assert_eq!(res1.status, ActionStatus::Pass);
        } else {
            println!("No clickable text element on current screen (device may be locked). Testing negative target resolution.");
            let res_neg = engine.execute_action(device_id, Action {
                action_type: ActionType::Open,
                target: Some("NON_EXISTENT_SAMPLE_ELEMENT".to_string()),
                ..Default::default()
            }).await.unwrap();
            assert_eq!(res_neg.status, ActionStatus::Fail);
        }

        // TEST 2: BACK
        println!("\n--- RUNNING TEST 2: BACK ---");
        let res2 = engine.execute_action(device_id, Action {
            action_type: ActionType::Back,
            ..Default::default()
        }).await.unwrap();

        println!("TEST 2 RESULT: {:?}", res2.status);
        assert_eq!(res2.status, ActionStatus::Pass);

        // TEST 3: OPEN "THIS_ELEMENT_DOES_NOT_EXIST"
        println!("\n--- RUNNING TEST 3: Non-existent Target ---");
        let res3 = engine.execute_action(device_id, Action {
            action_type: ActionType::Open,
            target: Some("THIS_ELEMENT_DOES_NOT_EXIST".to_string()),
            ..Default::default()
        }).await.unwrap();

        println!("TEST 3 RESULT: {:?}", res3.status);
        assert_eq!(res3.status, ActionStatus::Fail);
        assert_eq!(res3.error_code.as_deref(), Some("TARGET_NOT_FOUND"));

        // TEST 4: Turkish NLP Command "Play Store'u aç"
        println!("\n--- RUNNING TEST 4: Turkish NLP Command ---");
        let parsed_action = ActionEngine::parse_turkish_command("Play Store'u aç").unwrap();
        assert_eq!(parsed_action.action_type, ActionType::Open);
        assert_eq!(parsed_action.target.as_deref(), Some("Play Store"));

        let _ = driver.home(device_id).await;
        let res4 = engine.execute_action(device_id, parsed_action).await.unwrap();
        println!("TEST 4 RESULT: {:?}", res4.status);
        assert!(res4.status == ActionStatus::Pass || (res4.status == ActionStatus::Fail && res4.error_code.as_deref() == Some("TARGET_NOT_FOUND")));

        // Return to home
        let _ = driver.home(device_id).await;
    }
}
