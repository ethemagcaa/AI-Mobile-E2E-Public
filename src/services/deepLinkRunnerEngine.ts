import { invoke } from '@tauri-apps/api/core';
import {
  TestRunSession,
  CaseEvidenceLedgerItem,
} from '../types/runner';
import { SessionPrerequisiteManager } from './sessionPrerequisiteManager';
import {
  redactCredentialsInText,
  makeInitialSubResult,
  maskMsisdn,
  normalizeMsisdn,
} from './deepLinkExcelService';
import { SessionStorageManager } from './sessionStorageManager';

export type DeepLinkRunnerState =
  | 'IDLE'
  | 'RUNNING'
  | 'PAUSING'
  | 'PAUSED'
  | 'RESUMING'
  | 'FINISHING'
  | 'FINISHED'
  | 'COMPLETED'
  | 'FAILED'
  | 'BLOCKED';

export interface DeepLinkRunnerCallbacks {
  onSessionUpdate: (session: TestRunSession) => void;
  onLog: (message: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void;
}

export class DeepLinkRunnerEngine {
  private static currentState: DeepLinkRunnerState = 'IDLE';
  private static activeRunId: string | null = null;
  private static activeDeviceId: string | null = null;
  private static activeAbortController: AbortController | null = null;
  private static pausedCaseIndex: number = -1;
  private static pausedLinkStage: 'BOTH' | 'DEEP_LINK' = 'BOTH';
  private static resumeResolver: (() => void) | null = null;

  public static getState(): DeepLinkRunnerState {
    return this.currentState;
  }

  public static isExecutionActive(): boolean {
    const s = this.currentState;
    return (
      s === 'RUNNING' ||
      s === 'PAUSING' ||
      s === 'PAUSED' ||
      s === 'RESUMING' ||
      s === 'FINISHING'
    );
  }

  public static getActiveRunId(): string | null {
    return this.activeRunId;
  }

  public static getPausedCaseIndex(): number {
    return this.pausedCaseIndex;
  }

  public static getPausedLinkStage(): 'BOTH' | 'DEEP_LINK' {
    return this.pausedLinkStage;
  }

  /**
   * Resets case statuses when starting a fresh run after a previous completed/finished run.
   * If selectedIndices is provided, only resets the specified test cases.
   */
  public static resetSessionForFreshRun(session: TestRunSession, selectedIndices?: number[]): void {
    const hasSelection = selectedIndices && selectedIndices.length > 0;
    for (let idx = 0; idx < session.testCases.length; idx++) {
      if (hasSelection && !selectedIndices!.includes(idx)) {
        continue;
      }
      const tc = session.testCases[idx];
      const meta = tc.deepLinkMeta;
      const appUri = meta?.appLinkUri ?? meta?.shortUri ?? tc.appLinkUri;
      const deepUri = meta?.deepLinkUri ?? meta?.appUri ?? tc.deepLinkUri;
      const hasAnyLink = Boolean((appUri && appUri.trim()) || (deepUri && deepUri.trim()));

      tc.appLinkResult = makeInitialSubResult('APP_LINK', appUri);
      tc.deepLinkResult = makeInitialSubResult('DEEP_LINK', deepUri);
      tc.overallResult = hasAnyLink ? 'NOT_RUN' : 'NOT_APPLICABLE';
      tc.status = hasAnyLink ? 'PENDING' : 'NOT_APPLICABLE';
      tc.errorMessage = hasAnyLink ? undefined : 'Her iki bağlantı da N/A (NOT_APPLICABLE)';
      tc.durationMs = undefined;
      tc.startedAt = undefined;
      tc.completedAt = undefined;

      if (meta) {
        meta.appLinkResult = { ...tc.appLinkResult };
        meta.appLinkStatus = tc.appLinkResult.status;
        meta.appLinkDurationMs = 0;
        meta.appLinkError = undefined;
        meta.deepLinkResult = { ...tc.deepLinkResult };
        meta.deepLinkStatus = tc.deepLinkResult.status;
        meta.deepLinkDurationMs = 0;
        meta.deepLinkError = undefined;
        meta.overallResult = tc.overallResult;
        meta.authStatus = undefined;
      }

      if (tc.steps) {
        for (const step of tc.steps) {
          step.status = 'PENDING';
          step.errorMessage = undefined;
          step.startedAt = undefined;
          step.completedAt = undefined;
        }
      }
    }
    if (!hasSelection) {
      session.activeLiveTrace = [];
      session.executionLedger = [];
      session.endTimeMs = undefined;
      session.completedAt = undefined;
      session.durationMs = 0;
    }
    this.recalculateStats(session);
  }

  /**
   * Starts execution from the beginning or resumes from the first pending case.
   * Pause/Resume continues within the same active execution loop and runId without duplicate execution.
   */
  public static async executeSession(
    session: TestRunSession,
    deviceId: string,
    callbacks: DeepLinkRunnerCallbacks,
    resumeFromPending: boolean = false,
    selectedIndices?: number[]
  ): Promise<void> {
    if (this.currentState === 'PAUSED') {
      this.resumeExecution();
      return;
    }

    if (this.isExecutionActive()) {
      callbacks.onLog('[RUNNER] Başka bir Deep Link koşumu zaten aktif.', 'warning', 'DEEP_LINK');
      return;
    }

    let startIndex = 0;
    if (resumeFromPending) {
      const pendingIdx = session.testCases.findIndex(
        (c) => c.status === 'PENDING' || c.status === 'RUNNING' || c.status === 'AUTH_PREREQUISITE_BLOCKED'
      );
      startIndex = pendingIdx >= 0 ? pendingIdx : 0;
      callbacks.onLog(
        `[RUNNER:RESUME] Koşum kaldığı yerden devam ettiriliyor (Hedef Case: ${startIndex + 1}/${session.testCases.length})`,
        'info',
        'DEEP_LINK'
      );
    } else {
      // If starting fresh or with selection, reset appropriately
      const hasSelection = selectedIndices && selectedIndices.length > 0;
      if (hasSelection) {
        this.resetSessionForFreshRun(session, selectedIndices);
        session.runId = `run_dl_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      } else if (
        session.testCases.some(
          (c) => c.status !== 'PENDING' && c.status !== 'NOT_APPLICABLE' && c.status !== 'SKIPPED_UNSUPPORTED'
        )
      ) {
        this.resetSessionForFreshRun(session);
        session.runId = `run_dl_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      }
    }

    if (!session.runId || !session.runId.startsWith('run_dl_')) {
      session.runId = `run_dl_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    }

    this.activeRunId = session.runId;
    this.activeDeviceId = deviceId;
    this.activeAbortController = new AbortController();
    this.currentState = 'RUNNING';
    this.pausedCaseIndex = -1;
    this.pausedLinkStage = 'BOTH';

    session.status = 'RUNNING';
    if (!session.startTimeMs || startIndex === 0) {
      session.startTimeMs = Date.now();
      session.startedAt = new Date(session.startTimeMs).toISOString();
      session.durationMs = 0;
    }
    if (!session.activeLiveTrace) {
      session.activeLiveTrace = [];
    }

    const safeNotifySession = (s: TestRunSession) => {
      try {
        callbacks.onSessionUpdate(s);
      } catch (err) {
        console.warn('[RUNNER] onSessionUpdate callback error suppressed:', err);
      }
    };

    this.recalculateStats(session);
    const hasSelection = selectedIndices && selectedIndices.length > 0;
    const countInfo = hasSelection
      ? `seçili ${selectedIndices!.length}/${session.testCases.length}`
      : `Toplam: ${session.testCases.length} vaka`;
    callbacks.onLog(
      `[RUNNER:START] Deep Link Test Koşumu başlatıldı (Run ID: ${this.activeRunId}, Cihaz: ${deviceId}, ${countInfo})`,
      'info',
      'DEEP_LINK'
    );
    safeNotifySession({ ...session });
    await SessionStorageManager.saveSession(session);

    let lastFailedAuthMsisdn: string | null = null;
    let consecutiveDiffAccountAuthFailures = 0;

    try {
      for (let i = startIndex; i < session.testCases.length; i++) {
        if (selectedIndices && selectedIndices.length > 0 && !selectedIndices.includes(i)) {
          continue;
        }

        if (this.activeAbortController.signal.aborted || (this.currentState as DeepLinkRunnerState) === 'FINISHING') {
          break;
        }

        // Safe boundary check before case i
        const shouldContinueCase = await this.waitIfPausedAtBoundary(session, i, 'BOTH', callbacks);
        if (!shouldContinueCase) {
          break;
        }

        const tc = session.testCases[i];
        const meta = tc.deepLinkMeta;
        const appUri = meta?.appLinkUri ?? meta?.shortUri ?? tc.appLinkUri;
        const deepUri = meta?.deepLinkUri ?? meta?.appUri ?? tc.deepLinkUri;
        const hasAppLink = Boolean(appUri && appUri.trim());
        const hasDeepLink = Boolean(deepUri && deepUri.trim());

        if (!hasAppLink && !hasDeepLink) {
          tc.status = 'NOT_APPLICABLE';
          tc.overallResult = 'NOT_APPLICABLE';
          if (meta) meta.overallResult = 'NOT_APPLICABLE';
          this.recalculateStats(session);
          safeNotifySession({ ...session });
          await SessionStorageManager.saveSession(session);
          continue;
        }

        session.currentCaseIndex = i;
        safeNotifySession({ ...session });

        // Phase J.3.2 Unified Execution:
        // ACCOUNT_CHECK → LOGIN_IF_REQUIRED → PREPARE_LINK_TEST → LAUNCH_APP_LINK → VERIFY_APP_LINK → RESET_BASELINE → LAUNCH_DEEP_LINK → VERIFY_DEEP_LINK → SAVE_CASE_RESULT
        const updated = await SessionPrerequisiteManager.executeDeepLinkCase(
          tc,
          deviceId,
          session.targetApp,
          session.runtimeCredentials,
          session.authConfig,
          {
            onLog: (msg, type, action) => callbacks.onLog(redactCredentialsInText(msg), type, action),
            onTrace: (traceItem) => {
              session.activeLiveTrace = [...(session.activeLiveTrace || []).slice(-39), traceItem];
              safeNotifySession({ ...session });
            },
            onCaseUpdate: (c) => {
              session.testCases[i] = c;
              safeNotifySession({ ...session });
            },
            shouldAbortOrPause: () =>
              this.activeAbortController?.signal.aborted ||
              (this.currentState as DeepLinkRunnerState) === 'PAUSING' ||
              (this.currentState as DeepLinkRunnerState) === 'PAUSED' ||
              (this.currentState as DeepLinkRunnerState) === 'FINISHING',
          },
          'BOTH',
          session.linkIsolationMode || 'COLD_START'
        );

        session.testCases[i] = updated;
        if (updated.deepLinkMeta?.verifiedAccountMsisdn) {
          session.verifiedAccountMsisdn = updated.deepLinkMeta.verifiedAccountMsisdn;
          session.authenticatedAccount = updated.deepLinkMeta.authenticatedAccount;
          session.sessionVerifiedAt = updated.deepLinkMeta.sessionVerifiedAt;
        }

        // Requirement 6: Devre Kesici (Circuit breaker) for systemic auth failures:
        // İki FARKLI hesapta üst üste login başarısız olursa, koşumu derhal PAUSE et.
        const authStatus = updated.deepLinkMeta?.authStatus;
        const currentTargetAccount = normalizeMsisdn(
          updated.deepLinkMeta?.targetAccount || updated.targetData || ''
        );

        if (authStatus === 'AUTH_PREREQUISITE_BLOCKED' || authStatus === 'LOGIN_FAILED') {
          if (currentTargetAccount) {
            if (lastFailedAuthMsisdn && lastFailedAuthMsisdn !== currentTargetAccount) {
              consecutiveDiffAccountAuthFailures++;
            } else if (!lastFailedAuthMsisdn) {
              lastFailedAuthMsisdn = currentTargetAccount;
              consecutiveDiffAccountAuthFailures = 1;
            }
          }

          if (consecutiveDiffAccountAuthFailures >= 2) {
            callbacks.onLog(
              `[CIRCUIT_BREAKER:PAUSE] İki farklı hesapta (${maskMsisdn(lastFailedAuthMsisdn || '')} ve ${maskMsisdn(currentTargetAccount)}) üst üste login başarısız oldu. Koşum PAUSE durumuna alındı. Devam etmek için 'Devam Et' butonunu kullanabilirsiniz.`,
              'error',
              'CIRCUIT_BREAKER'
            );
            this.currentState = 'PAUSED';
            session.status = 'PAUSED';
            this.pausedCaseIndex = i + 1;
            this.recalculateStats(session);
            safeNotifySession({ ...session });
            await SessionStorageManager.saveSession(session);
          }
        } else if (authStatus === 'AUTHENTICATED_MATCHED' || authStatus === 'AUTHENTICATED_REUSED') {
          lastFailedAuthMsisdn = null;
          consecutiveDiffAccountAuthFailures = 0;
        }

        this.recalculateStats(session);
        safeNotifySession({ ...session });

        // Save atomic checkpoint after each case
        await SessionStorageManager.saveSession(session);

        if (this.activeAbortController.signal.aborted || (this.currentState as DeepLinkRunnerState) === 'FINISHING') {
          break;
        }
      }

      // Finalize run state (Finish, Stop, or Natural Completion)
      if ((this.currentState as DeepLinkRunnerState) === 'FINISHING') {
        this.markRemainingAsNotRun(session, 'Kullanıcı testi bitirdi (NOT_RUN)');
        this.currentState = 'FINISHED';
        session.status = 'COMPLETED';
        session.endTimeMs = Date.now();
        session.completedAt = new Date(session.endTimeMs).toISOString();
        session.durationMs = Math.max(1, session.endTimeMs - (session.startTimeMs || session.endTimeMs));
        this.recalculateStats(session);
        await SessionStorageManager.saveSession(session);
        await this.finalizeLedgerAndArtifacts(session, callbacks);

        callbacks.onLog(
          `[RUNNER:FINISHED] Test Koşumu kullanıcı tarafından bitirildi (Run ID: ${this.activeRunId}). Tamamlanan sonuçlar korundu, kalan vakalar 'NOT_RUN' olarak işaretlendi.`,
          'info',
          'DEEP_LINK'
        );
      } else if (this.activeAbortController.signal.aborted) {
        this.markRemainingAsNotRun(session, 'Kullanıcı tarafından durduruldu (NOT_RUN)');
        this.currentState = 'IDLE';
        session.status = 'STOPPED';
        session.endTimeMs = Date.now();
        session.completedAt = new Date(session.endTimeMs).toISOString();
        session.durationMs = Math.max(1, session.endTimeMs - (session.startTimeMs || session.endTimeMs));
        this.recalculateStats(session);
        await SessionStorageManager.saveSession(session);
        await this.finalizeLedgerAndArtifacts(session, callbacks);

        callbacks.onLog('[RUNNER:STOPPED] Test koşumu durduruldu.', 'warning', 'DEEP_LINK');
      } else if ((this.currentState as DeepLinkRunnerState) === 'RUNNING') {
        const hasPending = session.testCases.some((c) => c.status === 'PENDING' || c.status === 'RUNNING');
        if (hasPending) {
          this.currentState = 'FAILED';
          session.status = 'FAILED';
          callbacks.onLog(
            `[RUNNER:INTERRUPTED] Test koşumu beklenmedik şekilde kesintiye uğradı (${session.stats.passed}/${session.stats.total} PASS, ${session.stats.pending} Bekleyen).`,
            'warning',
            'DEEP_LINK'
          );
        } else {
          this.currentState = 'COMPLETED';
          session.status = 'COMPLETED';
          callbacks.onLog(
            `[RUNNER:COMPLETED] Tüm Deep Link vakaları tamamlandı (Run ID: ${this.activeRunId}). PASS: ${session.stats.passed}, FAIL: ${session.stats.failed}, BLOCKED: ${session.stats.blocked}, NOT_RUN/N/A: ${session.stats.skipped}`,
            'success',
            'DEEP_LINK'
          );
        }
        session.endTimeMs = Date.now();
        session.completedAt = new Date(session.endTimeMs).toISOString();
        session.durationMs = Math.max(1, session.endTimeMs - (session.startTimeMs || session.endTimeMs));
        this.recalculateStats(session);
        await SessionStorageManager.saveSession(session);
        await this.finalizeLedgerAndArtifacts(session, callbacks);
      }
    } catch (err: any) {
      this.currentState = 'FAILED';
      session.status = 'FAILED';
      session.endTimeMs = Date.now();
      session.completedAt = new Date(session.endTimeMs).toISOString();
      session.durationMs = Math.max(1, session.endTimeMs - (session.startTimeMs || session.endTimeMs));
      this.recalculateStats(session);
      await SessionStorageManager.saveSession(session);
      callbacks.onLog(
        `[RUNNER:FAILED] Beklenmeyen koşum hatası: ${redactCredentialsInText(err?.message || String(err))}`,
        'error',
        'DEEP_LINK'
      );
    } finally {
      this.pausedCaseIndex = -1;
      this.pausedLinkStage = 'BOTH';
      this.resumeResolver = null;
      safeNotifySession({ ...session });
    }
  }

  private static async waitIfPausedAtBoundary(
    session: TestRunSession,
    caseIndex: number,
    stage: 'BOTH' | 'DEEP_LINK',
    callbacks: DeepLinkRunnerCallbacks
  ): Promise<boolean> {
    if ((this.currentState as DeepLinkRunnerState) !== 'PAUSING') {
      return true;
    }

    this.pausedCaseIndex = caseIndex;
    this.pausedLinkStage = stage;
    this.currentState = 'PAUSED';
    session.status = 'PAUSED';

    const caseLabel = session.testCases[caseIndex]?.id || `#${caseIndex + 1}`;
    const boundaryDesc = stage === 'DEEP_LINK' ? `${caseLabel} (Deep Link öncesi)` : `${caseLabel}`;

    callbacks.onLog(
      `[RUNNER:PAUSED] Test koşumu güvenli sınırda duraklatıldı (Run ID: ${this.activeRunId}, Nokta: ${boundaryDesc}).`,
      'warning',
      'DEEP_LINK'
    );
    callbacks.onSessionUpdate({ ...session });

    await new Promise<void>((resolve) => {
      this.resumeResolver = resolve;
    });
    this.resumeResolver = null;

    if (
      (this.currentState as DeepLinkRunnerState) === 'FINISHING' ||
      this.activeAbortController?.signal.aborted
    ) {
      return false;
    }

    this.currentState = 'RUNNING';
    session.status = 'RUNNING';
    callbacks.onLog(
      `[RUNNER:RESUMED] Test koşumu aynı Run ID (${this.activeRunId}) ile ${boundaryDesc} noktasından devam ediyor.`,
      'info',
      'DEEP_LINK'
    );
    callbacks.onSessionUpdate({ ...session });
    return true;
  }

  private static markRemainingAsNotRun(session: TestRunSession, reason: string): void {
    for (const tc of session.testCases) {
      const meta = tc.deepLinkMeta;
      const hasApp = Boolean(meta?.appLinkUri || meta?.shortUri || tc.appLinkUri);
      const hasDeep = Boolean(meta?.deepLinkUri || meta?.appUri || tc.deepLinkUri);

      if (tc.status === 'PENDING' || tc.status === 'RUNNING') {
        if (hasApp && (!tc.appLinkResult || tc.appLinkResult.status === 'NOT_RUN')) {
          tc.appLinkResult = {
            ...(tc.appLinkResult || makeInitialSubResult('APP_LINK', meta?.appLinkUri || meta?.shortUri)),
            status: 'NOT_RUN',
            errorReason: reason,
          };
          if (meta) {
            meta.appLinkStatus = 'NOT_RUN';
            meta.appLinkResult = tc.appLinkResult;
          }
        }
        if (hasDeep && (!tc.deepLinkResult || tc.deepLinkResult.status === 'NOT_RUN')) {
          tc.deepLinkResult = {
            ...(tc.deepLinkResult || makeInitialSubResult('DEEP_LINK', meta?.deepLinkUri || meta?.appUri)),
            status: 'NOT_RUN',
            errorReason: reason,
          };
          if (meta) {
            meta.deepLinkStatus = 'NOT_RUN';
            meta.deepLinkResult = tc.deepLinkResult;
          }
        }

        const evalRes = SessionPrerequisiteManager.evaluateFinalCaseResult({
          hasAppLink: hasApp,
          hasDeepLink: hasDeep,
          appLinkStatus: tc.appLinkResult?.status || 'NOT_RUN',
          deepLinkStatus: tc.deepLinkResult?.status || 'NOT_RUN',
        });

        tc.overallResult = evalRes.overallResult;
        tc.status = evalRes.caseStatus;
        tc.errorMessage = reason;
        if (meta) {
          meta.overallResult = evalRes.overallResult;
        }
      }
    }
  }

  /**
   * Builds sanitized CaseEvidenceLedgerItem entries for Deep Link cases (never persisting OTP or raw MSISDNs)
   * and triggers Corporate Excel results export if originalWorkbookPath is set.
   */
  public static buildDeepLinkLedger(session: TestRunSession): CaseEvidenceLedgerItem[] {
    return session.testCases.map((tc) => {
      const meta = tc.deepLinkMeta;
      const appRes = tc.appLinkResult || meta?.appLinkResult;
      const deepRes = tc.deepLinkResult || meta?.deepLinkResult;
      const overall = (tc.overallResult || meta?.overallResult || tc.status) as string;

      const appStatus = appRes?.status || (meta?.appLinkStatus as string) || (meta?.shortUri ? 'NOT_RUN' : 'NOT_APPLICABLE');
      const deepStatus = deepRes?.status || (meta?.deepLinkStatus as string) || (meta?.appUri ? 'NOT_RUN' : 'NOT_APPLICABLE');

      const appErr =
        appStatus === 'PASS' || appStatus === 'NOT_APPLICABLE' || appStatus === 'NOT_RUN'
          ? ''
          : redactCredentialsInText(appRes?.errorReason || meta?.appLinkError || '');
      const deepErr =
        deepStatus === 'PASS' || deepStatus === 'NOT_APPLICABLE' || deepStatus === 'NOT_RUN'
          ? ''
          : redactCredentialsInText(deepRes?.errorReason || meta?.deepLinkError || '');

      const authSessionStatus = redactCredentialsInText(
        meta?.authStatus || (meta?.requiresLogin ? 'Giriş Gerekli' : 'NON_LOGIN')
      );

      const evidenceParts: string[] = [];
      if (appRes?.screenshotPath) evidenceParts.push(appRes.screenshotPath);
      if (deepRes?.screenshotPath && deepRes.screenshotPath !== appRes?.screenshotPath) {
        evidenceParts.push(deepRes.screenshotPath);
      }

      return {
        workbookName: session.fileName,
        sheetName: tc.sourceSheet || session.suites[0]?.sourceSheet || 'DEEPLİNK KONTROLLERİ',
        excelRowNumber: tc.excelRowNumber,
        caseId: tc.id,
        originalCaseId: tc.originalCaseId || tc.id.replace(/^DL_/, ''),
        caseName: tc.name,
        originalActionText: `App Link: ${meta?.shortUri || 'N/A'} | Deep Link: ${meta?.appUri || 'N/A'}`,
        originalExpectedResult: meta?.expectedDestination || meta?.notes || '',
        targetDataMasked: meta?.maskedTargetData || (tc.targetData ? redactCredentialsInText(tc.targetData) : undefined),
        inputDataSource: 'CORPORATE_DEEPLINK_EXCEL',
        executedActions: [
          meta?.shortUri ? `VIEW ${meta.shortUri} -> ${appStatus}` : 'APP_LINK: N/A',
          meta?.appUri ? `VIEW ${meta.appUri} -> ${deepStatus}` : 'DEEP_LINK: N/A',
        ],
        executionEngine: 'INSPECTOR',
        status: tc.status,
        startedAt: tc.startedAt,
        completedAt: tc.completedAt,
        durationMs: tc.durationMs || (appRes?.durationMs || 0) + (deepRes?.durationMs || 0),
        failureReason: redactCredentialsInText(tc.errorMessage),
        failureScreenshot: deepRes?.screenshotPath || appRes?.screenshotPath,
        steps: (tc.steps || []).map((s) => ({
          order: s.order,
          actionText: redactCredentialsInText(s.originalActionText),
          expectedResult: redactCredentialsInText(s.originalExpectedResult),
          targetDataMasked: meta?.maskedTargetData,
          executedActions: [],
          executionEngine: 'INSPECTOR',
          status: s.status,
          startedAt: s.startedAt,
          completedAt: s.completedAt,
          durationMs: s.durationMs,
          failureReason: redactCredentialsInText(s.errorMessage),
        })),
        // Phase J.3 Corporate Deep Link Export Fields
        isDeepLinkCase: true,
        appLinkStatus: appStatus,
        appLinkFailureReason: appErr,
        appLinkDurationMs: appRes?.durationMs || meta?.appLinkDurationMs || 0,
        deepLinkStatus: deepStatus,
        deepLinkFailureReason: deepErr,
        deepLinkDurationMs: deepRes?.durationMs || meta?.deepLinkDurationMs || 0,
        overallStatus:
          overall === 'DESTINATION_VERIFIED' ? 'PASS' : overall,
        authSessionStatus,
        evidenceReference: evidenceParts.join(' ; ') || (overall === 'PASS' ? 'UI Hierarchy Verified' : ''),
      };
    });
  }

  private static async finalizeLedgerAndArtifacts(
    session: TestRunSession,
    callbacks: DeepLinkRunnerCallbacks
  ): Promise<void> {
    const ledger = this.buildDeepLinkLedger(session);
    session.executionLedger = ledger;

    const runDir = session.artifactManifest?.runDir || `evidence\\${session.runId}`;
    const screenshots: string[] = [];
    for (const tc of session.testCases) {
      if (tc.appLinkResult?.screenshotPath) screenshots.push(tc.appLinkResult.screenshotPath);
      if (tc.deepLinkResult?.screenshotPath) screenshots.push(tc.deepLinkResult.screenshotPath);
    }

    session.artifactManifest = {
      runId: session.runId,
      runDir,
      originalWorkbookPath: session.originalWorkbookPath,
      executionJsonPath: `${runDir}\\execution.json`,
      videoFiles: session.artifactManifest?.videoFiles || [],
      screenshots,
    };

    // Save standardized run_summary.json (Adım 1.1)
    const executedCases = session.testCases.filter(
      (tc) => tc.status !== 'NOT_APPLICABLE' && tc.status !== 'NOT_RUN' && tc.startedAt
    );
    const summary = {
      runId: session.runId,
      runDir,
      timestamp: new Date().toISOString(),
      deviceId: this.activeDeviceId || 'unknown',
      packageName: session.targetApp?.packageName,
      stats: session.stats,
      sessionPreservedAfterForceStop: true,
      isolationMode: session.linkIsolationMode || 'COLD_START',
      totalExecuted: executedCases.length,
      passedCases: executedCases.filter((tc) => tc.overallResult === 'PASS' || tc.status === 'PASS').length,
      failedCases: executedCases.filter((tc) => tc.overallResult === 'FAIL' || tc.status === 'FAIL').length,
      blockedCases: executedCases.filter((tc) => tc.status === 'BLOCKED' || tc.status === 'AUTH_PREREQUISITE_BLOCKED').length,
      testCases: (executedCases.length > 0 ? executedCases : session.testCases).map((tc) => ({
        testCase: tc.name,
        excelRowNumber: tc.excelRowNumber,
        targetData: tc.deepLinkMeta?.maskedTargetData || tc.targetData,
        appLinkUri: tc.deepLinkMeta?.shortUri || tc.appLinkUri,
        deepLinkUri: tc.deepLinkMeta?.appUri || tc.deepLinkUri,
        appLinkResult: tc.appLinkResult,
        deepLinkResult: tc.deepLinkResult,
        overallResult: tc.overallResult || tc.status,
        errorMessage: tc.errorMessage,
        durationMs: tc.durationMs,
      })),
    };

    try {
      await invoke('save_run_summary', {
        runId: session.runId || 'current_run',
        summaryJson: JSON.stringify(summary, null, 2),
      });
      callbacks.onLog(`[RUNNER:SUMMARY] Koşum özeti kaydedildi: ${runDir}\\run_summary.json`, 'success', 'EXPORT');
    } catch (sumErr) {
      console.warn('[RUNNER:SUMMARY] save_run_summary error:', sumErr);
    }

    if (session.originalWorkbookPath) {
      try {
        const outPath = `${runDir}\\results.xlsx`;
        const resPath = await invoke<string>('export_results_excel', {
          payload: {
            originalPath: session.originalWorkbookPath,
            outputPath: outPath,
            ledgerJsonPath: `${runDir}\\execution.json`,
            ledgerData: JSON.stringify(ledger, null, 2),
            videoPath: null,
          },
        });
        session.artifactManifest.resultsWorkbookPath = resPath;
        callbacks.onLog(`[RUNNER:EXPORT] Deep Link sonuç Excel dosyası oluşturuldu: ${resPath}`, 'success', 'EXPORT');
      } catch (e: any) {
        callbacks.onLog(
          `[RUNNER:EXPORT_WARN] Otomatik Excel dışa aktarma uyarısı: ${e?.message || e}`,
          'warning',
          'EXPORT'
        );
      }
    }
  }

  public static pauseExecution(): void {
    if (this.currentState === 'RUNNING') {
      this.currentState = 'PAUSING';
    }
  }

  public static resumeExecution(): void {
    if (this.currentState === 'PAUSED' && this.resumeResolver) {
      this.currentState = 'RESUMING';
      this.resumeResolver();
    }
  }

  public static finishExecution(): void {
    if (this.isExecutionActive()) {
      this.currentState = 'FINISHING';
      if (this.resumeResolver) {
        this.resumeResolver();
      }
    }
  }

  public static stopExecution(): void {
    if (this.activeAbortController) {
      this.activeAbortController.abort();
    }
    if (this.resumeResolver) {
      this.resumeResolver();
    }
    this.currentState = 'IDLE';
  }

  public static recalculateStats(session: TestRunSession): void {
    let passed = 0;
    let failed = 0;
    let blocked = 0;
    let skipped = 0;

    session.testCases.forEach((c) => {
      const overall = c.overallResult || c.deepLinkMeta?.overallResult;
      if (overall === 'PASS' || c.status === 'DESTINATION_VERIFIED' || c.status === 'PASS') {
        passed++;
      } else if (
        overall === 'NOT_APPLICABLE' ||
        overall === 'NOT_RUN' ||
        c.status === 'NOT_APPLICABLE' ||
        c.status === 'SKIPPED_UNSUPPORTED' ||
        c.status === 'SKIPPED' ||
        c.status === 'NOT_RUN'
      ) {
        skipped++;
      } else if (
        overall === 'BLOCKED' ||
        c.status === 'AUTH_PREREQUISITE_BLOCKED' ||
        c.status === 'BLOCKED' ||
        c.status === 'DEVICE_SETUP_BLOCKED'
      ) {
        blocked++;
      } else if (
        overall === 'FAIL' ||
        c.status === 'FAIL' ||
        c.status === 'LOGIN_FAILED' ||
        c.status === 'LINK_RESOLUTION_FAILED' ||
        c.status === 'BROWSER_FALLBACK' ||
        c.status === 'APP_CHOOSER_DISPLAYED' ||
        c.status === 'WRONG_PACKAGE' ||
        c.status === 'WRONG_DESTINATION' ||
        c.status === 'ASSERTION_FAILED' ||
        c.status === 'TIMEOUT'
      ) {
        failed++;
      }
    });

    session.stats = {
      total: session.testCases.length,
      pending: session.testCases.filter((c) => c.status === 'PENDING').length,
      running: session.testCases.filter((c) => c.status === 'RUNNING').length,
      passed,
      failed,
      blocked,
      skipped,
    };
  }
}
