import React from 'react';
import { RawSheet, SheetClassificationConfig } from '../../types/excel';
import { Layers, CheckSquare, Square } from 'lucide-react';

interface TestSuiteSelectorProps {
  rawSheets: RawSheet[];
  classifications: Record<string, SheetClassificationConfig>;
  selectedSuiteNames: string[];
  onToggleSuite: (sheetName: string) => void;
  onToggleAll: (selectAll: boolean) => void;
}

export const TestSuiteSelector: React.FC<TestSuiteSelectorProps> = ({
  rawSheets,
  classifications,
  selectedSuiteNames,
  onToggleSuite,
  onToggleAll,
}) => {
  // Only sheets classified as TEST_CASES
  const testCaseSheets = rawSheets.filter(
    (sheet) => (classifications[sheet.name]?.classification || 'TEST_CASES') === 'TEST_CASES'
  );

  if (testCaseSheets.length === 0) {
    return null;
  }

  const allSelected =
    testCaseSheets.length > 0 &&
    testCaseSheets.every((s) => selectedSuiteNames.includes(s.name));

  return (
    <div className="bg-[#1f2833] p-6 rounded-xl border border-[#303c4a] space-y-4">
      {/* Header & Master Select All Toggle */}
      <div className="flex items-center justify-between border-b border-[#303c4a] pb-3">
        <div className="flex items-center gap-2.5">
          <Layers size={18} className="text-[#66fcf1]" />
          <div>
            <h3 className="text-sm font-bold text-white">TEST GRUPLARINI SEÇ</h3>
            <p className="text-[11px] text-[#8a95a5]">
              Koşuma dahil edilecek test modüllerini seçin
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onToggleAll(!allSelected)}
          className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#0b0c10] border border-[#303c4a] hover:border-[#66fcf1] text-xs font-medium text-white transition-all"
        >
          {allSelected ? (
            <CheckSquare size={15} className="text-[#66fcf1]" />
          ) : (
            <Square size={15} className="text-[#8a95a5]" />
          )}
          <span>{allSelected ? 'Tüm Seçimleri Kaldır' : 'Tümünü Seç'}</span>
        </button>
      </div>

      {/* Grid of Suites */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
        {testCaseSheets.map((sheet) => {
          const isSelected = selectedSuiteNames.includes(sheet.name);

          return (
            <div
              key={sheet.name}
              onClick={() => onToggleSuite(sheet.name)}
              className={`p-3 rounded-lg border cursor-pointer transition-all flex items-center justify-between select-none ${
                isSelected
                  ? 'bg-[#66fcf1]/10 border-[#66fcf1] shadow-[0_0_10px_rgba(102,252,241,0.1)]'
                  : 'bg-[#0b0c10]/60 border-[#303c4a] hover:bg-[#0b0c10] hover:border-[#8a95a5]'
              }`}
            >
              <div className="flex items-center gap-2.5 truncate pr-2">
                {isSelected ? (
                  <CheckSquare size={16} className="text-[#66fcf1] shrink-0" />
                ) : (
                  <Square size={16} className="text-[#8a95a5] shrink-0" />
                )}
                <span className={`text-xs font-semibold truncate ${isSelected ? 'text-white' : 'text-gray-300'}`}>
                  {sheet.name}
                </span>
              </div>

              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#1f2833] text-[#8a95a5] shrink-0 border border-[#303c4a]/50">
                {Math.max(0, sheet.allRows?.length ? sheet.allRows.length - 1 : sheet.totalRows - 1)} Satır
              </span>
            </div>
          );
        })}
      </div>

      {/* Selected Stats Pill */}
      <div className="pt-2 flex items-center justify-between text-xs font-mono text-[#8a95a5]">
        <span>
          <strong className="text-[#66fcf1]">{selectedSuiteNames.length}</strong> / {testCaseSheets.length} test grubu seçildi
        </span>
        {selectedSuiteNames.length === 0 && (
          <span className="text-amber-400 text-[11px]">En az bir test grubu seçmelisiniz.</span>
        )}
      </div>
    </div>
  );
};
