use ai_mobile_test_studio_lib::android::action_engine::{Action, ActionEngine, ActionType};
use ai_mobile_test_studio_lib::excel::models::{AuthMode, NormalizedTestPlan, RunAuthConfig};

#[test]
fn test_gemini_action_contract_compatibility() {
    // 1. Valid Action deserialization with value_ref and duration_ms
    let json_action = r#"{
        "type": "TYPE",
        "valueRef": "auth.fastLoginCode",
        "durationMs": 500
    }"#;

    let action: Action = serde_json::from_str(json_action).expect("Action with valueRef should deserialize");
    assert_eq!(action.action_type, ActionType::Type);
    assert_eq!(action.value_ref.as_deref(), Some("auth.fastLoginCode"));
    assert_eq!(action.duration_ms, Some(500));
}

#[test]
fn test_secret_masking_in_action_engine() {
    let masked_phone = ActionEngine::mask_credential("05550000002");
    assert_eq!(masked_phone, "05******02");

    let masked_pin = ActionEngine::mask_credential("1234");
    assert_eq!(masked_pin, "••••••");
}

#[test]
fn test_non_login_vs_authenticated_plan_isolation() {
    // Non-login plan
    let non_login_auth = RunAuthConfig {
        mode: AuthMode::NoAuth,
        otp: None,
        fast_login_code: None,
        password: None,
        pin: None,
        source: None,
        ready: true,
    };

    let plan_guest = NormalizedTestPlan {
        file_name: "NonLoginTest.xlsx".to_string(),
        test_data: vec![],
        suites: vec![],
        auth_config: Some(non_login_auth),
        validation: ai_mobile_test_studio_lib::excel::models::ImportValidationReport {
            total_imported_cases: 5,
            total_imported_steps: 10,
            total_test_data_records: 0,
            warnings: vec![],
            errors: vec![],
            ignored_rows_count: 0,
        },
    };

    assert_eq!(plan_guest.auth_config.as_ref().unwrap().mode, AuthMode::NoAuth);
    assert!(plan_guest.test_data.is_empty());

    // Authenticated plan
    let auth_config = RunAuthConfig {
        mode: AuthMode::FastLogin,
        otp: None,
        fast_login_code: Some("123456".to_string()),
        password: None,
        pin: None,
        source: None,
        ready: true,
    };

    let plan_auth = NormalizedTestPlan {
        file_name: "AuthenticatedSuite.xlsx".to_string(),
        test_data: vec![],
        suites: vec![],
        auth_config: Some(auth_config),
        validation: ai_mobile_test_studio_lib::excel::models::ImportValidationReport {
            total_imported_cases: 10,
            total_imported_steps: 25,
            total_test_data_records: 1,
            warnings: vec![],
            errors: vec![],
            ignored_rows_count: 0,
        },
    };

    assert_eq!(plan_auth.auth_config.as_ref().unwrap().mode, AuthMode::FastLogin);
}
