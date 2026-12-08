import { useState, useEffect } from 'react';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { StudioView } from './pages/StudioView';
import { LiveStudioView } from './pages/LiveStudioView';
import { NewTestView } from './pages/NewTestView';
import { AnalysisResultView } from './pages/AnalysisResultView';
import { ReportView } from './pages/ReportView';
import { SettingsView } from './pages/SettingsView';
import { TestRunsView } from './pages/TestRunsView';
import { TestCasesView } from './pages/TestCasesView';
import { DeviceManagerView } from './pages/DeviceManagerView';
import { DeepLinkTestCenterView } from './pages/DeepLinkTestCenterView';
import { EmulatorLabView } from './pages/EmulatorLabView';
import { MockPageView } from './pages/MockPageView';
import { useDeviceEngine } from './hooks/useDeviceEngine';
import { Box, Loader2 } from 'lucide-react';

import { NormalizedTestPlan, RuntimeCredentials } from './types/excel';
import { TestRunSession, ExecutableTestCaseItem, TargetAppConfig, LinkIsolationMode } from './types/runner';
import { TestRunnerEngine } from './services/testRunnerEngine';
import { E2ERunnerEngine } from './services/e2e/e2eRunnerEngine';
import { DeepLinkRunnerEngine } from './services/deepLinkRunnerEngine';
import { BootstrapEngine } from './services/bootstrapEngine';
import { ensureUniqueCaseIds } from './services/excelService';
import {
  DeepLinkExcelService,
  attachNonEnumerableSecret,
  getRowSecretPassword,
  getRowRawTargetData,
  normalizeMsisdn,
  maskMsisdn,
} from './services/deepLinkExcelService';
import { AuthenticationAdapterRegistry } from './services/auth/authenticationAdapter';
import { SessionPrerequisiteManager } from './services/sessionPrerequisiteManager';
import { SessionStorageManager } from './services/sessionStorageManager';
import { ThemeProvider } from './context/ThemeContext';

export default function App() {
  const [currentView, setCurrentView] = useState<string>('execution');
  const [engineerMode, setEngineerMode] = useState<boolean>(true);
  const [executionEngine, setExecutionEngine] = useState<'E2E' | 'NATIVE'>('E2E');

  // Test Plan & Session Persistence
  const [currentTestPlan, setCurrentTestPlan] = useState<NormalizedTestPlan | null>(() => {
    try {
      const saved = sessionStorage.getItem('ai_test_studio_plan');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const [selectedSuiteNames, setSelectedSuiteNames] = useState<string[]>(() => {
    try {
      const saved = sessionStorage.getItem('ai_test_studio_selected_suites');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [testRunSession, setTestRunSession] = useState<TestRunSession | null>(() => {
    try {
      const saved = sessionStorage.getItem('ai_test_studio_session');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  // Safe session sync helper: persists to disk + quota-safe sessionStorage
  const syncSession = (session: TestRunSession) => {
    setTestRunSession({ ...session });
    SessionStorageManager.saveSession(session).catch((err) => {
      console.warn('[APP] syncSession save warning:', err);
    });
  };

  // Phase J.3.3: Load checkpoint from disk if page reloaded or sessionStorage was evicted
  useEffect(() => {
    SessionStorageManager.loadSession().then((recovered) => {
      if (recovered) {
        setTestRunSession((current) => {
          if (!current) return recovered;
          const currTime = current.endTimeMs || current.startTimeMs || 0;
          const recTime = recovered.endTimeMs || recovered.startTimeMs || 0;
          return recTime > currTime ? recovered : current;
        });
      }
    });
  }, []);

  // Real Android Device Engine Hook
  const engine = useDeviceEngine();

  // Sync selected device with session
  useEffect(() => {
    if (testRunSession && engine.selectedDevice) {
      if (testRunSession.selectedDevice?.id !== engine.selectedDevice.id) {
        const updated = { ...testRunSession, selectedDevice: engine.selectedDevice };
        syncSession(updated);
      }
    }
  }, [engine.selectedDevice]);

  const handleStartAnalysis = (plan?: NormalizedTestPlan, selectedSuites?: string[]) => {
    if (plan) {
      setCurrentTestPlan(plan);
      sessionStorage.setItem('ai_test_studio_plan', JSON.stringify(plan));
    }
    if (selectedSuites) {
      setSelectedSuiteNames(selectedSuites);
      sessionStorage.setItem('ai_test_studio_selected_suites', JSON.stringify(selectedSuites));
    }
    setCurrentView('analysis-result');
  };

  const handleStartExecutionFromPlan = () => {
    if (!currentTestPlan) {
      setCurrentView('execution');
      return;
    }

    const activeSuites = currentTestPlan.suites.filter((s) =>
      selectedSuiteNames.length === 0 || selectedSuiteNames.includes(s.sourceSheet)
    );

    const testCases: ExecutableTestCaseItem[] = [];
    const isDeepLink = currentTestPlan.testType === 'DEEP_LINK' || currentTestPlan.isDeepLinkPlan;

    for (const suite of activeSuites) {
      for (const tc of suite.cases) {
        const canonicalId = `${suite.sourceSheet}#${tc.id}`;
        const matchedCompiled = currentTestPlan.compiledPlan?.cases?.find(
          (c) => c.id === canonicalId || c.id === tc.id || c.id === `TC_${tc.id}`
        );

        if (isDeepLink) {
          const dl = tc.deepLinkDetails;
          const shortUri = tc.appLinkUri || dl?.shortUri || '';
          const directUri = tc.deepLinkUri || dl?.directUri || '';
          const activeUri = directUri || shortUri || tc.steps[0]?.originalActionText?.replace(/^Deep Link:\s*|^App Link:\s*|^Link Tetikle:\s*/, '') || '';
          const uriType = directUri && shortUri ? 'BOTH' : directUri ? 'APP_LINK' : 'SHORT_LINK';
          const segment = tc.segment || dl?.segment || tc.name.match(/\[(.*?)\]/)?.[1] || 'Tümü';
          const notes = tc.expectedDestination || dl?.notes || tc.description || '';
          const requiresLogin = tc.requiresLogin !== undefined
            ? tc.requiresLogin
            : dl
            ? dl.requiresLogin
            : Boolean((tc.precondition || '').includes('Giriş') || (tc.precondition || '').includes('Oturum'));
          const authRequirementAmbiguous = Boolean(tc.authRequirementAmbiguous || dl?.authRequirementAmbiguous);
          const maskedTargetData = dl?.maskedTargetData || maskMsisdn(tc.targetData || '');
          const targetAccount = dl?.targetAccount || tc.targetData?.replace(/\D/g, '') || undefined;
          const secretPwd = tc.targetDataPassword || dl?.targetDataPassword || getRowSecretPassword(tc.sourceSheet || suite.sourceSheet, tc.excelRowNumber);

          const steps = DeepLinkExcelService.createSixStageSteps({
            segment,
            requiresLogin,
            authRequirementAmbiguous,
            maskedMsisdn: maskedTargetData,
            appLinkUri: shortUri,
            deepLinkUri: directUri,
            expectedDestination: notes,
            excelRowNumber: tc.excelRowNumber || 0,
          });

          const hasAnyLink = Boolean(shortUri || directUri);
          const deepLinkMetaObj: NonNullable<ExecutableTestCaseItem['deepLinkMeta']> = {
            shortUri,
            appUri: directUri,
            activeUri,
            uriType,
            segment,
            notes,
            expectedDestination: notes,
            requiresLogin,
            authRequirementAmbiguous,
            maskedTargetData,
            targetAccount,
            hasTargetDataPassword: Boolean(secretPwd || dl?.hasTargetDataPassword),
            appLinkStatus: (dl?.appLinkStatus as any) || (shortUri ? 'NOT_RUN' : 'NOT_APPLICABLE'),
            appLinkDurationMs: dl?.appLinkDurationMs,
            appLinkError: dl?.appLinkError,
            deepLinkStatus: (dl?.deepLinkStatus as any) || (directUri ? 'NOT_RUN' : 'NOT_APPLICABLE'),
            deepLinkDurationMs: dl?.deepLinkDurationMs,
            deepLinkError: dl?.deepLinkError,
            appLinkResult: tc.appLinkResult,
            deepLinkResult: tc.deepLinkResult,
            overallResult: tc.overallResult || (hasAnyLink ? 'NOT_RUN' : 'NOT_APPLICABLE'),
          };
          attachNonEnumerableSecret(deepLinkMetaObj, 'targetDataPassword', secretPwd);

          const execItem: ExecutableTestCaseItem = {
            id: tc.id,
            testCaseId: tc.testCaseId || tc.id,
            name: tc.name,
            suiteId: suite.id,
            suiteName: suite.name,
            precondition: tc.precondition,
            description: notes,
            priority: tc.priority,
            tag: tc.tag,
            targetData: maskedTargetData,
            segment,
            appLinkUri: shortUri,
            deepLinkUri: directUri,
            expectedDestination: notes,
            requiresLogin,
            authRequirementAmbiguous,
            appLinkResult: tc.appLinkResult,
            deepLinkResult: tc.deepLinkResult,
            overallResult: tc.overallResult || (hasAnyLink ? 'NOT_RUN' : 'NOT_APPLICABLE'),
            sourceSheet: tc.sourceSheet || suite.sourceSheet,
            excelRowNumber: tc.excelRowNumber,
            status: authRequirementAmbiguous ? 'AUTH_PREREQUISITE_BLOCKED' : hasAnyLink ? 'PENDING' : 'NOT_APPLICABLE',
            errorMessage: authRequirementAmbiguous
              ? 'Target Data boş ve NON_LOGIN belirtilmemiş (Yapılandırma Gerekli)'
              : hasAnyLink
              ? undefined
              : 'Bağlantı bulunmuyor (N/A)',
            steps,
            testType: 'DEEP_LINK',
            deepLinkMeta: deepLinkMetaObj,
          };
          attachNonEnumerableSecret(execItem, 'targetDataPassword', secretPwd);

          testCases.push(execItem);
        } else {
          testCases.push({
            id: tc.id,
            name: tc.name,
            suiteId: suite.id,
            suiteName: suite.name,
            precondition: tc.precondition,
            description: tc.description,
            priority: tc.priority,
            tag: tc.tag,
            targetData: tc.targetData || matchedCompiled?.targetDataText,
            sourceSheet: tc.sourceSheet || suite.sourceSheet,
            excelRowNumber: tc.excelRowNumber,
            status: 'PENDING',
            dataBinding: suite.dataBinding,
            compiledCase: matchedCompiled,
            steps: tc.steps.map((s, sIdx) => ({
              order: s.order,
              originalActionText: s.originalActionText,
              originalExpectedResult: s.originalExpectedResult,
              targetData: s.targetData || (tc.steps.length === 1 ? (tc.targetData || matchedCompiled?.targetDataText) : undefined),
              excelRow: s.excelRowNumber || (tc.excelRowNumber ? (tc.excelRowNumber + sIdx) : undefined),
              excelRowNumber: s.excelRowNumber || (tc.excelRowNumber ? (tc.excelRowNumber + sIdx) : undefined),
              status: 'PENDING',
            })),
          });
        }
      }
    }

    // Ensure all executable test cases receive deterministic unique internal IDs
    ensureUniqueCaseIds(testCases);

    const savedPkg = typeof window !== 'undefined' ? localStorage.getItem('ai_mobile_selected_package') : null;
    const defaultPkg = savedPkg || (isDeepLink ? 'com.example.demoshop' : '');
    const defaultTargetApp: TargetAppConfig = {
      appName: defaultPkg === 'com.example.demoshop' ? 'DemoShop' : (defaultPkg || 'App Under Test'),
      packageName: defaultPkg,
      platform: 'ANDROID',
    };

    const session: TestRunSession = {
      runId: `RUN-${Date.now()}`,
      fileName: currentTestPlan.fileName,
      originalWorkbookPath: currentTestPlan.originalWorkbookPath,
      targetApp: defaultTargetApp,
      selectedDevice: engine.selectedDevice,
      suites: activeSuites,
      testCases,
      compiledPlan: currentTestPlan.compiledPlan,
      runtimeCredentials: testRunSession?.runtimeCredentials || (currentTestPlan as any)?.runtimeCredentials,
      authConfig: currentTestPlan.authConfig || testRunSession?.authConfig,
      currentSuiteIndex: 0,
      currentCaseIndex: 0,
      currentStepIndex: 0,
      status: 'IDLE',
      bootstrapState: {
        isActive: false,
        status: 'IDLE',
        steps: [
          { id: 'DEVICE_CHECK', label: 'Cihaz Durumu Doğrulama', status: 'PENDING' },
          { id: 'APP_CHECK', label: 'Hedef Uygulama Kontrolü', status: 'PENDING' },
          { id: 'APP_LAUNCH', label: 'Uygulama Başlatma (Clean Launch)', status: 'PENDING' },
          { id: 'SESSION_CHECK', label: 'Oturum Tespiti (Session Detection)', status: 'PENDING' },
          { id: 'LOGIN_IF_REQUIRED', label: 'Oturum Açma (Login / Auth)', status: 'PENDING' },
          { id: 'READY_STATE_VERIFY', label: 'Başlangıç Durumu Doğrulama (Ready State)', status: 'PENDING' },
        ],
      },
      stats: {
        total: testCases.length,
        pending: testCases.length,
        running: 0,
        passed: 0,
        failed: 0,
        blocked: 0,
        skipped: 0,
      },
    };

    syncSession(session);

    engine.addLog(
      `[RUNNER] Test Run Session oluşturuldu: ${activeSuites.map((s) => s.name).join(', ')} (${testCases.length} Test Case, PENDING, Hedef: ${defaultTargetApp.packageName || 'Seçilmedi'})`,
      'info',
      'TEST_RUNNER'
    );

    setCurrentView('execution');
  };

  const handleStartTestExecution = async (resumeFromPending: boolean = false, selectedIndices?: number[]) => {
    if (!testRunSession) return;

    // Check if this is a Deep Link test run
    const isDeepLinkSession = testRunSession.testCases.some(
      (tc) => tc.testType === 'DEEP_LINK' || Boolean((tc as any).deepLinkMeta)
    );

    if (isDeepLinkSession) {
      if (DeepLinkRunnerEngine.isExecutionActive() || TestRunnerEngine.isExecutionActive() || E2ERunnerEngine.isExecutionActive()) {
        engine.addLog('[RUN_START_REJECTED] Test koşumu zaten çalışıyor.', 'warning', 'TEST_RUNNER');
        return;
      }

      const devId = engine.selectedDevice?.id;
      if (!devId) {
        engine.addLog('[RUNNER] Cihaz seçilmedi. Lütfen aktif bir cihaz seçin.', 'error', 'TEST_RUNNER');
        return;
      }

      await DeepLinkRunnerEngine.executeSession(
        testRunSession,
        devId,
        {
          onSessionUpdate: (updated) => {
            syncSession(updated);
          },
          onLog: (msg, type, action) => engine.addLog(msg, type, action),
        },
        resumeFromPending,
        selectedIndices
      );
      return;
    }

    if (executionEngine === 'E2E') {
      if (E2ERunnerEngine.isExecutionActive()) {
        engine.addLog('[RUN_START_REJECTED] Test koşumu zaten çalışıyor.', 'warning', 'TEST_RUNNER');
        return;
      }
      engine.addLog(
        `[RUNNER] TesterArmy e2e Test Koşumu başlatılıyor: ${testRunSession.suites.map((s) => s.name).join(', ')} (${testRunSession.testCases.length} Test Case)`,
        'info',
        'TEST_RUNNER'
      );
      await E2ERunnerEngine.executeSession(testRunSession, {
        onSessionUpdate: (updated) => {
          syncSession(updated);
        },
        onLog: (msg, type, action) => engine.addLog(msg, type, action),
      });
      return;
    }

    if (TestRunnerEngine.isExecutionActive()) {
      engine.addLog('[RUN_START_REJECTED] Test koşumu zaten çalışıyor.', 'warning', 'TEST_RUNNER');
      return;
    }
    const uncompiledCount = testRunSession.testCases.filter((tc) => !tc.compiledCase).length;
    if (uncompiledCount > 0) {
      engine.addLog(`[RUN_START_REJECTED] ${uncompiledCount} case derlenmedi, önce derleyin.`, 'error', 'TEST_RUNNER');
      return;
    }
    engine.addLog(
      `[RUNNER] Test Koşumu başlatılıyor: ${testRunSession.suites.map((s) => s.name).join(', ')} (${testRunSession.testCases.length} Test Case)`,
      'info',
      'TEST_RUNNER'
    );

    await TestRunnerEngine.executeFullRun(testRunSession, {
      onSessionUpdate: (updated) => {
        syncSession(updated);
      },
      onLog: (msg, type, action) => engine.addLog(msg, type, action),
    });
  };

  const handleRunSingleCase = async (index: number, linkMode: 'APP_LINK' | 'DEEP_LINK' | 'BOTH' | 'AUTO' = 'AUTO') => {
    if (!testRunSession) return;

    const targetCase = testRunSession.testCases[index];
    if (targetCase?.testType === 'DEEP_LINK' || Boolean((targetCase as any)?.deepLinkMeta)) {
      const devId = engine.selectedDevice?.id;
      if (!devId) {
        engine.addLog('[RUNNER] Cihaz seçilmedi.', 'error', 'DEEP_LINK');
        return;
      }
      const effectiveMode = linkMode === 'AUTO' ? 'BOTH' : linkMode;
      engine.addLog(`[RUNNER] Tekil Link Koşumu [${effectiveMode}]: [${targetCase.id}] "${targetCase.name}"`, 'info', 'DEEP_LINK');

      let updated: ExecutableTestCaseItem;
      const isolationMode = testRunSession.linkIsolationMode || 'PRESERVE_SESSION';
      if (effectiveMode === 'BOTH') {
        updated = await SessionPrerequisiteManager.executeBothLinks(
          targetCase,
          devId,
          testRunSession.targetApp,
          testRunSession.runtimeCredentials,
          testRunSession.authConfig,
          {
            onLog: (msg, type, action) => engine.addLog(msg, type, action),
            onCaseUpdate: (c) => {
              testRunSession.testCases[index] = c;
              DeepLinkRunnerEngine.recalculateStats(testRunSession);
              setTestRunSession({ ...testRunSession });
            },
            onTrace: (t) => {
              testRunSession.activeLiveTrace = [...(testRunSession.activeLiveTrace || []).slice(-49), t];
              setTestRunSession({ ...testRunSession });
            },
          },
          isolationMode
        );
      } else {
        const targetType = effectiveMode === 'APP_LINK' || effectiveMode === 'DEEP_LINK' ? effectiveMode : 'AUTO';
        updated = await SessionPrerequisiteManager.executeDeepLinkCase(
          targetCase,
          devId,
          testRunSession.targetApp,
          testRunSession.runtimeCredentials,
          testRunSession.authConfig,
          {
            onLog: (msg, type, action) => engine.addLog(msg, type, action),
            onCaseUpdate: (c) => {
              testRunSession.testCases[index] = c;
              DeepLinkRunnerEngine.recalculateStats(testRunSession);
              setTestRunSession({ ...testRunSession });
            },
            onTrace: (t) => {
              testRunSession.activeLiveTrace = [...(testRunSession.activeLiveTrace || []).slice(-49), t];
              setTestRunSession({ ...testRunSession });
            },
          },
          targetType,
          isolationMode
        );
      }

      testRunSession.testCases[index] = updated;
      DeepLinkRunnerEngine.recalculateStats(testRunSession);
      syncSession(testRunSession);
      return;
    }

    if (executionEngine === 'E2E') {
      if (E2ERunnerEngine.isExecutionActive()) {
        engine.addLog('[RUN_START_REJECTED] Test koşumu zaten çalışıyor.', 'warning', 'TEST_RUNNER');
        return;
      }
      const targetCase = testRunSession.testCases[index];
      engine.addLog(
        `[RUNNER] TesterArmy e2e Tekil Senaryo başlatılıyor: [${targetCase?.id || index}] "${targetCase?.name || ''}"`,
        'info',
        'TEST_RUNNER'
      );
      await E2ERunnerEngine.executeSession(
        testRunSession,
        {
          onSessionUpdate: (updated) => {
            syncSession(updated);
          },
          onLog: (msg, type, action) => engine.addLog(msg, type, action),
        },
        index
      );
      return;
    }

    if (TestRunnerEngine.isExecutionActive()) {
      engine.addLog('[RUN_START_REJECTED] Test koşumu zaten çalışıyor.', 'warning', 'TEST_RUNNER');
      return;
    }
    await TestRunnerEngine.executeSingleCase(testRunSession, index, {
      onSessionUpdate: (updated) => {
        syncSession(updated);
      },
      onLog: (msg, type, action) => engine.addLog(msg, type, action),
    });
  };

  const handleContinueAfterManualAuth = async () => {
    if (!testRunSession || !testRunSession.selectedDevice) return;
    const deviceId = testRunSession.selectedDevice.id;
    engine.addLog('[SAFETY:AUTH] Kullanıcı auth tamamlandı bildirdi. Fiziksel cihaz ekranı doğrulanıyor...', 'info', 'BOOTSTRAP');

    // Cihaz ekranını doğrudan analiz et (False PASS önleme)
    const verifyRes = await BootstrapEngine.verifyAfterManualAuth(deviceId, (msg, type, action) =>
      engine.addLog(msg, type as any, action)
    );

    if (!verifyRes.isAuthenticated) {
      engine.addLog(`[SAFETY:BLOCKED] ${verifyRes.reason}`, 'warning', 'AUTH');
      return;
    }

    const updatedSteps = testRunSession.bootstrapState.steps.map((s) =>
      s.id === 'LOGIN_IF_REQUIRED'
        ? { ...s, status: 'SUCCESS' as const, message: 'Oturum fiziksel ekranda başarıyla doğrulandı.' }
        : s
    );

    testRunSession.bootstrapState = {
      ...testRunSession.bootstrapState,
      status: 'COMPLETED',
      sessionDetected: 'AUTHENTICATED',
      steps: updatedSteps,
    };
    testRunSession.status = 'IDLE';

    syncSession(testRunSession);
    engine.addLog('[BOOTSTRAP] Oturum ve ana ekran onaylandı. Test koşumu başlatılıyor...', 'success', 'BOOTSTRAP');

    // İlk senaryoyu çalıştır
    await handleStartTestExecution();
  };

  const handleUpdateRuntimeCredentials = (creds: RuntimeCredentials) => {
    if (!testRunSession) return;
    const updated = {
      ...testRunSession,
      runtimeCredentials: creds,
    };
    syncSession(updated);
    const maskedPhone = creds.msisdn ? `${creds.msisdn.slice(0, 2)}******${creds.msisdn.slice(-2)}` : 'N/A';
    engine.addLog(`[CONFIG] Koşum kimlik bilgileri güncellendi (MSISDN: ${maskedPhone}, PIN: ${creds.pin ? '******' : 'N/A'})`, 'info', 'CONFIG');
  };

  const handleUpdateTargetApp = (targetApp: TargetAppConfig) => {
    if (!testRunSession) return;
    try {
      if (targetApp.packageName) {
        localStorage.setItem('ai_mobile_selected_package', targetApp.packageName);
      }
    } catch {}
    const updated = { ...testRunSession, targetApp };
    syncSession(updated);
    engine.addLog(`[RUNNER] Hedef uygulama güncellendi: ${targetApp.packageName}`, 'info', 'CONFIG');
  };

  const handleUpdateIsolationMode = (mode: LinkIsolationMode) => {
    if (!testRunSession) return;
    const updated = { ...testRunSession, linkIsolationMode: mode };
    syncSession(updated);
    engine.addLog(
      `[RUNNER] Bağlantı İzolasyon Modu: ${mode === 'PRESERVE_SESSION' ? 'Oturumu Koru (Arka Plan)' : 'Soğuk Başlatma (Force-Stop)'}`,
      'info',
      'CONFIG'
    );
  };

  const handleRunLoginOnly = async () => {
    if (!testRunSession) return;
    const devId = engine.selectedDevice?.id;
    if (!devId) {
      engine.addLog('[LOGIN_TEST] Cihaz seçilmedi. Lütfen aktif bir cihaz seçin.', 'error', 'LOGIN');
      return;
    }
    const targetCase =
      testRunSession.testCases.find((tc) => {
        const rowMsisdn =
          getRowRawTargetData(tc.id, tc.testCaseId, tc.excelRowNumber, `${tc.sourceSheet}#${tc.excelRowNumber}`) ||
          tc.targetData;
        return Boolean(rowMsisdn && rowMsisdn.trim());
      }) || testRunSession.testCases[0];

    const rawMsisdn = targetCase
      ? getRowRawTargetData(
          targetCase.id,
          targetCase.testCaseId,
          targetCase.excelRowNumber,
          `${targetCase.sourceSheet}#${targetCase.excelRowNumber}`
        ) || targetCase.targetData
      : '';
    const cleanMsisdn = normalizeMsisdn(rawMsisdn || testRunSession.runtimeCredentials?.msisdn || '');
    const masked = maskMsisdn(cleanMsisdn);

    const secretPassword = targetCase
      ? getRowSecretPassword(
          targetCase.id,
          targetCase.testCaseId,
          targetCase.excelRowNumber,
          `${targetCase.sourceSheet}#${targetCase.excelRowNumber}`
        ) ||
        (targetCase as any).targetDataPassword ||
        testRunSession.authConfig?.otp ||
        testRunSession.authConfig?.password ||
        testRunSession.runtimeCredentials?.otp ||
        testRunSession.runtimeCredentials?.password ||
        '123456'
      : '123456';

    engine.addLog(`[LOGIN_TEST] Sadece Login Testi başlatılıyor (${masked})...`, 'info', 'LOGIN');

    const adapter = AuthenticationAdapterRegistry.getAdapterForPackage(
      testRunSession.targetApp.packageName || 'com.example.demoshop'
    );

    try {
      const result = await (adapter as any).runIsolatedLoginTest(
        devId,
        testRunSession.targetApp,
        {
          msisdn: cleanMsisdn,
          maskedMsisdn: masked,
          otpOrPassword: secretPassword,
        },
        {
          onLog: (msg: string, type?: any, action?: string) => engine.addLog(msg, type, action),
          onTrace: (t: any) => {
            testRunSession.activeLiveTrace = [...(testRunSession.activeLiveTrace || []).slice(-39), t];
            syncSession({ ...testRunSession });
          },
        }
      );

      if (result.success) {
        engine.addLog(
          `[LOGIN_TEST] Login testi başarılı! Aktif hesap: ${result.activeMsisdn}. Deliller: ${result.debugDir}`,
          'success',
          'LOGIN'
        );
      } else {
        engine.addLog(
          `[LOGIN_TEST] Login testi başarısız: ${result.message}. Deliller: ${result.debugDir}`,
          'error',
          'LOGIN'
        );
      }
    } catch (e: any) {
      engine.addLog(`[LOGIN_TEST] Hata: ${e?.message || e}`, 'error', 'LOGIN');
    }
  };

  const handlePauseTestExecution = () => {
    if (!testRunSession) return;
    engine.addLog('[RUNNER] Test Koşumu duraklatılıyor...', 'warning', 'TEST_RUNNER');
    if (DeepLinkRunnerEngine.isExecutionActive()) {
      DeepLinkRunnerEngine.pauseExecution();
    }
  };

  const handleResumeTestExecution = () => {
    if (!testRunSession) return;
    engine.addLog('[RUNNER] Test Koşumuna devam ediliyor...', 'info', 'TEST_RUNNER');
    if (DeepLinkRunnerEngine.isExecutionActive()) {
      DeepLinkRunnerEngine.resumeExecution();
    }
  };

  const handleFinishTestExecution = () => {
    if (!testRunSession) return;
    engine.addLog('[RUNNER] Test Koşumu kullanıcı isteğiyle bitiriliyor...', 'info', 'TEST_RUNNER');
    if (DeepLinkRunnerEngine.isExecutionActive()) {
      DeepLinkRunnerEngine.finishExecution();
    }
  };

  const handleStopTestExecution = () => {
    if (!testRunSession) return;
    engine.addLog('[STOP_REQUESTED] Test koşumu durduruluyor...', 'warning', 'TEST_RUNNER');
    const updated = { ...testRunSession, status: 'STOPPING' as const };
    syncSession(updated);
    if (DeepLinkRunnerEngine.isExecutionActive()) {
      DeepLinkRunnerEngine.stopExecution();
    } else if (executionEngine === 'E2E') {
      E2ERunnerEngine.stopExecution();
    } else {
      TestRunnerEngine.stopExecution();
    }
  };

  const handleSelectTestCase = (index: number) => {
    if (!testRunSession || !testRunSession.testCases[index]) return;
    const tc = testRunSession.testCases[index];
    engine.addLog(
      `[RUNNER] Senaryo seçildi: [${tc.id}] ${tc.name} (${tc.steps.length} Adım, Durum: ${tc.status})`,
      'info',
      'TEST_RUNNER'
    );
  };

  return (
    <ThemeProvider>
      <div className="flex h-screen w-screen dark:bg-[#0b0c10] bg-slate-50 dark:text-[#c5c6c7] text-slate-800 font-sans overflow-hidden select-none transition-colors">
        {/* Sidebar Navigation */}
        <Sidebar
          currentView={currentView}
          onViewChange={(v) => setCurrentView(v)}
          selectedDevice={engine.selectedDevice}
          adbStatus={engine.adbStatus}
          devicesCount={engine.devices.length}
          onRefreshDevices={engine.refreshDevices}
          isLoadingDevices={engine.isLoadingDevices}
        />

        {/* Main Workspace Area */}
        <div className="flex-1 flex flex-col h-screen overflow-hidden relative">
          {/* Top Header */}
          <Header
            selectedDevice={engine.selectedDevice}
            adbStatus={engine.adbStatus}
            isRecording={engine.isRecording}
            recordingSeconds={engine.recordingSeconds}
            onRefreshDevices={engine.refreshDevices}
            isLoadingDevices={engine.isLoadingDevices}
            onNewTest={() => setCurrentView('new-test')}
            currentView={currentView}
          />

          {/* Dynamic Main View */}
          <div className="flex-1 overflow-hidden relative dark:bg-[#0b0c10] bg-slate-50 transition-colors">
          {/* 1. Live Device Studio (Kept mounted to preserve live stream & state across navigation) */}
          <div className={`h-full w-full ${currentView === 'execution' ? 'block' : 'hidden'}`}>
            <LiveStudioView
              devices={engine.devices}
              selectedDevice={engine.selectedDevice}
              adbStatus={engine.adbStatus}
              isLoadingDevices={engine.isLoadingDevices}
              streamInfo={engine.streamInfo}
              streamStatus={engine.streamStatus}
              measuredFps={engine.measuredFps}
              screenImage={engine.screenImage}
              isCapturing={engine.isCapturing}
              isRecording={engine.isRecording}
              recordingSeconds={engine.recordingSeconds}
              lastScreenshotPath={engine.lastScreenshotPath}
              lastVideoPath={engine.lastVideoPath}
              logs={engine.logs}
              isPerformingAction={engine.isPerformingAction}
              engineerMode={engineerMode}
              testRunSession={testRunSession}
              onStartTestExecution={handleStartTestExecution}
              onPauseTestExecution={handlePauseTestExecution}
              onResumeTestExecution={handleResumeTestExecution}
              onFinishTestExecution={handleFinishTestExecution}
              onStopTestExecution={handleStopTestExecution}
              onSelectTestCase={handleSelectTestCase}
              onRunSingleCase={handleRunSingleCase}
              onContinueAfterManualAuth={handleContinueAfterManualAuth}
              onUpdateTargetApp={handleUpdateTargetApp}
              onUpdateRuntimeCredentials={handleUpdateRuntimeCredentials}
              onUpdateIsolationMode={handleUpdateIsolationMode}
              onRunLoginOnly={handleRunLoginOnly}
              executionEngine={executionEngine}
              onSelectExecutionEngine={setExecutionEngine}
              screenModel={engine.screenModel}
              isInspecting={engine.isInspecting}
              selectedElement={engine.selectedElement}
              hoveredElement={engine.hoveredElement}
              showOverlay={engine.showOverlay}
              searchResult={engine.searchResult}
              lastActionResult={engine.lastActionResult}
              actionHistory={engine.actionHistory}
              isExecutingAction={engine.isExecutingAction}
              onExecuteAction={engine.executeAction}
              onParseAndExecuteTurkish={engine.parseAndExecuteTurkish}
              onClearActionHistory={engine.clearActionHistory}
              onRefreshDevices={engine.refreshDevices}
              onSelectDevice={engine.selectDevice}
              onTap={engine.tap}
              onSwipe={engine.swipe}
              onSwipeDirection={engine.swipeDirection}
              onInputText={engine.inputText}
              onBack={engine.back}
              onHome={engine.home}
              onTakeScreenshot={engine.takeScreenshot}
              onToggleRecording={engine.toggleRecording}
              onOpenEvidenceFolder={engine.openEvidenceFolder}
              onClearLogs={engine.clearLogs}
              onToggleEngineerMode={() => setEngineerMode(!engineerMode)}
              onFpsUpdate={engine.handleFpsUpdate}
              onStatusChange={engine.handleStatusChange}
              onAddLog={engine.addLog}
              onInspectScreen={engine.inspectScreen}
              onToggleOverlay={() => engine.setShowOverlay(!engine.showOverlay)}
              onSelectElement={engine.setSelectedElement}
              onHoverElement={engine.setHoveredElement}
              onSearchElement={engine.findElement}
              onTapElement={engine.tapElement}
            />
          </div>

          {/* 2. Studio Dashboard */}
          {currentView === 'studio' && (
            <div className="h-full overflow-y-auto">
              <StudioView
                onNewTest={() => setCurrentView('new-test')}
                onOpenLiveStudio={() => setCurrentView('execution')}
                onOpenRuns={() => setCurrentView('runs')}
                onOpenCases={() => setCurrentView('cases')}
                selectedDevice={engine.selectedDevice}
                devices={engine.devices}
                adbStatus={engine.adbStatus}
                currentTestPlan={currentTestPlan}
              />
            </div>
          )}

          {/* 3. New Test Configuration */}
          {currentView === 'new-test' && (
            <div className="h-full overflow-y-auto">
              <NewTestView
                onBack={() => setCurrentView('studio')}
                onStartAnalysis={handleStartAnalysis}
                devices={engine.devices}
                selectedDevice={engine.selectedDevice}
                onSelectDevice={engine.selectDevice}
              />
            </div>
          )}

          {/* 4. Analysis Loading */}
          {currentView === 'analysis-loading' && (
            <div className="flex flex-col items-center justify-center h-full animate-fade-in text-center p-8 select-none">
              <Loader2 size={48} className="text-[#66fcf1] animate-spin mb-4" />
              <h2 className="text-2xl font-bold text-white mb-2">Build analiz ediliyor...</h2>
              <p className="text-[#8a95a5] text-xs max-w-sm">
                Developer notları ve APK yapısı taranarak etki analiz haritası çıkarılıyor.
              </p>
            </div>
          )}

          {/* 5. Analysis Result / AI Test Plan Preview */}
          {currentView === 'analysis-result' && (
            <div className="h-full overflow-y-auto">
              <AnalysisResultView
                plan={currentTestPlan}
                selectedSuiteNames={selectedSuiteNames}
                onStartExecution={handleStartExecutionFromPlan}
                onEditPlan={() => setCurrentView('new-test')}
              />
            </div>
          )}

          {/* 6. Regression Report */}
          {currentView === 'report' && (
            <div className="h-full overflow-y-auto">
              <ReportView
                onBackToStudio={() => setCurrentView('studio')}
                onOpenEvidenceFolder={engine.openEvidenceFolder}
              />
            </div>
          )}

          {/* Other Pages */}
          {currentView === 'builds' && (
            <MockPageView
              title="Build Geçmişi (Builds)"
              icon={Box}
              desc="Geçmiş APK/IPA sürümlerini inceleyin, UI element ve regresyon değişimlerini takip edin."
            />
          )}

          {currentView === 'runs' && (
            <div className="h-full overflow-y-auto">
              <TestRunsView onOpenLiveStudio={() => setCurrentView('execution')} />
            </div>
          )}

          {currentView === 'cases' && (
            <div className="h-full overflow-y-auto">
              <TestCasesView
                currentTestPlan={currentTestPlan}
                testRunSession={testRunSession}
                onNewTest={() => setCurrentView('new-test')}
                onOpenLiveStudio={() => setCurrentView('execution')}
              />
            </div>
          )}

          {currentView === 'reports' && (
            <div className="h-full overflow-y-auto">
              <ReportView
                onBackToStudio={() => setCurrentView('studio')}
                onOpenEvidenceFolder={engine.openEvidenceFolder}
              />
            </div>
          )}

          {currentView === 'links' && (
            <div className="h-full overflow-y-auto">
              <DeepLinkTestCenterView
                devices={engine.devices}
                selectedDevice={engine.selectedDevice}
                onSelectDevice={engine.selectDevice}
                onOpenEvidenceFolder={engine.openEvidenceFolder}
              />
            </div>
          )}

          {currentView === 'emulator' && (
            <div className="h-full overflow-y-auto">
              <EmulatorLabView
                devices={engine.devices}
                selectedDevice={engine.selectedDevice}
                onSelectDevice={engine.selectDevice}
                onOpenLiveStudio={() => setCurrentView('execution')}
                onOpenLinkTest={() => setCurrentView('links')}
                onRefreshDevices={engine.refreshDevices}
              />
            </div>
          )}

          {currentView === 'devices' && (
            <div className="h-full overflow-y-auto">
              <DeviceManagerView
                devices={engine.devices}
                selectedDevice={engine.selectedDevice}
                adbStatus={engine.adbStatus}
                isLoadingDevices={engine.isLoadingDevices}
                onRefreshDevices={engine.refreshDevices}
                onSelectDevice={engine.selectDevice}
                onOpenLiveStudio={() => setCurrentView('execution')}
                onTakeScreenshot={engine.takeScreenshot}
              />
            </div>
          )}

          {currentView === 'settings' && (
            <div className="h-full overflow-y-auto">
              <SettingsView onBackToStudio={() => setCurrentView('execution')} />
            </div>
          )}
        </div>
      </div>
    </div>
  </ThemeProvider>
);
}
