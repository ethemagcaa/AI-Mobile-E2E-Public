use ai_mobile_test_studio_lib::excel::models::*;
use ai_mobile_test_studio_lib::excel::parser::ExcelParser;
use ai_mobile_test_studio_lib::excel::resolver::{mask_msisdn, TestDataResolver};
use std::collections::HashMap;
use std::path::Path;

#[test]
fn test_parse_demo_regression_workbook() {
    let manifest_dir = env!("CARGO_MANIFEST_DIR");
    let file_path = Path::new(manifest_dir)
        .parent()
        .unwrap()
        .join("sample_workbooks")
        .join("DemoRegression.xlsx");

    let meta = ExcelParser::parse_workbook_file(file_path.to_str().unwrap())
        .expect("DemoRegression.xlsx parse failed");

    assert_eq!(meta.sheets.len(), 2);
    let sheet_names: Vec<String> = meta.sheets.iter().map(|s| s.name.clone()).collect();
    assert!(sheet_names.contains(&"Kullanici_Verileri".to_string()));
    assert!(sheet_names.contains(&"Giris_Senaryolari".to_string()));

    // Test normalization
    let mut data_mapping = HashMap::new();
    data_mapping.insert("DATA_KEY".to_string(), "Kullanici_Tipi".to_string());
    data_mapping.insert("MSISDN".to_string(), "Telefon_No".to_string());
    data_mapping.insert("PASSWORD".to_string(), "Sifre".to_string());
    data_mapping.insert("DESCRIPTION".to_string(), "Aciklama".to_string());

    let mut case_mapping = HashMap::new();
    case_mapping.insert("CASE_ID".to_string(), "Senaryo_ID".to_string());
    case_mapping.insert("CASE_NAME".to_string(), "Senaryo_Adi".to_string());
    case_mapping.insert("STEP_NO".to_string(), "Adim_No".to_string());
    case_mapping.insert("ACTION_TEXT".to_string(), "Islem_Metni".to_string());
    case_mapping.insert("EXPECTED_RESULT".to_string(), "Beklenen_Sonuc".to_string());

    let request = NormalizeWorkbookRequest {
        file_name: "DemoRegression.xlsx".to_string(),
        sheets: vec![
            SheetClassificationConfig {
                sheet_name: "Kullanici_Verileri".to_string(),
                classification: SheetType::TestData,
                test_data_binding: None,
                header_row_index: None,
                column_mapping: data_mapping,
            },
            SheetClassificationConfig {
                sheet_name: "Giris_Senaryolari".to_string(),
                classification: SheetType::TestCases,
                test_data_binding: Some("GUEST_USER".to_string()),
                header_row_index: None,
                column_mapping: case_mapping,
            },
        ],
        raw_sheets: meta.sheets,
    };

    let plan = ExcelParser::normalize_workbook(request).expect("Normalization failed");

    assert_eq!(plan.test_data.len(), 3);
    assert_eq!(plan.test_data[0].key, "GUEST_USER");
    assert!(plan.test_data[0].fields.get("msisdn").unwrap().contains("5550000001"));

    assert_eq!(plan.suites.len(), 1);
    let suite = &plan.suites[0];
    assert_eq!(suite.cases.len(), 2);
    assert_eq!(suite.cases[0].id, "TC_01");
    assert_eq!(suite.cases[0].steps.len(), 3);
    assert_eq!(suite.cases[0].steps[0].original_action_text, "Play Store uygulamasını aç");
    assert_eq!(suite.cases[0].steps[0].original_expected_result, Some("Uygulama ana ekranı görüntülenir".to_string()));
    assert_eq!(suite.cases[1].id, "TC_02");
    assert_eq!(suite.cases[1].steps.len(), 2);

    assert_eq!(plan.validation.total_imported_cases, 2);
    assert_eq!(plan.validation.total_imported_steps, 5);
    assert_eq!(plan.validation.total_test_data_records, 3);
    assert!(plan.validation.errors.is_empty());
}

#[test]
fn test_parse_custom_format_workbook() {
    let manifest_dir = env!("CARGO_MANIFEST_DIR");
    let file_path = Path::new(manifest_dir)
        .parent()
        .unwrap()
        .join("sample_workbooks")
        .join("CustomFormat.xlsx");

    let meta = ExcelParser::parse_workbook_file(file_path.to_str().unwrap())
        .expect("CustomFormat.xlsx parse failed");

    assert_eq!(meta.sheets.len(), 3);

    let mut data_mapping = HashMap::new();
    data_mapping.insert("DATA_KEY".to_string(), "ProfileKey".to_string());
    data_mapping.insert("MSISDN".to_string(), "MSISDN".to_string());
    data_mapping.insert("PASSWORD".to_string(), "SecurityCode".to_string());
    data_mapping.insert("DESCRIPTION".to_string(), "Note".to_string());

    let mut case_mapping = HashMap::new();
    case_mapping.insert("CASE_ID".to_string(), "CaseID".to_string());
    case_mapping.insert("CASE_NAME".to_string(), "Title".to_string());
    case_mapping.insert("ACTION_TEXT".to_string(), "ActionDescription".to_string());
    case_mapping.insert("EXPECTED_RESULT".to_string(), "ExpectedOutcome".to_string());

    let request = NormalizeWorkbookRequest {
        file_name: "CustomFormat.xlsx".to_string(),
        sheets: vec![
            SheetClassificationConfig {
                sheet_name: "Account_List".to_string(),
                classification: SheetType::TestData,
                test_data_binding: None,
                header_row_index: None,
                column_mapping: data_mapping,
            },
            SheetClassificationConfig {
                sheet_name: "Checkout_Cases".to_string(),
                classification: SheetType::TestCases,
                test_data_binding: None,
                header_row_index: None,
                column_mapping: case_mapping,
            },
            SheetClassificationConfig {
                sheet_name: "Surum_Gecmisi".to_string(),
                classification: SheetType::Ignore,
                test_data_binding: None,
                header_row_index: None,
                column_mapping: HashMap::new(),
            },
        ],
        raw_sheets: meta.sheets,
    };

    let plan = ExcelParser::normalize_workbook(request).expect("Normalization failed");

    assert_eq!(plan.test_data.len(), 2);
    assert_eq!(plan.suites.len(), 1);
    assert_eq!(plan.validation.total_imported_cases, 2);
    assert_eq!(plan.validation.total_imported_steps, 5);
    assert_eq!(plan.validation.total_test_data_records, 2);
    assert!(plan.validation.errors.is_empty());
}

#[test]
fn test_sheet_type_canonical_serde_contract() {
    // 1. Canonical uppercase snake_case
    let json_test_data = r#""TEST_DATA""#;
    let st1: SheetType = serde_json::from_str(json_test_data).expect("TEST_DATA deserialize failed");
    assert_eq!(st1, SheetType::TestData);

    let json_test_cases = r#""TEST_CASES""#;
    let st2: SheetType = serde_json::from_str(json_test_cases).expect("TEST_CASES deserialize failed");
    assert_eq!(st2, SheetType::TestCases);

    let json_ignore = r#""IGNORE""#;
    let st3: SheetType = serde_json::from_str(json_ignore).expect("IGNORE deserialize failed");
    assert_eq!(st3, SheetType::Ignore);

    let json_unknown = r#""UNKNOWN""#;
    let st4: SheetType = serde_json::from_str(json_unknown).expect("UNKNOWN deserialize failed");
    assert_eq!(st4, SheetType::Unknown);

    // 2. Compatibility aliases
    let alias1: SheetType = serde_json::from_str(r#""TESTDATA""#).expect("TESTDATA alias failed");
    assert_eq!(alias1, SheetType::TestData);

    let alias2: SheetType = serde_json::from_str(r#""TESTCASES""#).expect("TESTCASES alias failed");
    assert_eq!(alias2, SheetType::TestCases);

    // 3. Serialization outputs canonical values
    assert_eq!(serde_json::to_string(&SheetType::TestData).unwrap(), r#""TEST_DATA""#);
    assert_eq!(serde_json::to_string(&SheetType::TestCases).unwrap(), r#""TEST_CASES""#);
}

#[test]
fn test_auto_data_binding_guest_to_guest_profile() {
    // Simulation: YÃÂ¼zde sheet has GUEST_USER and POSTPAID rows
    // NON DEMOSHOP suite sheet has NO explicit testDataBinding passed
    let request = NormalizeWorkbookRequest {
        file_name: "Regression_Workbook.xlsx".to_string(),
        sheets: vec![
            SheetClassificationConfig {
                sheet_name: "YÃÂ¼zde".to_string(),
                classification: SheetType::TestData,
                test_data_binding: None,
                header_row_index: None,
                column_mapping: HashMap::new(),
            },
            SheetClassificationConfig {
                sheet_name: "GUEST USER".to_string(),
                classification: SheetType::TestCases,
                test_data_binding: None, // No manual binding! Automatic binding expected.
                header_row_index: None,
                column_mapping: HashMap::new(),
            },
        ],
        raw_sheets: vec![
            RawSheet {
                name: "YÃÂ¼zde".to_string(),
                total_rows: 3,
                total_columns: 3,
                detected_header_row: 0,
                headers: vec!["KullanÃÂ±cÃÂ± Tipi".to_string(), "OperatÃÂ¶r".to_string(), "MSISDN".to_string()],
                preview_rows: vec![
                    vec!["GUEST_USER".to_string(), "DiÃÂer OperatÃÂ¶r".to_string(), "05550000001".to_string()],
                    vec!["POSTPAID".to_string(), "Bireysel FaturalÃÂ±".to_string(), "05550000003".to_string()],
                ],
                all_rows: vec![
                    vec!["KullanÃÂ±cÃÂ± Tipi".to_string(), "OperatÃÂ¶r".to_string(), "MSISDN".to_string()],
                    vec!["GUEST_USER".to_string(), "DiÃÂer OperatÃÂ¶r".to_string(), "05550000001".to_string()],
                    vec!["POSTPAID".to_string(), "Bireysel FaturalÃÂ±".to_string(), "05550000003".to_string()],
                ],
            },
            RawSheet {
                name: "GUEST USER".to_string(),
                total_rows: 2,
                total_columns: 5,
                detected_header_row: 0,
                headers: vec!["No".to_string(), "Test Senaryo BaÃÂlÃÂ±ÃÂÃÂ±".to_string(), "Test Senaryo AlanÃÂ±".to_string(), "Test Senaryosu".to_string(), "Beklenen SonuÃÂ§".to_string()],
                preview_rows: vec![
                    vec!["TC-001".to_string(), "GiriÃÂ EkranÃÂ±".to_string(), "Login".to_string(), "Uygulama aÃÂ§ÃÂ±lÃÂ±r ve giriÃÂ butonuna basÃÂ±lÃÂ±r.".to_string(), "GiriÃÂ sayfasÃÂ± gÃÂ¶rÃÂ¼ntÃÂ¼lenir.".to_string()]
                ],
                all_rows: vec![
                    vec!["No".to_string(), "Test Senaryo BaÃÂlÃÂ±ÃÂÃÂ±".to_string(), "Test Senaryo AlanÃÂ±".to_string(), "Test Senaryosu".to_string(), "Beklenen SonuÃÂ§".to_string()],
                    vec!["TC-001".to_string(), "GiriÃÂ EkranÃÂ±".to_string(), "Login".to_string(), "Uygulama aÃÂ§ÃÂ±lÃÂ±r ve giriÃÂ butonuna basÃÂ±lÃÂ±r.".to_string(), "GiriÃÂ sayfasÃÂ± gÃÂ¶rÃÂ¼ntÃÂ¼lenir.".to_string()]
                ],
            },
        ],
    };

    let plan = ExcelParser::normalize_workbook(request).expect("Normalization failed");

    assert_eq!(plan.test_data.len(), 2);
    assert_eq!(plan.suites.len(), 1);

    let suite = &plan.suites[0];
    assert_eq!(suite.name, "GUEST USER");

    let binding = suite.data_binding.as_ref().expect("data_binding must be populated");
    assert_eq!(binding.status, BindingStatus::AutoBound);
    assert_eq!(binding.binding_method, "EXACT_NORMALIZED_PROFILE");
    assert_eq!(binding.profile.as_deref(), Some("GUEST_USER"));
    assert_eq!(binding.sub_profile.as_deref(), Some("DiÃÂer OperatÃÂ¶r"));
    assert_eq!(binding.masked_msisdn.as_deref(), Some("05******01"));
    assert_eq!(binding.source_sheet.as_deref(), Some("YÃÂ¼zde"));
    assert_eq!(binding.confidence, 1.0);
}

#[test]
fn test_single_record_unique_compatible_binding() {
    let mut fields = HashMap::new();
    fields.insert("msisdn".to_string(), "05550000004".to_string());

    let records = vec![
        TestDataRecord {
            id: "TD-001".to_string(),
            key: "GENERIC_USER".to_string(),
            source_sheet: Some("DataSheet".to_string()),
            profile: Some("GENERIC_USER".to_string()),
            sub_profile: None,
            msisdn: Some("05550000004".to_string()),
            masked_msisdn: Some(mask_msisdn("05550000004")),
            fields,
        }
    ];

    let binding = TestDataResolver::resolve_binding_for_suite("Sepet_Akislari", "Sepet_Akislari", None, &records);
    assert_eq!(binding.status, BindingStatus::AutoBound);
    assert_eq!(binding.binding_method, "UNIQUE_COMPATIBLE_RECORD");
    assert_eq!(binding.record_id.as_deref(), Some("TD-001"));
    assert_eq!(binding.masked_msisdn.as_deref(), Some("05******04"));
}

#[test]
fn test_ambiguous_data_multiple_candidates() {
    let mut f1 = HashMap::new();
    f1.insert("msisdn".to_string(), "05550000005".to_string());
    let mut f2 = HashMap::new();
    f2.insert("msisdn".to_string(), "05550000006".to_string());

    let records = vec![
        TestDataRecord {
            id: "TD-001".to_string(),
            key: "GUEST_USER".to_string(),
            source_sheet: Some("YÃÂ¼zde".to_string()),
            profile: Some("GUEST_USER".to_string()),
            sub_profile: Some("DiÃÂer OperatÃÂ¶r A".to_string()),
            msisdn: Some("05550000005".to_string()),
            masked_msisdn: Some(mask_msisdn("05550000005")),
            fields: f1,
        },
        TestDataRecord {
            id: "TD-002".to_string(),
            key: "GUEST_USER".to_string(),
            source_sheet: Some("YÃÂ¼zde".to_string()),
            profile: Some("GUEST_USER".to_string()),
            sub_profile: Some("DiÃÂer OperatÃÂ¶r B".to_string()),
            msisdn: Some("05550000006".to_string()),
            masked_msisdn: Some(mask_msisdn("05550000006")),
            fields: f2,
        },
    ];

    let binding = TestDataResolver::resolve_binding_for_suite("GUEST USER", "GUEST USER", None, &records);
    assert_eq!(binding.status, BindingStatus::AmbiguousData);
    assert_eq!(binding.binding_method, "AMBIGUOUS");
    assert_eq!(binding.candidates.len(), 2);
    assert_eq!(binding.candidates[0].masked_msisdn, "05******05");
    assert_eq!(binding.candidates[1].masked_msisdn, "05******06");
}

#[test]
fn test_unresolved_no_match() {
    let mut f1 = HashMap::new();
    f1.insert("msisdn".to_string(), "05550000004".to_string());
    let mut f2 = HashMap::new();
    f2.insert("msisdn".to_string(), "05550000007".to_string());

    let records = vec![
        TestDataRecord {
            id: "TD-001".to_string(),
            key: "POSTPAID".to_string(),
            source_sheet: Some("YÃÂ¼zde".to_string()),
            profile: Some("POSTPAID".to_string()),
            sub_profile: None,
            msisdn: Some("05550000004".to_string()),
            masked_msisdn: Some(mask_msisdn("05550000004")),
            fields: f1,
        },
        TestDataRecord {
            id: "TD-002".to_string(),
            key: "PREPAID".to_string(),
            source_sheet: Some("YÃÂ¼zde".to_string()),
            profile: Some("PREPAID".to_string()),
            sub_profile: None,
            msisdn: Some("05550000007".to_string()),
            masked_msisdn: Some(mask_msisdn("05550000007")),
            fields: f2,
        },
    ];

    let binding = TestDataResolver::resolve_binding_for_suite("EXPRESS_ORDER_FIBER", "EXPRESS_ORDER_FIBER", None, &records);
    assert_eq!(binding.status, BindingStatus::Unresolved);
    assert_eq!(binding.binding_method, "UNRESOLVED");
    assert!(binding.candidates.is_empty());
}

#[test]
fn test_msisdn_masking_privacy() {
    let masked1 = mask_msisdn("05550000001");
    assert_eq!(masked1, "05******01");
    assert!(!masked1.contains("12345"));

    let masked2 = mask_msisdn("5550000001");
    assert_eq!(masked2, "55******01");
    assert!(!masked2.contains("12345"));
}

#[test]
fn test_parse_sample_deeplink_workbook() {
    let manifest_dir = env!("CARGO_MANIFEST_DIR");
    let file_path = Path::new(manifest_dir)
        .parent()
        .unwrap()
        .join("sample_workbooks")
        .join("Sample_DeepLink_Suite.xlsx");

    let meta = ExcelParser::parse_workbook_file(file_path.to_str().unwrap())
        .expect("Sample_DeepLink_Suite.xlsx parse failed");

    assert_eq!(meta.sheets.len(), 1);
    assert_eq!(meta.sheets[0].name, "DeepLink_Scenarios");
    assert!(meta.sheets[0].total_rows >= 5);
}

#[test]
fn test_excel_parser_rejects_empty_corrupt_and_oversized_inputs() {
    // 1. Empty payload
    let empty_res = ExcelParser::parse_workbook_bytes("empty.xlsx", &[]);
    assert!(empty_res.is_err());

    // 2. Corrupt / truncated payload
    let corrupt_res = ExcelParser::parse_workbook_bytes("corrupt.xlsx", b"NOT_A_VALID_XLSX_ARCHIVE");
    assert!(corrupt_res.is_err());

    // 3. Oversized payload (> 25 MB limit)
    let huge = vec![0u8; 25 * 1024 * 1024 + 16];
    let oversized_res = ExcelParser::parse_workbook_bytes("huge.xlsx", &huge);
    assert!(oversized_res.is_err());
    assert!(oversized_res.unwrap_err().contains("güvenlik sınırını"));
}

