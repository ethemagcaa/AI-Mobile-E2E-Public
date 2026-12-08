import React, { useState, useEffect, useMemo } from 'react';
import { TestSuite, TestDataRecord } from '../../types/excel';
import { ExcelService } from '../../services/excelService';
import { CompiledCase, CompiledPlan } from '../../engine/dsl/types';
import { ScenarioCompiler, computeHash } from '../../engine/compiler/scenarioCompiler';
import { computeCaseReadiness } from '../../engine/compiler/planLinter';
import { CompiledCaseView } from './CompiledCaseView';
import {
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  Database,
  CheckCircle,
  AlertTriangle,
  HelpCircle,
  Edit3,
  Sparkles,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';

interface RealTestCasePreviewProps {
  suites: TestSuite[];
  selectedSuiteNames: string[];
  testData: TestDataRecord[];
  onUpdateSuiteDataBinding: (suiteSourceSheet: string, dataKey?: string) => void;
  compiledPlan?: CompiledPlan;
  onPlanChange?: (plan: CompiledPlan) => void;
}

export const RealTestCasePreview: React.FC<RealTestCasePreviewProps> = ({
  suites,
  selectedSuiteNames,
  testData,
  onUpdateSuiteDataBinding,
  compiledPlan,
  onPlanChange,
}) => {
  // Filter suites by selected names
  const activeSuites = suites.filter((s) => selectedSuiteNames.includes(s.sourceSheet));

  const [expandedSuites, setExpandedSuites] = useState<Record<string, boolean>>({});
  const [expandedCases, setExpandedCases] = useState<Record<string, boolean>>({});
  const [editingBindingSuite, setEditingBindingSuite] = useState<string | null>(null);

  // Local state for compiled plan
  const [localPlan, setLocalPlan] = useState<CompiledPlan | null>(compiledPlan || null);
  const [isFromCache, setIsFromCache] = useState(false);
  const [manuallyEditedCaseIds, setManuallyEditedCaseIds] = useState<Set<string>>(new Set());
  const [isCompilingAll, setIsCompilingAll] = useState(false);
  const [compilingCaseId, setCompilingCaseId] = useState<string | null>(null);
  const [compileProgress, setCompileProgress] = useState<{ current: number; total: number; currentTitle?: string } | null>(null);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [showPreserveModal, setShowPreserveModal] = useState(false);

  const toggleSuite = (id: string) => {
    setExpandedSuites((prev) => ({ ...prev, [id]: !(prev[id] ?? true) }));
  };

  const toggleCase = (id: string) => {
    setExpandedCases((prev) => ({ ...prev, [id]: !(prev[id] ?? true) }));
  };

  // Extract raw flat cases for active suites
  const rawFlatCases = activeSuites.flatMap((suite) =>
    suite.cases.map((c) => {
      const stepText = c.steps.map((s) => s.originalActionText).join('. ');
      const expectedText = c.steps.map((s) => s.originalExpectedResult).filter(Boolean).join('. ');
      const targetDataText = c.targetData || '';
      const dataKeys: string[] = [];
      if (targetDataText && targetDataText !== '—' && targetDataText !== '-') {
        const parts = targetDataText.split(/[,;\n]+/);
        for (const p of parts) {
          const cleanKey = p.split('=')[0].trim();
          if (cleanKey && /^[A-Z_][A-Z0-9_]*$/.test(cleanKey) && !dataKeys.includes(cleanKey)) {
            dataKeys.push(cleanKey);
          }
        }
      }
      return {
        id: `${suite.sourceSheet}#${c.id}`,
        title: c.name || c.id,
        stepText,
        expectedText,
        targetDataText,
        dataKeys,
      };
    })
  );

  // On mount or rawFlatCases change, check if plan is cached
  useEffect(() => {
    if (rawFlatCases.length === 0) return;
    computeHash(rawFlatCases).then((hash) => {
      const cached = ScenarioCompiler.loadCachedPlan(hash);
      if (cached) {
        setLocalPlan(cached);
        setIsFromCache(true);
        if (onPlanChange) onPlanChange(cached);
      }
    });
  }, [activeSuites.length, rawFlatCases.length]);

  const handleCompileAllClick = () => {
    if (rawFlatCases.length === 0) return;
    setCompileError(null);
    if (manuallyEditedCaseIds.size > 0 && localPlan?.cases) {
      setShowPreserveModal(true);
    } else {
      startCompileSuite(false);
    }
  };

  const startCompileSuite = async (preserveManualEdits: boolean) => {
    setShowPreserveModal(false);
    setCompileError(null);
    setIsCompilingAll(true);
    setCompileProgress({ current: 0, total: rawFlatCases.length });

    try {
      let preservedCases: CompiledCase[] = [];
      if (preserveManualEdits && localPlan?.cases) {
        preservedCases = localPlan.cases.filter((c) => manuallyEditedCaseIds.has(c.id));
      } else {
        setManuallyEditedCaseIds(new Set());
      }

      const plan = await ScenarioCompiler.compileSuite(
        rawFlatCases,
        {
          bypassCache: true,
          onProgress: (current, total) => {
            setCompileProgress({ current, total, currentTitle: rawFlatCases[current - 1]?.title });
          },
        }
      );

      if (preservedCases.length > 0) {
        plan.cases = plan.cases.map((c) => {
          const matched = preservedCases.find((p) => p.id === c.id);
          return matched || c;
        });
        ScenarioCompiler.saveCachedPlan(plan);
      }

      setIsFromCache(false);
      setLocalPlan(plan);
      if (onPlanChange) onPlanChange(plan);
    } catch (err: any) {
      const errMsg = err?.message || String(err) || 'Bilinmeyen derleme hatası';
      console.error('[COMPILER] Compile suite error:', err);
      setCompileError(errMsg);
    } finally {
      setIsCompilingAll(false);
      setCompileProgress(null);
    }
  };

  const handleCompileSingleCase = async (caseId: string, caseTitle: string, stepText: string, expectedText: string) => {
    try {
      setCompileError(null);
      setCompilingCaseId(caseId);
      const compiled = await ScenarioCompiler.compileCase(caseId, caseTitle, stepText, expectedText);

      const existingCases = localPlan?.cases ? [...localPlan.cases] : [];
      const foundIdx = existingCases.findIndex((c) => c.id === caseId);
      if (foundIdx >= 0) {
        existingCases[foundIdx] = compiled;
      } else {
        existingCases.push(compiled);
      }

      const hash = await computeHash(rawFlatCases);
      const updatedPlan: CompiledPlan = {
        version: '1.0',
        hash,
        compiledAt: new Date().toISOString(),
        model: localPlan?.model || 'gemini-flash-latest',
        cases: existingCases,
      };

      ScenarioCompiler.saveCachedPlan(updatedPlan);
      setLocalPlan(updatedPlan);
      setIsFromCache(false);
      if (onPlanChange) onPlanChange(updatedPlan);
    } catch (err: any) {
      const errMsg = err?.message || String(err);
      console.error(`[COMPILER] Compile single case error for ${caseId}:`, err);
      setCompileError(`Case "${caseTitle}" derlenemedi: ${errMsg}`);
    } finally {
      setCompilingCaseId(null);
    }
  };

  const failedCases = useMemo(() => {
    if (!localPlan?.cases) return [];
    return localPlan.cases.filter(
      (c) =>
        c.status === 'COMPILE_ERROR' ||
        c.status?.startsWith('GEÇERSİZ') ||
        c.status?.startsWith('ERROR') ||
        c.notes?.includes('COMPILE_ERROR')
    );
  }, [localPlan]);

  const handleCompileFailedCasesOnly = async () => {
    if (failedCases.length === 0 || !localPlan) return;
    setCompileError(null);
    setIsCompilingAll(true);
    setCompileProgress({ current: 0, total: failedCases.length });

    try {
      const failedIds = new Set(failedCases.map((f) => f.id));
      const targetRawCases = rawFlatCases.filter((r) => failedIds.has(r.id));
      const updatedCases = [...localPlan.cases];

      for (let i = 0; i < targetRawCases.length; i++) {
        const raw = targetRawCases[i];
        setCompileProgress({
          current: i + 1,
          total: targetRawCases.length,
          currentTitle: raw.title,
        });

        try {
          const compiled = await ScenarioCompiler.compileCase(
            raw.id,
            raw.title,
            raw.stepText,
            raw.expectedText,
            {
              dataKeys: raw.dataKeys,
              targetDataText: raw.targetDataText,
            }
          );
          const idx = updatedCases.findIndex((c) => c.id === raw.id);
          if (idx >= 0) {
            updatedCases[idx] = compiled;
          }
        } catch (err: any) {
          console.error(`[COMPILER] Recompiling failed case ${raw.id} failed again:`, err);
        }
      }

      const hash = await computeHash(rawFlatCases);
      const updatedPlan: CompiledPlan = {
        ...localPlan,
        hash,
        compiledAt: new Date().toISOString(),
        cases: updatedCases,
      };

      ScenarioCompiler.saveCachedPlan(updatedPlan);
      setLocalPlan(updatedPlan);
      setIsFromCache(false);
      if (onPlanChange) onPlanChange(updatedPlan);
    } catch (err: any) {
      const errMsg = err?.message || String(err);
      console.error('[COMPILER] Recompile failed cases error:', err);
      setCompileError(errMsg);
    } finally {
      setIsCompilingAll(false);
      setCompileProgress(null);
    }
  };

  const handleUpdateCase = (updated: CompiledCase) => {
    if (!localPlan) return;
    setManuallyEditedCaseIds((prev) => new Set(prev).add(updated.id));
    const cases = localPlan.cases.map((c) => (c.id === updated.id ? updated : c));
    const updatedPlan: CompiledPlan = {
      ...localPlan,
      cases,
    };
    ScenarioCompiler.saveCachedPlan(updatedPlan);
    setLocalPlan(updatedPlan);
    if (onPlanChange) onPlanChange(updatedPlan);
  };

  if (activeSuites.length === 0) {
    return (
      <div className="bg-[#1f2833] p-8 rounded-xl border border-[#303c4a] text-center text-[#8a95a5] text-xs">
        Önizlemek ve plana dahil etmek için yukarıdaki listeden en az bir test grubu seçin.
      </div>
    );
  }

  const totalCases = activeSuites.reduce((acc, s) => acc + s.cases.length, 0);
  const totalSteps = activeSuites.reduce(
    (acc, s) => acc + s.cases.reduce((cAcc, c) => cAcc + c.steps.length, 0),
    0
  );

  return (
    <div className="bg-[#1f2833] p-6 rounded-xl border border-[#303c4a] space-y-5">
      {/* Header & Aggregate Stats */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-[#303c4a] pb-4 gap-3">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <CheckCircle size={18} className="text-[#66fcf1]" />
            <span>Gerçek Senaryo ve Test DSL Önizlemesi</span>
          </h3>
          <p className="text-xs text-[#8a95a5] mt-0.5">
            Excel'deki senaryo adımları ve deterministik motor için derlenmiş DSL planı
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          <span className="px-2.5 py-1 rounded bg-[#0b0c10] border border-[#303c4a] text-white">
            <strong className="text-[#66fcf1]">{activeSuites.length}</strong> Test Grubu
          </span>
          <span className="px-2.5 py-1 rounded bg-[#0b0c10] border border-[#303c4a] text-white">
            <strong className="text-[#66fcf1]">{totalCases}</strong> Test Case
          </span>
          <span className="px-2.5 py-1 rounded bg-[#0b0c10] border border-[#303c4a] text-white">
            <strong className="text-[#66fcf1]">{totalSteps}</strong> Steps
          </span>

          {isFromCache && (
            <span className="px-2.5 py-1 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30 text-xs font-mono font-medium flex items-center gap-1">
              <Database size={11} /> önbellekten yüklendi
            </span>
          )}

          {localPlan && (
            <span className="px-2.5 py-1 rounded bg-[#0b0c10] border border-[#66fcf1]/40 text-white font-mono text-[11px]" title={`Tam Plan Hash: ${localPlan.hash}`}>
              Hash: <strong className="text-[#66fcf1]">{localPlan.hash.slice(0, 12)}</strong>
            </span>
          )}

          {/* Recompile only failed cases trigger */}
          {failedCases.length > 0 && (
            <button
              type="button"
              disabled={isCompilingAll}
              onClick={handleCompileFailedCasesOnly}
              className="px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 font-bold text-xs flex items-center gap-1.5 transition-all shadow-md disabled:opacity-50 cursor-pointer"
              title="Sadece hata alan veya derlenemeyen case'leri yeniden derle"
            >
              <RotateCcw size={13} className={isCompilingAll ? 'animate-spin' : ''} />
              <span>Sadece Hatalıları Yeniden Derle ({failedCases.length})</span>
            </button>
          )}

          {/* AI DSL Compiler Trigger (Optional for e2e) */}
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] text-[#8a95a5] hidden md:inline" title="TesterArmy e2e motoru için DSL derlemesi gerekmez; Excel adımları doğrudan otonom yürütülür.">
              (İsteğe Bağlı: Yalnızca Native DSL)
            </span>
            <button
              type="button"
              disabled={isCompilingAll}
              onClick={handleCompileAllClick}
              title="İsteğe bağlı: Yalnızca legacy Native DSL motoru için gereklidir. TesterArmy e2e Excel adımlarını doğrudan yürütür."
              className="px-3 py-1 rounded-lg bg-[#66fcf1] hover:bg-[#45a29e] text-[#0b0c10] font-bold text-xs flex items-center gap-1.5 transition-all shadow-md disabled:opacity-50 cursor-pointer"
            >
              {isCompilingAll ? (
                <>
                  <RefreshCw size={13} className="animate-spin" />
                  <span>
                    Derleniyor ({compileProgress?.current || 0}/{compileProgress?.total || 0})...
                  </span>
                </>
              ) : (
                <>
                  <Sparkles size={13} />
                  <span>AI ile DSL Planını Derle</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Compile Error Alert Banner */}
      {compileError && (
        <div className="p-3.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs flex items-start justify-between gap-3 animate-fadeIn">
          <div className="flex items-start gap-2">
            <AlertTriangle size={16} className="text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div>
                <span className="font-bold text-rose-200">DSL Derleme Hatası: </span>
                <span>{compileError}</span>
              </div>
              <div className="text-[11px] text-amber-300/90 pt-0.5">
                ℹ️ <strong>TesterArmy e2e Koşumu Etkilenmez:</strong> Bu hata yalnızca legacy Native DSL motoruna aittir. TesterArmy e2e motoru test senaryolarını ve Target Data'yı doğrudan Excel'den otonom olarak yürütür.
              </div>
              {failedCases.length > 0 && (
                <div className="pt-1">
                  <button
                    type="button"
                    disabled={isCompilingAll}
                    onClick={handleCompileFailedCasesOnly}
                    className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-500/40 transition-colors"
                  >
                    <RotateCcw size={11} className={isCompilingAll ? 'animate-spin' : ''} />
                    <span>Sadece Hatalıları Yeniden Derle ({failedCases.length})</span>
                  </button>
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCompileError(null)}
            className="text-rose-400 hover:text-white text-xs font-mono font-bold px-2 py-0.5 rounded hover:bg-rose-500/20 shrink-0"
          >
            ✕ Kapat
          </button>
        </div>
      )}

      {/* Confirmation Modal for Preserving Manual Edits */}
      {showPreserveModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-[#1f2833] border border-[#303c4a] rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center gap-2.5 text-amber-400 font-bold text-sm">
              <AlertTriangle size={18} />
              <span>Elle Yapılan Değişiklikler Bulundu</span>
            </div>
            <p className="text-xs text-[#c5c6c7] leading-relaxed">
              Daha önce elle düzenlediğiniz <strong className="text-amber-300">{manuallyEditedCaseIds.size} adet test case</strong> bulunmaktadır. Tüm planı AI ile yeniden derlerken bu değişikliklerin korunmasını ister misiniz?
            </p>
            <div className="flex flex-col sm:flex-row items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowPreserveModal(false)}
                className="w-full sm:w-auto px-3 py-1.5 rounded-lg bg-[#0b0c10] hover:bg-[#303c4a] text-[#8a95a5] text-xs font-medium border border-[#303c4a]"
              >
                Vazgeç
              </button>
              <button
                type="button"
                onClick={() => startCompileSuite(false)}
                className="w-full sm:w-auto px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 text-xs font-medium"
              >
                Sıfırdan Yeniden Derle
              </button>
              <button
                type="button"
                onClick={() => startCompileSuite(true)}
                className="w-full sm:w-auto px-3 py-1.5 rounded-lg bg-[#66fcf1] hover:bg-[#45a29e] text-[#0b0c10] text-xs font-bold shadow-md"
              >
                Değişiklikleri Koru ve Derle
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Suites List */}
      <div className="space-y-4">
        {activeSuites.map((suite) => {
          const isSuiteExpanded = expandedSuites[suite.id] ?? true;
          const suiteSteps = suite.cases.reduce((acc, c) => acc + c.steps.length, 0);
          const binding =
            suite.dataBinding ||
            ExcelService.resolveSuiteBinding(
              suite.name,
              suite.sourceSheet,
              suite.testDataBinding,
              testData
            );
          const isEditing = editingBindingSuite === suite.id;

          return (
            <div
              key={suite.id}
              className="bg-[#0b0c10] rounded-xl border border-[#303c4a] overflow-hidden transition-all"
            >
              {/* Suite Header with Title */}
              <div className="p-4 bg-[#0b0c10] border-b border-[#303c4a] flex flex-col gap-3">
                <div
                  className="flex items-center justify-between cursor-pointer select-none"
                  onClick={() => toggleSuite(suite.id)}
                >
                  <div className="flex items-center gap-3">
                    {isSuiteExpanded ? (
                      <ChevronDown size={18} className="text-[#66fcf1]" />
                    ) : (
                      <ChevronRight size={18} className="text-[#8a95a5]" />
                    )}
                    <div className="flex items-center gap-2">
                      <span className="text-white font-bold text-sm">{suite.name}</span>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#1f2833] text-[#8a95a5] border border-[#303c4a]">
                        {suite.cases.length} Test Case • {suiteSteps} Steps
                      </span>
                    </div>
                  </div>
                </div>

                {/* Test Data Binding State Box */}
                {testData.length > 0 && (
                  <div className="pt-1">
                    {binding.status === 'AUTO_BOUND' && !isEditing && (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-2.5 rounded-lg bg-[#1f2833]/80 border border-emerald-500/30 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="flex items-center gap-1.5 text-emerald-400 font-semibold">
                            <CheckCircle2 size={14} />
                            <span>✓ Test Data otomatik eşleştirildi</span>
                          </span>
                          <span className="text-gray-400">•</span>
                          <span className="text-amber-300 font-mono font-medium">
                            {binding.profile || suite.testDataBinding}
                            {binding.subProfile ? ` • ${binding.subProfile}` : ''}
                            {binding.maskedMsisdn ? ` • ${binding.maskedMsisdn}` : ''}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setEditingBindingSuite(suite.id)}
                            className="px-2.5 py-1 rounded bg-[#0b0c10] hover:bg-[#1f2833] text-[#66fcf1] border border-[#303c4a] hover:border-[#66fcf1] text-[11px] font-medium flex items-center gap-1 transition-all"
                          >
                            <Edit3 size={12} />
                            <span>Değiştir</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {binding.status === 'MANUAL' && !isEditing && (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-2.5 rounded-lg bg-[#1f2833]/80 border border-blue-500/30 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="flex items-center gap-1.5 text-blue-400 font-semibold">
                            <Database size={14} />
                            <span>Manuel Test Datası</span>
                          </span>
                          <span className="text-gray-400">•</span>
                          <span className="text-amber-300 font-mono font-medium">
                            {binding.profile || suite.testDataBinding}
                            {binding.subProfile ? ` • ${binding.subProfile}` : ''}
                            {binding.maskedMsisdn ? ` • ${binding.maskedMsisdn}` : ''}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setEditingBindingSuite(suite.id)}
                            className="px-2.5 py-1 rounded bg-[#0b0c10] hover:bg-[#1f2833] text-[#66fcf1] border border-[#303c4a] hover:border-[#66fcf1] text-[11px] font-medium flex items-center gap-1 transition-all"
                          >
                            <Edit3 size={12} />
                            <span>Değiştir</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {binding.status === 'AMBIGUOUS_DATA' && !isEditing && (
                      <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/40 text-xs space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5 text-amber-400 font-bold">
                            <AlertTriangle size={15} />
                            <span>Birden fazla uygun test datası bulundu ({binding.candidates.length} aday)</span>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2 pt-1">
                          {binding.candidates.map((c) => (
                            <button
                              key={c.recordId}
                              type="button"
                              onClick={() => {
                                onUpdateSuiteDataBinding(suite.sourceSheet, c.recordId);
                                setEditingBindingSuite(null);
                              }}
                              className="px-3 py-1.5 rounded-lg bg-[#0b0c10] hover:bg-amber-500/20 border border-amber-500/40 hover:border-amber-400 text-white text-xs font-mono flex items-center gap-2 transition-all shadow-sm"
                            >
                              <span className="font-bold text-amber-300">{c.key}</span>
                              {c.subProfile && <span className="text-gray-300">• {c.subProfile}</span>}
                              <span className="text-emerald-400">• {c.maskedMsisdn}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {binding.status === 'UNRESOLVED' && !isEditing && (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-2.5 rounded-lg bg-[#1f2833]/60 border border-[#303c4a] text-xs">
                        <div className="flex items-center gap-2 text-[#8a95a5]">
                          <HelpCircle size={15} className="text-amber-400 shrink-0" />
                          <span>Test datası otomatik bulunamadı</span>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="text-[11px] text-[#8a95a5]">Manuel Seç:</span>
                          <select
                            value={suite.testDataBinding || ''}
                            onChange={(e) =>
                              onUpdateSuiteDataBinding(suite.sourceSheet, e.target.value || undefined)
                            }
                            className="bg-[#0b0c10] border border-[#303c4a] hover:border-[#66fcf1] rounded-lg px-2.5 py-1 text-xs text-amber-300 font-mono focus:outline-none focus:border-[#66fcf1]"
                          >
                            <option value="">[Test datası kullanma]</option>
                            {testData.map((td) => {
                              const masked =
                                td.maskedMsisdn ||
                                (td.fields.msisdn
                                  ? ExcelService.maskSensitiveValue('msisdn', td.fields.msisdn)
                                  : '');
                              return (
                                <option key={td.id} value={td.id || td.key}>
                                  {td.key} {td.subProfile ? `• ${td.subProfile}` : ''}{' '}
                                  {masked ? `• ${masked}` : ''}
                                </option>
                              );
                            })}
                          </select>
                        </div>
                      </div>
                    )}

                    {isEditing && (
                      <div className="p-3 rounded-lg bg-[#0b0c10] border border-[#66fcf1]/50 text-xs space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-white">Test Datası Değiştir</span>
                          <button
                            type="button"
                            onClick={() => setEditingBindingSuite(null)}
                            className="text-[11px] text-[#8a95a5] hover:text-white"
                          >
                            Vazgeç
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={suite.testDataBinding || ''}
                            onChange={(e) => {
                              onUpdateSuiteDataBinding(suite.sourceSheet, e.target.value || undefined);
                              setEditingBindingSuite(null);
                            }}
                            className="bg-[#1f2833] border border-[#303c4a] hover:border-[#66fcf1] rounded-lg px-3 py-1.5 text-xs text-amber-300 font-mono focus:outline-none focus:border-[#66fcf1] w-full sm:w-auto"
                          >
                            <option value="">[Test datası kullanma / Bağlantıyı kaldır]</option>
                            {testData.map((td) => {
                              const masked =
                                td.maskedMsisdn ||
                                (td.fields.msisdn
                                  ? ExcelService.maskSensitiveValue('msisdn', td.fields.msisdn)
                                  : '');
                              return (
                                <option key={td.id} value={td.id || td.key}>
                                  {td.key} {td.subProfile ? `• ${td.subProfile}` : ''}{' '}
                                  {masked ? `• ${masked}` : ''}
                                </option>
                              );
                            })}
                          </select>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Suite Cases Content */}
              {isSuiteExpanded && (
                <div className="divide-y divide-[#303c4a]/40 p-2 space-y-2">
                  {suite.cases.map((tc) => {
                    const isCaseExpanded = expandedCases[tc.id] ?? true;
                    const canonicalCaseId = `${suite.sourceSheet}#${tc.id}`;
                    const matchedCompiled = localPlan?.cases?.find(
                      (c) => c.id === canonicalCaseId || c.id === tc.id
                    );

                    const stepText = tc.steps.map((s) => s.originalActionText).join('. ');
                    const expectedText = tc.steps
                      .map((s) => s.originalExpectedResult)
                      .filter(Boolean)
                      .join('. ');

                    const targetDataDisplay = tc.targetData || matchedCompiled?.targetDataText;

                    const readiness = matchedCompiled
                      ? computeCaseReadiness(matchedCompiled, {
                          stepText,
                          expectedText,
                          targetDataText: targetDataDisplay,
                          dataKeys: matchedCompiled.dataKeys,
                        })
                      : null;

                    return (
                      <div
                        key={tc.id}
                        className="p-3 bg-[#1f2833]/40 rounded-lg hover:bg-[#1f2833]/70 transition-colors space-y-2"
                      >
                        <div
                          className="flex items-center justify-between cursor-pointer select-none"
                          onClick={() => toggleCase(tc.id)}
                        >
                          <div className="flex items-center gap-3 truncate pr-2">
                            {isCaseExpanded ? (
                              <ChevronDown size={14} className="text-[#66fcf1] shrink-0" />
                            ) : (
                              <ChevronRight size={14} className="text-[#8a95a5] shrink-0" />
                            )}
                            <span className="font-mono text-xs font-bold text-[#66fcf1] shrink-0">
                              {tc.id}
                            </span>
                            <span className="text-xs font-medium text-white truncate">
                              {tc.name}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {targetDataDisplay && (
                              <span
                                className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#0b0c10] text-amber-300 border border-amber-500/40 flex items-center gap-1 font-semibold"
                                title={`Hedef Test Verisi: ${targetDataDisplay}`}
                              >
                                <Database size={10} className="text-amber-400 shrink-0" />
                                <span>Target Data: {targetDataDisplay}</span>
                              </span>
                            )}
                            {readiness && (
                              <span
                                title={readiness.reason}
                                className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded border ${
                                  readiness.status === 'HAZIR'
                                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                    : readiness.status === 'COMPILE_ERROR'
                                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                                    : readiness.status.startsWith('ÇIKARILDI')
                                    ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                                    : readiness.status.startsWith('DESTEKLENMİYOR')
                                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                                    : readiness.status === 'VERİ GEREKLİ'
                                    ? 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                                    : readiness.status === 'MANUEL'
                                    ? 'bg-orange-500/15 text-orange-300 border-orange-500/30'
                                    : 'bg-red-500/15 text-red-300 border-red-500/30'
                                }`}
                              >
                                {readiness.status === 'COMPILE_ERROR'
                                  ? 'DSL DERLENMEDİ (e2e HAZIR)'
                                  : readiness.status === 'HAZIR'
                                  ? '✓ HAZIR'
                                  : readiness.status}
                              </span>
                            )}
                            {tc.priority && (
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#0b0c10] text-[#8a95a5] border border-[#303c4a]">
                                {tc.priority}
                              </span>
                            )}
                            <span className="text-[10px] font-mono text-[#8a95a5]">
                              {tc.steps.length} Adım
                            </span>
                          </div>
                        </div>

                        {/* Steps Preview & DSL View */}
                        {isCaseExpanded && (
                          <div className="mt-2 pl-4 border-l border-[#303c4a] space-y-2 ml-1.5">
                            {targetDataDisplay && (
                              <div className="text-[11px] text-[#8a95a5] flex items-center gap-1.5 font-mono">
                                <span className="font-semibold text-amber-300">Target Data:</span>{' '}
                                <span className="px-2 py-0.5 rounded bg-[#0b0c10] text-amber-200 border border-amber-500/30 font-bold">
                                  {targetDataDisplay}
                                </span>
                              </div>
                            )}
                            {tc.precondition && (
                              <div className="text-[11px] text-[#8a95a5]">
                                <span className="font-semibold text-gray-300">Ön Koşul:</span>{' '}
                                <span className="text-gray-300">{tc.precondition}</span>
                              </div>
                            )}

                            {tc.steps.map((step) => (
                              <div
                                key={step.order}
                                className="bg-[#0b0c10]/60 p-2.5 rounded-lg border border-[#303c4a]/40 text-xs space-y-1"
                              >
                                <div className="flex items-start gap-2">
                                  <span className="font-mono text-[10px] font-bold text-[#8a95a5] px-1 rounded bg-[#1f2833] shrink-0">
                                    #{step.order}
                                  </span>
                                  <div className="flex-1">
                                    <span className="text-white font-medium">
                                      {step.originalActionText}
                                    </span>
                                  </div>
                                </div>

                                {step.originalExpectedResult && (
                                  <div className="pl-6 text-[11px] text-emerald-400 flex items-start gap-1.5">
                                    <CheckCircle2 size={12} className="shrink-0 mt-0.5" />
                                    <span>Beklenen: {step.originalExpectedResult}</span>
                                  </div>
                                )}
                              </div>
                            ))}

                            {/* Compiled DSL Interpretation */}
                            <CompiledCaseView
                              compiledCase={matchedCompiled}
                              caseId={canonicalCaseId}
                              caseTitle={tc.name || tc.id}
                              stepText={stepText}
                              expectedText={expectedText}
                              onUpdateCompiledCase={handleUpdateCase}
                              onCompileSingle={() =>
                                handleCompileSingleCase(
                                  canonicalCaseId,
                                  tc.name || tc.id,
                                  stepText,
                                  expectedText
                                )
                              }
                              isCompiling={compilingCaseId === canonicalCaseId}
                            />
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
  );
};
