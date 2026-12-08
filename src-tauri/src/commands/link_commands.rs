use crate::android::adb::AdbClient;
use crate::android::deeplink::{
    diagnose_app_links as run_diagnose_app_links, execute_deep_link_test, AppLinksDiagnostic,
    DeepLinkTestRequest, DeepLinkTestResult,
};
use crate::android::driver::AndroidDriver;
use crate::android::inspector::ScreenInspector;
use tauri::State;

#[tauri::command]
pub async fn test_deep_link(
    driver: State<'_, AndroidDriver>,
    inspector: State<'_, ScreenInspector>,
    request: DeepLinkTestRequest,
) -> Result<DeepLinkTestResult, String> {
    let client = AdbClient::new()?;
    Ok(execute_deep_link_test(&client, &inspector, &driver, request).await)
}

#[tauri::command]
pub async fn diagnose_app_links(
    device_id: String,
    package_name: Option<String>,
) -> Result<Vec<AppLinksDiagnostic>, String> {
    let client = AdbClient::new()?;
    run_diagnose_app_links(&client, &device_id, package_name.as_deref()).await
}
