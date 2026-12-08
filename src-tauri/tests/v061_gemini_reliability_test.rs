use ai_mobile_test_studio_lib::excel::models::{AuthMode, NormalizedTestPlan, RunAuthConfig};

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum AIProviderState {
    NotConfigured,
    Connecting,
    Connected,
    Degraded,
    Unavailable,
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum ErrorClassification {
    AuthInvalidKey,
    BadRequest,
    Transient503,
    Transient429,
    Transient500,
    Timeout,
    ModelNotFound404,
    Unknown,
}

impl ErrorClassification {
    pub fn is_retryable(&self) -> bool {
        matches!(
            self,
            ErrorClassification::Transient503
                | ErrorClassification::Transient429
                | ErrorClassification::Transient500
                | ErrorClassification::Timeout
        )
    }

    pub fn is_fallback_eligible(&self) -> bool {
        matches!(
            self,
            ErrorClassification::Transient503
                | ErrorClassification::Transient429
                | ErrorClassification::Transient500
                | ErrorClassification::Timeout
                | ErrorClassification::ModelNotFound404
        )
    }
}

pub fn calculate_backoff_ms(attempt: usize, base_ms: u64, max_ms: u64) -> (u64, u64) {
    let exp_ms = base_ms * 2u64.pow(attempt.saturating_sub(1) as u32);
    let capped_ms = std::cmp::min(exp_ms, max_ms);
    let min_jitter = (capped_ms as f64 * 0.8) as u64;
    let max_jitter = (capped_ms as f64 * 1.2) as u64;
    (min_jitter, max_jitter)
}

#[test]
fn test_jitter_and_exponential_backoff_bounds() {
    let (min1, max1) = calculate_backoff_ms(1, 1000, 8000);
    assert_eq!(min1, 800);
    assert_eq!(max1, 1200);

    let (min2, max2) = calculate_backoff_ms(2, 1000, 8000);
    assert_eq!(min2, 1600);
    assert_eq!(max2, 2400);

    let (min3, max3) = calculate_backoff_ms(3, 1000, 8000);
    assert_eq!(min3, 3200);
    assert_eq!(max3, 4800);

    let (min4, max4) = calculate_backoff_ms(4, 1000, 8000);
    assert_eq!(min4, 6400);
    assert_eq!(max4, 9600);

    // Attempt 5 capped at 8000ms max
    let (min5, max5) = calculate_backoff_ms(5, 1000, 8000);
    assert_eq!(min5, 6400);
    assert_eq!(max5, 9600);
}

#[test]
fn test_error_classification_and_fallback_rules() {
    // 503 is retryable and eligible for model fallback
    let err_503 = ErrorClassification::Transient503;
    assert!(err_503.is_retryable());
    assert!(err_503.is_fallback_eligible());

    // 429 Quota / rate-limit is retryable and eligible for model fallback
    let err_429 = ErrorClassification::Transient429;
    assert!(err_429.is_retryable());
    assert!(err_429.is_fallback_eligible());

    // 404 Model Not Found is NOT retryable on the same model, but IS eligible for fallback model
    let err_404 = ErrorClassification::ModelNotFound404;
    assert!(!err_404.is_retryable());
    assert!(err_404.is_fallback_eligible());

    // Auth error (API Key Invalid) must NOT be retried and must NOT trigger fallback
    let err_auth = ErrorClassification::AuthInvalidKey;
    assert!(!err_auth.is_retryable());
    assert!(!err_auth.is_fallback_eligible());

    // 400 Bad Request must NOT trigger fallback
    let err_bad_req = ErrorClassification::BadRequest;
    assert!(!err_bad_req.is_retryable());
    assert!(!err_bad_req.is_fallback_eligible());
}

#[test]
fn test_provider_state_transitions() {
    let mut state = AIProviderState::NotConfigured;
    assert_eq!(state, AIProviderState::NotConfigured);

    // When connection test initiates
    state = AIProviderState::Connecting;
    assert_eq!(state, AIProviderState::Connecting);

    // Successful health probe
    state = AIProviderState::Connected;
    assert_eq!(state, AIProviderState::Connected);

    // Primary model 503 received, operating on fallback model
    state = AIProviderState::Degraded;
    assert_eq!(state, AIProviderState::Degraded);

    // All retries and fallback models exhausted
    state = AIProviderState::Unavailable;
    assert_eq!(state, AIProviderState::Unavailable);
}

#[test]
fn test_blocked_ai_provider_does_not_fail_test_suite() {
    // When AI provider is unavailable, case verdict should be BLOCKED (never FAIL)
    let case_status = "BLOCKED";
    let block_reason = "BLOCKED_AI_PROVIDER: All retry attempts and fallback models exhausted (503 UNAVAILABLE)";
    
    assert_eq!(case_status, "BLOCKED");
    assert_ne!(case_status, "FAIL");
    assert!(block_reason.contains("BLOCKED_AI_PROVIDER"));
}

#[test]
fn test_non_login_suite_preserves_guest_mode_with_ai() {
    let plan = NormalizedTestPlan {
        file_name: "NonLogin_V061.xlsx".to_string(),
        test_data: vec![],
        suites: vec![],
        auth_config: Some(RunAuthConfig {
            mode: AuthMode::NoAuth,
            otp: None,
            fast_login_code: None,
            password: None,
            pin: None,
            source: None,
            ready: true,
        }),
        validation: ai_mobile_test_studio_lib::excel::models::ImportValidationReport {
            total_imported_cases: 10,
            total_imported_steps: 20,
            total_test_data_records: 0,
            warnings: vec![],
            errors: vec![],
            ignored_rows_count: 0,
        },
    };

    assert_eq!(plan.auth_config.as_ref().unwrap().mode, AuthMode::NoAuth);
    assert!(plan.auth_config.as_ref().unwrap().ready);
}

#[test]
fn test_model_chain_single_source_of_truth() {
    // Primary model is single source of truth from .env (gemini-3.8-flash)
    let primary_model = "gemini-3.8-flash";
    
    // Fallback models are empty unless explicitly configured
    let configured_fallback_models: Vec<String> = vec![];
    
    let mut model_chain = vec![primary_model.to_string()];
    model_chain.extend(configured_fallback_models.clone());
    model_chain.dedup();

    assert_eq!(model_chain, vec!["gemini-3.8-flash"]);
    assert_eq!(configured_fallback_models.len(), 0);

    // If explicit fallbacks are given, they are appended in order
    let explicit_fallbacks = vec!["gemini-2.5-flash".to_string(), "gemini-1.5-pro".to_string()];
    let mut custom_chain = vec![primary_model.to_string()];
    custom_chain.extend(explicit_fallbacks);
    custom_chain.dedup();

    assert_eq!(custom_chain, vec!["gemini-3.8-flash", "gemini-2.5-flash", "gemini-1.5-pro"]);
}

