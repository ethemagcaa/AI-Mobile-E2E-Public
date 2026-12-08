use crate::android::{
    AdbStatus, AndroidDriver, Device, DeviceActionResult, DeviceCapabilities, DeviceReadinessReport,
    ScreenCaptureResult, ScreenRecordStatus, UniversalAndroidDriver,
};
use serde::{Deserialize, Serialize};
use tauri::State;


#[tauri::command]
pub async fn check_adb(driver: State<'_, AndroidDriver>) -> Result<AdbStatus, String> {
    Ok(driver.check_adb().await)
}

#[tauri::command]
pub async fn list_devices(driver: State<'_, AndroidDriver>) -> Result<Vec<Device>, String> {
    driver.list_devices().await
}

#[tauri::command]
pub async fn get_device_screen_size(
    device_id: String,
    driver: State<'_, AndroidDriver>,
) -> Result<(u32, u32), String> {
    driver.get_device_screen_size(&device_id).await
}

#[tauri::command]
pub async fn capture_screen(
    device_id: String,
    driver: State<'_, AndroidDriver>,
) -> Result<ScreenCaptureResult, String> {
    driver.capture_screen(&device_id).await
}

#[tauri::command]
pub async fn save_screenshot(
    device_id: String,
    custom_path: Option<String>,
    driver: State<'_, AndroidDriver>,
) -> Result<DeviceActionResult, String> {
    driver.save_screenshot_to(&device_id, custom_path.as_deref()).await
}

#[tauri::command]
pub async fn device_tap(
    device_id: String,
    x: u32,
    y: u32,
    driver: State<'_, AndroidDriver>,
) -> Result<DeviceActionResult, String> {
    driver.tap(&device_id, x, y).await
}

#[tauri::command]
pub async fn device_swipe(
    device_id: String,
    x1: u32,
    y1: u32,
    x2: u32,
    y2: u32,
    duration_ms: Option<u32>,
    driver: State<'_, AndroidDriver>,
) -> Result<DeviceActionResult, String> {
    driver.swipe(&device_id, x1, y1, x2, y2, duration_ms).await
}

#[tauri::command]
pub async fn device_input_text(
    device_id: String,
    text: String,
    driver: State<'_, AndroidDriver>,
) -> Result<DeviceActionResult, String> {
    driver.input_text(&device_id, &text).await
}

#[tauri::command]
pub async fn device_clear_input(
    device_id: String,
    count: Option<u32>,
    driver: State<'_, AndroidDriver>,
) -> Result<DeviceActionResult, String> {
    driver.clear_input(&device_id, count).await
}

#[tauri::command]
pub async fn device_back(
    device_id: String,
    driver: State<'_, AndroidDriver>,
) -> Result<DeviceActionResult, String> {
    driver.back(&device_id).await
}

#[tauri::command]
pub async fn is_keyboard_open(
    device_id: String,
    driver: State<'_, AndroidDriver>,
) -> Result<bool, String> {
    driver.is_keyboard_open(&device_id).await
}

#[tauri::command]
pub async fn hide_keyboard(
    device_id: String,
    driver: State<'_, AndroidDriver>,
) -> Result<DeviceActionResult, String> {
    driver.hide_keyboard(&device_id).await
}

#[tauri::command]
pub async fn device_home(
    device_id: String,
    driver: State<'_, AndroidDriver>,
) -> Result<DeviceActionResult, String> {
    driver.home(&device_id).await
}

#[tauri::command]
pub async fn device_start_recording(
    device_id: String,
    driver: State<'_, AndroidDriver>,
) -> Result<DeviceActionResult, String> {
    driver.start_recording(&device_id).await
}

#[tauri::command]
pub async fn device_stop_recording(
    device_id: String,
    destination_path: Option<String>,
    driver: State<'_, AndroidDriver>,
) -> Result<DeviceActionResult, String> {
    driver.stop_recording_to(&device_id, destination_path.as_deref()).await
}

#[tauri::command]
pub async fn device_get_recording_status(
    device_id: String,
    driver: State<'_, AndroidDriver>,
) -> Result<ScreenRecordStatus, String> {
    Ok(driver.get_recording_status(&device_id).await)
}

#[tauri::command]
pub async fn start_device_stream(
    device_id: String,
    width: Option<u32>,
    height: Option<u32>,
    bit_rate: Option<u32>,
    stream_mgr: State<'_, crate::android::ScreenStreamManager>,
) -> Result<crate::android::StreamInfo, String> {
    stream_mgr.start_stream(&device_id, width, height, bit_rate).await
}

#[tauri::command]
pub async fn stop_device_stream(
    device_id: String,
    stream_mgr: State<'_, crate::android::ScreenStreamManager>,
) -> Result<(), String> {
    stream_mgr.stop_stream(&device_id).await;
    Ok(())
}

#[tauri::command]
pub async fn get_device_stream_info(
    device_id: String,
    stream_mgr: State<'_, crate::android::ScreenStreamManager>,
) -> Result<Option<crate::android::StreamInfo>, String> {
    Ok(stream_mgr.get_stream_info(&device_id).await)
}

#[tauri::command]
pub async fn inspect_screen(
    device_id: String,
    inspector: State<'_, crate::android::ScreenInspector>,
) -> Result<crate::android::ScreenModel, String> {
    inspector.inspect_screen(&device_id).await
}

#[tauri::command]
pub async fn find_element(
    device_id: String,
    query: String,
    inspector: State<'_, crate::android::ScreenInspector>,
) -> Result<Option<crate::android::ElementMatchResult>, String> {
    inspector.find_element(&device_id, &query).await
}

#[tauri::command]
pub async fn execute_action(
    device_id: String,
    action: crate::android::Action,
    action_engine: State<'_, crate::android::ActionEngine>,
) -> Result<crate::android::ActionResult, String> {
    action_engine.execute_action(&device_id, action).await
}

#[tauri::command]
pub fn parse_turkish_command(input: String) -> Result<crate::android::Action, String> {
    crate::android::ActionEngine::parse_turkish_command(&input)
}

#[tauri::command]
pub async fn get_action_history(
    action_engine: State<'_, crate::android::ActionEngine>,
) -> Result<Vec<crate::android::ActionResult>, String> {
    Ok(action_engine.get_history().await)
}

#[tauri::command]
pub async fn clear_action_history(
    action_engine: State<'_, crate::android::ActionEngine>,
) -> Result<(), String> {
    action_engine.clear_history().await;
    Ok(())
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoricalRunSummary {
    pub run_id: String,
    pub run_dir: String,
    pub timestamp_ms: u64,
    pub formatted_date: String,
    pub total_cases: usize,
    pub passed_cases: usize,
    pub failed_cases: usize,
    pub blocked_cases: usize,
    pub skipped_cases: usize,
    pub duration_ms: Option<u64>,
    pub status: String,
    pub workbook_name: Option<String>,
    pub sheet_name: Option<String>,
    pub results_workbook_path: Option<String>,
    pub execution_json_path: Option<String>,
    pub video_files: Vec<String>,
    pub screenshots: Vec<String>,
}

#[tauri::command]
pub fn list_historical_runs(driver: State<'_, AndroidDriver>) -> Result<Vec<HistoricalRunSummary>, String> {
    let mut candidate_dirs = Vec::new();
    let drv_dir = driver.get_evidence_dir();
    if drv_dir.exists() && !candidate_dirs.contains(&drv_dir) {
        candidate_dirs.push(drv_dir);
    }
    let rel_dir = std::path::PathBuf::from("evidence");
    if rel_dir.exists() && !candidate_dirs.contains(&rel_dir) {
        candidate_dirs.push(rel_dir);
    }

    let mut runs = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();

    for ev_dir in candidate_dirs {
        if let Ok(entries) = std::fs::read_dir(&ev_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    let name = path.file_name().unwrap_or_default().to_string_lossy().to_string();
                    if name.starts_with("run_") && !seen_ids.contains(&name) {
                        seen_ids.insert(name.clone());
                        let ts_str = name.trim_start_matches("run_");
                        let timestamp_ms = ts_str.parse::<u64>().unwrap_or(0);

                        let exec_json_path = path.join("execution.json");
                        let results_xlsx_path = path.join("results.xlsx");
                        let video_dir = path.join("video");
                        let screenshots_dir = path.join("screenshots");

                        let mut total_cases = 0;
                        let mut passed_cases = 0;
                        let mut failed_cases = 0;
                        let mut blocked_cases = 0;
                        let mut skipped_cases = 0;
                        let mut duration_ms = None;
                        let mut status = "COMPLETED".to_string();
                        let mut workbook_name = None;
                        let mut sheet_name = None;

                        if exec_json_path.exists() {
                            if let Ok(content) = std::fs::read_to_string(&exec_json_path) {
                                if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                                    if let Some(arr) = val.as_array() {
                                        total_cases = arr.len();
                                        let mut sum_dur: u64 = 0;
                                        for item in arr {
                                            let item_status = item.get("status").and_then(|s| s.as_str()).unwrap_or("PENDING");
                                            match item_status {
                                                "PASS" => passed_cases += 1,
                                                "FAIL" | "ERROR" => failed_cases += 1,
                                                "BLOCKED" => blocked_cases += 1,
                                                _ => skipped_cases += 1,
                                            }
                                            if let Some(d) = item.get("durationMs").and_then(|d| d.as_u64()) {
                                                sum_dur += d;
                                            }
                                            if workbook_name.is_none() {
                                                workbook_name = item.get("workbookName").and_then(|w| w.as_str()).map(|s| s.to_string());
                                            }
                                            if sheet_name.is_none() {
                                                sheet_name = item.get("sheetName").and_then(|s| s.as_str()).map(|s| s.to_string());
                                            }
                                        }
                                        if sum_dur > 0 {
                                            duration_ms = Some(sum_dur);
                                        }
                                        if failed_cases > 0 {
                                            status = "FAILED".to_string();
                                        } else if blocked_cases > 0 && passed_cases == 0 {
                                            status = "BLOCKED".to_string();
                                        }
                                    }
                                }
                            }
                        }

                        let summary_json_path = path.join("run_summary.json");
                        if summary_json_path.exists() {
                            if let Ok(content) = std::fs::read_to_string(&summary_json_path) {
                                if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                                    if let Some(d) = val.get("durationMs").and_then(|d| d.as_u64()) {
                                        duration_ms = Some(d);
                                    }
                                    if let Some(s) = val.get("status").and_then(|s| s.as_str()) {
                                        status = s.to_string();
                                    }
                                    if workbook_name.is_none() {
                                        workbook_name = val.get("workbookName").and_then(|w| w.as_str()).map(|s| s.to_string());
                                    }
                                    if let Some(p) = val.get("passedCases").and_then(|p| p.as_u64()) {
                                        passed_cases = p as usize;
                                    }
                                    if let Some(f) = val.get("failedCases").and_then(|f| f.as_u64()) {
                                        failed_cases = f as usize;
                                    }
                                    if let Some(b) = val.get("blockedCases").and_then(|b| b.as_u64()) {
                                        blocked_cases = b as usize;
                                    }
                                    if let Some(t) = val.get("totalCases").and_then(|t| t.as_u64()) {
                                        total_cases = t as usize;
                                    }
                                }
                            }
                        }

                        let mut video_files = Vec::new();
                        if video_dir.exists() {
                            if let Ok(v_entries) = std::fs::read_dir(&video_dir) {
                                for v in v_entries.flatten() {
                                    if v.path().is_file() {
                                        video_files.push(v.path().to_string_lossy().to_string());
                                    }
                                }
                            }
                        }

                        let mut screenshots = Vec::new();
                        if screenshots_dir.exists() {
                            if let Ok(s_entries) = std::fs::read_dir(&screenshots_dir) {
                                for s in s_entries.flatten() {
                                    if s.path().is_file() {
                                        screenshots.push(s.path().to_string_lossy().to_string());
                                    }
                                }
                            }
                        }

                        // Human-readable formatted date from timestamp_ms
                        let formatted_date = if timestamp_ms > 0 {
                            let dt = chrono::DateTime::from_timestamp_millis(timestamp_ms as i64);
                            if let Some(d) = dt {
                                d.format("%d.%m.%Y %H:%M:%S").to_string()
                            } else {
                                name.clone()
                            }
                        } else {
                            name.clone()
                        };

                        runs.push(HistoricalRunSummary {
                            run_id: name.clone(),
                            run_dir: path.to_string_lossy().to_string(),
                            timestamp_ms,
                            formatted_date,
                            total_cases,
                            passed_cases,
                            failed_cases,
                            blocked_cases,
                            skipped_cases,
                            duration_ms,
                            status,
                            workbook_name,
                            sheet_name,
                            results_workbook_path: if results_xlsx_path.exists() {
                                Some(results_xlsx_path.to_string_lossy().to_string())
                            } else {
                                None
                            },
                            execution_json_path: if exec_json_path.exists() {
                                Some(exec_json_path.to_string_lossy().to_string())
                            } else {
                                None
                            },
                            video_files,
                            screenshots,
                        });
                    }
                }
            }
        }
    }

    runs.sort_by(|a, b| b.timestamp_ms.cmp(&a.timestamp_ms));
    Ok(runs)
}

#[tauri::command]
pub fn read_run_execution_details(run_dir: String) -> Result<serde_json::Value, String> {
    let p = std::path::PathBuf::from(&run_dir).join("execution.json");
    if !p.exists() {
        return Ok(serde_json::Value::Array(Vec::new()));
    }
    let content = std::fs::read_to_string(&p).map_err(|e| e.to_string())?;
    serde_json::from_str::<serde_json::Value>(&content).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_evidence_directory(driver: State<'_, AndroidDriver>) -> Result<String, String> {
    Ok(driver.get_evidence_dir().to_string_lossy().to_string())
}

#[tauri::command]
pub fn save_session_checkpoint(
    run_id: String,
    checkpoint_json: String,
    driver: State<'_, AndroidDriver>,
) -> Result<String, String> {
    let evidence_dir = driver.get_evidence_dir();
    let run_dir = evidence_dir.join(&run_id);
    let _ = std::fs::create_dir_all(&run_dir);

    let checkpoint_file = run_dir.join("session_checkpoint.json");
    let tmp_file = run_dir.join("session_checkpoint.json.tmp");
    std::fs::write(&tmp_file, &checkpoint_json).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp_file, &checkpoint_file).map_err(|e| e.to_string())?;

    let active_session_file = evidence_dir.join("active_session.json");
    let active_tmp = evidence_dir.join("active_session.json.tmp");
    let _ = std::fs::write(&active_tmp, &checkpoint_json);
    let _ = std::fs::rename(&active_tmp, &active_session_file);

    Ok(checkpoint_file.to_string_lossy().to_string())
}

#[tauri::command]
pub fn save_run_summary(
    run_id: String,
    summary_json: String,
    driver: State<'_, AndroidDriver>,
) -> Result<String, String> {
    let evidence_dir = driver.get_evidence_dir();
    let run_dir = evidence_dir.join(&run_id);
    let _ = std::fs::create_dir_all(&run_dir);
    let summary_file = run_dir.join("run_summary.json");
    std::fs::write(&summary_file, &summary_json).map_err(|e| e.to_string())?;
    Ok(summary_file.to_string_lossy().to_string())
}

#[derive(Debug, serde::Deserialize)]
pub struct SaveStepDiagnosticPayload {
    pub device_id: String,
    pub step_dir: String,
    pub raw_xml: Option<String>,
}

#[tauri::command]
pub async fn save_step_diagnostic(
    payload: SaveStepDiagnosticPayload,
    driver: State<'_, AndroidDriver>,
) -> Result<String, String> {
    let step_path = std::path::Path::new(&payload.step_dir);
    let target_dir = if step_path.is_absolute() {
        step_path.to_path_buf()
    } else if let Ok(stripped) = step_path.strip_prefix("evidence") {
        driver.get_evidence_dir().join(stripped)
    } else {
        driver.get_evidence_dir().join(step_path)
    };
    let _ = std::fs::create_dir_all(&target_dir);

    // 1. Write snapshot.xml
    if let Some(xml) = payload.raw_xml {
        let xml_path = target_dir.join("snapshot.xml");
        let _ = std::fs::write(&xml_path, xml);
    }

    // 2. Capture and write screenshot.png
    if !payload.device_id.is_empty() {
        let screenshot_path = target_dir.join("screenshot.png");
        let _ = driver.save_screenshot_to(&payload.device_id, Some(&screenshot_path.to_string_lossy())).await;
    }

    Ok(target_dir.to_string_lossy().to_string())
}

#[tauri::command]
pub fn load_session_checkpoint(
    run_id: Option<String>,
    driver: State<'_, AndroidDriver>,
) -> Result<Option<String>, String> {
    let evidence_dir = driver.get_evidence_dir();
    let target_path = if let Some(ref r_id) = run_id {
        evidence_dir.join(r_id).join("session_checkpoint.json")
    } else {
        evidence_dir.join("active_session.json")
    };

    if !target_path.exists() {
        return Ok(None);
    }

    let content = std::fs::read_to_string(&target_path).map_err(|e| e.to_string())?;
    Ok(Some(content))
}

#[tauri::command]
pub fn clear_session_checkpoint(driver: State<'_, AndroidDriver>) -> Result<(), String> {
    let evidence_dir = driver.get_evidence_dir();
    let active_session_file = evidence_dir.join("active_session.json");
    if active_session_file.exists() {
        let _ = std::fs::remove_file(active_session_file);
    }
    Ok(())
}

#[tauri::command]
pub async fn open_evidence_folder(
    custom_path: Option<String>,
    driver: State<'_, AndroidDriver>,
) -> Result<(), String> {
    let target = if let Some(p) = custom_path {
        std::path::PathBuf::from(p)
    } else {
        driver.get_evidence_dir()
    };
    if !target.exists() && !target.is_file() {
        let _ = std::fs::create_dir_all(&target);
    }
    #[cfg(target_os = "windows")]
    {
        if target.is_file() {
            let _ = std::process::Command::new("cmd")
                .args(["/c", "start", "", target.to_str().unwrap_or_default()])
                .spawn();
        } else {
            let _ = std::process::Command::new("explorer").arg(&target).spawn();
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn list_installed_apps(
    device_id: String,
    third_party_only: Option<bool>,
    driver: State<'_, AndroidDriver>,
) -> Result<Vec<crate::android::InstalledApp>, String> {
    driver.list_installed_apps(&device_id, third_party_only.unwrap_or(true)).await
}

#[tauri::command]
pub async fn launch_app(
    device_id: String,
    package_name: String,
    stop_first: Option<bool>,
    driver: State<'_, AndroidDriver>,
) -> Result<DeviceActionResult, String> {
    driver.launch_app(&device_id, &package_name, stop_first.unwrap_or(true)).await
}

#[tauri::command]
pub async fn stop_app(
    device_id: String,
    package_name: String,
    driver: State<'_, AndroidDriver>,
) -> Result<DeviceActionResult, String> {
    driver.stop_app(&device_id, &package_name).await
}

#[tauri::command]
pub async fn install_apk(
    device_id: String,
    apk_path: String,
    driver: State<'_, AndroidDriver>,
) -> Result<DeviceActionResult, String> {
    driver.install_apk(&device_id, &apk_path).await
}

#[tauri::command]
pub async fn pick_apk_file() -> Result<Option<String>, String> {
    #[cfg(target_os = "windows")]
    {
        tokio::task::spawn_blocking(|| {
            let ps_script = r#"
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Filter = 'Android APK Paketleri (*.apk)|*.apk|Tüm Dosyalar (*.*)|*.*'
$dialog.Title = 'Yüklenecek Android APK Dosyası Seçin'
$dialog.RestoreDirectory = $true
if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    Write-Output $dialog.FileName
}
"#;
            let output = std::process::Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-Command", ps_script])
                .output();

            match output {
                Ok(out) => {
                    let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    if path.is_empty() {
                        Ok(None)
                    } else {
                        Ok(Some(path))
                    }
                }
                Err(e) => Err(format!("Dosya seçim penceresi açılamadı: {}", e)),
            }
        })
        .await
        .map_err(|e| format!("Görev hatası: {}", e))?
    }

    #[cfg(not(target_os = "windows"))]
    {
        Ok(None)
    }
}

#[tauri::command]
pub fn get_env_config() -> Result<std::collections::HashMap<String, String>, String> {
    // SECURITY: Explicit non-secret allowlist only. Never expose API keys, tokens, or passwords to WebView.
    const ALLOWED_PUBLIC_KEYS: &[&str] = &["GEMINI_MODEL", "AUT_PACKAGE_NAME"];
    let mut map = std::collections::HashMap::new();

    for &allowed in ALLOWED_PUBLIC_KEYS {
        if let Ok(val) = std::env::var(allowed) {
            if !val.trim().is_empty() {
                map.insert(allowed.to_string(), val.trim().to_string());
            }
        }
    }

    let candidates = [
        std::path::PathBuf::from(".env"),
        std::path::PathBuf::from("../.env"),
        std::env::current_dir().map(|p| p.join(".env")).unwrap_or_default(),
        std::env::current_dir().map(|p| p.join("../.env")).unwrap_or_default(),
    ];

    for path in &candidates {
        if path.exists() {
            if let Ok(content) = std::fs::read_to_string(path) {
                for line in content.lines() {
                    let trimmed = line.trim();
                    if trimmed.is_empty() || trimmed.starts_with('#') {
                        continue;
                    }
                    if let Some((k, v)) = trimmed.split_once('=') {
                        let key = k.trim();
                        if ALLOWED_PUBLIC_KEYS.contains(&key) {
                            let val = v.trim().trim_matches('"').trim_matches('\'').to_string();
                            map.entry(key.to_string()).or_insert(val);
                        }
                    }
                }
                break;
            }
        }
    }

    Ok(map)
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveFixturePayload {
    pub device_id: String,
    pub package_name: String,
    pub raw_xml: String,
    pub xml_size_bytes: usize,
    pub xml_hash: String,
    pub screen_width: u32,
    pub screen_height: u32,
    pub device_model: Option<String>,
    pub screenshot_base64: Option<String>,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveFixtureResult {
    pub folder_path: String,
    pub xml_file: String,
    pub screenshot_file: Option<String>,
    pub meta_file: String,
    pub expected_file: String,
}

#[tauri::command]
pub async fn save_screen_fixture(
    payload: SaveFixturePayload,
    driver: State<'_, AndroidDriver>,
) -> Result<SaveFixtureResult, String> {
    use base64::Engine;

    // 1. Determine project root
    let cur_dir = std::env::current_dir().unwrap_or_else(|_| std::path::PathBuf::from("."));
    let project_root = if cur_dir.join("package.json").exists() {
        cur_dir
    } else if cur_dir.join("../package.json").exists() {
        cur_dir.join("..")
    } else {
        cur_dir
    };

    // 2. Compute directory: tests/fixtures/real/<clean_pkg>/<YYYYMMDD_HHmmss>
    let clean_pkg = if payload.package_name.trim().is_empty() {
        "unknown_package".to_string()
    } else {
        payload.package_name.replace(|c: char| !c.is_alphanumeric() && c != '.', "_")
    };

    let ts_folder = chrono::Local::now().format("%Y%m%d_%H%M%S").to_string();
    let target_dir = project_root
        .join("tests")
        .join("fixtures")
        .join("real")
        .join(&clean_pkg)
        .join(&ts_folder);

    std::fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Fixture klasörü oluşturulamadı ({}): {}", target_dir.display(), e))?;

    // 3. Write snapshot.xml (raw XML unaltered)
    let xml_path = target_dir.join("snapshot.xml");
    std::fs::write(&xml_path, &payload.raw_xml)
        .map_err(|e| format!("snapshot.xml yazılamadı: {}", e))?;

    // 4. Capture or write screenshot.png
    let mut screenshot_saved = false;
    let screenshot_path = target_dir.join("screenshot.png");

    if let Some(b64) = &payload.screenshot_base64 {
        if !b64.trim().is_empty() {
            let clean_b64 = b64
                .replace("data:image/png;base64,", "")
                .replace("data:image/jpeg;base64,", "");
            if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(clean_b64.trim()) {
                if std::fs::write(&screenshot_path, &bytes).is_ok() {
                    screenshot_saved = true;
                }
            }
        }
    }

    if !screenshot_saved && !payload.device_id.is_empty() {
        // Fallback: try capturing fresh screenshot via driver/ADB
        if let Ok(cap) = driver.capture_screen(&payload.device_id).await {
            let clean_b64 = cap
                .image_base64
                .replace("data:image/png;base64,", "")
                .replace("data:image/jpeg;base64,", "");
            if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(clean_b64.trim()) {
                if std::fs::write(&screenshot_path, &bytes).is_ok() {
                    screenshot_saved = true;
                }
            }
        }
    }

    // 5. Write meta.json
    let meta_path = target_dir.join("meta.json");
    let meta_json = serde_json::json!({
        "packageName": payload.package_name,
        "savedAt": chrono::Local::now().to_rfc3339(),
        "xmlSizeBytes": payload.xml_size_bytes,
        "xmlHash": payload.xml_hash,
        "deviceId": payload.device_id,
        "deviceModel": payload.device_model.unwrap_or_else(|| "Unknown Device".to_string()),
        "screenWidth": payload.screen_width,
        "screenHeight": payload.screen_height,
        "screenshot": if screenshot_saved { serde_json::Value::String("screenshot.png".to_string()) } else { serde_json::Value::Null }
    });

    std::fs::write(
        &meta_path,
        serde_json::to_string_pretty(&meta_json).unwrap_or_default(),
    )
    .map_err(|e| format!("meta.json yazılamadı: {}", e))?;

    // 6. Write expected.json template
    let expected_path = target_dir.join("expected.json");
    let expected_json = serde_json::json!({
        "targets": []
    });
    std::fs::write(
        &expected_path,
        serde_json::to_string_pretty(&expected_json).unwrap_or_default(),
    )
    .map_err(|e| format!("expected.json yazılamadı: {}", e))?;

    let canonical_folder = target_dir.canonicalize().unwrap_or(target_dir);

    Ok(SaveFixtureResult {
        folder_path: canonical_folder.to_string_lossy().to_string(),
        xml_file: xml_path.to_string_lossy().to_string(),
        screenshot_file: if screenshot_saved {
            Some(screenshot_path.to_string_lossy().to_string())
        } else {
            None
        },
        meta_file: meta_path.to_string_lossy().to_string(),
        expected_file: expected_path.to_string_lossy().to_string(),
    })
}

#[tauri::command]
pub async fn open_folder_path(path: String) -> Result<(), String> {
    let p = std::path::PathBuf::from(&path);
    #[cfg(target_os = "windows")]
    {
        if p.is_file() {
            let _ = std::process::Command::new("cmd")
                .args(["/c", "start", "", p.to_str().unwrap_or_default()])
                .spawn();
        } else {
            let _ = std::process::Command::new("explorer")
                .arg(&path)
                .spawn();
        }
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Klasör açılamadı ({}): {}", path, e))?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Klasör açılamadı ({}): {}", path, e))?;
    }
    Ok(())
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpectedTargetEntry {
    pub name: String,
    pub target: serde_json::Value,
    pub expected: serde_json::Value,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppendExpectedPayload {
    pub folder_path: String,
    pub entry: ExpectedTargetEntry,
}

#[tauri::command]
pub async fn append_expected_target(payload: AppendExpectedPayload) -> Result<String, String> {
    let target_dir = std::path::PathBuf::from(&payload.folder_path);
    let expected_path = target_dir.join("expected.json");

    let mut doc = if expected_path.exists() {
        let text = std::fs::read_to_string(&expected_path).unwrap_or_default();
        serde_json::from_str::<serde_json::Value>(&text).unwrap_or_else(|_| serde_json::json!({ "targets": [] }))
    } else {
        serde_json::json!({ "targets": [] })
    };

    if let Some(arr) = doc.get_mut("targets").and_then(|t| t.as_array_mut()) {
        let entry_val = serde_json::to_value(&payload.entry).map_err(|e| e.to_string())?;
        arr.retain(|item| {
            item.get("name").and_then(|n| n.as_str()) != Some(&payload.entry.name)
        });
        arr.push(entry_val);
    }

    std::fs::write(&expected_path, serde_json::to_string_pretty(&doc).unwrap_or_default())
        .map_err(|e| format!("expected.json güncellenemedi: {}", e))?;

    Ok(expected_path.to_string_lossy().to_string())
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordAiCallPayload {
    pub folder_path: String,
    pub prompt_hash: String,
    pub prompt: String,
    pub response: serde_json::Value,
}

#[tauri::command]
pub async fn record_ai_call(payload: RecordAiCallPayload) -> Result<String, String> {
    let target_dir = std::path::PathBuf::from(&payload.folder_path);
    let recording_path = target_dir.join("ai-recording.json");

    let mut doc = if recording_path.exists() {
        let text = std::fs::read_to_string(&recording_path).unwrap_or_default();
        serde_json::from_str::<serde_json::Value>(&text).unwrap_or_else(|_| serde_json::json!({ "recordings": [] }))
    } else {
        serde_json::json!({ "recordings": [] })
    };

    if let Some(arr) = doc.get_mut("recordings").and_then(|r| r.as_array_mut()) {
        let record_val = serde_json::json!({
            "promptHash": payload.prompt_hash,
            "prompt": payload.prompt,
            "response": payload.response,
            "recordedAt": chrono::Local::now().to_rfc3339(),
        });
        arr.retain(|item| {
            item.get("promptHash").and_then(|h| h.as_str()) != Some(&payload.prompt_hash)
        });
        arr.push(record_val);
    }

    std::fs::write(&recording_path, serde_json::to_string_pretty(&doc).unwrap_or_default())
        .map_err(|e| format!("ai-recording.json güncellenemedi: {}", e))?;

    Ok(recording_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn get_device_capabilities(
    device_id: String,
    universal_driver: State<'_, UniversalAndroidDriver>,
) -> Result<DeviceCapabilities, String> {
    universal_driver.detect_capabilities(&device_id).await
}

#[tauri::command]
pub async fn verify_device_readiness(
    device_id: String,
    target_package: Option<String>,
    universal_driver: State<'_, UniversalAndroidDriver>,
) -> Result<DeviceReadinessReport, String> {
    universal_driver
        .verify_readiness(&device_id, target_package.as_deref())
        .await
}

#[tauri::command]
pub async fn universal_hide_keyboard(
    device_id: String,
    universal_driver: State<'_, UniversalAndroidDriver>,
) -> Result<DeviceActionResult, String> {
    universal_driver.hide_keyboard(&device_id).await
}



