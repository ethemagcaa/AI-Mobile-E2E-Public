import React, { useState, useEffect, useRef } from 'react';
import {
  Play,
  Pause,
  Square,
  ChevronDown,
  ChevronRight,
  Clock,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Database,
  Layers,
  Sparkles,
  Sliders,
  Smartphone,
  ShieldAlert,
  Loader2,
  PlayCircle,
  Activity,
  Terminal,
  ListTree,
  Bot,
  Zap,
  GripHorizontal,
  FolderOpen,
  Download,
  Video,
  Camera,
  FileSpreadsheet,
  X,
  Search,
  Globe,
  AlertTriangle,
  Lock,
  KeyRound,
  ExternalLink,
  Link2,
  CheckSquare,
} from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import {
  TestRunSession,
  CaseExecutionStatus,
  TargetAppConfig,
  BootstrapStep,
  ExecutableTestCaseItem,
  LinkIsolationMode,
} from '../types/runner';
import { InstalledApp } from '../types/device';
import { RuntimeCredentials } from '../types/excel';
import { AppService } from '../services/appService';
import {
  DEFAULT_GEMINI_MODEL,
  GeminiHealthResult,
  GeminiModelInfo,
  fetchAvailableGeminiModels,
  getCachedAvailableGeminiModels,
  getGeminiModel,
  isGeminiConfigured,
  setGeminiModelAsync,
  subscribeGeminiModelChange,
  testGeminiConnection,
} from '../config/aiConfig';
import { GeminiProvider } from '../services/agent/geminiProvider';
import { computeCaseReadiness } from '../engine/compiler/planLinter';
import { DeepLinkRunnerEngine } from '../services/deepLinkRunnerEngine';

interface TestRunnerPanelProps {
  session: TestRunSession;
  onStartExecution?: (resumeFromPending?: boolean, selectedIndices?: number[]) => void;
  onPauseExecution?: () => void;
  onResumeExecution?: () => void;
  onFinishExecution?: () => void;
  onStopExecution?: () => void;
  onSelectCase?: (index: number) => void;
  onRunSingleCase?: (index: number, mode?: 'APP_LINK' | 'DEEP_LINK' | 'BOTH' | 'AUTO') => void;
  onContinueAfterManualAuth?: () => void;
  onUpdateTargetApp?: (targetApp: TargetAppConfig) => void;
  onUpdateRuntimeCredentials?: (creds: RuntimeCredentials) => void;
  onUpdateIsolationMode?: (mode: LinkIsolationMode) => void;
  onSwitchToEngineerMode?: () => void;
  executionEngine?: 'E2E' | 'NATIVE';
  onSelectExecutionEngine?: (engine: 'E2E' | 'NATIVE') => void;
  onRunLoginOnly?: () => void;
}

export function formatDurationHms(ms?: number | null): string {
  if (!ms || ms <= 0) return '00:00:00';
  const totSec = Math.floor(ms / 1000);
  const h = Math.floor(totSec / 3600);
  const m = Math.floor((totSec % 3600) / 60);
  const s = totSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const TestRunnerPanel: React.FC<TestRunnerPanelProps> = ({
  session,
  onStartExecution,
  onPauseExecution,
  onResumeExecution,
  onFinishExecution,
  onStopExecution,
  onSelectCase,
  onRunSingleCase,
  onContinueAfterManualAuth,
  onUpdateTargetApp,
  onUpdateRuntimeCredentials: _onUpdateRuntimeCredentials,
  onUpdateIsolationMode,
  onSwitchToEngineerMode,
  executionEngine = 'E2E',
  onSelectExecutionEngine,
  onRunLoginOnly,
}) => {
  const [expandedCaseIds, setExpandedCaseIds] = useState<Record<string, boolean>>({});
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(
    session.testCases[0]?.id || null
  );
  const [showAppSelector, setShowAppSelector] = useState(false);
  const [appSearchQuery, setAppSearchQuery] = useState('');
  const [installedApps, setInstalledApps] = useState<InstalledApp[]>([]);
  const [isLoadingApps, setIsLoadingApps] = useState(false);
  const [activeTab, setActiveTab] = useState<'scenarios' | 'trace' | 'evidence'>('scenarios');
  const [isAdvancedOpen, setIsAdvancedOpen] = useState(false);
  const [isExportingExcel, setIsExportingExcel] = useState(false);
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  // User tab ownership (PART 2): Keep active tab until user explicitly changes it
  const userSelectedTabRef = useRef(false);
  const prevStatusRef = useRef(session.status);

  // Live trace smart auto-scroll (PART 2)
  const traceContainerRef = useRef<HTMLDivElement>(null);
  const isUserScrolledUpRef = useRef(false);

  // Live Monotonic Run Duration Counter (PART 1)
  const [liveElapsedMs, setLiveElapsedMs] = useState<number>(() => {
    if (session.durationMs) return session.durationMs;
    if (session.startTimeMs && (session.status === 'RUNNING' || session.status === 'BOOTSTRAPPING')) {
      return Math.max(0, Date.now() - session.startTimeMs);
    }
    return 0;
  });

  // Vertical split resizer state
  const DEFAULT_TOP_HEIGHT = 280;
  const MIN_TOP_HEIGHT = 140;
  const MIN_BOTTOM_HEIGHT = 160;

  const [topHeight, setTopHeight] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('ai_mobile_runner_top_height');
      if (saved) {
        const parsed = parseInt(saved, 10);
        if (!isNaN(parsed) && parsed >= MIN_TOP_HEIGHT) return parsed;
      }
    } catch {}
    return DEFAULT_TOP_HEIGHT;
  });

  const [isResizingSplit, setIsResizingSplit] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement>(null);

  const handleSplitMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizingSplit(true);
  };

  const handleResetTopHeight = () => {
    setTopHeight(DEFAULT_TOP_HEIGHT);
    try {
      localStorage.setItem('ai_mobile_runner_top_height', String(DEFAULT_TOP_HEIGHT));
    } catch {}
  };

  // Adım 1.1: Multi-case selection state for selective execution (e.g. DL_1-DL_5)
  const [selectedCaseIndices, setSelectedCaseIndices] = useState<Set<number>>(new Set());

  const toggleCaseSelection = (index: number, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSelectedCaseIndices((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const handleSelectTop5 = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const top5 = new Set<number>();
    for (let i = 0; i < Math.min(5, session.testCases.length); i++) {
      top5.add(i);
    }
    setSelectedCaseIndices(top5);
  };

  const handleSelectAll = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (selectedCaseIndices.size === session.testCases.length) {
      setSelectedCaseIndices(new Set());
    } else {
      setSelectedCaseIndices(new Set(session.testCases.map((_, i) => i)));
    }
  };

  const handleClearSelection = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSelectedCaseIndices(new Set());
  };

  useEffect(() => {
    if (!isResizingSplit) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (!splitContainerRef.current) return;
      const containerRect = splitContainerRef.current.getBoundingClientRect();
      const newHeight = e.clientY - containerRect.top;
      const maxAllowed = containerRect.height - MIN_BOTTOM_HEIGHT;
      const clamped = Math.max(MIN_TOP_HEIGHT, Math.min(newHeight, maxAllowed));
      setTopHeight(clamped);
    };

    const handleMouseUp = () => {
      setIsResizingSplit(false);
      setTopHeight((current) => {
        try {
          localStorage.setItem('ai_mobile_runner_top_height', String(current));
        } catch {}
        return current;
      });
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizingSplit]);

  // Load installed apps when device changes or on mount
  useEffect(() => {
    if (session.selectedDevice) {
      setIsLoadingApps(true);
      AppService.listInstalledApps(session.selectedDevice.id, true)
        .then((apps) => {
          setInstalledApps(apps);
          const savedPkg = typeof window !== 'undefined' ? localStorage.getItem('ai_mobile_selected_package') : null;
          const currentPkg = session.targetApp.packageName;
          const isCurrentInstalled = currentPkg ? apps.some((a) => a.packageName === currentPkg) : false;

          if ((!currentPkg || !isCurrentInstalled) && apps.length > 0) {
            const matchSaved = savedPkg ? apps.find((a) => a.packageName === savedPkg) : undefined;
            const chosen = matchSaved || apps[0];
            if (chosen && onUpdateTargetApp) {
              try {
                localStorage.setItem('ai_mobile_selected_package', chosen.packageName);
              } catch {}
              onUpdateTargetApp({
                ...session.targetApp,
                packageName: chosen.packageName,
                displayName: chosen.displayName || chosen.packageName,
              });
            }
          }
        })
        .catch((e) => console.error('Uygulama listesi alınamadı:', e))
        .finally(() => setIsLoadingApps(false));
    }
  }, [session.selectedDevice?.id]);

  // Gemini health & dynamic runtime provider state
  const [geminiHealth, setGeminiHealth] = useState<GeminiHealthResult | null>(null);
  const [isTestingGemini, setIsTestingGemini] = useState<boolean>(false);
  const [liveBadgeText, setLiveBadgeText] = useState<string | null>(null);
  const [activeModelName, setActiveModelName] = useState<string>(getGeminiModel());
  const [availableModels, setAvailableModels] = useState<GeminiModelInfo[]>(
    getCachedAvailableGeminiModels()
  );

  useEffect(() => {
    let isMounted = true;
    setIsTestingGemini(true);
    testGeminiConnection().then((res) => {
      if (isMounted) {
        setGeminiHealth(res);
        setIsTestingGemini(false);
        setActiveModelName(res.activeModel || getGeminiModel());
      }
    });

    if (isGeminiConfigured()) {
      fetchAvailableGeminiModels(false)
        .then((list) => {
          if (isMounted && list.models.length > 0) {
            setAvailableModels(list.models);
          }
        })
        .catch(() => {});
    }

    const unsubscribeModel = subscribeGeminiModelChange((model, models) => {
      if (isMounted) {
        setActiveModelName(model);
        if (models.length > 0) {
          setAvailableModels(models);
        }
      }
    });

    const unsubscribe = GeminiProvider.addStateListener((evt) => {
      if (isMounted) {
        if (evt.badgeText) setLiveBadgeText(evt.badgeText);
        if (evt.activeModel) setActiveModelName(evt.activeModel);
      }
    });

    return () => {
      isMounted = false;
      unsubscribeModel();
      unsubscribe();
    };
  }, []);

  const currentSuite = session.suites[session.currentSuiteIndex] || session.suites[0];
  const binding = currentSuite?.dataBinding;

  // PART 1: Monotonic Run Duration Timer (Ticks ~1s while RUNNING/BOOTSTRAPPING, freezes on completion/stopped)
  useEffect(() => {
    const isRunActive = session.status === 'RUNNING' || session.status === 'BOOTSTRAPPING';
    if (!isRunActive) {
      if (session.durationMs) {
        setLiveElapsedMs(session.durationMs);
      } else if (session.startTimeMs && session.completedAt) {
        setLiveElapsedMs(Math.max(0, new Date(session.completedAt).getTime() - session.startTimeMs));
      }
      return;
    }

    const start = session.startTimeMs || Date.now();
    // Immediate sync
    setLiveElapsedMs(Math.max(0, Date.now() - start));
    const interval = setInterval(() => {
      setLiveElapsedMs(Math.max(0, Date.now() - start));
    }, 1000);

    return () => clearInterval(interval);
  }, [session.status, session.startTimeMs, session.durationMs, session.completedAt]);

  // PART 2: Tab Selection Ownership
  // Default to 'trace' only on initial transition into RUNNING if user hasn't made an explicit choice
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = session.status;
    if (prev !== 'RUNNING' && session.status === 'RUNNING' && !userSelectedTabRef.current) {
      setActiveTab('trace');
    }
  }, [session.status]);

  const handleSelectTab = (tab: 'scenarios' | 'trace' | 'evidence') => {
    userSelectedTabRef.current = true;
    setActiveTab(tab);
  };

  // PART 2: Smart Auto-scroll for Live Trace tab
  // Only scrolls if viewing trace tab AND user has not scrolled away
  useEffect(() => {
    if (activeTab === 'trace' && !isUserScrolledUpRef.current && traceContainerRef.current) {
      traceContainerRef.current.scrollTop = traceContainerRef.current.scrollHeight;
    }
  }, [session.activeLiveTrace?.length, activeTab]);

  const handleTraceScroll = () => {
    const el = traceContainerRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isUserScrolledUpRef.current = distFromBottom > 40;
  };

  const toggleCaseExpand = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedCaseIds((prev) => ({ ...prev, [id]: !(prev[id] ?? false) }));
  };

  const handleCaseClick = (id: string, index: number) => {
    setSelectedCaseId(id);
    if (onSelectCase) onSelectCase(index);
  };

  // Execution state calculations
  const isRunning = session.status === 'RUNNING' || session.status === 'BOOTSTRAPPING';
  const isPaused = session.status === 'PAUSED';
  const isFailed = session.status === 'FAILED';
  const isStopped = session.status === 'STOPPED';

  const hasPendingCases = session.testCases.some(
    (tc) => tc.status === 'PENDING' || tc.status === 'RUNNING' || tc.status === 'AUTH_PREREQUISITE_BLOCKED'
  );
  const hasFinishedCases = session.testCases.some(
    (tc) => tc.status === 'PASS' || tc.status === 'FAIL' || tc.status === 'NOT_APPLICABLE'
  );

  // Fully completed ONLY if status is COMPLETED and no pending cases remain
  const isCompleted =
    session.status === 'COMPLETED' && !hasPendingCases && session.stats.total > 0;

  // Interrupted / partially executed state
  const isInterrupted =
    !isRunning &&
    !isPaused &&
    hasPendingCases &&
    (isFailed || isStopped || session.status === 'COMPLETED' || hasFinishedCases);

  const isDeepLinkSession = session.testCases.some((tc) => tc.testType === 'DEEP_LINK' || Boolean(tc.deepLinkMeta));

  const handleToggleIsolationMode = (mode: LinkIsolationMode) => {
    session.linkIsolationMode = mode;
    if (onUpdateIsolationMode) {
      onUpdateIsolationMode(mode);
    }
  };

  const activeCase = session.testCases[session.currentCaseIndex] || session.testCases.find((tc) => tc.status === 'RUNNING');
  const currentActionText =
    activeCase?.steps.find((s) => s.status === 'RUNNING')?.originalActionText ||
    session.activeLiveTrace?.[session.activeLiveTrace.length - 1]?.title ||
    session.activeLiveTrace?.[session.activeLiveTrace.length - 1]?.detail ||
    (isRunning ? 'Aksiyon yürütülüyor...' : 'Hazır');

  // Helper action: Open or Export & Open Results Excel
  const handleOpenResultsExcel = async () => {
    try {
      if (session.artifactManifest?.resultsWorkbookPath) {
        await invoke('open_evidence_folder', {
          customPath: session.artifactManifest.resultsWorkbookPath,
        });
        return;
      }

      setIsExportingExcel(true);
      setExportMessage(null);
      let origPath = session.originalWorkbookPath || session.fileName;
      if (!origPath) {
        const picked = await invoke<string | null>('pick_excel_file');
        if (picked) {
          origPath = picked;
          session.originalWorkbookPath = picked;
        }
      }

      if (!origPath) {
        setExportMessage('Orijinal Excel dosya yolu seçilemedi.');
        return;
      }

      const runDir = session.artifactManifest?.runDir || `evidence\\${session.runId}`;
      const outPath = `${runDir}\\results.xlsx`;
      const isDeepLinkSession = session.testCases.some((tc) => tc.testType === 'DEEP_LINK' || Boolean(tc.deepLinkMeta));
      const activeLedger = session.executionLedger || (isDeepLinkSession ? DeepLinkRunnerEngine.buildDeepLinkLedger(session) : undefined);

      const res = await invoke<string>('export_results_excel', {
        payload: {
          originalPath: origPath,
          outputPath: outPath,
          ledgerJsonPath: `${runDir}\\execution.json`,
          ledgerData: activeLedger ? JSON.stringify(activeLedger, null, 2) : undefined,
          videoPath: session.artifactManifest?.videoFiles?.[0] || null,
        },
      });

      if (session.artifactManifest) {
        session.artifactManifest.resultsWorkbookPath = res;
      }
      session.originalWorkbookPath = origPath;

      await invoke('open_evidence_folder', { customPath: res });
    } catch (err: any) {
      setExportMessage(`Excel açılamadı: ${err?.message || err}`);
    } finally {
      setIsExportingExcel(false);
    }
  };

  // Helper action: Play Video Recording
  const handlePlayRecording = async () => {
    try {
      const vidPath = session.artifactManifest?.videoFiles?.[0];
      if (vidPath) {
        await invoke('open_evidence_folder', { customPath: vidPath });
      } else if (session.artifactManifest?.runDir) {
        await invoke('open_evidence_folder', { customPath: `${session.artifactManifest.runDir}\\video` });
      }
    } catch (err) {
      console.error('Video açılamadı:', err);
    }
  };

  // Helper action: Open Evidence Folder
  const handleOpenEvidenceFolder = async () => {
    try {
      await invoke('open_evidence_folder', {
        customPath: session.artifactManifest?.runDir || null,
      });
    } catch (err) {
      console.error('Kanıt klasörü açılamadı:', err);
    }
  };

  const getStatusBadge = (status: CaseExecutionStatus, item?: ExecutableTestCaseItem) => {
    if (executionEngine === 'E2E' && status === 'PENDING') {
      return (
        <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-mono font-bold flex items-center gap-1">
          <CheckCircle2 size={10} /> HAZIR
        </span>
      );
    }

    if (status === 'PENDING' && item?.compiledCase) {
      const stepText = item.steps.map((s) => s.originalActionText).join(' ');
      const expectedText = item.steps.map((s) => s.originalExpectedResult || '').filter(Boolean).join(' ');
      const readiness = computeCaseReadiness(item.compiledCase, {
        stepText,
        expectedText,
        targetDataText: item.compiledCase.targetDataText,
        dataKeys: item.compiledCase.dataKeys,
      });

      if (readiness.status === 'HAZIR') {
        return (
          <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-mono font-bold flex items-center gap-1">
            <CheckCircle2 size={10} /> HAZIR
          </span>
        );
      } else if (readiness.status.startsWith('ÇIKARILDI')) {
        return (
          <span title={readiness.reason} className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-mono font-bold flex items-center gap-1">
            <AlertCircle size={10} /> {readiness.status}
          </span>
        );
      } else if (readiness.status.startsWith('DESTEKLENMİYOR')) {
        return (
          <span title={readiness.reason} className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-mono font-bold flex items-center gap-1">
            <AlertCircle size={10} /> {readiness.status}
          </span>
        );
      } else if (readiness.status === 'VERİ GEREKLİ') {
        return (
          <span title={readiness.reason} className="px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30 text-[10px] font-mono font-bold flex items-center gap-1">
            <Database size={10} /> VERİ GEREKLİ
          </span>
        );
      } else if (readiness.status === 'MANUEL') {
        return (
          <span title={readiness.reason} className="px-2 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/30 text-[10px] font-mono font-bold flex items-center gap-1">
            <ShieldAlert size={10} /> MANUEL
          </span>
        );
      } else if (readiness.status.startsWith('GEÇERSİZ')) {
        return (
          <span title={readiness.reason} className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30 text-[10px] font-mono font-bold flex items-center gap-1">
            <XCircle size={10} /> {readiness.status}
          </span>
        );
      }
    }

    switch (status) {
      case 'PENDING':
        return (
          <span className="px-2 py-0.5 rounded bg-gray-500/20 text-gray-300 border border-gray-500/30 text-[10px] font-mono font-medium flex items-center gap-1">
            <Clock size={10} /> PENDING
          </span>
        );
      case 'RUNNING':
        return (
          <span className="px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 text-[10px] font-mono font-bold animate-pulse flex items-center gap-1">
            <Loader2 size={10} className="animate-spin" /> RUNNING
          </span>
        );
      case 'PASS':
        return (
          <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-mono font-bold flex items-center gap-1">
            <CheckCircle2 size={10} /> PASS
          </span>
        );
      case 'DESTINATION_VERIFIED':
        return (
          <span
            title={item?.errorMessage || 'Hedef ekran ve UI başarıyla doğrulandı'}
            className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-mono font-bold flex items-center gap-1 shadow-sm shadow-emerald-500/10"
          >
            <CheckCircle2 size={10} /> DOĞRULANDI
          </span>
        );
      case 'FAIL':
        return (
          <span title={item?.errorMessage} className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30 text-[10px] font-mono font-bold flex items-center gap-1">
            <XCircle size={10} /> FAIL
          </span>
        );
      case 'BROWSER_FALLBACK':
        return (
          <span
            title={item?.errorMessage || 'Link beklenen uygulama yerine web tarayıcısına yönlendirildi'}
            className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-mono font-bold flex items-center gap-1 shadow-sm shadow-rose-500/10"
          >
            <Globe size={10} /> TARAYICIYA DÜŞTÜ
          </span>
        );
      case 'WRONG_DESTINATION':
        return (
          <span
            title={item?.errorMessage || 'Hedef uygulama veya beklenen sayfa yerine farklı bir ekran açıldı'}
            className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30 text-[10px] font-mono font-bold flex items-center gap-1 shadow-sm shadow-red-500/10"
          >
            <AlertTriangle size={10} /> YANLIŞ EKRAN
          </span>
        );
      case 'AUTH_PREREQUISITE_BLOCKED':
        return (
          <span
            title={item?.errorMessage || 'Kimlik doğrulama / OTP ön koşulu engellendi'}
            className="px-2 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/30 text-[10px] font-mono font-bold flex items-center gap-1 shadow-sm shadow-orange-500/10"
          >
            <Lock size={10} /> AUTH ENGELLENDİ
          </span>
        );
      case 'LOGIN_FAILED':
        return (
          <span
            title={item?.errorMessage || 'Ön koşul oturum açma işlemi başarısız oldu'}
            className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30 text-[10px] font-mono font-bold flex items-center gap-1 shadow-sm shadow-red-500/10"
          >
            <KeyRound size={10} /> GİRİŞ BAŞARISIZ
          </span>
        );
      case 'LINK_RESOLUTION_FAILED':
        return (
          <span
            title={item?.errorMessage || 'Intent çözümlenemedi veya URI şeması desteklenmiyor'}
            className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30 text-[10px] font-mono font-bold flex items-center gap-1 shadow-sm shadow-red-500/10"
          >
            <ExternalLink size={10} /> İNTENT BAŞARISIZ
          </span>
        );
      case 'DEVICE_SETUP_BLOCKED':
        return (
          <span
            title={item?.errorMessage || 'Cihaz veya ADB bağlantısı testi çalıştırmaya uygun değil'}
            className="px-2 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/30 text-[10px] font-mono font-bold flex items-center gap-1 shadow-sm shadow-orange-500/10"
          >
            <Smartphone size={10} /> CİHAZ ENGELLENDİ
          </span>
        );
      case 'EXCLUDED':
        return (
          <span title={item?.errorMessage} className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-mono font-bold flex items-center gap-1">
            <AlertCircle size={10} /> ÇIKARILDI
          </span>
        );
      case 'NOT_APPLICABLE':
        return (
          <span
            title={item?.errorMessage || 'Uygulanamaz (N/A)'}
            className="px-2 py-0.5 rounded bg-slate-700/30 text-slate-400 border border-slate-600/30 text-[10px] font-mono font-semibold flex items-center gap-1"
          >
            N/A
          </span>
        );
      case 'APP_CHOOSER_DISPLAYED':
        return (
          <span
            title={item?.errorMessage || 'Uygulama seçici (App Chooser) görüntülendi'}
            className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-mono font-bold flex items-center gap-1"
          >
            <AlertTriangle size={10} /> SEÇİCİ AÇILDI
          </span>
        );
      case 'WRONG_PACKAGE':
        return (
          <span
            title={item?.errorMessage || 'Beklenmeyen ön plan paketi açıldı'}
            className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30 text-[10px] font-mono font-bold flex items-center gap-1"
          >
            <AlertTriangle size={10} /> YANLIŞ PAKET
          </span>
        );
      case 'ASSERTION_FAILED':
        return (
          <span
            title={item?.errorMessage || 'Hedef ekran doğrulaması başarısız'}
            className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30 text-[10px] font-mono font-bold flex items-center gap-1"
          >
            <XCircle size={10} /> DOĞRULAMA HATASI
          </span>
        );
      case 'TIMEOUT':
        return (
          <span
            title={item?.errorMessage || 'Yönlendirme / açılış zaman aşımı'}
            className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30 text-[10px] font-mono font-bold flex items-center gap-1"
          >
            <Clock size={10} /> ZAMAN AŞIMI
          </span>
        );
      case 'NOT_RUN':
        return (
          <span
            title={item?.errorMessage || 'Test koşumu erken bitirildiği için koşulmadı'}
            className="px-2 py-0.5 rounded bg-slate-600/20 text-slate-400 border border-slate-600/30 text-[10px] font-mono font-semibold flex items-center gap-1"
          >
            <Clock size={10} /> KOŞULMADI
          </span>
        );
      case 'SKIPPED_UNSUPPORTED':
      case 'SKIPPED':
        return (
          <span title={item?.errorMessage} className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-mono font-bold flex items-center gap-1">
            <AlertCircle size={10} /> ATLANDI
          </span>
        );
      case 'NEEDS_DATA':
        return (
          <span title={item?.errorMessage} className="px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30 text-[10px] font-mono font-bold flex items-center gap-1">
            <Database size={10} /> VERİ GEREKLİ
          </span>
        );
      case 'MANUAL_AUTH_REQUIRED':
        return (
          <span title={item?.errorMessage} className="px-2 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/30 text-[10px] font-mono font-bold flex items-center gap-1">
            <ShieldAlert size={10} /> MANUEL
          </span>
        );
      case 'BLOCKED':
        return (
          <span className="px-2 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/30 text-[10px] font-mono font-medium flex items-center gap-1">
            <AlertCircle size={10} /> BLOCKED
          </span>
        );
      default:
        return (
          <span className="px-2 py-0.5 rounded bg-gray-500/20 text-gray-300 text-[10px] font-mono">
            {status}
          </span>
        );
    }
  };

  const getStepBadge = (step: BootstrapStep) => {
    switch (step.status) {
      case 'SUCCESS':
        return (
          <span className="text-emerald-400 flex items-center gap-1 text-[10px] font-mono">
            <CheckCircle2 size={11} /> Tamamlandı
          </span>
        );
      case 'RUNNING':
        return (
          <span className="text-amber-400 flex items-center gap-1 text-[10px] font-mono animate-pulse">
            <Loader2 size={11} className="animate-spin" /> Yürütülüyor...
          </span>
        );
      case 'FAILED':
        return (
          <span className="text-red-400 flex items-center gap-1 text-[10px] font-mono">
            <XCircle size={11} /> Başarısız
          </span>
        );
      case 'BLOCKED_MANUAL_AUTH':
        return (
          <span className="text-orange-400 flex items-center gap-1 text-[10px] font-mono">
            <ShieldAlert size={11} /> Manuel Giriş Bekleniyor
          </span>
        );
      case 'SKIPPED':
        return (
          <span className="text-[#8a95a5] flex items-center gap-1 text-[10px] font-mono">
            Geçildi
          </span>
        );
      default:
        return (
          <span className="text-gray-500 flex items-center gap-1 text-[10px] font-mono">
            Bekliyor
          </span>
        );
    }
  };

  const getPhaseColor = (phase: string) => {
    switch (phase) {
      case 'ENRICH':
        return 'text-indigo-400 bg-indigo-400/10 border-indigo-400/30';
      case 'STATE':
        return 'text-sky-400 bg-sky-400/10 border-sky-400/30';
      case 'PRECONDITION':
        return 'text-teal-400 bg-teal-400/10 border-teal-400/30';
      case 'UNDERSTAND':
        return 'text-cyan-400 bg-cyan-400/10 border-cyan-400/30';
      case 'OBSERVE':
        return 'text-purple-400 bg-purple-400/10 border-purple-400/30';
      case 'RESOLVE':
        return 'text-blue-400 bg-blue-400/10 border-blue-400/30';
      case 'ACT':
        return 'text-amber-400 bg-amber-400/10 border-amber-400/30';
      case 'WAIT':
        return 'text-yellow-400 bg-yellow-400/10 border-yellow-400/30';
      case 'VERIFY':
        return 'text-emerald-400 bg-emerald-400/10 border-emerald-400/30';
      case 'RECOVERY':
        return 'text-rose-400 bg-rose-400/10 border-rose-400/30';
      case 'RESULT':
        return 'text-emerald-400 bg-emerald-500/20 border-emerald-400/40 font-bold';
      default:
        return 'text-gray-400 bg-gray-500/10 border-gray-500/30';
    }
  };

  const isBootstrapActive =
    session.status === 'BOOTSTRAPPING' ||
    session.status === 'BLOCKED_MANUAL_AUTH' ||
    session.bootstrapState.steps.some((s) => s.status !== 'PENDING');

  return (
    <div
      ref={splitContainerRef}
      className={`flex flex-col h-full bg-[#161a22] text-[#c5c6c7] select-none ${
        isResizingSplit ? 'cursor-row-resize select-none pointer-events-auto' : ''
      }`}
    >
      {/* SECTION 1: Top Resizable Header & Control Area */}
      <div
        style={{ height: `${topHeight}px` }}
        className="flex flex-col shrink-0 overflow-y-auto border-b border-[#303c4a] custom-scrollbar bg-[#161a22]"
      >
        {/* Compact Header: Suite, Device & Target App */}
        <div className="px-3.5 py-2.5 bg-[#0b0c10] border-b border-[#303c4a] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="p-1 rounded bg-[#66fcf1]/10 text-[#66fcf1] border border-[#66fcf1]/30 shrink-0">
              <Layers size={13} />
            </div>
            <div className="truncate flex items-center gap-1.5">
              <h2 className="text-xs font-bold text-white truncate">
                {currentSuite?.name || 'Test Suite'}
              </h2>
              <span className="px-1.5 py-0.2 rounded bg-[#1f2833] text-[#66fcf1] border border-[#303c4a] text-[10px] font-mono shrink-0">
                {session.testCases.length} Case
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Target App Identifier Chip with Edit Popover */}
            <div className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#1f2833] border border-[#303c4a] text-[11px] font-mono">
              <Smartphone size={11} className="text-[#66fcf1] shrink-0" />
              <span
                className="text-gray-200 truncate max-w-[120px]"
                title={session.targetApp.packageName || 'Hedef Uygulama'}
              >
                {session.targetApp.packageName?.split('.').pop() || session.targetApp.packageName || 'Hedef'}
              </span>
              <button
                onClick={() => setShowAppSelector(true)}
                className="text-[9px] text-[#66fcf1] hover:underline font-bold ml-1"
                title="Hedef paketi değiştir"
              >
                Değiştir
              </button>
            </div>

            {/* Device indicator */}
            {session.selectedDevice && (
              <div
                className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 text-[10px] font-mono"
                title={session.selectedDevice.name}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                <span className="truncate max-w-[80px]">{session.selectedDevice.model || session.selectedDevice.id.slice(0, 6)}</span>
              </div>
            )}

            {/* Live Run Duration Monotonic Counter (PART 1) */}
            <div
              className={`flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-mono tracking-wider transition-colors shadow-sm ${
                isRunning
                  ? 'bg-[#1f2833] border-[#66fcf1]/40 text-[#66fcf1]'
                  : isCompleted
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                  : 'bg-[#1f2833] border-[#303c4a] text-gray-300'
              }`}
              title={isRunning ? "Canlı Koşum Süresi" : "Toplam Koşum Süresi"}
            >
              <Clock size={11} className={isRunning ? "animate-pulse text-[#66fcf1]" : "text-gray-400"} />
              <span className="font-bold">
                {formatDurationHms(session.durationMs || liveElapsedMs)}
              </span>
            </div>

            {onSwitchToEngineerMode && (
              <button
                onClick={onSwitchToEngineerMode}
                title="Geliştirici Aksiyon Konsoluna Geç"
                className="p-1 rounded bg-[#1f2833] hover:bg-[#303c4a] text-[#8a95a5] hover:text-white border border-[#303c4a] transition-colors"
              >
                <Sliders size={12} />
              </button>
            )}
          </div>
        </div>

        {/* Persistent Execution Control Bar */}
        <div className="p-2.5 bg-[#0e1217] border-b border-[#303c4a] flex items-center gap-2 shrink-0">
          {isPaused ? (
            <>
              <button
                onClick={() => (onResumeExecution ? onResumeExecution() : onStartExecution ? onStartExecution(true) : undefined)}
                className="flex-1 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-black font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-md shadow-emerald-500/20"
                title="Duraklatılan noktadan teste devam et"
              >
                <Play fill="currentColor" size={13} />
                <span>DEVAM ET</span>
              </button>

              <button
                onClick={onFinishExecution}
                className="px-3.5 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-xs font-bold flex items-center gap-1.5 transition-all shadow-sm"
                title="Kalan vakaları atlayarak testi bitir"
              >
                <CheckSquare size={13} />
                <span>TESTİ BİTİR</span>
              </button>

              <button
                onClick={onStopExecution}
                className="px-3 py-2 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-300 border border-red-500/40 text-xs font-bold flex items-center gap-1.5 transition-all"
                title="Koşumu İptal Et ve Durdur"
              >
                <Square size={13} fill="currentColor" />
                <span>DURDUR</span>
              </button>
            </>
          ) : session.status === 'PAUSING' ? (
            <>
              <button
                disabled
                className="flex-1 py-2 rounded-lg bg-amber-500/30 text-amber-200 font-bold text-xs flex items-center justify-center gap-2 opacity-80 cursor-wait border border-amber-500/30"
              >
                <Loader2 size={13} className="animate-spin" />
                <span>DURAKLATILIYOR...</span>
              </button>

              <button
                onClick={onStopExecution}
                className="px-3 py-2 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-300 border border-red-500/40 text-xs font-bold flex items-center gap-1.5 transition-all"
                title="Hemen Durdur"
              >
                <Square size={13} fill="currentColor" />
                <span>DURDUR</span>
              </button>
            </>
          ) : session.status === 'FINISHING' ? (
            <button
              disabled
              className="flex-1 py-2 rounded-lg bg-purple-500/30 text-purple-200 font-bold text-xs flex items-center justify-center gap-2 opacity-80 cursor-wait border border-purple-500/30"
            >
              <Loader2 size={13} className="animate-spin" />
              <span>TEST BİTİRİLİYOR...</span>
            </button>
          ) : isRunning ? (
            <>
              <button
                onClick={onPauseExecution}
                className="flex-1 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-md shadow-amber-500/20"
                title="Vaka sınırında koşumu güvenle duraklat"
              >
                <Pause fill="currentColor" size={13} />
                <span>DURAKLAT</span>
              </button>

              <button
                onClick={onFinishExecution}
                className="px-3.5 py-2 rounded-lg bg-purple-500/20 hover:bg-purple-500/30 text-purple-300 border border-purple-500/40 text-xs font-bold flex items-center gap-1.5 transition-all shadow-sm"
                title="Koşumu erken bitir ve raporu hazırla"
              >
                <CheckSquare size={13} />
                <span>TESTİ BİTİR</span>
              </button>

              <button
                onClick={onStopExecution}
                className="px-3 py-2 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-300 border border-red-500/40 text-xs font-bold flex items-center gap-1.5 transition-all"
                title="Koşumu Durdur"
              >
                <Square size={13} fill="currentColor" />
                <span>DURDUR</span>
              </button>
            </>
          ) : isInterrupted ? (
            <>
              {selectedCaseIndices.size > 0 && (
                <button
                  onClick={() => {
                    if (onStartExecution) onStartExecution(false, Array.from(selectedCaseIndices));
                  }}
                  className="flex-1 py-2 rounded-lg bg-[#66fcf1] hover:bg-[#45a29e] text-black font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-[#66fcf1]/20 transition-all"
                  title={`Sadece seçilen ${selectedCaseIndices.size} senaryoyu çalıştır`}
                >
                  <Play fill="currentColor" size={13} />
                  <span>SEÇİLENLERİ KOŞ ({selectedCaseIndices.size})</span>
                </button>
              )}

              <button
                onClick={() => {
                  if (onStartExecution) onStartExecution(true);
                }}
                className={`${selectedCaseIndices.size > 0 ? 'px-3' : 'flex-1'} py-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-black font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 transition-all`}
                title="Kaldığı senaryodan devam et"
              >
                <Play fill="currentColor" size={13} />
                <span>DEVAM ET ({session.stats.passed}/{session.stats.total})</span>
              </button>

              <button
                onClick={() => {
                  if (onStartExecution) onStartExecution(false);
                }}
                className="px-3 py-2 rounded-lg bg-[#1f2833] hover:bg-[#303c4a] text-gray-300 border border-[#303c4a] text-xs font-bold transition-all"
                title="Tüm senaryoları sıfırla ve baştan başlat"
              >
                <span>SIFIRDAN BAŞLAT</span>
              </button>
            </>
          ) : (
            <>
              {selectedCaseIndices.size > 0 && (
                <button
                  onClick={() => {
                    if (onStartExecution) onStartExecution(false, Array.from(selectedCaseIndices));
                  }}
                  className="flex-1 py-2 rounded-lg bg-[#66fcf1] hover:bg-[#45a29e] text-black font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-[#66fcf1]/20 transition-all"
                  title={`Sadece seçilen ${selectedCaseIndices.size} senaryoyu çalıştır`}
                >
                  <Play fill="currentColor" size={13} />
                  <span>SEÇİLENLERİ KOŞ ({selectedCaseIndices.size})</span>
                </button>
              )}
              <button
                onClick={() => {
                  const isDl = session.testCases.some((tc) => tc.testType === 'DEEP_LINK' || Boolean(tc.deepLinkMeta));
                  if (!isDl && executionEngine === 'NATIVE') {
                    const uncompiled = session.testCases.filter((tc) => !tc.compiledCase).length;
                    if (uncompiled > 0) return;
                  }
                  if (onStartExecution) onStartExecution(false);
                }}
                disabled={
                  session.testCases.length === 0 ||
                  (!session.testCases.some((tc) => tc.testType === 'DEEP_LINK' || Boolean(tc.deepLinkMeta)) &&
                    executionEngine === 'NATIVE' &&
                    session.testCases.some((tc) => !tc.compiledCase))
                }
                title={
                  !session.testCases.some((tc) => tc.testType === 'DEEP_LINK' || Boolean(tc.deepLinkMeta)) &&
                  executionEngine === 'NATIVE' &&
                  session.testCases.some((tc) => !tc.compiledCase)
                    ? 'Derlenmemiş senaryolar var, önce derleyin'
                    : isCompleted
                    ? 'Test Koşumunu Sıfırdan Yeniden Başlat'
                    : 'Test Koşumunu Başlat'
                }
                className={`${
                  selectedCaseIndices.size > 0 ? 'px-3 bg-[#1f2833] hover:bg-[#303c4a] text-gray-200 border border-[#303c4a]' : 'flex-1 bg-[#66fcf1] hover:bg-[#45a29e] text-black shadow-[#66fcf1]/20'
                } py-2 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed font-bold text-xs flex items-center justify-center gap-2 shadow-lg transition-all`}
              >
                <Play fill="currentColor" size={13} />
                <span>
                  {selectedCaseIndices.size > 0
                    ? 'TÜMÜ'
                    : isCompleted
                    ? 'YENİDEN BAŞLAT'
                    : 'TÜMÜNÜ BAŞLAT'}
                </span>
              </button>
            </>
          )}

          <div
            className="px-2 py-1 rounded bg-[#161a22] border border-[#303c4a] flex items-center gap-1 text-[10px] font-mono shrink-0 text-gray-300"
            title="Otomasyon Motoru (Gelişmiş menüden değiştirilebilir)"
          >
            <Zap size={11} className={executionEngine === 'E2E' ? 'text-[#66fcf1]' : 'text-gray-400'} />
            <span>{executionEngine}</span>
          </div>

          {isDeepLinkSession && (
            <div
              className="px-2 py-0.5 rounded bg-[#161a22] border border-[#303c4a] flex items-center gap-1.5 text-[10px] font-mono shrink-0"
              title="Test öncesi ve aralarındaki uygulama yaşam döngüsü / izolasyon davranışı"
            >
              <span className="text-gray-400">İzolasyon:</span>
              <button
                type="button"
                onClick={() => handleToggleIsolationMode('PRESERVE_SESSION')}
                className={`px-1.5 py-0.5 rounded transition-all ${
                  session.linkIsolationMode === 'PRESERVE_SESSION'
                    ? 'bg-[#66fcf1]/20 text-[#66fcf1] border border-[#66fcf1]/40 font-bold'
                    : 'text-gray-400 hover:text-gray-200'
                }`}
                title="Arka Plan (Oturumlu): Testler arası HOME tuşu ile arka plana alır, oturumu kapatmaz"
              >
                Arka Plan
              </button>
              <button
                type="button"
                onClick={() => handleToggleIsolationMode('COLD_START')}
                className={`px-1.5 py-0.5 rounded transition-all ${
                  (session.linkIsolationMode || 'COLD_START') === 'COLD_START'
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 font-bold'
                    : 'text-gray-400 hover:text-gray-200'
                }`}
                title="Soğuk Başlatma: Testler öncesi uygulamayı force-stop ile durdurur"
              >
                Soğuk Başlat
              </button>
            </div>
          )}

          {isDeepLinkSession && onRunLoginOnly && (
            <button
              type="button"
              onClick={onRunLoginOnly}
              disabled={isRunning}
              className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-[11px] font-bold flex items-center gap-1.5 transition-all disabled:opacity-40 disabled:cursor-not-allowed shrink-0 shadow-sm"
              title="Deep link koşmadan seçilen/hedef hesap ile SADECE login adımlarını test et ve adım delillerini kaydet"
            >
              <Lock size={12} />
              <span>Sadece Login Testi</span>
            </button>
          )}
        </div>

        {/* Active Scenario Banner (Prominent When Running) */}
        {isRunning && (
          <div className="p-3 bg-gradient-to-r from-cyan-950/30 via-[#11141a] to-[#161a22] border-b border-[#66fcf1]/30 space-y-2 animate-fade-in shrink-0">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 truncate">
                <span className="w-2 h-2 rounded-full bg-[#66fcf1] animate-ping shrink-0" />
                <span className="font-mono text-xs font-bold text-[#66fcf1] truncate">
                  {session.status === 'BOOTSTRAPPING'
                    ? 'BOOTSTRAP: Hazırlık'
                    : `Case ${(session.currentCaseIndex ?? 0) + 1}/${session.testCases.length}: ${
                        activeCase?.testType === 'DEEP_LINK' || activeCase?.deepLinkMeta
                          ? `[LINK] ${activeCase?.name}`
                          : activeCase?.name || 'Senaryo'
                      }${activeCase?.deepLinkMeta?.activeUri ? ` (${activeCase.deepLinkMeta.activeUri})` : ''}`}
                </span>
              </div>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#66fcf1]/10 text-[#66fcf1] border border-[#66fcf1]/30 font-bold shrink-0">
                RUNNING
              </span>
            </div>

            <div className="text-[11px] text-gray-300 font-sans truncate pl-2.5 border-l-2 border-[#66fcf1]/60">
              {currentActionText}
            </div>

            {/* Deep Link Live Execution Sequence Indicator */}
            {activeCase?.deepLinkMeta && (
              <div className="flex items-center gap-1 text-[10px] font-mono flex-wrap bg-[#0b0c10]/80 px-2 py-1.5 rounded border border-[#303c4a]">
                <span
                  className={`px-1.5 py-0.5 rounded transition-colors ${
                    currentActionText.includes('Hesap') || currentActionText.includes('Giriş') || currentActionText.includes('Auth')
                      ? 'bg-cyan-500/20 text-cyan-300 font-bold border border-cyan-500/40 animate-pulse'
                      : 'text-gray-400'
                  }`}
                >
                  1. Hesap Doğrulama
                </span>
                <span className="text-gray-500">→</span>
                <span
                  className={`px-1.5 py-0.5 rounded transition-colors ${
                    currentActionText.includes('App Link: Açılıyor') ||
                    (currentActionText.includes('App Link') && !currentActionText.includes('Hedef'))
                      ? 'bg-teal-500/20 text-teal-300 font-bold border border-teal-500/40 animate-pulse'
                      : 'text-gray-400'
                  }`}
                >
                  2. App Link Açılıyor
                </span>
                <span className="text-gray-500">→</span>
                <span
                  className={`px-1.5 py-0.5 rounded transition-colors ${
                    currentActionText.includes('App Link: Hedef') || currentActionText.includes('Hedef Doğrulanıyor')
                      ? 'bg-emerald-500/20 text-emerald-300 font-bold border border-emerald-500/40 animate-pulse'
                      : 'text-gray-400'
                  }`}
                >
                  3. Hedef Doğrulama
                </span>
                <span className="text-gray-500">→</span>
                <span
                  className={`px-1.5 py-0.5 rounded transition-colors ${
                    currentActionText.includes('Deep Link: Açılıyor') ||
                    (currentActionText.includes('Deep Link') && !currentActionText.includes('Hedef'))
                      ? 'bg-cyan-500/20 text-cyan-300 font-bold border border-cyan-500/40 animate-pulse'
                      : 'text-gray-400'
                  }`}
                >
                  4. Deep Link Açılıyor
                </span>
                <span className="text-gray-500">→</span>
                <span
                  className={`px-1.5 py-0.5 rounded transition-colors ${
                    currentActionText.includes('Deep Link: Hedef')
                      ? 'bg-emerald-500/20 text-emerald-300 font-bold border border-emerald-500/40 animate-pulse'
                      : 'text-gray-400'
                  }`}
                >
                  5. Hedef Doğrulama
                </span>
              </div>
            )}

            {/* Progress Bar */}
            <div className="w-full h-1.5 bg-[#1f2833] rounded-full overflow-hidden flex">
              <div
                className="bg-emerald-500 transition-all duration-300"
                style={{
                  width: `${(session.stats.passed / Math.max(1, session.stats.total)) * 100}%`,
                }}
              />
              <div
                className="bg-red-500 transition-all duration-300"
                style={{
                  width: `${(session.stats.failed / Math.max(1, session.stats.total)) * 100}%`,
                }}
              />
              <div
                className="bg-[#66fcf1] animate-pulse"
                style={{
                  width: `${(session.stats.running / Math.max(1, session.stats.total)) * 100}%`,
                }}
              />
            </div>

            {/* Counters */}
            <div className="grid grid-cols-4 gap-1 text-center text-[10px] font-mono pt-0.5">
              <div className="py-0.5 rounded bg-[#0b0c10] border border-[#303c4a]">
                <span className="text-gray-400">Bekleyen: </span>
                <span className="text-white font-bold">{session.stats.pending}</span>
              </div>
              <div className="py-0.5 rounded bg-[#0b0c10] border border-emerald-500/30">
                <span className="text-emerald-400">Pass: </span>
                <span className="text-emerald-300 font-bold">{session.stats.passed}</span>
              </div>
              <div className="py-0.5 rounded bg-[#0b0c10] border border-red-500/30">
                <span className="text-red-400">Fail: </span>
                <span className="text-red-300 font-bold">{session.stats.failed}</span>
              </div>
              <div className="py-0.5 rounded bg-[#0b0c10] border border-orange-500/30">
                <span className="text-orange-400">Blocked: </span>
                <span className="text-orange-300 font-bold">{session.stats.blocked || 0}</span>
              </div>
            </div>
          </div>
        )}

        {/* Interrupted Run Section */}
        {isInterrupted && (
          <div className="p-3.5 bg-gradient-to-r from-amber-950/40 via-[#11141a] to-[#161a22] border-b border-amber-500/40 space-y-2.5 animate-fade-in shrink-0">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/40">
                  <AlertTriangle size={16} />
                </div>
                <div>
                  <div className="text-xs font-bold text-white flex items-center gap-1.5">
                    <span>Koşum Kesintiye Uğradı:</span>
                    <span className="text-amber-400 font-mono">
                      {session.stats.passed}/{session.stats.total} Tamamlandı ({session.stats.pending} Bekliyor)
                    </span>
                  </div>
                  <div className="text-[10px] text-gray-400 font-mono">
                    {session.artifactManifest?.runId || session.runId} • Geçen Süre: {formatDurationHms(session.durationMs || liveElapsedMs)}
                  </div>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-mono font-bold">
                KESİNTİYE UĞRADI
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5 pt-1">
              <button
                onClick={() => onStartExecution && onStartExecution(true)}
                className="py-2 px-1.5 rounded-lg bg-emerald-600/30 hover:bg-emerald-600/50 text-emerald-200 border border-emerald-500/50 text-[10px] font-bold flex items-center justify-center gap-1 transition-all shadow-md group truncate"
                title="Kaldığı yerden sonraki senaryodan devam et"
              >
                <Play size={12} fill="currentColor" className="text-emerald-400 group-hover:scale-110 transition-transform shrink-0" />
                <span className="truncate">Kaldığı Yerden Devam Et</span>
              </button>

              <button
                onClick={handleOpenResultsExcel}
                disabled={isExportingExcel}
                className="py-2 px-1.5 rounded-lg bg-[#1f2833] hover:bg-[#303c4a] text-cyan-200 border border-[#303c4a] text-[10px] font-bold flex items-center justify-center gap-1 transition-all shadow-md group truncate"
                title="Oluşturulan Excel dosyasını aç"
              >
                {isExportingExcel ? (
                  <Loader2 size={12} className="animate-spin text-cyan-400 shrink-0" />
                ) : (
                  <FileSpreadsheet size={12} className="text-cyan-400 group-hover:scale-110 transition-transform shrink-0" />
                )}
                <span className="truncate">Excel Sonuçları</span>
              </button>

              <button
                onClick={handleOpenEvidenceFolder}
                className="py-2 px-1.5 rounded-lg bg-[#1f2833] hover:bg-[#303c4a] text-[#66fcf1] border border-[#303c4a] text-[10px] font-bold flex items-center justify-center gap-1 transition-all shadow-md group truncate"
                title="Kanıt klasörünü aç"
              >
                <FolderOpen size={12} className="text-[#66fcf1] group-hover:scale-110 transition-transform shrink-0" />
                <span className="truncate">Kanıt Klasörü</span>
              </button>
            </div>
          </div>
        )}

        {/* Post-Run Completion Section (Prominently Displayed When Execution Finishes) */}
        {isCompleted && (
          <div className="p-3.5 bg-gradient-to-r from-emerald-950/40 via-[#11141a] to-[#161a22] border-b border-emerald-500/40 space-y-2.5 animate-fade-in shrink-0">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/40">
                  <CheckCircle2 size={16} />
                </div>
                <div>
                  <div className="text-xs font-bold text-white flex items-center gap-1.5">
                    <span>Koşum Tamamlandı:</span>
                    <span className={session.stats.failed === 0 ? 'text-emerald-400 font-mono' : 'text-amber-400 font-mono'}>
                      {session.stats.passed}/{session.stats.total} PASS
                    </span>
                  </div>
                  <div className="text-[10px] text-gray-400 font-mono">
                    {session.artifactManifest?.runId || session.runId} • Toplam Süre: {formatDurationHms(session.durationMs || liveElapsedMs)} • {session.stats.failed > 0 ? `${session.stats.failed} Hata` : 'Tüm senaryolar başarılı'}
                  </div>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-mono font-bold">
                COMPLETED
              </span>
            </div>

            {/* Three Primary Action Buttons */}
            <div className="grid grid-cols-3 gap-1.5 pt-1">
              <button
                onClick={handleOpenResultsExcel}
                disabled={isExportingExcel}
                className="py-2 px-1.5 rounded-lg bg-emerald-600/30 hover:bg-emerald-600/50 text-emerald-200 border border-emerald-500/50 text-[10px] font-bold flex items-center justify-center gap-1 transition-all shadow-md group truncate"
                title="Oluşturulan results.xlsx dosyasını Microsoft Excel ile aç"
              >
                {isExportingExcel ? (
                  <Loader2 size={12} className="animate-spin text-emerald-400 shrink-0" />
                ) : (
                  <FileSpreadsheet size={12} className="text-emerald-400 group-hover:scale-110 transition-transform shrink-0" />
                )}
                <span className="truncate">Excel Sonuçları</span>
              </button>

              <button
                onClick={handlePlayRecording}
                disabled={!session.artifactManifest?.videoFiles?.length}
                className="py-2 px-1.5 rounded-lg bg-purple-600/30 hover:bg-purple-600/50 disabled:opacity-40 text-purple-200 border border-purple-500/50 text-[10px] font-bold flex items-center justify-center gap-1 transition-all shadow-md group truncate"
                title="Tam ekran MP4 video kaydını sistem oynatıcısında aç"
              >
                <Video size={12} className="text-purple-400 group-hover:scale-110 transition-transform shrink-0" />
                <span className="truncate">Kaydı Oynat</span>
              </button>

              <button
                onClick={handleOpenEvidenceFolder}
                className="py-2 px-1.5 rounded-lg bg-[#1f2833] hover:bg-[#303c4a] text-[#66fcf1] border border-[#303c4a] text-[10px] font-bold flex items-center justify-center gap-1 transition-all shadow-md group truncate"
                title="Kanıt klasörünü Windows Explorer ile aç"
              >
                <FolderOpen size={12} className="text-[#66fcf1] group-hover:scale-110 transition-transform shrink-0" />
                <span className="truncate">Kanıt Klasörü</span>
              </button>
            </div>
          </div>
        )}

        {/* Bootstrap Precondition Card (Only when bootstrapping) */}
        {isBootstrapActive && !isCompleted && (
          <div className="p-3 bg-[#0e1217] border-b border-[#303c4a] space-y-2 shrink-0">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-white flex items-center gap-1.5">
                <Sparkles size={13} className="text-[#66fcf1]" />
                <span>Test Run Bootstrap (Precondition)</span>
              </span>
              {session.bootstrapState.status === 'COMPLETED' ? (
                <span className="text-[10px] font-mono text-emerald-400 font-bold">READY ✓</span>
              ) : (
                <span className="text-[10px] font-mono text-amber-400 font-bold animate-pulse">HAZIRLANIYOR...</span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-1.5 pt-1">
              {session.bootstrapState.steps.map((step) => (
                <div
                  key={step.id}
                  className="p-1.5 rounded bg-[#161a22] border border-[#303c4a]/60 text-[10px] flex flex-col gap-0.5"
                >
                  <span className="text-gray-300 font-medium truncate">{step.label}</span>
                  <div>{getStepBadge(step)}</div>
                </div>
              ))}
            </div>

            {session.status === 'BLOCKED_MANUAL_AUTH' && (
              <div className="p-2.5 rounded-lg bg-orange-500/10 border border-orange-500/40 text-xs space-y-2 animate-fade-in">
                <div className="flex items-center gap-1.5 text-orange-400 font-bold">
                  <ShieldAlert size={14} />
                  <span>Manuel Giriş / SMS Onayı Gerekli</span>
                </div>
                <p className="text-[10px] text-gray-300 leading-relaxed">
                  {session.bootstrapState.errorMessage ||
                    'Cihaz ekranında SMS / OTP veya güvenlik doğrulaması çıktı. Lütfen cihaz üzerinden doğrulayıp aşağıdaki butona basınız.'}
                </p>
                <button
                  onClick={onContinueAfterManualAuth}
                  className="w-full py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-black font-bold text-xs flex items-center justify-center gap-1.5 transition-all shadow-md"
                >
                  <CheckCircle2 size={13} />
                  <span>DEVAM ET / AUTH TAMAMLANDI</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Robust Missing Test Data Warning (Only if truly required and genuinely missing) */}
        {(() => {
          const isNonLoginSuite =
            session.suites.some((s) => {
              const n = (s.name || s.sourceSheet || '').toLowerCase();
              return (
                n.includes('non login') ||
                n.includes('nologin') ||
                n.includes('guest') ||
                n.includes('girissiz') ||
                n.includes('oturumsuz')
              );
            }) ||
            session.testCases.some((tc) => {
              const s = (tc.sourceSheet || tc.suiteName || '').toLowerCase();
              return (
                s.includes('non login') ||
                s.includes('nologin') ||
                s.includes('guest') ||
                s.includes('girissiz') ||
                s.includes('oturumsuz')
              );
            });

          if (isNonLoginSuite) return null;

          const hasActiveBinding =
            binding?.status === 'AUTO_BOUND' ||
            binding?.status === 'MANUAL' ||
            session.runtimeCredentials?.msisdn ||
            session.runtimeCredentials?.password;

          if (hasActiveBinding) return null;

          const casesTrulyMissingData = session.testCases.filter((tc) => {
            const hasTargetData = !!(
              (tc.targetData && String(tc.targetData).trim().length > 0) ||
              ((tc as any).targetDataText && String((tc as any).targetDataText).trim().length > 0) ||
              (tc.compiledCase?.targetDataText && String(tc.compiledCase.targetDataText).trim().length > 0) ||
              tc.steps.some(
                (s) =>
                  (s.targetData && String(s.targetData).trim().length > 0) ||
                  ((s as any).targetDataText && String((s as any).targetDataText).trim().length > 0)
              )
            );
            if (hasTargetData) return false;

            const hasInputStep = tc.steps.some((s) => {
              const act = (s.originalActionText || '').toLowerCase();
              return act.includes('girilir') || act.includes('yazılır') || act.includes('şifre') || act.includes('msisdn');
            });
            return hasInputStep;
          });

          if (casesTrulyMissingData.length > 0 && session.status !== 'RUNNING') {
            return (
              <div className="p-2 bg-amber-500/15 border-b border-amber-500/40 text-amber-300 text-[10px] font-mono flex items-start gap-1.5 shrink-0">
                <AlertCircle size={13} className="shrink-0 text-amber-400 mt-0.5" />
                <div>
                  <span className="font-bold">Eksik Test Verisi Uyarısı: </span>
                  <span>
                    {casesTrulyMissingData.length} senaryoda veri girişi adımı var ancak Excel Target Data hücresi boş.
                  </span>
                </div>
              </div>
            );
          }
          return null;
        })()}
      </div>

      {/* Vertical Resize Handle */}
      <div
        onMouseDown={handleSplitMouseDown}
        onDoubleClick={handleResetTopHeight}
        title="Yeniden boyutlandırmak için sürükleyin (Varsayılana dönmek için çift tıklayın)"
        className={`group relative h-2 bg-[#0b0c10] border-y border-[#303c4a] cursor-row-resize flex items-center justify-center transition-colors shrink-0 z-10 ${
          isResizingSplit ? 'bg-[#66fcf1]/30 border-[#66fcf1]' : 'hover:bg-[#1f2833] hover:border-[#66fcf1]/60'
        }`}
      >
        <div className="flex items-center gap-1 px-2.5 py-0.2 rounded bg-[#161a22] border border-[#303c4a] group-hover:border-[#66fcf1]/50 shadow-sm pointer-events-none">
          <GripHorizontal size={11} className={`transition-colors ${isResizingSplit ? 'text-[#66fcf1]' : 'text-gray-500 group-hover:text-[#66fcf1]'}`} />
        </div>
      </div>

      {/* SECTION 2: Bottom Section: Clean Tabs (Senaryolar / Canlı İz / Kanıtlar) */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#161a22]">
        {/* Tab Switcher */}
        <div className="flex items-center bg-[#0b0c10] border-b border-[#303c4a] text-xs shrink-0">
          <button
            onClick={() => handleSelectTab('scenarios')}
            className={`flex-1 py-2 text-center font-semibold text-[11px] transition-all flex items-center justify-center gap-1.5 ${
              activeTab === 'scenarios'
                ? 'text-[#66fcf1] border-b-2 border-[#66fcf1] bg-[#161a22]'
                : 'text-[#8a95a5] hover:text-white'
            }`}
          >
            <ListTree size={13} />
            <span>Senaryolar ({session.testCases.length})</span>
          </button>
          <button
            onClick={() => handleSelectTab('trace')}
            className={`flex-1 py-2 text-center font-semibold text-[11px] transition-all flex items-center justify-center gap-1.5 ${
              activeTab === 'trace'
                ? 'text-[#66fcf1] border-b-2 border-[#66fcf1] bg-[#161a22]'
                : 'text-[#8a95a5] hover:text-white'
            }`}
          >
            <Activity
              size={13}
              className={session.status === 'RUNNING' ? 'animate-pulse text-[#66fcf1]' : ''}
            />
            <span>
              Canlı İz {session.activeLiveTrace?.length ? `(${session.activeLiveTrace.length})` : ''}
            </span>
          </button>
          <button
            onClick={() => handleSelectTab('evidence')}
            className={`flex-1 py-2 text-center font-semibold text-[11px] transition-all flex items-center justify-center gap-1.5 ${
              activeTab === 'evidence'
                ? 'text-[#66fcf1] border-b-2 border-[#66fcf1] bg-[#161a22]'
                : 'text-[#8a95a5] hover:text-white'
            }`}
          >
            <Camera size={13} className={session.artifactManifest?.screenshots?.length ? 'text-amber-400' : ''} />
            <span>
              Kanıtlar {session.artifactManifest?.screenshots?.length ? `(${session.artifactManifest.screenshots.length})` : ''}
            </span>
          </button>
        </div>

        {/* Tab 1: Clean Test Cases List */}
        {activeTab === 'scenarios' && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* Adım 1.1: Multi-Case Selection Toolbar */}
            <div className="px-3 py-1.5 bg-[#0e1219] border-b border-[#303c4a]/50 flex items-center justify-between text-[11px] shrink-0 font-mono">
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={handleSelectTop5}
                  className="px-2 py-0.5 rounded bg-[#1f2833] hover:bg-[#66fcf1]/20 text-[#66fcf1] border border-[#66fcf1]/40 font-bold transition-all text-[10px]"
                  title="İlk 5 senaryoyu (DL_1 - DL_5) seç"
                >
                  İlk 5 (DL_1–DL_5)
                </button>
                <button
                  type="button"
                  onClick={handleSelectAll}
                  className="px-2 py-0.5 rounded bg-[#161a22] hover:bg-[#1f2833] text-gray-300 border border-[#303c4a] transition-all text-[10px]"
                >
                  {selectedCaseIndices.size === session.testCases.length ? 'Seçimi Bırak' : 'Tümünü Seç'}
                </button>
                {selectedCaseIndices.size > 0 && (
                  <button
                    type="button"
                    onClick={handleClearSelection}
                    className="text-gray-400 hover:text-red-400 text-[10px] px-1"
                  >
                    Temizle
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-gray-400 text-[10px]">
                  {selectedCaseIndices.size > 0 ? `${selectedCaseIndices.size} seçildi` : 'Seçim yok'}
                </span>
                {selectedCaseIndices.size > 0 && onStartExecution && (
                  <button
                    type="button"
                    onClick={() => onStartExecution(false, Array.from(selectedCaseIndices))}
                    className="px-2.5 py-0.5 rounded bg-[#66fcf1] hover:bg-[#45a29e] text-black font-bold flex items-center gap-1 shadow-sm transition-all text-[10px]"
                  >
                    <Play size={10} fill="currentColor" />
                    <span>Koş ({selectedCaseIndices.size})</span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5 divide-y divide-[#303c4a]/30">
              {session.testCases.map((tc, index) => {
                const isSelected = selectedCaseId === tc.id;
                const isExpanded = expandedCaseIds[tc.id] ?? false;
                const isChecked = selectedCaseIndices.has(index);

                return (
                  <div
                    key={tc.id}
                    onClick={() => handleCaseClick(tc.id, index)}
                    className={`p-2.5 rounded-lg border transition-all cursor-pointer ${
                      isChecked
                        ? 'bg-[#1a2332] border-[#66fcf1]/70 shadow-[0_0_8px_rgba(102,252,241,0.12)]'
                        : isSelected
                        ? 'bg-[#1f2833] border-[#66fcf1]/60 shadow-[0_0_10px_rgba(102,252,241,0.08)]'
                        : 'bg-[#0b0c10]/60 border-[#303c4a]/50 hover:bg-[#0b0c10] hover:border-[#8a95a5]'
                    }`}
                  >
                    {/* Case Header */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2 min-w-0 flex-1">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) => toggleCaseSelection(index, e as any)}
                          onClick={(e) => e.stopPropagation()}
                          className="mt-1 w-3.5 h-3.5 rounded bg-[#0b0c10] border-[#303c4a] text-[#66fcf1] focus:ring-0 cursor-pointer shrink-0"
                          title="Bu senaryoyu seç / kaldır"
                        />
                        <button
                          onClick={(e) => toggleCaseExpand(tc.id, e)}
                          className="p-0.5 text-[#8a95a5] hover:text-[#66fcf1] mt-0.5 shrink-0"
                        >
                          {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono text-xs font-bold text-[#66fcf1]">
                            #{tc.id}
                          </span>
                          <span className="text-xs font-medium text-white truncate">
                            {tc.name}
                          </span>
                          {tc.testType === 'DEEP_LINK' && (
                            <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 flex items-center gap-0.5">
                              <Link2 size={9} /> LINK
                            </span>
                          )}
                          {tc.deepLinkMeta?.segment && (
                            <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30">
                              {tc.deepLinkMeta.segment}
                            </span>
                          )}
                          {tc.deepLinkMeta?.maskedTargetData && (
                            <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
                              {tc.deepLinkMeta.maskedTargetData}
                            </span>
                          )}
                          {tc.durationMs ? (
                            <span className="text-[10px] font-mono text-gray-400 px-1 py-0.2 rounded bg-[#161a22] border border-[#303c4a]">
                              {(tc.durationMs / 1000).toFixed(1)}s
                            </span>
                          ) : null}
                        </div>

                        {/* Deep link info summary: Destination + Both Links preview */}
                        {tc.deepLinkMeta ? (
                          <div className="mt-1 space-y-1">
                            {tc.deepLinkMeta.expectedDestination && (
                              <div className="text-[11px] text-gray-300 truncate">
                                <span className="text-gray-400">Beklenen:</span>{' '}
                                <strong className="text-amber-200 font-sans">
                                  "{tc.deepLinkMeta.expectedDestination}"
                                </strong>
                              </div>
                            )}
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                              {tc.deepLinkMeta.shortUri && (
                                <div className="flex items-center gap-1 bg-[#12161f] px-1.5 py-0.5 rounded border border-[#303c4a]/60 max-w-[49%] truncate">
                                  <span className="text-teal-400 font-bold shrink-0">App Link:</span>
                                  <span className="truncate text-cyan-200" title={tc.deepLinkMeta.shortUri}>
                                    {tc.deepLinkMeta.shortUri}
                                  </span>
                                  {tc.deepLinkMeta.appLinkStatus &&
                                    getStatusBadge(tc.deepLinkMeta.appLinkStatus as CaseExecutionStatus, tc)}
                                </div>
                              )}
                              {tc.deepLinkMeta.appUri && (
                                <div className="flex items-center gap-1 bg-[#12161f] px-1.5 py-0.5 rounded border border-[#303c4a]/60 max-w-[49%] truncate">
                                  <span className="text-cyan-400 font-bold shrink-0">Deep Link:</span>
                                  <span className="truncate text-cyan-200" title={tc.deepLinkMeta.appUri}>
                                    {tc.deepLinkMeta.appUri}
                                  </span>
                                  {tc.deepLinkMeta.deepLinkStatus &&
                                    getStatusBadge(tc.deepLinkMeta.deepLinkStatus as CaseExecutionStatus, tc)}
                                </div>
                              )}
                            </div>
                          </div>
                        ) : tc.steps[0] ? (
                          <p className="text-[11px] text-[#8a95a5] truncate mt-0.5 font-sans">
                            {tc.steps[0].originalActionText}
                          </p>
                        ) : null}

                        {/* Reason Banners */}
                        {tc.status === 'BLOCKED' && (
                          <div className="mt-1.5 p-1.5 rounded bg-orange-500/10 border border-orange-500/30 text-[10px] text-orange-300 flex items-start gap-1 font-mono">
                            <AlertCircle size={11} className="shrink-0 mt-0.5 text-orange-400" />
                            <span className="leading-tight">{tc.errorMessage || 'Engellendi'}</span>
                          </div>
                        )}

                        {(tc.status === 'AUTH_PREREQUISITE_BLOCKED' || tc.status === 'DEVICE_SETUP_BLOCKED') && (
                          <div className="mt-1.5 p-1.5 rounded bg-orange-500/10 border border-orange-500/30 text-[10px] text-orange-300 flex items-start gap-1 font-mono">
                            <AlertCircle size={11} className="shrink-0 mt-0.5 text-orange-400" />
                            <span className="leading-tight">{tc.errorMessage || 'Ön Koşul Engeli'}</span>
                          </div>
                        )}

                        {(tc.status === 'FAIL' ||
                          tc.status === 'ERROR' ||
                          tc.status === 'BROWSER_FALLBACK' ||
                          tc.status === 'WRONG_DESTINATION' ||
                          tc.status === 'LOGIN_FAILED' ||
                          tc.status === 'LINK_RESOLUTION_FAILED') && (
                          <div className="mt-1.5 p-1.5 rounded bg-red-500/10 border border-red-500/30 text-[10px] text-red-300 flex items-start gap-1 font-mono">
                            <XCircle size={11} className="shrink-0 mt-0.5 text-red-400" />
                            <span className="leading-tight">{tc.errorMessage || 'Başarısız'}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 flex flex-col items-end gap-1">
                      <div className="flex items-center gap-1.5">
                        {onRunSingleCase && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onRunSingleCase(index);
                            }}
                            title="Yalnızca Bu Senaryoyu Çalıştır"
                            className="p-1 rounded bg-[#0b0c10] hover:bg-[#66fcf1]/20 text-[#66fcf1] border border-[#303c4a] hover:border-[#66fcf1] transition-all"
                          >
                            <PlayCircle size={13} />
                          </button>
                        )}
                        {getStatusBadge(tc.status, tc)}
                      </div>
                      <span className="text-[10px] font-mono text-[#8a95a5]">
                        {tc.steps.length} Adım
                      </span>
                    </div>
                  </div>

                  {/* Expanded Step Details */}
                  {isExpanded && (
                    <div className="mt-2.5 pl-4 border-l border-[#303c4a] space-y-1.5">
                      {tc.deepLinkMeta && (
                        <div className="p-2.5 rounded bg-[#161a22] border border-[#303c4a]/70 text-[10px] font-mono space-y-2">
                          <div className="flex items-center justify-between text-gray-300 flex-wrap gap-1 border-b border-[#303c4a]/40 pb-1.5">
                            <span>Segment: <strong className="text-purple-300">{tc.deepLinkMeta.segment}</strong></span>
                            <span>Giriş Şartı: <strong className={tc.deepLinkMeta.requiresLogin ? 'text-amber-400' : 'text-emerald-400'}>{tc.deepLinkMeta.requiresLogin ? 'EVET' : 'HAYIR'}</strong></span>
                            {tc.deepLinkMeta.maskedTargetData && (
                              <span>Target Data: <strong className="text-cyan-300">{tc.deepLinkMeta.maskedTargetData}</strong></span>
                            )}
                          </div>

                          {tc.deepLinkMeta.expectedDestination && (
                            <div className="text-gray-300">
                              Beklenen Ekran: <strong className="text-amber-200">"{tc.deepLinkMeta.expectedDestination}"</strong>
                            </div>
                          )}

                          {/* App Link Row */}
                          <div className="p-2 rounded bg-[#0b0c10] border border-[#303c4a]/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 mb-0.5">
                                <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-teal-500/20 text-teal-300 border border-teal-500/30">
                                  App Link
                                </span>
                                {tc.deepLinkMeta.appLinkStatus && getStatusBadge(tc.deepLinkMeta.appLinkStatus as CaseExecutionStatus, tc)}
                              </div>
                              {tc.deepLinkMeta.shortUri ? (
                                <div className="text-cyan-300 truncate font-mono text-[11px] select-text">
                                  {tc.deepLinkMeta.shortUri}
                                </div>
                              ) : (
                                <span className="text-gray-500 italic">Bağlantı bulunmuyor (N/A)</span>
                              )}
                            </div>
                            {onRunSingleCase && (
                              <button
                                disabled={!tc.deepLinkMeta.shortUri}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onRunSingleCase(index, 'APP_LINK');
                                }}
                                className="px-2.5 py-1 rounded bg-teal-500/20 hover:bg-teal-500/30 disabled:opacity-40 disabled:cursor-not-allowed text-teal-300 border border-teal-500/40 text-[10px] font-bold flex items-center gap-1 shrink-0 transition-all"
                              >
                                <Play size={10} fill="currentColor" />
                                <span>App Link Test Et</span>
                              </button>
                            )}
                          </div>

                          {/* Deep Link Row */}
                          <div className="p-2 rounded bg-[#0b0c10] border border-[#303c4a]/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 mb-0.5">
                                <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
                                  Deep Link
                                </span>
                                {tc.deepLinkMeta.deepLinkStatus && getStatusBadge(tc.deepLinkMeta.deepLinkStatus as CaseExecutionStatus, tc)}
                              </div>
                              {tc.deepLinkMeta.appUri ? (
                                <div className="text-cyan-300 truncate font-mono text-[11px] select-text">
                                  {tc.deepLinkMeta.appUri}
                                </div>
                              ) : (
                                <span className="text-gray-500 italic">Bağlantı bulunmuyor (N/A)</span>
                              )}
                            </div>
                            {onRunSingleCase && (
                              <button
                                disabled={!tc.deepLinkMeta.appUri}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onRunSingleCase(index, 'DEEP_LINK');
                                }}
                                className="px-2.5 py-1 rounded bg-cyan-500/20 hover:bg-cyan-500/30 disabled:opacity-40 disabled:cursor-not-allowed text-cyan-300 border border-cyan-500/40 text-[10px] font-bold flex items-center gap-1 shrink-0 transition-all"
                              >
                                <Play size={10} fill="currentColor" />
                                <span>Deep Link Test Et</span>
                              </button>
                            )}
                          </div>

                          {/* Both Link Button */}
                          {onRunSingleCase && (
                            <div className="flex justify-end pt-1">
                              <button
                                disabled={!tc.deepLinkMeta.shortUri && !tc.deepLinkMeta.appUri}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onRunSingleCase(index, 'BOTH');
                                }}
                                className="px-3 py-1 rounded bg-[#66fcf1]/20 hover:bg-[#66fcf1]/30 disabled:opacity-40 disabled:cursor-not-allowed text-[#66fcf1] border border-[#66fcf1]/40 text-[10px] font-bold flex items-center gap-1 transition-all"
                              >
                                <Play size={10} fill="currentColor" />
                                <span>İkisini Test Et (Bağımsız Sonuçlar)</span>
                              </button>
                            </div>
                          )}

                          {tc.deepLinkMeta.resolvedPackage && (
                            <div className="text-emerald-300 truncate pt-1 border-t border-[#303c4a]/30">
                              Ön Plan: {tc.deepLinkMeta.resolvedPackage} {tc.deepLinkMeta.resolvedActivity ? `(${tc.deepLinkMeta.resolvedActivity})` : ''}
                            </div>
                          )}
                        </div>
                      )}

                      {tc.targetData && !tc.deepLinkMeta && (
                        <div className="text-[10px] font-mono text-cyan-300 flex items-center gap-1">
                          <Database size={10} />
                          <span>Hedef Veri: {tc.targetData}</span>
                        </div>
                      )}

                      {tc.steps.map((step) => {
                        let stepStatusBadge = null;
                        if (step.status === 'RUNNING') {
                          stepStatusBadge = (
                            <span className="text-amber-400 flex items-center gap-1 text-[10px] font-mono animate-pulse">
                              <Loader2 size={10} className="animate-spin" /> Yürütülüyor...
                            </span>
                          );
                        } else if (step.status === 'PASS') {
                          stepStatusBadge = (
                            <span className="text-emerald-400 flex items-center gap-1 text-[10px] font-mono">
                              <CheckCircle2 size={10} /> Tamamlandı
                            </span>
                          );
                        } else if (step.status === 'FAIL') {
                          stepStatusBadge = (
                            <span className="text-red-400 flex items-center gap-1 text-[10px] font-mono">
                              <XCircle size={10} /> Başarısız
                            </span>
                          );
                        } else if (step.status === 'BLOCKED') {
                          stepStatusBadge = (
                            <span className="text-orange-400 flex items-center gap-1 text-[10px] font-mono">
                              <AlertCircle size={10} /> Engellendi
                            </span>
                          );
                        } else if (step.status === 'SKIPPED') {
                          stepStatusBadge = (
                            <span className="text-gray-500 flex items-center gap-1 text-[10px] font-mono">
                              Atlandı
                            </span>
                          );
                        }

                        return (
                          <div
                            key={step.order}
                            className={`p-2 rounded border text-xs space-y-1 transition-colors ${
                              step.status === 'RUNNING'
                                ? 'bg-cyan-950/20 border-cyan-500/40'
                                : step.status === 'FAIL'
                                ? 'bg-red-950/20 border-red-500/30'
                                : step.status === 'PASS'
                                ? 'bg-emerald-950/10 border-emerald-500/20'
                                : 'bg-[#0b0c10] border-[#303c4a]/40'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-1.5">
                              <div className="flex items-start gap-1.5 min-w-0 flex-1">
                                <span className="font-mono text-[10px] font-bold text-[#8a95a5] px-1 rounded bg-[#1f2833] shrink-0">
                                  #{step.order}
                                </span>
                                <span className="text-white text-[11px] leading-snug">
                                  {step.originalActionText}
                                </span>
                              </div>
                              {stepStatusBadge && <div className="shrink-0">{stepStatusBadge}</div>}
                            </div>

                            {step.originalExpectedResult && (
                              <div className="pl-4 text-[10px] text-emerald-400 flex items-start gap-1">
                                <CheckCircle2 size={10} className="shrink-0 mt-0.5" />
                                <span>{step.originalExpectedResult}</span>
                              </div>
                            )}

                            {step.errorMessage && (
                              <div className="pl-4 text-[10px] text-amber-300 font-mono flex items-start gap-1">
                                <AlertCircle size={10} className="shrink-0 mt-0.5 text-amber-400" />
                                <span>{step.errorMessage}</span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

        {/* Tab 2: Live Execution Trace */}
        {activeTab === 'trace' && (
          <div
            ref={traceContainerRef}
            onScroll={handleTraceScroll}
            className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2 font-mono text-xs custom-scrollbar"
          >
            {!session.activeLiveTrace || session.activeLiveTrace.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center text-gray-500 space-y-2 p-6">
                <Terminal size={24} className="text-gray-600" />
                <p className="text-xs">Henüz aktif yürütme izi bulunmuyor.</p>
                <p className="text-[10px] text-gray-600">
                  Test koşumu başladığında UNDERSTAND, OBSERVE, RESOLVE, ACT ve VERIFY adımları burada canlı olarak akacaktır.
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                {session.activeLiveTrace.map((t, idx) => (
                  <div
                    key={t.id || idx}
                    className="p-2 rounded bg-[#0b0c10] border border-[#303c4a]/50 text-[11px] space-y-0.5 animate-fade-in"
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[9px] font-bold ${getPhaseColor(
                          t.phase
                        )}`}
                      >
                        {t.phase}
                      </span>
                      {t.confidence !== undefined && (
                        <span className="text-[9px] text-[#8a95a5]">
                          Skor: %{(t.confidence * 100).toFixed(0)}
                        </span>
                      )}
                    </div>
                    <div className="text-white font-medium pt-0.5">{t.title}</div>
                    {t.detail && (
                      <div className="text-gray-400 text-[10px] leading-tight">{t.detail}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Evidence, Recording & Excel Export */}
        {activeTab === 'evidence' && (
          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3 text-xs font-mono">
            {/* Quick Actions Card */}
            <div className="p-3 rounded-lg bg-[#0b0c10] border border-[#303c4a] space-y-2">
              <span className="font-bold text-white flex items-center gap-1.5 text-[11px]">
                <FileSpreadsheet size={13} className="text-[#66fcf1]" />
                <span>Rapor ve Kanıt Çıktıları</span>
              </span>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  onClick={handleOpenResultsExcel}
                  disabled={isExportingExcel || session.status === 'RUNNING'}
                  className="py-2 px-2.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all disabled:opacity-40"
                  title="results.xlsx raporunu Microsoft Excel ile aç"
                >
                  {isExportingExcel ? (
                    <Loader2 size={12} className="animate-spin text-emerald-400" />
                  ) : (
                    <Download size={12} />
                  )}
                  <span>Excel Sonuçlarını Aç</span>
                </button>

                <button
                  onClick={handleOpenEvidenceFolder}
                  className="py-2 px-2.5 rounded bg-[#1f2833] hover:bg-[#303c4a] text-[#66fcf1] border border-[#303c4a] text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all"
                  title="Kanıt klasörünü Explorer'da aç"
                >
                  <FolderOpen size={12} />
                  <span>Kanıt Klasörünü Aç</span>
                </button>
              </div>

              {exportMessage && (
                <div className="p-2 rounded bg-[#161a22] border border-[#303c4a] text-[10px] text-gray-300">
                  {exportMessage}
                </div>
              )}
            </div>

            {/* Video Recording Status Card */}
            <div className="p-3 rounded-lg bg-[#0b0c10] border border-[#303c4a] space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-white flex items-center gap-1.5 text-[11px]">
                  <Video size={13} className="text-purple-400" />
                  <span>Tam Ekran Video Kaydı</span>
                </span>
                {session.artifactManifest?.videoFiles?.length ? (
                  <button
                    onClick={handlePlayRecording}
                    className="text-[10px] text-purple-300 hover:underline font-bold"
                  >
                    Oynat ↗
                  </button>
                ) : null}
              </div>

              <div className="text-[10px] text-gray-400">
                {session.status === 'RUNNING' ? (
                  <span className="text-red-400 flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-red-500 animate-ping inline-block" />
                    Kayıt devam ediyor...
                  </span>
                ) : session.artifactManifest?.videoFiles?.length ? (
                  <span className="text-emerald-400">
                    {session.artifactManifest.videoFiles.length} MP4 Video Dosyası Kaydedildi
                  </span>
                ) : (
                  <span>Henüz video kaydı kaydedilmedi</span>
                )}
              </div>
            </div>

            {/* Failure Screenshots List */}
            <div className="space-y-1.5">
              <span className="text-[11px] font-bold text-gray-400 block pt-1">
                Hata Ekran Görüntüleri ({session.artifactManifest?.screenshots?.length || 0})
              </span>

              {!session.artifactManifest?.screenshots || session.artifactManifest.screenshots.length === 0 ? (
                <div className="p-3 rounded bg-[#0b0c10] border border-[#303c4a] text-center text-[10px] text-gray-500 italic">
                  Henüz hata ekran görüntüsü yok. (Tüm testler başarılıysa görüntü alınmaz)
                </div>
              ) : (
                session.artifactManifest.screenshots.map((sShotPath, idx) => (
                  <div
                    key={idx}
                    onClick={async () => {
                      try {
                        await invoke('open_evidence_folder', { customPath: sShotPath });
                      } catch {}
                    }}
                    className="p-2.5 rounded bg-[#0b0c10] border border-[#303c4a] hover:border-[#66fcf1] cursor-pointer transition-all flex items-center justify-between"
                  >
                    <div className="flex items-center gap-2 truncate">
                      <Camera size={14} className="text-amber-400 shrink-0" />
                      <div className="truncate">
                        <span className="font-bold text-white text-[11px] block truncate">
                          {sShotPath.split('\\').pop() || sShotPath}
                        </span>
                        <span className="text-[9px] text-gray-500 block truncate">{sShotPath}</span>
                      </div>
                    </div>
                    <span className="text-[10px] text-[#66fcf1] shrink-0 font-bold ml-2">AÇ ↗</span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* SECTION 3: Collapsible Advanced Engineering Tools & Telemetry Section */}
        <div className="border-t border-[#303c4a] bg-[#0b0c10] shrink-0">
          <button
            onClick={() => setIsAdvancedOpen(!isAdvancedOpen)}
            className="w-full py-2 px-3 flex items-center justify-between text-[11px] font-mono text-[#8a95a5] hover:text-white transition-colors"
          >
            <span className="flex items-center gap-1.5">
              <Sliders size={12} className={isAdvancedOpen ? 'text-[#66fcf1]' : 'text-gray-400'} />
              <span>Gelişmiş Ayarlar & Telemetri</span>
            </span>
            {isAdvancedOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>

          {isAdvancedOpen && (
            <div className="p-3 bg-[#11141a] border-t border-[#303c4a]/60 space-y-2.5 max-h-56 overflow-y-auto custom-scrollbar text-xs font-mono">
              {/* Automation Engine Switch */}
              <div className="flex items-center justify-between p-2 rounded bg-[#0b0c10] border border-[#303c4a]">
                <span className="text-[11px] text-gray-300 font-bold">Otomasyon Motoru:</span>
                <div className="flex items-center bg-[#1f2833] p-0.5 rounded border border-[#303c4a]">
                  <button
                    onClick={() => onSelectExecutionEngine?.('E2E')}
                    className={`px-2 py-0.5 text-[10px] font-bold rounded transition-all ${
                      executionEngine === 'E2E'
                        ? 'bg-[#66fcf1] text-black shadow-sm'
                        : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    TesterArmy e2e
                  </button>
                  <button
                    onClick={() => onSelectExecutionEngine?.('NATIVE')}
                    className={`px-2 py-0.5 text-[10px] font-semibold rounded transition-all ${
                      executionEngine === 'NATIVE'
                        ? 'bg-[#66fcf1] text-black shadow-sm'
                        : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    Native DSL
                  </button>
                </div>
              </div>

              {/* AI Model Selector & Health Test */}
              <div className="flex items-center justify-between p-2 rounded bg-[#0b0c10] border border-[#303c4a]">
                <div className="flex items-center gap-1.5">
                  <Bot size={13} className="text-[#66fcf1]" />
                  <span className="text-[11px] text-gray-300 font-bold">AI Model:</span>
                  <select
                    value={activeModelName}
                    onChange={(e) => {
                      const newModel = e.target.value;
                      setActiveModelName(newModel);
                      setIsTestingGemini(true);
                      void setGeminiModelAsync(newModel)
                        .then(() => testGeminiConnection(true))
                        .then((res) => {
                          setGeminiHealth(res);
                          setIsTestingGemini(false);
                        })
                        .catch(() => {
                          setIsTestingGemini(false);
                        });
                    }}
                    className="bg-[#1f2833] text-white border border-[#303c4a] rounded px-1.5 py-0.5 text-[10px] font-mono focus:outline-none focus:border-[#66fcf1] cursor-pointer max-w-[190px]"
                  >
                    {availableModels.length > 0 ? (
                      <>
                        {availableModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.recommended ? `${m.id} ★` : m.id}
                          </option>
                        ))}
                        {activeModelName && !availableModels.some((m) => m.id === activeModelName) && (
                          <option value={activeModelName}>{activeModelName}</option>
                        )}
                      </>
                    ) : (
                      <>
                        <option value={DEFAULT_GEMINI_MODEL}>{DEFAULT_GEMINI_MODEL}</option>
                        {activeModelName && activeModelName !== DEFAULT_GEMINI_MODEL && (
                          <option value={activeModelName}>{activeModelName}</option>
                        )}
                      </>
                    )}
                  </select>
                </div>

                <span
                  onClick={() => {
                    setIsTestingGemini(true);
                    testGeminiConnection(true).then((res) => {
                      setGeminiHealth(res);
                      setIsTestingGemini(false);
                    });
                  }}
                  className="text-[9px] font-bold px-2 py-0.5 rounded border flex items-center gap-1 cursor-pointer bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                >
                  {isTestingGemini ? <Loader2 size={10} className="animate-spin text-cyan-400" /> : <Zap size={10} className="text-emerald-400" />}
                  <span>{isTestingGemini ? 'TEST...' : liveBadgeText || (geminiHealth?.success ? 'BAĞLI ✓' : 'TEST ET')}</span>
                </span>
              </div>

              {/* Telemetry Numbers */}
              <div className="grid grid-cols-3 gap-1.5 text-center text-[10px]">
                <div className="p-1.5 rounded bg-[#0b0c10] border border-[#303c4a]">
                  <div className="text-gray-400">AI İstek</div>
                  <div className="font-bold text-white mt-0.5">{session.sessionMetrics?.totalAiRequests || 0}</div>
                </div>
                <div className="p-1.5 rounded bg-[#0b0c10] border border-[#303c4a]">
                  <div className="text-gray-400">Gecikme</div>
                  <div className="font-bold text-cyan-300 mt-0.5">{Math.round(session.sessionMetrics?.averageAiLatencyMs || 0)}ms</div>
                </div>
                <div className="p-1.5 rounded bg-[#0b0c10] border border-[#303c4a]">
                  <div className="text-gray-400">Tahmini Maliyet</div>
                  <div className="font-bold text-amber-300 mt-0.5">${(session.sessionMetrics?.totalEstimatedCostUsd || 0).toFixed(4)}</div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Target App Quick Selector Modal */}
      {showAppSelector && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#161a22] border border-[#66fcf1]/40 rounded-xl shadow-2xl p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-[#303c4a] pb-2">
              <span className="font-bold text-white text-xs flex items-center gap-1.5">
                <Smartphone size={14} className="text-[#66fcf1]" />
                <span>Hedef Uygulama Seçimi ({installedApps.length})</span>
              </span>
              <button
                onClick={() => setShowAppSelector(false)}
                className="p-1 text-gray-400 hover:text-white rounded"
              >
                <X size={14} />
              </button>
            </div>

            <div className="relative">
              <Search size={13} className="text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Paket veya uygulama adı filtrele..."
                value={appSearchQuery}
                onChange={(e) => setAppSearchQuery(e.target.value)}
                className="w-full bg-[#0b0c10] border border-[#303c4a] text-xs text-white rounded-lg pl-8 pr-3 py-1.5 font-mono focus:outline-none focus:border-[#66fcf1]"
              />
            </div>

            <div className="max-h-60 overflow-y-auto space-y-1 custom-scrollbar">
              {installedApps.filter((a) => {
                if (!appSearchQuery.trim()) return true;
                const q = appSearchQuery.toLowerCase();
                return a.packageName.toLowerCase().includes(q) || (a.displayName || '').toLowerCase().includes(q);
              }).length === 0 ? (
                <div className="text-[11px] text-[#8a95a5] p-4 text-center">
                  {isLoadingApps ? 'Uygulamalar yükleniyor...' : 'Eşleşen uygulama bulunamadı.'}
                </div>
              ) : (
                installedApps
                  .filter((a) => {
                    if (!appSearchQuery.trim()) return true;
                    const q = appSearchQuery.toLowerCase();
                    return a.packageName.toLowerCase().includes(q) || (a.displayName || '').toLowerCase().includes(q);
                  })
                  .map((a) => (
                    <button
                      key={a.packageName}
                      onClick={() => {
                        try {
                          localStorage.setItem('ai_mobile_selected_package', a.packageName);
                        } catch {}
                        if (onUpdateTargetApp) {
                          onUpdateTargetApp({
                            ...session.targetApp,
                            packageName: a.packageName,
                            displayName: a.displayName || a.packageName,
                          });
                        }
                        setShowAppSelector(false);
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded text-xs font-mono transition-colors flex items-center justify-between ${
                        session.targetApp.packageName === a.packageName
                          ? 'bg-[#66fcf1]/20 text-[#66fcf1] border border-[#66fcf1]/40'
                          : 'bg-[#0b0c10] text-gray-300 hover:bg-[#1f2833]'
                      }`}
                    >
                      <span className="truncate">{a.packageName}</span>
                      {a.displayName && (
                        <span className="text-[10px] text-[#8a95a5] ml-2 shrink-0">({a.displayName})</span>
                      )}
                    </button>
                  ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
