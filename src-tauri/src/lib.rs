pub mod android;
pub mod commands;
pub mod excel;

use android::{ActionEngine, AndroidDriver, ScreenInspector, ScreenStreamManager, UniversalAndroidDriver};
use commands::ai_commands::*;
use commands::device_commands::*;
use commands::e2e_commands::*;
use commands::emulator_commands::*;
use commands::excel_commands::*;
use commands::link_commands::*;
use std::sync::Arc;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let driver_arc = Arc::new(AndroidDriver::new());
    let inspector_arc = Arc::new(ScreenInspector::new());
    let action_engine = ActionEngine::new(driver_arc.clone(), inspector_arc.clone());
    let stream_mgr = ScreenStreamManager::new();
    let universal_driver = UniversalAndroidDriver::new();

    tauri::Builder::default()
        .manage((*driver_arc).clone())
        .manage(universal_driver)
        .manage(stream_mgr)
        .manage((*inspector_arc).clone())
        .manage(action_engine)
        .manage(E2ERunnerState::default())
        .manage(GeminiConfigState::new())
        .invoke_handler(tauri::generate_handler![
            get_gemini_status,
            set_gemini_api_key,
            set_gemini_model,
            list_gemini_models,
            gemini_generate_content,
            check_e2e_environment,
            start_e2e_session,
            stop_e2e_session,
            check_adb,
            list_devices,
            get_device_capabilities,
            verify_device_readiness,
            universal_hide_keyboard,
            get_device_screen_size,
            capture_screen,
            save_screenshot,
            device_tap,
            device_swipe,
            device_input_text,
            device_clear_input,
            device_back,
            is_keyboard_open,
            hide_keyboard,
            device_home,
            device_start_recording,
            device_stop_recording,
            device_get_recording_status,
            start_device_stream,
            stop_device_stream,
            get_device_stream_info,
            inspect_screen,
            find_element,
            execute_action,
            parse_turkish_command,
            get_action_history,
            clear_action_history,
            get_evidence_directory,
            open_evidence_folder,
            list_installed_apps,
            launch_app,
            stop_app,
            install_apk,
            parse_excel_file,
            parse_excel_bytes,
            normalize_excel_workbook,
            get_env_config,
            save_screen_fixture,
            open_folder_path,
            append_expected_target,
            export_results_excel,
            pick_excel_file,
            pick_apk_file,
            list_historical_runs,
            read_run_execution_details,
            save_session_checkpoint,
            save_run_summary,
            save_step_diagnostic,
            load_session_checkpoint,
            clear_session_checkpoint,
            test_deep_link,
            diagnose_app_links,
            discover_emulator_environment,
            list_avds,
            start_emulator,
            stop_emulator,
            get_emulator_boot_status,
            create_avd,
            create_profile_avd,
            inspect_apk_metadata,
            install_apk_advanced,
            set_emulator_posture
        ])
        .run(tauri::generate_context!())
        .expect("Tauri uygulaması başlatılırken hata oluştu");
}

