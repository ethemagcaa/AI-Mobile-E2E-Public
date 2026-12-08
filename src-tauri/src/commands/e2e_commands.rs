use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::Mutex;

#[derive(Default)]
pub struct E2ERunnerState {
    pub active_pid: Arc<Mutex<Option<u32>>>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartE2ERequest {
    pub session_id: String,
    pub suite_code: String,
    pub target_package: Option<String>,
    pub device_id: Option<String>,
    pub ai_model: Option<String>,
    pub auth_msisdn: Option<String>,
    pub auth_password: Option<String>,
    pub auth_pin: Option<String>,
    pub auth_otp: Option<String>,
    pub screenshots_dir: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct E2EEnvironmentStatus {
    pub node_available: bool,
    pub node_path: String,
    pub node_version: String,
}

fn resolve_node_path() -> PathBuf {
    // 1. Check NODE_EXE env var
    if let Ok(node_env) = std::env::var("NODE_EXE") {
        let p = PathBuf::from(node_env);
        if p.exists() {
            return p;
        }
    }

    // 2. Check LOCALAPPDATA / NVM path dynamically
    if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
        let nvm_dir = PathBuf::from(local_app).join("nvm");
        if nvm_dir.exists() {
            if let Ok(entries) = std::fs::read_dir(&nvm_dir) {
                for entry in entries.flatten() {
                    let cand = entry.path().join("node.exe");
                    if cand.exists() {
                        return cand;
                    }
                }
            }
        }
    }

    // 3. Check PATH
    if let Ok(path_var) = std::env::var("PATH") {
        for entry in std::env::split_paths(&path_var) {
            let candidate = entry.join("node.exe");
            if candidate.exists() {
                return candidate;
            }
            let candidate_no_ext = entry.join("node");
            if candidate_no_ext.exists() {
                return candidate_no_ext;
            }
        }
    }

    PathBuf::from("node")
}

fn find_project_root() -> PathBuf {
    // Try current dir or parent dirs looking for package.json with name ai-mobile-test-studio
    let current = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    if current.join("package.json").exists() {
        return current;
    }
    if current.join("..").join("package.json").exists() {
        return current.join("..");
    }
    current
}

#[tauri::command]
pub async fn check_e2e_environment() -> Result<E2EEnvironmentStatus, String> {
    let node_path = resolve_node_path();
    let output = Command::new(&node_path)
        .arg("-v")
        .output()
        .await;

    match output {
        Ok(out) if out.status.success() => {
            let version = String::from_utf8_lossy(&out.stdout).trim().to_string();
            Ok(E2EEnvironmentStatus {
                node_available: true,
                node_path: node_path.to_string_lossy().to_string(),
                node_version: version,
            })
        }
        _ => Ok(E2EEnvironmentStatus {
            node_available: false,
            node_path: node_path.to_string_lossy().to_string(),
            node_version: String::new(),
        }),
    }
}

#[tauri::command]
pub async fn start_e2e_session(
    payload: StartE2ERequest,
    state: State<'_, E2ERunnerState>,
    app_handle: AppHandle,
) -> Result<String, String> {
    let mut pid_lock = state.active_pid.lock().await;
    if let Some(existing_pid) = *pid_lock {
        #[cfg(target_os = "windows")]
        let is_alive = {
            let out = std::process::Command::new("tasklist")
                .args(["/FI", &format!("PID eq {}", existing_pid), "/NH"])
                .output();
            match out {
                Ok(o) => {
                    let s = String::from_utf8_lossy(&o.stdout);
                    s.contains(&existing_pid.to_string())
                }
                Err(_) => false,
            }
        };
        #[cfg(not(target_os = "windows"))]
        let is_alive = {
            let out = std::process::Command::new("kill")
                .args(["-0", &existing_pid.to_string()])
                .output();
            match out {
                Ok(o) => o.status.success(),
                Err(_) => false,
            }
        };

        if is_alive {
            return Err("Halihazırda çalışan bir TesterArmy e2e testi var.".to_string());
        } else {
            *pid_lock = None;
        }
    }

    let root = find_project_root();
    let gen_dir = root.join("tests").join("generated");
    if !gen_dir.exists() {
        std::fs::create_dir_all(&gen_dir)
            .map_err(|e| format!("Dinamik test dizini oluşturulamadı: {}", e))?;
    }

    let suite_file_name = format!("session_{}_run.e2e.ts", payload.session_id);
    let suite_file_path = gen_dir.join(&suite_file_name);
    std::fs::write(&suite_file_path, &payload.suite_code)
        .map_err(|e| format!("Dinamik e2e test dosyası yazılamadı: {}", e))?;

    let bridge_script = root.join("scripts").join("run_e2e_bridge.mjs");
    if !bridge_script.exists() {
        return Err(format!("Bridge betiği bulunamadı: {}", bridge_script.display()));
    }

    let node_path = resolve_node_path();
    let mut cmd = Command::new(&node_path);
    cmd.arg(&bridge_script);
    cmd.arg("--file").arg(&suite_file_path);

    if let Some(ref pkg) = payload.target_package {
        if !pkg.is_empty() {
            cmd.arg("--pkg").arg(pkg);
            cmd.env("AUT_PACKAGE_NAME", pkg);
        }
    }

    if let Some(ref dev) = payload.device_id {
        if !dev.is_empty() {
            cmd.arg("--device").arg(dev);
            cmd.env("DEVICE_ID", dev);
            cmd.env("ANDROID_SERIAL", dev);
        }
    }

    if let Some(ref model) = payload.ai_model {
        if !model.is_empty() {
            cmd.arg("--model").arg(model);
            cmd.env("E2E_AI_MODEL", model);
        }
    }

    // Securely pass Pre-Run Auth credentials via private process environment variables
    // (Never in command arguments, logs, or generated files)
    if let Some(ref msisdn) = payload.auth_msisdn {
        if !msisdn.is_empty() {
            cmd.env("E2E_AUTH_MSISDN", msisdn);
        }
    }
    if let Some(ref pass) = payload.auth_password {
        if !pass.is_empty() {
            cmd.env("E2E_AUTH_PASSWORD", pass);
        }
    }
    if let Some(ref pin) = payload.auth_pin {
        if !pin.is_empty() {
            cmd.env("E2E_AUTH_PIN", pin);
        }
    }
    if let Some(ref otp) = payload.auth_otp {
        if !otp.is_empty() {
            cmd.env("E2E_AUTH_OTP", otp);
        }
    }
    if let Some(ref sdir) = payload.screenshots_dir {
        if !sdir.is_empty() {
            cmd.env("RUN_SCREENSHOTS_DIR", sdir);
        }
    }

    cmd.current_dir(&root);
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());

    // Inherit PATH with node directory prepended
    if let Some(node_dir) = node_path.parent() {
        let current_path = std::env::var("PATH").unwrap_or_default();
        let new_path = format!("{};{}", node_dir.display(), current_path);
        cmd.env("PATH", new_path);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("TesterArmy e2e bridge süreci başlatılamadı: {}", e))?;

    let child_pid = child.id().unwrap_or(0);
    *pid_lock = Some(child_pid);
    drop(pid_lock);

    let active_pid_clone = state.active_pid.clone();
    let app_handle_clone = app_handle.clone();
    let suite_path_clone = suite_file_path.clone();

    // Async task to stream stdout and stderr line-by-line to webview
    tokio::spawn(async move {
        if let Some(stdout) = child.stdout.take() {
            let mut reader = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    let _ = app_handle_clone.emit("e2e-event", trimmed);
                }
            }
        }

        if let Some(stderr) = child.stderr.take() {
            let mut reader = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    let err_json = serde_json::json!({
                        "type": "e2e_stderr",
                        "message": trimmed
                    });
                    let _ = app_handle_clone.emit("e2e-event", err_json.to_string());
                }
            }
        }

        let status = child.wait().await;
        let exit_code = status.map(|s| s.code().unwrap_or(-1)).unwrap_or(-1);

        let finish_json = serde_json::json!({
            "type": "e2e_session_finished",
            "exit_code": exit_code
        });
        let _ = app_handle_clone.emit("e2e-event", finish_json.to_string());

        // Reset active PID
        let mut lock = active_pid_clone.lock().await;
        *lock = None;

        // Cleanup temporary file
        let _ = std::fs::remove_file(suite_path_clone);
    });

    Ok(format!("e2e test session started with PID {}", child_pid))
}

#[tauri::command]
pub async fn stop_e2e_session(
    state: State<'_, E2ERunnerState>,
    app_handle: AppHandle,
) -> Result<String, String> {
    let mut pid_lock = state.active_pid.lock().await;
    if let Some(pid) = *pid_lock {
        #[cfg(target_os = "windows")]
        {
            let _ = std::process::Command::new("taskkill")
                .args(["/F", "/T", "/PID", &pid.to_string()])
                .output();
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = std::process::Command::new("kill")
                .args(["-9", &pid.to_string()])
                .output();
        }

        *pid_lock = None;
        let stop_json = serde_json::json!({
            "type": "e2e_session_stopped"
        });
        let _ = app_handle.emit("e2e-event", stop_json.to_string());
        Ok("e2e test session stopped".to_string())
    } else {
        Ok("No active e2e session running".to_string())
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportExcelResultsRequest {
    pub original_path: String,
    pub output_path: String,
    pub ledger_json_path: String,
    pub ledger_data: Option<String>,
    pub video_path: Option<String>,
}

#[tauri::command]
pub async fn export_results_excel(payload: ExportExcelResultsRequest) -> Result<String, String> {
    let root = find_project_root();
    let export_script = root.join("scripts").join("export_excel_results.mjs");
    if !export_script.exists() {
        return Err(format!("Export betiği bulunamadı: {}", export_script.display()));
    }

    // 1. Orijinal Excel dosyasını doğrula / alternatif konumlardan çözümle
    let mut resolved_orig_path = payload.original_path.clone();
    if !Path::new(&resolved_orig_path).exists() {
        let file_name = Path::new(&payload.original_path)
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| payload.original_path.clone());

        let mut candidates = vec![
            format!("./sample_workbooks/{}", file_name),
            format!("../sample_workbooks/{}", file_name),
            format!("./test_runs/cached_workbooks/{}", file_name),
            format!("../test_runs/cached_workbooks/{}", file_name),
            root.join("sample_workbooks").join(&file_name).to_string_lossy().to_string(),
        ];
        if let Ok(user_profile) = std::env::var("USERPROFILE") {
            candidates.insert(0, format!("{}/Desktop/{}", user_profile.replace('\\', "/"), file_name));
        }

        for c in &candidates {
            if Path::new(c).exists() {
                resolved_orig_path = c.to_string();
                break;
            }
        }
    }

    if !Path::new(&resolved_orig_path).exists() {
        return Err(format!("Orijinal Excel şablonu bulunamadı: {}", resolved_orig_path));
    }

    // 2. Ledger JSON içeriği aktarılmışsa diske kaydet
    let ledger_path = Path::new(&payload.ledger_json_path);
    if let Some(parent) = ledger_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Some(ref data) = payload.ledger_data {
        if !data.is_empty() {
            std::fs::write(ledger_path, data)
                .map_err(|e| format!("Ledger JSON dosyası kaydedilemedi: {}", e))?;
        }
    }

    // 3. Çıktı dosyasının üst dizinini garanti et
    let out_path = Path::new(&payload.output_path);
    if let Some(parent) = out_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    let node_path = resolve_node_path();
    let mut cmd = Command::new(&node_path);
    cmd.arg(&export_script);
    cmd.arg("--original").arg(&resolved_orig_path);
    cmd.arg("--output").arg(&payload.output_path);
    cmd.arg("--ledger").arg(&payload.ledger_json_path);
    if let Some(ref v) = payload.video_path {
        if !v.is_empty() {
            cmd.arg("--video").arg(v);
        }
    }

    cmd.current_dir(&root);

    let output = cmd.output().await.map_err(|e| format!("Export işlemi çalıştırılamadı: {}", e))?;
    if !output.status.success() {
        let err_text = String::from_utf8_lossy(&output.stderr);
        let out_text = String::from_utf8_lossy(&output.stdout);
        return Err(format!("Excel sonuç export hatası: {} {}", err_text, out_text));
    }

    Ok(payload.output_path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_deserialize_canonical_camel_case_ipc_payload() {
        let json_str = r#"{
            "sessionId": "session_test_123",
            "suiteCode": "// test code",
            "targetPackage": "com.example.app",
            "deviceId": "emulator-5554",
            "aiModel": "gemini-2.5-flash"
        }"#;
        let req: StartE2ERequest = serde_json::from_str(json_str).expect("Failed to deserialize camelCase payload");
        assert_eq!(req.session_id, "session_test_123");
        assert_eq!(req.suite_code, "// test code");
        assert_eq!(req.target_package, Some("com.example.app".to_string()));
        assert_eq!(req.device_id, Some("emulator-5554".to_string()));
        assert_eq!(req.ai_model, Some("gemini-2.5-flash".to_string()));
    }

    #[test]
    fn test_deserialize_optional_fields_null_or_omitted() {
        let json_str = r#"{
            "sessionId": "session_test_456",
            "suiteCode": "// test code 2",
            "targetPackage": null,
            "deviceId": null
        }"#;
        let req: StartE2ERequest = serde_json::from_str(json_str).expect("Failed to deserialize payload with null optionals");
        assert_eq!(req.session_id, "session_test_456");
        assert_eq!(req.suite_code, "// test code 2");
        assert_eq!(req.target_package, None);
        assert_eq!(req.device_id, None);
        assert_eq!(req.ai_model, None);
    }

    #[test]
    fn test_reject_missing_required_fields() {
        let invalid_json = r#"{
            "suiteCode": "// missing sessionId"
        }"#;
        let result: Result<StartE2ERequest, _> = serde_json::from_str(invalid_json);
        assert!(result.is_err(), "Must fail when required field sessionId is missing");
    }
}

