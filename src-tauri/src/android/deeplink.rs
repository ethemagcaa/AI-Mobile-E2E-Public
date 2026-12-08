use super::adb::AdbClient;
use super::driver::AndroidDriver;
use super::inspector::ScreenInspector;
use chrono::Local;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::fs;
use std::time::Instant;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepLinkTestRequest {
    pub test_id: Option<String>,
    pub device_id: String,
    pub uri: String,
    pub expected_package: String,
    pub expected_text: Option<String>,
    pub expected_element_id: Option<String>,
    pub timeout_ms: Option<u64>,
    pub target_package_explicit: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepLinkTestResult {
    pub test_id: String,
    pub uri: String,
    pub expected_package: String,
    pub status: String, // "PASS", "FAIL", "BLOCKED", "NOT_RUN"
    pub failure_reason: Option<String>,
    pub resolved_package: Option<String>,
    pub resolved_activity: Option<String>,
    pub duration_ms: u64,
    pub before_screenshot: Option<String>,
    pub after_screenshot: Option<String>,
    pub evidence_path: Option<String>,
    pub details: String,
    pub browser_fallback_detected: bool,
    pub chooser_detected: bool,
    pub app_links_status: Option<String>,
    pub targeted_resolution_differs: Option<bool>,
    pub targeted_resolution_details: Option<String>,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppLinksDiagnostic {
    pub package_name: String,
    pub status: String,
    pub domains: Vec<String>,
    pub raw_details: String,
    pub is_verified: bool,
}

const COMMON_BROWSERS: &[&str] = &[
    "com.android.chrome",
    "com.google.android.browser",
    "org.mozilla.firefox",
    "com.sec.android.app.sbrowser",
    "com.microsoft.emmx",
    "com.opera.browser",
    "com.opera.mini.native",
    "com.brave.browser",
    "com.duckduckgo.mobile.android",
    "com.android.browser",
    "com.huawei.browser",
    "com.coloros.browser",
    "com.vivo.browser",
    "com.mi.globalbrowser",
];

pub fn validate_uri(uri: &str) -> Result<(), String> {
    let trimmed = uri.trim();
    if trimmed.is_empty() {
        return Err("URI boş olamaz.".to_string());
    }

    let lower = trimmed.to_lowercase();
    let dangerous_prefixes = [
        "file:",
        "javascript:",
        "data:",
        "content:",
        "vbscript:",
        "blob:",
    ];

    for prefix in &dangerous_prefixes {
        if lower.starts_with(prefix) {
            return Err(format!("Güvenlik engeli: '{}' protokolü desteklenmez veya güvenli değildir.", prefix));
        }
    }

    // Check for dangerous shell metacharacters
    let forbidden_chars = ['\n', '\r', '\0', '`', '$', ';', '|', '&', '>', '<'];
    for ch in forbidden_chars {
        if trimmed.contains(ch) {
            return Err(format!("URI geçersiz karakter içeriyor: '{}'", ch));
        }
    }

    // Must have a scheme format: scheme://... or scheme:...
    let scheme_regex = Regex::new(r"^[a-zA-Z][a-zA-Z0-9+.-]*:").unwrap();
    if !scheme_regex.is_match(trimmed) {
        return Err("Geçerli bir URI şeması bulunamadı (Örn: myapp://path veya https://domain.com)".to_string());
    }

    Ok(())
}

pub fn extract_foreground_window(dump_output: &str) -> Option<(String, String)> {
    // 1. Try mCurrentFocus=Window{... package/activity} (ignore transient overlays like NotificationShade or NavigationBarBackground)
    let re_focus = Regex::new(r"mCurrentFocus=Window\{[^\s]+\s+[^\s]+\s+([a-zA-Z0-9_.]+)/([a-zA-Z0-9_.]+)\}").unwrap();
    if let Some(caps) = re_focus.captures(dump_output) {
        let pkg = caps[1].to_string();
        let act = caps[2].to_string();
        if pkg != "NotificationShade" && act != "NotificationShade" {
            return Some((pkg, act));
        }
    }

    // 2. Try mFocusedApp=... or topResumedActivity
    let re_resumed = Regex::new(r"(?:topResumedActivity|mResumedActivity|mFocusedApp):\s+ActivityRecord\{[^\s]+\s+[^\s]+\s+([a-zA-Z0-9_.]+)/([a-zA-Z0-9_.]+)").unwrap();
    if let Some(caps) = re_resumed.captures(dump_output) {
        return Some((caps[1].to_string(), caps[2].to_string()));
    }

    // 3. Fallback: package/activity pattern
    let re_generic = Regex::new(r"([a-zA-Z0-9_.]+)/([a-zA-Z0-9_.]+)").unwrap();
    for line in dump_output.lines() {
        if line.contains("mCurrentFocus") || line.contains("mFocusedApp") || line.contains("topResumedActivity") {
            if let Some(caps) = re_generic.captures(line) {
                let pkg = caps[1].to_string();
                let act = caps[2].to_string();
                if pkg != "NotificationShade" && act != "NotificationShade" {
                    return Some((pkg, act));
                }
            }
        }
    }

    None
}

pub async fn get_foreground_app(client: &AdbClient, device_id: &str) -> (String, String) {
    if let Ok(dump) = client.execute_for_device(device_id, &["shell", "dumpsys", "window"]) {
        if let Some((pkg, act)) = extract_foreground_window(&dump) {
            return (pkg, act);
        }
    }

    if let Ok(dump_act) = client.execute_for_device(device_id, &["shell", "dumpsys", "activity", "activities"]) {
        if let Some((pkg, act)) = extract_foreground_window(&dump_act) {
            return (pkg, act);
        }
    }

    ("unknown".to_string(), "unknown".to_string())
}

pub async fn is_package_installed(client: &AdbClient, device_id: &str, package_name: &str) -> bool {
    if let Ok(out) = client.execute_for_device(device_id, &["shell", "pm", "list", "packages", package_name]) {
        for line in out.lines() {
            let line = line.trim();
            if line == format!("package:{}", package_name) {
                return true;
            }
        }
    }
    false
}

fn strip_build_variant(s: &str) -> &str {
    s.trim_end_matches(".debug")
        .trim_end_matches(".test")
        .trim_end_matches(".staging")
        .trim_end_matches(".release")
}

pub fn is_target_package_alias(actual_pkg: &str, expected_pkg: &str) -> bool {
    let a = actual_pkg.trim().to_lowercase();
    let e = expected_pkg.trim().to_lowercase();
    if a.is_empty() || e.is_empty() {
        return false;
    }
    if a == e {
        return true;
    }
    strip_build_variant(&a) == strip_build_variant(&e)
}

pub fn is_same_target_package(actual_pkg: &str, expected_pkg: &str) -> bool {
    is_target_package_alias(actual_pkg, expected_pkg)
}

pub async fn resolve_installed_target_package(client: &AdbClient, device_id: &str, requested_pkg: &str) -> Option<String> {
    if is_package_installed(client, device_id, requested_pkg).await {
        return Some(requested_pkg.to_string());
    }
    let clean = requested_pkg
        .trim_end_matches(".debug")
        .trim_end_matches(".release")
        .trim_end_matches(".test");
    let candidates = [
        format!("{}.debug", clean),
        format!("{}.staging", clean),
        clean.to_string(),
    ];
    for cand in candidates {
        if is_package_installed(client, device_id, &cand).await {
            return Some(cand);
        }
    }
    None
}

pub fn normalize_turkish_ascii(input: &str) -> String {
    input
        .to_lowercase()
        .replace('ı', "i")
        .replace('İ', "i")
        .replace('ğ', "g")
        .replace('Ğ', "g")
        .replace('ü', "u")
        .replace('Ü', "u")
        .replace('ş', "s")
        .replace('Ş', "s")
        .replace('ö', "o")
        .replace('Ö', "o")
        .replace('ç', "c")
        .replace('Ç', "c")
}

pub fn extract_destination_keywords(notes: &str) -> Vec<String> {
    let norm = normalize_turkish_ascii(notes);
    let stop_words = [
        "acmali",
        "acilmali",
        "ekranini",
        "ekrani",
        "ekranina",
        "sayfasini",
        "sayfasina",
        "sayfasi",
        "gostermeli",
        "yonlendirmeli",
        "gitmeli",
        "beklenir",
        "acilmasi",
        "icin",
        "olan",
        "tabini",
        "tabinda",
        "tabina",
        "toggleinda",
        "toggle",
        "uygulamasi",
    ];

    norm.split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() >= 3 && !stop_words.contains(w))
        .map(|w| w.to_string())
        .collect()
}

pub fn diagnose_intent_resolution_differences(
    client: &AdbClient,
    device_id: &str,
    uri: &str,
    expected_package: &str,
) -> (bool, String) {
    let public_resolve = client
        .execute_for_device(
            device_id,
            &[
                "shell",
                "cmd",
                "package",
                "resolve-activity",
                "--brief",
                "-a",
                "android.intent.action.VIEW",
                "-d",
                uri,
            ],
        )
        .unwrap_or_default();

    let browsable_resolve = client
        .execute_for_device(
            device_id,
            &[
                "shell",
                "cmd",
                "package",
                "resolve-activity",
                "--brief",
                "-a",
                "android.intent.action.VIEW",
                "-c",
                "android.intent.category.DEFAULT",
                "-c",
                "android.intent.category.BROWSABLE",
                "-d",
                uri,
            ],
        )
        .unwrap_or_default();

    let targeted_resolve = client
        .execute_for_device(
            device_id,
            &[
                "shell",
                "cmd",
                "package",
                "resolve-activity",
                "--brief",
                "-a",
                "android.intent.action.VIEW",
                "-d",
                uri,
                expected_package,
            ],
        )
        .unwrap_or_default();

    let pub_last = public_resolve.lines().last().unwrap_or("none").trim();
    let brow_last = browsable_resolve.lines().last().unwrap_or("none").trim();
    let targ_last = targeted_resolve.lines().last().unwrap_or("none").trim();

    let differs = pub_last != targ_last && targ_last.contains(expected_package);
    let summary = format!(
        "Public VIEW: [{}] | BROWSABLE VIEW: [{}] | Targeted ({}): [{}]",
        pub_last, brow_last, expected_package, targ_last
    );

    (differs, summary)
}

pub async fn execute_deep_link_test(
    client: &AdbClient,
    inspector: &ScreenInspector,
    driver: &AndroidDriver,
    request: DeepLinkTestRequest,
) -> DeepLinkTestResult {
    let start_instant = Instant::now();
    let test_id = request.test_id.clone().unwrap_or_else(|| {
        format!("DL_{}", Local::now().format("%Y%m%d_%H%M%S_%3f"))
    });
    let timestamp = Local::now().to_rfc3339();

    // 1. URI Validation
    if let Err(val_err) = validate_uri(&request.uri) {
        return DeepLinkTestResult {
            test_id,
            uri: request.uri,
            expected_package: request.expected_package,
            status: "BLOCKED".to_string(),
            failure_reason: Some("INVALID_URI".to_string()),
            resolved_package: None,
            resolved_activity: None,
            duration_ms: start_instant.elapsed().as_millis() as u64,
            before_screenshot: None,
            after_screenshot: None,
            evidence_path: None,
            details: format!("URI doğrulanamadı: {}", val_err),
            browser_fallback_detected: false,
            chooser_detected: false,
            app_links_status: None,
            targeted_resolution_differs: None,
            targeted_resolution_details: None,
            timestamp,
        };
    }

    // 2. Pre-check: Device connectivity
    let devices_out = client.execute(&["devices"]).unwrap_or_default();
    let is_online = devices_out.lines().any(|l| {
        let parts: Vec<&str> = l.split_whitespace().collect();
        parts.len() >= 2 && parts[0] == request.device_id && parts[1] == "device"
    });

    if !is_online {
        return DeepLinkTestResult {
            test_id,
            uri: request.uri,
            expected_package: request.expected_package,
            status: "BLOCKED".to_string(),
            failure_reason: Some("DEVICE_NOT_READY".to_string()),
            resolved_package: None,
            resolved_activity: None,
            duration_ms: start_instant.elapsed().as_millis() as u64,
            before_screenshot: None,
            after_screenshot: None,
            evidence_path: None,
            details: format!("Cihaz '{}' ADB üzerinde çevrimiçi veya hazır durumda değil.", request.device_id),
            browser_fallback_detected: false,
            chooser_detected: false,
            app_links_status: None,
            targeted_resolution_differs: None,
            targeted_resolution_details: None,
            timestamp,
        };
    }

    // 3. Pre-check: Package installation
    let effective_expected_pkg = match resolve_installed_target_package(client, &request.device_id, &request.expected_package).await {
        Some(p) => p,
        None => {
            return DeepLinkTestResult {
                test_id,
                uri: request.uri,
                expected_package: request.expected_package.clone(),
                status: "BLOCKED".to_string(),
                failure_reason: Some("APP_NOT_INSTALLED".to_string()),
                resolved_package: None,
                resolved_activity: None,
                duration_ms: start_instant.elapsed().as_millis() as u64,
                before_screenshot: None,
                after_screenshot: None,
                evidence_path: None,
                details: format!("Hedef uygulama '{}' seçilen cihazda yüklü değil.", request.expected_package),
                browser_fallback_detected: false,
                chooser_detected: false,
                app_links_status: None,
                targeted_resolution_differs: None,
                targeted_resolution_details: None,
                timestamp,
            };
        }
    };

    // 4. Capture Before State & Screenshot (File-based to prevent memory & storage quota bloat)
    let (before_pkg, _) = get_foreground_app(client, &request.device_id).await;

    // Save evidence before screenshot to disk
    let evidence_dir = driver.get_evidence_dir().join("deeplink").join(&test_id);
    let _ = fs::create_dir_all(&evidence_dir);

    let before_file_path = evidence_dir.join("before.png");
    let before_screenshot_path = if let Ok(_) = driver.save_screenshot_to(&request.device_id, Some(&before_file_path.to_string_lossy())).await {
        Some(before_file_path.to_string_lossy().to_string())
    } else {
        None
    };

    // 5. Safe Intent Execution via ADB Argument Array
    // Phase J.3.2: Try BROWSABLE category first (matching external browser / Deeplink Tester pattern),
    // falling back to standard VIEW intent if not registered as BROWSABLE.
    let is_explicit_pkg = request.target_package_explicit.unwrap_or(false);
    let browsable_args = if is_explicit_pkg {
        vec![
            "shell",
            "am",
            "start",
            "-W",
            "-a",
            "android.intent.action.VIEW",
            "-c",
            "android.intent.category.BROWSABLE",
            "-d",
            request.uri.as_str(),
            "-p",
            effective_expected_pkg.as_str(),
        ]
    } else {
        vec![
            "shell",
            "am",
            "start",
            "-W",
            "-a",
            "android.intent.action.VIEW",
            "-c",
            "android.intent.category.BROWSABLE",
            "-d",
            request.uri.as_str(),
        ]
    };

    let mut intent_result = client.execute_detailed_for_device(&request.device_id, &browsable_args);

    let needs_fallback = match &intent_result {
        Ok(res) => {
            let combined = format!("{} {}", res.stdout, res.stderr).to_lowercase();
            combined.contains("unable to resolve intent") || combined.contains("no activity found")
        }
        Err(_) => true,
    };

    if needs_fallback {
        let fallback_args = if is_explicit_pkg {
            vec![
                "shell",
                "am",
                "start",
                "-W",
                "-a",
                "android.intent.action.VIEW",
                "-d",
                request.uri.as_str(),
                "-p",
                effective_expected_pkg.as_str(),
            ]
        } else {
            vec![
                "shell",
                "am",
                "start",
                "-W",
                "-a",
                "android.intent.action.VIEW",
                "-d",
                request.uri.as_str(),
            ]
        };
        intent_result = client.execute_detailed_for_device(&request.device_id, &fallback_args);
    }

    // Wait for redirects and app navigation to settle (Part 3.1 & 3.2)
    let is_http_link = request.uri.starts_with("http://") || request.uri.starts_with("https://");
    let default_wait = if is_http_link { 3500 } else { 2200 };
    let max_wait_ms = request.timeout_ms.unwrap_or(default_wait).min(10000);
    let initial_sleep = 1200.min(max_wait_ms);
    tokio::time::sleep(tokio::time::Duration::from_millis(initial_sleep)).await;

    let mut waited = initial_sleep;
    let mut after_pkg;
    let mut after_act;
    loop {
        let (pkg, act) = get_foreground_app(client, &request.device_id).await;
        after_pkg = pkg;
        after_act = act;

        // If target package is in foreground and not on a splash/loading trampoline, settle briefly and break
        if is_same_target_package(&after_pkg, &effective_expected_pkg)
            && !after_act.to_lowercase().contains("splash")
            && !after_act.to_lowercase().contains("deeplink")
        {
            tokio::time::sleep(tokio::time::Duration::from_millis(800)).await;
            let (settled_pkg, settled_act) = get_foreground_app(client, &request.device_id).await;
            after_pkg = settled_pkg;
            after_act = settled_act;
            break;
        }

        if waited >= max_wait_ms {
            break;
        }
        tokio::time::sleep(tokio::time::Duration::from_millis(600)).await;
        waited += 600;
    }

    // 6. Capture After State & Screenshot (File-based to prevent memory & storage quota bloat)
    let after_file_path = evidence_dir.join("after.png");
    let after_screenshot_path = if let Ok(_) = driver.save_screenshot_to(&request.device_id, Some(&after_file_path.to_string_lossy())).await {
        Some(after_file_path.to_string_lossy().to_string())
    } else {
        None
    };

    let elapsed = start_instant.elapsed().as_millis() as u64;

    // 7. Analyze Diagnostics & Status
    let is_browser = COMMON_BROWSERS.contains(&after_pkg.as_str());
    let is_chooser = after_act.contains("ResolverActivity")
        || after_act.contains("ChooserActivity")
        || (after_pkg == "android" && after_act.contains("Resolver"));

    let mut intent_err = false;
    let mut intent_raw_out = String::new();
    if let Ok(ref res) = intent_result {
        intent_raw_out = format!("{}\n{}", res.stdout, res.stderr);
        if res.stdout.contains("Error: Activity not started")
            || res.stdout.contains("Error:")
            || !res.stderr.is_empty()
        {
            intent_err = true;
        }
    } else if let Err(ref e) = intent_result {
        intent_err = true;
        intent_raw_out = e.clone();
    }

    // App links status query
    let mut app_links_status = None;
    if is_http_link {
        if let Ok(diagnostics) = diagnose_app_links(client, &request.device_id, Some(&effective_expected_pkg)).await {
            if let Some(diag) = diagnostics.into_iter().find(|d| d.package_name == effective_expected_pkg) {
                app_links_status = Some(diag.status);
            }
        }
    }

    // Outcome Classification
    if intent_err && !intent_raw_out.contains("Warning: Activity not started, its current task has been brought to the front") {
        let (differs, diag_str) =
            diagnose_intent_resolution_differences(client, &request.device_id, &request.uri, &effective_expected_pkg);
        let details = format!(
            "Intent çözümleme başarısız oldu. ADB Çıktısı: {} | Çözümleme Tanısı: {}",
            intent_raw_out.trim(),
            diag_str
        );
        return DeepLinkTestResult {
            test_id,
            uri: request.uri,
            expected_package: effective_expected_pkg,
            status: "FAIL".to_string(),
            failure_reason: Some("LINK_RESOLUTION_FAILED".to_string()),
            resolved_package: Some(after_pkg),
            resolved_activity: Some(after_act),
            duration_ms: elapsed,
            before_screenshot: before_screenshot_path.clone(),
            after_screenshot: after_screenshot_path.clone(),
            evidence_path: Some(evidence_dir.to_string_lossy().to_string()),
            details,
            browser_fallback_detected: false,
            chooser_detected: false,
            app_links_status,
            targeted_resolution_differs: Some(differs),
            targeted_resolution_details: Some(diag_str),
            timestamp,
        };
    }

    if is_chooser {
        let (differs, diag_str) =
            diagnose_intent_resolution_differences(client, &request.device_id, &request.uri, &effective_expected_pkg);
        let details = format!(
            "Uygulama doğrudan açılamadı; Android sistem uygulama seçici penceresi ({}) görüntülendi. Tanı: {}",
            after_act, diag_str
        );
        return DeepLinkTestResult {
            test_id,
            uri: request.uri,
            expected_package: effective_expected_pkg,
            status: "FAIL".to_string(),
            failure_reason: Some("APP_CHOOSER_DISPLAYED".to_string()),
            resolved_package: Some(after_pkg),
            resolved_activity: Some(after_act),
            duration_ms: elapsed,
            before_screenshot: before_screenshot_path.clone(),
            after_screenshot: after_screenshot_path.clone(),
            evidence_path: Some(evidence_dir.to_string_lossy().to_string()),
            details,
            browser_fallback_detected: false,
            chooser_detected: true,
            app_links_status,
            targeted_resolution_differs: Some(differs),
            targeted_resolution_details: Some(diag_str),
            timestamp,
        };
    }

    if is_browser && !is_same_target_package(&after_pkg, &effective_expected_pkg) {
        let (differs, diag_str) =
            diagnose_intent_resolution_differences(client, &request.device_id, &request.uri, &effective_expected_pkg);
        let details = format!(
            "Link yönlendirmesi uygulamaya gitmek yerine web tarayıcısına ({}) düştü (Browser Fallback). Tanı: {}",
            after_pkg, diag_str
        );
        return DeepLinkTestResult {
            test_id,
            uri: request.uri,
            expected_package: effective_expected_pkg,
            status: "FAIL".to_string(),
            failure_reason: Some("BROWSER_FALLBACK".to_string()),
            resolved_package: Some(after_pkg),
            resolved_activity: Some(after_act),
            duration_ms: elapsed,
            before_screenshot: before_screenshot_path.clone(),
            after_screenshot: after_screenshot_path.clone(),
            evidence_path: Some(evidence_dir.to_string_lossy().to_string()),
            details,
            browser_fallback_detected: true,
            chooser_detected: false,
            app_links_status,
            targeted_resolution_differs: Some(differs),
            targeted_resolution_details: Some(diag_str),
            timestamp,
        };
    }

    if !is_same_target_package(&after_pkg, &effective_expected_pkg) {
        let (differs, diag_str) =
            diagnose_intent_resolution_differences(client, &request.device_id, &request.uri, &effective_expected_pkg);
        let details = format!(
            "Beklenen paket '{}' yerine '{}' paketi açıldı (Aktivite: {}). Tanı: {}",
            effective_expected_pkg, after_pkg, after_act, diag_str
        );
        return DeepLinkTestResult {
            test_id,
            uri: request.uri,
            expected_package: effective_expected_pkg,
            status: "FAIL".to_string(),
            failure_reason: Some("WRONG_PACKAGE".to_string()),
            resolved_package: Some(after_pkg),
            resolved_activity: Some(after_act),
            duration_ms: elapsed,
            before_screenshot: before_screenshot_path.clone(),
            after_screenshot: after_screenshot_path.clone(),
            evidence_path: Some(evidence_dir.to_string_lossy().to_string()),
            details,
            browser_fallback_detected: false,
            chooser_detected: false,
            app_links_status,
            targeted_resolution_differs: Some(differs),
            targeted_resolution_details: Some(diag_str),
            timestamp,
        };
    }

    // Foreground package matches expected_package!
    // Verify expected destination text / keywords if specified
    if let Some(ref exp_text) = request.expected_text {
        let exp_trim = exp_text.trim();
        if !exp_trim.is_empty() {
            let keywords = extract_destination_keywords(exp_trim);
            let mut matched_keywords = Vec::new();

            if let Ok(screen_model) = inspector.inspect_screen(&request.device_id).await {
                let mut combined_screen = String::new();
                for el in &screen_model.elements {
                    combined_screen.push(' ');
                    combined_screen.push_str(&normalize_turkish_ascii(&el.text));
                    combined_screen.push(' ');
                    combined_screen.push_str(&normalize_turkish_ascii(&el.content_description));
                    combined_screen.push(' ');
                    combined_screen.push_str(&normalize_turkish_ascii(&el.resource_id));
                }

                // Exact substring check first
                let norm_exp = normalize_turkish_ascii(exp_trim);
                if combined_screen.contains(&norm_exp) {
                    matched_keywords.push(exp_trim.to_string());
                } else {
                    for kw in &keywords {
                        if combined_screen.contains(kw) {
                            matched_keywords.push(kw.clone());
                        }
                    }
                }
            }

            if !keywords.is_empty() && matched_keywords.is_empty() {
                let details = format!(
                    "Uygulama '{}' ({}) açıldı ancak beklenen hedef ekran ifadeleri {:?} ekran hiyerarşisinde bulunamadı.",
                    request.expected_package, after_act, keywords
                );
                return DeepLinkTestResult {
                    test_id,
                    uri: request.uri,
                    expected_package: request.expected_package,
                    status: "FAIL".to_string(),
                    failure_reason: Some("WRONG_DESTINATION".to_string()),
                    resolved_package: Some(after_pkg),
                    resolved_activity: Some(after_act),
                    duration_ms: elapsed,
                    before_screenshot: before_screenshot_path.clone(),
                    after_screenshot: after_screenshot_path.clone(),
                    evidence_path: Some(evidence_dir.to_string_lossy().to_string()),
                    details,
                    browser_fallback_detected: false,
                    chooser_detected: false,
                    app_links_status,
                    targeted_resolution_differs: Some(false),
                    targeted_resolution_details: None,
                    timestamp,
                };
            }

            let details = format!(
                "Başarılı: Link '{}' uygulamasını ({}) açtı ve hedef ekran doğrulandı (Eşleşen: {:?}, Süre: {}ms).",
                request.expected_package, after_act, matched_keywords, elapsed
            );
            return DeepLinkTestResult {
                test_id,
                uri: request.uri,
                expected_package: request.expected_package,
                status: "PASS".to_string(),
                failure_reason: None,
                resolved_package: Some(after_pkg),
                resolved_activity: Some(after_act),
                duration_ms: elapsed,
                before_screenshot: before_screenshot_path.clone(),
                after_screenshot: after_screenshot_path.clone(),
                evidence_path: Some(evidence_dir.to_string_lossy().to_string()),
                details,
                browser_fallback_detected: false,
                chooser_detected: false,
                app_links_status,
                targeted_resolution_differs: Some(false),
                targeted_resolution_details: None,
                timestamp,
            };
        }
    }

    // Default PASS when package matches and no element assertion was required
    let details = format!(
        "Başarılı: Link '{}' beklenen '{}' uygulamasını doğrudan açtı (Aktivite: {}, Süre: {}ms, Başlangıç paketi: {}).",
        request.uri, request.expected_package, after_act, elapsed, before_pkg
    );

    DeepLinkTestResult {
        test_id,
        uri: request.uri,
        expected_package: request.expected_package,
        status: "PASS".to_string(),
        failure_reason: None,
        resolved_package: Some(after_pkg),
        resolved_activity: Some(after_act),
        duration_ms: elapsed,
        before_screenshot: before_screenshot_path,
        after_screenshot: after_screenshot_path,
        evidence_path: Some(evidence_dir.to_string_lossy().to_string()),
        details,
        browser_fallback_detected: false,
        chooser_detected: false,
        app_links_status,
        targeted_resolution_differs: Some(false),
        targeted_resolution_details: None,
        timestamp,
    }
}

pub async fn diagnose_app_links(
    client: &AdbClient,
    device_id: &str,
    target_package: Option<&str>,
) -> Result<Vec<AppLinksDiagnostic>, String> {
    let mut results = Vec::new();

    // 1. Execute dumpsys package domain-preferred-apps (supported across Android 6 - 15)
    let output = client
        .execute_for_device(device_id, &["shell", "dumpsys", "package", "domain-preferred-apps"])
        .unwrap_or_default();

    let mut current_pkg = String::new();
    let mut current_domains = Vec::new();
    let mut current_status = String::new();
    let mut current_raw = String::new();

    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("Package:") {
            if !current_pkg.is_empty() {
                let is_verified = current_status.contains("always") || current_status.contains("verified");
                if target_package.map_or(true, |tp| tp == current_pkg) {
                    results.push(AppLinksDiagnostic {
                        package_name: current_pkg.clone(),
                        status: current_status.clone(),
                        domains: current_domains.clone(),
                        raw_details: current_raw.clone(),
                        is_verified,
                    });
                }
            }
            current_pkg = trimmed.trim_start_matches("Package:").trim().to_string();
            current_domains.clear();
            current_status = "undefined".to_string();
            current_raw = line.to_string();
        } else if trimmed.starts_with("Domains:") {
            current_raw.push('\n');
            current_raw.push_str(line);
            let domains_str = trimmed.trim_start_matches("Domains:").trim();
            current_domains = domains_str.split_whitespace().map(|s| s.to_string()).collect();
        } else if trimmed.starts_with("Status:") {
            current_raw.push('\n');
            current_raw.push_str(line);
            current_status = trimmed.trim_start_matches("Status:").trim().to_string();
        } else if !current_pkg.is_empty() {
            current_raw.push('\n');
            current_raw.push_str(line);
        }
    }

    if !current_pkg.is_empty() {
        let is_verified = current_status.contains("always") || current_status.contains("verified");
        if target_package.map_or(true, |tp| tp == current_pkg) {
            results.push(AppLinksDiagnostic {
                package_name: current_pkg,
                status: current_status,
                domains: current_domains,
                raw_details: current_raw,
                is_verified,
            });
        }
    }

    // 2. On Android 12+, also try pm get-app-links if target_package specified and not found or to enrich
    if let Some(tp) = target_package {
        if results.is_empty() {
            if let Ok(pm_out) = client.execute_for_device(device_id, &["shell", "pm", "get-app-links", tp]) {
                if !pm_out.contains("Unknown command") && !pm_out.trim().is_empty() {
                    let mut domains = Vec::new();
                    let mut status = "undefined".to_string();
                    let is_verified = pm_out.contains("verified");

                    for line in pm_out.lines() {
                        let line_trim = line.trim();
                        if line_trim.contains(':') && (line_trim.contains(".com") || line_trim.contains(".org") || line_trim.contains('.')) {
                            let parts: Vec<&str> = line_trim.split(':').collect();
                            domains.push(parts[0].trim().to_string());
                        }
                    }

                    if is_verified {
                        status = "verified".to_string();
                    }

                    results.push(AppLinksDiagnostic {
                        package_name: tp.to_string(),
                        status,
                        domains,
                        raw_details: pm_out,
                        is_verified,
                    });
                }
            }
        }
    }

    Ok(results)
}
