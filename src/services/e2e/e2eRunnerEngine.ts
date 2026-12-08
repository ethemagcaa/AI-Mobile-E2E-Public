import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { E2EAdapter } from './e2eAdapter';
import { UniversalAndroidDriverService } from '../device/universalAndroidDriver';
import {
  TestRunSession,
  LiveExecutionTraceItem,
  CaseEvidenceLedgerItem,
  RunArtifactManifest,
} from '../../types/runner';
import { getGeminiModel } from '../../config/aiConfig';


export interface E2ERunnerCallbacks {
  onSessionUpdate: (session: TestRunSession) => void;
  onLog: (message: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void;
}

export class E2ERunnerEngine {
  private static isRunning = false;
  private static activeSessionId: string | null = null;
  private static activeRunDir: string | null = null;
  private static activeScreenshotsDir: string | null = null;
  private static activeVideoFiles: string[] = [];
  private static failureScreenshots: string[] = [];
  private static recordingRotationTimer: any = null;
  private static unlistenFn: (() => void) | null = null;
  private static browserEventSource: EventSource | null = null;

  private static isTauri(): boolean {
    return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  }

  public static isExecutionActive(): boolean {
    return this.isRunning;
  }

  public static getActiveSessionId(): string | null {
    return this.activeSessionId;
  }

  /**
   * Resets active runner state, closing listeners and removing active locks.
   */
  public static cleanupSession(): void {
    this.isRunning = false;
    this.activeSessionId = null;
    if (this.recordingRotationTimer) {
      clearInterval(this.recordingRotationTimer);
      this.recordingRotationTimer = null;
    }
    if (this.unlistenFn) {
      try {
        this.unlistenFn();
      } catch {}
      this.unlistenFn = null;
    }
    if (this.browserEventSource) {
      try {
        this.browserEventSource.close();
      } catch {}
      this.browserEventSource = null;
    }
  }

  /**
   * Finalizes evidence package and exports results workbook at session completion.
   */
  private static async finalizeEvidencePackage(
    session: TestRunSession,
    onLog: (msg: string, type?: any, action?: string) => void
  ): Promise<void> {
    if (!this.activeRunDir) return;

    try {
      const runDir = this.activeRunDir;
      const deviceId = session.selectedDevice?.id;

      if (!session.completedAt) {
        session.completedAt = new Date().toISOString();
      }
      if (session.startTimeMs) {
        session.durationMs = Math.max(0, new Date(session.completedAt).getTime() - session.startTimeMs);
      }

      // 1. Stop video recording if device was active
      if (deviceId && this.isTauri()) {
        try {
          const videoName = `rec_part_${Date.now()}.mp4`;
          const destVideoPath = `${runDir}\\video\\${videoName}`;
          await invoke('device_stop_recording', {
            deviceId,
            destinationPath: destVideoPath,
          });
          this.activeVideoFiles.push(destVideoPath);
          onLog(`[RECORDING] Ekran kaydı durduruldu ve kaydedildi: ${destVideoPath}`, 'success', 'EVIDENCE');
        } catch (e: any) {
          // Recording may have already stopped or not started
        }
      }

      // 2. Build execution ledger from session testCases
      const ledger: CaseEvidenceLedgerItem[] = session.testCases.map((tc) => {
        const recCase = tc as any;
        const recordedCaseActions: string[] =
          Array.isArray(recCase.recordedExecutedActions) && recCase.recordedExecutedActions.length > 0
            ? recCase.recordedExecutedActions
            : tc.steps.map((s) => s.originalActionText);

        const caseSteps = tc.steps.map((st) => {
          const recStep = st as any;
          const resolvedStatus =
            st.status === 'PENDING' && (tc.status === 'PASS' || tc.status === 'FAIL' || tc.status === 'BLOCKED')
              ? (tc.status as any)
              : st.status;
            const stepRawTd = st.targetData || (tc.steps.length === 1 ? tc.targetData : undefined);
            const stepMasked = stepRawTd
              ? stepRawTd.replace(/(0?5\d{1})[\s-]?(\d{3})[\s-]?(\d{2})[\s-]?(\d{2})/g, '$1***$4')
              : undefined;
            return {
              order: st.order,
              actionText: st.originalActionText,
              expectedResult: st.originalExpectedResult,
              targetDataMasked: stepMasked,
            inputDataSource: recStep.inputDataSource || recCase.recordedInputDataSource,
            executedActions:
              Array.isArray(recStep.executedActions) && recStep.executedActions.length > 0
                ? recStep.executedActions
                : recordedCaseActions,
            executionEngine: (st.executionMethod || 'INSPECTOR') as any,
            engineReason: st.methodReason,
            screenBefore: recStep.screenBefore || recCase.recordedScreenBefore,
            screenAfter: recStep.screenAfter || recCase.recordedScreenAfter,
            verificationEvidence: recStep.verificationEvidence || recCase.recordedVerificationEvidence,
            status: resolvedStatus,
            startedAt: st.startedAt || tc.startedAt,
            completedAt: st.completedAt || tc.completedAt,
            durationMs: st.durationMs,
            failureReason: st.errorMessage || (resolvedStatus === 'FAIL' ? tc.errorMessage : undefined),
            screenshotPath: st.screenshotPath,
          };
        });

        const matchedFailureScreenshot = this.failureScreenshots.find((p) => p.includes(tc.id));

        return {
          workbookName: session.fileName,
          sheetName: tc.sourceSheet,
          excelRowNumber: tc.excelRowNumber,
          caseId: tc.id,
          originalCaseId: tc.originalCaseId,
          caseName: tc.name,
          originalActionText: tc.steps[0]?.originalActionText || '',
          originalExpectedResult: tc.steps.map((s) => s.originalExpectedResult).filter(Boolean).join(' • '),
          targetDataMasked: tc.targetData
            ? tc.targetData.replace(/(0?5\d{1})[\s-]?(\d{3})[\s-]?(\d{2})[\s-]?(\d{2})/g, '$1***$4')
            : undefined,
          inputDataSource: recCase.recordedInputDataSource,
          executedActions: recordedCaseActions,
          executionEngine: tc.steps.some((s) => s.executionMethod === 'E2E_AI')
            ? 'E2E_AI'
            : tc.steps.some((s) => s.executionMethod === 'HYBRID')
            ? 'HYBRID'
            : 'INSPECTOR',
          screenBefore: recCase.recordedScreenBefore,
          screenAfter: recCase.recordedScreenAfter,
          verificationEvidence: recCase.recordedVerificationEvidence,
          status: tc.status,
          startedAt: tc.startedAt,
          completedAt: tc.completedAt,
          durationMs:
            tc.durationMs ||
            (tc.startedAt && tc.completedAt
              ? Math.max(0, new Date(tc.completedAt).getTime() - new Date(tc.startedAt).getTime())
              : undefined),
          failureReason: tc.errorMessage,
          failureScreenshot: matchedFailureScreenshot,
          steps: caseSteps,
        };
      });

      session.executionLedger = ledger;

      // 3. Manifest creation
      const manifest: RunArtifactManifest = {
        runId: session.runId,
        runDir,
        originalWorkbookPath: session.originalWorkbookPath,
        resultsWorkbookPath: `${runDir}\\results.xlsx`,
        executionJsonPath: `${runDir}\\execution.json`,
        videoDir: `${runDir}\\video`,
        screenshotsDir: `${runDir}\\screenshots`,
        videoFiles: [...this.activeVideoFiles],
        screenshots: [...this.failureScreenshots],
      };
      session.artifactManifest = manifest;

      // 4. Export results workbook if original path or fileName is available
      if (this.isTauri()) {
        try {
          const effectiveOriginalPath =
            session.originalWorkbookPath ||
            (session.fileName ? session.fileName : null);

          if (effectiveOriginalPath) {
            const exportReq = {
              originalPath: effectiveOriginalPath,
              outputPath: `${runDir}\\results.xlsx`,
              ledgerJsonPath: `${runDir}\\execution.json`,
              ledgerData: JSON.stringify(ledger, null, 2),
              videoPath: this.activeVideoFiles[0] || null,
            };
            const outResultPath = await invoke<string>('export_results_excel', { payload: exportReq });
            manifest.resultsWorkbookPath = outResultPath;
            session.originalWorkbookPath = effectiveOriginalPath;
            onLog(`[EVIDENCE] Orijinal Excel sonuç dosyası otomatik üretildi: ${outResultPath}`, 'success', 'EVIDENCE');
          }
        } catch (exportErr: any) {
          onLog(`[EVIDENCE_WARN] Excel sonuç dışa aktarımı tamamlanamadı: ${exportErr?.message || exportErr}`, 'warning', 'EVIDENCE');
        }
      }
    } catch (e: any) {
      console.error('[E2E_ENGINE] Evidence finalization failed:', e);
    }
  }

  /**
   * Stops the active e2e test execution.
   */
  public static async stopExecution(): Promise<void> {
    try {
      if (this.isTauri()) {
        await invoke('stop_e2e_session');
      } else {
        await fetch('/api/e2e/stop', { method: 'POST' });
      }
    } catch (e) {
      console.error('[E2E_ENGINE] Stop failed:', e);
    } finally {
      this.cleanupSession();
    }
  }

  /**
   * Executes a full test run or single test case through TesterArmy e2e.
   */
  public static async executeSession(
    session: TestRunSession,
    callbacks: E2ERunnerCallbacks,
    targetCaseIndex?: number
  ): Promise<TestRunSession> {
    const { onSessionUpdate, onLog } = callbacks;

    if (this.isRunning) {
      onLog('[E2E_ENGINE] Devam eden bir test koşumu varken yeni koşum başlatılamaz.', 'warning', 'E2E_RUNNER');
      return session;
    }

    const casesToRun = targetCaseIndex !== undefined
      ? [session.testCases[targetCaseIndex]]
      : session.testCases;

    if (!casesToRun || casesToRun.length === 0) {
      onLog('[E2E_ENGINE] Koşulacak test senaryosu bulunamadı.', 'error', 'E2E_RUNNER');
      return session;
    }

    this.isRunning = true;
    const sessionId = `${session.runId || 'run'}_${Date.now()}`;
    this.activeSessionId = sessionId;

    // Phase G: Set up run directories for evidence packaging
    const runFolderName = `run_${Date.now()}`;
    const baseEvidenceDir = `evidence\\${runFolderName}`;
    this.activeRunDir = baseEvidenceDir;
    this.activeScreenshotsDir = `${baseEvidenceDir}\\screenshots`;
    this.activeVideoFiles = [];
    this.failureScreenshots = [];

    if (!session.startTimeMs) {
      session.startTimeMs = Date.now();
    }
    if (!session.startedAt) {
      session.startedAt = new Date(session.startTimeMs).toISOString();
    }

    session.status = 'RUNNING';
    session.activeLiveTrace = session.activeLiveTrace || [];

    if (targetCaseIndex === undefined) {
      session.stats = {
        total: session.testCases.length,
        pending: session.testCases.length,
        running: 0,
        passed: 0,
        failed: 0,
        errors: 0,
        blocked: 0,
        skipped: 0,
      };
      session.testCases.forEach((tc) => {
        tc.status = 'PENDING';
        tc.steps.forEach((s) => (s.status = 'PENDING'));
      });
    } else {
      const tc = session.testCases[targetCaseIndex];
      tc.status = 'PENDING';
      tc.steps.forEach((s) => (s.status = 'PENDING'));
    }

    onSessionUpdate({ ...session });

    const pushTrace = (
      phase: any,
      title: string,
      detail?: string,
      status: any = 'INFO',
      conf?: number
    ) => {
      const traceItem: LiveExecutionTraceItem = {
        id: `e2e-trace-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        phase,
        title,
        detail,
        status,
        confidence: conf,
        timestamp: Date.now(),
      };
      session.activeLiveTrace = [...(session.activeLiveTrace || []), traceItem];
      onSessionUpdate({ ...session });
    };

    const targetPkg = session.targetApp?.packageName || '';
    onLog(
      `[E2E_ENGINE] TesterArmy e2e Koşumu Başlatılıyor (${casesToRun.length} Case, Hedef Paket: ${targetPkg || 'com.android.settings'})`,
      'info',
      'E2E_RUNNER'
    );
    pushTrace('PLAN', 'TesterArmy e2e Test Planı Hazırlandı', `${casesToRun.length} senaryo yürütülecek`, 'SUCCESS');

    // 1. Generate and validate pre-execution step plan
    const prePlan = E2EAdapter.validateAndBuildPreExecutionPlan(session, casesToRun);
    if (!prePlan.valid) {
      const planErrMsg = `PRE_EXECUTION_PLAN_ERROR: ${prePlan.errors.join('; ')}`;
      onLog(`[PRE_EXECUTION_PLAN_ERROR] ${planErrMsg}`, 'error', 'TEST_GENERATOR');
      pushTrace('PLAN', 'Plan Doğrulama Hatası', planErrMsg, 'FAILED');
      session.status = 'ABORTED';
      session.completedAt = new Date().toISOString();
      session.testCases.forEach((tc) => {
        tc.status = 'SKIPPED';
        tc.errorMessage = planErrMsg;
        tc.steps.forEach((s) => (s.status = 'SKIPPED'));
      });
      session.stats.errors = 1;
      session.stats.failed = 0;
      session.stats.passed = 0;
      session.stats.skipped = session.testCases.length;
      await E2ERunnerEngine.finalizeEvidencePackage(session, onLog);
      E2ERunnerEngine.cleanupSession();
      onSessionUpdate({ ...session });
      return session;
    }

    onLog(`[PRE_EXECUTION_PLAN] Doğrulandı: ${prePlan.plan.length} atomik adım planlandı.`, 'info', 'PLANNER');
    pushTrace('PLAN', 'Pre-Execution Plan Onaylandı', `${prePlan.plan.length} adım hazırlandı`, 'SUCCESS');

    // 2. Generate test suite code using E2EAdapter
    const suiteCode = E2EAdapter.generateE2ETestSuite(session, casesToRun);

    // Pre-flight validation of generated test suite code (Syntax)
    const syntaxValidation = E2EAdapter.validateTestSuite(suiteCode);
    if (!syntaxValidation.valid) {
      const syntaxErrMsg = syntaxValidation.error || 'TEST_GENERATION_ERROR: Üretilen test kodunda sözdizimi hatası bulundu.';
      onLog(`[TEST_GENERATION_ERROR] ${syntaxErrMsg}`, 'error', 'TEST_GENERATOR');
      pushTrace('PLAN', 'Test Kodu Üretim Hatası', syntaxErrMsg, 'FAILED');
      session.status = 'ABORTED';
      session.completedAt = new Date().toISOString();
      session.testCases.forEach((tc) => {
        tc.status = 'SKIPPED';
        tc.errorMessage = syntaxErrMsg;
        tc.steps.forEach((s) => (s.status = 'SKIPPED'));
      });
      session.stats.errors = 1;
      session.stats.failed = 0;
      session.stats.passed = 0;
      session.stats.skipped = session.testCases.length;
      await E2ERunnerEngine.finalizeEvidencePackage(session, onLog);
      E2ERunnerEngine.cleanupSession();
      onSessionUpdate({ ...session });
      return session;
    }

    // Pre-flight validation of test collection (Requirement 10)
    const collectionValidation = E2EAdapter.verifyTestCollection(suiteCode, casesToRun);
    if (!collectionValidation.valid) {
      const collErrMsg = collectionValidation.errors.join('; ');
      onLog(`[TEST_GENERATION_ERROR] ${collErrMsg}`, 'error', 'TEST_GENERATOR');
      pushTrace('PLAN', 'Test Koleksiyonu Hatası', collErrMsg, 'FAILED');
      session.status = 'ABORTED';
      session.completedAt = new Date().toISOString();
      session.testCases.forEach((tc) => {
        tc.status = 'SKIPPED';
        tc.errorMessage = collErrMsg;
        tc.steps.forEach((s) => (s.status = 'SKIPPED'));
      });
      session.stats.errors = 1;
      session.stats.failed = 0;
      session.stats.passed = 0;
      session.stats.skipped = session.testCases.length;
      await E2ERunnerEngine.finalizeEvidencePackage(session, onLog);
      E2ERunnerEngine.cleanupSession();
      onSessionUpdate({ ...session });
      return session;
    }

    onLog(`[TEST_COLLECTION_VERIFIED] Test koleksiyonu onaylandı: ${collectionValidation.discoveredCount} senaryo başarıyla doğrulandı ve eşleştirildi.`, 'info', 'TEST_GENERATOR');
    pushTrace('PLAN', 'Test Koleksiyonu Doğrulandı', `${collectionValidation.discoveredCount} senaryo hazır`, 'SUCCESS');

    let activeCaseIndex = targetCaseIndex !== undefined ? targetCaseIndex : 0;

    // Set of case IDs that reached a terminal status in this run
    const completedCaseIds = new Set<string>();

    const findCaseIndexByTitle = (title: string): number => {
      if (!title) return -1;
      const bracketMatch = title.match(/^\[([^\]]+)\]/);
      if (bracketMatch) {
        const id = bracketMatch[1];
        let idx = session.testCases.findIndex((c) => c.id === id);
        if (idx !== -1) return idx;

        idx = session.testCases.findIndex((c) => c.originalCaseId === id);
        if (idx !== -1) return idx;
      }
      const prefixMatch = title.match(/^([A-Za-z0-9_-]+)\s*[-:]/);
      if (prefixMatch) {
        const id = prefixMatch[1];
        const idx = session.testCases.findIndex((c) => c.id === id || c.originalCaseId === id);
        if (idx !== -1) return idx;
      }
      return session.testCases.findIndex((c) =>
        title.startsWith(`[${c.id}]`) ||
        title.startsWith(`${c.id} -`) ||
        title.startsWith(`${c.id}:`) ||
        (c.originalCaseId && title.startsWith(`[${c.originalCaseId}]`)) ||
        new RegExp(`\\b${c.id}\\b`).test(title)
      );
    };

    // Helper to calculate exact stats from testCases
    const recalculateSessionStats = () => {
      let passed = 0;
      let failed = 0;
      let running = 0;
      let pending = 0;
      let errors = 0;
      let blocked = 0;
      let skipped = 0;

      session.testCases.forEach((tc) => {
        if (tc.status === 'PASS') passed++;
        else if (tc.status === 'FAIL') failed++;
        else if (tc.status === 'BLOCKED') blocked++;
        else if (tc.status === 'SKIPPED') skipped++;
        else if (tc.status === 'RUNNING') running++;
        else if (tc.status === 'PENDING') pending++;
        else if (tc.status === 'ERROR') errors++;
      });

      session.stats.passed = passed;
      session.stats.failed = failed;
      session.stats.blocked = blocked;
      session.stats.skipped = skipped;
      session.stats.running = running;
      session.stats.pending = pending;
      session.stats.errors = errors;
    };

    // Helper to process line events coming from the e2e bridge process
    const handleBridgeEvent = async (rawLine: string) => {
      let data: any;
      try {
        data = JSON.parse(rawLine);
      } catch {
        // Plain text log from process
        if (rawLine.trim()) {
          onLog(`[E2E] ${rawLine}`, 'info', 'E2E_RUNNER');
        }
        return;
      }

      if (data.type === 'e2e_bridge_ready') {
        onLog(`[E2E_BRIDGE] Motor hazır: ${data.file}`, 'info', 'E2E_RUNNER');
      } else if (data.type === 'e2e_failure_screenshot') {
        const screenshotPath = data.path || '';
        const caseId = data.caseId || '';
        if (screenshotPath) {
          E2ERunnerEngine.failureScreenshots.push(screenshotPath);
          const matchedCase = session.testCases.find((c) => c.id === caseId);
          if (matchedCase) {
            matchedCase.evidence = matchedCase.evidence || [];
            matchedCase.evidence.push({
              id: `ev-${Date.now()}`,
              actionType: 'FAILURE_SCREENSHOT',
              path: screenshotPath,
              timestamp: Date.now(),
              description: data.error || 'Hata anı ekran görüntüsü',
            } as any);
          }
          onLog(`[EVIDENCE] Başarısızlık anı ekran görüntüsü yakalandı: ${screenshotPath}`, 'warning', 'EVIDENCE');
          pushTrace('RECOVERY', `Hata Ekran Görüntüsü: ${caseId}`, `Kaydedildi: ${data.filename || screenshotPath}`, 'WARNING');
          onSessionUpdate({ ...session });
        }
      } else if (data.type === 'e2e_case_blocked') {
        const matchedCase = session.testCases.find((c) => c.id === data.caseId);
        if (matchedCase) {
          matchedCase.status = 'BLOCKED';
          matchedCase.errorMessage = data.reason;
          matchedCase.completedAt = new Date().toISOString();
          completedCaseIds.add(matchedCase.id);
          recalculateSessionStats();
          onLog(`[E2E:CASE_BLOCKED] ${matchedCase.id}: "${matchedCase.name}" -> BLOCKED [${data.reason}]`, 'warning', 'E2E_RUNNER');
          pushTrace('STATE', `Senaryo Engellendi: ${matchedCase.id}`, data.reason, 'WARNING');
          onSessionUpdate({ ...session });
        }
      } else if (data.type === 'e2e_event') {
        const ev = data.event;
        if (!ev) return;

        // CRITICAL: TesterArmy e2e worker wraps console.log() inside test() as { type: 'output', stream: 'stdout', text: '...' }
        if (ev.type === 'output' && typeof ev.text === 'string') {
          const innerLines = ev.text.split(/\r?\n/).map((l: string) => l.trim()).filter(Boolean);
          for (const innerLine of innerLines) {
            await handleBridgeEvent(innerLine);
          }
          return;
        }

        if (ev.type === 'test-started') {
          const title = ev.title || ev.testId || '';
          const matchedIdx = findCaseIndexByTitle(title);
          if (matchedIdx !== -1) {
            activeCaseIndex = matchedIdx;
            session.currentCaseIndex = matchedIdx;
            const curCase = session.testCases[matchedIdx];
            if (curCase.status === 'PENDING') {
              curCase.status = 'RUNNING';
              curCase.startedAt = new Date().toISOString();
              (curCase as any).recordedExecutedActions = [];
              (curCase as any).recordedVerificationEvidence = undefined;
              recalculateSessionStats();
              onLog(`[E2E:CASE_START] ${curCase.id}: "${curCase.name}"`, 'info', 'E2E_RUNNER');
              pushTrace('ACT', `Senaryo Başladı: ${curCase.id}`, curCase.name, 'RUNNING');
              onSessionUpdate({ ...session });
            }
          }
        } else if (ev.type === 'step') {
          const progress = ev.progress;
          const curCase = session.testCases[activeCaseIndex];
          if (curCase && progress) {
            const api = progress.api || '';
            const label = progress.label || '';
            const phase = progress.phase || '';

            if (phase === 'start') {
              onLog(`[E2E:STEP_START] ${api} "${label}"`, 'info', 'E2E_RUNNER');
              pushTrace(api === 'agent.assert' ? 'VERIFY' : 'ACT', `${api}: ${label}`, 'Adım başladı', 'RUNNING');
            } else if (phase === 'end') {
              const isPass = progress.status === 'passed';
              const stepStatus = isPass ? 'PASS' : 'FAIL';
              const duration = progress.durationMs ? `(${progress.durationMs}ms)` : '';
              const errorText = progress.error?.message || (progress.error ? String(progress.error) : '');

              onLog(
                `[E2E:STEP_END] ${api} "${label}" -> ${stepStatus} ${duration} ${errorText ? `[Hata: ${errorText}]` : ''}`,
                stepStatus === 'PASS' ? 'success' : 'error',
                'E2E_RUNNER'
              );
              pushTrace(
                api === 'agent.assert' ? 'VERIFY' : 'ACT',
                `${api}: ${label}`,
                isPass ? `Başarılı ${duration}` : `Başarısız ${duration}: ${errorText}`,
                isPass ? 'SUCCESS' : 'FAILED'
              );

              const recCase = curCase as any;
              recCase.recordedExecutedActions = recCase.recordedExecutedActions || [];
              if (api === 'app.open') {
                recCase.recordedExecutedActions.push('APP_OPEN (Clean Launch)');
              } else if (api === 'agent.act' && isPass) {
                recCase.recordedExecutedActions.push(`AI_ACT: "${label}"`);
              } else if (api === 'agent.assert' && isPass) {
                recCase.recordedVerificationEvidence = recCase.recordedVerificationEvidence
                  ? `${recCase.recordedVerificationEvidence} | AI_VERIFY: "${label}"`
                  : `AI_VERIFY: "${label}"`;
              }

              const matchedStep =
                curCase.steps.find((s) =>
                  label && (s.originalActionText.includes(label) || label.includes(s.originalActionText) || (s.originalExpectedResult || '').includes(label))
                ) || curCase.steps[0];
              if (matchedStep) {
                matchedStep.status = stepStatus;
                matchedStep.durationMs = (matchedStep.durationMs || 0) + (progress.durationMs || 0);
                if (api.startsWith('agent.')) {
                  matchedStep.executionMethod = matchedStep.executionMethod === 'INSPECTOR' ? 'HYBRID' : 'E2E_AI';
                }
                if (errorText) {
                  matchedStep.errorMessage = errorText;
                }
              }
              onSessionUpdate({ ...session });
            }
          }
        } else if (ev.type === 'test-finished') {
          const res = ev.result;
          if (!res) return;

          // Crucial: Only evaluate tests that were actually selected for execution, ignore skipped/filtered tests!
          if (res.selected === false || res.status === 'skipped') {
            return;
          }

          const rawTitle = res.test?.title || (Array.isArray(res.test?.titlePath) ? res.test.titlePath.join(' ') : '') || '';
          const matchedIdx = findCaseIndexByTitle(rawTitle);

          const targetIdx = matchedIdx !== -1 ? matchedIdx : activeCaseIndex;
          const curCase = session.testCases[targetIdx];

          if (curCase) {
            const attempt = res.attempts?.[0];
            const rawErrMsg = attempt?.error?.message || res.error?.message || '';
            const isBlocked = rawErrMsg.includes('TEST_BLOCKED') || rawErrMsg.includes('OTP_VERIFICATION_BLOCKED') || rawErrMsg.includes('OTP_RATE_LIMITED') || rawErrMsg.includes('OTP_EXPIRED') || curCase.status === 'BLOCKED';

            if (isBlocked) {
              curCase.status = 'BLOCKED';
              if (!curCase.errorMessage) curCase.errorMessage = rawErrMsg;
              curCase.steps.forEach((s) => {
                if (s.status === 'PENDING' || s.status === 'RUNNING') s.status = 'BLOCKED';
              });
              completedCaseIds.add(curCase.id);
            } else if (!completedCaseIds.has(curCase.id)) {
              completedCaseIds.add(curCase.id);
              const recCase = curCase as any;
              const hasActionEvidence =
                Array.isArray(recCase.recordedExecutedActions) && recCase.recordedExecutedActions.length > 0;
              const expectsVerification = curCase.steps.some((s) => Boolean((s.originalExpectedResult || '').trim()));
              const hasVerificationEvidence =
                Boolean(recCase.recordedVerificationEvidence) ||
                attempt?.steps?.some((st: any) => st.api === 'agent.assert' && st.status === 'passed');

              let isPass = res.status === 'passed';
              if (isPass && (!hasActionEvidence || (expectsVerification && !hasVerificationEvidence))) {
                isPass = false;
                curCase.errorMessage = !hasActionEvidence
                  ? 'EVIDENCE_MISSING: Senaryo için yürütülen işlem kanıtı bulunamadı (False PASS engellendi).'
                  : 'EVIDENCE_MISSING: Senaryo için beklenen sonuç doğrulama kanıtı bulunamadı (False PASS engellendi).';
              }

              curCase.status = isPass ? 'PASS' : 'FAIL';
              curCase.completedAt = new Date().toISOString();

              if (!isPass && !curCase.errorMessage) {
                const failingStep = attempt?.steps?.find((s: any) => s.status === 'failed');
                const errDetail = failingStep?.error?.message || attempt?.error?.message || res.error?.message || 'Adım doğrulaması veya eylemi başarısız oldu';
                const locationInfo = failingStep?.screen?.location ? ` [Ekran: ${failingStep.screen.location}]` : '';
                const explanation = failingStep?.explanation ? ` [Açıklama: ${failingStep.explanation}]` : '';
                curCase.errorMessage = `${errDetail}${locationInfo}${explanation}`;
              }

              curCase.steps.forEach((s) => {
                if (s.status === 'PENDING' || s.status === 'RUNNING') {
                  s.status = isPass ? 'PASS' : 'FAIL';
                }
                if (!isPass && !s.errorMessage) {
                  s.errorMessage = curCase.errorMessage;
                }
              });
            }

            curCase.completedAt = new Date().toISOString();
            recalculateSessionStats();
            onLog(
              `[E2E:CASE_FINISH] ${curCase.id} -> ${curCase.status}${curCase.errorMessage ? ` [${curCase.errorMessage}]` : ''}`,
              curCase.status === 'PASS' ? 'success' : (curCase.status === 'BLOCKED' ? 'warning' : 'error'),
              'E2E_RUNNER'
            );
            pushTrace(
              'RESULT',
              `Senaryo Bitti: ${curCase.id}`,
              `Sonuç: ${curCase.status}${curCase.errorMessage ? ` (${curCase.errorMessage})` : ''}`,
              curCase.status === 'PASS' ? 'SUCCESS' : (curCase.status === 'BLOCKED' ? 'WARNING' : 'FAILED')
            );
            onSessionUpdate({ ...session });
          }
        } else if (ev.type === 'run-error') {
          const errMsg = ev.error?.message || 'TesterArmy e2e çalışma hatası';
          onLog(`[E2E:RUN_ERROR] ${errMsg}`, 'error', 'E2E_RUNNER');
          pushTrace('RESULT', 'E2E Motor Hatası', errMsg, 'FAILED');
          session.testCases.forEach((tc) => {
            if (tc.status === 'PENDING' || tc.status === 'RUNNING') {
              tc.status = 'ERROR';
              tc.errorMessage = errMsg;
            }
          });
          recalculateSessionStats();
          session.status = 'ABORTED';
          onSessionUpdate({ ...session });
        }
      } else if (data.type === 'e2e_hybrid') {
        const mode = data.mode;
        const label = data.label || '';
        const elapsed = data.elapsedMs ? ` (${data.elapsedMs}ms)` : '';
        const targetCase =
          (data.caseId && session.testCases.find((c) => c.id === data.caseId)) ||
          session.testCases[activeCaseIndex];

        if (mode === 'TARGET_DATA_RESOLVED') {
          onLog(
            `[TARGET_DATA_RESOLVED] [${data.caseId || targetCase?.id || ''}] "${label}" -> Kaynak: ${data.source}, Değer: ${data.maskedValue}`,
            'info',
            'DATA_BINDING'
          );
          pushTrace(
            'PLAN',
            `Hedef Veri Çözümlendi (${data.source})`,
            `Değer: ${data.maskedValue} (${label})`,
            'SUCCESS'
          );
          if (targetCase) {
            (targetCase as any).recordedInputDataSource = data.source;
          }
        } else if (mode === 'INPUT_APPLIED') {
          onLog(
            `[INPUT_APPLIED] [${data.caseId || targetCase?.id || ''}] "${label}" -> Cihaza yazıldı (${data.maskedValue}) [Kaynak: ${data.source || 'EXCEL_TARGET_DATA'}]`,
            'info',
            'INSPECTOR'
          );
          pushTrace(
            'ACT',
            `Veri Uygulandı: ${data.maskedValue}`,
            `Konum: (${data.x}, ${data.y}) [Kaynak: ${data.source || 'EXCEL_TARGET_DATA'}]`,
            'SUCCESS'
          );
        } else if (mode === 'PAYMENT_BOUNDARY_BLOCKED') {
          onLog(`[PAYMENT_BOUNDARY_BLOCKED] ${data.reason}`, 'error', 'PAYMENT_GUARD');
          pushTrace('VERIFY', 'Ödeme / 3D Sınırı Engeli', data.reason, 'FAILED');
          if (targetCase) {
            if (data.screenBefore && !(targetCase as any).recordedScreenBefore) {
              (targetCase as any).recordedScreenBefore = data.screenBefore;
            }
            if (data.screenAfter) {
              (targetCase as any).recordedScreenAfter = data.screenAfter;
            }
          }
        } else if (mode === 'OTP_OPERATION_START') {
          onLog(`[OTP_OP:START] [${data.caseId || ''}] İşlem: ${data.operation} ${data.maskedValue ? `[Değer: ${data.maskedValue}]` : ''}${data.targetButtonHint ? `[Hedef Buton: ${data.targetButtonHint}]` : ''}`, 'info', 'OTP_FLOW');
          pushTrace('PLAN', `OTP İşlemi Başladı: ${data.operation}`, `${data.label || data.targetButtonHint || ''}`, 'RUNNING');
        } else if (mode === 'OTP_OPERATION_COMPLETE') {
          onLog(`[OTP_OP:DONE] [${data.caseId || ''}] İşlem Tamamlandı: ${data.operation}${data.buttonLabel ? ` [Buton: ${data.buttonLabel}]` : ''}${data.screenStateAfterTap ? ` [Sonraki Ekran: ${data.screenStateAfterTap}]` : ''}`, 'success', 'OTP_FLOW');
          pushTrace('ACT', `OTP İşlemi Tamamlandı: ${data.operation}`, `${data.buttonLabel || data.screenStateAfterTap || 'Başarılı'}`, 'SUCCESS');
        } else if (mode === 'OTP_SUBMIT_BUTTON_NOT_FOUND' || mode === 'OTP_SUBMIT_BUTTON_NOT_CLICKABLE' || mode === 'OTP_SUBMIT_TAP_FAILED' || mode === 'OTP_SUBMIT_NO_TRANSITION') {
          onLog(`[OTP_SUBMIT_ERROR] [${data.caseId || ''}] ${data.error}`, 'error', 'LOGIN_GUARD');
          pushTrace('VERIFY', 'OTP Onay Hatası', data.error, 'FAILED');
          if (targetCase) {
            targetCase.status = 'FAIL';
            targetCase.errorMessage = data.error;
          }
        } else if (mode === 'OTP_VERIFICATION_BLOCKED') {
          onLog(`[OTP_VERIFICATION_BLOCKED] ${data.message || data.label}`, 'warning', 'LOGIN_GUARD');
          pushTrace('STATE', 'OTP Doğrulama Sınırı', data.message || 'Canlı SMS OTP gerektiği için güvenli durdurma', 'WARNING');
          if (targetCase) {
            targetCase.status = 'BLOCKED';
            targetCase.errorMessage = data.message || 'Canlı SMS OTP gerektiği için güvenli durduruldu.';
          }
        } else if (mode === 'AUTHENTICATED_STATE_VERIFIED') {
          onLog(`[LOGIN_AUTH] Kimlik doğrulama başarılı: Oturum açıldı (${data.screenTitle || 'Kullanıcı Ana Ekranı'})`, 'success', 'LOGIN_GUARD');
          pushTrace('VERIFY', 'Kimlik Doğrulama', 'Oturum açıldı', 'SUCCESS');
          if (targetCase) {
            (targetCase as any).recordedVerificationEvidence = 'Kullanıcı Girişi Başarılı';
          }
        } else if (mode === 'OTP_VERIFICATION_REJECTED') {
          onLog(`[OTP_REJECTED] Girdiğiniz OTP kodu sistem tarafından reddedildi: ${data.error}`, 'error', 'LOGIN_GUARD');
          pushTrace('VERIFY', 'OTP Reddedildi', data.error, 'FAILED');
          if (targetCase) {
            targetCase.status = 'FAIL';
            targetCase.errorMessage = data.error;
          }
        } else if (mode === 'INSPECTOR_STEP_START') {
          onLog(`[INSPECTOR:STEP_START] "${label}" (Deterministik Native Arama)`, 'info', 'INSPECTOR');
          pushTrace(data.type === 'assert' ? 'VERIFY' : 'ACT', `Inspector: ${label}`, 'Adım başladı (Native)', 'RUNNING');
        } else if (mode === 'INSPECTOR_STEP_END') {
          const dur = data.durationMs ? ` (${data.durationMs}ms)` : '';
          const isStepFail = data.status === 'FAIL';
          onLog(
            `[INSPECTOR:STEP_END] "${label}" -> ${data.status || 'PASS'}${dur}${data.error ? ` [${data.error}]` : ''}`,
            isStepFail ? 'error' : 'success',
            'INSPECTOR'
          );
          pushTrace(
            data.type === 'assert' ? 'VERIFY' : 'ACT',
            `Inspector: ${label}`,
            isStepFail ? `Başarısız: ${data.error || ''}` : `Tamamlandı ${dur}`,
            isStepFail ? 'FAILED' : 'SUCCESS'
          );
          if (targetCase) {
            const recCase = targetCase as any;
            recCase.recordedExecutedActions = recCase.recordedExecutedActions || [];
            if (data.screenBefore && !recCase.recordedScreenBefore) {
              recCase.recordedScreenBefore = data.screenBefore;
            }
            if (data.screenAfter) {
              recCase.recordedScreenAfter = data.screenAfter;
            }
            if (data.dataSource) {
              recCase.recordedInputDataSource = data.dataSource;
            }
            if (data.stepType === 'assert' || data.type === 'assert') {
              if (!isStepFail) {
                const verEv = data.verificationEvidence || (data.matchedText
                  ? `INSPECTOR_VERIFY: "${data.matchedText}"`
                  : `INSPECTOR_VERIFY: "${label}"`);
                recCase.recordedVerificationEvidence = recCase.recordedVerificationEvidence
                  ? `${recCase.recordedVerificationEvidence} | ${verEv}`
                  : verEv;
              }
            } else if (!isStepFail) {
              recCase.recordedExecutedActions.push(data.executedAction || `INSPECTOR_ACT: "${label}"`);
            }

            const matchedStep =
              targetCase.steps.find((s: any) =>
                label && (s.originalActionText.includes(label) || label.includes(s.originalActionText) || (s.originalExpectedResult || '').includes(label))
              ) || targetCase.steps[0];
            if (matchedStep) {
              const isBlocked = isStepFail && (data.status === 'BLOCKED' || (data.error || '').includes('OTP_VERIFICATION_BLOCKED') || (data.error || '').includes('TEST_BLOCKED'));
              matchedStep.status = isBlocked ? 'BLOCKED' : (isStepFail ? 'FAIL' : 'PASS');
              matchedStep.durationMs = (matchedStep.durationMs || 0) + (data.durationMs || 0);
              matchedStep.executionMethod = 'INSPECTOR';
              if (data.error) matchedStep.errorMessage = data.error;
            }
            onSessionUpdate({ ...session });
          }
        } else if (mode === 'INSPECTOR_SNAPSHOT_START') {
          onLog(`[INSPECTOR_SNAPSHOT_START] Ekran snapshot'ı alınıyor... "${label}"`, 'info', 'INSPECTOR');
          pushTrace('OBSERVE', `Inspector Snapshot: ${label}`, 'Native erişilebilirlik ağacı okunuyor...', 'RUNNING');
        } else if (mode === 'TARGET_SEARCH') {
          onLog(`[TARGET_SEARCH] Hedef taranıyor: "${label}" (Bulunan: ${data.foundCount})${elapsed}`, 'info', 'INSPECTOR');
        } else if (mode === 'TARGET_NOT_VISIBLE') {
          onLog(`[TARGET_NOT_VISIBLE] Hedef ilk ekranda görünür değil: "${label}". Kaydırılabilir alan aranıyor...`, 'warning', 'INSPECTOR');
          pushTrace('RESOLVE', `Hedef Görünür Değil: ${label}`, 'Kaydırılabilir alanlar taranıyor...', 'RUNNING');
        } else if (mode === 'SCROLL_CONTAINER_FOUND') {
          onLog(`[SCROLL_CONTAINER_FOUND] İlgili kaydırma alanı tespit edildi (${data.containerType}) [y: ${data.containerRect?.y}]`, 'info', 'INSPECTOR');
          pushTrace('RESOLVE', `Kaydırma Alanı Tespit Edildi (${data.containerType})`, `Konteyner: y=${data.containerRect?.y}, h=${data.containerRect?.height}`, 'INFO');
        } else if (mode === 'INSPECTOR_SWIPE') {
          onLog(`[INSPECTOR_SWIPE] Konteyner içi kaydırma yapılıyor (${data.direction}, Deneme: ${data.attempt}/${data.maxAttempts})`, 'info', 'INSPECTOR');
          pushTrace('ACT', `Inspector Kaydırma (${data.direction})`, `Deneme ${data.attempt}/${data.maxAttempts}`, 'RUNNING');
        } else if (mode === 'TARGET_FOUND') {
          onLog(`[TARGET_FOUND] Hedef native olarak bulundu: "${data.matchedText}" (%${Math.round((data.confidence || 0.95) * 100)} güven)`, 'success', 'INSPECTOR');
          pushTrace('RESOLVE', `Hedef Bulundu: ${data.matchedText}`, `Koordinat: (${data.x}, ${data.y})`, 'SUCCESS', data.confidence);
        } else if (mode === 'DETERMINISTIC_TAP' || mode === 'DETERMINISTIC_INPUT') {
          onLog(`[${mode}] Native işlem yapılıyor: (${data.x}, ${data.y}) "${label}" ${data.maskedValue ? `[Değer: ${data.maskedValue}]` : ''}`, 'info', 'INSPECTOR');
          pushTrace('ACT', `Deterministic Native: ${label}`, `(${data.x}, ${data.y}) ${data.maskedValue ? `Değer: ${data.maskedValue}` : ''}`, 'SUCCESS');
          if (targetCase) {
            const matchedStep =
              targetCase.steps.find((s: any) =>
                label && (s.originalActionText.includes(label) || label.includes(s.originalActionText))
              ) || targetCase.steps[0];
            if (matchedStep) {
              matchedStep.executionMethod = 'INSPECTOR';
              matchedStep.methodReason = `Native erişilebilirlik araması ile kesin koordinat (${data.x}, ${data.y}) bulundu, işlem uygulandı.`;
            }
          }
        } else if (mode === 'INPUT_VERIFIED') {
          const src = data.source ? ` [Kaynak: ${data.source}]` : '';
          if (data.verified) {
            onLog(`[INPUT_VERIFIED] Metin / GSM alanına veri başarıyla yazıldı: "${label}" (${data.maskedValue || 'Doğrulandı'})${src}`, 'success', 'INSPECTOR');
            pushTrace('VERIFY', `Veri Girişi Doğrulandı: ${label}`, `Cihaz ekranında girilen değer teyit edildi (${data.maskedValue || 'Doğrulandı'})${src}`, 'SUCCESS');
          } else {
            onLog(`[INPUT_NOT_VERIFIED] Alan dolduruldu ancak ekrandan değer okunamadı (güvenlikli veya maskeli alan): "${label}"${src}`, 'warning', 'INSPECTOR');
            pushTrace('VERIFY', `Giriş Alanı Uyarısı: ${label}`, `Değer yazıldı, görsel/native okuma maskeli olabilir${src}`, 'WARNING');
          }
        } else if (mode === 'INPUT_NOT_VERIFIED') {
          const src = data.source ? ` [Kaynak: ${data.source}]` : '';
          onLog(`[INPUT_NOT_VERIFIED] Doğrulama hatası: "${label}" (${data.maskedValue || '***'})${src}`, 'error', 'INSPECTOR');
          pushTrace('VERIFY', `Giriş Doğrulanamadı: ${label}`, `Snapshot doğrulaması başarısız oldu${src}`, 'FAILED');
        } else if (mode === 'PAYMENT_SAFETY_STOP') {
          onLog(`[PAYMENT_SAFETY] ${data.label}`, 'warning', 'PAYMENT_GUARD');
          pushTrace('STATE', '3D Secure / Ödeme Sınırı', 'Güvenli test durdurma: Gerçek ödeme veya provizyon onaylanmayacak', 'WARNING');
        } else if (mode === 'NAV_CURRENT_FLOW') {
          onLog(`[NAV_CURRENT_FLOW] Aktif Akış: [${data.screenType} + ${data.businessFlow || 'GENEL'}] "${data.screenTitle || ''}"`, 'info', 'AGENT');
          pushTrace('OBSERVE', `Aktif Akış: ${data.businessFlow || 'GENEL'}`, `Ekran: ${data.screenTitle || data.screenType}`, 'INFO');
        } else if (mode === 'NAV_TARGET_FLOW') {
          onLog(`[NAV_TARGET_FLOW] Hedef Akış: [${data.targetFlow || 'GENEL'}] "${label}"`, 'info', 'AGENT');
          pushTrace('PLAN', `Hedef Akış: ${data.targetFlow || 'GENEL'}`, label, 'RUNNING');
        } else if (mode === 'NAV_ROUTE_PLAN') {
          onLog(`[NAV_ROUTE_PLAN] Navigasyon Rotası: ${data.plan}`, 'info', 'AGENT');
          pushTrace('PLAN', 'Rota Planlandı', data.plan, 'INFO');
        } else if (mode === 'NAV_TRANSITION_VERIFIED') {
          onLog(`[NAV_TRANSITION_VERIFIED] Ekran geçişi doğrulandı: [${data.screenType} + ${data.businessFlow}]`, 'success', 'AGENT');
          pushTrace('VERIFY', 'Ekran Geçişi Doğrulandı', `Akış: ${data.businessFlow}`, 'SUCCESS');
        } else if (mode === 'NAV_TARGET_CONFIRMED') {
          onLog(`[NAV_TARGET_CONFIRMED] Hedef akış ve ekran kesin olarak onaylandı: "${label}" [${data.targetFlow || 'GENEL'}]`, 'success', 'AGENT');
          pushTrace('RESOLVE', `Hedef Akış Onaylandı: ${data.targetFlow || 'GENEL'}`, label, 'SUCCESS');
        } else if (mode === 'PREREQUISITE_CHECK') {
          onLog(`[PREREQUISITE_CHECK] Önkoşul kontrolü: Mevcut [${data.currentScreen}], Gerekli [${data.requiredScreen}]`, 'info', 'AGENT');
          pushTrace('PLAN', 'Önkoşul Kontrolü', `${data.requiredScreen}`, 'INFO');
        } else if (mode === 'PREREQUISITE_RECOVERY_START') {
          onLog(`[PREREQUISITE_RECOVERY] ${data.message}`, 'warning', 'RECOVERY');
          pushTrace('RECOVERY', 'Önkoşul Kurtarma', data.message, 'RUNNING');
        } else if (mode === 'PREREQUISITE_RECOVERED') {
          onLog(`[PREREQUISITE_RECOVERED] Başlangıç ekranı başarıyla sağlandı: "${data.recoveredScreen}"`, 'success', 'RECOVERY');
          pushTrace('RECOVERY', 'Önkoşul Kurtarıldı', data.recoveredScreen, 'SUCCESS');
        } else if (mode === 'ACTION_ALREADY_SATISFIED') {
          onLog(`[ACTION_SATISFIED] ${data.label}: ${data.reason}`, 'info', 'INSPECTOR');
          pushTrace('RESOLVE', `İşlem Hazır: ${data.label}`, data.reason, 'SUCCESS');
        } else if (mode === 'NAV_STALLED_SCREEN') {
          onLog(`[NAV_STALLED] ${data.message} (Adım ${data.hop})`, 'warning', 'AGENT');
          pushTrace('RECOVERY', 'Ekran Durumu Sabit', data.message, 'WARNING');
        } else if (mode === 'AUTONOMOUS_NAV_START') {
          onLog(`[AUTONOMOUS_NAV:START] Otonom ekran hedefi belirlendi: "${label}" [Akış: ${data.targetFlow || 'GENEL'}]`, 'info', 'AGENT');
          pushTrace('PLAN', `Otonom Hedef: ${label}`, 'Ekran gözlemleniyor ve otonom geçiş rotası hesaplanıyor...', 'RUNNING');
        } else if (mode === 'AUTONOMOUS_OBSERVE') {
          onLog(`[AUTONOMOUS_NAV:OBSERVE] Ekran analizi (Adım ${data.hop}): [${data.screenType} + ${data.businessFlow || 'GENEL'}] "${data.screenTitle || ''}"`, 'info', 'AGENT');
          pushTrace('OBSERVE', `Ekran Analizi (${data.screenType})`, `${data.screenTitle || ''}`, 'INFO');
          if (targetCase && data.screenTitle && !(targetCase as any).recordedScreenBefore) {
            (targetCase as any).recordedScreenBefore = data.screenTitle;
          }
        } else if (mode === 'AUTONOMOUS_NAV_REACHED') {
          onLog(`[AUTONOMOUS_NAV:REACHED] Hedef ekrana/öğeye başarıyla ulaşıldı: "${label}" (${data.reason})`, 'success', 'AGENT');
          pushTrace('RESOLVE', `Hedef Ekran Hazır: ${label}`, data.reason, 'SUCCESS');
        } else if (mode === 'AUTONOMOUS_OPEN_HUB') {
          onLog(`[AUTONOMOUS_NAV:HUB] Ana kategori menüsü açılıyor: "${data.hub}" (${data.x}, ${data.y})`, 'info', 'AGENT');
          pushTrace('ACT', `Kategori Açılıyor: ${data.hub}`, `(${data.x}, ${data.y})`, 'RUNNING');
        } else if (mode === 'AUTONOMOUS_BACKTRACK' || mode === 'AUTONOMOUS_BACKTRACK_TO_HOME' || mode === 'AUTONOMOUS_STEP_BACK') {
          onLog(`[AUTONOMOUS_NAV:BACKTRACK] Geri dönülüyor (Adım ${data.hop || 1}): [${data.from || 'Ekran'}]`, 'info', 'AGENT');
          pushTrace('ACT', 'Otonom Geri Navigasyon', `Geri tuşu ile üst menüye dönülüyor`, 'RUNNING');
        } else if (mode === 'AUTONOMOUS_CAROUSEL_DISCOVERY') {
          onLog(`[AUTONOMOUS_NAV:CAROUSEL] Kart şeridi taranıyor (${data.direction}): "${label}"`, 'info', 'AGENT');
          pushTrace('ACT', `Şerit Taraması (${data.direction})`, `Gizli kartlar keşfediliyor...`, 'RUNNING');
        } else if (mode === 'AUTONOMOUS_CLOSE_OVERLAY' || mode === 'AUTONOMOUS_DISMISS_DIALOG') {
          onLog(`[AUTONOMOUS_NAV:DISMISS] Açılır pencere/web görünümü kapatıldı: "${label}"`, 'info', 'AGENT');
          pushTrace('ACT', `Pencere Kapatıldı: ${label}`, `Ekran temizlendi`, 'INFO');
        } else if (mode === 'RECOVERY_START') {
          onLog(`[RECOVERY_START] Hata sonrası kurtarma ve devam mekanizması başlatıldı: "${label}"`, 'warning', 'RECOVERY');
          pushTrace('RECOVERY', `Kurtarma Başlatıldı: ${label}`, 'Önceki adım başarısız oldu, sonraki senaryo için ekran kurtarılıyor...', 'RUNNING');
        } else if (mode === 'RECOVERY_BACK') {
          onLog(`[RECOVERY_BACK] Bounded Geri Navigasyonu (${data.attempt}/${data.maxAttempts})`, 'info', 'RECOVERY');
          pushTrace('RECOVERY', `Kurtarma: Geri Navigasyon`, `Deneme ${data.attempt}/${data.maxAttempts}`, 'RUNNING');
        } else if (mode === 'RECOVERY_DISMISS_DIALOG') {
          onLog(`[RECOVERY_DIALOG] Hata/onay diyaloğu kapatıldı: "${label}" (${data.x}, ${data.y})`, 'info', 'RECOVERY');
          pushTrace('RECOVERY', `Diyalog Kapatıldı: ${label}`, `Hata penceresi temizlendi`, 'INFO');
        } else if (mode === 'RECOVERY_HOME') {
          onLog(`[RECOVERY_HOME] Ana ekrana (Misafir İşlemler) dönüş sağlandı: ${data.reason}`, 'info', 'RECOVERY');
          pushTrace('RECOVERY', 'Ana Ekrana Dönüldü', data.reason, 'INFO');
        } else if (mode === 'RECOVERY_SUCCESS') {
          onLog(`[RECOVERY_SUCCESS] Ekran başarıyla kurtarıldı: ${data.reason}`, 'success', 'RECOVERY');
          pushTrace('RECOVERY', 'Kurtarma Başarılı', data.reason, 'SUCCESS');
        } else if (mode === 'RECOVERY_FAILED') {
          onLog(`[RECOVERY_FAILED] Ekran kurtarılamadı: ${data.reason || data.error}`, 'error', 'RECOVERY');
          pushTrace('RECOVERY', 'Kurtarma Başarısız', data.reason || data.error, 'FAILED');
        } else if (mode === 'CASE_CONTINUED') {
          onLog(`[CASE_CONTINUED] ${data.message} [${data.caseId}]`, 'info', 'RECOVERY');
          pushTrace('STATE', `Senaryo Devam Ediyor: ${data.caseId}`, data.message, 'RUNNING');
        } else if (mode === 'SWIPE_BOUNDARY_REACHED') {
          onLog(`[SWIPE_BOUNDARY] Kaydırma sınırına ulaşıldı (${data.direction}): Ekran görüntüsü değişmedi.`, 'warning', 'INSPECTOR');
        } else if (mode === 'AI_FALLBACK_START') {
          onLog(`[AI_FALLBACK_START] Native keşif sonuçsuz veya belirsiz. TesterArmy e2e AI motoruna devrediliyor: "${label}"`, 'warning', 'AI_FALLBACK');
          pushTrace('UNDERSTAND', `AI Fallback Devrede: ${label}`, data.reason || 'Native keşif tamamlanamadı, multimodal ajana devredildi', 'INFO');
          if (targetCase) {
            const matchedStep =
              targetCase.steps.find((s: any) =>
                label && (s.originalActionText.includes(label) || label.includes(s.originalActionText))
              ) || targetCase.steps[0];
            if (matchedStep) {
              matchedStep.executionMethod = 'E2E_AI';
              matchedStep.methodReason = data.reason || 'Native keşifte element bulunamadı, TesterArmy e2e AI ajanına devredildi.';
            }
          }
        } else if (mode === 'DEVICE_ERROR') {
          onLog(`[DEVICE_ERROR] Inspector cihaz hatası: ${data.error}`, 'error', 'INSPECTOR');
          pushTrace('RECOVERY', 'Cihaz Hatası / Kurtarma', data.error, 'WARNING');
        }
        onSessionUpdate({ ...session });
      } else if (data.type === 'e2e_done') {
        // e2e_done received: process report telemetry if present
        if (data.report && data.report.run) {
          const runUsage = data.report.run.usage;
          const results = data.report.run.results || [];

          let totalInputTok = 0;
          let totalOutputTok = 0;
          let totalModelCalls = 0;

          results.forEach((r: any) => {
            if (!r.selected) return;
            const rawTitle = r.test?.title || (Array.isArray(r.test?.titlePath) ? r.test.titlePath.join(' ') : '') || '';
            const matchedCase = session.testCases.find((c) =>
              rawTitle.startsWith(`${c.id} -`) ||
              rawTitle.startsWith(`${c.id}:`) ||
              rawTitle.includes(` ${c.id} `) ||
              rawTitle.startsWith(c.id) ||
              (c.name && rawTitle.includes(c.name))
            );

            let caseInputTok = 0;
            let caseOutputTok = 0;
            let caseCalls = 0;

            const attempt = r.attempts?.[0];
            if (attempt?.steps) {
              attempt.steps.forEach((st: any) => {
                if (st.model) {
                  caseInputTok += st.model.inputTokens || 0;
                  caseOutputTok += st.model.outputTokens || 0;
                  caseCalls += st.model.calls || 0;
                }
              });
            }

            totalInputTok += caseInputTok;
            totalOutputTok += caseOutputTok;
            totalModelCalls += caseCalls;

            if (matchedCase) {
              const estimatedCost = (caseInputTok * 0.075 / 1_000_000) + (caseOutputTok * 0.30 / 1_000_000);
              matchedCase.metrics = {
                aiRequests: caseCalls,
                actions: matchedCase.steps.length,
                preconditionActions: 1,
                caseActions: matchedCase.steps.length,
                recoveryActions: 0,
                screensObserved: caseCalls + 1,
                inputTokens: caseInputTok,
                outputTokens: caseOutputTok,
                estimatedCostUsd: Number(estimatedCost.toFixed(5)),
                cacheHitRate: 0,
                averageLatencyMs: 0,
              };
            }
          });

          // Update sessionMetrics
          if (runUsage && !totalInputTok) {
            totalInputTok = runUsage.modelTokens || 0;
          }
          const sessionCost = (totalInputTok * 0.075 / 1_000_000) + (totalOutputTok * 0.30 / 1_000_000);
          session.sessionMetrics = {
            totalAiRequests: totalModelCalls,
            totalActions: session.testCases.reduce((acc, c) => acc + c.steps.length, 0),
            totalPreconditionActions: 1,
            totalCaseActions: session.testCases.reduce((acc, c) => acc + c.steps.length, 0),
            totalRecoveryActions: 0,
            totalScreensObserved: totalModelCalls + 2,
            totalInputTokens: totalInputTok,
            totalOutputTokens: totalOutputTok,
            totalEstimatedCostUsd: Number(sessionCost.toFixed(5)),
            averageAiLatencyMs: 0,
            cacheHitRate: runUsage?.modelCachedTokens ? Math.round((runUsage.modelCachedTokens / Math.max(1, totalInputTok)) * 100) : 0,
          };
        }

        recalculateSessionStats();
        onSessionUpdate({ ...session });
      } else if (data.type === 'e2e_session_finished') {
        const exitCode = data.exit_code;
        session.completedAt = new Date().toISOString();
        recalculateSessionStats();

        const executedCount = session.stats.passed + session.stats.failed + (session.stats.blocked || 0);
        const plannedCount = casesToRun.length;

        if (executedCount === 0 && plannedCount > 0) {
          // Zero tests executed despite planned cases: runner collection or startup error
          session.status = 'ABORTED';
          const isSyntaxOrCollectErr = session.testCases.some(tc =>
            tc.errorMessage?.includes('syntax') ||
            tc.errorMessage?.includes('collect') ||
            tc.errorMessage?.includes('TEST_GENERATION_ERROR') ||
            tc.errorMessage?.includes('Expected')
          );
          const errLabel = isSyntaxOrCollectErr
            ? 'TEST_GENERATION_ERROR: Test dosyası syntax veya koleksiyon hatası nedeniyle başlatılamadı.'
            : 'E2E motoru testleri keşfedemedi veya çalıştıramadan sonlandı (Zero Tests Executed).';

          session.testCases.forEach((tc) => {
            if (tc.status === 'PENDING' || tc.status === 'RUNNING') {
              tc.status = 'SKIPPED';
              if (!tc.errorMessage) {
                tc.errorMessage = errLabel;
              }
            }
          });
          session.stats.errors = 1;
          session.stats.failed = 0;
          session.stats.passed = 0;
          session.stats.skipped = session.testCases.length;
          recalculateSessionStats();
          onLog(
            `[E2E_RUNNER_ERROR] Testler yürütülemedi! Planlanan: ${plannedCount}, Çalıştırılan: 0, Çıkış Kodu: ${exitCode}`,
            'error',
            'E2E_RUNNER'
          );
          pushTrace('RESULT', 'Koşum Başarısız', errLabel, 'FAILED');
        } else {
          session.status = exitCode === 0 ? 'COMPLETED' : (session.status === 'STOPPING' ? 'STOPPED' : 'COMPLETED');
          onLog(
            `[E2E_RUNNER] Test koşumu tamamlandı. (PASS: ${session.stats.passed}, BLOCKED: ${session.stats.blocked || 0}, FAIL: ${session.stats.failed}, TOPLAM: ${session.testCases.length})`,
            session.stats.failed === 0 ? 'success' : 'warning',
            'E2E_RUNNER'
          );
        }

        // Finalize evidence package before cleanup
        await E2ERunnerEngine.finalizeEvidencePackage(session, onLog);
        E2ERunnerEngine.cleanupSession();
        onSessionUpdate({ ...session });
      } else if (data.type === 'e2e_session_stopped') {
        session.stats.running = 0;
        session.status = 'STOPPED';
        session.completedAt = new Date().toISOString();
        onLog(`[E2E_RUNNER] Koşum kullanıcı tarafından durduruldu.`, 'warning', 'E2E_RUNNER');
        await E2ERunnerEngine.finalizeEvidencePackage(session, onLog);
        E2ERunnerEngine.cleanupSession();
        onSessionUpdate({ ...session });
      } else if (data.type === 'e2e_stderr') {
        onLog(`[E2E:STDERR] ${data.message}`, 'warning', 'E2E_RUNNER');
      } else if (data.type === 'e2e_syntax_error' || data.type === 'e2e_test_generation_error') {
        session.stats.running = 0;
        const genErrMsg = data.error || 'TEST_GENERATION_ERROR: Test dosyası sözdizimi veya koleksiyon hatası nedeniyle yürütülemedi.';
        onLog(`[TEST_GENERATION_ERROR] ${genErrMsg}`, 'error', 'TEST_GENERATOR');
        pushTrace('PLAN', 'Test Kodu Üretim/Koleksiyon Hatası', genErrMsg, 'FAILED');
        session.status = 'ABORTED';
        session.completedAt = new Date().toISOString();
        session.testCases.forEach((tc) => {
          tc.status = 'SKIPPED';
          tc.errorMessage = genErrMsg;
          tc.steps.forEach((s) => (s.status = 'SKIPPED'));
        });
        session.stats.errors = 1;
        session.stats.failed = 0;
        session.stats.passed = 0;
        session.stats.skipped = session.testCases.length;
        recalculateSessionStats();
        await E2ERunnerEngine.finalizeEvidencePackage(session, onLog);
        E2ERunnerEngine.cleanupSession();
        onSessionUpdate({ ...session });
      } else if (data.type === 'e2e_device_setup_blocked') {
        session.stats.running = 0;
        const blockReason = data.error || 'DEVICE_SETUP_BLOCKED: Cihaz altyapısı hazır değil.';
        onLog(`[DEVICE_SETUP_BLOCKED] ${blockReason}`, 'error', 'DEVICE_COMPATIBILITY');
        pushTrace('COMPATIBILITY', 'Cihaz Kurulumu Engellendi', blockReason, 'BLOCKED');
        session.status = 'BLOCKED';
        session.completedAt = new Date().toISOString();
        session.testCases.forEach((tc) => {
          tc.status = 'BLOCKED';
          tc.errorMessage = blockReason;
          tc.steps.forEach((s) => (s.status = 'BLOCKED'));
        });
        session.stats.blocked = session.testCases.length;
        session.stats.failed = 0;
        session.stats.passed = 0;
        recalculateSessionStats();
        await E2ERunnerEngine.finalizeEvidencePackage(session, onLog);
        E2ERunnerEngine.cleanupSession();
        onSessionUpdate({ ...session });
      } else if (data.type === 'e2e_error') {
        session.stats.running = 0;
        onLog(`[E2E_ERROR] ${data.error}`, 'error', 'E2E_RUNNER');
        session.status = 'ABORTED';
        session.completedAt = new Date().toISOString();
        session.testCases.forEach((tc) => {
          if (tc.status === 'PENDING' || tc.status === 'RUNNING') {
            tc.status = 'ERROR';
            tc.errorMessage = data.error;
          }
        });
        await E2ERunnerEngine.finalizeEvidencePackage(session, onLog);
        E2ERunnerEngine.cleanupSession();
        onSessionUpdate({ ...session });
      }
    };

    try {
      if (this.isTauri()) {
        const targetDeviceId = session.selectedDevice?.id;

        // Pre-flight universal device readiness verification (Requirements 3, 9, 10)
        if (targetDeviceId) {
          onLog(`[UNIVERSAL_DRIVER] Cihaz hazırlık ve yetenek kontrolü yapılıyor (${targetDeviceId})...`, 'info', 'DEVICE_COMPATIBILITY');
          try {
            const readiness = await UniversalAndroidDriverService.verifyDeviceReadiness(targetDeviceId, targetPkg);
            if (!readiness.ready) {
              const fatalBlocker = readiness.blockers.find(b => b.severity === 'BLOCKER') || {
                code: 'DEVICE_SETUP_BLOCKED',
                title: 'Cihaz Hazır Değil',
                description: 'Cihaz koşum gereksinimlerini sağlamıyor.',
                remediation: 'Lütfen cihaz bağlantısını ve geliştirici izinlerini kontrol edin.',
              };
              const blockMsg = `[DEVICE_SETUP_BLOCKED] ${fatalBlocker.title}: ${fatalBlocker.description}\nÇözüm: ${fatalBlocker.remediation}`;
              onLog(blockMsg, 'error', 'DEVICE_COMPATIBILITY');
              pushTrace('COMPATIBILITY', 'Koşum Engellendi (DEVICE_SETUP_BLOCKED)', blockMsg, 'BLOCKED');

              session.status = 'BLOCKED';
              session.completedAt = new Date().toISOString();
              session.testCases.forEach((tc) => {
                tc.status = 'BLOCKED';
                tc.errorMessage = blockMsg;
                tc.steps.forEach((s) => (s.status = 'BLOCKED'));
              });
              session.stats.blocked = session.testCases.length;
              session.stats.failed = 0;
              session.stats.passed = 0;
              session.stats.running = 0;
              recalculateSessionStats();
              await E2ERunnerEngine.finalizeEvidencePackage(session, onLog);
              E2ERunnerEngine.cleanupSession();
              onSessionUpdate({ ...session });
              return session;
            } else {
              const layerName = readiness.selectedInspectionMethod === 'SNAPSHOT_HELPER'
                ? 'Katman 1 (Snapshot Helper)'
                : (readiness.selectedInspectionMethod === 'UIAUTOMATOR_XML'
                  ? 'Katman 2 (Yerel Android UIAutomator XML)'
                  : 'Katman 3 (Görsel Destekli)');
              onLog(`[UNIVERSAL_DRIVER] Cihaz hazır. Seçilen denetim yöntemi: ${layerName}.`, 'success', 'DEVICE_COMPATIBILITY');
            }
          } catch (readinessErr: any) {
            onLog(`[UNIVERSAL_DRIVER_WARN] Hazırlık kontrolü uyarısı: ${readinessErr?.message || readinessErr}`, 'warning', 'DEVICE_COMPATIBILITY');
          }
        }

        // Register Tauri event listener
        this.unlistenFn = await listen<string>('e2e-event', (event) => {
          handleBridgeEvent(event.payload);
        });

        const currentModel = getGeminiModel();
        const creds = session.runtimeCredentials || {};
        const auth = (session.authConfig || {}) as import('../../types/excel').RunAuthConfig;
        const suite = session.suites[session.currentSuiteIndex] || session.suites[0];
        const binding = suite?.dataBinding;

        // Strict auth credentials: NEVER borrow random scenario targetData across cases
        const effectiveMsisdn =
          creds.msisdn ||
          (binding?.status !== 'NOT_REQUIRED' ? binding?.msisdn || binding?.rawMsisdn : null) ||
          (auth as any).msisdn ||
          null;
        const effectivePassword = creds.password || auth.password || binding?.password || null;
        const effectivePin = creds.pin || auth.pin || binding?.pin || null;
        const effectiveOtp = creds.otp || auth.otp || binding?.otp || null;

        // Auto-start video recording on device before launching tests
        if (targetDeviceId) {
          try {
            await invoke('device_start_recording', { deviceId: targetDeviceId });
            onLog(`[RECORDING] Cihaz ekran kaydı başlatıldı (Cihaz: ${targetDeviceId})`, 'info', 'EVIDENCE');
          } catch (recErr: any) {
            onLog(`[RECORDING_WARN] Ekran kaydı başlatılamadı: ${recErr?.message || recErr}`, 'warning', 'EVIDENCE');
          }
        }


        // Start session via Tauri command (canonical camelCase IPC payload)
        await invoke('start_e2e_session', {
          payload: {
            sessionId,
            suiteCode,
            targetPackage: targetPkg || null,
            deviceId: targetDeviceId || null,
            aiModel: currentModel || null,
            authMsisdn: effectiveMsisdn,
            authPassword: effectivePassword,
            authPin: effectivePin,
            authOtp: effectiveOtp,
            screenshotsDir: this.activeScreenshotsDir,
          },
        });
      } else {
        const currentModel = getGeminiModel();
        const creds = session.runtimeCredentials || {};
        const auth = (session.authConfig || {}) as import('../../types/excel').RunAuthConfig;
        const suite = session.suites[session.currentSuiteIndex] || session.suites[0];
        const binding = suite?.dataBinding;

        // Strict auth credentials: NEVER borrow random scenario targetData across cases
        const effectiveMsisdn =
          creds.msisdn ||
          (binding?.status !== 'NOT_REQUIRED' ? binding?.msisdn || binding?.rawMsisdn : null) ||
          (auth as any).msisdn ||
          null;
        const effectivePassword = creds.password || auth.password || binding?.password || null;
        const effectivePin = creds.pin || auth.pin || binding?.pin || null;
        const effectiveOtp = creds.otp || auth.otp || binding?.otp || null;

        // Fallback for browser dev mode via Vite bridge
        const res = await fetch('/api/e2e/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId,
            suiteCode,
            targetPackage: targetPkg || null,
            deviceId: session.selectedDevice?.id || null,
            aiModel: currentModel || null,
            authMsisdn: effectiveMsisdn,
            authPassword: effectivePassword,
            authPin: effectivePin,
            authOtp: effectiveOtp,
          }),
        });

        if (!res.ok) {
          throw new Error(`Vite bridge başlatılamadı: HTTP ${res.status}`);
        }

        this.browserEventSource = new EventSource(`/api/e2e/events?sessionId=${sessionId}`);
        this.browserEventSource.onmessage = (e) => {
          handleBridgeEvent(e.data);
        };
        this.browserEventSource.onerror = () => {
          if (this.browserEventSource) {
            this.browserEventSource.close();
            this.browserEventSource = null;
          }
        };
      }
    } catch (err: any) {
      E2ERunnerEngine.cleanupSession();
      session.stats.running = 0;
      onLog(`[E2E_START_ERROR] Test başlatılamadı: ${err?.message || err}`, 'error', 'E2E_RUNNER');
      session.status = 'STOPPED';
      session.completedAt = new Date().toISOString();
      onSessionUpdate({ ...session });
    }

    return session;
  }
}
