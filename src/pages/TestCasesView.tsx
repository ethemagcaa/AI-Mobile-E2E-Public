import React, { useState, useMemo } from 'react';
import {
  Layers,
  Search,
  Database,
  FileSpreadsheet,
  Filter,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Play,
  ChevronsUpDown,
} from 'lucide-react';
import { NormalizedTestPlan, TestSuite, TestCase, TestStep } from '../types/excel';
import { TestRunSession } from '../types/runner';

interface TestCasesViewProps {
  currentTestPlan: NormalizedTestPlan | null;
  testRunSession?: TestRunSession | null;
  onNewTest: () => void;
  onOpenLiveStudio: () => void;
}

export const TestCasesView: React.FC<TestCasesViewProps> = ({
  currentTestPlan,
  testRunSession,
  onNewTest,
  onOpenLiveStudio,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSuiteName, setSelectedSuiteName] = useState<string>('ALL');
  const [expandedSuiteIds, setExpandedSuiteIds] = useState<Record<string, boolean>>({});
  const [expandedCaseIds, setExpandedCaseIds] = useState<Record<string, boolean>>({});

  // 1. Gather all suites and fallback to testRunSession if needed
  const suites: TestSuite[] = useMemo(() => {
    if (currentTestPlan?.suites && currentTestPlan.suites.length > 0) {
      return currentTestPlan.suites;
    }
    if (testRunSession?.suites && testRunSession.suites.length > 0) {
      return testRunSession.suites;
    }
    if (testRunSession?.testCases && testRunSession.testCases.length > 0) {
      // Synthesize suite from testCases
      const sheetMap = new Map<string, typeof testRunSession.testCases>();
      for (const tc of testRunSession.testCases) {
        const sheet = tc.sourceSheet || tc.suiteName || 'Test Suite';
        if (!sheetMap.has(sheet)) sheetMap.set(sheet, []);
        sheetMap.get(sheet)!.push(tc);
      }
      return Array.from(sheetMap.entries()).map(([sheetName, cases]) => ({
        id: sheetName,
        name: sheetName,
        sourceSheet: sheetName,
        cases: cases as any,
      }));
    }
    return [];
  }, [currentTestPlan, testRunSession]);

  // Helper to resolve live status of a case from active session
  const getCaseStatus = (tcId: string, sheetName?: string) => {
    if (!testRunSession?.testCases) return null;
    const match =
      testRunSession.testCases.find(
        (c) =>
          (c.id === tcId || c.id === `${sheetName}#${tcId}`) &&
          (!sheetName || c.sourceSheet === sheetName || c.suiteName === sheetName)
      ) || testRunSession.testCases.find((c) => c.id === tcId);
    return match?.status || null;
  };

  // Helper to mask sensitive test data
  const maskTargetData = (data?: string): string => {
    if (!data || !data.trim()) return '';
    const trimmed = data.trim();
    if (trimmed.length <= 4) return '****';
    if (trimmed.length <= 7) return `${trimmed.slice(0, 2)}***${trimmed.slice(-2)}`;
    return `${trimmed.slice(0, 3)}****${trimmed.slice(-3)}`;
  };

  // Filter and group cases by suite
  const groupedSuites = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();

    return suites
      .filter((s: TestSuite) => selectedSuiteName === 'ALL' || s.sourceSheet === selectedSuiteName || s.name === selectedSuiteName)
      .map((suite: TestSuite) => {
        const matchingCases = suite.cases.filter((tc: TestCase) => {
          if (!q) return true;
          const matchId = tc.id.toLowerCase().includes(q);
          const matchName = tc.name.toLowerCase().includes(q);
          const matchData = tc.targetData && tc.targetData.toLowerCase().includes(q);
          const matchSteps = tc.steps.some(
            (st: TestStep) =>
              st.originalActionText.toLowerCase().includes(q) ||
              (st.originalExpectedResult && st.originalExpectedResult.toLowerCase().includes(q))
          );
          return matchId || matchName || matchData || matchSteps;
        });

        // Compute summary metrics for this suite
        let passed = 0;
        let failed = 0;
        let blocked = 0;
        for (const tc of suite.cases) {
          const st = getCaseStatus(tc.id, suite.sourceSheet);
          if (st === 'PASS') passed++;
          else if (st === 'FAIL' || st === 'ERROR') failed++;
          else if (st === 'BLOCKED') blocked++;
        }

        return {
          suite,
          matchingCases,
          totalCases: suite.cases.length,
          stats: {
            passed,
            failed,
            blocked,
            hasResults: passed > 0 || failed > 0 || blocked > 0,
          },
        };
      })
      .filter((group) => !q || group.matchingCases.length > 0);
  }, [suites, selectedSuiteName, searchQuery, testRunSession]);

  const totalAllCases = useMemo(() => {
    return suites.reduce((acc, s) => acc + s.cases.length, 0);
  }, [suites]);

  const totalMatchingCases = useMemo(() => {
    return groupedSuites.reduce((acc, g) => acc + g.matchingCases.length, 0);
  }, [groupedSuites]);

  // Accordion toggles
  const toggleSuite = (sheetKey: string) => {
    setExpandedSuiteIds((prev) => ({
      ...prev,
      [sheetKey]: !(prev[sheetKey] ?? false),
    }));
  };

  const toggleCase = (caseKey: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setExpandedCaseIds((prev) => ({
      ...prev,
      [caseKey]: !(prev[caseKey] ?? false),
    }));
  };

  const handleExpandAllSuites = (expand: boolean) => {
    const updated: Record<string, boolean> = {};
    for (const g of groupedSuites) {
      updated[g.suite.sourceSheet] = expand;
    }
    setExpandedSuiteIds(updated);
  };

  return (
    <div className="p-8 max-w-6xl mx-auto animate-fade-in select-none space-y-6">
      {/* Header */}
      <div className="flex items-end justify-between border-b border-[#303c4a] pb-4">
        <div>
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-[#66fcf1]/10 text-[#66fcf1] border border-[#66fcf1]/30">
              <Layers size={22} />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-white tracking-tight">Test Senaryoları</h1>
              <p className="text-xs text-[#8a95a5]">
                İçe aktarılan Excel test planları, adımlar, beklenen sonuçlar ve hedef veriler
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={onOpenLiveStudio}
            className="flex items-center gap-1.5 bg-[#1f2833] hover:bg-[#303c4a] text-[#66fcf1] border border-[#303c4a] px-3.5 py-2 rounded-lg text-xs font-semibold transition-all"
          >
            <Play size={13} fill="currentColor" />
            <span>Live Studio'da Çalıştır</span>
          </button>

          <button
            onClick={onNewTest}
            className="flex items-center gap-2 bg-[#66fcf1] hover:bg-[#45a29e] text-black px-4 py-2 rounded-lg font-bold text-xs shadow-md shadow-[#66fcf1]/20 transition-all"
          >
            <FileSpreadsheet size={14} />
            <span>Yeni Excel İçe Aktar</span>
          </button>
        </div>
      </div>

      {suites.length === 0 ? (
        <div className="p-12 text-center rounded-xl bg-[#161a22] border border-[#303c4a] space-y-4 shadow-xl">
          <FileSpreadsheet size={40} className="text-[#8a95a5] mx-auto opacity-50" />
          <h3 className="text-base font-bold text-white">Yüklü Test Senaryosu Yok</h3>
          <p className="text-xs text-[#8a95a5] max-w-md mx-auto leading-relaxed">
            Henüz bir Excel test planı içe aktarılmadı. Bir test süiti yükleyerek senaryoları görüntüleyebilir ve çalıştırabilirsiniz.
          </p>
          <button
            onClick={onNewTest}
            className="px-5 py-2.5 rounded-lg bg-[#66fcf1] hover:bg-[#45a29e] text-black font-bold text-xs transition-all shadow-lg shadow-[#66fcf1]/20"
          >
            Excel Test Planı Yükle
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Controls Bar: Search & Suite Filter Tabs */}
          <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
            <div className="relative flex-1 w-full sm:max-w-md">
              <Search size={14} className="text-[#8a95a5] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Senaryo no, başlık, aksiyon veya veri ara..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-[#161a22] border border-[#303c4a] rounded-lg pl-9 pr-3 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#66fcf1]"
              />
            </div>

            <div className="flex items-center gap-2 self-start sm:self-auto overflow-x-auto w-full sm:w-auto">
              <Filter size={14} className="text-[#8a95a5] shrink-0" />
              <button
                onClick={() => setSelectedSuiteName('ALL')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                  selectedSuiteName === 'ALL'
                    ? 'bg-[#66fcf1] text-black font-bold shadow-sm'
                    : 'bg-[#161a22] text-[#8a95a5] hover:text-white border border-[#303c4a]'
                }`}
              >
                Tümü ({totalAllCases})
              </button>
              {suites.map((s) => (
                <button
                  key={s.sourceSheet}
                  onClick={() => setSelectedSuiteName(s.sourceSheet)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                    selectedSuiteName === s.sourceSheet
                      ? 'bg-[#66fcf1] text-black font-bold shadow-sm'
                      : 'bg-[#161a22] text-[#8a95a5] hover:text-white border border-[#303c4a]'
                  }`}
                >
                  {s.name} ({s.cases.length})
                </button>
              ))}
            </div>
          </div>

          {/* Quick Accordion Toggles & Stats Bar */}
          <div className="flex items-center justify-between px-1 text-xs text-[#8a95a5]">
            <div className="flex items-center gap-2">
              <span>
                {searchQuery.trim()
                  ? `Filtrelenen: ${totalMatchingCases} / ${totalAllCases} Senaryo`
                  : `Toplam: ${totalAllCases} Senaryo (${groupedSuites.length} Süit)`}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => handleExpandAllSuites(true)}
                className="text-[11px] font-mono text-[#8a95a5] hover:text-[#66fcf1] transition-colors flex items-center gap-1"
              >
                <ChevronsUpDown size={12} />
                <span>Tümünü Genişlet</span>
              </button>
              <span className="text-[#303c4a]">|</span>
              <button
                onClick={() => handleExpandAllSuites(false)}
                className="text-[11px] font-mono text-[#8a95a5] hover:text-white transition-colors"
              >
                Tümünü Daralt
              </button>
            </div>
          </div>

          {/* Grouped Accordion Suites List */}
          <div className="space-y-3">
            {groupedSuites.map(({ suite, matchingCases, totalCases, stats }) => {
              // When searching, auto-expand if matching cases exist, otherwise default to collapsed
              const isSuiteExpanded = expandedSuiteIds[suite.sourceSheet] ?? (searchQuery.trim().length > 0);

              return (
                <div
                  key={suite.sourceSheet}
                  className="rounded-xl bg-[#161a22] border border-[#303c4a] overflow-hidden shadow-lg transition-all"
                >
                  {/* Suite Accordion Group Header */}
                  <div
                    onClick={() => toggleSuite(suite.sourceSheet)}
                    className="p-3.5 bg-[#0e1217] hover:bg-[#1f2833]/80 cursor-pointer flex items-center justify-between border-b border-[#303c4a]/50 transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="p-1 text-[#8a95a5] hover:text-[#66fcf1] shrink-0">
                        {isSuiteExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                      </div>

                      <FileSpreadsheet size={16} className="text-[#66fcf1] shrink-0" />

                      <div className="flex items-center gap-2 truncate">
                        <span className="text-sm font-bold text-white truncate">
                          {suite.name}
                        </span>
                        <span className="text-[10px] font-mono text-cyan-300 px-2 py-0.5 rounded bg-[#1f2833] border border-[#303c4a] shrink-0">
                          {matchingCases.length !== totalCases
                            ? `${matchingCases.length}/${totalCases} Senaryo`
                            : `${totalCases} Senaryo`}
                        </span>
                      </div>
                    </div>

                    {/* Suite Results Badge (PASS/FAIL Summary from session) */}
                    <div className="flex items-center gap-2 shrink-0 font-mono text-[10px]">
                      {stats.hasResults ? (
                        <>
                          {stats.passed > 0 && (
                            <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold flex items-center gap-1">
                              <CheckCircle2 size={11} /> {stats.passed} PASS
                            </span>
                          )}
                          {stats.failed > 0 && (
                            <span className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30 font-bold flex items-center gap-1">
                              <XCircle size={11} /> {stats.failed} FAIL
                            </span>
                          )}
                          {stats.blocked > 0 && (
                            <span className="px-2 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/30 font-bold flex items-center gap-1">
                              <AlertCircle size={11} /> {stats.blocked} BLOCKED
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-[#8a95a5] text-[11px] font-sans">
                          {isSuiteExpanded ? 'Daraltmak için tıkla' : 'Genişletmek için tıkla'}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Suite Cases List (Visible When Suite is Expanded) */}
                  {isSuiteExpanded && (
                    <div className="divide-y divide-[#303c4a]/40 bg-[#141922]">
                      {matchingCases.length === 0 ? (
                        <div className="p-4 text-center text-xs text-gray-500 italic">
                          Bu grupta aramayla eşleşen senaryo bulunamadı.
                        </div>
                      ) : (
                        matchingCases.map((tc: TestCase, idx: number) => {
                          const caseKey = `${suite.sourceSheet}-${tc.id}-${idx}`;
                          const isCaseExpanded = expandedCaseIds[caseKey] ?? false;
                          const caseStatus = getCaseStatus(tc.id, suite.sourceSheet);

                          return (
                            <div key={caseKey} className="transition-colors hover:bg-[#181f2a]">
                              {/* Compact Case Row */}
                              <div
                                onClick={(e) => toggleCase(caseKey, e)}
                                className="px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer text-xs"
                              >
                                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                  <button
                                    onClick={(e) => toggleCase(caseKey, e)}
                                    className="p-0.5 text-[#8a95a5] hover:text-[#66fcf1] shrink-0"
                                    title={isCaseExpanded ? 'Detayları gizle' : 'Detayları göster'}
                                  >
                                    {isCaseExpanded ? (
                                      <ChevronDown size={14} />
                                    ) : (
                                      <ChevronRight size={14} />
                                    )}
                                  </button>

                                  <span className="font-mono text-xs font-bold text-[#66fcf1] shrink-0">
                                    #{tc.id}
                                  </span>

                                  <span className="font-medium text-white truncate text-[11px]">
                                    {tc.name}
                                  </span>

                                  {/* First step brief preview */}
                                  {tc.steps[0] && !isCaseExpanded && (
                                    <span className="text-[10px] text-[#8a95a5] truncate hidden md:inline max-w-xs font-sans">
                                      • {tc.steps[0].originalActionText}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-2 shrink-0 font-mono text-[10px]">
                                  {/* Masked Target Data Chip */}
                                  {tc.targetData && tc.targetData.trim().length > 0 && (
                                    <div
                                      className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#0b0c10] border border-[#303c4a] text-cyan-300"
                                      title="Hedef Test Verisi"
                                    >
                                      <Database size={10} className="text-cyan-400" />
                                      <span>{maskTargetData(tc.targetData)}</span>
                                    </div>
                                  )}

                                  <span className="text-[#8a95a5] px-1.5 py-0.5 rounded bg-[#0b0c10]">
                                    {tc.steps.length} Adım
                                  </span>

                                  {/* Status Badge */}
                                  {caseStatus && (
                                    <span
                                      className={`px-2 py-0.5 rounded font-bold ${
                                        caseStatus === 'PASS'
                                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                          : caseStatus === 'FAIL' || caseStatus === 'ERROR'
                                          ? 'bg-red-500/20 text-red-300 border border-red-500/30'
                                          : caseStatus === 'BLOCKED'
                                          ? 'bg-orange-500/20 text-orange-300 border border-orange-500/30'
                                          : 'bg-gray-800 text-gray-400'
                                      }`}
                                    >
                                      {caseStatus}
                                    </span>
                                  )}
                                </div>
                              </div>

                              {/* Nested Case Details Accordion */}
                              {isCaseExpanded && (
                                <div className="px-5 pb-3.5 pt-1 bg-[#0b0c10]/70 border-t border-[#303c4a]/30 space-y-2 animate-fade-in text-xs">
                                  {/* Case Description or Precondition */}
                                  {tc.description && (
                                    <p className="text-[11px] text-gray-400 leading-relaxed font-sans">
                                      {tc.description}
                                    </p>
                                  )}

                                  {tc.precondition && (
                                    <div className="text-[10px] text-amber-300/80 font-mono">
                                      Önkoşul: {tc.precondition}
                                    </div>
                                  )}

                                  {/* Target Data Full Card if present */}
                                  {tc.targetData && tc.targetData.trim().length > 0 && (
                                    <div className="flex items-center gap-2 p-1.5 rounded bg-[#161a22] border border-cyan-500/30 font-mono text-[11px] text-cyan-300">
                                      <Database size={12} className="text-cyan-400" />
                                      <span className="text-gray-400">Excel Hedef Veri:</span>
                                      <span className="font-bold">{maskTargetData(tc.targetData)}</span>
                                      <span className="text-[9px] text-gray-500 ml-auto">(Güvenli maskeleme uygulandı)</span>
                                    </div>
                                  )}

                                  {/* Ordered Step Details */}
                                  <div className="space-y-1.5 pl-2 border-l-2 border-[#66fcf1]/40 pt-1">
                                    {tc.steps.map((st: TestStep, sIdx: number) => (
                                      <div
                                        key={sIdx}
                                        className="p-2 rounded bg-[#141922] border border-[#303c4a]/40 space-y-1"
                                      >
                                        <div className="flex items-start gap-2">
                                          <span className="font-mono text-[10px] font-bold text-[#8a95a5] px-1 py-0.2 rounded bg-[#0b0c10] shrink-0">
                                            #{st.order || sIdx + 1}
                                          </span>
                                          <span className="text-gray-200 text-[11px] leading-snug">
                                            {st.originalActionText}
                                          </span>
                                        </div>

                                        {st.originalExpectedResult && (
                                          <div className="pl-5 text-[10px] text-emerald-400 flex items-start gap-1 font-mono">
                                            <CheckCircle2 size={11} className="shrink-0 mt-0.5" />
                                            <span>{st.originalExpectedResult}</span>
                                          </div>
                                        )}

                                        {st.targetData && st.targetData !== tc.targetData && (
                                          <div className="pl-5 text-[10px] text-cyan-300/90 font-mono">
                                            Adım Verisi: {maskTargetData(st.targetData)}
                                          </div>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
