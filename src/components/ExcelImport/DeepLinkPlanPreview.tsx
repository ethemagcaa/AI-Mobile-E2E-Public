import React, { useState, useMemo } from 'react';
import {
  Link2,
  ExternalLink,
  Globe,
  CheckCircle2,
  XCircle,
  Lock,
  Play,
  Copy,
  Check,
  Search,
  ChevronDown,
  ChevronRight,
  ShieldCheck,
  Loader2,
  AlertTriangle,
  KeyRound,
  CheckSquare,
  Square as SquareIcon,
  Clock,
  Activity,
} from 'lucide-react';
import { TestSuite, TestCase } from '../../types/excel';
import { Device } from '../../types/device';
import { SessionPrerequisiteManager } from '../../services/sessionPrerequisiteManager';
import { DeepLinkExcelService } from '../../services/deepLinkExcelService';
import { ExecutableStep } from '../../types/runner';

interface DeepLinkPlanPreviewProps {
  suites: TestSuite[];
  selectedSuiteNames: string[];
  selectedDevice: Device | null;
  targetPackage?: string;
  onCaseUpdate?: (updatedCase: TestCase) => void;
  onRunSelectedCasesInStudio?: (selectedCaseIds: string[]) => void;
}

const SIX_STAGES = [
  '1. Oturum Kontrolü',
  '2. Giriş / Hesap Doğrulama',
  '3. App Link',
  '4. Deep Link',
  '5. Hedef Ekran Doğrulama',
  '6. Sonuç & Kanıt',
];

export const DeepLinkPlanPreview: React.FC<DeepLinkPlanPreviewProps> = ({
  suites,
  selectedSuiteNames,
  selectedDevice,
  targetPackage = 'com.example.demoshop',
  onCaseUpdate,
  onRunSelectedCasesInStudio,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSegment, setSelectedSegment] = useState<string>('ALL');
  const [expandedDetailsIds, setExpandedDetailsIds] = useState<Record<string, boolean>>({});
  const [selectedCaseIds, setSelectedCaseIds] = useState<Record<string, boolean>>({});
  const [copiedLink, setCopiedLink] = useState<string | null>(null);
  const [runningCaseId, setRunningCaseId] = useState<string | null>(null);
  const [runningAction, setRunningAction] = useState<'APP_LINK' | 'DEEP_LINK' | 'BOTH' | 'BATCH' | null>(null);
  const [liveStepsByCase, setLiveStepsByCase] = useState<Record<string, ExecutableStep[]>>({});
  const [statusNotice, setStatusNotice] = useState<{ type: 'error' | 'info'; text: string } | null>(null);

  const activeSuites = suites.filter(
    (s) => selectedSuiteNames.length === 0 || selectedSuiteNames.includes(s.sourceSheet)
  );

  const allCases: TestCase[] = useMemo(() => activeSuites.flatMap((s) => s.cases), [activeSuites]);

  const segments = useMemo(
    () => Array.from(new Set(allCases.map((c) => c.deepLinkDetails?.segment || c.segment || 'Tümü'))).filter(Boolean),
    [allCases]
  );

  const filteredCases = useMemo(() => {
    return allCases.filter((c) => {
      const details = c.deepLinkDetails;
      const seg = details?.segment || c.segment || 'Tümü';
      const matchesSegment = selectedSegment === 'ALL' || seg === selectedSegment;
      if (!matchesSegment) return false;

      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      const hay = [
        c.id,
        c.name,
        String(c.excelRowNumber || ''),
        details?.shortUri || c.appLinkUri,
        details?.directUri || c.deepLinkUri,
        details?.notes || c.expectedDestination,
        seg,
        details?.maskedTargetData || c.targetData,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [allCases, selectedSegment, searchQuery]);

  const isCaseSelected = (id: string) => selectedCaseIds[id] ?? true;

  const selectedFilteredCases = filteredCases.filter((c) => isCaseSelected(c.id));

  const toggleSelectCase = (id: string) => {
    setSelectedCaseIds((prev) => ({
      ...prev,
      [id]: !(prev[id] ?? true),
    }));
  };

  const toggleSelectAllFiltered = () => {
    const allSelected = filteredCases.every((c) => isCaseSelected(c.id));
    const next: Record<string, boolean> = { ...selectedCaseIds };
    for (const c of filteredCases) {
      next[c.id] = !allSelected;
    }
    setSelectedCaseIds(next);
  };

  const toggleTechnicalDetails = (id: string) => {
    setExpandedDetailsIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedLink(id);
    setTimeout(() => setCopiedLink(null), 1500);
  };

  const executeCaseInternal = async (
    caseItem: TestCase,
    mode: 'APP_LINK' | 'DEEP_LINK' | 'BOTH'
  ): Promise<void> => {
    const details = caseItem.deepLinkDetails;
    if (!details) return;

    const appUri = details.appLinkUri || details.shortUri || caseItem.appLinkUri || '';
    const deepUri = details.deepLinkUri || details.directUri || caseItem.deepLinkUri || '';

    const initialSteps = DeepLinkExcelService.createSixStageSteps({
      excelRowNumber: caseItem.excelRowNumber || 0,
      segment: details.segment || caseItem.segment || 'Tümü',
      requiresLogin: details.requiresLogin,
      authRequirementAmbiguous: details.authRequirementAmbiguous,
      maskedMsisdn: details.maskedTargetData,
      appLinkUri: appUri || undefined,
      deepLinkUri: deepUri || undefined,
      expectedDestination: details.expectedDestination || details.notes,
    });

    const executableItem: any = {
      id: caseItem.id,
      testCaseId: caseItem.testCaseId || caseItem.id,
      name: caseItem.name,
      originalCaseId: caseItem.originalCaseId,
      suiteId: caseItem.sourceSheet || 'SUITE',
      suiteName: caseItem.sourceSheet || 'SUITE',
      sourceSheet: caseItem.sourceSheet,
      excelRowNumber: caseItem.excelRowNumber,
      steps: initialSteps,
      targetData: details.maskedTargetData,
      appLinkUri: appUri || undefined,
      deepLinkUri: deepUri || undefined,
      expectedDestination: details.expectedDestination || details.notes,
      requiresLogin: details.requiresLogin,
      authRequirementAmbiguous: details.authRequirementAmbiguous,
      appLinkResult: details.appLinkResult || caseItem.appLinkResult,
      deepLinkResult: details.deepLinkResult || caseItem.deepLinkResult,
      overallResult: details.overallResult || caseItem.overallResult,
      status: 'RUNNING',
      deepLinkMeta: {
        shortUri: appUri || undefined,
        appUri: deepUri || undefined,
        appLinkUri: appUri || undefined,
        deepLinkUri: deepUri || undefined,
        activeUri: mode === 'APP_LINK' ? appUri : mode === 'DEEP_LINK' ? deepUri : appUri || deepUri,
        uriType: mode === 'APP_LINK' ? 'SHORT_LINK' : mode === 'DEEP_LINK' ? 'APP_LINK' : 'BOTH',
        segment: details.segment,
        notes: details.notes,
        expectedDestination: details.expectedDestination || details.notes,
        requiresLogin: details.requiresLogin,
        authRequirementAmbiguous: details.authRequirementAmbiguous,
        maskedTargetData: details.maskedTargetData,
        targetAccount: details.targetAccount,
        hasTargetDataPassword: details.hasTargetDataPassword,
        appLinkResult: details.appLinkResult || caseItem.appLinkResult,
        deepLinkResult: details.deepLinkResult || caseItem.deepLinkResult,
        overallResult: details.overallResult || caseItem.overallResult,
      },
    };

    setLiveStepsByCase((prev) => ({ ...prev, [caseItem.id]: [...initialSteps] }));

    await SessionPrerequisiteManager.executeDeepLinkCase(
      executableItem,
      selectedDevice!.id,
      { appName: 'TargetApp', packageName: targetPackage, platform: 'ANDROID' },
      {},
      undefined,
      {
        onCaseUpdate: (updated) => {
          if (updated.steps) {
            setLiveStepsByCase((prev) => ({ ...prev, [caseItem.id]: [...updated.steps] }));
          }
        },
      },
      mode
    );

    const updatedDetails = {
      ...details,
      authStatus: executableItem.deepLinkMeta?.authStatus,
      appLinkStatus: executableItem.appLinkResult?.status || details.appLinkStatus,
      appLinkDurationMs: executableItem.appLinkResult?.durationMs ?? details.appLinkDurationMs,
      appLinkError: executableItem.appLinkResult?.errorReason ?? details.appLinkError,
      appLinkResult: executableItem.appLinkResult || details.appLinkResult,
      deepLinkStatus: executableItem.deepLinkResult?.status || details.deepLinkStatus,
      deepLinkDurationMs: executableItem.deepLinkResult?.durationMs ?? details.deepLinkDurationMs,
      deepLinkError: executableItem.deepLinkResult?.errorReason ?? details.deepLinkError,
      deepLinkResult: executableItem.deepLinkResult || details.deepLinkResult,
      overallResult: executableItem.overallResult || details.overallResult,
    };

    if (onCaseUpdate) {
      onCaseUpdate({
        ...caseItem,
        appLinkResult: updatedDetails.appLinkResult,
        deepLinkResult: updatedDetails.deepLinkResult,
        overallResult: updatedDetails.overallResult,
        deepLinkDetails: updatedDetails,
      });
    }
  };

  const handleExecuteSingleCase = async (
    caseItem: TestCase,
    mode: 'APP_LINK' | 'DEEP_LINK' | 'BOTH'
  ) => {
    if (!selectedDevice) {
      setStatusNotice({
        type: 'error',
        text: 'Fiziksel Android cihaz bağlı veya seçili değil. Lütfen USB üzerinden bağlı cihazı seçin.',
      });
      return;
    }

    setStatusNotice(null);
    setRunningCaseId(caseItem.id);
    setRunningAction(mode);

    try {
      await executeCaseInternal(caseItem, mode);
    } catch (e: any) {
      setStatusNotice({
        type: 'error',
        text: `Test hatası (${caseItem.id}): ${e?.message || String(e)}`,
      });
    } finally {
      setRunningCaseId(null);
      setRunningAction(null);
    }
  };

  const handleRunAllSelected = async () => {
    if (selectedFilteredCases.length === 0) return;

    if (onRunSelectedCasesInStudio) {
      onRunSelectedCasesInStudio(selectedFilteredCases.map((c) => c.id));
      return;
    }

    if (!selectedDevice) {
      setStatusNotice({
        type: 'error',
        text: 'Seçili senaryoları koşturmak için bağlı bir Android cihaz seçmelisiniz.',
      });
      return;
    }

    setStatusNotice(null);
    setRunningAction('BATCH');
    try {
      for (const tc of selectedFilteredCases) {
        setRunningCaseId(tc.id);
        await executeCaseInternal(tc, 'BOTH');
      }
    } catch (e: any) {
      setStatusNotice({
        type: 'error',
        text: `Toplu koşum hatası: ${e?.message || String(e)}`,
      });
    } finally {
      setRunningCaseId(null);
      setRunningAction(null);
    }
  };

  const renderLinkStatusBadge = (status?: string, durationMs?: number, error?: string) => {
    const st = status || 'NOT_RUN';
    switch (st) {
      case 'PASS':
      case 'DESTINATION_VERIFIED':
        return (
          <span
            title="Hedef uygulama ve beklenen ekran doğrulandı"
            className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-mono font-bold inline-flex items-center gap-1"
          >
            <CheckCircle2 size={10} /> PASS {durationMs ? `(${durationMs}ms)` : ''}
          </span>
        );
      case 'NOT_APPLICABLE':
        return (
          <span className="px-2 py-0.5 rounded bg-slate-700/30 text-slate-400 border border-slate-600/40 text-[10px] font-mono font-semibold inline-flex items-center gap-1">
            N/A
          </span>
        );
      case 'NOT_RUN':
      case 'PENDING':
        return (
          <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-400 border border-[#303c4a] text-[10px] font-mono inline-flex items-center gap-1">
            <Clock size={10} /> NOT_RUN
          </span>
        );
      case 'BROWSER_FALLBACK':
        return (
          <span
            title={error || 'Tarayıcıya düştü'}
            className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-mono font-bold inline-flex items-center gap-1"
          >
            <Globe size={10} /> BROWSER_FALLBACK {durationMs ? `(${durationMs}ms)` : ''}
          </span>
        );
      case 'APP_CHOOSER_DISPLAYED':
        return (
          <span
            title={error || 'Uygulama seçici görüntülendi'}
            className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-mono font-bold inline-flex items-center gap-1"
          >
            <AlertTriangle size={10} /> APP_CHOOSER
          </span>
        );
      case 'LINK_RESOLUTION_FAILED':
        return (
          <span
            title={error || 'Intent çözümlenemedi'}
            className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30 text-[10px] font-mono font-bold inline-flex items-center gap-1"
          >
            <XCircle size={10} /> LINK_RESOLUTION_FAILED
          </span>
        );
      case 'WRONG_PACKAGE':
      case 'WRONG_DESTINATION':
      case 'ASSERTION_FAILED':
      case 'FAIL':
        return (
          <span
            title={error || st}
            className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30 text-[10px] font-mono font-bold inline-flex items-center gap-1"
          >
            <AlertTriangle size={10} /> {st} {durationMs ? `(${durationMs}ms)` : ''}
          </span>
        );
      case 'BLOCKED':
      case 'AUTH_PREREQUISITE_BLOCKED':
      case 'DEVICE_SETUP_BLOCKED':
        return (
          <span
            title={error || 'Ön koşul / Oturum engeli'}
            className="px-2 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/30 text-[10px] font-mono font-bold inline-flex items-center gap-1"
          >
            <Lock size={10} /> BLOCKED
          </span>
        );
      default:
        return (
          <span
            title={error}
            className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30 text-[10px] font-mono font-bold inline-flex items-center gap-1"
          >
            <XCircle size={10} /> {st}
          </span>
        );
    }
  };

  const renderOverallBadge = (overall?: string) => {
    const st = overall || 'NOT_RUN';
    if (st === 'PASS' || st === 'DESTINATION_VERIFIED') {
      return (
        <span className="px-2.5 py-1 rounded-md bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[11px] font-mono font-bold inline-flex items-center gap-1">
          <CheckCircle2 size={12} /> GENEL: PASS
        </span>
      );
    }
    if (st === 'FAIL') {
      return (
        <span className="px-2.5 py-1 rounded-md bg-red-500/20 text-red-300 border border-red-500/40 text-[11px] font-mono font-bold inline-flex items-center gap-1">
          <XCircle size={12} /> GENEL: FAIL
        </span>
      );
    }
    if (st === 'BLOCKED') {
      return (
        <span className="px-2.5 py-1 rounded-md bg-orange-500/20 text-orange-300 border border-orange-500/40 text-[11px] font-mono font-bold inline-flex items-center gap-1">
          <Lock size={12} /> GENEL: BLOCKED
        </span>
      );
    }
    if (st === 'NOT_APPLICABLE') {
      return (
        <span className="px-2.5 py-1 rounded-md bg-slate-700/30 text-slate-400 border border-slate-600/40 text-[11px] font-mono font-semibold inline-flex items-center gap-1">
          GENEL: N/A
        </span>
      );
    }
    return (
      <span className="px-2.5 py-1 rounded-md bg-[#161a22] text-[#8a95a5] border border-[#303c4a] text-[11px] font-mono inline-flex items-center gap-1">
        <Clock size={11} /> GENEL: NOT_RUN
      </span>
    );
  };

  const totalAppLinks = allCases.filter((c) => Boolean(c.deepLinkDetails?.shortUri || c.appLinkUri)).length;
  const totalDirectLinks = allCases.filter((c) => Boolean(c.deepLinkDetails?.directUri || c.deepLinkUri)).length;

  return (
    <div className="bg-[#161a22] p-5 rounded-xl border border-[#303c4a] space-y-4 select-none">
      {/* Top Bar: Title, Metrics & Run All Selected Cases */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[#303c4a] pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Link2 size={16} className="text-[#66fcf1]" />
            <h3 className="text-sm font-bold text-white tracking-tight">
              Kurumsal Deep Link & App Link Senaryoları
            </h3>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#0b0c10] text-[#66fcf1] border border-[#303c4a]">
              {allCases.length} Excel Satırı = {allCases.length} Test Senaryosu
            </span>
          </div>
          <p className="text-xs text-[#8a95a5] mt-0.5">
            Her Excel satırı için önce gerçek oturum ve hesap doğrulaması yapılır, ardından App Link ve Deep Link bağımsız test edilir.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap font-mono text-xs">
          <div className="px-2.5 py-1.5 rounded-lg bg-[#0b0c10] border border-[#303c4a] text-gray-300 flex items-center gap-1.5">
            <Globe size={12} className="text-teal-400" />
            <span>App Link:</span>
            <strong className="text-white">{totalAppLinks}</strong>
          </div>
          <div className="px-2.5 py-1.5 rounded-lg bg-[#0b0c10] border border-[#303c4a] text-gray-300 flex items-center gap-1.5">
            <ExternalLink size={12} className="text-cyan-400" />
            <span>Deep Link:</span>
            <strong className="text-white">{totalDirectLinks}</strong>
          </div>
          <button
            type="button"
            disabled={selectedFilteredCases.length === 0 || runningAction !== null}
            onClick={handleRunAllSelected}
            className="px-3.5 py-1.5 rounded-lg bg-[#66fcf1] hover:bg-[#45a29e] disabled:opacity-40 disabled:cursor-not-allowed text-black font-bold text-xs flex items-center gap-1.5 transition-all shadow-sm"
          >
            {runningAction === 'BATCH' ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Play size={13} fill="currentColor" />
            )}
            <span>Seçili Senaryoları Koştur ({selectedFilteredCases.length})</span>
          </button>
        </div>
      </div>

      {/* Status Notice Banner */}
      {statusNotice && (
        <div
          className={`p-3 rounded-lg border text-xs font-mono flex items-center justify-between gap-2 ${
            statusNotice.type === 'error'
              ? 'bg-red-500/10 border-red-500/30 text-red-300'
              : 'bg-cyan-500/10 border-cyan-500/30 text-cyan-300'
          }`}
        >
          <div className="flex items-center gap-2">
            <AlertTriangle size={14} className="shrink-0" />
            <span>{statusNotice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="text-[10px] underline hover:text-white"
          >
            Kapat
          </button>
        </div>
      )}

      {/* Filter, Select All & Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={toggleSelectAllFiltered}
            className="px-2.5 py-1 rounded bg-[#0b0c10] hover:bg-[#1f2833] text-gray-300 border border-[#303c4a] text-xs font-mono flex items-center gap-1.5 mr-1"
          >
            {filteredCases.length > 0 && filteredCases.every((c) => isCaseSelected(c.id)) ? (
              <CheckSquare size={12} className="text-[#66fcf1]" />
            ) : (
              <SquareIcon size={12} className="text-gray-400" />
            )}
            <span>Tümünü Seç</span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedSegment('ALL')}
            className={`px-2.5 py-1 rounded text-xs font-mono transition-all ${
              selectedSegment === 'ALL'
                ? 'bg-[#66fcf1] text-black font-bold'
                : 'bg-[#0b0c10] text-[#8a95a5] hover:text-white border border-[#303c4a]'
            }`}
          >
            Tümü ({allCases.length})
          </button>
          {segments.map((seg) => {
            const count = allCases.filter((c) => (c.deepLinkDetails?.segment || c.segment || 'Tümü') === seg).length;
            return (
              <button
                key={seg}
                type="button"
                onClick={() => setSelectedSegment(seg)}
                className={`px-2.5 py-1 rounded text-xs font-mono transition-all ${
                  selectedSegment === seg
                    ? 'bg-[#66fcf1] text-black font-bold'
                    : 'bg-[#0b0c10] text-[#8a95a5] hover:text-white border border-[#303c4a]'
                }`}
              >
                {seg} ({count})
              </button>
            );
          })}
        </div>

        <div className="relative min-w-[230px]">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Satır, URI, Notlar veya MSISDN ara..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[#303c4a] bg-[#0b0c10] text-xs font-mono text-white focus:outline-none focus:border-[#66fcf1]"
          />
        </div>
      </div>

      {/* Compact Scenario Cards */}
      <div className="space-y-2.5">
        {filteredCases.map((c) => {
          const details = c.deepLinkDetails;
          const appUri = details?.appLinkUri || details?.shortUri || c.appLinkUri || '';
          const deepUri = details?.deepLinkUri || details?.directUri || c.deepLinkUri || '';
          const hasShortUri = Boolean(appUri);
          const hasDirectUri = Boolean(deepUri);
          const isRunningThis = runningCaseId === c.id;
          const isDetailsOpen = Boolean(expandedDetailsIds[c.id]);
          const selected = isCaseSelected(c.id);
          const liveSteps = liveStepsByCase[c.id];

          const appRes = details?.appLinkResult || c.appLinkResult;
          const deepRes = details?.deepLinkResult || c.deepLinkResult;
          const overall = (details?.overallResult || c.overallResult || 'NOT_RUN') as string;

          return (
            <div
              key={c.id}
              className={`rounded-xl border transition-all p-3.5 space-y-3 ${
                isRunningThis
                  ? 'bg-[#0b0c10] border-[#66fcf1] shadow-md shadow-[#66fcf1]/10'
                  : 'bg-[#0b0c10] border-[#303c4a] hover:border-[#4b5d73]'
              }`}
            >
              {/* Row 1: Case Header + Metadata + Overall Status */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => toggleSelectCase(c.id)}
                    className="mt-0.5 text-gray-400 hover:text-[#66fcf1] shrink-0"
                    title="Senaryoyu toplu koşuma dahil et / çıkar"
                  >
                    {selected ? (
                      <CheckSquare size={15} className="text-[#66fcf1]" />
                    ) : (
                      <SquareIcon size={15} />
                    )}
                  </button>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap font-mono text-[11px]">
                      <span className="font-bold text-[#66fcf1]">#{c.id}</span>
                      {c.excelRowNumber && (
                        <span className="px-1.5 py-0.5 rounded bg-[#161a22] text-gray-300 border border-[#303c4a]">
                          Excel Satır {c.excelRowNumber}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded bg-purple-500/15 text-purple-300 border border-purple-500/30 font-semibold">
                        {details?.segment || c.segment || 'Tümü'}
                      </span>

                      {details?.authRequirementAmbiguous ? (
                        <span className="px-2 py-0.5 rounded bg-orange-500/15 text-orange-300 border border-orange-500/30 flex items-center gap-1 font-semibold">
                          <AlertTriangle size={10} /> Auth Yapılandırması Gerekli
                        </span>
                      ) : details?.requiresLogin ? (
                        <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 flex items-center gap-1 font-semibold">
                          <Lock size={10} /> Giriş Gerekli
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 flex items-center gap-1 font-semibold">
                          <ShieldCheck size={10} /> NON_LOGIN
                        </span>
                      )}

                      {details?.maskedTargetData && (
                        <span
                          title="Maskeli Target Data (MSISDN)"
                          className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-bold"
                        >
                          Hesap: {details.maskedTargetData}
                        </span>
                      )}

                      {details?.hasTargetDataPassword && (
                        <span
                          title="Target Data Password (OTP) bellekte hazır, dışa aktarılmaz"
                          className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-[#303c4a] flex items-center gap-1"
                        >
                          <KeyRound size={10} className="text-amber-400" /> OTP: ******
                        </span>
                      )}

                      {details?.authStatus && (
                        <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                          Oturum: {details.authStatus}
                        </span>
                      )}
                    </div>

                    {/* Expected Destination from Notlar */}
                    <div className="text-xs text-gray-200">
                      <span className="text-[#8a95a5] mr-1.5">Beklenen Hedef (Notlar):</span>
                      <strong className="text-white font-medium">
                        {details?.notes || c.expectedDestination || 'Belirtilmemiş'}
                      </strong>
                    </div>
                  </div>
                </div>

                {/* Overall Case Outcome Badge */}
                <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                  {renderOverallBadge(overall)}
                </div>
              </div>

              {/* Row 2: Two Independent Link Rows + Action Controls */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 pt-1">
                {/* 1. App Link Box */}
                <div className="p-2.5 rounded-lg bg-[#161a22] border border-[#303c4a]/80 flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono font-bold text-teal-300 flex items-center gap-1">
                      <Globe size={11} /> APP LINK (Deeplink/Link)
                    </span>
                    {renderLinkStatusBadge(
                      appRes?.status || details?.appLinkStatus,
                      appRes?.durationMs || details?.appLinkDurationMs,
                      appRes?.errorReason || details?.appLinkError
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    {hasShortUri ? (
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <span className="text-xs font-mono text-[#66fcf1] truncate" title={appUri}>
                          {appUri}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopy(appUri, `${c.id}-short`)}
                          className="p-1 text-gray-400 hover:text-white shrink-0"
                          title="App Link Kopyala"
                        >
                          {copiedLink === `${c.id}-short` ? (
                            <Check size={11} className="text-emerald-400" />
                          ) : (
                            <Copy size={11} />
                          )}
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs font-mono text-gray-500 italic">N/A (Tanımlı Değil)</span>
                    )}

                    <button
                      type="button"
                      disabled={!hasShortUri || isRunningThis}
                      onClick={() => handleExecuteSingleCase(c, 'APP_LINK')}
                      className="px-2.5 py-1 rounded bg-teal-500/20 hover:bg-teal-500/30 disabled:opacity-40 disabled:cursor-not-allowed text-teal-300 border border-teal-500/40 text-[11px] font-mono font-bold flex items-center gap-1 shrink-0 transition-all"
                    >
                      {isRunningThis && runningAction === 'APP_LINK' ? (
                        <Loader2 size={11} className="animate-spin" />
                      ) : (
                        <Play size={10} fill="currentColor" />
                      )}
                      <span>Test App Link</span>
                    </button>
                  </div>
                </div>

                {/* 2. Deep Link Box */}
                <div className="p-2.5 rounded-lg bg-[#161a22] border border-[#303c4a]/80 flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono font-bold text-cyan-300 flex items-center gap-1">
                      <ExternalLink size={11} /> DEEP LINK (Deeplink)
                    </span>
                    {renderLinkStatusBadge(
                      deepRes?.status || details?.deepLinkStatus,
                      deepRes?.durationMs || details?.deepLinkDurationMs,
                      deepRes?.errorReason || details?.deepLinkError
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    {hasDirectUri ? (
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <span className="text-xs font-mono text-[#66fcf1] truncate" title={deepUri}>
                          {deepUri}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopy(deepUri, `${c.id}-direct`)}
                          className="p-1 text-gray-400 hover:text-white shrink-0"
                          title="Deep Link Kopyala"
                        >
                          {copiedLink === `${c.id}-direct` ? (
                            <Check size={11} className="text-emerald-400" />
                          ) : (
                            <Copy size={11} />
                          )}
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs font-mono text-gray-500 italic">N/A (Tanımlı Değil)</span>
                    )}

                    <button
                      type="button"
                      disabled={!hasDirectUri || isRunningThis}
                      onClick={() => handleExecuteSingleCase(c, 'DEEP_LINK')}
                      className="px-2.5 py-1 rounded bg-cyan-500/20 hover:bg-cyan-500/30 disabled:opacity-40 disabled:cursor-not-allowed text-cyan-300 border border-cyan-500/40 text-[11px] font-mono font-bold flex items-center gap-1 shrink-0 transition-all"
                    >
                      {isRunningThis && runningAction === 'DEEP_LINK' ? (
                        <Loader2 size={11} className="animate-spin" />
                      ) : (
                        <Play size={10} fill="currentColor" />
                      )}
                      <span>Test Deep Link</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Row 3: Six-Stage Progression Bar & Test Both / Details Toggle */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 border-t border-[#303c4a]/50">
                {/* 6-Stage Compact Live Progression */}
                <div className="flex items-center gap-1 flex-wrap text-[10px] font-mono">
                  {SIX_STAGES.map((stageLabel, idx) => {
                    const st = liveSteps?.[idx]?.status || 'PENDING';
                    const badgeCls =
                      st === 'PASS'
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                        : st === 'RUNNING'
                        ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40 animate-pulse'
                        : st === 'FAIL'
                        ? 'bg-red-500/20 text-red-300 border-red-500/40'
                        : st === 'BLOCKED'
                        ? 'bg-orange-500/20 text-orange-300 border-orange-500/40'
                        : st === 'SKIPPED'
                        ? 'bg-slate-800 text-slate-500 border-slate-700'
                        : 'bg-[#161a22] text-gray-400 border-[#303c4a]';
                    return (
                      <span
                        key={stageLabel}
                        title={liveSteps?.[idx]?.errorMessage || stageLabel}
                        className={`px-1.5 py-0.5 rounded border ${badgeCls}`}
                      >
                        {stageLabel}
                      </span>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                  <button
                    type="button"
                    onClick={() => toggleTechnicalDetails(c.id)}
                    className="px-2.5 py-1 rounded bg-[#161a22] hover:bg-[#1f2833] text-gray-300 border border-[#303c4a] text-[11px] font-mono flex items-center gap-1"
                  >
                    {isDetailsOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    <span>Kanıt & Detaylar</span>
                  </button>

                  <button
                    type="button"
                    disabled={(!hasShortUri && !hasDirectUri) || isRunningThis}
                    onClick={() => handleExecuteSingleCase(c, 'BOTH')}
                    className="px-3 py-1 rounded bg-[#66fcf1]/15 hover:bg-[#66fcf1]/25 disabled:opacity-40 disabled:cursor-not-allowed text-[#66fcf1] border border-[#66fcf1]/40 text-[11px] font-mono font-bold flex items-center gap-1.5 transition-all"
                  >
                    {isRunningThis && runningAction === 'BOTH' ? (
                      <Loader2 size={11} className="animate-spin" />
                    ) : (
                      <Play size={11} fill="currentColor" />
                    )}
                    <span>İkisini Test Et</span>
                  </button>
                </div>
              </div>

              {/* Expandable Evidence & Technical Details */}
              {isDetailsOpen && (
                <div className="p-3 rounded-lg bg-[#161a22] border border-[#303c4a] text-[11px] font-mono space-y-2">
                  <div className="flex items-center gap-1.5 text-white font-bold">
                    <Activity size={12} className="text-[#66fcf1]" />
                    <span>Teknik Kanıt ve Çözümleme Detayları (Satır {c.excelRowNumber})</span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    <div className="p-2 rounded bg-[#0b0c10] border border-[#303c4a]/60 space-y-1">
                      <div className="text-teal-300 font-bold">App Link Teknik Özeti</div>
                      <div className="text-gray-300">Durum: <strong className="text-white">{appRes?.status || details?.appLinkStatus || 'NOT_RUN'}</strong></div>
                      <div className="text-gray-300">Süre: <strong className="text-white">{appRes?.durationMs ?? details?.appLinkDurationMs ?? 0} ms</strong></div>
                      <div className="text-gray-300">Ön Plan Paket: <strong className="text-white">{appRes?.foregroundPackage || '—'}</strong></div>
                      <div className="text-gray-300">Çözümlenen Aktivite: <strong className="text-white">{appRes?.resolvedActivity || '—'}</strong></div>
                      {appRes?.destinationReason && (
                        <div className="text-emerald-300">Hedef Doğrulama: {appRes.destinationReason}</div>
                      )}
                      {(appRes?.errorReason || details?.appLinkError) && (
                        <div className="text-red-300">Hata Nedeni: {appRes?.errorReason || details?.appLinkError}</div>
                      )}
                      {appRes?.screenshotPath && (
                        <div className="text-cyan-300 truncate">Kanıt: {appRes.screenshotPath}</div>
                      )}
                    </div>

                    <div className="p-2 rounded bg-[#0b0c10] border border-[#303c4a]/60 space-y-1">
                      <div className="text-cyan-300 font-bold">Deep Link Teknik Özeti</div>
                      <div className="text-gray-300">Durum: <strong className="text-white">{deepRes?.status || details?.deepLinkStatus || 'NOT_RUN'}</strong></div>
                      <div className="text-gray-300">Süre: <strong className="text-white">{deepRes?.durationMs ?? details?.deepLinkDurationMs ?? 0} ms</strong></div>
                      <div className="text-gray-300">Ön Plan Paket: <strong className="text-white">{deepRes?.foregroundPackage || '—'}</strong></div>
                      <div className="text-gray-300">Çözümlenen Aktivite: <strong className="text-white">{deepRes?.resolvedActivity || '—'}</strong></div>
                      {deepRes?.destinationReason && (
                        <div className="text-emerald-300">Hedef Doğrulama: {deepRes.destinationReason}</div>
                      )}
                      {(deepRes?.errorReason || details?.deepLinkError) && (
                        <div className="text-red-300">Hata Nedeni: {deepRes?.errorReason || details?.deepLinkError}</div>
                      )}
                      {deepRes?.targetedPackageDiagnostic && (
                        <div className="text-amber-300">Intent Tanısı: {deepRes.targetedPackageDiagnostic}</div>
                      )}
                      {deepRes?.screenshotPath && (
                        <div className="text-cyan-300 truncate">Kanıt: {deepRes.screenshotPath}</div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
