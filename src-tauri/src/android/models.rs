use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "UPPERCASE")]
pub enum ConnectionType {
    Usb,
    Emulator,
    Network,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "UPPERCASE")]
pub enum DeviceStatus {
    Connected,
    Unauthorized,
    Offline,
    Bootloader,
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    pub name: String,
    pub model: String,
    pub product: Option<String>,
    pub device: Option<String>,
    pub android_version: String,
    pub sdk_version: Option<String>,
    pub connection_type: ConnectionType,
    pub status: DeviceStatus,
    pub screen_width: u32,
    pub screen_height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledApp {
    pub package_name: String,
    pub display_name: Option<String>,
    pub is_third_party: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenCaptureResult {
    pub device_id: String,
    pub image_base64: String,
    pub width: u32,
    pub height: u32,
    pub timestamp: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenRecordStatus {
    pub is_recording: bool,
    pub device_id: Option<String>,
    pub start_time: Option<u64>,
    pub remote_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdbStatus {
    pub available: bool,
    pub version: Option<String>,
    pub adb_path: Option<String>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceActionResult {
    pub success: bool,
    pub action: String,
    pub message: String,
    pub command: Option<String>,
    pub evidence_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum InspectionMethod {
    SnapshotHelper,
    UiAutomatorXml,
    VisualFallback,
    None,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum SnapshotHelperStatus {
    Available,
    RejectedUserRestricted,
    RejectedStorage,
    Failed,
    NotTested,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceSetupBlocker {
    pub code: String,
    pub title: String,
    pub description: String,
    pub remediation: String,
    pub severity: String, // "BLOCKER" | "WARNING"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadinessCheckItem {
    pub id: String,
    pub name: String,
    pub passed: bool,
    pub status: String, // "PASS" | "FAIL" | "WARNING" | "SKIPPED"
    pub message: String,
    pub details: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCapabilities {
    pub device_id: String,
    pub manufacturer: String,
    pub brand: String,
    pub model: String,
    pub product: Option<String>,
    pub device_code: Option<String>,
    pub android_version: String,
    pub sdk_version: Option<String>,
    pub screen_width: u32,
    pub screen_height: u32,
    pub density_dpi: u32,
    pub keyboard_open: bool,
    pub active_ime: Option<String>,
    pub has_adb: bool,
    pub is_authorized: bool,
    pub can_screencap: bool,
    pub can_uiautomator: bool,
    pub can_inject_input: bool,
    pub snapshot_helper_status: SnapshotHelperStatus,
    pub selected_inspection_method: InspectionMethod,
    pub blockers: Vec<DeviceSetupBlocker>,
    pub remediation_steps: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceReadinessReport {
    pub device_id: String,
    pub ready: bool,
    pub target_package: Option<String>,
    pub package_installed: bool,
    pub selected_inspection_method: InspectionMethod,
    pub capabilities: DeviceCapabilities,
    pub blockers: Vec<DeviceSetupBlocker>,
    pub checks: Vec<ReadinessCheckItem>,
}


