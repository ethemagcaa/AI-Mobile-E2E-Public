import { invoke } from '@tauri-apps/api/core';
import {
  TestRunSession,
  CaseExecutionStatus,
  LiveExecutionTraceItem,
  ExecutableTestCaseItem,
} from '../types/runner';
import { ActionResult } from '../types/action';
import { InspectorService } from './inspectorService';
import { AppService } from './appService';
import { DeviceService } from './deviceService';
import {
  ScreenSnapshotObserver,
  findMatchingContainer,
  computeContainerTextFingerprint,
  getContainerVisibleTexts,
} from '../engine/resolver/screenSnapshot';
import { TargetResolver } from '../engine/resolver/resolver';
import { ScenarioCompiler, computeHash } from '../engine/compiler/scenarioCompiler';
import { containsWordBoundary, trNormalize, computeCaseReadiness } from '../engine/compiler/planLinter';
import { verifyExpectVisual } from '../engine/verifier/visualVerifier';
import { verifyExpectItemPure, matchesExpectText } from '../engine/verifier/expectationVerifier';
import { PaymentGuard } from '../engine/safety/paymentGuard';
import { UIStabilityDetector } from './agent/uiStabilityDetector';
import { telemetryService } from './agent/telemetryService';
import type {
  Step,
  Target,
  Explore,
  Expect,
} from '../engine/dsl/types';
import { ScreenSnapshot } from '../engine/resolver/types';

export interface RunnerEngineCallbacks {
  onSessionUpdate: (session: TestRunSession) => void;
  onLog: (message: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void;
}

export class TestRunnerEngine {
  private static isRunning = false;
  private static activeAbortController: AbortController | null = null;

  public static isExecutionActive(): boolean {
    return this.isRunning;
  }

  /**
   * Gracefully stops active test run execution.
   */
  public static stopExecution(): void {
    if (!this.isRunning) return;
    if (this.activeAbortController) {
      this.activeAbortController.abort();
    }
  }

  /**
   * Executes the entire TestRunSession using compiled DSL plans only.
   */
  static async executeFullRun(
    session: TestRunSession,
    callbacks: RunnerEngineCallbacks
  ): Promise<TestRunSession> {
    const { onSessionUpdate, onLog } = callbacks;
    const deviceId = session.selectedDevice?.id;

    // Mutex Lock Guard: Prevent multiple concurrent runs
    if (this.isRunning) {
      onLog('[RUN_START_REJECTED] Devam eden bir test koşumu varken yeni koşum başlatılamaz.', 'warning', 'TEST_RUNNER');
      return session;
    }

    if (!deviceId) {
      onLog('[RUNNER] Cihaz seçilmedi.', 'error', 'TEST_RUNNER');
      return session;
    }

    this.isRunning = true;
    this.activeAbortController = new AbortController();
    const abortSignal = this.activeAbortController.signal;

    if (!session.startTimeMs) {
      session.startTimeMs = Date.now();
    }
    if (!session.startedAt) {
      session.startedAt = new Date(session.startTimeMs).toISOString();
    }

    session.status = 'RUNNING';
    session.activeLiveTrace = [];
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
    onSessionUpdate({ ...session });

    const pushTrace = (
      phase: any,
      title: string,
      detail?: string,
      status: any = 'INFO',
      conf?: number
    ) => {
      const traceItem: LiveExecutionTraceItem = {
        id: `trace-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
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

    const callerStack =
      new Error().stack?.split('\n').slice(1, 4).map((s) => s.trim()).join(' -> ') || 'DirectTrigger';
    onLog(
      `[RUN_START] Test Koşumu Başlatılıyor (Caller: ${callerStack}) (${session.testCases.length} Test Case, Hedef: ${session.targetApp.packageName || 'Seçilmedi'})`,
      'info',
      'TEST_RUNNER'
    );
    pushTrace('PLAN', 'Test Koşumu Başlatıldı', `${session.testCases.length} senaryo`, 'SUCCESS');

    try {
      // 0. Optional Clean Launch (Force-stop target app only at the very beginning of the run)
      if (session.cleanLaunch !== false && session.targetApp.packageName) {
        const pkg = session.targetApp.packageName;
        onLog(`[RUNNER:CLEAN_LAUNCH] Koşum başlangıcı temiz başlatma yapılıyor: ${pkg} durduruluyor...`, 'info', 'BOOTSTRAP');
        pushTrace('PRECONDITION', 'Temiz Başlatma (Clean Launch: Force-Stop)', pkg, 'RUNNING');
        const stopRes = await AppService.stopApp(deviceId, pkg);
        if (!stopRes.success) {
          onLog(`[RUNNER:CLEAN_LAUNCH_WARN] Temiz başlatma (stop) uyarısı: ${stopRes.message}`, 'warning', 'BOOTSTRAP');
        }
        await new Promise((r) => setTimeout(r, 500));
        pushTrace('PRECONDITION', 'Temiz Başlatma Tamamlandı', pkg, 'SUCCESS');
      }

      // 1. Ensure all cases have compiled DSL plans (ScenarioCompiler)
      const uncompiledCases = session.testCases.filter((tc) => !tc.compiledCase);
      if (uncompiledCases.length > 0) {
        const errMsg = `[RUN_START_REJECTED] ${uncompiledCases.length} case derlenmedi, önce derleyin.`;
        onLog(errMsg, 'error', 'TEST_RUNNER');
        pushTrace('PLAN', 'Koşum Başlatılamadı', `${uncompiledCases.length} case derlenmedi, önce derleyin`, 'FAILED');
        session.status = 'STOPPED';
        session.completedAt = new Date().toISOString();
        onSessionUpdate({ ...session });
        return session;
      }

      // All cases already compiled in Preview / loaded from DSL
      const planHash = session.compiledPlan?.hash || (await computeHash(session.testCases.map((tc) => tc.compiledCase!)));
      onLog(`[RUN:PLAN] hash=${planHash} (${session.testCases.length} case, Önizleme planı aynen kullanılıyor)`, 'info', 'PLAN');
      pushTrace('PLAN', 'Plan Doğrulandı', `Hash: ${planHash.slice(0, 12)} (${session.testCases.length} case)`, 'SUCCESS');

      // 2. Execute Each Case Sequentially (Chain Rule: SKIPPED / FAIL blocks subsequent ÖNCEKİ_CASE items)
      let lastChainFailure: { index: number; id: string; status: string; reason?: string } | null = null;

      for (let caseIdx = 0; caseIdx < session.testCases.length; caseIdx++) {
        if (abortSignal.aborted || (session.status as string) === 'STOPPING' || (session.status as string) === 'ABORTED' || (session.status as string) === 'STOPPED') {
          onLog('[STOP_REQUESTED] Koşum durdurma isteği işlendi. Sonraki case\'lere geçilmiyor.', 'warning', 'TEST_RUNNER');
          break;
        }

        const tc = session.testCases[caseIdx];
        const compiled = tc.compiledCase;
        const rawStartFrom = (compiled?.startFrom || (tc as any).startFrom || '').toUpperCase();
        const startFrom: 'ANA_EKRAN' | 'ÖNCEKİ_CASE' =
          rawStartFrom.includes('ANA_EKRAN') ||
          rawStartFrom.includes('ANA') ||
          compiled?.steps[0]?.op === 'LAUNCH_APP' ||
          caseIdx === 0
            ? 'ANA_EKRAN'
            : 'ÖNCEKİ_CASE';

        if (startFrom === 'ANA_EKRAN') {
          // Reset chain on ANA_EKRAN: clean start
          lastChainFailure = null;
        }

        if (lastChainFailure !== null && startFrom === 'ÖNCEKİ_CASE') {
          // Block this case because previous dependent case in chain was skipped or failed
          session.currentCaseIndex = caseIdx;
          const blockReason = `Önceki case #${lastChainFailure.index} (${lastChainFailure.id}) atlandı/başarısız (${lastChainFailure.status})`;
          const blockedCase: ExecutableTestCaseItem = {
            ...tc,
            status: 'BLOCKED',
            errorMessage: `[ENGELLENDİ] ${blockReason}`,
            completedAt: new Date().toISOString(),
          };
          session.testCases = [...session.testCases];
          session.testCases[caseIdx] = blockedCase;
          session.stats.blocked = (session.stats.blocked || 0) + 1;
          if (session.stats.pending > 0) session.stats.pending--;
          onLog(`[CASE:BLOCKED] ${tc.id} engellendi (BLOCKED) — Neden: ${blockReason}`, 'warning', 'TEST_RUNNER');
          pushTrace('RESULT', `Case ${tc.id} BLOCKED`, blockReason, 'WARNING');
          onSessionUpdate({ ...session });
          continue;
        }

        session.currentCaseIndex = caseIdx;
        await this.executeSingleCase(session, caseIdx, callbacks, abortSignal);

        const finishedCase = session.testCases[caseIdx];
        if (finishedCase && finishedCase.status !== 'PASS') {
          // Chain Rule Refinement:
          // If all action steps completed and only verification failed (VERIFY), chain continues!
          if (finishedCase.failureType === 'VERIFY' || finishedCase.errorMessage?.startsWith('[FAIL:VERIFY]')) {
            onLog(`[CHAIN:CONTINUE] ${finishedCase.id} tüm adımları tamamladı; sadece beklenen sonuç doğrulaması sağlanamadığı için zincir devam ediyor.`, 'info', 'TEST_RUNNER');
            lastChainFailure = null;
          } else {
            // Action failure (Target not found, type blocked, skip/exclude, crash, etc.) -> Blocks subsequent ÖNCEKİ_CASE
            lastChainFailure = {
              index: caseIdx + 1,
              id: finishedCase.id,
              status: finishedCase.status,
              reason: finishedCase.errorMessage,
            };
          }
        } else {
          lastChainFailure = null;
        }

        if (abortSignal.aborted || (session.status as string) === 'STOPPING' || (session.status as string) === 'ABORTED') {
          break;
        }
      }

      if (abortSignal.aborted || (session.status as string) === 'STOPPING' || (session.status as string) === 'ABORTED') {
        session.status = 'STOPPED';
        session.completedAt = new Date().toISOString();
        if (session.startTimeMs) {
          session.durationMs = Math.max(0, new Date(session.completedAt).getTime() - session.startTimeMs);
        }
        onSessionUpdate({ ...session });
        onLog(
          `[RUN_STOPPED] Test koşumu durduruldu. (PASS: ${session.stats.passed}, FAIL: ${session.stats.failed}, HATA: ${session.stats.errors || 0}, TOPLAM: ${session.testCases.length})`,
          'warning',
          'TEST_RUNNER'
        );
      } else {
        session.status = 'COMPLETED';
        session.completedAt = new Date().toISOString();
        if (session.startTimeMs) {
          session.durationMs = Math.max(0, new Date(session.completedAt).getTime() - session.startTimeMs);
        }
        onSessionUpdate({ ...session });
        onLog(
          `[RUN_COMPLETE] Test koşumu tamamlandı. (PASS: ${session.stats.passed}, FAIL: ${session.stats.failed}, HATA: ${session.stats.errors || 0}, TOPLAM: ${session.testCases.length})`,
          session.stats.failed === 0 && (session.stats.errors || 0) === 0 ? 'success' : 'warning',
          'TEST_RUNNER'
        );
      }
    } finally {
      this.isRunning = false;
      this.activeAbortController = null;
    }

    return session;
  }

  /**
   * Executes a single Test Case using its compiled DSL plan.
   */
  static async executeSingleCase(
    session: TestRunSession,
    caseIndex: number,
    callbacks: RunnerEngineCallbacks,
    abortSignal?: AbortSignal
  ): Promise<TestRunSession> {
    const { onSessionUpdate, onLog } = callbacks;
    const deviceId = session.selectedDevice?.id;

    if (!deviceId) {
      onLog('[RUNNER] Cihaz seçilmedi.', 'error', 'TEST_RUNNER');
      return session;
    }

    const targetCase = session.testCases[caseIndex];
    if (!targetCase) return session;

    if (abortSignal?.aborted) {
      return session;
    }

    telemetryService.resetCase();

    const pushTrace = (phase: any, title: string, detail?: string, status: any = 'INFO', conf?: number) => {
      const traceItem: LiveExecutionTraceItem = {
        id: `trace-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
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

    onLog(`\n================================================================================`, 'info', 'TEST_RUNNER');
    onLog(`[RUNNER:CASE] Case ${caseIndex + 1}/${session.testCases.length}: ${targetCase.id} - "${targetCase.name}"`, 'info', 'TEST_RUNNER');

    if (!session.startTimeMs) {
      session.startTimeMs = Date.now();
    }
    if (!session.startedAt) {
      session.startedAt = new Date(session.startTimeMs).toISOString();
    }

    const updatedCases = [...session.testCases];
    const runningCase: ExecutableTestCaseItem = {
      ...targetCase,
      status: 'RUNNING' as CaseExecutionStatus,
      startedAt: new Date().toISOString(),
    };
    updatedCases[caseIndex] = runningCase;
    session.testCases = updatedCases;
    session.currentCaseIndex = caseIndex;
    onSessionUpdate({ ...session });
    let executionPhase: 'INIT' | 'ACTION' | 'VERIFY' = 'INIT';

    try {
      // 1. Ensure CompiledCase is ready
      let compiledCase = targetCase.compiledCase;
      if (!compiledCase) {
        const stepText = targetCase.steps.map((s) => s.originalActionText).join(' ');
        const expectedText = targetCase.steps.map((s) => s.originalExpectedResult || '').filter(Boolean).join(' ');
        compiledCase = await ScenarioCompiler.compileCase(targetCase.id, targetCase.name, stepText, expectedText);
        runningCase.compiledCase = compiledCase;
      }

      // Unified Case Readiness Evaluation (Single Source of Truth)
      const stepText = targetCase.steps.map((s) => s.originalActionText).join(' ');
      const expectedText = targetCase.steps.map((s) => s.originalExpectedResult || '').filter(Boolean).join(' ');
      const readiness = computeCaseReadiness(compiledCase, {
        stepText,
        expectedText,
        targetDataText: compiledCase.targetDataText,
        dataKeys: compiledCase.dataKeys,
      });

      compiledCase = readiness.caseData;
      runningCase.compiledCase = compiledCase;

      if (!readiness.isReady) {
        let targetExecutionStatus: CaseExecutionStatus = 'SKIPPED_UNSUPPORTED';
        if (readiness.status.startsWith('ÇIKARILDI') || readiness.status === 'EXCLUDED') {
          targetExecutionStatus = 'EXCLUDED';
        } else if (readiness.status === 'MANUEL' || readiness.status === 'MANUAL_AUTH_REQUIRED') {
          targetExecutionStatus = 'MANUAL_AUTH_REQUIRED';
        } else if (readiness.status === 'VERİ GEREKLİ' || readiness.status === 'NEEDS_DATA') {
          targetExecutionStatus = 'NEEDS_DATA';
        }

        const skipReason = readiness.reason || readiness.status;
        runningCase.status = targetExecutionStatus;
        runningCase.errorMessage = `[ATLANDI] ${readiness.status}: ${skipReason}`;
        runningCase.completedAt = new Date().toISOString();
        if (session.stats.pending > 0) session.stats.pending--;
        onLog(`[CASE:SKIPPED] ${targetCase.id} atlandı (${readiness.status}) — Neden: ${skipReason}`, 'warning', 'TEST_RUNNER');
        pushTrace('RESULT', `Case ${targetCase.id} ATLANDI`, `${readiness.status}: ${skipReason}`, 'INFO');
        return session;
      }

      onLog(`[CASE:PLAN] Steps: ${compiledCase.steps.length} | Expects: ${compiledCase.expect.length} | Confidence: ${Math.round(compiledCase.confidence * 100)}%`, 'info', 'PLAN');

      // 1.1 Start From Policy (ANA_EKRAN vs ÖNCEKİ_CASE)
      let hadAppLaunchStep = compiledCase.steps.some((s) => s.op === 'LAUNCH_APP');
      const hasInitialLaunchAppStep = compiledCase.steps[0]?.op === 'LAUNCH_APP';
      const rawStartFrom = (compiledCase.startFrom || (targetCase as any).startFrom || '').toUpperCase();
      const startFrom: 'ANA_EKRAN' | 'ÖNCEKİ_CASE' =
        rawStartFrom.includes('ANA_EKRAN') ||
        rawStartFrom.includes('ANA') ||
        hasInitialLaunchAppStep ||
        caseIndex === 0
          ? 'ANA_EKRAN'
          : 'ÖNCEKİ_CASE';

      if (startFrom === 'ANA_EKRAN') {
        const targetPkg = session.targetApp.packageName;
        if (targetPkg) {
          if (hasInitialLaunchAppStep) {
            // (a) İlk adım LAUNCH_APP ise ANA_EKRAN sadece force-stop yapar, uygulamayı açmaz. Açma işini LAUNCH_APP adımı yapar.
            pushTrace('PRECONDITION', 'Temizleme (Force-Stop)', targetPkg, 'RUNNING');
            await AppService.stopApp(deviceId, targetPkg);
            await new Promise((r) => setTimeout(r, 500));
            pushTrace('PRECONDITION', 'Temizleme Tamamlandı', targetPkg, 'SUCCESS');
            onLog('[CASE:START_FROM] ANA_EKRAN (İlk adım LAUNCH_APP) → uygulama force-stop yapıldı, açılış adım tarafından yapılacak', 'info', 'TEST_RUNNER');
          } else {
            pushTrace('PRECONDITION', 'Uygulama Yeniden Başlatılıyor (ANA_EKRAN)', targetPkg, 'RUNNING');
            const launchRes = await AppService.launchApp(deviceId, targetPkg, true);
            if (!launchRes.success) {
              onLog(`[RUNNER:LAUNCH_WARN] Uygulama başlatma uyarısı: ${launchRes.message}`, 'warning', 'TEST_RUNNER');
            }
            await UIStabilityDetector.waitForSettle(deviceId, { type: 'WAIT_FOR_UI_STABLE', timeoutMs: 15000 }, undefined, abortSignal);
            pushTrace('PRECONDITION', 'Ana Ekran Yüklendi', targetPkg, 'SUCCESS');
            hadAppLaunchStep = true;
            onLog('[CASE:START_FROM] ANA_EKRAN → uygulama yeniden başlatıldı', 'info', 'TEST_RUNNER');
          }
        }
      } else {
        onLog('[CASE:START_FROM] ÖNCEKİ_CASE → devam ediliyor', 'info', 'TEST_RUNNER');
      }

      // 2. Precondition Check & Preparation (Step 0)
      if (compiledCase.precondition && compiledCase.precondition.length > 0) {
        if (abortSignal?.aborted) throw new Error('Koşum durduruldu (ABORTED).');

        executionPhase = 'ACTION';
        pushTrace('PRECONDITION', `Precondition Doğrulanıyor (${compiledCase.precondition.length} madde)`, undefined, 'RUNNING');
        const preScreen = await InspectorService.inspectScreen(deviceId);
        const preSnap = ScreenSnapshotObserver.observe(preScreen);

        for (const preExpect of compiledCase.precondition) {
          if (abortSignal?.aborted) throw new Error('Koşum durduruldu (ABORTED).');

          if (preExpect.type === 'APP_IN_FOREGROUND') {
            const targetPkg = session.targetApp.packageName;
            if (!targetPkg) {
              throw new Error('Hedef uygulama paketi seçilmedi.');
            }
            const hasLaunchStep = compiledCase.steps.some((s) => s.op === 'LAUNCH_APP');
            if (!hasLaunchStep && preSnap.packageName !== targetPkg) {
              onLog(`[PRECONDITION:LAUNCH] Hedef uygulama ön planda değil (${preSnap.packageName || 'Yok'}). Başlatılıyor: ${targetPkg}`, 'info', 'PRECONDITION');
              const launchRes = await AppService.launchApp(deviceId, targetPkg, true);
              if (!launchRes.success) {
                throw new Error(`Hedef uygulama başlatılamadı: ${launchRes.message}`);
              }
              await UIStabilityDetector.waitForSettle(deviceId, { type: 'WAIT_FOR_UI_STABLE', timeoutMs: 8000 }, undefined, abortSignal);
            }
          } else if (preExpect.type === 'TEXT_VISIBLE') {
            const hasText = preSnap.elements.some((e) => e.visible && matchesExpectText(e.text || e.contentDescription, preExpect.text, preExpect.synonyms));
            if (!hasText) {
              onLog(`[PRECONDITION:WARN] Precondition metni bulunamadı: "${preExpect.text}". Akış devam ediyor.`, 'warning', 'PRECONDITION');
            }
          }
        }
        pushTrace('PRECONDITION', 'Precondition Kontrolü Tamamlandı', undefined, 'SUCCESS');
      }

      // 3. Execute Steps (1..N)
      executionPhase = 'ACTION';
      let lastBeforeSnapshot: ScreenSnapshot | undefined;
      let lastTappedBounds: [number, number, number, number] | undefined;
      let lastTappedText: string | undefined;

      for (let sIdx = 0; sIdx < compiledCase.steps.length; sIdx++) {
        if (abortSignal?.aborted) {
          throw new Error('Koşum durduruldu (ABORTED).');
        }

        const step = compiledCase.steps[sIdx];
        if (step.op === 'LAUNCH_APP') hadAppLaunchStep = true;

        onLog(`[STEP ${sIdx + 1}/${compiledCase.steps.length}] Op: ${step.op}`, 'info', 'ACT');

        const stepResult = await this.executeDslStep(deviceId, step, session, onLog, pushTrace, abortSignal);
        if (stepResult) {
          lastBeforeSnapshot = stepResult.beforeSnapshot;
          if (stepResult.tappedBounds) lastTappedBounds = stepResult.tappedBounds;
          if (stepResult.tappedText) lastTappedText = stepResult.tappedText;
        }

        if (abortSignal?.aborted) {
          throw new Error('Koşum durduruldu (ABORTED).');
        }

        // Smart wait after every step
        await UIStabilityDetector.waitForSettle(deviceId, { type: 'WAIT_FOR_UI_STABLE', timeoutMs: 5000 }, undefined, abortSignal);
      }

      if (abortSignal?.aborted) {
        throw new Error('Koşum durduruldu (ABORTED).');
      }

      // 4. Polling Verification of Expectations (Expect items)
      // (b) LAUNCH_APP sonrası doğrulamada "ekran değişmeli / eylem öncesinde vardı" kuralı UYGULANMAZ
      const verifyTimeoutMs = hadAppLaunchStep || caseIndex === 0 ? 15000 : 8000;
      onLog(`[VERIFY:START] Beklenen sonuçlar doğrulanıyor (${compiledCase.expect.length} madde, timeout: ${verifyTimeoutMs / 1000}s)...`, 'info', 'VERIFY');
      pushTrace('VERIFY', 'Beklenen Sonuç Doğrulaması', `${compiledCase.expect.length} madde kontrol ediliyor`, 'RUNNING');

      executionPhase = 'VERIFY';

      await this.verifyExpectationsWithPolling(
        deviceId,
        compiledCase.expect,
        verifyTimeoutMs,
        onLog,
        pushTrace,
        abortSignal,
        {
          beforeSnapshot: hadAppLaunchStep ? undefined : lastBeforeSnapshot,
          tappedBounds: hadAppLaunchStep ? undefined : lastTappedBounds,
          tappedText: hadAppLaunchStep ? undefined : lastTappedText,
        }
      );

      // Case Passed
      runningCase.status = 'PASS';
      runningCase.errorMessage = undefined;
      runningCase.failureType = undefined;
      runningCase.completedAt = new Date().toISOString();
      session.stats.passed = (session.stats.passed || 0) + 1;
      if (session.stats.pending > 0) session.stats.pending--;

      onLog(`✓ [CASE:PASS] ${targetCase.id} başarıyla tamamlandı (Tüm expect maddeleri geçerli).`, 'success', 'TEST_RUNNER');
      pushTrace('RESULT', `Case ${targetCase.id} PASS`, 'Tüm beklenen sonuçlar doğrulandı', 'SUCCESS');
    } catch (err: any) {
      const errMsg = err.message || String(err);

      if (abortSignal?.aborted || errMsg.includes('ABORTED') || errMsg.includes('durduruldu')) {
        runningCase.status = 'PENDING';
        runningCase.errorMessage = 'Kullanıcı tarafından durduruldu';
        onLog(`[STOP_REQUESTED] ${targetCase.id} koşumu durduruldu.`, 'warning', 'TEST_RUNNER');
        pushTrace('RESULT', `Case ${targetCase.id} STOPPED`, 'Koşum durduruldu', 'FAILED');
      } else if (errMsg.includes('STOPPED_AT_PAYMENT_GATE')) {
        runningCase.status = 'STOPPED_AT_PAYMENT_GATE' as CaseExecutionStatus;
        runningCase.failureType = 'ACTION';
        runningCase.errorMessage = errMsg;
        runningCase.completedAt = new Date().toISOString();
        if (session.stats.pending > 0) session.stats.pending--;
        onLog(`🛡️ [CASE:SECURITY_STOP] ${targetCase.id} güvenlik kilidi devreye girdi: ${errMsg}`, 'warning', 'SAFETY');
        pushTrace('RESULT', `Case ${targetCase.id} PAYMENT_GATE_STOPPED`, errMsg, 'WARNING');
      } else if (errMsg.includes('INFRA_SCREENSHOT_UNAVAILABLE') || errMsg.includes('Altyapı hatası')) {
        // Infrastructure Failure (Separated from test assertion failures)
        runningCase.status = 'ERROR';
        runningCase.failureType = 'ACTION';
        runningCase.errorMessage = errMsg;
        runningCase.completedAt = new Date().toISOString();
        session.stats.errors = (session.stats.errors || 0) + 1;
        if (session.stats.pending > 0) session.stats.pending--;

        onLog(`⚠️ [CASE:ERROR] ${targetCase.id} altyapı hatası: ${errMsg}`, 'error', 'TEST_RUNNER');
        pushTrace('RESULT', `Case ${targetCase.id} ERROR`, errMsg, 'FAILED');
      } else if (executionPhase === 'VERIFY') {
        // Verification Failure (All action steps succeeded, only expectation assertion failed)
        runningCase.status = 'FAIL';
        runningCase.failureType = 'VERIFY';
        runningCase.errorMessage = `[FAIL:VERIFY] ${errMsg}`;
        runningCase.completedAt = new Date().toISOString();
        session.stats.failed = (session.stats.failed || 0) + 1;
        if (session.stats.pending > 0) session.stats.pending--;

        onLog(`✗ [CASE:FAIL:VERIFY] ${targetCase.id} adımlar tamamlandı fakat doğrulama başarısız oldu: ${errMsg}`, 'error', 'TEST_RUNNER');
        pushTrace('RESULT', `Case ${targetCase.id} FAIL (VERIFY)`, errMsg, 'FAILED');
      } else {
        // Action Step Failure (Target not found, type error, swipe error, etc.)
        runningCase.status = 'FAIL';
        runningCase.failureType = 'ACTION';
        runningCase.errorMessage = `[FAIL:ACTION] ${errMsg}`;
        runningCase.completedAt = new Date().toISOString();
        session.stats.failed = (session.stats.failed || 0) + 1;
        if (session.stats.pending > 0) session.stats.pending--;

        onLog(`✗ [CASE:FAIL:ACTION] ${targetCase.id} adım yürütülemedi: ${errMsg}`, 'error', 'TEST_RUNNER');
        pushTrace('RESULT', `Case ${targetCase.id} FAIL (ACTION)`, errMsg, 'FAILED');
      }
    } finally {
      if (session.startTimeMs) {
        session.durationMs = Math.max(0, Date.now() - session.startTimeMs);
      }
      runningCase.metrics = telemetryService.getCaseMetrics();
      updatedCases[caseIndex] = runningCase;
      session.testCases = updatedCases;
      onSessionUpdate({ ...session });
    }

    return session;
  }

  /**
   * Executes a single structured DSL Step (TAP, TYPE, SWIPE, BACK, LAUNCH_APP, WAIT_FOR).
   */
  private static async executeDslStep(
    deviceId: string,
    step: Step,
    session: TestRunSession,
    onLog: (msg: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void,
    pushTrace: (phase: any, title: string, detail?: string, status?: any, conf?: number) => void,
    abortSignal?: AbortSignal
  ): Promise<{ beforeSnapshot: ScreenSnapshot; tappedBounds?: [number, number, number, number]; tappedText?: string } | undefined> {
    if (abortSignal?.aborted) {
      throw new Error('Koşum durduruldu (ABORTED).');
    }

    const screenModel = await InspectorService.inspectScreen(deviceId);
    const snapshot = ScreenSnapshotObserver.observe(screenModel);

    onLog(`[SNAPSHOT] Hash: #${snapshot.xmlHash} | Eleman: ${snapshot.elements.length} | Paket: ${snapshot.packageName}`, 'info', 'OBSERVE');

    switch (step.op) {
      case 'TAP':
      case 'TYPE': {
        const target = step.target;
        onLog(`[RESOLVE] Hedef aranıyor: ${JSON.stringify(target)}`, 'info', 'RESOLVE');
        pushTrace('RESOLVE', `Hedef Çözümleniyor: ${target.label || target.role || target.kind}`, `Kind: ${target.kind}, Role: ${target.role}, Region: ${target.region}`, 'RUNNING');

        let resolveRes = await TargetResolver.resolve(target, snapshot);
        onLog(`[RESOLVE:RESULT] Bulundu: ${resolveRes.found} | Tip: ${resolveRes.resolutionType} | Puan: ${resolveRes.decision.winnerScore || resolveRes.confidence} | Neden: ${resolveRes.decision.reason}`, resolveRes.found ? 'success' : 'warning', 'RESOLVE');

        // Explore loop if not found and explore is enabled
        if (!resolveRes.found) {
          if (step.explore.mode === 'NONE') {
            pushTrace('RESOLVE', `Hedef Bulunamadı (Explore: NONE)`, resolveRes.decision.reason, 'FAILED');
            throw new Error(`Hedef bulunamadı (NOT_FOUND): ${resolveRes.decision.reason}`);
          }

          onLog(`[EXPLORE:START] Keşif döngüsü başlatılıyor: mode=${step.explore.mode}`, 'info', 'EXPLORE');
          resolveRes = await this.runExplorationLoop(deviceId, step.target, step.explore, snapshot, onLog, pushTrace, abortSignal);
        }

        if (abortSignal?.aborted) throw new Error('Koşum durduruldu.');

        // Determine Action Coordinates
        let tapX = 0;
        let tapY = 0;
        let tappedBounds: [number, number, number, number] | undefined;
        let tappedText: string | undefined;

        if (resolveRes.element) {
          tappedBounds = resolveRes.element.bounds;
          tappedText = resolveRes.element.text || resolveRes.element.contentDescription;
        }

        if (resolveRes.tapCoordinates) {
          [tapX, tapY] = resolveRes.tapCoordinates;
        } else if (resolveRes.element) {
          tapX = resolveRes.element.centerX;
          tapY = resolveRes.element.centerY;

          // Actionable ancestor preference
          if (resolveRes.element.actionableAncestorId) {
            const ancestor = snapshot.elements.find((e) => e.id === resolveRes.element?.actionableAncestorId);
            if (ancestor) {
              tapX = ancestor.centerX;
              tapY = ancestor.centerY;
              onLog(`[ACTIONABLE_ANCESTOR] Ancestor koordinatı kullanılıyor: (${tapX}, ${tapY}) [${ancestor.id}]`, 'info', 'ACT');
            }
          }
        } else if (resolveRes.visualBox) {
          tapX = Math.round((resolveRes.visualBox[0] + resolveRes.visualBox[2]) / 2);
          tapY = Math.round((resolveRes.visualBox[1] + resolveRes.visualBox[3]) / 2);
          tappedBounds = resolveRes.visualBox;
        }

        if (tapX === 0 && tapY === 0) {
          throw new Error(`Hedef koordinatları belirlenemedi: ${resolveRes.decision.reason}`);
        }

        // Güvenlik Kilidi: PaymentGuard kontrolü
        const guardDecision = PaymentGuard.inspect(snapshot, { type: step.op, x: tapX, y: tapY }, target);
        if (guardDecision.isBlocked) {
          onLog(`🛡️ [SECURITY_GUARD:STOP] ${guardDecision.reason}`, 'warning', 'SAFETY');
          throw new Error(`STOPPED_AT_PAYMENT_GATE: ${guardDecision.reason}`);
        }

        if (step.op === 'TAP') {
          telemetryService.recordCaseAction();
          onLog(`[ACT:TAP] Dokunuluyor: (${tapX}, ${tapY})`, 'info', 'ACT');
          pushTrace('ACT', `Öğeye Dokun (TAP)`, `Koordinat: (${tapX}, ${tapY})`, 'RUNNING');
          await this.executeAction(deviceId, { type: 'TAP', x: tapX, y: tapY }, onLog);
          pushTrace('ACT', `Dokunma Başarılı`, `(${tapX}, ${tapY})`, 'SUCCESS');
          return { beforeSnapshot: snapshot, tappedBounds, tappedText };
        } else if (step.op === 'TYPE') {
          telemetryService.recordCaseAction();

          // Parametre çözümleme: {{KEY}} yer tutucularını cihaz için çöz, logda maskele
          const currentCase = session.testCases[session.currentCaseIndex];
          const rawValue = step.value || '';
          let resolvedText = rawValue;
          let isMasked = false;
          let isResolvedKey = false;

          if (rawValue.startsWith('{{') && rawValue.endsWith('}}')) {
            const key = rawValue.slice(2, -2).trim();
            const boundVal = currentCase?.compiledCase?.dataBindings?.[key];
            if (boundVal) {
              resolvedText = boundVal;
              isMasked = true;
              isResolvedKey = true;
            }
          }

          // Koşum anında son kontrol: TYPE değeri şunlardan biri olmalı:
          // (a) Eşlenmiş test verisi {{KEY}} (boundVal bulundu veya maskelendi)
          // (b) O satırın Target Data hücresindeki değer
          // (c) Kaynak stepText'te tırnak içinde/aynen geçen literal
          const rowTargetData = (currentCase?.compiledCase?.targetDataText || '').trim();
          const cleanRowTarget = (rowTargetData === '—' || rowTargetData === '-') ? '' : rowTargetData;
          const isRowTargetDataValue = Boolean(
            cleanRowTarget &&
            (cleanRowTarget === rawValue ||
             (cleanRowTarget.includes('=') && cleanRowTarget.split('=')[1].trim() === rawValue) ||
             cleanRowTarget === resolvedText)
          );

          const rawStepText = (currentCase?.steps || []).map((s) => s.originalActionText).join(' ');
          const isVerbatimLiteral = Boolean(
            rawValue &&
            containsWordBoundary(rawStepText, rawValue) &&
            !trNormalize(rawValue).includes('test verisi') &&
            !trNormalize(rawValue).includes('target data')
          );

          const isAllowedType = isResolvedKey || isRowTargetDataValue || isVerbatimLiteral;

          if (!isAllowedType) {
            onLog(`⛔ [ACT:TYPE_BLOCKED] TYPE değeri "${rawValue}" izin verilen kaynaklardan biri değil ({{KEY}}, Target Data hücresi veya birebir literal). Cihaza yazılmadı!`, 'error', 'ACT');
            throw new Error(`GEÇERSİZ(L1): TYPE değeri "${rawValue}" doğrulanamadı.`);
          }

          const logValue = isMasked ? '***' : step.value;
          onLog(`[ACT:TYPE] Metin giriş alanına odaklanılıyor: (${tapX}, ${tapY}) [Değer: "${logValue}"]`, 'info', 'ACT');
          pushTrace('ACT', `Alana Odaklan ve Metin Gir: "${logValue}"`, `Koordinat: (${tapX}, ${tapY})`, 'RUNNING');
          
          // Tap to focus
          await this.executeAction(deviceId, { type: 'TAP', x: tapX, y: tapY }, onLog);
          await new Promise((r) => setTimeout(r, 250));

          if (abortSignal?.aborted) throw new Error('Koşum durduruldu.');

          // Type text value
          telemetryService.recordCaseAction();
          await this.executeAction(deviceId, { type: 'TYPE', text: resolvedText }, onLog);
          pushTrace('ACT', `Metin Yazıldı`, `Değer: "${logValue}"`, 'SUCCESS');
          return { beforeSnapshot: snapshot, tappedBounds, tappedText };
        }
        break;
      }

      case 'SWIPE': {
        telemetryService.recordCaseAction();
        onLog(`[ACT:SWIPE] Kaydırma eylemi: yön=${step.direction}`, 'info', 'ACT');
        pushTrace('ACT', `Kaydır (${step.direction})`, undefined, 'RUNNING');

        const bounds = this.getScrollBounds(step.container, snapshot);
        const [x1, y1, x2, y2] = bounds;
        const w = x2 - x1;
        const h = y2 - y1;
        const cx = Math.round((x1 + x2) / 2);
        const cy = Math.round((y1 + y2) / 2);
        const marginX = Math.round(w * 0.15);
        const marginY = Math.round(h * 0.15);

        let startX = cx;
        let startY = cy;
        let endX = cx;
        let endY = cy;

        switch (step.direction) {
          case 'LEFT':
            startX = x2 - marginX;
            endX = x1 + marginX;
            break;
          case 'RIGHT':
            startX = x1 + marginX;
            endX = x2 - marginX;
            break;
          case 'UP':
            startY = y2 - marginY;
            endY = y1 + marginY;
            break;
          case 'DOWN':
            startY = y1 + marginY;
            endY = y2 - marginY;
            break;
        }

        await this.executeAction(
          deviceId,
          {
            type: 'SWIPE',
            fromX: startX,
            fromY: startY,
            toX: endX,
            toY: endY,
            x: startX,
            y: startY,
            coordinates: [endX, endY],
            durationMs: 500,
          },
          onLog
        );
        pushTrace('ACT', `Kaydırma Tamamlandı`, `${step.direction}`, 'SUCCESS');
        return { beforeSnapshot: snapshot };
      }

      case 'BACK': {
        telemetryService.recordCaseAction();
        onLog('[ACT:BACK] Geri tuşuna basılıyor (BACK)', 'info', 'ACT');
        pushTrace('ACT', 'Geri Tuşu (BACK)', undefined, 'RUNNING');
        await this.executeAction(deviceId, { type: 'BACK' }, onLog);
        pushTrace('ACT', 'Geri Basıldı', undefined, 'SUCCESS');
        return { beforeSnapshot: snapshot };
      }

      case 'LAUNCH_APP': {
        telemetryService.recordCaseAction();
        const pkg = session.targetApp.packageName;
        if (!pkg) {
          throw new Error('Hedef uygulama paketi seçilmedi.');
        }
        onLog(`[ACT:LAUNCH] Uygulama açılıyor: ${pkg}`, 'info', 'ACT');
        pushTrace('ACT', `Uygulamayı Aç`, pkg, 'RUNNING');
        const launchRes = await AppService.launchApp(deviceId, pkg, true);
        if (!launchRes.success) {
          throw new Error(launchRes.message || `Uygulama başlatılamadı: ${pkg}`);
        }
        pushTrace('ACT', `Uygulamayı Açıldı`, pkg, 'SUCCESS');
        return { beforeSnapshot: snapshot };
      }

      case 'WAIT_FOR': {
        onLog(`[ACT:WAIT_FOR] Koşul bekleniyor (${step.timeoutMs}ms)...`, 'info', 'WAIT');
        await this.verifyExpectationsWithPolling(deviceId, step.expect, step.timeoutMs, onLog, pushTrace, abortSignal, {
          beforeSnapshot: snapshot,
        });
        return { beforeSnapshot: snapshot };
      }

      case 'HIDE_KEYBOARD': {
        telemetryService.recordCaseAction();
        onLog('[ACT:HIDE_KEYBOARD] Klavye durumu kontrol ediliyor (dumpsys input_method)...', 'info', 'ACT');
        pushTrace('ACT', 'Klavyeyi Kapat', undefined, 'RUNNING');
        const hideRes = await DeviceService.hideKeyboard(deviceId);
        onLog(`[ACT:HIDE_KEYBOARD] ${hideRes.message}`, hideRes.success ? 'success' : 'warning', 'ACT');
        pushTrace('ACT', 'Klavyeyi Kapat Sonucu', hideRes.message, hideRes.success ? 'SUCCESS' : 'WARNING');
        return { beforeSnapshot: snapshot };
      }

      case 'SELECT_ANY': {
        telemetryService.recordCaseAction();
        onLog('[ACT:SELECT_ANY] Listelenen öğeler arasından ilk geçerli öğe aranıyor...', 'info', 'ACT');
        pushTrace('ACT', 'Herhangi Bir Öğeyi Seç (SELECT_ANY)', undefined, 'RUNNING');

        const screenH = snapshot.screen?.h || 2400;
        const screenW = snapshot.screen?.w || 1080;

        // 1. Ekrandaki en büyük kaydırılabilir liste/grid kapsayıcısını bul
        let targetElements = snapshot.elements;
        if (snapshot.containers && snapshot.containers.length > 0) {
          const sortedContainers = [...snapshot.containers].sort((a, b) => {
            const areaA = (a.bounds[2] - a.bounds[0]) * (a.bounds[3] - a.bounds[1]);
            const areaB = (b.bounds[2] - b.bounds[0]) * (b.bounds[3] - b.bounds[1]);
            return areaB - areaA;
          });
          const bestContainer = sortedContainers[0];
          const enclosed = snapshot.elements.filter((el) => bestContainer.elementIds.includes(el.id));
          if (enclosed.length > 0) {
            targetElements = enclosed;
          }
        }

        // 2. Görünür ve tıklanabilir İLK öğeyi seç (üst/alt navigasyon çubukları ve başlık hariç)
        const candidates = targetElements
          .filter((el) => {
            if (!el.visible) return false;
            // Exclude top navigation / status bar (top 12%)
            if (el.centerY < screenH * 0.12) return false;
            // Exclude bottom navigation bar (bottom 12%)
            if (el.centerY > screenH * 0.88) return false;
            // Exclude full-width large container shells
            const w = el.bounds[2] - el.bounds[0];
            const h = el.bounds[3] - el.bounds[1];
            if (w >= screenW * 0.95 && h >= screenH * 0.7) return false;
            if (w < 20 || h < 20) return false;
            return Boolean(el.clickable || el.actionableAncestorId || el.text || el.contentDescription);
          })
          .sort((a, b) => {
            if (Math.abs(a.bounds[1] - b.bounds[1]) > 20) {
              return a.bounds[1] - b.bounds[1];
            }
            return a.bounds[0] - b.bounds[0];
          });

        if (candidates.length === 0) {
          throw new Error('SELECT_ANY: Ekranda veya listede seçilebilecek uygun bir öğe bulunamadı.');
        }

        const selectedEl = candidates[0];
        const itemText = selectedEl.text || selectedEl.contentDescription || selectedEl.rawId || 'Seçenek';

        // 3. PaymentGuard denetimi (bu seçimden de önce çalışır)
        const dummyTarget: Target = {
          kind: 'CARD',
          role: 'NONE',
          label: itemText,
          region: 'ANY',
        };
        const tapX = selectedEl.centerX;
        const tapY = selectedEl.centerY;
        const guardDecision = PaymentGuard.inspect(snapshot, { type: 'TAP', x: tapX, y: tapY }, dummyTarget);
        if (guardDecision.isBlocked) {
          pushTrace('RESULT', `Ödeme Güvenlik Kilidi Devrede (${guardDecision.gateType})`, guardDecision.reason, 'WARNING');
          onLog(`🛡️ [PAYMENT_GUARD] Güvenlik Kilidi: ${guardDecision.reason}`, 'error', 'PAYMENT_GUARD');
          throw new Error(`STOPPED_AT_PAYMENT_GATE: ${guardDecision.reason}`);
        }

        // 4. Log: [SELECT_ANY] seçilen: "<metin>"
        onLog(`[SELECT_ANY] seçilen: "${itemText}"`, 'info', 'ACT');
        pushTrace('ACT', `Öğe Seçildi`, `[SELECT_ANY] seçilen: "${itemText}"`, 'RUNNING');

        await this.executeAction(deviceId, { type: 'TAP', x: tapX, y: tapY }, onLog);
        pushTrace('ACT', `Dokunma Başarılı`, `[SELECT_ANY] "${itemText}" (${tapX}, ${tapY})`, 'SUCCESS');

        return {
          beforeSnapshot: snapshot,
          tappedBounds: selectedEl.bounds,
          tappedText: itemText,
        };
      }
    }
  }

  /**
   * Exploration loop for locating targets hidden behind scrollable containers or screens.
   * Diagnostically traces container bounds, swipe coordinates, visible texts, and resolve evaluations.
   */
  private static async runExplorationLoop(
    deviceId: string,
    target: Target,
    explore: Explore,
    initialSnapshot: ScreenSnapshot,
    onLog: (msg: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void,
    pushTrace: (phase: any, title: string, detail?: string, status?: any, conf?: number) => void,
    abortSignal?: AbortSignal
  ) {
    const maxSwipes = explore.mode === 'SCROLL_CONTAINER' ? explore.maxSwipes : explore.mode === 'SCROLL_SCREEN' ? explore.maxSwipes : 6;

    // Single canonical container lookup shared with resolver
    const targetContainer = findMatchingContainer(target.container, initialSnapshot);
    const bounds = targetContainer?.bounds || this.getScrollBounds(target.container, initialSnapshot);
    const [x1, y1, x2, y2] = bounds;
    const w = x2 - x1;
    const h = y2 - y1;
    const cy = Math.round((y1 + y2) / 2);
    const cx = Math.round((x1 + x2) / 2);
    const marginX = Math.max(30, Math.round(w * 0.15));
    const marginY = Math.max(40, Math.round(h * 0.15));

    onLog(
      `[EXPLORE:CONTAINER] "${targetContainer?.title || target.container || 'Genel Alan'}" | Bounds: [${bounds.join(',')}] | ${targetContainer?.direction || 'HORIZONTAL'}`,
      'info',
      'EXPLORE'
    );

    let currentDirection: 'RIGHT_TO_LEFT' | 'LEFT_TO_RIGHT' | 'BOTTOM_TO_TOP' =
      targetContainer?.direction === 'VERTICAL' ? 'BOTTOM_TO_TOP' : 'RIGHT_TO_LEFT';
    let hasReversed = false;
    let consecutiveIneffectiveSwipes = 0;
    let totalSwipesPerformed = 0;
    let lastContainerFingerprint = computeContainerTextFingerprint(targetContainer, initialSnapshot);

    for (let swipeIdx = 0; swipeIdx < maxSwipes; swipeIdx++) {
      if (abortSignal?.aborted) {
        throw new Error('Keşif kullanıcı tarafından durduruldu (ABORTED).');
      }

      // Calculate swipe start/end coordinates based on direction
      let startX = cx;
      let startY = cy;
      let endX = cx;
      let endY = cy;

      if (currentDirection === 'RIGHT_TO_LEFT') {
        startX = x2 - marginX;
        endX = x1 + marginX;
      } else if (currentDirection === 'LEFT_TO_RIGHT') {
        startX = x1 + marginX;
        endX = x2 - marginX;
      } else {
        startY = y2 - marginY;
        endY = y1 + marginY;
      }

      totalSwipesPerformed++;
      onLog(
        `[EXPLORE:SWIPE] #${totalSwipesPerformed} | ${currentDirection} | (${startX},${startY}) -> (${endX},${endY}) (500ms)`,
        'info',
        'EXPLORE'
      );
      pushTrace('ACT', `Keşif Kaydırması #${totalSwipesPerformed}`, `(${startX}, ${startY}) -> (${endX}, ${endY})`, 'RUNNING');

      // Execute smooth swipe (not a fling) with exact from/to coordinates
      await this.executeAction(
        deviceId,
        {
          type: 'SWIPE',
          fromX: startX,
          fromY: startY,
          toX: endX,
          toY: endY,
          x: startX,
          y: startY,
          coordinates: [endX, endY],
          durationMs: 500,
        },
        onLog
      );

      // Settle wait: wait until container fingerprint stabilizes across 2 consecutive readings (max 1.5s)
      const freshSnap = await this.waitForContainerToSettle(deviceId, target.container, 1500, abortSignal);

      if (abortSignal?.aborted) {
        throw new Error('Keşif kullanıcı tarafından durduruldu (ABORTED).');
      }

      // Re-find target container in fresh snapshot
      const freshContainer = findMatchingContainer(target.container, freshSnap) || targetContainer;
      const currentContainerFingerprint = computeContainerTextFingerprint(freshContainer, freshSnap);
      const visibleTexts = getContainerVisibleTexts(freshContainer, freshSnap);

      onLog(
        `[EXPLORE:DIAG] #${totalSwipesPerformed} sonrası öğeler: [${visibleTexts.slice(0, 6).join(', ')}${visibleTexts.length > 6 ? '...' : ''}]`,
        'info',
        'EXPLORE'
      );

      // Re-try resolving target
      const res = await TargetResolver.resolve(target, freshSnap);
      onLog(
        `[EXPLORE:RESOLVE] #${totalSwipesPerformed} Sonuç: ${
          res.found
            ? `BULUNDU (${res.resolutionType}, Puan: ${res.decision.winnerScore || res.confidence})`
            : `BULUNAMADI (${res.decision.reason})`
        }`,
        res.found ? 'success' : 'info',
        'EXPLORE'
      );

      if (res.found) {
        onLog(`[EXPLORE:FOUND] Hedef ${totalSwipesPerformed}. kaydırmada başarıyla bulundu! (${res.resolutionType})`, 'success', 'EXPLORE');
        pushTrace('RESOLVE', `Hedef Keşfedildi`, `Arama ${totalSwipesPerformed} kaydırmada sonuçlandı`, 'SUCCESS');
        return res;
      }

      // Check if container content changed
      if (currentContainerFingerprint === lastContainerFingerprint) {
        consecutiveIneffectiveSwipes++;
        if (consecutiveIneffectiveSwipes === 1) {
          onLog(
            `[EXPLORE:SWIPE_INEFFECTIVE] #${totalSwipesPerformed} swipe sonrası içerik değişmedi (1/2); aynı yönde tekrar deneniyor...`,
            'warning',
            'EXPLORE'
          );
        } else {
          // 2 consecutive ineffective swipes in this direction
          if (!hasReversed && currentDirection === 'RIGHT_TO_LEFT') {
            hasReversed = true;
            consecutiveIneffectiveSwipes = 0;
            currentDirection = 'LEFT_TO_RIGHT';
            onLog(
              `[EXPLORE:DIR_SWITCH] Sağ tarafın sonuna gelindi (2 etkisiz swipe); ters yöne (soldan sağa) kaydırılıyor...`,
              'info',
              'EXPLORE'
            );
          } else {
            onLog(
              `[EXPLORE:END] Kapsayıcı içeriği değişmedi; listenin sonuna gelindi (${totalSwipesPerformed} swipe yapıldı).`,
              'info',
              'EXPLORE'
            );
            break;
          }
        }
      } else {
        consecutiveIneffectiveSwipes = 0;
      }
      lastContainerFingerprint = currentContainerFingerprint;
    }

    throw new Error(`Hedef keşif döngüsü sonrasında bulunamadı (${totalSwipesPerformed} swipe denendi).`);
  }

  /**
   * Waits post-swipe until the in-container text fingerprint remains identical in 2 consecutive readings (max ~1.5s).
   */
  private static async waitForContainerToSettle(
    deviceId: string,
    containerName: string | undefined,
    maxWaitMs: number = 1500,
    abortSignal?: AbortSignal
  ): Promise<ScreenSnapshot> {
    const startTime = Date.now();
    let previousFingerprint: string | null = null;
    let lastSnap: ScreenSnapshot;

    // Initial read after swipe
    const screenModel = await InspectorService.inspectScreen(deviceId);
    lastSnap = ScreenSnapshotObserver.observe(screenModel);
    let matchedCont = findMatchingContainer(containerName, lastSnap);
    previousFingerprint = computeContainerTextFingerprint(matchedCont, lastSnap);

    while (Date.now() - startTime < maxWaitMs) {
      if (abortSignal?.aborted) break;
      await new Promise((r) => setTimeout(r, 200));

      const nextModel = await InspectorService.inspectScreen(deviceId);
      lastSnap = ScreenSnapshotObserver.observe(nextModel);
      matchedCont = findMatchingContainer(containerName, lastSnap);
      const nextFingerprint = computeContainerTextFingerprint(matchedCont, lastSnap);

      if (nextFingerprint === previousFingerprint) {
        // In-container content remained unchanged across 2 consecutive readings (settled)
        break;
      }
      previousFingerprint = nextFingerprint;
    }

    return lastSnap;
  }

  /**
   * Performs polling verification for expectation items every ~400ms until timeout.
   */
  private static async verifyExpectationsWithPolling(
    deviceId: string,
    expectItems: Expect[],
    timeoutMs: number,
    onLog: (msg: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void,
    pushTrace: (phase: any, title: string, detail?: string, status?: any, conf?: number) => void,
    abortSignal?: AbortSignal,
    verifyContext?: {
      beforeSnapshot?: ScreenSnapshot;
      tappedBounds?: [number, number, number, number];
      tappedText?: string;
    }
  ): Promise<void> {
    const startTime = Date.now();
    let attemptCount = 0;
    let latestErrors: string[] = [];

    while (Date.now() - startTime < timeoutMs) {
      if (abortSignal?.aborted) {
        throw new Error('Doğrulama kullanıcı tarafından durduruldu (ABORTED).');
      }

      attemptCount++;
      const roundStart = Date.now();

      // Measure UI Dump time
      const dumpStart = Date.now();
      const screenModel = await InspectorService.inspectScreen(deviceId);
      const snapshot = ScreenSnapshotObserver.observe(screenModel);
      const dumpDurationMs = Date.now() - dumpStart;

      let allPassed = true;
      const currentErrors: string[] = [];
      let totalScreenshotMs = 0;
      let totalEvalMs = 0;

      for (const expectItem of expectItems) {
        if (abortSignal?.aborted) throw new Error('Doğrulama durduruldu.');

        const evalStart = Date.now();
        const verifyRes = await verifyExpectItemPure(expectItem, snapshot, {
          beforeSnapshot: verifyContext?.beforeSnapshot,
          tappedBounds: verifyContext?.tappedBounds,
          tappedText: verifyContext?.tappedText,
          onEnsureScreenshot: async (snap) => {
            await this.ensureSnapshotScreenshot(snap, deviceId, (ssDuration) => {
              totalScreenshotMs += ssDuration;
            });
          },
          visualVerifierFn: async (item, snap) => {
            onLog(`[VERIFY:VISUAL] Görsel doğrulama çalıştırılıyor...`, 'info', 'VERIFY');
            return await verifyExpectVisual(item, snap);
          },
        });
        totalEvalMs += Date.now() - evalStart;

        if (!verifyRes.pass) {
          allPassed = false;
          currentErrors.push(`${expectItem.type}: ${verifyRes.reason}`);
        }
      }

      const roundElapsed = Date.now() - roundStart;
      onLog(
        `[VERIFY:TIMING] Tur #${attemptCount}: Toplam ${roundElapsed}ms | UI Dump: ${dumpDurationMs}ms | Screenshot: ${totalScreenshotMs}ms | Değerlendirme/AI: ${totalEvalMs}ms`,
        'info',
        'VERIFY'
      );

      if (allPassed) {
        const durationMs = Date.now() - startTime;
        onLog(
          `✓ [VERIFY:PASS] Tüm beklenen sonuçlar doğrulandı (${attemptCount}. denemede sağlandı, ${(durationMs / 1000).toFixed(1)}s)`,
          'success',
          'VERIFY'
        );
        pushTrace('VERIFY', 'Beklenen Sonuçlar Doğrulandı', `${attemptCount}. denemede (${(durationMs / 1000).toFixed(1)}s)`, 'SUCCESS');
        return;
      }

      latestErrors = currentErrors;
      await new Promise((r) => setTimeout(r, 400));
    }

    const durationMs = Date.now() - startTime;
    onLog(
      `✗ [VERIFY:FAIL] Beklenen sonuçlar doğrulanamadı (${attemptCount} deneme yapıldı, ${(durationMs / 1000).toFixed(1)}s): ${latestErrors.join('; ')}`,
      'error',
      'VERIFY'
    );
    throw new Error(`Beklenen sonuç doğrulanamadı (${(durationMs / 1000).toFixed(1)}s timeout): ${latestErrors.join('; ')}`);
  }

  /**
   * Lazily captures screenshot from device only when required by visual checks.
   * Throws INFRA_SCREENSHOT_UNAVAILABLE if capturing fails.
   */
  private static async ensureSnapshotScreenshot(
    snapshot: ScreenSnapshot,
    deviceId: string,
    onTiming?: (durationMs: number) => void
  ): Promise<void> {
    if (snapshot.screenshotBase64 || snapshot.screenshotPath) {
      return;
    }
    const t0 = Date.now();
    try {
      const cap = await invoke<{ base64?: string; screenshotBase64?: string; imageBase64?: string }>('capture_screen', {
        deviceId,
      });
      const b64 = cap?.base64 || cap?.screenshotBase64 || cap?.imageBase64;
      if (!b64) {
        throw new Error('Alınan ekran görüntüsü boş veri döndürdü.');
      }
      snapshot.screenshotBase64 = b64;
      if (onTiming) {
        onTiming(Date.now() - t0);
      }
    } catch (err: any) {
      throw new Error(`INFRA_SCREENSHOT_UNAVAILABLE: Altyapı ekran görüntüsü yakalayamadı (${err.message || err})`);
    }
  }

  /**
   * Helper to execute low-level Android action via Tauri IPC and verify response.
   */
  private static async executeAction(
    deviceId: string,
    action: any,
    onLog: (msg: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void
  ): Promise<ActionResult> {
    try {
      const res = await invoke<ActionResult>('execute_action', {
        deviceId,
        action,
      });

      if (res?.adbCommand) {
        onLog(`[ACT:ADB] ${res.adbCommand}`, 'info', 'ACT');

        // Verify coordinate parity for swipe actions
        if (action.fromX !== undefined && action.fromY !== undefined && action.toX !== undefined && action.toY !== undefined) {
          const expectedFragment = `${action.fromX} ${action.fromY} ${action.toX} ${action.toY}`;
          if (!res.adbCommand.includes(expectedFragment)) {
            onLog(
              `[ACT:COORDINATE_MISMATCH] TS İstedi: (${action.fromX}, ${action.fromY}) -> (${action.toX}, ${action.toY}) | ADB Komutu: "${res.adbCommand}"`,
              'warning',
              'ACT'
            );
          }
        }
      }

      if (!res || res.status === 'FAIL') {
        throw new Error(res?.message || 'Eylem ADB sürücüsü tarafından reddedildi.');
      }

      return res;
    } catch (err: any) {
      onLog(`[IPC:ACTION_ERROR] ${err.message || err}`, 'error', 'ACT');
      throw err;
    }
  }

  /**
   * Calculates bounds for bounded scrolling / exploration.
   */
  private static getScrollBounds(containerName: string | undefined, snapshot: ScreenSnapshot): [number, number, number, number] {
    const matched = findMatchingContainer(containerName, snapshot);
    if (matched) return matched.bounds;

    if (snapshot.containers.length > 0) {
      return snapshot.containers[0].bounds;
    }

    const screenW = snapshot.screen.w || 1080;
    const screenH = snapshot.screen.h || 2400;
    return [80, Math.round(screenH * 0.25), screenW - 80, Math.round(screenH * 0.75)];
  }
}
