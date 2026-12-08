use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawSheet {
    pub name: String,
    pub total_rows: usize,
    pub total_columns: usize,
    pub detected_header_row: usize,
    pub headers: Vec<String>,
    pub preview_rows: Vec<Vec<String>>,
    pub all_rows: Vec<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkbookMetadata {
    pub file_name: String,
    pub file_size_bytes: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_path: Option<String>,
    pub sheets: Vec<RawSheet>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum SheetType {
    #[serde(alias = "TESTDATA")]
    TestData,
    #[serde(alias = "TESTCASES")]
    TestCases,
    #[serde(alias = "IGNORE")]
    Ignore,
    #[serde(alias = "UNKNOWN")]
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetClassificationConfig {
    pub sheet_name: String,
    pub classification: SheetType,
    pub test_data_binding: Option<String>,
    pub header_row_index: Option<usize>,
    pub column_mapping: HashMap<String, String>, // Concept -> Column Name in Excel
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum BindingStatus {
    AutoBound,
    AmbiguousData,
    #[default]
    Unresolved,
    Manual,
    NotRequired,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TestDataCandidate {
    pub record_id: String,
    pub key: String,
    pub profile: Option<String>,
    pub sub_profile: Option<String>,
    pub masked_msisdn: String,
    pub confidence: f32,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TestDataBinding {
    pub status: BindingStatus,
    pub source_sheet: Option<String>,
    pub profile_key: Option<String>,
    pub profile: Option<String>,
    pub sub_profile: Option<String>,
    pub record_id: Option<String>,
    pub masked_msisdn: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub raw_msisdn: Option<String>,
    pub msisdn: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pin: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub otp: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fast_login_code: Option<String>,
    #[serde(default)]
    pub binding_mode: Option<String>,
    pub binding_method: String,
    pub confidence: f32,
    #[serde(default)]
    pub candidates: Vec<TestDataCandidate>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestDataRecord {
    pub id: String,
    pub key: String,
    pub source_sheet: Option<String>,
    pub profile: Option<String>,
    pub sub_profile: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub msisdn: Option<String>,
    pub masked_msisdn: Option<String>,
    pub fields: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestStep {
    pub order: u32,
    pub original_action_text: String,
    pub original_expected_result: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_data: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub excel_row_number: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestCase {
    pub id: String,
    pub name: String,
    pub precondition: Option<String>,
    pub description: Option<String>,
    pub priority: Option<String>,
    pub tag: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_data: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_sheet: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub excel_row_number: Option<usize>,
    pub steps: Vec<TestStep>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestSuite {
    pub id: String,
    pub name: String,
    pub source_sheet: String,
    pub test_data_binding: Option<String>,
    pub data_binding: Option<TestDataBinding>,
    pub cases: Vec<TestCase>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportValidationReport {
    pub total_imported_cases: usize,
    pub total_imported_steps: usize,
    pub total_test_data_records: usize,
    pub warnings: Vec<String>,
    pub errors: Vec<String>,
    pub ignored_rows_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum AuthMode {
    #[default]
    AutoDetect,
    Otp,
    FastLogin,
    Password,
    NoAuth,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RunAuthConfig {
    pub mode: AuthMode,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub otp: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fast_login_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>, // "EXCEL", "MANUAL", "MIXED"
    #[serde(default)]
    pub ready: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NormalizedTestPlan {
    pub file_name: String,
    pub test_data: Vec<TestDataRecord>,
    pub suites: Vec<TestSuite>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth_config: Option<RunAuthConfig>,
    pub validation: ImportValidationReport,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NormalizeWorkbookRequest {
    pub file_name: String,
    pub sheets: Vec<SheetClassificationConfig>,
    pub raw_sheets: Vec<RawSheet>,
}
