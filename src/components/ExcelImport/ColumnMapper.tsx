import React from 'react';
import {
  RawSheet,
  SheetClassificationConfig,
  TEST_CASE_CONCEPTS,
  TEST_DATA_CONCEPTS,
  TestDataRecord,
} from '../../types/excel';
import { Columns, Link2, AlertCircle, Sparkles } from 'lucide-react';
import { ExcelService } from '../../services/excelService';

interface ColumnMapperProps {
  sheet: RawSheet;
  config: SheetClassificationConfig;
  availableTestData: TestDataRecord[];
  onUpdateMapping: (concept: string, excelCol: string) => void;
  onUpdateDataBinding: (testDataKey?: string) => void;
  onAutoSuggest: () => void;
}

export const ColumnMapper: React.FC<ColumnMapperProps> = ({
  sheet,
  config,
  availableTestData,
  onUpdateMapping,
  onUpdateDataBinding,
  onAutoSuggest,
}) => {
  const isCases = config.classification === 'TEST_CASES';

  if (config.classification === 'IGNORE') {
    return (
      <div className="p-6 bg-[#0b0c10]/40 rounded-xl border border-[#303c4a] text-center text-[#8a95a5] text-xs">
        Bu sayfa <span className="font-mono text-gray-400">YOKSAY (IGNORE)</span> olarak işaretlenmiştir.
        Eşleştirme yapmak için yukarıdan "Test Senaryoları" veya "Test Verisi" seçin.
      </div>
    );
  }

  const concepts = isCases ? TEST_CASE_CONCEPTS : TEST_DATA_CONCEPTS;

  return (
    <div className="p-5 bg-[#1f2833]/80 rounded-xl border border-[#303c4a] space-y-5 animate-fade-in">
      <div className="flex items-center justify-between border-b border-[#303c4a] pb-3">
        <div>
          <h4 className="text-sm font-bold text-white flex items-center gap-2">
            <Columns size={16} className="text-[#66fcf1]" />
            <span>Sütun Eşleştirme — {sheet.name}</span>
          </h4>
          <p className="text-[11px] text-[#8a95a5] mt-0.5">
            Excel sütun başlıklarını platform kavramları ile eşleştirin.
          </p>
        </div>

        <button
          type="button"
          onClick={onAutoSuggest}
          className="px-3 py-1.5 bg-[#66fcf1]/10 hover:bg-[#66fcf1]/20 border border-[#66fcf1]/40 rounded-lg text-xs font-mono text-[#66fcf1] flex items-center gap-1.5 transition-colors"
        >
          <Sparkles size={13} />
          <span>Akıllı Eşleştir</span>
        </button>
      </div>

      {/* Test Data Binding (For TEST_CASES sheets) */}
      {isCases && availableTestData.length > 0 && (
        <div className="p-3 bg-[#0b0c10]/60 rounded-lg border border-[#303c4a] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Link2 size={15} className="text-amber-400" />
            <div>
              <div className="text-xs font-semibold text-white">Test Verisi Bağlama (Data Binding)</div>
              <div className="text-[11px] text-[#8a95a5]">
                Bu paketteki senaryolar hangi test hesabı/verisi ile çalıştırılsın?
              </div>
            </div>
          </div>
          <select
            value={config.testDataBinding || ''}
            onChange={(e) => onUpdateDataBinding(e.target.value || undefined)}
            className="bg-[#1f2833] border border-[#303c4a] rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#66fcf1]"
          >
            <option value="">Bağlama Yapma (Varsayılan)</option>
            {availableTestData.map((td) => (
              <option key={td.id} value={td.key}>
                {td.key} ({Object.entries(td.fields).map(([k, v]) => `${k}: ${ExcelService.maskSensitiveValue(k, v)}`).join(', ')})
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Column Mapping Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {concepts.map((concept) => {
          const mappedCol = config.columnMapping[concept.id] || '';
          const isRequired = 'required' in concept && concept.required;
          const isMissingRequired = isRequired && !mappedCol;

          return (
            <div
              key={concept.id}
              className={`p-3 rounded-lg border flex flex-col justify-between gap-2 ${
                isMissingRequired
                  ? 'bg-red-500/10 border-red-500/40'
                  : 'bg-[#0b0c10] border-[#303c4a]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                  {concept.label}
                  {isRequired && <span className="text-red-400 text-xs">*</span>}
                </span>
                {isMissingRequired && (
                  <span className="text-[10px] text-red-400 flex items-center gap-1">
                    <AlertCircle size={11} /> Zorunlu
                  </span>
                )}
              </div>

              <select
                value={mappedCol}
                onChange={(e) => onUpdateMapping(concept.id, e.target.value)}
                className="w-full bg-[#1f2833] border border-[#303c4a] rounded-md px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#66fcf1]"
              >
                <option value="">(Eşleştirilmedi)</option>
                {sheet.headers.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
      </div>

      {/* Preview of first row with mapping */}
      {sheet.previewRows.length > 0 && (
        <div className="mt-4 pt-3 border-t border-[#303c4a]/50">
          <div className="text-[11px] font-mono text-[#8a95a5] mb-2">Excel Önizleme (İlk Satırlar):</div>
          <div className="overflow-x-auto max-h-36 border border-[#303c4a] rounded-lg">
            <table className="w-full text-[11px] text-left">
              <thead className="bg-[#0b0c10] text-[#8a95a5] border-b border-[#303c4a]">
                <tr>
                  {sheet.headers.map((h, i) => (
                    <th key={i} className="px-3 py-1.5 font-mono whitespace-nowrap">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#303c4a]/40 text-gray-300">
                {sheet.previewRows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-white/5">
                    {sheet.headers.map((_, cIdx) => (
                      <td key={cIdx} className="px-3 py-1.5 whitespace-nowrap">
                        {row[cIdx] || ''}
                      </td>
                    ))}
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
