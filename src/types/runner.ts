import { Device } from './device';
import { TestCase, TestSuite, TestDataBinding, RuntimeCredentials, RunAuthConfig } from './excel';
import type { CompiledCase, CompiledPlan, Step as DslStep } from '../engine/dsl/types';

export type TestExecutionStatus =
  | 'IDLE'
  | 'BOOTSTRAPPING'
  | 'BLOCKED_MANUAL_AUTH'
  | 'DEVICE_SETUP_BLOCKED'
  | 'BLOCKED'
  | 'RUNNING'
  | 'PAUSING'
  | 'PAUSED'
  | 'RESUMING'
  | 'FINISHING'
  | 'FINISHED'
  | 'STOPPING'
  | 'STOPPED'
  | 'COMPLETED'
  | 'FAILED'
  | 'ABORTED';

export type CaseExecutionStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'PASS'
  | 'FAIL'
  | 'ERROR'
  | 'BLOCKED'
  | 'SKIPPED'
  | 'NOT_RUN'
  | 'NOT_APPLICABLE'
  | 'EXCLUDED'
  | 'NEEDS_DATA'
  | 'MANUAL_AUTH_REQUIRED'
  | 'SKIPPED_UNSUPPORTED'
  | 'STOPPED_AT_PAYMENT_GATE'
  | 'LOGIN_FAILED'
  | 'AUTH_PREREQUISITE_BLOCKED'
  | 'LINK_RESOLUTION_FAILED'
  | 'BROWSER_FALLBACK'
  | 'APP_CHOOSER_DISPLAYED'
  | 'WRONG_PACKAGE'
  | 'WRONG_DESTINATION'
  | 'ASSERTION_FAILED'
  | 'TIMEOUT'
  | 'DESTINATION_VERIFIED'
  | 'DEVICE_SETUP_BLOCKED';
export type StepExecutionStatus = 'PENDING' | 'RUNNING' | 'PASS' | 'FAIL' | 'BLOCKED' | 'SKIPPED';

export type StepKind = 'SIMPLE_ACTION' | 'COMPOSITE_GOAL' | 'NEEDS_AI' | 'DSL_STEP';
export type ExecutionMethod = 'INSPECTOR' | 'E2E_AI' | 'HYBRID';

export type TracePhase =
  | 'ENRICH'
  | 'PLAN'
  | 'UNDERSTAND'
  | 'OBSERVE'
  | 'RESOLVE'
  | 'ACT'
  | 'WAIT'
  | 'VERIFY'
  | 'RESULT'
  | 'STATE'
  | 'PRECONDITION'
  | 'RECOVERY';

export interface LiveExecutionTraceItem {
  id: string;
  phase: TracePhase;
  title: string;
  detail?: string;
  status: 'SUCCESS' | 'RUNNING' | 'FAILED' | 'WARNING' | 'INFO';
  confidence?: number;
  timestamp: number;
}

export interface CompositeSubTask {
  id: string;
  name: string;
  phase: string;
  status: 'PENDING' | 'RUNNING' | 'SUCCESS' | 'FAILED' | 'BLOCKED';
  detail?: string;
}

export interface CompositeGoal {
  goalDescription: string;
  targetScope?: string;
  strategy: string;
  subTasks: CompositeSubTask[];
}

export type LinkIsolationMode = 'PRESERVE_SESSION' | 'COLD_START';

export type SessionDetectionState = 'AUTHENTICATED' | 'AUTH_REQUIRED' | 'SESSION_UNKNOWN';

export type AuthScreenState =
  | 'LOGGED_OUT_WELCOME'
  | 'LOGIN_FORM'
  | 'OTP_FORM'
  | 'AUTHENTICATED_MATCHED'
  | 'AUTHENTICATED_DIFFERENT'
  | 'AUTHENTICATED_UNKNOWN'
  | 'UNKNOWN_SCREEN';

export type BootstrapStepId =
  | 'DEVICE_CHECK'
  | 'APP_CHECK'
  | 'APP_LAUNCH'
  | 'SESSION_CHECK'
  | 'LOGIN_IF_REQUIRED'
  | 'READY_STATE_VERIFY';

export type BootstrapStepStatus = 'PENDING' | 'RUNNING' | 'SUCCESS' | 'FAILED' | 'BLOCKED_MANUAL_AUTH' | 'SKIPPED';

export interface BootstrapStep {
  id: BootstrapStepId;
  label: string;
  status: BootstrapStepStatus;
  message?: string;
  timestamp?: number;
}

export interface BootstrapState {
  isActive: boolean;
  status: 'IDLE' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'BLOCKED_MANUAL_AUTH';
  currentStepId?: BootstrapStepId;
  sessionDetected?: SessionDetectionState;
  steps: BootstrapStep[];
  errorMessage?: string;
}

export interface TargetAppConfig {
  appName: string;
  packageName: string;
  displayName?: string;
  apkPath?: string;
  launchActivity?: string;
  clearAppStateOnLaunch?: boolean;
  platform: 'ANDROID';
}

import { ExecutionEvidence, RecordingMetadata, DiscoveredCandidate, EnrichedTestCase } from './agent';

export interface ExecutableStep {
  order: number;
  kind?: StepKind;
  executionMethod?: ExecutionMethod;
  methodReason?: string;
  semanticTarget?: string;
  compositeGoal?: CompositeGoal;
  originalActionText: string;
  originalExpectedResult?: string;
  targetData?: string;
  excelRow?: number;
  excelRowNumber?: number;
  dslStep?: DslStep;
  enrichedPlan?: EnrichedTestCase;
  status: StepExecutionStatus;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  errorMessage?: string;
  screenshotPath?: string;
  trace?: LiveExecutionTraceItem[];
  evidence?: ExecutionEvidence[];
  candidates?: DiscoveredCandidate[];
}

import { CaseMetrics, SessionMetrics } from '../services/agent/telemetryService';
import { LinkExecutionSubResult, FinalCaseOutcome } from './linkTest';

export interface ExecutableTestCaseItem {
  id: string; // e.g. "TC-001" or "DL_1"
  testCaseId?: string;
  name: string;
  originalCaseId?: string;
  suiteId: string;
  suiteName: string;
  precondition?: string;
  description?: string;
  priority?: string;
  tag?: string;
  targetData?: string;
  targetDataPassword?: string; // Secret in memory only
  segment?: string;
  appLinkUri?: string;
  deepLinkUri?: string;
  expectedDestination?: string;
  requiresLogin?: boolean;
  authRequirementAmbiguous?: boolean;
  appLinkResult?: LinkExecutionSubResult;
  deepLinkResult?: LinkExecutionSubResult;
  overallResult?: FinalCaseOutcome | string;
  status: CaseExecutionStatus;
  failureType?: 'ACTION' | 'VERIFY';
  steps: ExecutableStep[];
  compiledCase?: CompiledCase;
  enrichedPlan?: EnrichedTestCase;
  dataBinding?: TestDataBinding;
  errorMessage?: string;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  evidence?: ExecutionEvidence[];
  metrics?: CaseMetrics;
  sourceSheet?: string;
  excelRowNumber?: number;
  testType?: 'SCENARIO' | 'DEEP_LINK';
  deepLinkMeta?: {
    shortUri?: string;
    appUri?: string;
    appLinkUri?: string;
    deepLinkUri?: string;
    activeUri: string;
    uriType: 'SHORT_LINK' | 'APP_LINK' | 'BOTH';
    segment: string;
    notes: string;
    expectedDestination: string;
    requiresLogin: boolean;
    authRequirementAmbiguous?: boolean;
    maskedTargetData?: string;
    targetAccount?: string;
    targetDataPassword?: string;
    hasTargetDataPassword?: boolean;
    resolvedPackage?: string;
    resolvedActivity?: string;
    browserFallbackDetected?: boolean;
    chooserDetected?: boolean;
    authStatus?: string;
    appLinkStatus?: CaseExecutionStatus | string;
    appLinkDurationMs?: number;
    appLinkError?: string;
    appLinkScreenshot?: string;
    appLinkResult?: LinkExecutionSubResult;
    deepLinkStatus?: CaseExecutionStatus | string;
    deepLinkDurationMs?: number;
    deepLinkError?: string;
    deepLinkScreenshot?: string;
    deepLinkResult?: LinkExecutionSubResult;
    overallResult?: FinalCaseOutcome | string;
    verifiedAccountMsisdn?: string;
    authenticatedAccount?: string;
    sessionVerifiedAt?: number;
  };
}

export interface TestRunSession {
  runId: string;
  fileName: string;
  targetApp: TargetAppConfig;
  selectedDevice: Device | null;
  runtimeCredentials?: RuntimeCredentials;
  authConfig?: RunAuthConfig;
  linkIsolationMode?: LinkIsolationMode;
  verifiedAccountMsisdn?: string;
  authenticatedAccount?: string;
  sessionVerifiedAt?: number;
  activeLiveTrace?: LiveExecutionTraceItem[];
  suites: TestSuite[];
  testCases: ExecutableTestCaseItem[];
  compiledPlan?: CompiledPlan;
  currentSuiteIndex: number;
  currentCaseIndex: number;
  currentStepIndex: number;
  status: TestExecutionStatus;
  bootstrapState: BootstrapState;
  recordingMetadata?: RecordingMetadata;
  cleanLaunch?: boolean;
  startedAt?: string;
  completedAt?: string;
  startTimeMs?: number;
  endTimeMs?: number;
  durationMs?: number;
  sessionMetrics?: SessionMetrics;
  executionEngine?: 'E2E' | 'NATIVE';
  executionLedger?: CaseEvidenceLedgerItem[];
  artifactManifest?: RunArtifactManifest;
  originalWorkbookPath?: string;
  stats: {
    total: number;
    pending: number;
    running: number;
    passed: number;
    failed: number;
    errors?: number;
    blocked: number;
    skipped: number;
  };
}

// ==========================================
// Scenario Interpreter Contract (V0.4+)
// ==========================================

export interface InterpretedAction {
  actionType: 'TAP' | 'INPUT_TEXT' | 'SWIPE' | 'WAIT' | 'KEY_EVENT' | 'LAUNCH_APP' | 'BACK' | 'HOME';
  targetElement?: {
    text?: string;
    resourceId?: string;
    contentDesc?: string;
    className?: string;
  };
  params?: Record<string, any>;
  description: string;
}

export interface InterpretedAssertion {
  assertionType: 'ELEMENT_EXISTS' | 'ELEMENT_NOT_EXISTS' | 'TEXT_MATCH' | 'SCREEN_CHANGE';
  targetElement?: {
    text?: string;
    resourceId?: string;
    contentDesc?: string;
  };
  expectedValue?: string;
  description: string;
}

export interface ExecutableTestCase {
  caseId: string;
  name: string;
  originalActionText: string;
  originalExpectedResult?: string;
  actions: InterpretedAction[];
  assertions: InterpretedAssertion[];
  interpretationStatus: 'DETERMINISTIC_READY' | 'NEEDS_AI' | 'AMBIGUOUS' | 'FAILED';
  confidence: number;
  needsAi: boolean;
}

export interface ScenarioInterpreter {
  interpretTestCase(
    testCase: TestCase,
    dataBinding?: TestDataBinding,
    screenContext?: any
  ): Promise<ExecutableTestCase>;
}

// ==========================================
// Phase G: Evidence Ledger & Reporting Types
// ==========================================

export interface StepEvidenceLedgerItem {
  order: number;
  actionText: string;
  expectedResult?: string;
  targetDataMasked?: string;
  inputDataSource?: string;
  executedActions: string[];
  executionEngine: ExecutionMethod;
  engineReason?: string;
  screenBefore?: string;
  screenAfter?: string;
  status: StepExecutionStatus;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  failureReason?: string;
  screenshotPath?: string;
  verificationEvidence?: string;
}

export interface CaseEvidenceLedgerItem {
  workbookName?: string;
  sheetName?: string;
  excelRowNumber?: number;
  caseId: string;
  originalCaseId?: string;
  caseName: string;
  originalActionText: string;
  originalExpectedResult?: string;
  targetDataMasked?: string;
  inputDataSource?: string;
  executedActions: string[];
  executionEngine: ExecutionMethod;
  screenBefore?: string;
  screenAfter?: string;
  verificationEvidence?: string;
  status: CaseExecutionStatus;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  failureReason?: string;
  failureScreenshot?: string;
  videoTimestamp?: string;
  steps: StepEvidenceLedgerItem[];
  // Phase J.3 Deep Link corporate export fields
  isDeepLinkCase?: boolean;
  appLinkStatus?: string;
  appLinkFailureReason?: string;
  appLinkDurationMs?: number;
  deepLinkStatus?: string;
  deepLinkFailureReason?: string;
  deepLinkDurationMs?: number;
  overallStatus?: string;
  authSessionStatus?: string;
  evidenceReference?: string;
}

export interface RunArtifactManifest {
  runId: string;
  runDir: string;
  originalWorkbookPath?: string;
  resultsWorkbookPath?: string;
  executionJsonPath?: string;
  executionLogPath?: string;
  videoDir?: string;
  screenshotsDir?: string;
  videoFiles: string[];
  screenshots: string[];
}

export interface HistoricalRunSummary {
  runId: string;
  runDir: string;
  timestampMs: number;
  formattedDate: string;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  blockedCases: number;
  skippedCases: number;
  durationMs?: number;
  status: 'COMPLETED' | 'FAILED' | 'PARTIAL' | 'RUNNING' | string;
  workbookName?: string;
  sheetName?: string;
  resultsWorkbookPath?: string;
  executionJsonPath?: string;
  videoFiles: string[];
  screenshots: string[];
}
