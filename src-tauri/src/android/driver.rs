use super::adb::AdbClient;
use super::models::{AdbStatus, ConnectionType, Device, DeviceActionResult, DeviceStatus, ScreenCaptureResult, ScreenRecordStatus};
use base64::Engine;
use chrono::Local;
use regex::Regex;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex;

#[derive(Debug)]
struct ActiveRecording {
    #[allow(dead_code)]
    pub device_id: String,
    pub remote_path: String,
    pub start_time: u64,
    pub process: Option<tokio::process::Child>,
}

#[derive(Clone)]
pub struct AndroidDriver {
    client: Arc<Mutex<Option<AdbClient>>>,
    recordings: Arc<Mutex<HashMap<String, ActiveRecording>>>,
    evidence_dir: PathBuf,
}

impl AndroidDriver {
    pub fn new() -> Self {
        let client = match AdbClient::new() {
            Ok(c) => Some(c),
            Err(e) => {
                eprintln!("[AndroidDriver] ADB başlatılamadı: {}", e);
                None
            }
        };

        let evidence_dir = Self::resolve_evidence_dir();
        if let Err(e) = fs::create_dir_all(&evidence_dir) {
            eprintln!("[AndroidDriver] Evidence dizini oluşturulamadı: {}", e);
        }

        Self {
            client: Arc::new(Mutex::new(client)),
            recordings: Arc::new(Mutex::new(HashMap::new())),
            evidence_dir,
        }
    }

    fn resolve_evidence_dir() -> PathBuf {
        // 1. Check custom environment variable
        if let Ok(custom_dir) = std::env::var("AI_TEST_EVIDENCE_DIR") {
            let p = PathBuf::from(custom_dir);
            if p.exists() || std::fs::create_dir_all(&p).is_ok() {
                return p;
            }
        }

        // 2. Check current working directory 'evidence'
        if let Ok(cur_dir) = std::env::current_dir() {
            let p = cur_dir.join("evidence");
            if p.exists() || std::fs::create_dir_all(&p).is_ok() {
                return p;
            }
        }

        // 3. Check executable directory 'evidence' (e.g. when launched via shortcut)
        if let Ok(exe_path) = std::env::current_exe() {
            if let Some(parent) = exe_path.parent() {
                let p = parent.join("evidence");
                if p.exists() || std::fs::create_dir_all(&p).is_ok() {
                    return p;
                }
            }
        }

        // 4. Local AppData fallback
        if let Some(mut data_dir) = dirs::data_local_dir() {
            data_dir.push("AI-Mobile-E2E");
            data_dir.push("evidence");
            let _ = std::fs::create_dir_all(&data_dir);
            data_dir
        } else {
            PathBuf::from("evidence")
        }
    }

    pub fn get_evidence_dir(&self) -> PathBuf {
        self.evidence_dir.clone()
    }

    async fn get_client(&self) -> Result<AdbClient, String> {
        let mut guard = self.client.lock().await;
        if let Some(client) = guard.as_ref() {
            return Ok(client.clone());
        }

        match AdbClient::new() {
            Ok(client) => {
                *guard = Some(client.clone());
                Ok(client)
            }
            Err(err) => Err(err),
        }
    }

    /// ADB durumunu ve sürümünü kontrol eder.
    pub async fn check_adb(&self) -> AdbStatus {
        match self.get_client().await {
            Ok(client) => match client.get_version() {
                Ok(version_output) => {
                    let first_line = version_output.lines().next().unwrap_or("Android Debug Bridge");
                    AdbStatus {
                        available: true,
                        version: Some(first_line.to_string()),
                        adb_path: Some(client.adb_path_str()),
                        error_message: None,
                    }
                }
                Err(e) => AdbStatus {
                    available: false,
                    version: None,
                    adb_path: Some(client.adb_path_str()),
                    error_message: Some(format!("ADB komut hatası: {}", e)),
                },
            },
            Err(e) => AdbStatus {
                available: false,
                version: None,
                adb_path: None,
                error_message: Some(e),
            },
        }
    }

    /// Bağlı tüm Android cihazlarını `adb devices -l` ile listeler.
    pub async fn list_devices(&self) -> Result<Vec<Device>, String> {
        let client = self.get_client().await?;
        let output = client.execute(&["devices", "-l"])?;

        let mut devices = Vec::new();
        let lines: Vec<&str> = output.lines().collect();

        // Regex for adb devices -l output
        // Example lines:
        // emulator-5554          device product:sdk_gphone64_x86_64 model:Pixel_8 device:emu64x transport_id:1
        // R58N123456            device usb:1-1 product:a52sxq model:SM_A528B device:a52s transport_id:2
        // 192.168.1.50:5555     device product:model model:Phone device:phone transport_id:3
        // 123456               unauthorized usb:1-1
        let model_regex = Regex::new(r"model:([^\s]+)").unwrap();
        let product_regex = Regex::new(r"product:([^\s]+)").unwrap();
        let device_regex = Regex::new(r"device:([^\s]+)").unwrap();

        for line in lines.iter().skip(1) {
            let line = line.trim();
            if line.is_empty() || line.starts_with('*') {
                continue;
            }

            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() < 2 {
                continue;
            }

            let id = parts[0].to_string();
            let status_str = parts[1].to_lowercase();

            let status = match status_str.as_str() {
                "device" => DeviceStatus::Connected,
                "unauthorized" => DeviceStatus::Unauthorized,
                "offline" => DeviceStatus::Offline,
                "bootloader" => DeviceStatus::Bootloader,
                _ => DeviceStatus::Unknown,
            };

            let connection_type = if id.starts_with("emulator-") || line.contains("emu64") {
                ConnectionType::Emulator
            } else if id.contains(':') && id.split(':').next().unwrap_or("").contains('.') {
                ConnectionType::Network
            } else {
                ConnectionType::Usb
            };

            let model = model_regex
                .captures(line)
                .map(|c| c[1].replace('_', " "))
                .unwrap_or_else(|| id.clone());

            let product = product_regex.captures(line).map(|c| c[1].to_string());
            let device_name = device_regex.captures(line).map(|c| c[1].to_string());

            let mut android_version = "Unknown".to_string();
            let mut sdk_version = None;
            let mut screen_width = 1080;
            let mut screen_height = 2400;

            // If device is connected, fetch properties and display size
            if status == DeviceStatus::Connected {
                if let Ok(ver) = client.execute_for_device(&id, &["shell", "getprop", "ro.build.version.release"]) {
                    if !ver.is_empty() {
                        android_version = format!("Android {}", ver.trim());
                    }
                }
                if let Ok(sdk) = client.execute_for_device(&id, &["shell", "getprop", "ro.build.version.sdk"]) {
                    if !sdk.is_empty() {
                        sdk_version = Some(sdk.trim().to_string());
                    }
                }
                if let Ok((w, h)) = self.get_device_screen_size_internal(&client, &id) {
                    if w > 0 && h > 0 {
                        screen_width = w;
                        screen_height = h;
                    }
                }
            }

            let name = if model.is_empty() || model == id {
                id.clone()
            } else {
                model.clone()
            };

            devices.push(Device {
                id,
                name,
                model,
                product,
                device: device_name,
                android_version,
                sdk_version,
                connection_type,
                status,
                screen_width,
                screen_height,
            });
        }

        Ok(devices)
    }

    fn get_device_screen_size_internal(&self, client: &AdbClient, device_id: &str) -> Result<(u32, u32), String> {
        let output = client.execute_for_device(device_id, &["shell", "wm", "size"])?;
        // Output format: "Physical size: 1080x2400" or "Override size: 1080x2400"
        let re = Regex::new(r"(\d+)x(\d+)").unwrap();
        if let Some(cap) = re.captures_iter(&output).last() {
            let w: u32 = cap[1].parse().unwrap_or(1080);
            let h: u32 = cap[2].parse().unwrap_or(2400);
            return Ok((w, h));
        }
        Ok((1080, 2400))
    }

    pub async fn get_device_screen_size(&self, device_id: &str) -> Result<(u32, u32), String> {
        let client = self.get_client().await?;
        self.get_device_screen_size_internal(&client, device_id)
    }

    /// Cihazdan canlı ekran yakalar ve PNG Base64 olarak döner.
    pub async fn capture_screen(&self, device_id: &str) -> Result<ScreenCaptureResult, String> {
        let client = self.get_client().await?;
        let bytes = client.execute_raw_bytes(device_id, &["exec-out", "screencap", "-p"])?;

        if bytes.is_empty() {
            return Err("Ekran yakalanamadı: boş çıktı alındı.".to_string());
        }

        // Validate PNG header
        if bytes.len() < 8 || &bytes[0..8] != &[137, 80, 78, 71, 13, 10, 26, 10] {
            return Err("Geçersiz PNG formatı alındı.".to_string());
        }

        let mut width = 1080;
        let mut height = 2400;

        // Parse PNG IHDR chunk if available
        if bytes.len() >= 24 {
            width = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
            height = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        }

        let base64_str = base64::engine::general_purpose::STANDARD.encode(&bytes);
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;

        Ok(ScreenCaptureResult {
            device_id: device_id.to_string(),
            image_base64: format!("data:image/png;base64,{}", base64_str),
            width,
            height,
            timestamp,
        })
    }

    /// Ekran görüntüsü yakalar ve `application-data/evidence` klasörüne kaydeder.
    pub async fn save_screenshot(&self, device_id: &str) -> Result<DeviceActionResult, String> {
        self.save_screenshot_to(device_id, None).await
    }

    pub async fn save_screenshot_to(&self, device_id: &str, custom_path: Option<&str>) -> Result<DeviceActionResult, String> {
        let client = self.get_client().await?;
        let bytes = client.execute_raw_bytes(device_id, &["exec-out", "screencap", "-p"])?;

        if bytes.is_empty() {
            return Err("Ekran görüntüsü kaydedilemedi: boş veri alındı.".to_string());
        }

        let target_path = if let Some(p) = custom_path {
            let pb = PathBuf::from(p);
            if let Some(parent) = pb.parent() {
                let _ = fs::create_dir_all(parent);
            }
            pb
        } else {
            let now = Local::now();
            let filename = format!("screenshot_{}_{}.png", device_id.replace(':', "_"), now.format("%Y%m%d_%H%M%S_%3f"));
            self.evidence_dir.join(&filename)
        };

        fs::write(&target_path, &bytes).map_err(|e| format!("Ekran görüntüsü dosyaya yazılamadı: {}", e))?;

        let path_str = target_path.to_string_lossy().to_string();

        Ok(DeviceActionResult {
            success: true,
            action: "SCREENSHOT".to_string(),
            message: format!("Ekran görüntüsü kaydedildi: {}", path_str),
            command: Some("screencap -p".to_string()),
            evidence_path: Some(path_str),
        })
    }

    /// Dokunma (Tap) işlemi gerçekleştirir.
    pub async fn tap(&self, device_id: &str, x: u32, y: u32) -> Result<DeviceActionResult, String> {
        let client = self.get_client().await?;
        let x_str = x.to_string();
        let y_str = y.to_string();

        client.execute_for_device(device_id, &["shell", "input", "tap", &x_str, &y_str])?;

        Ok(DeviceActionResult {
            success: true,
            action: "TAP".to_string(),
            message: format!("Tap -> x:{} y:{}", x, y),
            command: Some(format!("input tap {} {}", x, y)),
            evidence_path: None,
        })
    }

    /// Kaydırma (Swipe) işlemi gerçekleştirir.
    pub async fn swipe(
        &self,
        device_id: &str,
        x1: u32,
        y1: u32,
        x2: u32,
        y2: u32,
        duration_ms: Option<u32>,
    ) -> Result<DeviceActionResult, String> {
        let client = self.get_client().await?;
        let x1_str = x1.to_string();
        let y1_str = y1.to_string();
        let x2_str = x2.to_string();
        let y2_str = y2.to_string();
        let duration = duration_ms.unwrap_or(300).to_string();

        client.execute_for_device(
            device_id,
            &["shell", "input", "swipe", &x1_str, &y1_str, &x2_str, &y2_str, &duration],
        )?;

        let direction = if y2 < y1 && (y1 - y2) > (x1.abs_diff(x2)) {
            "UP"
        } else if y2 > y1 && (y2 - y1) > (x1.abs_diff(x2)) {
            "DOWN"
        } else if x2 < x1 {
            "LEFT"
        } else {
            "RIGHT"
        };

        Ok(DeviceActionResult {
            success: true,
            action: "SWIPE".to_string(),
            message: format!("Swipe -> {} ({},{} -> {},{})", direction, x1, y1, x2, y2),
            command: Some(format!("input swipe {} {} {} {} {}", x1, y1, x2, y2, duration)),
            evidence_path: None,
        })
    }

    /// Metin girişi yapar. Özel karakterleri kaçış karakterleri ile destekler.
    pub async fn input_text(&self, device_id: &str, text: &str) -> Result<DeviceActionResult, String> {
        let client = self.get_client().await?;
        
        // Android adb input text requires escaping spaces and special chars or base64 input
        let escaped_text = text
            .replace(' ', "%s")
            .replace('&', "\\&")
            .replace('<', "\\<")
            .replace('>', "\\>")
            .replace('(', "\\(")
            .replace(')', "\\)")
            .replace('$', "\\$")
            .replace('"', "\\\"")
            .replace('\'', "\\'");

        client.execute_for_device(device_id, &["shell", "input", "text", &escaped_text])?;

        Ok(DeviceActionResult {
            success: true,
            action: "INPUT_TEXT".to_string(),
            message: format!("Metin girildi ({} karakter)", text.len()),
            command: Some("input text <redacted>".to_string()),
            evidence_path: None,
        })
    }

    /// Odaklanılmış metin giriş alanındaki mevcut karakterleri güvenli şekilde temizler (KEYCODE_MOVE_END + KEYCODE_DEL).
    pub async fn clear_input(&self, device_id: &str, count: Option<u32>) -> Result<DeviceActionResult, String> {
        let client = self.get_client().await?;
        let n = count.unwrap_or(15).clamp(1, 30);
        let mut args: Vec<String> = vec![
            "shell".to_string(),
            "input".to_string(),
            "keyevent".to_string(),
            "123".to_string(), // KEYCODE_MOVE_END
        ];
        for _ in 0..n {
            args.push("67".to_string()); // KEYCODE_DEL
        }
        let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
        client.execute_for_device(device_id, &arg_refs)?;

        Ok(DeviceActionResult {
            success: true,
            action: "CLEAR_INPUT".to_string(),
            message: format!("Giriş alanı temizlendi ({} karakter silindi)", n),
            command: Some(format!("input keyevent 123 + {}x 67", n)),
            evidence_path: None,
        })
    }

    /// Geri (BACK) tuşuna basar.
    pub async fn back(&self, device_id: &str) -> Result<DeviceActionResult, String> {
        let client = self.get_client().await?;
        client.execute_for_device(device_id, &["shell", "input", "keyevent", "4"])?;

        Ok(DeviceActionResult {
            success: true,
            action: "BACK".to_string(),
            message: "Back butonuna basıldı".to_string(),
            command: Some("input keyevent 4".to_string()),
            evidence_path: None,
        })
    }

    /// Klavyenin açık olup olmadığını dumpsys input_method ile kontrol eder.
    pub async fn is_keyboard_open(&self, device_id: &str) -> Result<bool, String> {
        let client = self.get_client().await?;
        let output = client.execute_for_device(device_id, &["shell", "dumpsys", "input_method"])?;
        let is_open = output.contains("mInputShown=true")
            || output.contains("isInputViewShown=true")
            || output.contains("mIsInputViewShown=true")
            || output.contains("mInputShown: true");
        Ok(is_open)
    }

    /// Klavyeyi güvenli şekilde kapatır (açıksa BACK gönderir, kapalıysa hiçbir şey yapmaz, sonrasında kapandığını doğrular).
    pub async fn hide_keyboard(&self, device_id: &str) -> Result<DeviceActionResult, String> {
        let client = self.get_client().await?;
        let is_open = self.is_keyboard_open(device_id).await.unwrap_or(false);
        if is_open {
            client.execute_for_device(device_id, &["shell", "input", "keyevent", "4"])?;
            tokio::time::sleep(tokio::time::Duration::from_millis(300)).await;
            let still_open = self.is_keyboard_open(device_id).await.unwrap_or(false);
            Ok(DeviceActionResult {
                success: !still_open,
                action: "HIDE_KEYBOARD".to_string(),
                message: if !still_open { "Klavye kapatıldı (BACK gönderildi ve dumpsys ile doğrulandı)." } else { "Klavye kapatılamadı." }.to_string(),
                command: Some("dumpsys input_method -> input keyevent 4 -> dumpsys input_method".to_string()),
                evidence_path: None,
            })
        } else {
            Ok(DeviceActionResult {
                success: true,
                action: "HIDE_KEYBOARD".to_string(),
                message: "Klavye zaten kapalı (hiçbir işlem yapılmadı).".to_string(),
                command: Some("dumpsys input_method (mInputShown=false)".to_string()),
                evidence_path: None,
            })
        }
    }

    /// Ana Sayfa (HOME) tuşuna basar.
    pub async fn home(&self, device_id: &str) -> Result<DeviceActionResult, String> {
        let client = self.get_client().await?;
        client.execute_for_device(device_id, &["shell", "input", "keyevent", "3"])?;

        Ok(DeviceActionResult {
            success: true,
            action: "HOME".to_string(),
            message: "Home butonuna basıldı".to_string(),
            command: Some("input keyevent 3".to_string()),
            evidence_path: None,
        })
    }

    /// Ekran kaydını başlatır (`screenrecord`).
    pub async fn start_recording(&self, device_id: &str) -> Result<DeviceActionResult, String> {
        let mut recordings = self.recordings.lock().await;

        if let Some(existing) = recordings.get(device_id) {
            return Ok(DeviceActionResult {
                success: true,
                action: "RECORDING_ALREADY_ACTIVE".to_string(),
                message: format!("Cihazda ekran kaydı zaten aktif: {}", existing.remote_path),
                command: None,
                evidence_path: None,
            });
        }

        let client = self.get_client().await?;
        let now = Local::now();
        let remote_filename = format!("/sdcard/rec_{}_{}.mp4", device_id.replace(':', "_"), now.format("%Y%m%d_%H%M%S"));

        let adb_path = client.adb_path_str();
        let mut cmd = tokio::process::Command::new(adb_path);
        cmd.args(&["-s", device_id, "shell", "screenrecord", "--time-limit", "180", &remote_filename]);

        #[cfg(target_os = "windows")]
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW

        let child = cmd.spawn().map_err(|e| format!("Ekran kaydı işlemi başlatılamadı: {}", e))?;

        let start_time = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();

        recordings.insert(
            device_id.to_string(),
            ActiveRecording {
                device_id: device_id.to_string(),
                remote_path: remote_filename.clone(),
                start_time,
                process: Some(child),
            },
        );

        Ok(DeviceActionResult {
            success: true,
            action: "START_RECORDING".to_string(),
            message: format!("Ekran kaydı başlatıldı ({})", remote_filename),
            command: Some(format!("screenrecord --time-limit 180 {}", remote_filename)),
            evidence_path: None,
        })
    }

    /// Ekran kaydını durdurur, videoyu cihaza indirip evidence dizinine kaydeder.
    pub async fn stop_recording(&self, device_id: &str) -> Result<DeviceActionResult, String> {
        self.stop_recording_to(device_id, None).await
    }

    pub async fn stop_recording_to(&self, device_id: &str, custom_dest: Option<&str>) -> Result<DeviceActionResult, String> {
        let mut recordings = self.recordings.lock().await;
        let mut recording = match recordings.remove(device_id) {
            Some(r) => r,
            None => {
                return Err("Bu cihaz için aktif bir ekran kaydı bulunamadı.".to_string());
            }
        };

        // Terminate screenrecord process gracefully if still alive
        if let Some(mut child) = recording.process.take() {
            let _ = child.kill().await;
        }

        let client = self.get_client().await?;

        // Give screenrecord process a moment to finalize mp4 headers on device
        tokio::time::sleep(tokio::time::Duration::from_millis(1000)).await;

        let now = Local::now();
        let default_filename = format!("video_{}_{}.mp4", device_id.replace(':', "_"), now.format("%Y%m%d_%H%M%S"));

        let local_path = if let Some(dest) = custom_dest {
            let dest_pb = PathBuf::from(dest);
            if dest_pb.extension().is_some() {
                if let Some(parent) = dest_pb.parent() {
                    let _ = fs::create_dir_all(parent);
                }
                dest_pb
            } else {
                let _ = fs::create_dir_all(&dest_pb);
                dest_pb.join(&default_filename)
            }
        } else {
            self.evidence_dir.join(&default_filename)
        };

        // Pull video from device
        let pull_result = client.execute_for_device(
            device_id,
            &["pull", &recording.remote_path, &local_path.to_string_lossy()],
        );

        // Remove remote file
        let _ = client.execute_for_device(device_id, &["shell", "rm", "-f", &recording.remote_path]);

        match pull_result {
            Ok(_) => {
                let path_str = local_path.to_string_lossy().to_string();
                Ok(DeviceActionResult {
                    success: true,
                    action: "STOP_RECORDING".to_string(),
                    message: format!("Ekran kaydı tamamlandı ve kaydedildi: {}", path_str),
                    command: Some(format!("pull {} {}", recording.remote_path, local_path.to_string_lossy())),
                    evidence_path: Some(path_str),
                })
            }
            Err(e) => Err(format!("Ekran kaydı bilgisayara aktarılamadı: {}", e)),
        }
    }

    /// Aktif kayıt durumunu sorgular.
    pub async fn get_recording_status(&self, device_id: &str) -> ScreenRecordStatus {
        let recordings = self.recordings.lock().await;
        if let Some(rec) = recordings.get(device_id) {
            ScreenRecordStatus {
                is_recording: true,
                device_id: Some(device_id.to_string()),
                start_time: Some(rec.start_time),
                remote_path: Some(rec.remote_path.clone()),
            }
        } else {
            ScreenRecordStatus {
                is_recording: false,
                device_id: None,
                start_time: None,
                remote_path: None,
            }
        }
    }

    /// Cihazda kurulu uygulamaların paket adlarını listeler.
    pub async fn list_installed_apps(&self, device_id: &str, third_party_only: bool) -> Result<Vec<super::models::InstalledApp>, String> {
        let client = self.get_client().await?;
        let args = if third_party_only {
            vec!["shell", "pm", "list", "packages", "-3"]
        } else {
            vec!["shell", "pm", "list", "packages"]
        };

        let output = client.execute_for_device(device_id, &args)?;
        let mut apps = Vec::new();

        for line in output.lines() {
            let trimmed = line.trim();
            if let Some(pkg) = trimmed.strip_prefix("package:") {
                let pkg_name = pkg.trim().to_string();
                if !pkg_name.is_empty() {
                    let display_name = pkg_name.split('.').last().map(|s| s.to_string());
                    apps.push(super::models::InstalledApp {
                        package_name: pkg_name,
                        display_name,
                        is_third_party: third_party_only,
                    });
                }
            }
        }

        apps.sort_by(|a, b| a.package_name.cmp(&b.package_name));
        Ok(apps)
    }

    /// Hedef uygulamayı package name üzerinden başlatır ve ön planda olduğunu doğrular.
    pub async fn launch_app(&self, device_id: &str, package_name: &str, stop_first: bool) -> Result<DeviceActionResult, String> {
        let client = self.get_client().await?;

        // 1. Check if package is actually installed on device
        let pm_check = client.execute_for_device(device_id, &["shell", "pm", "path", package_name]);
        let is_installed = match &pm_check {
            Ok(out) => out.contains("package:"),
            Err(_) => false,
        };
        if !is_installed {
            let raw_out = pm_check.unwrap_or_default();
            return Err(format!(
                "Uygulama '{}' cihazda kurulu değil (pm path '{}' çıktısı: '{}')",
                package_name, package_name, raw_out.trim()
            ));
        }

        if stop_first {
            let _ = client.execute_for_device(device_id, &["shell", "am", "force-stop", package_name]);
            tokio::time::sleep(tokio::time::Duration::from_millis(400)).await;
        }

        // 2. Launch via monkey (Primary direct intent launcher)
        let mut launched = false;
        let monkey_res = client.execute_for_device(
            device_id,
            &["shell", "monkey", "-p", package_name, "-c", "android.intent.category.LAUNCHER", "1"],
        );
        if let Ok(out) = &monkey_res {
            if !out.contains("No activities found to run") && !out.contains("** No activities found") {
                launched = true;
            }
        }

        // 3. Fallback: Resolve exact launcher activity to prevent "Şununla aç" / Android Resolver dialogs
        if !launched {
            if let Ok(resolve_out) = client.execute_for_device(
                device_id,
                &["shell", "cmd", "package", "resolve-activity", "--brief", package_name],
            ) {
                for line in resolve_out.lines() {
                    let trimmed = line.trim();
                    if trimmed.contains('/') && !trimmed.starts_with("priority=") && !trimmed.starts_with("match=") {
                        let start_res = client.execute_for_device(
                            device_id,
                            &["shell", "am", "start", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER", "-n", trimmed],
                        );
                        if let Ok(out) = start_res {
                            if !out.contains("Error") && !out.contains("does not exist") {
                                launched = true;
                                break;
                            }
                        }
                    }
                }
            }
        }

        // 4. Fallback: package-based intent start
        if !launched {
            let pkg_start = client.execute_for_device(
                device_id,
                &["shell", "am", "start", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER", "-p", package_name],
            );
            if let Ok(out) = pkg_start {
                if !out.contains("Error") {
                    launched = true;
                }
            }
        }

        // 5. Fallback: default MainActivity
        if !launched {
            let _ = client.execute_for_device(
                device_id,
                &["shell", "am", "start", "-n", &format!("{}/.MainActivity", package_name)],
            );
        }

        // 6. Dumpsys Foreground Verification (Poll up to 3.5s)
        let mut in_foreground = false;
        let mut last_dumpsys = String::new();

        for _ in 0..8 {
            tokio::time::sleep(tokio::time::Duration::from_millis(400)).await;

            if let Ok(dump_out) = client.execute_for_device(device_id, &["shell", "dumpsys", "window"]) {
                for line in dump_out.lines() {
                    if (line.contains("mCurrentFocus") || line.contains("mFocusedApp") || line.contains("topResumedActivity")) && line.contains(package_name) {
                        in_foreground = true;
                        break;
                    }
                }
                last_dumpsys = dump_out
                    .lines()
                    .filter(|l| l.contains("mCurrentFocus") || l.contains("mFocusedApp"))
                    .map(|l| l.trim())
                    .collect::<Vec<&str>>()
                    .join(" | ");

                if in_foreground {
                    break;
                }
            }
        }

        if !in_foreground {
            if let Ok(act_out) = client.execute_for_device(device_id, &["shell", "dumpsys", "activity", "activities"]) {
                if act_out.contains(package_name) {
                    in_foreground = true;
                } else {
                    let top_line = act_out
                        .lines()
                        .find(|l| l.contains("topResumedActivity") || l.contains("mResumedActivity"))
                        .unwrap_or("Bilinmeyen")
                        .trim();
                    if !last_dumpsys.is_empty() {
                        last_dumpsys = format!("{} ; topResumed: {}", last_dumpsys, top_line);
                    } else {
                        last_dumpsys = top_line.to_string();
                    }
                }
            }
        }

        if !in_foreground {
            return Err(format!(
                "Uygulama '{}' başlatılamadı veya ön plana gelemedi. Dumpsys odak bilgisi: {}",
                package_name,
                if last_dumpsys.is_empty() { "Boş/Alınamadı" } else { &last_dumpsys }
            ));
        }

        Ok(DeviceActionResult {
            success: true,
            action: "LAUNCH_APP".to_string(),
            message: format!("'{}' uygulaması başlatıldı ve ön planda doğrulandı", package_name),
            command: Some(format!("monkey -p {} -c android.intent.category.LAUNCHER 1", package_name)),
            evidence_path: None,
        })
    }

    /// Hedef uygulamayı durdurur (force-stop).
    pub async fn stop_app(&self, device_id: &str, package_name: &str) -> Result<DeviceActionResult, String> {
        let client = self.get_client().await?;
        client.execute_for_device(device_id, &["shell", "am", "force-stop", package_name])?;

        Ok(DeviceActionResult {
            success: true,
            action: "STOP_APP".to_string(),
            message: format!("'{}' uygulaması durduruldu", package_name),
            command: Some(format!("am force-stop {}", package_name)),
            evidence_path: None,
        })
    }

    /// Cihaza APK dosyası kurar / günceller.
    pub async fn install_apk(&self, device_id: &str, apk_path: &str) -> Result<DeviceActionResult, String> {
        let client = self.get_client().await?;
        let output = client.execute_for_device(device_id, &["install", "-r", apk_path])?;

        if output.contains("Success") {
            Ok(DeviceActionResult {
                success: true,
                action: "INSTALL_APK".to_string(),
                message: format!("APK başarıyla yüklendi: {}", apk_path),
                command: Some(format!("pm install -r {}", apk_path)),
                evidence_path: None,
            })
        } else {
            Err(format!("APK yükleme başarısız: {}", output))
        }
    }
}
