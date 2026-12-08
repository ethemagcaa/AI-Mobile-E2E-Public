use crate::android::adb::AdbClient;
use crate::android::emulator::{
    ApkInstallResult, ApkMetadata, AvdInfo, CreateAvdRequest, CreateProfileAvdRequest,
    EmulatorBootStatus, EmulatorEnvironment, EmulatorManager,
};

#[tauri::command]
pub async fn discover_emulator_environment() -> Result<EmulatorEnvironment, String> {
    Ok(EmulatorManager::inspect_environment())
}

#[tauri::command]
pub async fn list_avds() -> Result<Vec<AvdInfo>, String> {
    let client = AdbClient::new().ok();
    Ok(EmulatorManager::list_avds(client.as_ref()))
}

#[tauri::command]
pub async fn start_emulator(
    avd_name: String,
    headless: Option<bool>,
    gpu: Option<String>,
) -> Result<String, String> {
    EmulatorManager::start_emulator(&avd_name, headless.unwrap_or(false), gpu)
}

#[tauri::command]
pub async fn stop_emulator(device_id: String) -> Result<String, String> {
    let client = AdbClient::new()?;
    EmulatorManager::stop_emulator(&client, &device_id)
}

#[tauri::command]
pub async fn get_emulator_boot_status(device_id: String) -> Result<EmulatorBootStatus, String> {
    let client = AdbClient::new()?;
    EmulatorManager::get_boot_status(&client, &device_id)
}

#[tauri::command]
pub async fn create_avd(request: CreateAvdRequest) -> Result<String, String> {
    EmulatorManager::create_avd(request)
}

#[tauri::command]
pub async fn create_profile_avd(request: CreateProfileAvdRequest) -> Result<String, String> {
    EmulatorManager::create_profile_avd(request)
}

#[tauri::command]
pub async fn inspect_apk_metadata(file_path: String) -> Result<ApkMetadata, String> {
    EmulatorManager::inspect_apk(&file_path)
}

#[tauri::command]
pub async fn install_apk_advanced(
    device_id: String,
    file_path: String,
) -> Result<ApkInstallResult, String> {
    let client = AdbClient::new()?;
    EmulatorManager::install_apk_to_device(&client, &device_id, &file_path)
}

#[tauri::command]
pub async fn set_emulator_posture(
    device_id: String,
    posture: String,
) -> Result<String, String> {
    let client = AdbClient::new()?;
    EmulatorManager::set_emulator_posture(&client, &device_id, &posture)
}

