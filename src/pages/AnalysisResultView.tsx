import React, { useState } from 'react';
import {
  ArrowLeft,
  Play,
  Database,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  FileSpreadsheet,
  ChevronDown,
  ChevronRight,
  ShieldCheck,
  CheckCircle,
  AlertTriangle,
  Key,
  Link2,
} from 'lucide-react';
import { NormalizedTestPlan } from '../types/excel';
import { ExcelService } from '../services/excelService';

interface AnalysisResultViewProps {
  plan: NormalizedTestPlan | null;
  selectedSuiteNames: string[];
  onStartExecution: () => void;
  onEditPlan: () => void;
}

export type TestCaseReadiness = 'READY' | 'NEEDS_INTERPRETATION' | 'INVALID';

export const AnalysisResultView: React.FC<AnalysisResultViewProps> = ({
  plan,
  selectedSuiteNames,
  onStartExecution,
  onEditPlan,
}) => {
  const [expandedSuites, setExpandedSuites] = useState<Record<string, boolean>>({});
  const [expandedCases, setExpandedCases] = useState<Record<string, boolean>>({});

  const toggleSuite = (id: string) => {
    setExpandedSuites((prev) => ({ ...prev, [id]: !(prev[id] ?? true) }));
  };

  const toggleCase = (id: string) => {
    setExpandedCases((prev) => ({ ...prev, [id]: !(prev[id] ?? true) }));
  };

  if (!plan) {
    return (
      <div className="p-8 max-w-4xl mx-auto text-center space-y-4">
        <h2 className="text-xl font-bold text-white">Test Planı Bulunamadı</h2>
        <p className="text-xs text-[#8a95a5]">Lütfen önce bir Excel dosyası yükleyin ve test gruplarını seçin.</p>
        <button
          onClick={onEditPlan}
          className="px-6 py-2.5 bg-[#66fcf1] text-black font-bold rounded-lg text-xs"
        >
          Test Yapılandırmasına Git
        </button>
      </div>
    );
  }

  // Filter suites by selected names
  const activeSuites = plan.suites.filter((s) => selectedSuiteNames.includes(s.sourceSheet));

  const totalCases = activeSuites.reduce((acc, s) => acc + s.cases.length, 0);
  const totalSteps = activeSuites.reduce(
    (acc, s) => acc + s.cases.reduce((cAcc, c) => cAcc + c.steps.length, 0),
    0
  );

  const getCaseReadiness = (steps: { originalActionText: string; originalExpectedResult?: string }[]): TestCaseReadiness => {
    if (steps.length === 0 || steps.every((s) => !s.originalActionText.trim())) {
      return 'INVALID';
    }
    const hasExpected = steps.some((s) => s.originalExpectedResult && s.originalExpectedResult.trim().length > 0);
    return hasExpected ? 'READY' : 'NEEDS_INTERPRETATION';
  };

  // Readiness Checklist Calculation
  const isCasesReady = totalCases > 0;
  const isAuthReady = plan.authConfig ? plan.authConfig.ready !== false : true;
  const authModeLabel = plan.authConfig?.mode || 'AUTO_DETECT';
  const hasDataBinding = activeSuites.some((s) => !!s.dataBinding?.profile || !!s.testDataBinding || plan.testData.length > 0);
  const isExecutionReady = isCasesReady && isAuthReady;

  return (
    <div className="p-8 max-w-5xl mx-auto animate-fade-in select-none space-y-7">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-[#303c4a] pb-5 gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="text-xs font-mono text-[#8a95a5] flex items-center gap-1">
              <FileSpreadsheet size={13} className="text-[#66fcf1]" />
              <span>{plan.fileName}</span>
            </span>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
              {plan.isDeepLinkPlan || plan.testType === 'DEEP_LINK'
                ? 'V0.5.1 Doğrulanmış Deep Link Test Planı'
                : 'V0.5.1 Doğrulanmış Test Planı'}
            </span>
          </div>
          <h1 className="text-2xl font-bold text-white tracking-tight">
            {plan.isDeepLinkPlan || plan.testType === 'DEEP_LINK'
              ? 'Deep Link & App Link Test Planı Önizlemesi'
              : 'Test Planı Önizlemesi'}
          </h1>
          <p className="text-xs text-[#8a95a5] mt-0.5">
            {plan.isDeepLinkPlan || plan.testType === 'DEEP_LINK'
              ? 'Kurumsal Excel tablosundaki linkler, hedef segmentler ve ön koşullar ayrıştırılarak hazırlandı.'
              : 'Seçilen modüller ve gerçek Excel senaryoları doğrulanarak yürütmeye hazırlandı.'}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={onEditPlan}
            className="px-4 py-2 rounded-lg font-medium text-white hover:bg-white/10 border border-[#303c4a] text-xs transition-colors flex items-center gap-1.5"
          >
            <ArrowLeft size={14} />
            <span>Planı Düzenle</span>
          </button>
          <button
            onClick={onStartExecution}
            disabled={!isExecutionReady}
            className="px-6 py-2 rounded-lg font-bold text-xs bg-[#66fcf1] hover:bg-[#45a29e] disabled:opacity-40 disabled:hover:bg-[#66fcf1] text-black shadow-lg shadow-[#66fcf1]/20 transition-all flex items-center gap-2 cursor-pointer disabled:cursor-not-allowed"
          >
            <Play fill="currentColor" size={14} />
            <span>CANLI STÜDYO'YA GEÇ</span>
          </button>
        </div>
      </div>

      {/* Pre-Flight Readiness Checklist Card */}
      <div className="bg-[#1f2833] p-4 rounded-xl border border-[#303c4a] space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck size={16} className={isExecutionReady ? 'text-emerald-400' : 'text-amber-400'} />
            <h3 className="text-xs font-bold text-white uppercase tracking-wider">
              Koşuma Hazırlık Durumu (Pre-Flight Readiness)
            </h3>
          </div>

          <span
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded border flex items-center gap-1.5 ${
              isExecutionReady
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
            }`}
          >
            {isExecutionReady ? (
              <>
                <CheckCircle2 size={12} />
                <span>READY FOR EXECUTION</span>
              </>
            ) : (
              <>
                <AlertCircle size={12} />
                <span>NOT READY</span>
              </>
            )}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 text-xs font-mono">
          <div className="bg-[#0b0c10] p-2.5 rounded-lg border border-[#303c4a] flex items-center gap-2">
            <CheckCircle2 size={14} className={isCasesReady ? 'text-emerald-400' : 'text-red-400'} />
            <div>
              <div className="text-[10px] text-[#8a95a5]">
                {plan.isDeepLinkPlan ? 'Test Edilecek Linkler' : 'Test Senaryoları'}
              </div>
              <div className="text-white font-bold">{totalCases} Adet Hazır</div>
            </div>
          </div>

          <div className="bg-[#0b0c10] p-2.5 rounded-lg border border-[#303c4a] flex items-center gap-2">
            {plan.isDeepLinkPlan ? (
              <Link2 size={14} className="text-[#66fcf1]" />
            ) : (
              <Database size={14} className={hasDataBinding ? 'text-emerald-400' : 'text-amber-400'} />
            )}
            <div>
              <div className="text-[10px] text-[#8a95a5]">
                {plan.isDeepLinkPlan ? 'Otomasyon Modu' : 'Test Datası Bağlantısı'}
              </div>
              <div className="text-white font-bold truncate">
                {plan.isDeepLinkPlan
                  ? 'Deep Link / App Link'
                  : activeSuites[0]?.dataBinding?.profile || (hasDataBinding ? 'Eşleşti' : 'Bağlı Değil')}
              </div>
            </div>
          </div>

          <div className="bg-[#0b0c10] p-2.5 rounded-lg border border-[#303c4a] flex items-center gap-2">
            <Key size={14} className={isAuthReady ? 'text-emerald-400' : 'text-amber-400'} />
            <div>
              <div className="text-[10px] text-[#8a95a5]">
                {plan.isDeepLinkPlan ? 'Oturum Ön Koşulu' : 'Kimlik Doğrulama'}
              </div>
              <div className="text-white font-bold">
                {plan.isDeepLinkPlan ? 'Dinamik Session Kontrolü' : `${authModeLabel} • ${isAuthReady ? 'HAZIR' : 'GEREKLİ'}`}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Aggregate Metrics Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-[#1f2833] p-4 rounded-xl border border-[#303c4a]">
          <div className="text-[11px] text-[#8a95a5] font-mono">Seçilen Test Grubu</div>
          <div className="text-2xl font-bold text-[#66fcf1] mt-1">{activeSuites.length}</div>
        </div>
        <div className="bg-[#1f2833] p-4 rounded-xl border border-[#303c4a]">
          <div className="text-[11px] text-[#8a95a5] font-mono">Toplam Test Case</div>
          <div className="text-2xl font-bold text-white mt-1">{totalCases}</div>
        </div>
        <div className="bg-[#1f2833] p-4 rounded-xl border border-[#303c4a]">
          <div className="text-[11px] text-[#8a95a5] font-mono">Toplam Test Adımı</div>
          <div className="text-2xl font-bold text-white mt-1">{totalSteps}</div>
        </div>
        <div className="bg-[#1f2833] p-4 rounded-xl border border-[#303c4a]">
          <div className="text-[11px] text-[#8a95a5] font-mono">Test Datası Kaynakları</div>
          <div className="text-2xl font-bold text-amber-400 mt-1">{plan.testData.length} Kayıt</div>
        </div>
      </div>

      {/* Test Suites List */}
      <div className="space-y-5">
        {activeSuites.map((suite) => {
          const isSuiteExpanded = expandedSuites[suite.id] ?? true;
          const suiteSteps = suite.cases.reduce((acc, c) => acc + c.steps.length, 0);

          const binding = suite.dataBinding || ExcelService.resolveSuiteBinding(
            suite.name,
            suite.sourceSheet,
            suite.testDataBinding,
            plan.testData
          );

          return (
            <div
              key={suite.id}
              className="bg-[#1f2833] rounded-xl border border-[#303c4a] overflow-hidden shadow-sm"
            >
              {/* Suite Header */}
              <div
                className="p-4 bg-[#0b0c10]/80 border-b border-[#303c4a] flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer select-none"
                onClick={() => toggleSuite(suite.id)}
              >
                <div className="flex items-center gap-3">
                  {isSuiteExpanded ? (
                    <ChevronDown size={18} className="text-[#66fcf1]" />
                  ) : (
                    <ChevronRight size={18} className="text-[#8a95a5]" />
                  )}
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-white font-bold text-sm">{suite.name}</span>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#1f2833] text-[#8a95a5] border border-[#303c4a]">
                        {suite.cases.length} Test Case • {suiteSteps} Steps
                      </span>
                    </div>
                  </div>
                </div>

                {/* Bound Test Data Display */}
                {binding.status === 'AUTO_BOUND' && (
                  <div className="flex items-center gap-2 text-xs font-mono bg-[#1f2833] px-3 py-1.5 rounded-lg border border-emerald-500/30">
                    <CheckCircle2 size={13} className="text-emerald-400" />
                    <span className="text-emerald-400 font-bold">✓ Otomatik Eşleşti:</span>
                    <span className="text-amber-300 font-bold">{binding.profile || suite.testDataBinding}</span>
                    {binding.subProfile && <span className="text-gray-300">• {binding.subProfile}</span>}
                    {binding.maskedMsisdn && <span className="text-gray-300">• {binding.maskedMsisdn}</span>}
                    {binding.sourceSheet && (
                      <span className="text-[10px] text-[#8a95a5] bg-[#0b0c10] px-1.5 py-0.5 rounded border border-[#303c4a]">
                        {binding.sourceSheet}
                      </span>
                    )}
                    <ShieldCheck size={13} className="text-emerald-400 ml-1" />
                  </div>
                )}

                {binding.status === 'MANUAL' && (
                  <div className="flex items-center gap-2 text-xs font-mono bg-[#1f2833] px-3 py-1.5 rounded-lg border border-blue-500/30">
                    <Database size={13} className="text-blue-400" />
                    <span className="text-blue-400 font-bold">Manuel:</span>
                    <span className="text-amber-300 font-bold">{binding.profile || suite.testDataBinding}</span>
                    {binding.subProfile && <span className="text-gray-300">• {binding.subProfile}</span>}
                    {binding.maskedMsisdn && <span className="text-gray-300">• {binding.maskedMsisdn}</span>}
                    <ShieldCheck size={13} className="text-emerald-400 ml-1" />
                  </div>
                )}

                {binding.status === 'AMBIGUOUS_DATA' && (
                  <div className="flex items-center gap-2 text-xs font-mono bg-amber-500/10 px-3 py-1.5 rounded-lg border border-amber-500/30">
                    <AlertTriangle size={13} className="text-amber-400" />
                    <span className="text-amber-300 font-semibold">Çoklu Aday ({binding.candidates.length} kayıt)</span>
                  </div>
                )}

                {binding.status === 'UNRESOLVED' && (
                  <div className="flex items-center gap-2 text-xs font-mono bg-[#1f2833] px-3 py-1.5 rounded-lg border border-[#303c4a]">
                    <span className="text-xs text-[#8a95a5] font-mono">[Test datası bağlı değil]</span>
                  </div>
                )}
              </div>

              {/* Suite Test Cases */}
              {isSuiteExpanded && (
                <div className="p-4 space-y-3 bg-[#0b0c10]/40">
                  {suite.cases.map((tc) => {
                    const isCaseExpanded = expandedCases[tc.id] ?? true;
                    const readiness = getCaseReadiness(tc.steps);

                    return (
                      <div
                        key={tc.id}
                        className="bg-[#0b0c10] p-4 rounded-xl border border-[#303c4a]/70 hover:border-[#8a95a5] transition-all space-y-3"
                      >
                        {/* Case Header */}
                        <div
                          className="flex items-center justify-between cursor-pointer select-none"
                          onClick={() => toggleCase(tc.id)}
                        >
                          <div className="flex items-center gap-3">
                            {isCaseExpanded ? (
                              <ChevronDown size={15} className="text-[#66fcf1]" />
                            ) : (
                              <ChevronRight size={15} className="text-[#8a95a5]" />
                            )}
                            <span className="font-mono text-xs font-bold text-[#66fcf1]">{tc.id}</span>
                            <span className="text-xs font-semibold text-white truncate max-w-[320px]">{tc.name}</span>
                            {plan.isDeepLinkPlan && (
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 flex items-center gap-1 shrink-0">
                                <Link2 size={10} /> LINK
                              </span>
                            )}
                            {tc.targetData && (
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 shrink-0">
                                {tc.targetData}
                              </span>
                            )}
                            {tc.priority && (
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30 shrink-0">
                                {tc.priority}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-3">
                            <span className="text-[11px] font-mono text-[#8a95a5]">
                              {tc.steps.length} Adım
                            </span>

                            {/* Readiness Badge */}
                            {readiness === 'READY' && (
                              <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-mono font-bold flex items-center gap-1">
                                <CheckCircle size={11} /> READY
                              </span>
                            )}
                            {readiness === 'NEEDS_INTERPRETATION' && (
                              <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-mono font-bold flex items-center gap-1">
                                <HelpCircle size={11} /> NEEDS_INTERPRETATION
                              </span>
                            )}
                            {readiness === 'INVALID' && (
                              <span className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/40 text-[10px] font-mono font-bold flex items-center gap-1">
                                <AlertCircle size={11} /> INVALID
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Case Details */}
                        {isCaseExpanded && (
                          <div className="mt-2 pl-6 border-l-2 border-[#303c4a] ml-1.5 space-y-2.5">
                            {tc.deepLinkDetails ? (
                              <div className="p-3 bg-[#161a22] rounded-lg border border-[#303c4a] text-xs font-mono space-y-2">
                                <div className="flex items-center justify-between text-gray-300 flex-wrap gap-2 border-b border-[#303c4a]/50 pb-2">
                                  <span>Segment: <strong className="text-purple-300">{tc.deepLinkDetails.segment}</strong></span>
                                  <span>
                                    Giriş Şartı:{' '}
                                    <strong className={tc.deepLinkDetails.requiresLogin ? 'text-amber-400' : 'text-emerald-400'}>
                                      {tc.deepLinkDetails.requiresLogin ? 'Giriş Gerekli' : 'Giriş Gerekmiyor'}
                                    </strong>
                                  </span>
                                  {tc.deepLinkDetails.maskedTargetData && (
                                    <span>
                                      Target Data: <strong className="text-cyan-300">{tc.deepLinkDetails.maskedTargetData}</strong>
                                    </span>
                                  )}
                                </div>
                                <div className="text-gray-300">
                                  Beklenen Ekran:{' '}
                                  <strong className="text-amber-200">"{tc.deepLinkDetails.notes || 'Hedef Ekran'}"</strong>
                                </div>
                                <div className="p-2 rounded bg-[#0b0c10] border border-[#303c4a]/50 text-[11px] space-y-1.5">
                                  <div className="flex items-start gap-1.5">
                                    <span className="text-teal-400 font-bold shrink-0">App Link:</span>
                                    <span className="text-[#66fcf1] break-all font-mono">
                                      {tc.deepLinkDetails.shortUri || 'Bağlantı bulunmuyor (N/A)'}
                                    </span>
                                  </div>
                                  <div className="flex items-start gap-1.5">
                                    <span className="text-cyan-400 font-bold shrink-0">Deep Link:</span>
                                    <span className="text-[#66fcf1] break-all font-mono">
                                      {tc.deepLinkDetails.directUri || 'Bağlantı bulunmuyor (N/A)'}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            ) : (
                              <>
                                {tc.precondition && (
                                  <div className="text-[11px] text-[#8a95a5]">
                                    <span className="font-semibold text-gray-300">Ön Koşul:</span> {tc.precondition}
                                  </div>
                                )}

                                <div className="space-y-2">
                                  {tc.steps.map((step) => (
                                    <div
                                      key={step.order}
                                      className="p-3 bg-[#1f2833]/60 rounded-lg border border-[#303c4a]/50 text-xs flex flex-col gap-1.5"
                                    >
                                      <div className="flex items-start gap-2.5">
                                        <span className="font-mono text-[10px] font-bold text-[#8a95a5] px-1.5 py-0.5 rounded bg-[#0b0c10] border border-[#303c4a] shrink-0">
                                          {step.order}
                                        </span>
                                        <div className="flex-1">
                                          <div className="text-[11px] text-[#8a95a5] font-mono mb-0.5">Test Senaryosu:</div>
                                          <div className="text-white font-medium text-xs leading-relaxed">
                                            "{step.originalActionText}"
                                          </div>
                                        </div>
                                      </div>

                                      {step.originalExpectedResult && (
                                        <div className="pl-8 text-[11px] text-emerald-400 flex items-start gap-2">
                                          <CheckCircle2 size={13} className="shrink-0 mt-0.5" />
                                          <div>
                                            <span className="text-[#8a95a5] font-mono">Beklenen Sonuç: </span>
                                            <span>"{step.originalExpectedResult}"</span>
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </>
                            )}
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
