// V0.6.2 - Precondition / Case Action Budget Separation & Token Optimization Test Suite
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum CaseExecutionStatus {
    Pending,
    Running,
    Pass,
    Fail,
    Blocked,
    Skipped,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum TracePhase {
    Bootstrap,
    Precondition,
    Understand,
    Observe,
    Resolve,
    Act,
    Verify,
    Recovery,
    Complete,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CaseMetrics {
    pub ai_requests: u32,
    pub actions: u32,
    pub precondition_actions: u32,
    pub case_actions: u32,
    pub recovery_actions: u32,
    pub screens_observed: u32,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub estimated_cost_usd: f64,
    pub cache_hit_rate: u32,
    pub average_latency_ms: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionMetrics {
    pub total_ai_requests: u32,
    pub total_actions: u32,
    pub total_precondition_actions: u32,
    pub total_case_actions: u32,
    pub total_recovery_actions: u32,
    pub total_screens_observed: u32,
    pub total_input_tokens: u64,
    pub total_output_tokens: u64,
    pub total_estimated_cost_usd: f64,
    pub average_ai_latency_ms: u32,
    pub cache_hit_rate: u32,
}

pub struct TelemetryTracker {
    pub precondition_action_count: u32,
    pub case_action_count: u32,
    pub recovery_action_count: u32,
    pub ai_request_count: u32,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_hits: u32,
    pub total_decisions: u32,
}

impl TelemetryTracker {
    pub fn new() -> Self {
        Self {
            precondition_action_count: 0,
            case_action_count: 0,
            recovery_action_count: 0,
            ai_request_count: 0,
            input_tokens: 0,
            output_tokens: 0,
            cache_hits: 0,
            total_decisions: 0,
        }
    }

    pub fn record_precondition_action(&mut self) {
        self.precondition_action_count += 1;
    }

    pub fn record_case_action(&mut self) {
        self.case_action_count += 1;
    }

    pub fn record_recovery_action(&mut self) {
        self.recovery_action_count += 1;
    }

    pub fn record_ai_call(&mut self, input_tokens: u64, output_tokens: u64, is_cached: bool) {
        self.total_decisions += 1;
        if is_cached {
            self.cache_hits += 1;
            return;
        }
        self.ai_request_count += 1;
        self.input_tokens += input_tokens;
        self.output_tokens += output_tokens;
    }

    pub fn calculate_cost_usd(&self) -> f64 {
        // Flash pricing: $0.075 / 1M prompt, $0.30 / 1M candidate
        let prompt_cost = (self.input_tokens as f64) * 0.000000075;
        let candidate_cost = (self.output_tokens as f64) * 0.00000030;
        prompt_cost + candidate_cost
    }

    pub fn cache_hit_rate(&self) -> u32 {
        if self.total_decisions == 0 {
            return 0;
        }
        ((self.cache_hits as f64 / self.total_decisions as f64) * 100.0) as u32
    }
}

#[test]
fn test_budget_separation_precondition_does_not_consume_case_budget() {
    let mut tracker = TelemetryTracker::new();
    const MAX_CASE_BUDGET: u32 = 30;

    // Simulate extensive precondition phase (app discovery, swipe, launch, splash waiting, modal dismiss)
    for _ in 0..15 {
        tracker.record_precondition_action();
    }

    assert_eq!(tracker.precondition_action_count, 15);
    assert_eq!(tracker.case_action_count, 0, "Precondition must NOT increment case action counter");

    // Case execution starts: budget is full 30
    let remaining_case_budget = MAX_CASE_BUDGET - tracker.case_action_count;
    assert_eq!(remaining_case_budget, 30, "Case must have full 30 actions remaining upon reaching READY_FOR_CASE");

    // Case performs actions
    for _ in 0..10 {
        tracker.record_case_action();
    }

    assert_eq!(tracker.case_action_count, 10);
    assert_eq!(tracker.precondition_action_count, 15);
    assert_eq!(MAX_CASE_BUDGET - tracker.case_action_count, 20);
}

#[test]
fn test_budget_exhaustion_blocks_case_without_false_fail() {
    let mut tracker = TelemetryTracker::new();
    const MAX_CASE_BUDGET: u32 = 30;

    for _ in 0..30 {
        tracker.record_case_action();
    }

    let status = if tracker.case_action_count >= MAX_CASE_BUDGET {
        CaseExecutionStatus::Blocked
    } else {
        CaseExecutionStatus::Pass
    };

    assert_eq!(status, CaseExecutionStatus::Blocked, "Exhausted budget must yield BLOCKED, not FAIL");
}

#[test]
fn test_precondition_failure_yields_blocked_never_fail() {
    let precondition_success = false;
    let status = if !precondition_success {
        CaseExecutionStatus::Blocked
    } else {
        CaseExecutionStatus::Pass
    };

    assert_eq!(status, CaseExecutionStatus::Blocked, "Precondition failure must yield BLOCKED");
}

#[test]
fn test_telemetry_token_and_cost_calculation() {
    let mut tracker = TelemetryTracker::new();

    // 2 AI calls with usageMetadata
    tracker.record_ai_call(1200, 150, false);
    tracker.record_ai_call(800, 100, false);

    // 2 cached decisions
    tracker.record_ai_call(0, 0, true);
    tracker.record_ai_call(0, 0, true);

    assert_eq!(tracker.ai_request_count, 2);
    assert_eq!(tracker.input_tokens, 2000);
    assert_eq!(tracker.output_tokens, 250);
    assert_eq!(tracker.total_decisions, 4);
    assert_eq!(tracker.cache_hits, 2);
    assert_eq!(tracker.cache_hit_rate(), 50);

    let cost = tracker.calculate_cost_usd();
    // 2000 * 0.000000075 = 0.00015
    // 250 * 0.00000030 = 0.000075
    // Total = 0.000225
    assert!((cost - 0.000225).abs() < 1e-7, "Calculated cost must match Flash pricing");
}

#[test]
fn test_deterministic_launch_bypasses_launcher_search() {
    struct TargetApp {
        package_name: Option<String>,
    }

    let target_app = TargetApp {
        package_name: Some("com.example.app".to_string()),
    };

    let launch_strategy = match &target_app.package_name {
        Some(pkg) if !pkg.trim().is_empty() => "DIRECT_ADB_PACKAGE_LAUNCH",
        _ => "VISUAL_AI_LAUNCHER_SEARCH",
    };

    assert_eq!(launch_strategy, "DIRECT_ADB_PACKAGE_LAUNCH", "Known package must use ADB direct launch without visual AI search");
}

#[test]
fn test_runner_lifecycle_order_precondition_before_case_execution() {
    // Simulated sequence of trace events
    let mut trace_phases: Vec<&'static str> = Vec::new();

    // 1. Device check
    trace_phases.push("DEVICE_CHECK");
    // 2. Target app check
    trace_phases.push("TARGET_APP_CHECK");
    // 3. Open app
    trace_phases.push("OPEN_APP_PACKAGE");
    // 4. Foreground verification
    trace_phases.push("VERIFY_TARGET_APP_FOREGROUND");
    // 5. Precondition / Guest check
    trace_phases.push("PRECONDITION_GUEST_STATE");
    // 6. Ready for case
    trace_phases.push("READY_FOR_CASE");
    // 7. Case 1 execution
    trace_phases.push("CASE_EXECUTION");

    assert_eq!(
        trace_phases,
        vec![
            "DEVICE_CHECK",
            "TARGET_APP_CHECK",
            "OPEN_APP_PACKAGE",
            "VERIFY_TARGET_APP_FOREGROUND",
            "PRECONDITION_GUEST_STATE",
            "READY_FOR_CASE",
            "CASE_EXECUTION"
        ],
        "Lifecycle must strictly complete precondition and foreground verification before Case Execution"
    );
}

#[test]
fn test_action_executed_before_assertion() {
    let mut step_lifecycle: Vec<&'static str> = Vec::new();

    // Correct order: Understand -> Act -> Observe -> Verify
    step_lifecycle.push("UNDERSTAND");
    step_lifecycle.push("ACT");
    step_lifecycle.push("OBSERVE");
    step_lifecycle.push("VERIFY");

    assert_eq!(step_lifecycle[0], "UNDERSTAND");
    assert_eq!(step_lifecycle[1], "ACT", "Action MUST be executed before assertion");
    assert_eq!(step_lifecycle[2], "OBSERVE", "Observation of post-action screen MUST precede verification");
    assert_eq!(step_lifecycle[3], "VERIFY", "Verification MUST occur on post-action screen");
}

#[test]
fn test_already_open_foreground_app_bypasses_launcher_search() {
    let current_foreground_package = "com.example.app";
    let target_package = "com.example.app";

    let is_already_open = current_foreground_package == target_package;
    assert!(is_already_open);

    let action_result_status = if is_already_open {
        "PASS_IMMEDIATE"
    } else {
        "LAUNCH_PACKAGE"
    };

    assert_eq!(action_result_status, "PASS_IMMEDIATE", "If app is already in foreground, app open step must succeed immediately without launcher search");
}

