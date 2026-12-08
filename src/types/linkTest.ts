export type LinkTestStatus =
  | 'PASS'
  | 'FAIL'
  | 'BLOCKED'
  | 'NOT_RUN'
  | 'NOT_APPLICABLE'
  | 'BROWSER_FALLBACK'
  | 'APP_CHOOSER_DISPLAYED'
  | 'LINK_RESOLUTION_FAILED'
  | 'WRONG_PACKAGE'
  | 'WRONG_DESTINATION'
  | 'ASSERTION_FAILED'
  | 'TIMEOUT';

export type LinkSubTestOutcome =
  | 'PASS'
  | 'BROWSER_FALLBACK'
  | 'APP_CHOOSER_DISPLAYED'
  | 'LINK_RESOLUTION_FAILED'
  | 'WRONG_PACKAGE'
  | 'WRONG_DESTINATION'
  | 'ASSERTION_FAILED'
  | 'TIMEOUT'
  | 'BLOCKED'
  | 'NOT_APPLICABLE'
  | 'NOT_RUN';

export type FinalCaseOutcome =
  | 'PASS'
  | 'FAIL'
  | 'BLOCKED'
  | 'NOT_APPLICABLE'
  | 'NOT_RUN'
  | 'PENDING'
  | 'RUNNING';

export type LinkTestFailureReason =
  | 'BROWSER_FALLBACK'
  | 'APP_CHOOSER_DISPLAYED'
  | 'WRONG_PACKAGE_OPENED'
  | 'WRONG_PACKAGE'
  | 'WRONG_DESTINATION'
  | 'ASSERTION_FAILED'
  | 'DESTINATION_ELEMENT_NOT_FOUND'
  | 'INTENT_RESOLUTION_FAILED'
  | 'LINK_RESOLUTION_FAILED'
  | 'APP_NOT_INSTALLED'
  | 'INVALID_URI'
  | 'DEVICE_NOT_READY'
  | 'TIMEOUT';

export type IntentLaunchStrategy = 'PUBLIC_VIEW_INTENT' | 'TARGETED_PACKAGE_INTENT';

export interface LinkExecutionSubResult {
  uri?: string;
  linkType: 'APP_LINK' | 'DEEP_LINK';
  status: LinkSubTestOutcome;
  durationMs: number;
  foregroundPackage?: string;
  resolvedActivity?: string;
  destinationVerified: boolean;
  destinationReason?: string;
  screenshotPath?: string;
  beforeScreenshot?: string;
  afterScreenshot?: string;
  errorReason?: string;
  launchStrategy?: IntentLaunchStrategy;
  targetedPackageDiagnostic?: string;
  timestamp?: string;
}

export interface DeepLinkTestRequest {
  testId?: string;
  deviceId: string;
  uri: string;
  expectedPackage: string;
  expectedText?: string;
  expectedElementId?: string;
  timeoutMs?: number;
  targetPackageExplicit?: boolean;
}

export interface DeepLinkTestResult {
  testId: string;
  uri: string;
  expectedPackage: string;
  status: LinkTestStatus;
  failureReason?: LinkTestFailureReason | string;
  resolvedPackage?: string;
  resolvedActivity?: string;
  durationMs: number;
  beforeScreenshot?: string;
  afterScreenshot?: string;
  evidencePath?: string;
  details: string;
  browserFallbackDetected: boolean;
  chooserDetected: boolean;
  appLinksStatus?: string;
  targetedResolutionDiffers?: boolean;
  targetedResolutionDetails?: string;
  timestamp: string;
}

export interface AppLinksDiagnostic {
  packageName: string;
  status: string;
  domains: string[];
  rawDetails: string;
  isVerified: boolean;
}

export interface ExcelLinkTestCase {
  id: string;
  uri: string;
  expectedPackage: string;
  expectedTarget?: string;
  category?: string;
  description?: string;
  result?: DeepLinkTestResult;
}

export interface BatchLinkTestProgress {
  total: number;
  completed: number;
  passed: number;
  failed: number;
  blocked: number;
  currentIndex: number;
  currentTestId?: string;
}
