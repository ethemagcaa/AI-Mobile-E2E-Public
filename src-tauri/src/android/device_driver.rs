use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum DevicePlatform {
    Android,
    Ios,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum DeviceConnectionType {
    PhysicalUsb,
    LocalEmulator,
    RemoteCloudHost,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceDriverSummary {
    pub device_id: String,
    pub platform: DevicePlatform,
    pub connection_type: DeviceConnectionType,
    pub name: String,
    pub model: String,
    pub os_version: String,
    pub is_ready: bool,
    pub capabilities: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriverOpenUriResult {
    pub success: bool,
    pub uri: String,
    pub resolved_identifier: Option<String>,
    pub latency_ms: u64,
    pub message: String,
}

/// Abstract contract for mobile device automation across physical Android,
/// local Android Virtual Devices (AVD), and future iOS Remote Drivers.
pub trait DeviceDriver: Send + Sync {
    fn platform(&self) -> DevicePlatform;
    fn connection_type(&self) -> DeviceConnectionType;
    fn device_id(&self) -> &str;
    fn get_summary(&self) -> DeviceDriverSummary;
}

/// Implementation for physical Android hardware connected via USB/Wi-Fi ADB
pub struct AndroidPhysicalDriver {
    pub device_id: String,
    pub model: String,
    pub os_version: String,
}

impl AndroidPhysicalDriver {
    pub fn new(device_id: String, model: String, os_version: String) -> Self {
        Self {
            device_id,
            model,
            os_version,
        }
    }
}

impl DeviceDriver for AndroidPhysicalDriver {
    fn platform(&self) -> DevicePlatform {
        DevicePlatform::Android
    }

    fn connection_type(&self) -> DeviceConnectionType {
        DeviceConnectionType::PhysicalUsb
    }

    fn device_id(&self) -> &str {
        &self.device_id
    }

    fn get_summary(&self) -> DeviceDriverSummary {
        DeviceDriverSummary {
            device_id: self.device_id.clone(),
            platform: DevicePlatform::Android,
            connection_type: DeviceConnectionType::PhysicalUsb,
            name: format!("{} ({})", self.model, self.device_id),
            model: self.model.clone(),
            os_version: self.os_version.clone(),
            is_ready: true,
            capabilities: vec![
                "ADB_SHELL".to_string(),
                "SCREENCAP".to_string(),
                "UIAUTOMATOR_INSPECTION".to_string(),
                "AGENT_SNAPSHOT".to_string(),
                "INTENT_RESOLUTION".to_string(),
            ],
        }
    }
}

/// Implementation for local Android Virtual Devices (AVD) running in QEMU/WHPX
pub struct AndroidEmulatorDriver {
    pub device_id: String,
    pub avd_name: String,
    pub api_level: u32,
}

impl AndroidEmulatorDriver {
    pub fn new(device_id: String, avd_name: String, api_level: u32) -> Self {
        Self {
            device_id,
            avd_name,
            api_level,
        }
    }
}

impl DeviceDriver for AndroidEmulatorDriver {
    fn platform(&self) -> DevicePlatform {
        DevicePlatform::Android
    }

    fn connection_type(&self) -> DeviceConnectionType {
        DeviceConnectionType::LocalEmulator
    }

    fn device_id(&self) -> &str {
        &self.device_id
    }

    fn get_summary(&self) -> DeviceDriverSummary {
        DeviceDriverSummary {
            device_id: self.device_id.clone(),
            platform: DevicePlatform::Android,
            connection_type: DeviceConnectionType::LocalEmulator,
            name: format!("{} (AVD: {})", self.device_id, self.avd_name),
            model: self.avd_name.clone(),
            os_version: format!("Android API {}", self.api_level),
            is_ready: true,
            capabilities: vec![
                "ADB_SHELL".to_string(),
                "EMU_CONSOLE".to_string(),
                "SCREENCAP".to_string(),
                "UIAUTOMATOR_INSPECTION".to_string(),
                "INTENT_RESOLUTION".to_string(),
                "SNAPSHOT_RESTORE".to_string(),
            ],
        }
    }
}

/// Future Remote iOS Driver Contract
///
/// NOTE: iOS cannot and should not be emulated natively on Windows due to Apple licensing
/// and Darwin/Metal hardware virtualization constraints.
/// This driver defines the exact network contract to interact with a remote macOS runner
/// hosting physical iPhones or Xcode Simulators via WebDriverAgent (WDA) / Appium.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IOSRemoteConfig {
    pub mac_host_url: String,       // e.g. "http://example-mac-host.example:8100" or cloud device farm URL
    pub wda_port: u16,               // Standard WebDriverAgent port: 8100
    pub device_udid: String,         // 40-character UDID or Simulator GUID
    pub bundle_id: String,           // Target application bundle ID (e.g. com.example.ios)
    pub auth_token: Option<String>,  // Secure bearer token for remote lab access
    pub connection_timeout_ms: u64,
}

pub struct FutureIOSRemoteDriver {
    pub config: IOSRemoteConfig,
}

impl FutureIOSRemoteDriver {
    pub fn new(config: IOSRemoteConfig) -> Self {
        Self { config }
    }

    /// Endpoints that the remote macOS WDA agent serves:
    /// - GET  /status -> Health check & session info
    /// - POST /session -> Creates WebDriverAgent test session
    /// - POST /wda/apps/launch -> Launches target iOS app
    /// - POST /wda/touch/perform -> Taps or gestures
    /// - GET  /source?format=xml -> UI hierarchy inspection (XCUIElementType)
    /// - GET  /screenshot -> Remote base64 PNG screenshot
    /// - POST /url -> Opens custom URL scheme or Universal Link
    pub fn wda_endpoint(&self, path: &str) -> String {
        format!("{}/session/{}", self.config.mac_host_url.trim_end_matches('/'), path.trim_start_matches('/'))
    }
}

impl DeviceDriver for FutureIOSRemoteDriver {
    fn platform(&self) -> DevicePlatform {
        DevicePlatform::Ios
    }

    fn connection_type(&self) -> DeviceConnectionType {
        DeviceConnectionType::RemoteCloudHost
    }

    fn device_id(&self) -> &str {
        &self.config.device_udid
    }

    fn get_summary(&self) -> DeviceDriverSummary {
        DeviceDriverSummary {
            device_id: self.config.device_udid.clone(),
            platform: DevicePlatform::Ios,
            connection_type: DeviceConnectionType::RemoteCloudHost,
            name: format!("Remote iOS ({}) via {}", self.config.device_udid, self.config.mac_host_url),
            model: "Apple iPhone / iOS Device".to_string(),
            os_version: "iOS Remote (WDA)".to_string(),
            is_ready: false, // Requires active macOS runner
            capabilities: vec![
                "WDA_REMOTE_REST".to_string(),
                "XCUI_HIERARCHY".to_string(),
                "UNIVERSAL_LINK_TESTING".to_string(),
                "REMOTE_SCREENSHOT".to_string(),
            ],
        }
    }
}
