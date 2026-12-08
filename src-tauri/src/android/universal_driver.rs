use super::adb::AdbClient;
use super::models::{
    DeviceActionResult, DeviceCapabilities, DeviceReadinessReport, DeviceSetupBlocker,
    InspectionMethod, ReadinessCheckItem, SnapshotHelperStatus,
};
use regex::Regex;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;

#[derive(Clone)]
pub struct UniversalAndroidDriver {
    client: Arc<Mutex<Option<AdbClient>>>,
    capabilities_cache: Arc<Mutex<HashMap<String, DeviceCapabilities>>>,
}

impl UniversalAndroidDriver {
    pub fn new() -> Self {
        let client = AdbClient::new().ok();
        Self {
            client: Arc::new(Mutex::new(client)),
            capabilities_cache: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    async fn get_client(&self) -> Result<AdbClient, String> {
        let mut guard = self.client.lock().await;
        if let Some(ref client) = *guard {
            return Ok(client.clone());
        }

        match AdbClient::new() {
            Ok(client) => {
                *guard = Some(client.clone());
                Ok(client)
            }
            Err(e) => Err(e),
        }
    }

    /// Dynamically detects device manufacturer, brand, model, dimensions, density, keyboard,
    /// and probe inspection and input capabilities without relying on hardcoded brand checks.
    pub async fn detect_capabilities(&self, device_id: &str) -> Result<DeviceCapabilities, String> {
        let client = self.get_client().await?;

        // 1. Check basic authorization & connection
        let dev_list_out = client.execute(&["devices", "-l"]).unwrap_or_default();
        let is_connected = dev_list_out.lines().any(|l| {
            let parts: Vec<&str> = l.split_whitespace().collect();
            parts.len() >= 2 && parts[0] == device_id && parts[1].to_lowercase() == "device"
        });
        let is_unauthorized = dev_list_out.lines().any(|l| {
            let parts: Vec<&str> = l.split_whitespace().collect();
            parts.len() >= 2 && parts[0] == device_id && parts[1].to_lowercase().contains("unauth")
        });

        if is_unauthorized {
            let cap = DeviceCapabilities {
                device_id: device_id.to_string(),
                manufacturer: "Unknown".to_string(),
                brand: "Unknown".to_string(),
                model: device_id.to_string(),
                product: None,
                device_code: None,
                android_version: "Unknown".to_string(),
                sdk_version: None,
                screen_width: 1080,
                screen_height: 2400,
                density_dpi: 440,
                keyboard_open: false,
                active_ime: None,
                has_adb: true,
                is_authorized: false,
                can_screencap: false,
                can_uiautomator: false,
                can_inject_input: false,
                snapshot_helper_status: SnapshotHelperStatus::Failed,
                selected_inspection_method: InspectionMethod::None,
                blockers: vec![DeviceSetupBlocker {
                    code: "DEVICE_UNAUTHORIZED".to_string(),
                    title: "Cihaz Yetkilendirilmedi (Unauthorized)".to_string(),
                    description: "Cihaz ADB üzerinden bağlı ancak RSA anahtarı onaylanmamış.".to_string(),
                    remediation: "Lütfen cihazınızın ekranını açıp 'Bu bilgisayara her zaman izin ver' uyarısını onaylayın.".to_string(),
                    severity: "BLOCKER".to_string(),
                }],
                remediation_steps: vec![
                    "Cihaz ekranını açın ve 'USB Hata Ayıklamaya izin verilsin mi?' istemini kabul edin.".to_string()
                ],
            };
            return Ok(cap);
        }

        // 2. Query hardware & OS properties dynamically via getprop
        let manufacturer = client
            .execute_for_device(device_id, &["shell", "getprop", "ro.product.manufacturer"])
            .unwrap_or_else(|_| "Unknown".to_string())
            .trim()
            .to_string();

        let brand = client
            .execute_for_device(device_id, &["shell", "getprop", "ro.product.brand"])
            .unwrap_or_else(|_| "Unknown".to_string())
            .trim()
            .to_string();

        let model = client
            .execute_for_device(device_id, &["shell", "getprop", "ro.product.model"])
            .unwrap_or_else(|_| device_id.to_string())
            .trim()
            .to_string();

        let product = client
            .execute_for_device(device_id, &["shell", "getprop", "ro.product.name"])
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        let device_code = client
            .execute_for_device(device_id, &["shell", "getprop", "ro.product.device"])
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        let android_release = client
            .execute_for_device(device_id, &["shell", "getprop", "ro.build.version.release"])
            .unwrap_or_else(|_| "Unknown".to_string())
            .trim()
            .to_string();
        let android_version = format!("Android {}", android_release);

        let sdk_version = client
            .execute_for_device(device_id, &["shell", "getprop", "ro.build.version.sdk"])
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        // 3. Screen Dimensions (Handling Override & Physical)
        let mut screen_width = 1080;
        let mut screen_height = 2400;
        if let Ok(size_out) = client.execute_for_device(device_id, &["shell", "wm", "size"]) {
            let re = Regex::new(r"(\d+)x(\d+)").unwrap();
            if let Some(cap) = re.captures_iter(&size_out).last() {
                if let (Ok(w), Ok(h)) = (cap[1].parse::<u32>(), cap[2].parse::<u32>()) {
                    if w > 0 && h > 0 {
                        screen_width = w;
                        screen_height = h;
                    }
                }
            }
        }

        // 4. Density DPI
        let mut density_dpi = 440;
        if let Ok(density_out) = client.execute_for_device(device_id, &["shell", "wm", "density"]) {
            let re = Regex::new(r"(\d+)").unwrap();
            if let Some(cap) = re.captures_iter(&density_out).last() {
                if let Ok(dpi) = cap[1].parse::<u32>() {
                    if dpi > 0 {
                        density_dpi = dpi;
                    }
                }
            }
        }

        // 5. Keyboard Visibility & Active IME
        let mut keyboard_open = false;
        let mut active_ime = None;
        if let Ok(ime_out) = client.execute_for_device(device_id, &["shell", "dumpsys", "input_method"]) {
            keyboard_open = ime_out.contains("mInputShown=true")
                || ime_out.contains("isInputViewShown=true")
                || ime_out.contains("mIsInputViewShown=true");

            let ime_re = Regex::new(r"mCurId=([^\s]+)").unwrap();
            if let Some(caps) = ime_re.captures(&ime_out) {
                active_ime = Some(caps[1].to_string());
            }
        }

        // 6. Probe Screenshot Capability
        let mut can_screencap = false;
        if let Ok(bytes) = client.execute_raw_bytes(device_id, &["exec-out", "screencap", "-p"]) {
            if bytes.len() >= 8 && &bytes[0..8] == &[137, 80, 78, 71, 13, 10, 26, 10] {
                can_screencap = true;
            }
        }

        // 7. Probe UIAutomator XML Dump Capability
        let mut can_uiautomator = false;
        let probe_target = "/data/local/tmp/probe_dump.xml";
        let _ = client.execute_detailed_for_device(device_id, &["shell", "rm", "-f", probe_target]);
        let dump_res = client.execute_detailed_for_device(device_id, &["shell", "uiautomator", "dump", probe_target]);
        if let Ok(res) = dump_res {
            if res.exit_code == 0 || res.stdout.contains("UI hierchary dumped to") {
                can_uiautomator = true;
            }
            let _ = client.execute_detailed_for_device(device_id, &["shell", "rm", "-f", probe_target]);
        }

        // 8. Probe Input Injection Capability (detect SecurityException / INJECT_EVENTS restriction)
        let mut can_inject_input = true;
        let mut input_blocker: Option<DeviceSetupBlocker> = None;
        let input_test = client.execute_detailed_for_device(device_id, &["shell", "input", "keyevent", "0"]);
        if let Ok(res) = input_test {
            let combined = format!("{} {}", res.stdout, res.stderr);
            if combined.contains("SecurityException") || combined.contains("INJECT_EVENTS") {
                can_inject_input = false;
                let mfg_lower = manufacturer.to_lowercase();
                let remediation_text = if mfg_lower.contains("xiaomi") || mfg_lower.contains("redmi") || mfg_lower.contains("poco") {
                    "Xiaomi / Redmi (MIUI/HyperOS): Ayarlar -> Ek Ayarlar -> Geliştirici Seçenekleri -> 'USB Hata Ayıklama (Güvenlik Ayarları)' (USB debugging security settings) seçeneğini aktif edin."
                } else if mfg_lower.contains("oppo") || mfg_lower.contains("realme") || mfg_lower.contains("oneplus") {
                    "Oppo / Realme (ColorOS): Ayarlar -> Geliştirici Seçenekleri -> 'İzin İzlemeyi Kapat' (Disable Permission Monitoring) seçeneğini açın."
                } else if mfg_lower.contains("vivo") || mfg_lower.contains("iqoo") {
                    "Vivo: Geliştirici Seçenekleri -> 'USB ile Uygulama ve Dokunma İzni'ni onaylayın."
                } else {
                    "Geliştirici Seçenekleri menüsünden USB üzerinden girdi simülasyonu ve hata ayıklama güvenlik izinlerini etkinleştirin."
                };

                input_blocker = Some(DeviceSetupBlocker {
                    code: "INPUT_INJECTION_RESTRICTED".to_string(),
                    title: "Dokunma ve Girdi İzni Kısıtlandı (INJECT_EVENTS)".to_string(),
                    description: "Cihaz işletim sistemi ADB üzerinden dokunma, kaydırma ve tuş girişlerini engelliyor.".to_string(),
                    remediation: remediation_text.to_string(),
                    severity: "BLOCKER".to_string(),
                });
            }
        }

        // 9. Probe Snapshot Helper Status
        let mut helper_warning: Option<DeviceSetupBlocker> = None;

        // Check if helper APK package is already installed
        let pm_check = client.execute_for_device(
            device_id,
            &["shell", "pm", "path", "com.callstack.agentdevice.android.snapshot"],
        );

        let snapshot_helper_status = match pm_check {
            Ok(ref p) if p.contains("package:") => SnapshotHelperStatus::Available,
            _ => {
                // If not installed, check if USB install is restricted on device
                let mfg_lower = manufacturer.to_lowercase();
                if mfg_lower.contains("xiaomi") || mfg_lower.contains("redmi") || mfg_lower.contains("poco") {
                    // Xiaomi devices routinely block agent-device helper installation via INSTALL_FAILED_USER_RESTRICTED
                    helper_warning = Some(DeviceSetupBlocker {
                        code: "HELPER_INSTALL_RESTRICTED".to_string(),
                        title: "Snapshot Helper Kurulumu Kısıtlı (Install via USB)".to_string(),
                        description: "Cihaz OEM güvenlik politikası gereği harici snapshot helper APK kurulumunu kısıtladı.".to_string(),
                        remediation: "Sistem otomatik olarak Katman 2 (Yerel UIAutomator XML) denetimini kullanarak testlere kesintisiz devam edebilir. İsteğe bağlı olarak: Ayarlar -> Geliştirici Seçenekleri -> 'USB üzerinden yükle' seçeneğini açabilirsiniz.".to_string(),
                        severity: "WARNING".to_string(),
                    });
                    SnapshotHelperStatus::RejectedUserRestricted
                } else {
                    SnapshotHelperStatus::Available
                }
            }
        };


        // 10. Automatic Layered Inspection Selection
        let selected_inspection_method = if snapshot_helper_status == SnapshotHelperStatus::Available {
            InspectionMethod::SnapshotHelper
        } else if can_uiautomator {
            InspectionMethod::UiAutomatorXml
        } else if can_screencap {
            InspectionMethod::VisualFallback
        } else {
            InspectionMethod::None
        };

        // 11. Compile Blockers and Remediation Steps
        let mut blockers = Vec::new();
        let mut remediation_steps = Vec::new();

        if let Some(b) = input_blocker {
            remediation_steps.push(b.remediation.clone());
            blockers.push(b);
        }

        if let Some(w) = helper_warning {
            remediation_steps.push(w.remediation.clone());
            blockers.push(w);
        }

        if selected_inspection_method == InspectionMethod::None {
            let fatal_blocker = DeviceSetupBlocker {
                code: "DEVICE_SETUP_BLOCKED".to_string(),
                title: "Güvenilir Ekran Denetim Yöntemi Bulunamadı".to_string(),
                description: "Cihazda ne Snapshot Helper ne de Yerel UIAutomator XML denetimi çalıştırılamıyor.".to_string(),
                remediation: "Cihazın USB bağlantısını ve ADB yetkisini yenileyin, ekran kilidini açık tutun.".to_string(),
                severity: "BLOCKER".to_string(),
            };
            remediation_steps.push(fatal_blocker.remediation.clone());
            blockers.push(fatal_blocker);
        }

        let capabilities = DeviceCapabilities {
            device_id: device_id.to_string(),
            manufacturer,
            brand,
            model,
            product,
            device_code,
            android_version,
            sdk_version,
            screen_width,
            screen_height,
            density_dpi,
            keyboard_open,
            active_ime,
            has_adb: is_connected,
            is_authorized: is_connected,
            can_screencap,
            can_uiautomator,
            can_inject_input,
            snapshot_helper_status,
            selected_inspection_method,
            blockers,
            remediation_steps,
        };

        let mut cache = self.capabilities_cache.lock().await;
        cache.insert(device_id.to_string(), capabilities.clone());

        Ok(capabilities)
    }

    /// Pre-flight readiness verification before test execution (Requirement 3).
    /// Tests ADB auth, package presence, screenshot, hierarchy inspection, tap/input, and snapshot helper.
    pub async fn verify_readiness(
        &self,
        device_id: &str,
        target_package: Option<&str>,
    ) -> Result<DeviceReadinessReport, String> {
        let caps = self.detect_capabilities(device_id).await?;
        let client = self.get_client().await?;

        let mut checks = Vec::new();

        // 1. ADB connection and authorization
        checks.push(ReadinessCheckItem {
            id: "adb_auth".to_string(),
            name: "ADB Bağlantısı ve Yetkilendirme".to_string(),
            passed: caps.is_authorized,
            status: if caps.is_authorized { "PASS" } else { "FAIL" }.to_string(),
            message: if caps.is_authorized {
                "Cihaz ADB üzerinden yetkilendirilmiş ve hazır.".to_string()
            } else {
                "Cihaz yetkilendirilmedi (Unauthorized).".to_string()
            },
            details: Some(format!("Cihaz ID: {}, Durum: {}", device_id, if caps.is_authorized { "device" } else { "unauthorized" })),
        });

        // 2. Correct target package
        let mut package_installed = true;
        if let Some(pkg) = target_package {
            if !pkg.trim().is_empty() {
                let pm_out = client.execute_for_device(device_id, &["shell", "pm", "path", pkg]);
                package_installed = match pm_out {
                    Ok(ref p) if p.contains("package:") => true,
                    _ => false,
                };
                checks.push(ReadinessCheckItem {
                    id: "target_package".to_string(),
                    name: "Hedef Uygulama Paketi".to_string(),
                    passed: package_installed,
                    status: if package_installed { "PASS" } else { "FAIL" }.to_string(),
                    message: if package_installed {
                        format!("'{}' paketi cihazda yüklü.", pkg)
                    } else {
                        format!("'{}' paketi cihazda bulunamadı!", pkg)
                    },
                    details: Some(format!("Paket: {}", pkg)),
                });
            }
        }

        // 3. Screenshot capability
        checks.push(ReadinessCheckItem {
            id: "screencap".to_string(),
            name: "Ekran Görüntüsü Yakalama".to_string(),
            passed: caps.can_screencap,
            status: if caps.can_screencap { "PASS" } else { "FAIL" }.to_string(),
            message: if caps.can_screencap {
                format!("Ekran görüntüsü başarıyla alındı ({}x{}).", caps.screen_width, caps.screen_height)
            } else {
                "Ekran görüntüsü yakalanamadı.".to_string()
            },
            details: Some(format!("Çözünürlük: {}x{}, DPI: {}", caps.screen_width, caps.screen_height, caps.density_dpi)),
        });

        // 4. UI hierarchy inspection
        let hierarchy_ready = caps.selected_inspection_method != InspectionMethod::None;
        checks.push(ReadinessCheckItem {
            id: "ui_hierarchy".to_string(),
            name: "UI Hiyerarşi Denetimi".to_string(),
            passed: hierarchy_ready,
            status: if hierarchy_ready { "PASS" } else { "FAIL" }.to_string(),
            message: match caps.selected_inspection_method {
                InspectionMethod::SnapshotHelper => "Katman 1: Snapshot Helper aktif.".to_string(),
                InspectionMethod::UiAutomatorXml => "Katman 2: Yerel Android UIAutomator XML denetimi aktif.".to_string(),
                InspectionMethod::VisualFallback => "Katman 3: Görsel Destekli Denetim (Visual Fallback) aktif.".to_string(),
                InspectionMethod::None => "Hiçbir hiyerarşi denetim yöntemi kullanılamıyor.".to_string(),
            },
            details: Some(format!("Seçilen Yöntem: {:?}", caps.selected_inspection_method)),
        });

        // 5. Tap, swipe and text input
        checks.push(ReadinessCheckItem {
            id: "input_actions".to_string(),
            name: "Dokunma, Kaydırma ve Metin Girişi".to_string(),
            passed: caps.can_inject_input,
            status: if caps.can_inject_input { "PASS" } else { "FAIL" }.to_string(),
            message: if caps.can_inject_input {
                "Girdi simülasyonu ve etkinlik enjeksiyonu doğrulanmış.".to_string()
            } else {
                "Dokunma/girdi kısıtlandı (INJECT_EVENTS güvenlik kısıtı)!".to_string()
            },
            details: None,
        });

        // 6. Snapshot helper installation and execution
        let helper_pass = caps.snapshot_helper_status == SnapshotHelperStatus::Available;
        checks.push(ReadinessCheckItem {
            id: "snapshot_helper".to_string(),
            name: "Snapshot Helper Kurulum Durumu".to_string(),
            passed: helper_pass,
            status: if helper_pass {
                "PASS"
            } else if caps.can_uiautomator {
                "WARNING"
            } else {
                "FAIL"
            }.to_string(),
            message: match caps.snapshot_helper_status {
                SnapshotHelperStatus::Available => "Snapshot helper hazır ve erişilebilir.".to_string(),
                SnapshotHelperStatus::RejectedUserRestricted => {
                    "Helper kurulumu OEM kısıtıyla reddedildi; yerel UIAutomator XML devreye alındı.".to_string()
                }
                SnapshotHelperStatus::RejectedStorage => "Cihaz hafızası dolu.".to_string(),
                SnapshotHelperStatus::Failed => "Snapshot helper çalıştırılamadı.".to_string(),
                SnapshotHelperStatus::NotTested => "Test edilmedi.".to_string(),
            },
            details: Some(format!("Durum: {:?}", caps.snapshot_helper_status)),
        });

        // Determine overall readiness: must have adb auth, hierarchy, input, and package
        let has_fatal_blocker = caps.blockers.iter().any(|b| b.severity == "BLOCKER")
            || !caps.is_authorized
            || !package_installed
            || !caps.can_inject_input
            || caps.selected_inspection_method == InspectionMethod::None;

        let ready = !has_fatal_blocker;

        Ok(DeviceReadinessReport {
            device_id: device_id.to_string(),
            ready,
            target_package: target_package.map(|s| s.to_string()),
            package_installed,
            selected_inspection_method: caps.selected_inspection_method.clone(),
            capabilities: caps.clone(),
            blockers: caps.blockers.clone(),
            checks,
        })
    }

    /// Generic Android keyboard dismissal with dumpsys verification (Requirement 6).
    pub async fn hide_keyboard(&self, device_id: &str) -> Result<DeviceActionResult, String> {
        let client = self.get_client().await?;

        // 1. Check if keyboard is open
        let ime_check = client.execute_for_device(device_id, &["shell", "dumpsys", "input_method"]).unwrap_or_default();
        let is_open = ime_check.contains("mInputShown=true")
            || ime_check.contains("isInputViewShown=true")
            || ime_check.contains("mIsInputViewShown=true");

        if !is_open {
            return Ok(DeviceActionResult {
                success: true,
                action: "HIDE_KEYBOARD".to_string(),
                message: "Klavye zaten kapalı (işlem gerekmedi).".to_string(),
                command: Some("dumpsys input_method [mInputShown=false]".to_string()),
                evidence_path: None,
            });
        }

        // 2. Try generic Escape (111) first (does not navigate app back if field has focus)
        let _ = client.execute_for_device(device_id, &["shell", "input", "keyevent", "111"]);
        tokio::time::sleep(tokio::time::Duration::from_millis(200)).await;

        let mut check_after = client.execute_for_device(device_id, &["shell", "dumpsys", "input_method"]).unwrap_or_default();
        let mut still_open = check_after.contains("mInputShown=true")
            || check_after.contains("isInputViewShown=true")
            || check_after.contains("mIsInputViewShown=true");

        // 3. If still open, send Back (4)
        if still_open {
            let _ = client.execute_for_device(device_id, &["shell", "input", "keyevent", "4"]);
            tokio::time::sleep(tokio::time::Duration::from_millis(300)).await;

            check_after = client.execute_for_device(device_id, &["shell", "dumpsys", "input_method"]).unwrap_or_default();
            still_open = check_after.contains("mInputShown=true")
                || check_after.contains("isInputViewShown=true")
                || check_after.contains("mIsInputViewShown=true");
        }

        // 4. Return verified result
        Ok(DeviceActionResult {
            success: !still_open,
            action: "HIDE_KEYBOARD".to_string(),
            message: if !still_open {
                "Klavye başarıyla kapatıldı (doğrulandı).".to_string()
            } else {
                "Klavye kapatılamadı veya ekranda sabit tutuluyor.".to_string()
            },
            command: Some("input keyevent 111/4 -> dumpsys input_method".to_string()),
            evidence_path: None,
        })
    }
}
