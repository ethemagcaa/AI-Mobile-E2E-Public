use super::adb::AdbClient;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmulatorEnvironment {
    pub is_available: bool,
    pub sdk_root: Option<String>,
    pub emulator_path: Option<String>,
    pub avdmanager_path: Option<String>,
    pub sdkmanager_path: Option<String>,
    pub adb_path: Option<String>,
    pub hardware_accel_available: bool,
    pub hardware_accel_details: String,
    pub installed_system_images: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AvdInfo {
    pub name: String,
    pub display_name: String,
    pub api_level: Option<u32>,
    pub target: Option<String>,
    pub abi: Option<String>,
    pub skin: Option<String>,
    pub device_name: Option<String>,
    pub screen_width: Option<u32>,
    pub screen_height: Option<u32>,
    pub density: Option<u32>,
    pub is_running: bool,
    pub running_device_id: Option<String>,
    pub config_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmulatorBootStatus {
    pub device_id: String,
    pub is_connected: bool,
    pub is_boot_completed: bool,
    pub boot_anim_stopped: bool,
    pub state: String,
    pub avd_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateAvdRequest {
    pub name: String,
    pub system_image: String, // e.g. "system-images;android-30;google_apis;x86"
    pub device_preset: Option<String>, // e.g. "pixel_8" or "Galaxy S24 Ultra"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateProfileAvdRequest {
    pub name: String,
    pub system_image: String,
    pub device_preset: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub density: Option<u32>,
    pub display_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApkMetadata {
    pub file_path: String,
    pub file_name: String,
    pub file_size_bytes: u64,
    pub file_size_formatted: String,
    pub sha256_hash: String,
    pub package_name: String,
    pub version_name: String,
    pub version_code: String,
    pub min_sdk: Option<u32>,
    pub target_sdk: Option<u32>,
    pub application_label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApkInstallResult {
    pub success: bool,
    pub device_id: String,
    pub package_name: Option<String>,
    pub message: String,
    pub raw_output: Option<String>,
}

pub struct EmulatorManager;

impl EmulatorManager {
    /// Detects the Android SDK directory from standard paths and environment variables.
    pub fn find_sdk_root() -> Option<PathBuf> {
        let env_candidates = ["ANDROID_HOME", "ANDROID_SDK_ROOT"];
        for env_var in &env_candidates {
            if let Ok(val) = std::env::var(env_var) {
                let p = PathBuf::from(val);
                if p.exists() && p.is_dir() {
                    return Some(p);
                }
            }
        }

        if let Some(local_app_data) = dirs::data_local_dir() {
            let android_sdk = local_app_data.join("Android").join("Sdk");
            if android_sdk.exists() && android_sdk.is_dir() {
                return Some(android_sdk);
            }
        }

        None
    }

    /// Finds emulator.exe
    pub fn find_emulator(sdk_root: Option<&Path>) -> Option<PathBuf> {
        if let Some(root) = sdk_root {
            let direct = root.join("emulator").join(if cfg!(windows) { "emulator.exe" } else { "emulator" });
            if direct.exists() {
                return Some(direct);
            }
        }

        // Try PATH
        if let Ok(out) = Command::new("emulator").arg("-version").output() {
            if out.status.success() {
                return Some(PathBuf::from("emulator"));
            }
        }

        None
    }

    /// Finds avdmanager
    pub fn find_avdmanager(sdk_root: Option<&Path>) -> Option<PathBuf> {
        if let Some(root) = sdk_root {
            let candidates = [
                root.join("cmdline-tools").join("latest").join("bin").join(if cfg!(windows) { "avdmanager.bat" } else { "avdmanager" }),
                root.join("cmdline-tools").join("bin").join(if cfg!(windows) { "avdmanager.bat" } else { "avdmanager" }),
                root.join("tools").join("bin").join(if cfg!(windows) { "avdmanager.bat" } else { "avdmanager" }),
            ];
            for cand in &candidates {
                if cand.exists() {
                    return Some(cand.clone());
                }
            }
        }
        None
    }

    /// Finds sdkmanager
    pub fn find_sdkmanager(sdk_root: Option<&Path>) -> Option<PathBuf> {
        if let Some(root) = sdk_root {
            let candidates = [
                root.join("cmdline-tools").join("latest").join("bin").join(if cfg!(windows) { "sdkmanager.bat" } else { "sdkmanager" }),
                root.join("cmdline-tools").join("bin").join(if cfg!(windows) { "sdkmanager.bat" } else { "sdkmanager" }),
                root.join("tools").join("bin").join(if cfg!(windows) { "sdkmanager.bat" } else { "sdkmanager" }),
            ];
            for cand in &candidates {
                if cand.exists() {
                    return Some(cand.clone());
                }
            }
        }
        None
    }

    /// Discovers system images in SDK root
    pub fn list_system_images(sdk_root: &Path) -> Vec<String> {
        let mut images = Vec::new();
        let sys_images_dir = sdk_root.join("system-images");
        if sys_images_dir.exists() {
            if let Ok(entries) = fs::read_dir(&sys_images_dir) {
                for entry in entries.flatten() {
                    let api_dir = entry.path();
                    if api_dir.is_dir() {
                        let api_name = entry.file_name().to_string_lossy().to_string();
                        if let Ok(tag_entries) = fs::read_dir(&api_dir) {
                            for tag_entry in tag_entries.flatten() {
                                let tag_dir = tag_entry.path();
                                if tag_dir.is_dir() {
                                    let tag_name = tag_entry.file_name().to_string_lossy().to_string();
                                    if let Ok(abi_entries) = fs::read_dir(&tag_dir) {
                                        for abi_entry in abi_entries.flatten() {
                                            if abi_entry.path().is_dir() {
                                                let abi_name = abi_entry.file_name().to_string_lossy().to_string();
                                                images.push(format!("system-images;{};{};{}", api_name, tag_name, abi_name));
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        images
    }

    /// Full environment inspection
    pub fn inspect_environment() -> EmulatorEnvironment {
        let sdk_root = Self::find_sdk_root();
        let emulator_path = Self::find_emulator(sdk_root.as_deref());
        let avdmanager_path = Self::find_avdmanager(sdk_root.as_deref());
        let sdkmanager_path = Self::find_sdkmanager(sdk_root.as_deref());
        let adb_path = AdbClient::find_adb().ok();

        let mut hardware_accel_available = false;
        let mut hardware_accel_details = "Donanım hızlandırma denetlenemedi.".to_string();

        if let Some(ref emu_p) = emulator_path {
            let mut cmd = Command::new(emu_p);
            cmd.arg("-accel-check");
            #[cfg(target_os = "windows")]
            cmd.creation_flags(CREATE_NO_WINDOW);

            if let Ok(output) = cmd.output() {
                let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
                let combined = format!("{}\n{}", stdout, stderr).trim().to_string();

                if combined.contains("accel: 0") || combined.contains("WHPX") || combined.contains("usable") || combined.contains("HAXM") {
                    hardware_accel_available = true;
                }
                hardware_accel_details = if !combined.is_empty() { combined } else { "Hazır".to_string() };
            }
        }

        let installed_system_images = sdk_root
            .as_ref()
            .map(|r| Self::list_system_images(r))
            .unwrap_or_default();

        let is_available = emulator_path.is_some() && adb_path.is_some();

        EmulatorEnvironment {
            is_available,
            sdk_root: sdk_root.map(|p| p.to_string_lossy().to_string()),
            emulator_path: emulator_path.map(|p| p.to_string_lossy().to_string()),
            avdmanager_path: avdmanager_path.map(|p| p.to_string_lossy().to_string()),
            sdkmanager_path: sdkmanager_path.map(|p| p.to_string_lossy().to_string()),
            adb_path: adb_path.map(|p| p.to_string_lossy().to_string()),
            hardware_accel_available,
            hardware_accel_details,
            installed_system_images,
        }
    }

    /// Lists all existing AVDs and maps running emulators
    pub fn list_avds(client: Option<&AdbClient>) -> Vec<AvdInfo> {
        let mut avd_list = Vec::new();
        let env = Self::inspect_environment();
        let emulator_bin = match env.emulator_path {
            Some(p) => p,
            None => return avd_list,
        };

        // 1. Get raw avd names from emulator -list-avds
        let mut cmd = Command::new(&emulator_bin);
        cmd.arg("-list-avds");
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let output = match cmd.output() {
            Ok(o) => String::from_utf8_lossy(&o.stdout).trim().to_string(),
            Err(_) => return avd_list,
        };

        let avd_names: Vec<&str> = output
            .lines()
            .map(|l| l.trim())
            .filter(|l| !l.is_empty())
            .collect();

        // 2. Discover running emulator instances via ADB
        let mut running_avd_map: HashMap<String, String> = HashMap::new(); // avd_name -> device_id
        if let Some(adb) = client {
            if let Ok(dev_out) = adb.execute(&["devices"]) {
                for line in dev_out.lines().skip(1) {
                    let parts: Vec<&str> = line.split_whitespace().collect();
                    if parts.len() >= 2 && parts[0].starts_with("emulator-") && parts[1] == "device" {
                        let dev_id = parts[0];
                        let mut avd_n = String::new();
                        if let Ok(name_out) = adb.execute_for_device(dev_id, &["emu", "avd", "name"]) {
                            let line = name_out.lines().next().unwrap_or("").trim();
                            if !line.is_empty() && line != "KO" {
                                avd_n = line.to_string();
                            }
                        }
                        if avd_n.is_empty() {
                            if let Ok(prop_out) = adb.execute_for_device(dev_id, &["shell", "getprop", "ro.boot.qemu.avd_name"]) {
                                let line = prop_out.trim();
                                if !line.is_empty() {
                                    avd_n = line.to_string();
                                }
                            }
                        }
                        if !avd_n.is_empty() {
                            running_avd_map.insert(avd_n, dev_id.to_string());
                        }
                    }
                }
            }
        }

        // 3. Inspect AVD configuration from ~/.android/avd/<name>.avd/config.ini
        let home_dir = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
        let avd_base_dir = home_dir.join(".android").join("avd");

        for name in avd_names {
            let mut info = AvdInfo {
                name: name.to_string(),
                display_name: name.to_string(),
                api_level: None,
                target: None,
                abi: None,
                skin: None,
                device_name: None,
                screen_width: None,
                screen_height: None,
                density: None,
                is_running: false,
                running_device_id: None,
                config_path: None,
            };

            // Check if running
            if let Some(dev_id) = running_avd_map.get(name) {
                info.is_running = true;
                info.running_device_id = Some(dev_id.clone());
            }

            // Check config.ini
            let config_ini_path = avd_base_dir.join(format!("{}.avd", name)).join("config.ini");
            if config_ini_path.exists() {
                info.config_path = Some(config_ini_path.to_string_lossy().to_string());
                if let Ok(content) = fs::read_to_string(&config_ini_path) {
                    for line in content.lines() {
                        let line = line.trim();
                        if let Some((k, v)) = line.split_once('=') {
                            let key = k.trim();
                            let val = v.trim();
                            match key {
                                "avd.ini.displayname" => info.display_name = val.to_string(),
                                "hw.device.name" => info.device_name = Some(val.to_string()),
                                "abi.type" => info.abi = Some(val.to_string()),
                                "skin.name" => info.skin = Some(val.to_string()),
                                "hw.lcd.width" => info.screen_width = val.parse().ok(),
                                "hw.lcd.height" => info.screen_height = val.parse().ok(),
                                "hw.lcd.density" => info.density = val.parse().ok(),
                                "image.sysdir.1" => {
                                    info.target = Some(val.to_string());
                                    // Parse android-30 / API
                                    if let Some(idx) = val.find("android-") {
                                        let sub = &val[idx + 8..];
                                        if let Some(slash_idx) = sub.find('/') {
                                            info.api_level = sub[..slash_idx].parse().ok();
                                        }
                                    }
                                }
                                "target" => {
                                    if info.target.is_none() {
                                        info.target = Some(val.to_string());
                                        if let Some(sub) = val.strip_prefix("android-") {
                                            info.api_level = sub.parse().ok();
                                        }
                                    }
                                }
                                _ => {}
                            }
                        }
                    }
                }
            }

            avd_list.push(info);
        }

        avd_list
    }

    /// Starts an AVD asynchronously.
    pub fn start_emulator(avd_name: &str, headless: bool, gpu: Option<String>) -> Result<String, String> {
        let env = Self::inspect_environment();
        let emulator_bin = env
            .emulator_path
            .ok_or_else(|| "Android Emulator binary bulunamadı.".to_string())?;

        let mut cmd = Command::new(&emulator_bin);
        cmd.arg("-avd").arg(avd_name);
        cmd.arg("-no-audio");

        if headless {
            cmd.arg("-no-window");
        }

        if let Some(gpu_mode) = gpu {
            cmd.arg("-gpu").arg(gpu_mode);
        } else {
            cmd.arg("-gpu").arg("swiftshader_indirect");
        }

        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        match cmd.spawn() {
            Ok(child) => Ok(format!(
                "Emülatör '{}' başlatıldı (PID: {}). Boot süreci arka planda devam ediyor.",
                avd_name,
                child.id()
            )),
            Err(e) => Err(format!("Emülatör başlatılamadı: {}", e)),
        }
    }

    /// Stops a running emulator via adb emu kill
    pub fn stop_emulator(client: &AdbClient, device_id: &str) -> Result<String, String> {
        let res = client.execute_for_device(device_id, &["emu", "kill"])?;
        Ok(format!("Cihaz '{}' emülatör kapatma sinyali gönderildi: {}", device_id, res))
    }

    /// Retrieves live boot status of an emulator
    pub fn get_boot_status(client: &AdbClient, device_id: &str) -> Result<EmulatorBootStatus, String> {
        let dev_out = client.execute(&["devices"]).unwrap_or_default();
        let is_connected = dev_out.lines().any(|l| {
            let parts: Vec<&str> = l.split_whitespace().collect();
            parts.len() >= 2 && parts[0] == device_id && parts[1] == "device"
        });

        if !is_connected {
            return Ok(EmulatorBootStatus {
                device_id: device_id.to_string(),
                is_connected: false,
                is_boot_completed: false,
                boot_anim_stopped: false,
                state: "offline".to_string(),
                avd_name: None,
            });
        }

        let boot_prop = client
            .execute_for_device(device_id, &["shell", "getprop", "sys.boot_completed"])
            .unwrap_or_default()
            .trim()
            .to_string();
        let is_boot_completed = boot_prop == "1";

        let anim_prop = client
            .execute_for_device(device_id, &["shell", "getprop", "init.svc.bootanim"])
            .unwrap_or_default()
            .trim()
            .to_string();
        let boot_anim_stopped = anim_prop == "stopped";

        let avd_name = client
            .execute_for_device(device_id, &["emu", "avd", "name"])
            .ok()
            .and_then(|out| out.lines().next().map(|l| l.trim().to_string()));

        let state = if is_boot_completed && boot_anim_stopped {
            "ready".to_string()
        } else if is_connected {
            "booting".to_string()
        } else {
            "offline".to_string()
        };

        Ok(EmulatorBootStatus {
            device_id: device_id.to_string(),
            is_connected,
            is_boot_completed,
            boot_anim_stopped,
            state,
            avd_name,
        })
    }

    /// Creates an AVD with avdmanager
    pub fn create_avd(request: CreateAvdRequest) -> Result<String, String> {
        let env = Self::inspect_environment();
        let avdmanager_bin = env
            .avdmanager_path
            .ok_or_else(|| "avdmanager aracı bulunamadı.".to_string())?;

        let mut cmd = Command::new(&avdmanager_bin);
        cmd.arg("create")
            .arg("avd")
            .arg("-n")
            .arg(&request.name)
            .arg("-k")
            .arg(&request.system_image)
            .arg("--force");

        if let Some(preset) = request.device_preset {
            if !preset.trim().is_empty() {
                cmd.arg("-d").arg(preset);
            }
        }

        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        match cmd.output() {
            Ok(output) => {
                let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

                if output.status.success() {
                    Ok(format!("AVD '{}' başarıyla oluşturuldu.", request.name))
                } else {
                    Err(format!("AVD oluşturulamadı: {}\n{}", stdout, stderr))
                }
            }
            Err(e) => Err(format!("avdmanager çalıştırılamadı: {}", e)),
        }
    }

    /// Finds aapt binary in build-tools
    pub fn find_aapt(sdk_root: Option<&Path>) -> Option<PathBuf> {
        if let Some(root) = sdk_root {
            let build_tools_dir = root.join("build-tools");
            if build_tools_dir.exists() {
                if let Ok(entries) = fs::read_dir(&build_tools_dir) {
                    let mut version_dirs: Vec<PathBuf> = entries
                        .flatten()
                        .map(|e| e.path())
                        .filter(|p| p.is_dir())
                        .collect();
                    version_dirs.sort_by(|a, b| b.cmp(a)); // latest version first
                    for v_dir in version_dirs {
                        let aapt_path = v_dir.join(if cfg!(windows) { "aapt.exe" } else { "aapt" });
                        if aapt_path.exists() {
                            return Some(aapt_path);
                        }
                    }
                }
            }
        }
        if let Ok(out) = Command::new("aapt").arg("version").output() {
            if out.status.success() {
                return Some(PathBuf::from("aapt"));
            }
        }
        None
    }

    /// Inspects an APK file: reads package name, version, min SDK, and computes SHA-256
    pub fn inspect_apk(file_path: &str) -> Result<ApkMetadata, String> {
        let p = Path::new(file_path);
        if !p.exists() {
            return Err(format!("APK dosyası bulunamadı: {}", file_path));
        }

        let file_name = p
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "unknown.apk".to_string());

        let metadata = fs::metadata(p).map_err(|e| format!("Dosya bilgisi okunamadı: {}", e))?;
        let file_size_bytes = metadata.len();
        let file_size_mb = (file_size_bytes as f64) / (1024.0 * 1024.0);
        let file_size_formatted = if file_size_mb >= 1.0 {
            format!("{:.2} MB", file_size_mb)
        } else {
            format!("{:.1} KB", (file_size_bytes as f64) / 1024.0)
        };

        // Calculate SHA-256 via certutil
        let sha256_hash = {
            let mut cmd = Command::new("certutil");
            cmd.args(["-hashfile", file_path, "SHA256"]);
            #[cfg(target_os = "windows")]
            cmd.creation_flags(CREATE_NO_WINDOW);

            if let Ok(out) = cmd.output() {
                let text = String::from_utf8_lossy(&out.stdout);
                let lines: Vec<&str> = text.lines().map(|l| l.trim()).filter(|l| !l.is_empty()).collect();
                if lines.len() >= 2 {
                    lines[1].to_lowercase()
                } else {
                    "N/A".to_string()
                }
            } else {
                "N/A".to_string()
            }
        };

        // Extract metadata via aapt
        let sdk_root = Self::find_sdk_root();
        let aapt_bin = Self::find_aapt(sdk_root.as_deref());

        let mut package_name = String::new();
        let mut version_name = String::new();
        let mut version_code = String::new();
        let mut min_sdk: Option<u32> = None;
        let mut target_sdk: Option<u32> = None;
        let mut application_label: Option<String> = None;

        if let Some(aapt) = aapt_bin {
            let mut cmd = Command::new(aapt);
            cmd.args(["dump", "badging", file_path]);
            #[cfg(target_os = "windows")]
            cmd.creation_flags(CREATE_NO_WINDOW);

            if let Ok(out) = cmd.output() {
                let output_str = String::from_utf8_lossy(&out.stdout);
                for line in output_str.lines() {
                    let trimmed = line.trim();
                    if trimmed.starts_with("package:") {
                        if let Some(name_idx) = trimmed.find("name='") {
                            let sub = &trimmed[name_idx + 6..];
                            if let Some(end) = sub.find('\'') {
                                package_name = sub[..end].to_string();
                            }
                        }
                        if let Some(vc_idx) = trimmed.find("versionCode='") {
                            let sub = &trimmed[vc_idx + 13..];
                            if let Some(end) = sub.find('\'') {
                                version_code = sub[..end].to_string();
                            }
                        }
                        if let Some(vn_idx) = trimmed.find("versionName='") {
                            let sub = &trimmed[vn_idx + 13..];
                            if let Some(end) = sub.find('\'') {
                                version_name = sub[..end].to_string();
                            }
                        }
                    } else if trimmed.starts_with("sdkVersion:") {
                        let val = trimmed.trim_start_matches("sdkVersion:").trim().trim_matches('\'');
                        min_sdk = val.parse().ok();
                    } else if trimmed.starts_with("targetSdkVersion:") {
                        let val = trimmed.trim_start_matches("targetSdkVersion:").trim().trim_matches('\'');
                        target_sdk = val.parse().ok();
                    } else if trimmed.starts_with("application-label:") || trimmed.starts_with("application: label=") {
                        if let Some(idx) = trimmed.find('\'') {
                            let sub = &trimmed[idx + 1..];
                            if let Some(end) = sub.find('\'') {
                                application_label = Some(sub[..end].to_string());
                            }
                        }
                    }
                }
            }
        }

        if package_name.is_empty() {
            package_name = file_name.strip_suffix(".apk").unwrap_or(&file_name).to_string();
        }

        Ok(ApkMetadata {
            file_path: file_path.to_string(),
            file_name,
            file_size_bytes,
            file_size_formatted,
            sha256_hash,
            package_name,
            version_name: if version_name.is_empty() { "1.0.0".to_string() } else { version_name },
            version_code: if version_code.is_empty() { "1".to_string() } else { version_code },
            min_sdk,
            target_sdk,
            application_label,
        })
    }

    /// Installs APK to selected device/emulator with rich diagnostic error mapping
    pub fn install_apk_to_device(client: &AdbClient, device_id: &str, file_path: &str) -> Result<ApkInstallResult, String> {
        let p = Path::new(file_path);
        if !p.exists() {
            return Err(format!("Yüklenecek APK bulunamadı: {}", file_path));
        }

        let output = client
            .execute_for_device(device_id, &["install", "-r", "-d", file_path])
            .unwrap_or_else(|e| format!("ADB Komut Hatası: {}", e));

        let success = output.contains("Success");
        let clean_output = output.trim().to_string();

        let message = if success {
            format!("APK başarıyla '{}' cihazına yüklendi.", device_id)
        } else if clean_output.contains("INSTALL_FAILED_INSUFFICIENT_STORAGE") {
            "Yetersiz Depolama: Emülatörde yeterli disk alanı bulunamadı. Lütfen sanal disk alanını artırın.".to_string()
        } else if clean_output.contains("INSTALL_FAILED_NO_MATCHING_ABIS") {
            "Mimari Uyumsuzluğu: APK işlemci mimarisi (ARM) ile emülatör mimarisi (x86/x86_64) uyuşmuyor.".to_string()
        } else if clean_output.contains("INSTALL_FAILED_UPDATE_INCOMPATIBLE") {
            "İmza Uyuşmazlığı: Cihazda kurulu mevcut sürüm ile yeni APK'nın imza sertifikaları uyuşmuyor. Lütfen önce mevcut uygulamayı kaldırın.".to_string()
        } else if clean_output.contains("INSTALL_FAILED_VERSION_DOWNGRADE") {
            "Sürüm Düşürme Engeli: Cihazda daha yüksek bir sürüm kurulu. Uygulamayı kaldırıp tekrar deneyin.".to_string()
        } else if clean_output.contains("INSTALL_FAILED_OLDER_SDK") {
            "SDK Uyumsuzluğu: APK'nın gerektirdiği minimum Android sürümü bu cihazın API seviyesinden yüksek.".to_string()
        } else if clean_output.contains("INSTALL_PARSE_FAILED") {
            "Ayrıştırma Hatası: APK dosyası bozuk veya geçersiz bir paket.".to_string()
        } else {
            format!("APK kurulumu tamamlanamadı: {}", clean_output)
        };

        Ok(ApkInstallResult {
            success,
            device_id: device_id.to_string(),
            package_name: None,
            message,
            raw_output: Some(clean_output),
        })
    }

    /// Creates an AVD configured to match catalog device dimensions and density
    pub fn create_profile_avd(request: CreateProfileAvdRequest) -> Result<String, String> {
        let env = Self::inspect_environment();
        let avdmanager_bin = env
            .avdmanager_path
            .ok_or_else(|| "avdmanager aracı bulunamadı.".to_string())?;

        let mut cmd = Command::new(&avdmanager_bin);
        cmd.arg("create")
            .arg("avd")
            .arg("-n")
            .arg(&request.name)
            .arg("-k")
            .arg(&request.system_image)
            .arg("--force");

        if let Some(ref preset) = request.device_preset {
            if !preset.trim().is_empty() {
                cmd.arg("-d").arg(preset);
            }
        }

        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let output = cmd.output().map_err(|e| format!("avdmanager çalıştırılamadı: {}", e))?;
        if !output.status.success() {
            let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(format!("AVD oluşturulamadı: {}\n{}", stdout, stderr));
        }

        // Customize config.ini if width, height, density or display_name are specified
        let home_dir = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
        let config_path = home_dir.join(".android").join("avd").join(format!("{}.avd", request.name)).join("config.ini");

        if config_path.exists() {
            if let Ok(mut content) = fs::read_to_string(&config_path) {
                if let Some(w) = request.width {
                    if content.contains("hw.lcd.width") {
                        // replace existing
                        let lines: Vec<String> = content.lines().map(|l| {
                            if l.starts_with("hw.lcd.width") { format!("hw.lcd.width={}", w) } else { l.to_string() }
                        }).collect();
                        content = lines.join("\n");
                    } else {
                        content.push_str(&format!("\nhw.lcd.width={}", w));
                    }
                }
                if let Some(h) = request.height {
                    if content.contains("hw.lcd.height") {
                        let lines: Vec<String> = content.lines().map(|l| {
                            if l.starts_with("hw.lcd.height") { format!("hw.lcd.height={}", h) } else { l.to_string() }
                        }).collect();
                        content = lines.join("\n");
                    } else {
                        content.push_str(&format!("\nhw.lcd.height={}", h));
                    }
                }
                if let Some(d) = request.density {
                    if content.contains("hw.lcd.density") {
                        let lines: Vec<String> = content.lines().map(|l| {
                            if l.starts_with("hw.lcd.density") { format!("hw.lcd.density={}", d) } else { l.to_string() }
                        }).collect();
                        content = lines.join("\n");
                    } else {
                        content.push_str(&format!("\nhw.lcd.density={}", d));
                    }
                }
                if let Some(ref disp) = request.display_name {
                    content.push_str(&format!("\navd.ini.displayname={}", disp));
                }

                // If foldable device, configure genuine hinge sensor definitions
                if request.name.to_lowercase().contains("fold")
                    || request.device_preset.as_deref().unwrap_or("").contains("Fold")
                {
                    if !content.contains("hw.sensor.hinge") {
                        content.push_str("\nhw.sensor.hinge=yes\nhw.sensor.hinge.count=1\nhw.sensor.hinge.type=1\nhw.sensor.hinge.sub_type=1\nhw.sensor.hinge.ranges=0-180\nhw.sensor.hinge.defaults=180\nhw.sensor.hinge_angles_posture_definitions=0-30, 30-150, 150-180\nhw.sensor.posture_list=1, 2, 3\nhw.sensor.hinge.fold_to_displayRegion.0.1_at_posture=1\n");
                    }
                }

                let _ = fs::write(&config_path, content);
            }
        }

        Ok(format!("'{}' AVD profili başarıyla oluşturuldu ve donanım ekran parametreleri uygulandı.", request.name))
    }

    /// Changes the hardware foldable posture (unfolded, folded, half_folded)
    pub fn set_emulator_posture(client: &AdbClient, device_id: &str, posture: &str) -> Result<String, String> {
        let (angle, state_id) = match posture {
            "folded" => ("0", "0"),
            "half_folded" => ("90", "1"),
            "unfolded" | "standard" => ("180", "2"),
            _ => ("180", "2"),
        };

        // 1. Send ADB emu sensor command
        let _ = client.execute_for_device(device_id, &["emu", "sensor", "set", "hinge", angle]);

        // 2. Also send Android shell device_state command
        let _ = client.execute_for_device(device_id, &["shell", "cmd", "device_state", "state", state_id]);

        // 3. Inspect active display size to report
        let size_out = client.execute_for_device(device_id, &["shell", "wm", "size"]).unwrap_or_default();

        Ok(format!(
            "Cihaz pozisyonu '{}' (Açı: {}°, State: {}) olarak uygulandı. Aktif Ekran: {}",
            posture,
            angle,
            state_id,
            size_out.trim()
        ))
    }
}
