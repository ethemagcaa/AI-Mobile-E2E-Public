import { ScreenModel } from './inspector';
import { TestDataBinding, RunAuthConfig, TestCase } from './excel';

export type StructuredActionType = 'TAP' | 'TYPE' | 'SWIPE' | 'BACK' | 'WAIT' | 'OPEN_APP';

export type TargetStrategy = 'ELEMENT_CANDIDATE' | 'SEMANTIC' | 'TEXT' | 'RESOURCE_ID' | 'BOUNDS' | 'INDEX';

export interface StructuredActionTarget {
  strategy: TargetStrategy;
  elementId?: string;
  semanticDescription?: string;
  text?: string;
  resourceId?: string;
  bounds?: [number, number, number, number]; // [x1, y1, x2, y2]
  confidence?: number;
}

export interface SwipeCoordinates {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  durationMs?: number;
}

export interface StructuredAction {
  type: StructuredActionType;
  target?: StructuredActionTarget;
  text?: string;
  valueRef?: string;
  swipeParams?: SwipeCoordinates;
  swipe?: { direction?: 'UP' | 'DOWN' | 'LEFT' | 'RIGHT'; distance?: number };
  direction?: 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';
  waitMs?: number;
  reason: string;
  confidence: number;
}

export interface ScreenHistoryItem {
  timestamp: number;
  packageName: string;
  elementCount: number;
  summary: string;
  fingerprint?: string;
  keyElements?: string[];
}

export interface ExecutionEvidence {
  id: string;
  timestamp: number;
  actionText: string;
  action: StructuredAction;
  beforeScreenSummary: string;
  afterScreenSummary?: string;
  resolvedTarget?: string;
  confidence: number;
  expectedResult?: string;
  verificationResult?: {
    passed: boolean;
    reason: string;
    details?: string;
  };
  screenshotPath?: string;
  evidenceType: 'STEP' | 'FAIL' | 'RECOVERY' | 'COMPOSITE_CANDIDATE';
}

export interface DiscoveredCandidate {
  id: string;
  index: number;
  text: string;
  contentDescription?: string;
  resourceId?: string;
  className?: string;
  bounds: [number, number, number, number];
  semanticRole?: string;
  tested: boolean;
  status?: 'PENDING' | 'SUCCESS' | 'FAILED' | 'SKIPPED';
  destinationSummary?: string;
}

export interface AgentPlan {
  goalType: 'COMPOSITE_ITERATION' | 'EXPLORATION' | 'VERIFICATION' | 'FALLBACK' | 'ATOMIC_SEQUENCE' | 'SCENARIO_PLAN';
  goalSummary: string;
  targetScope?: string;
  discoveredCandidates: DiscoveredCandidate[];
  atomicActions?: StructuredAction[];
  subtasks: {
    id: string;
    description: string;
    status: 'PENDING' | 'RUNNING' | 'SUCCESS' | 'FAILED' | 'BLOCKED';
    expectedOutcome?: string;
  }[];
  estimatedActionBudget: number;
}

export interface AgentStepDecision {
  action: StructuredAction | null;
  isFinished: boolean;
  verdict?: 'PASS' | 'FAIL' | 'BLOCKED' | 'NEEDS_REVIEW';
  verdictReason?: string;
  nextSubtaskId?: string;
}

export interface StructuredActionDecision {
  decision: 'ACT' | 'VERIFY' | 'PASS' | 'FAIL' | 'BLOCKED' | 'RECOVER' | 'FINISH';
  action?: StructuredAction | null;
  reason: string;
  expectedScreenChange?: string;
  confidence: number;
}

export interface VerificationResult {
  isVerified: boolean;
  verdict: 'PASS' | 'FAIL' | 'BLOCKED' | 'INCONCLUSIVE';
  reason: string;
  confidence: number;
  actualObservation: string;
}

export interface FailureAnalysis {
  rootCause: string;
  recoveryLevelSuggested: 1 | 2 | 3 | 4 | 5;
  isRetryable: boolean;
  recommendedAction?: StructuredAction;
}

export interface ScreenAnalysisResult {
  screenType: 'GUEST_HOME' | 'LOGIN' | 'FAST_LOGIN' | 'AUTHENTICATED_HOME' | 'MODAL' | 'LIST' | 'FORM' | 'UNKNOWN';
  screenSummary: string;
  actionableCount: number;
  keyElements: string[];
  safeBoundaryTriggered?: boolean;
}

export interface TestPlanIntent {
  suiteIntent: string;
  authenticationRequirement: 'REQUIRED' | 'NOT_REQUIRED' | 'CONDITIONAL' | 'UNKNOWN';
  preferredAuthenticationMethod: 'AUTO' | 'FAST_LOGIN' | 'OTP' | 'PASSWORD' | 'NONE';
  requiredUserState: 'LOGGED_OUT' | 'AUTHENTICATED' | 'GUEST' | 'ANY';
  requiredTestDataProfile?: string;
  startingGoal: string;
  testScopeSummary: string;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  confidence: number;
}

export interface TestPlanAnalysisInput {
  fileName: string;
  selectedSuites: string[];
  testCases: {
    id: string;
    name: string;
    precondition?: string;
    description?: string;
    steps: { order: number; actionText: string; expectedResult?: string }[];
  }[];
  availableTestDataProfiles?: string[];
  authModeConfigured?: string;
  availableCredentials?: string[];
}

export interface AgentContext {
  originalActionText: string;
  originalExpectedResult?: string;
  currentScreenshotPath?: string;
  currentScreenshotBase64?: string;
  currentUIHierarchy?: string;
  currentScreen: ScreenModel;
  testDataBinding?: Partial<TestDataBinding>;
  authConfig?: RunAuthConfig;
  screenHistory: ScreenHistoryItem[];
  previousActions: StructuredAction[];
  currentGoal?: string;
  currentSubtask?: string;
  executionEvidence: ExecutionEvidence[];
  actionBudgetRemaining: number;
  discoveredCandidates?: DiscoveredCandidate[];
  activeCandidateIndex?: number;
  homeScreenModel?: ScreenModel;
}

export type WaitStrategyType =
  | 'WAIT_FOR_UI_STABLE'
  | 'WAIT_FOR_SCREEN_CHANGE'
  | 'WAIT_FOR_ELEMENT'
  | 'WAIT_FOR_ELEMENT_DISAPPEAR'
  | 'WAIT_FOR_TEXT'
  | 'WAIT_FOR_DIALOG'
  | 'WAIT_FOR_ACTIVITY';

export interface WaitStrategyConfig {
  type: WaitStrategyType;
  targetText?: string;
  timeoutMs?: number;
  description?: string;
}

export interface VerificationStrategyConfig {
  type: 'SEMANTIC_TEXT' | 'ELEMENT_PRESENT' | 'DIALOG_OPEN' | 'SCREEN_STATE';
  expectedKeywords: string[];
  expectedState?: string;
}

export type SearchStrategyType =
  | 'DIRECT'
  | 'HORIZONTAL_CONTAINER_EXPLORATION'
  | 'VERTICAL_SCROLL_EXPLORATION'
  | 'VISUAL_SEARCH'
  | 'SEMANTIC_NATIVE'
  | 'CAROUSEL_SWIPE'
  | 'NATIVE_EXACT'
  | 'VISION_BOUNDS'
  | 'AI_DYNAMIC';

export interface SearchStrategyConfig {
  type: SearchStrategyType;
  containerSemantic?: string;
  maxAttempts?: number;
  direction?: 'LEFT' | 'RIGHT' | 'UP' | 'DOWN';
}

export interface EnrichedSemanticTarget {
  text?: string;
  role?: 'BUTTON' | 'INPUT' | 'CLOSE' | 'CARD' | 'TAB' | 'ICON';
  locationHint?: 'TOP_RIGHT' | 'TOP_LEFT' | 'BOTTOM' | 'CENTER' | 'CAROUSEL';
  containerHint?: string;
  visualDescription?: string;
}

export interface EnrichedTestCase {
  caseId: string;
  caseName: string;
  stepOrder: number;
  originalStep: string;
  originalExpected?: string;
  goal: string;
  requiredState: string;
  expectedState: string;
  semanticTargets: EnrichedSemanticTarget[];
  actionIntent: StructuredAction[];
  searchStrategy: SearchStrategyConfig | SearchStrategyType;
  waitStrategy: WaitStrategyConfig;
  verificationStrategy: VerificationStrategyConfig;
  testDataRefs: string[];
  safetyBoundary?: string;
  confidence: number;
}

export interface EnrichedSuitePlan {
  suiteName: string;
  stateGraph: { fromState: string; action: string; toState: string }[];
  enrichedCases: EnrichedTestCase[];
}

export interface AITestProvider {
  name: string;
  providerType: 'RULE_BASED' | 'GEMINI' | 'OPENAI' | 'CLAUDE' | 'LOCAL';
  isAvailable(): Promise<boolean>;
  analyzeTestPlan(input: TestPlanAnalysisInput): Promise<TestPlanIntent>;
  enrichTestPlan?(input: TestPlanAnalysisInput): Promise<EnrichedSuitePlan>;
  analyzeScreen(context: AgentContext): Promise<ScreenAnalysisResult>;
  plan(context: AgentContext): Promise<AgentPlan>;
  decideNextAction(context: AgentContext): Promise<AgentStepDecision>;
  verify(
    context: AgentContext,
    lastAction: StructuredAction,
    postScreen: ScreenModel
  ): Promise<VerificationResult>;
  analyzeFailure(
    context: AgentContext,
    failedAction: StructuredAction,
    error: string
  ): Promise<FailureAnalysis>;
}

export interface RecordingMetadata {
  runId: string;
  deviceId: string;
  videoPath?: string;
  startedAt: string;
  completedAt?: string;
  durationSeconds?: number;
  status: 'RECORDING' | 'SAVED' | 'FAILED' | 'NOT_STARTED';
  errorMessage?: string;
}

export interface AgentExecutionContext {
  testCase: TestCase;
  expectedResult?: string;
  testData?: Partial<TestDataBinding>;
  authConfig?: RunAuthConfig;
  currentScreen: ScreenModel;
  uiHierarchy?: string;
  previousActions: StructuredAction[];
  targetApp: { packageName: string; appName: string };
  device: { id: string; name: string };
}

/**
 * Secret / Data Value Reference Çözümleyici (Runtime ValueRef Resolver).
 * AI tarafından döndürülen "testData.msisdn" veya "auth.fastLoginCode" gibi
 * güvenli referansları fiziksel execution katmanında gerçek değere çevirir.
 */
export function resolveValueRef(
  valueRef: string,
  context: { testData?: Partial<TestDataBinding>; authConfig?: RunAuthConfig }
): string | undefined {
  const ref = valueRef.trim().toLowerCase();
  if (
    ref.includes('msisdn') ||
    ref.includes('prepaid') ||
    ref.includes('gsm') ||
    ref.includes('phone') ||
    ref.includes('target_data') ||
    ref.includes('targetdata')
  ) {
    return context.testData?.rawMsisdn || context.testData?.msisdn || (context.testData as any)?.value || undefined;
  }
  if (ref.includes('otp')) {
    return context.authConfig?.otp;
  }
  if (ref.includes('fastlogin') || ref.includes('hizligiris')) {
    return context.authConfig?.fastLoginCode;
  }
  if (ref.includes('password') || ref.includes('sifre')) {
    return context.authConfig?.password;
  }
  if (ref.includes('pin')) {
    return context.authConfig?.pin;
  }
  return undefined;
}
