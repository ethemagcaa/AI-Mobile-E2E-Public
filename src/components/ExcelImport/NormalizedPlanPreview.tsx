import React, { useState } from 'react';
import { NormalizedTestPlan } from '../../types/excel';
import { ExcelService } from '../../services/excelService';
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Layers,
  Database,
  ChevronDown,
  ChevronRight,
  ShieldCheck
} from 'lucide-react';

interface NormalizedPlanPreviewProps {
  plan: NormalizedTestPlan;
}

export const NormalizedPlanPreview: React.FC<NormalizedPlanPreviewProps> = ({ plan }) => {
  const [activeTab, setActiveTab] = useState<'cases' | 'data'>('cases');
  const [expandedCases, setExpandedCases] = useState<Record<string, boolean>>({});

  const toggleCase = (caseId: string) => {
    setExpandedCases((prev) => ({ ...prev, [caseId]: !prev[caseId] }));
  };

  const { validation, suites, testData } = plan;
  const hasErrors = validation.errors.length > 0;
  const hasWarnings = validation.warnings.length > 0;

  return (
    <div className="space-y-6 animate-fade-in">
      {/* 1. Health & Statistics Summary */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="bg-[#1f2833] p-3.5 rounded-xl border border-[#303c4a]">
          <div className="text-[11px] text-[#8a95a5]">Test Paketleri (Suites)</div>
          <div className="text-xl font-bold text-white mt-1">{suites.length}</div>
        </div>
        <div className="bg-[#1f2833] p-3.5 rounded-xl border border-[#303c4a]">
          <div className="text-[11px] text-[#8a95a5]">Test Senaryoları (Cases)</div>
          <div className="text-xl font-bold text-[#66fcf1] mt-1">{validation.totalImportedCases}</div>
        </div>
        <div className="bg-[#1f2833] p-3.5 rounded-xl border border-[#303c4a]">
          <div className="text-[11px] text-[#8a95a5]">Toplam Adım (Steps)</div>
          <div className="text-xl font-bold text-white mt-1">{validation.totalImportedSteps}</div>
        </div>
        <div className="bg-[#1f2833] p-3.5 rounded-xl border border-[#303c4a]">
          <div className="text-[11px] text-[#8a95a5]">Test Verisi Kaydı</div>
          <div className="text-xl font-bold text-amber-400 mt-1">{validation.totalTestDataRecords}</div>
        </div>
        <div className="bg-[#1f2833] p-3.5 rounded-xl border border-[#303c4a]">
          <div className="text-[11px] text-[#8a95a5]">Yoksayılan Satır</div>
          <div className="text-xl font-bold text-gray-400 mt-1">{validation.ignoredRowsCount}</div>
        </div>
      </div>

      {/* 2. Validation Messages */}
      {hasErrors && (
        <div className="p-4 bg-red-500/10 border border-red-500/30 rounded-xl space-y-1">
          <div className="flex items-center gap-2 text-red-400 font-bold text-xs">
            <XCircle size={15} />
            <span>İçe Aktarma Hataları</span>
          </div>
          <ul className="list-disc list-inside text-xs text-red-300 space-y-0.5">
            {validation.errors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {hasWarnings && (
        <div className="p-4 bg-amber-500/10 border border-amber-500/30 rounded-xl space-y-1">
          <div className="flex items-center gap-2 text-amber-400 font-bold text-xs">
            <AlertTriangle size={15} />
            <span>Uyarılar</span>
          </div>
          <ul className="list-disc list-inside text-xs text-amber-300 space-y-0.5">
            {validation.warnings.map((warn, i) => (
              <li key={i}>{warn}</li>
            ))}
          </ul>
        </div>
      )}

      {/* 3. Navigation Tabs */}
      <div className="flex items-center justify-between border-b border-[#303c4a] pb-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('cases')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-all ${
              activeTab === 'cases'
                ? 'bg-[#66fcf1] text-black shadow-md shadow-[#66fcf1]/20'
                : 'text-[#8a95a5] hover:text-white hover:bg-white/5'
            }`}
          >
            <Layers size={14} />
            <span>Senaryolar ({validation.totalImportedCases})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('data')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-all ${
              activeTab === 'data'
                ? 'bg-amber-400 text-black shadow-md shadow-amber-400/20'
                : 'text-[#8a95a5] hover:text-white hover:bg-white/5'
            }`}
          >
            <Database size={14} />
            <span>Test Verileri ({testData.length})</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-emerald-400 font-mono">
          <ShieldCheck size={14} />
          <span>Hassas Veriler Maskelendi</span>
        </div>
      </div>

      {/* 4. Tab Content: Test Cases */}
      {activeTab === 'cases' && (
        <div className="space-y-4">
          {suites.map((suite) => (
            <div key={suite.id} className="bg-[#1f2833] rounded-xl border border-[#303c4a] overflow-hidden">
              <div className="p-4 bg-[#0b0c10]/60 border-b border-[#303c4a] flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <span className="text-white font-bold text-sm">{suite.name}</span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#1f2833] text-[#8a95a5] border border-[#303c4a]">
                    {suite.cases.length} Senaryo
                  </span>
                  {suite.testDataBinding && (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                      Bağlı Veri: {suite.testDataBinding}
                    </span>
                  )}
                </div>
              </div>

              <div className="divide-y divide-[#303c4a]/40">
                {suite.cases.map((tc) => {
                  const isExpanded = expandedCases[tc.id] ?? true;

                  return (
                    <div key={tc.id} className="p-4 hover:bg-white/[0.02] transition-colors">
                      <div
                        className="flex items-center justify-between cursor-pointer"
                        onClick={() => toggleCase(tc.id)}
                      >
                        <div className="flex items-center gap-3">
                          {isExpanded ? (
                            <ChevronDown size={16} className="text-[#66fcf1]" />
                          ) : (
                            <ChevronRight size={16} className="text-[#8a95a5]" />
                          )}
                          <span className="font-mono text-xs font-bold text-[#66fcf1]">{tc.id}</span>
                          <span className="text-white font-semibold text-xs">{tc.name}</span>
                          {tc.priority && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300">
                              {tc.priority}
                            </span>
                          )}
                        </div>

                        <span className="text-[11px] font-mono text-[#8a95a5]">
                          {tc.steps.length} Adım
                        </span>
                      </div>

                      {isExpanded && (
                        <div className="mt-3 pl-7 space-y-2 border-l-2 border-[#303c4a] ml-2">
                          {tc.precondition && (
                            <div className="text-[11px] text-[#8a95a5] mb-2">
                              <span className="font-semibold text-gray-300">Ön Koşul:</span> {tc.precondition}
                            </div>
                          )}

                          <div className="space-y-1.5">
                            {tc.steps.map((step) => (
                              <div
                                key={step.order}
                                className="p-2.5 bg-[#0b0c10] rounded-lg border border-[#303c4a]/60 text-xs flex flex-col gap-1"
                              >
                                <div className="flex items-start gap-2">
                                  <span className="font-mono text-[10px] font-bold text-[#8a95a5] px-1.5 py-0.5 rounded bg-[#1f2833]">
                                    {step.order}
                                  </span>
                                  <span className="text-white font-medium flex-1">
                                    {step.originalActionText}
                                  </span>
                                </div>
                                {step.originalExpectedResult && (
                                  <div className="pl-6 text-[11px] text-emerald-400 flex items-center gap-1.5">
                                    <CheckCircle2 size={12} />
                                    <span>{step.originalExpectedResult}</span>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 5. Tab Content: Masked Test Data */}
      {activeTab === 'data' && (
        <div className="bg-[#1f2833] rounded-xl border border-[#303c4a] overflow-hidden">
          <div className="p-4 bg-[#0b0c10]/60 border-b border-[#303c4a] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Database size={16} className="text-amber-400" />
              <span className="text-white font-bold text-sm">İçe Aktarılan Test Hesapları & Parametreler</span>
            </div>
            <span className="text-[11px] text-[#8a95a5]">
              Hassas telefon numaraları ve şifreler otomatik maskelenmiştir.
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#0b0c10] text-[#8a95a5] border-b border-[#303c4a] font-mono">
                <tr>
                  <th className="px-4 py-2.5">ID</th>
                  <th className="px-4 py-2.5">Kullanıcı / Profil Anahtarı</th>
                  <th className="px-4 py-2.5">Alanlar (Fields)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#303c4a]/40 text-gray-200">
                {testData.map((td) => (
                  <tr key={td.id} className="hover:bg-white/5">
                    <td className="px-4 py-2.5 font-mono text-[#66fcf1]">{td.id}</td>
                    <td className="px-4 py-2.5 font-semibold text-white">{td.key}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap gap-2">
                        {Object.entries(td.fields).map(([k, v]) => (
                          <span
                            key={k}
                            className="px-2 py-0.5 rounded bg-[#0b0c10] border border-[#303c4a] text-[11px]"
                          >
                            <span className="text-[#8a95a5]">{k}: </span>
                            <span className="font-mono text-amber-300">
                              {ExcelService.maskSensitiveValue(k, v)}
                            </span>
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
