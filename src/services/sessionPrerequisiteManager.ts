import { invoke } from '@tauri-apps/api/core';
import { ScreenModel } from '../types/inspector';
import {
  ExecutableTestCaseItem,
  StepExecutionStatus,
  LiveExecutionTraceItem,
  TargetAppConfig,
  CaseExecutionStatus,
  LinkIsolationMode,
} from '../types/runner';
import { RuntimeCredentials, RunAuthConfig } from '../types/excel';
import { AppService } from './appService';
import { DeepLinkService } from './deepLinkService';
import {
  DeepLinkTestRequest,
  DeepLinkTestResult,
  LinkExecutionSubResult,
  LinkSubTestOutcome,
  FinalCaseOutcome,
} from '../types/linkTest';
import {
  maskMsisdn,
  normalizeMsisdn,
  getRowSecretPassword,
  getRowRawTargetData,
  redactCredentialsInText,
  makeInitialSubResult,
  DeepLinkExcelService,
} from './deepLinkExcelService';
import { normalizeTurkishText } from './excelService';
import { AuthenticationAdapterRegistry } from './auth/authenticationAdapter';

export interface PrerequisiteRunnerCallbacks {
  onTrace?: (traceItem: LiveExecutionTraceItem) => void;
  onLog?: (message: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void;
  onStepProgress?: (stepIndex: number, status: StepExecutionStatus, message?: string) => void;
  onCaseUpdate?: (updatedCase: ExecutableTestCaseItem) => void;
  shouldAbortOrPause?: () => boolean;
}

const FAILURE_OUTCOMES: ReadonlySet<LinkSubTestOutcome> = new Set([
  'BROWSER_FALLBACK',
  'APP_CHOOSER_DISPLAYED',
  'LINK_RESOLUTION_FAILED',
  'WRONG_PACKAGE',
  'WRONG_DESTINATION',
  'ASSERTION_FAILED',
  'TIMEOUT',
]);

/**
 * Phase J.3.2 Requirement 4: Application Lifecycle Manager
 * Handles BACKGROUND_APP, FORCE_STOP_APP, CLEAR_TASK, and RESTORE_AUTH_SESSION cleanly.
 */
export class AppLifecycleManager {
  /**
   * BACKGROUND_APP: Sends the target app to background using HOME button (keycode 3).
   * Preserves session cookies, tokens, and active account in memory,
   * while clearing current modal screens, dialogs, and activity overlays.
   */
  static async backgroundApp(deviceId: string): Promise<void> {
    try {
      await invoke('device_home', { deviceId });
    } catch {
      await invoke('execute_action', {
        deviceId,
        action: { type: 'KEY_EVENT', keyCode: 3 },
      }).catch(() => {});
    }
    await new Promise((r) => setTimeout(r, 600));
  }

  /**
   * FORCE_STOP_APP: For cold-start test isolation mode.
   * Force stops the application package without clearing app data.
   */
  static async forceStopApp(deviceId: string, packageName: string): Promise<void> {
    try {
      await AppService.stopApp(deviceId, packageName);
    } catch {
      // Ignore
    }
    await new Promise((r) => setTimeout(r, 700));
  }

  /**
   * Prepares the device and app baseline before launching an App Link or Deep Link.
   * Default isolation mode is COLD_START (force-stop package before each link).
   */
  static async prepareBaselineBeforeLink(
    deviceId: string,
    packageName: string,
    isolationMode: import('../types/runner').LinkIsolationMode = 'COLD_START',
    sessionAction: 'REUSE' | 'SWITCH' | 'LOGIN' = 'REUSE',
    onLog?: (msg: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void
  ): Promise<void> {
    if (isolationMode === 'PRESERVE_SESSION') {
      if (onLog) {
        onLog(`[ISOLATION] preserve-session (HOME) ${packageName} | session: ${sessionAction}`, 'info', 'LIFECYCLE');
      }
      await this.backgroundApp(deviceId);
    } else {
      // Default: COLD_START (force-stop)
      if (onLog) {
        onLog(`[ISOLATION] force-stop ${packageName} | session: ${sessionAction}`, 'info', 'LIFECYCLE');
      }
      await this.forceStopApp(deviceId, packageName);
    }
  }
}

export class SessionPrerequisiteManager {
  /**
   * Resets any session state when switching devices or stopping tests.
   */
  static resetSessionCache(): void {
    // Session verification now always inspects the live UI screen via AuthenticationAdapter
    try {
      const adapter = AuthenticationAdapterRegistry.getAdapterForPackage('default') as any;
      if (adapter && typeof adapter.resetCircuitBreaker === 'function') {
        adapter.resetCircuitBreaker();
      }
    } catch {}
  }

  static isSameTargetPackage(actualPkg?: string, expectedPkg?: string): boolean {
    const a = (actualPkg || '').trim().toLowerCase();
    const e = (expectedPkg || '').trim().toLowerCase();
    if (!a || !e) return false;
    if (a === e) return true;

    // Normalize common build variants (e.g. .debug, .staging, .test)
    const basePkg = (p: string) => p.replace(/\.(debug|staging|test|release)$/i, '');
    return basePkg(a) === basePkg(e);
  }

  /**
   * Evaluates the Final Case Result according to Part 3.4 rules:
   * - Both links present and both PASS -> PASS
   * - Either required link FAIL -> FAIL
   * - One link N/A (NOT_APPLICABLE) and the other PASS -> PASS
   * - Both links N/A (NOT_APPLICABLE) -> NOT_APPLICABLE
   * - Authentication unavailable -> BLOCKED
   * - Device unavailable -> BLOCKED
   * - User finishes the run before executing the case -> NOT_RUN
   * - Partial execution must never produce false PASS
   */
  static evaluateFinalCaseResult(params: {
    hasAppLink: boolean;
    hasDeepLink: boolean;
    appLinkStatus: LinkSubTestOutcome;
    deepLinkStatus: LinkSubTestOutcome;
    authBlocked?: boolean;
    deviceBlocked?: boolean;
    loginFailed?: boolean;
    abortedBeforeRun?: boolean;
  }): {
    overallResult: FinalCaseOutcome;
    caseStatus: CaseExecutionStatus;
    summaryMessage?: string;
  } {
    const {
      hasAppLink,
      hasDeepLink,
      appLinkStatus,
      deepLinkStatus,
      authBlocked,
      deviceBlocked,
      loginFailed,
      abortedBeforeRun,
    } = params;

    if (abortedBeforeRun) {
      return {
        overallResult: 'NOT_RUN',
        caseStatus: 'NOT_RUN',
        summaryMessage: 'Kullanıcı testi bitirdiği için vaka koşulmadı (NOT_RUN).',
      };
    }

    if (deviceBlocked) {
      return {
        overallResult: 'BLOCKED',
        caseStatus: 'DEVICE_SETUP_BLOCKED',
        summaryMessage: 'Cihaz bağlantısı hazır değil (BLOCKED).',
      };
    }

    if (authBlocked) {
      return {
        overallResult: 'BLOCKED',
        caseStatus: 'AUTH_PREREQUISITE_BLOCKED',
        summaryMessage: 'Kimlik doğrulama / oturum ön koşulu karşılanamadı (BLOCKED).',
      };
    }

    if (loginFailed) {
      return {
        overallResult: 'FAIL',
        caseStatus: 'LOGIN_FAILED',
        summaryMessage: 'Oturum açma işlemi başarısız oldu (LOGIN_FAILED).',
      };
    }

    if (!hasAppLink && !hasDeepLink) {
      return {
        overallResult: 'NOT_APPLICABLE',
        caseStatus: 'NOT_APPLICABLE',
        summaryMessage: 'Her iki bağlantı da N/A (NOT_APPLICABLE).',
      };
    }

    const effApp: LinkSubTestOutcome = hasAppLink ? appLinkStatus : 'NOT_APPLICABLE';
    const effDeep: LinkSubTestOutcome = hasDeepLink ? deepLinkStatus : 'NOT_APPLICABLE';

    if (effApp === 'BLOCKED' || effDeep === 'BLOCKED') {
      return {
        overallResult: 'BLOCKED',
        caseStatus: 'BLOCKED',
        summaryMessage: `Link testi engellendi (App Link: ${effApp}, Deep Link: ${effDeep}).`,
      };
    }

    const appFailed = FAILURE_OUTCOMES.has(effApp);
    const deepFailed = FAILURE_OUTCOMES.has(effDeep);

    if (appFailed || deepFailed) {
      // Determine specific failure status for badge visibility while keeping overallResult = 'FAIL'
      let primaryStatus: CaseExecutionStatus = 'FAIL';
      if (appFailed && deepFailed) {
        primaryStatus = effApp as CaseExecutionStatus;
      } else if (appFailed) {
        primaryStatus = effApp as CaseExecutionStatus;
      } else if (deepFailed) {
        primaryStatus = effDeep as CaseExecutionStatus;
      }
      return {
        overallResult: 'FAIL',
        caseStatus: primaryStatus,
        summaryMessage: `App Link: ${effApp} | Deep Link: ${effDeep}`,
      };
    }

    // Partial execution check: if a required link is still NOT_RUN, never produce false PASS
    if ((hasAppLink && effApp === 'NOT_RUN') || (hasDeepLink && effDeep === 'NOT_RUN')) {
      return {
        overallResult: 'NOT_RUN',
        caseStatus: 'NOT_RUN',
        summaryMessage: `Kısmi koşum (App Link: ${effApp}, Deep Link: ${effDeep}) — Tam PASS için her iki mevcut link doğrulanmalıdır.`,
      };
    }

    // Both PASS, or one PASS and one NOT_APPLICABLE
    if (
      (effApp === 'PASS' || effApp === 'NOT_APPLICABLE') &&
      (effDeep === 'PASS' || effDeep === 'NOT_APPLICABLE') &&
      (effApp === 'PASS' || effDeep === 'PASS')
    ) {
      return {
        overallResult: 'PASS',
        caseStatus: 'PASS',
        summaryMessage: undefined,
      };
    }

    return {
      overallResult: 'NOT_RUN',
      caseStatus: 'NOT_RUN',
    };
  }

  /**
   * Checks whether the current screen contains semantic matches for the expected destination notes.
   * Phase J.3.2 Requirement 6: Verified tab selection, active body content, webview destination.
   */
  static verifyDestinationContent(screen: ScreenModel, notes: string): { matches: boolean; reason: string } {
    if (!notes || !notes.trim()) {
      return { matches: true, reason: 'Belirli bir hedef ekran metni şart koşulmamış (Doğrulandı).' };
    }

    const normNotes = normalizeTurkishText(notes);
    const keywords: string[] = [];

    const stopWords = [
      'acmali',
      'acilmali',
      'ekranini',
      'ekrani',
      'ekranina',
      'sayfasini',
      'sayfasina',
      'sayfasi',
      'gostermeli',
      'yonlendirmeli',
      'gitmeli',
      'beklenir',
      'acilmasi',
      'icin',
      'olan',
      've',
      'ile',
      'tabini',
      'tabinda',
      'tabina',
      'toggleinda',
      'toggle',
      'uygulamasi',
      'acilir',
      'gelmeli',
    ];

    normNotes
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !stopWords.includes(w))
      .forEach((w) => {
        if (!keywords.includes(w)) keywords.push(w);
      });

    if (keywords.length === 0) {
      return { matches: true, reason: 'Genel hedef ekran doğrulaması başarılı.' };
    }

    const allElements = screen.elements || [];

    // 1. Check for tab selections if notes specify a tab (e.g. "paketler tabı", "hediyeler tabı")
    if (normNotes.includes('paketler') || normNotes.includes('paket')) {
      const isPackageTabSelected = allElements.some((el) => {
        const resId = (el.resourceId || '').toLowerCase();
        const text = normalizeTurkishText(el.text || '');
        const desc = normalizeTurkishText(el.contentDescription || '');
        const isSelected = el.selected === true || resId.includes('large_label');
        return (resId.includes('package') || text === 'paketler' || desc === 'paketler') && isSelected;
      });
      const hasPackageContent = allElements.some((el) => {
        const text = normalizeTurkishText(`${el.text} ${el.contentDescription}`);
        return text.includes('paketlerim') || text.includes('kalan paketler') || text.includes('tarifeler') || text.includes('ana paketler');
      });
      if (isPackageTabSelected || hasPackageContent) {
        return {
          matches: true,
          reason: 'Hedef ekran doğrulandı: Paketler sekmesi/içeriği ekranda aktif.',
        };
      }
    }

    // 2. Check for WebView destination
    if (screen.packageName) {
      const hasWebIndicator = allElements.some((el) => {
        const resId = (el.resourceId || '').toLowerCase();
        const cls = (el.className || '').toLowerCase();
        return resId.includes('webview') || cls.includes('webview');
      });
      if (hasWebIndicator) {
        const matched = keywords.filter((kw) => {
          return allElements.some((el) => normalizeTurkishText(`${el.text} ${el.contentDescription}`).includes(kw));
        });
        if (matched.length > 0) {
          return {
            matches: true,
            reason: `Hedef WebView ekranı doğrulandı (Eşleşen: [${matched.join(', ')}]).`,
          };
        }
      }
    }

    // 3. General semantic match in content area (exclude unselected bottom navigation labels)
    const contentTexts: string[] = [];
    for (const el of allElements) {
      const isBottomNav = el.bounds && el.bounds[1] > 2000;
      if (isBottomNav && !el.selected && !(el.resourceId || '').includes('large_label')) {
        continue;
      }
      if (el.text) contentTexts.push(normalizeTurkishText(el.text));
      if (el.contentDescription) contentTexts.push(normalizeTurkishText(el.contentDescription));
    }
    const fullContentText = contentTexts.join(' ');
    const matchedKeywords = keywords.filter((kw) => fullContentText.includes(kw));

    if (matchedKeywords.length > 0) {
      return {
        matches: true,
        reason: `Hedef ekran doğrulandı (Eşleşen ifadeler: [${matchedKeywords.join(', ')}])`,
      };
    }

    return {
      matches: false,
      reason: `Ekranda beklenen [${keywords.join(', ')}] ifadeleri veya aktif sekme bulunamadı.`,
    };
  }

  /**
   * Phase J.3.2 Requirement 4: Application Lifecycle Baseline Restoration
   * Brings device to clean baseline screen using BACKGROUND_APP (HOME) or COLD_START without scrambling app stack.
   */
  static async restoreBaselineBetweenLinks(
    deviceId: string,
    targetApp: TargetAppConfig,
    isolationMode: import('../types/runner').LinkIsolationMode = 'COLD_START',
    sessionAction: 'REUSE' | 'SWITCH' | 'LOGIN' = 'REUSE',
    onLog?: (msg: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void
  ): Promise<void> {
    if (onLog) {
      onLog(
        `[DEEP_LINK:BASELINE] Bağlantılar arası başlangıç durumuna (Baseline) getiriliyor (${isolationMode})...`,
        'info',
        'BASELINE'
      );
    }
    await AppLifecycleManager.prepareBaselineBeforeLink(deviceId, targetApp.packageName, isolationMode, sessionAction, onLog);
  }

  /**
   * Executes a single link (APP_LINK or DEEP_LINK) after session check/login has already been verified.
   */
  private static async runSingleLinkSubTest(
    caseItem: ExecutableTestCaseItem,
    linkType: 'APP_LINK' | 'DEEP_LINK',
    uri: string | undefined,
    deviceId: string,
    targetApp: TargetAppConfig,
    expectedNotes: string,
    callbacks: PrerequisiteRunnerCallbacks
  ): Promise<LinkExecutionSubResult> {
    if (!uri || !uri.trim()) {
      return {
        uri: undefined,
        linkType,
        status: 'NOT_APPLICABLE',
        durationMs: 0,
        destinationVerified: false,
        destinationReason: 'Bağlantı tanımlı değil (N/A)',
      };
    }

    const cleanUriStr = uri.trim();
    const isAppLink = linkType === 'APP_LINK';
    const subStartMs = Date.now();

    const testReq: DeepLinkTestRequest = {
      testId: `${caseItem.id}_${linkType}`,
      deviceId,
      uri: cleanUriStr,
      expectedPackage: targetApp.packageName || 'com.example.app',
      expectedText: expectedNotes || undefined,
      timeoutMs: isAppLink ? 4000 : 2500,
      targetPackageExplicit: false, // Public URI intent validation by default (Part 3.2)
    };

    let rawResult: DeepLinkTestResult;
    try {
      rawResult = await DeepLinkService.testSingleLink(testReq);
    } catch (err: any) {
      const errMsg = redactCredentialsInText(`Intent tetikleme hatası: ${err?.message || String(err)}`);
      return {
        uri: cleanUriStr,
        linkType,
        status: 'LINK_RESOLUTION_FAILED',
        durationMs: Date.now() - subStartMs,
        destinationVerified: false,
        errorReason: errMsg,
        launchStrategy: 'PUBLIC_VIEW_INTENT',
        timestamp: new Date().toISOString(),
      };
    }

    const resolvedPkg = rawResult.resolvedPackage || '';
    const resolvedAct = rawResult.resolvedActivity || '';
    const durationMs = rawResult.durationMs || Date.now() - subStartMs;

    const sanitizeScreenshotRef = (val?: string): string | undefined => {
      if (!val) return undefined;
      if (val.startsWith('data:') && val.length > 500) return undefined;
      return val;
    };
    const beforeShot = sanitizeScreenshotRef(rawResult.beforeScreenshot);
    const afterShot = sanitizeScreenshotRef(rawResult.afterScreenshot);

    // Classify outcome into Part 3.3 statuses
    if (rawResult.status === 'BLOCKED') {
      return {
        uri: cleanUriStr,
        linkType,
        status: 'BLOCKED',
        durationMs,
        foregroundPackage: resolvedPkg,
        resolvedActivity: resolvedAct,
        destinationVerified: false,
        errorReason: redactCredentialsInText(rawResult.details),
        screenshotPath: rawResult.evidencePath,
        beforeScreenshot: beforeShot,
        afterScreenshot: afterShot,
        launchStrategy: 'PUBLIC_VIEW_INTENT',
        targetedPackageDiagnostic: rawResult.targetedResolutionDetails,
        timestamp: rawResult.timestamp,
      };
    }

    if (
      rawResult.failureReason === 'LINK_RESOLUTION_FAILED' ||
      rawResult.failureReason === 'INTENT_RESOLUTION_FAILED'
    ) {
      return {
        uri: cleanUriStr,
        linkType,
        status: 'LINK_RESOLUTION_FAILED',
        durationMs,
        foregroundPackage: resolvedPkg,
        resolvedActivity: resolvedAct,
        destinationVerified: false,
        errorReason: redactCredentialsInText(rawResult.details),
        screenshotPath: rawResult.evidencePath,
        beforeScreenshot: beforeShot,
        afterScreenshot: afterShot,
        launchStrategy: 'PUBLIC_VIEW_INTENT',
        targetedPackageDiagnostic: rawResult.targetedResolutionDetails,
        timestamp: rawResult.timestamp,
      };
    }

    if (rawResult.chooserDetected || rawResult.failureReason === 'APP_CHOOSER_DISPLAYED') {
      return {
        uri: cleanUriStr,
        linkType,
        status: 'APP_CHOOSER_DISPLAYED',
        durationMs,
        foregroundPackage: resolvedPkg,
        resolvedActivity: resolvedAct,
        destinationVerified: false,
        errorReason: redactCredentialsInText(rawResult.details),
        screenshotPath: rawResult.evidencePath,
        beforeScreenshot: beforeShot,
        afterScreenshot: afterShot,
        launchStrategy: 'PUBLIC_VIEW_INTENT',
        targetedPackageDiagnostic: rawResult.targetedResolutionDetails,
        timestamp: rawResult.timestamp,
      };
    }

    if (rawResult.browserFallbackDetected || rawResult.failureReason === 'BROWSER_FALLBACK') {
      return {
        uri: cleanUriStr,
        linkType,
        status: 'BROWSER_FALLBACK',
        durationMs,
        foregroundPackage: resolvedPkg,
        resolvedActivity: resolvedAct,
        destinationVerified: false,
        errorReason: redactCredentialsInText(rawResult.details),
        screenshotPath: rawResult.evidencePath,
        beforeScreenshot: beforeShot,
        afterScreenshot: afterShot,
        launchStrategy: 'PUBLIC_VIEW_INTENT',
        targetedPackageDiagnostic: rawResult.targetedResolutionDetails,
        timestamp: rawResult.timestamp,
      };
    }

    if (
      rawResult.failureReason === 'WRONG_PACKAGE' ||
      rawResult.failureReason === 'WRONG_PACKAGE_OPENED' ||
      (resolvedPkg && targetApp.packageName && !this.isSameTargetPackage(resolvedPkg, targetApp.packageName))
    ) {
      return {
        uri: cleanUriStr,
        linkType,
        status: 'WRONG_PACKAGE',
        durationMs,
        foregroundPackage: resolvedPkg,
        resolvedActivity: resolvedAct,
        destinationVerified: false,
        errorReason: redactCredentialsInText(
          rawResult.details || `Beklenen paket '${targetApp.packageName}' yerine '${resolvedPkg}' açıldı.`
        ),
        screenshotPath: rawResult.evidencePath,
        beforeScreenshot: beforeShot,
        afterScreenshot: afterShot,
        launchStrategy: 'PUBLIC_VIEW_INTENT',
        targetedPackageDiagnostic: rawResult.targetedResolutionDetails,
        timestamp: rawResult.timestamp,
      };
    }

    // Perform destination verification against Notlar
    let postScreen: ScreenModel | null = null;
    try {
      postScreen = await invoke<ScreenModel>('inspect_screen', { deviceId });
    } catch {
      // Ignore if already checked in Rust
    }

    const destCheck = postScreen
      ? this.verifyDestinationContent(postScreen, expectedNotes)
      : {
          matches: rawResult.status === 'PASS',
          reason: rawResult.details,
        };

    if (!destCheck.matches) {
      return {
        uri: cleanUriStr,
        linkType,
        status: 'WRONG_DESTINATION',
        durationMs,
        foregroundPackage: resolvedPkg,
        resolvedActivity: resolvedAct,
        destinationVerified: false,
        destinationReason: destCheck.reason,
        errorReason: redactCredentialsInText(`Hedef ekran doğrulanamadı: ${destCheck.reason}`),
        screenshotPath: rawResult.evidencePath,
        beforeScreenshot: beforeShot,
        afterScreenshot: afterShot,
        launchStrategy: 'PUBLIC_VIEW_INTENT',
        timestamp: rawResult.timestamp,
      };
    }

    if (callbacks.onLog) {
      callbacks.onLog(
        `[DEEP_LINK:${linkType}:PASS] ${caseItem.id} (${cleanUriStr}) -> ${resolvedPkg}/${resolvedAct} (${durationMs}ms) — ${destCheck.reason}`,
        'success',
        'DEEP_LINK'
      );
    }

    return {
      uri: cleanUriStr,
      linkType,
      status: 'PASS',
      durationMs,
      foregroundPackage: resolvedPkg,
      resolvedActivity: resolvedAct,
      destinationVerified: true,
      destinationReason: destCheck.reason,
      screenshotPath: rawResult.evidencePath,
      beforeScreenshot: beforeShot,
      afterScreenshot: afterShot,
      launchStrategy: 'PUBLIC_VIEW_INTENT',
      timestamp: rawResult.timestamp,
    };
  }

  /**
   * Executes the Part 3 sequence for a single Excel row:
   * SESSION CHECK → LOGIN OR VERIFIED SESSION REUSE → APP LINK TEST → RESTORE BASELINE → DEEP LINK TEST → FINAL CASE EVALUATION
   * Supports running 'BOTH' (default for full case run) or an individual link ('APP_LINK' | 'DEEP_LINK') while still enforcing the login prerequisite.
   */
  static async executeDeepLinkCase(
    caseItem: ExecutableTestCaseItem,
    deviceId: string,
    targetApp: TargetAppConfig,
    runtimeCredentials: RuntimeCredentials = {},
    authConfig?: RunAuthConfig,
    callbacks: PrerequisiteRunnerCallbacks = {},
    targetLinkType: 'APP_LINK' | 'DEEP_LINK' | 'BOTH' | 'AUTO' = 'BOTH',
    isolationMode: import('../types/runner').LinkIsolationMode = 'COLD_START'
  ): Promise<ExecutableTestCaseItem> {
    const { onTrace, onLog, onStepProgress, onCaseUpdate } = callbacks;
    const startMs = Date.now();
    caseItem.startedAt = new Date(startMs).toISOString();
    caseItem.status = 'RUNNING';
    caseItem.overallResult = 'RUNNING';

    // Ensure 6-stage steps exist on caseItem
    const meta = caseItem.deepLinkMeta || {
      shortUri: caseItem.appLinkUri,
      appUri: caseItem.deepLinkUri,
      appLinkUri: caseItem.appLinkUri,
      deepLinkUri: caseItem.deepLinkUri,
      activeUri: caseItem.appLinkUri || caseItem.deepLinkUri || '',
      uriType: 'BOTH',
      segment: caseItem.segment || 'Tümü',
      notes: caseItem.expectedDestination || caseItem.description || '',
      expectedDestination: caseItem.expectedDestination || caseItem.description || '',
      requiresLogin: caseItem.requiresLogin ?? true,
      authRequirementAmbiguous: caseItem.authRequirementAmbiguous,
      maskedTargetData: caseItem.targetData,
    };
    caseItem.deepLinkMeta = meta;

    const appLinkUri = meta.appLinkUri ?? meta.shortUri ?? caseItem.appLinkUri;
    const deepLinkUri = meta.deepLinkUri ?? meta.appUri ?? caseItem.deepLinkUri;
    const hasAppLink = Boolean(appLinkUri && appLinkUri.trim());
    const hasDeepLink = Boolean(deepLinkUri && deepLinkUri.trim());

    if (!caseItem.steps || caseItem.steps.length < 6) {
      caseItem.steps = DeepLinkExcelService.createSixStageSteps({
        excelRowNumber: caseItem.excelRowNumber || 0,
        segment: meta.segment || 'Tümü',
        requiresLogin: meta.requiresLogin,
        authRequirementAmbiguous: meta.authRequirementAmbiguous,
        maskedMsisdn: meta.maskedTargetData,
        appLinkUri,
        deepLinkUri,
        expectedDestination: meta.expectedDestination || meta.notes,
      });
    }

    const pushTrace = (
      phase: LiveExecutionTraceItem['phase'],
      title: string,
      detail?: string,
      status: LiveExecutionTraceItem['status'] = 'INFO'
    ) => {
      if (onTrace) {
        onTrace({
          id: `trace-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          phase,
          title: redactCredentialsInText(title),
          detail: detail ? redactCredentialsInText(detail) : undefined,
          status,
          timestamp: Date.now(),
        });
      }
    };

    const updateStep = (idx: number, status: StepExecutionStatus, msg?: string) => {
      if (caseItem.steps && caseItem.steps[idx]) {
        caseItem.steps[idx].status = status;
        caseItem.steps[idx].errorMessage = msg ? redactCredentialsInText(msg) : undefined;
        if (status === 'RUNNING') caseItem.steps[idx].startedAt = new Date().toISOString();
        if (status === 'PASS' || status === 'FAIL' || status === 'BLOCKED' || status === 'SKIPPED') {
          caseItem.steps[idx].completedAt = new Date().toISOString();
        }
      }
      if (onStepProgress) onStepProgress(idx, status, msg ? redactCredentialsInText(msg) : undefined);
      if (onCaseUpdate) onCaseUpdate({ ...caseItem });
    };

    // Preserve existing sub-results if user is running a single link button, or initialize
    if (!caseItem.appLinkResult) {
      caseItem.appLinkResult = meta.appLinkResult || makeInitialSubResult('APP_LINK', appLinkUri);
    }
    if (!caseItem.deepLinkResult) {
      caseItem.deepLinkResult = meta.deepLinkResult || makeInitialSubResult('DEEP_LINK', deepLinkUri);
    }

    // Both links N/A check
    if (!hasAppLink && !hasDeepLink) {
      caseItem.appLinkResult = makeInitialSubResult('APP_LINK', undefined);
      caseItem.deepLinkResult = makeInitialSubResult('DEEP_LINK', undefined);
      caseItem.overallResult = 'NOT_APPLICABLE';
      caseItem.status = 'NOT_APPLICABLE';
      caseItem.errorMessage = 'Her iki bağlantı da N/A (NOT_APPLICABLE)';
      caseItem.durationMs = Date.now() - startMs;
      caseItem.completedAt = new Date().toISOString();
      meta.appLinkStatus = 'NOT_APPLICABLE';
      meta.deepLinkStatus = 'NOT_APPLICABLE';
      meta.overallResult = 'NOT_APPLICABLE';
      meta.appLinkResult = caseItem.appLinkResult;
      meta.deepLinkResult = caseItem.deepLinkResult;
      for (let s = 0; s < 6; s++) updateStep(s, 'SKIPPED', 'Her iki bağlantı da N/A');
      return caseItem;
    }

    // Resolve credentials from row / in-memory vault / runtime override (Part 2.1 - 2.3)
    const rawTargetAccount =
      getRowRawTargetData(
        caseItem.id,
        caseItem.testCaseId,
        caseItem.excelRowNumber,
        `${caseItem.sourceSheet}#${caseItem.excelRowNumber}`
      ) ||
      meta.targetAccount ||
      runtimeCredentials.msisdn ||
      '';
    const normalizedTargetMsisdn = normalizeMsisdn(rawTargetAccount);
    const maskedAccount = normalizedTargetMsisdn ? maskMsisdn(normalizedTargetMsisdn) : (meta.maskedTargetData || 'Belirsiz');

    const rowSecretPassword =
      (caseItem as any).targetDataPassword ||
      (meta as any).targetDataPassword ||
      getRowSecretPassword(
        caseItem.id,
        caseItem.testCaseId,
        caseItem.excelRowNumber,
        `${caseItem.sourceSheet}#${caseItem.excelRowNumber}`
      ) ||
      authConfig?.otp ||
      authConfig?.password ||
      authConfig?.pin ||
      runtimeCredentials.otp ||
      runtimeCredentials.password ||
      runtimeCredentials.pin;

    // ========================================================
    // STAGE 1 & 2: Oturum Kontrolü & Giriş / Hesap Doğrulama
    // ========================================================
    updateStep(0, 'RUNNING', `Oturum durumu ve aktif hesap (${maskedAccount}) inceleniyor...`);
    pushTrace('OBSERVE', '1. Oturum Kontrolü', `Hedef Paket: ${targetApp.packageName || 'com.example.app'}`, 'RUNNING');

    const adapter = AuthenticationAdapterRegistry.getAdapterForPackage(
      targetApp.packageName || 'com.example.app'
    );

    const authEnsure = await adapter.ensureAuthenticatedAccount(
      deviceId,
      {
        ...targetApp,
        packageName: targetApp.packageName || 'com.example.app',
      },
      {
        requiresLogin: Boolean(meta.requiresLogin),
        authRequirementAmbiguous: Boolean(meta.authRequirementAmbiguous),
        targetMsisdn: normalizedTargetMsisdn || runtimeCredentials.msisdn,
        targetPassword: rowSecretPassword,
      },
      {
        onLog,
        onTrace: callbacks?.onTrace,
      }
    );

    meta.authStatus = authEnsure.status;

    if (authEnsure.status === 'DEVICE_SETUP_BLOCKED') {
      updateStep(0, 'BLOCKED', authEnsure.message);
      for (let s = 1; s < 6; s++) updateStep(s, 'SKIPPED');
      if (hasAppLink) {
        caseItem.appLinkResult = {
          ...caseItem.appLinkResult,
          status: 'BLOCKED',
          errorReason: authEnsure.message,
        };
      }
      if (hasDeepLink) {
        caseItem.deepLinkResult = {
          ...caseItem.deepLinkResult,
          status: 'BLOCKED',
          errorReason: authEnsure.message,
        };
      }
      const evalRes = this.evaluateFinalCaseResult({
        hasAppLink,
        hasDeepLink,
        appLinkStatus: caseItem.appLinkResult.status,
        deepLinkStatus: caseItem.deepLinkResult.status,
        deviceBlocked: true,
      });
      caseItem.overallResult = evalRes.overallResult;
      caseItem.status = evalRes.caseStatus;
      caseItem.errorMessage = redactCredentialsInText(authEnsure.message);
      caseItem.durationMs = Date.now() - startMs;
      caseItem.completedAt = new Date().toISOString();
      this.syncMetaFromResults(caseItem);
      if (onCaseUpdate) onCaseUpdate({ ...caseItem });
      return caseItem;
    }

    if (authEnsure.status === 'AUTH_PREREQUISITE_BLOCKED') {
      updateStep(0, 'PASS', 'Oturum durumu incelendi');
      updateStep(1, 'BLOCKED', authEnsure.message);
      for (let s = 2; s < 6; s++) updateStep(s, 'SKIPPED');
      if (hasAppLink) {
        caseItem.appLinkResult = {
          ...caseItem.appLinkResult,
          status: 'BLOCKED',
          errorReason: authEnsure.message,
        };
      }
      if (hasDeepLink) {
        caseItem.deepLinkResult = {
          ...caseItem.deepLinkResult,
          status: 'BLOCKED',
          errorReason: authEnsure.message,
        };
      }
      const evalRes = this.evaluateFinalCaseResult({
        hasAppLink,
        hasDeepLink,
        appLinkStatus: caseItem.appLinkResult.status,
        deepLinkStatus: caseItem.deepLinkResult.status,
        authBlocked: true,
      });
      caseItem.overallResult = evalRes.overallResult;
      caseItem.status = evalRes.caseStatus;
      caseItem.errorMessage = redactCredentialsInText(authEnsure.message);
      caseItem.durationMs = Date.now() - startMs;
      caseItem.completedAt = new Date().toISOString();
      this.syncMetaFromResults(caseItem);
      if (onCaseUpdate) onCaseUpdate({ ...caseItem });
      return caseItem;
    }

    if (authEnsure.status === 'LOGIN_FAILED') {
      updateStep(0, 'PASS', 'Oturum durumu incelendi');
      updateStep(1, 'FAIL', authEnsure.message);
      for (let s = 2; s < 6; s++) updateStep(s, 'SKIPPED');
      if (hasAppLink) {
        caseItem.appLinkResult = {
          ...caseItem.appLinkResult,
          status: 'BLOCKED',
          errorReason: authEnsure.message,
        };
      }
      if (hasDeepLink) {
        caseItem.deepLinkResult = {
          ...caseItem.deepLinkResult,
          status: 'BLOCKED',
          errorReason: authEnsure.message,
        };
      }
      const evalRes = this.evaluateFinalCaseResult({
        hasAppLink,
        hasDeepLink,
        appLinkStatus: caseItem.appLinkResult.status,
        deepLinkStatus: caseItem.deepLinkResult.status,
        loginFailed: true,
      });
      caseItem.overallResult = evalRes.overallResult;
      caseItem.status = evalRes.caseStatus;
      caseItem.errorMessage = redactCredentialsInText(authEnsure.message);
      caseItem.durationMs = Date.now() - startMs;
      caseItem.completedAt = new Date().toISOString();
      this.syncMetaFromResults(caseItem);
      if (onCaseUpdate) onCaseUpdate({ ...caseItem });
      return caseItem;
    }

    // Auth / Session is ready!
    meta.verifiedAccountMsisdn = authEnsure.verifiedMsisdn || normalizedTargetMsisdn;
    meta.authenticatedAccount = authEnsure.verifiedMsisdn || normalizedTargetMsisdn;
    meta.sessionVerifiedAt = Date.now();

    updateStep(0, 'PASS', 'Oturum kontrolü tamamlandı');
    updateStep(
      1,
      authEnsure.status === 'NON_LOGIN_READY' ? 'SKIPPED' : 'PASS',
      authEnsure.message
    );

    const runAppLink =
      targetLinkType === 'BOTH' ||
      targetLinkType === 'APP_LINK' ||
      (targetLinkType === 'AUTO' && hasAppLink);
    const runDeepLink =
      targetLinkType === 'BOTH' ||
      targetLinkType === 'DEEP_LINK' ||
      (targetLinkType === 'AUTO' && hasDeepLink);

    const expectedNotes = meta.expectedDestination || meta.notes || '';

    const currentSessionAction: 'REUSE' | 'SWITCH' | 'LOGIN' =
      authEnsure.status === 'ACCOUNT_SWITCHED_VERIFIED'
        ? 'SWITCH'
        : authEnsure.status === 'LOGGED_IN_VERIFIED'
        ? 'LOGIN'
        : 'REUSE';

    // ========================================================
    // STAGE 3: App Link Test (Deeplink/Link)
    // ========================================================
    if (!hasAppLink) {
      caseItem.appLinkResult = makeInitialSubResult('APP_LINK', undefined);
      updateStep(2, 'SKIPPED', 'N/A (App Link tanımlı değil)');
    } else if (runAppLink) {
      updateStep(2, 'RUNNING', `App Link test ediliyor: ${appLinkUri}`);
      pushTrace('ACT', `3. App Link Tetikleniyor`, appLinkUri, 'RUNNING');

      // Prepare baseline before App Link
      await AppLifecycleManager.prepareBaselineBeforeLink(deviceId, targetApp.packageName, isolationMode, currentSessionAction, onLog);

      const appRes = await this.runSingleLinkSubTest(
        caseItem,
        'APP_LINK',
        appLinkUri,
        deviceId,
        targetApp,
        expectedNotes,
        callbacks
      );
      caseItem.appLinkResult = appRes;

      if (appRes.status === 'PASS') {
        updateStep(
          2,
          'PASS',
          `PASS (${appRes.durationMs}ms) — ${appRes.foregroundPackage}/${appRes.resolvedActivity}`
        );
        pushTrace('VERIFY', 'App Link Başarılı (PASS)', appRes.destinationReason, 'SUCCESS');
      } else {
        updateStep(
          2,
          appRes.status === 'BLOCKED' ? 'BLOCKED' : 'FAIL',
          `${appRes.status}: ${appRes.errorReason || ''}`
        );
        pushTrace('VERIFY', `App Link Başarısız (${appRes.status})`, appRes.errorReason, 'FAILED');
      }
    }

    // ========================================================
    // RESTORE BASELINE (Between App Link and Deep Link)
    // ========================================================
    if (runAppLink && hasAppLink && runDeepLink && hasDeepLink) {
      if (callbacks.shouldAbortOrPause && callbacks.shouldAbortOrPause()) {
        // Safe boundary if user requested Finish/Stop between links
      } else {
        await this.restoreBaselineBetweenLinks(deviceId, targetApp, isolationMode, currentSessionAction, onLog);
      }
    }

    // ========================================================
    // STAGE 4: Deep Link Test (Deeplink)
    // ========================================================
    if (!hasDeepLink) {
      caseItem.deepLinkResult = makeInitialSubResult('DEEP_LINK', undefined);
      updateStep(3, 'SKIPPED', 'N/A (Deep Link tanımlı değil)');
    } else if (runDeepLink) {
      updateStep(3, 'RUNNING', `Deep Link test ediliyor: ${deepLinkUri}`);
      pushTrace('ACT', `4. Deep Link Tetikleniyor`, deepLinkUri, 'RUNNING');

      // Phase J.3.2 Requirement 7: Mid-run session recovery check
      if (meta.requiresLogin && normalizedTargetMsisdn) {
        const recheck = await adapter.ensureAuthenticatedAccount(
          deviceId,
          targetApp,
          {
            requiresLogin: true,
            targetMsisdn: normalizedTargetMsisdn,
            targetPassword: rowSecretPassword,
          },
          { onLog, onTrace }
        );
        if (recheck.status === 'AUTH_PREREQUISITE_BLOCKED' || recheck.status === 'LOGIN_FAILED') {
          caseItem.deepLinkResult = {
            ...caseItem.deepLinkResult,
            status: 'BLOCKED',
            errorReason: `Deep Link öncesinde oturum düştü ve yeniden giriş sağlanamadı: ${recheck.message}`,
          };
          updateStep(3, 'BLOCKED', caseItem.deepLinkResult.errorReason);
          const midEval = this.evaluateFinalCaseResult({
            hasAppLink,
            hasDeepLink,
            appLinkStatus: caseItem.appLinkResult.status,
            deepLinkStatus: 'BLOCKED',
            authBlocked: true,
          });
          caseItem.overallResult = midEval.overallResult;
          caseItem.status = midEval.caseStatus;
          caseItem.errorMessage = caseItem.deepLinkResult.errorReason;
          this.syncMetaFromResults(caseItem);
          if (onCaseUpdate) onCaseUpdate({ ...caseItem });
          return caseItem;
        }
      }

      // Prepare baseline before Deep Link
      await AppLifecycleManager.prepareBaselineBeforeLink(deviceId, targetApp.packageName, isolationMode, currentSessionAction, onLog);
      pushTrace('ACT', `4. Deep Link Tetikleniyor`, deepLinkUri, 'RUNNING');

      const deepRes = await this.runSingleLinkSubTest(
        caseItem,
        'DEEP_LINK',
        deepLinkUri,
        deviceId,
        targetApp,
        expectedNotes,
        callbacks
      );
      caseItem.deepLinkResult = deepRes;

      if (deepRes.status === 'PASS') {
        updateStep(
          3,
          'PASS',
          `PASS (${deepRes.durationMs}ms) — ${deepRes.foregroundPackage}/${deepRes.resolvedActivity}`
        );
        pushTrace('VERIFY', 'Deep Link Başarılı (PASS)', deepRes.destinationReason, 'SUCCESS');
      } else {
        updateStep(
          3,
          deepRes.status === 'BLOCKED' ? 'BLOCKED' : 'FAIL',
          `${deepRes.status}: ${deepRes.errorReason || ''}`
        );
        pushTrace('VERIFY', `Deep Link Başarısız (${deepRes.status})`, deepRes.errorReason, 'FAILED');
      }
    }

    // ========================================================
    // STAGE 5 & 6: Hedef Ekran Doğrulama & Sonuç / Kanıt
    // ========================================================
    const evalOutcome = this.evaluateFinalCaseResult({
      hasAppLink,
      hasDeepLink,
      appLinkStatus: caseItem.appLinkResult.status,
      deepLinkStatus: caseItem.deepLinkResult.status,
    });

    caseItem.overallResult = evalOutcome.overallResult;
    caseItem.status = evalOutcome.caseStatus;
    caseItem.durationMs = Date.now() - startMs;
    caseItem.completedAt = new Date().toISOString();

    if (evalOutcome.overallResult === 'PASS') {
      caseItem.errorMessage = undefined;
      updateStep(
        4,
        'PASS',
        caseItem.appLinkResult.destinationReason ||
          caseItem.deepLinkResult.destinationReason ||
          'Hedef ekran doğrulandı'
      );
      updateStep(
        5,
        'PASS',
        `Genel Sonuç: PASS (App Link: ${caseItem.appLinkResult.status}, Deep Link: ${caseItem.deepLinkResult.status})`
      );
      pushTrace(
        'RESULT',
        `6. Sonuç & Kanıt: PASS`,
        `App Link: ${caseItem.appLinkResult.status} | Deep Link: ${caseItem.deepLinkResult.status}`,
        'SUCCESS'
      );
    } else if (evalOutcome.overallResult === 'FAIL') {
      const reasons: string[] = [];
      if (hasAppLink && caseItem.appLinkResult.status !== 'PASS') {
        reasons.push(`App Link (${caseItem.appLinkResult.status}): ${caseItem.appLinkResult.errorReason || ''}`);
      }
      if (hasDeepLink && caseItem.deepLinkResult.status !== 'PASS') {
        reasons.push(`Deep Link (${caseItem.deepLinkResult.status}): ${caseItem.deepLinkResult.errorReason || ''}`);
      }
      caseItem.errorMessage = redactCredentialsInText(reasons.join(' | ') || evalOutcome.summaryMessage || 'Test başarısız');
      updateStep(4, 'FAIL', caseItem.errorMessage);
      updateStep(
        5,
        'FAIL',
        `Genel Sonuç: FAIL (App Link: ${caseItem.appLinkResult.status}, Deep Link: ${caseItem.deepLinkResult.status})`
      );
      pushTrace('RESULT', `6. Sonuç & Kanıt: FAIL`, caseItem.errorMessage, 'FAILED');
    } else {
      caseItem.errorMessage = redactCredentialsInText(evalOutcome.summaryMessage);
      updateStep(4, evalOutcome.overallResult === 'BLOCKED' ? 'BLOCKED' : 'SKIPPED', caseItem.errorMessage);
      updateStep(
        5,
        evalOutcome.overallResult === 'BLOCKED' ? 'BLOCKED' : 'SKIPPED',
        `Genel Sonuç: ${evalOutcome.overallResult}`
      );
      pushTrace('RESULT', `6. Sonuç & Kanıt: ${evalOutcome.overallResult}`, caseItem.errorMessage, 'WARNING');
    }

    this.syncMetaFromResults(caseItem);
    if (onCaseUpdate) onCaseUpdate({ ...caseItem });
    return caseItem;
  }

  /**
   * Executes both App Link and Deep Link independently for an Excel row, recording two separate results
   * and computing the combined final case result.
   */
  static async executeBothLinks(
    caseItem: ExecutableTestCaseItem,
    deviceId: string,
    targetApp: TargetAppConfig,
    runtimeCredentials: RuntimeCredentials = {},
    authConfig?: RunAuthConfig,
    callbacks: PrerequisiteRunnerCallbacks = {},
    isolationMode: LinkIsolationMode = 'COLD_START'
  ): Promise<ExecutableTestCaseItem> {
    return this.executeDeepLinkCase(
      caseItem,
      deviceId,
      targetApp,
      runtimeCredentials,
      authConfig,
      callbacks,
      'BOTH',
      isolationMode
    );
  }

  private static syncMetaFromResults(caseItem: ExecutableTestCaseItem): void {
    if (!caseItem.deepLinkMeta) return;
    const meta = caseItem.deepLinkMeta;
    if (caseItem.appLinkResult) {
      meta.appLinkResult = caseItem.appLinkResult;
      meta.appLinkStatus = caseItem.appLinkResult.status;
      meta.appLinkDurationMs = caseItem.appLinkResult.durationMs;
      meta.appLinkError = caseItem.appLinkResult.errorReason;
      meta.appLinkScreenshot = caseItem.appLinkResult.screenshotPath;
    }
    if (caseItem.deepLinkResult) {
      meta.deepLinkResult = caseItem.deepLinkResult;
      meta.deepLinkStatus = caseItem.deepLinkResult.status;
      meta.deepLinkDurationMs = caseItem.deepLinkResult.durationMs;
      meta.deepLinkError = caseItem.deepLinkResult.errorReason;
      meta.deepLinkScreenshot = caseItem.deepLinkResult.screenshotPath;
    }
    meta.overallResult = caseItem.overallResult;
    meta.resolvedPackage =
      caseItem.deepLinkResult?.foregroundPackage || caseItem.appLinkResult?.foregroundPackage;
    meta.resolvedActivity =
      caseItem.deepLinkResult?.resolvedActivity || caseItem.appLinkResult?.resolvedActivity;
  }
}
