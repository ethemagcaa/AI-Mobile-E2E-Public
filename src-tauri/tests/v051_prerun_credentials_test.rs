use ai_mobile_test_studio_lib::android::{Action, ActionEngine, ActionType};
use ai_mobile_test_studio_lib::excel::{AuthMode, RunAuthConfig, NormalizedTestPlan, ImportValidationReport};

#[test]
fn test_canonical_type_serialization_and_legacy_aliases() {
    // 1. Canonical TYPE deserialization
    let json_canonical = r#"{"type": "TYPE", "target": "Telefon", "text": "05550000004"}"#;
    let action1: Action = serde_json::from_str(json_canonical).unwrap();
    assert_eq!(action1.action_type, ActionType::Type);
    assert_eq!(action1.text.as_deref(), Some("05550000004"));

    // 2. Legacy INPUT_TEXT alias deserialization (Critical bug fix)
    let json_legacy_underscore = r#"{"type": "INPUT_TEXT", "target": "Telefon", "text": "05550000004"}"#;
    let action2: Action = serde_json::from_str(json_legacy_underscore).unwrap();
    assert_eq!(action2.action_type, ActionType::Type);

    // 3. Legacy INPUTTEXT alias deserialization
    let json_legacy_upper = r#"{"type": "INPUTTEXT", "target": "Telefon", "text": "05550000004"}"#;
    let action3: Action = serde_json::from_str(json_legacy_upper).unwrap();
    assert_eq!(action3.action_type, ActionType::Type);

    // 4. OPEN_APP alias deserialization
    let json_open_app = r#"{"type": "OPEN_APP", "target": "com.sample"}"#;
    let action4: Action = serde_json::from_str(json_open_app).unwrap();
    assert_eq!(action4.action_type, ActionType::Open);
}

#[test]
fn test_run_auth_config_serialization_and_readiness() {
    // AutoDetect mode
    let auto_auth = RunAuthConfig {
        mode: AuthMode::AutoDetect,
        otp: Some("123456".to_string()),
        fast_login_code: Some("654321".to_string()),
        password: None,
        pin: None,
        source: Some("MANUAL".to_string()),
        ready: true,
    };

    let serialized = serde_json::to_string(&auto_auth).unwrap();
    assert!(serialized.contains("AUTO_DETECT"));
    assert!(serialized.contains("123456"));

    let deserialized: RunAuthConfig = serde_json::from_str(&serialized).unwrap();
    assert_eq!(deserialized.mode, AuthMode::AutoDetect);
    assert!(deserialized.ready);

    // NoAuth mode
    let no_auth = RunAuthConfig {
        mode: AuthMode::NoAuth,
        otp: None,
        fast_login_code: None,
        password: None,
        pin: None,
        source: Some("EXCEL".to_string()),
        ready: true,
    };
    let json_no_auth = serde_json::to_string(&no_auth).unwrap();
    assert!(json_no_auth.contains("NO_AUTH"));
}

#[test]
fn test_secret_masking_safety() {
    let msisdn = "05550000002";
    let masked_phone = ActionEngine::mask_credential(msisdn);
    assert_eq!(masked_phone, "05******02");

    let pin = "123456";
    let masked_pin = ActionEngine::mask_credential(pin);
    assert_eq!(masked_pin, "••••••");

    let empty = "";
    assert_eq!(ActionEngine::mask_credential(empty), "");
}

#[test]
fn test_normalized_test_plan_carries_auth_config() {
    let plan = NormalizedTestPlan {
        file_name: "test.xlsx".to_string(),
        test_data: vec![],
        suites: vec![],
        auth_config: Some(RunAuthConfig {
            mode: AuthMode::AutoDetect,
            otp: Some("123456".to_string()),
            fast_login_code: None,
            password: None,
            pin: None,
            source: Some("MANUAL".to_string()),
            ready: true,
        }),
        validation: ImportValidationReport {
            total_imported_cases: 0,
            total_imported_steps: 0,
            total_test_data_records: 0,
            warnings: vec![],
            errors: vec![],
            ignored_rows_count: 0,
        },
    };

    let serialized = serde_json::to_string(&plan).unwrap();
    assert!(serialized.contains("authConfig"));
    assert!(serialized.contains("AUTO_DETECT"));
}
