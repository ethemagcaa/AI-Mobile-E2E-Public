import React from 'react';
import { RawSheet, SheetClassificationConfig, SheetType } from '../../types/excel';
import { FileSpreadsheet, Layers, Database, EyeOff } from 'lucide-react';

interface SheetClassifierProps {
  rawSheets: RawSheet[];
  classifications: Record<string, SheetClassificationConfig>;
  onClassificationChange: (sheetName: string, classification: SheetType) => void;
  onSelectSheetForMapping: (sheetName: string) => void;
  selectedSheetName: string;
}

export const SheetClassifier: React.FC<SheetClassifierProps> = ({
  rawSheets,
  classifications,
  onClassificationChange,
  onSelectSheetForMapping,
  selectedSheetName,
}) => {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <FileSpreadsheet size={16} className="text-[#66fcf1]" />
          <span>Çalışma Sayfaları Sınıflandırması ({rawSheets.length} Sayfa)</span>
        </h3>
        <span className="text-[11px] text-[#8a95a5]">
          Her sayfanın rolünü seçin veya yapılandırmak için tıklayın
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {rawSheets.map((sheet) => {
          const config = classifications[sheet.name] || {
            sheetName: sheet.name,
            classification: 'IGNORE',
            columnMapping: {},
          };

          const isSelected = selectedSheetName === sheet.name;

          return (
            <div
              key={sheet.name}
              className={`p-4 rounded-xl border transition-all cursor-pointer ${
                isSelected
                  ? 'bg-[#1f2833]/90 border-[#66fcf1] shadow-[0_0_12px_rgba(102,252,241,0.15)]'
                  : 'bg-[#0b0c10]/70 border-[#303c4a] hover:border-[#8a95a5]'
              }`}
              onClick={() => onSelectSheetForMapping(sheet.name)}
            >
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2 truncate">
                  <span className="font-semibold text-sm text-white truncate">{sheet.name}</span>
                  <span className="text-[10px] font-mono text-[#8a95a5] px-2 py-0.5 rounded bg-[#1f2833] border border-[#303c4a]">
                    {sheet.totalRows} satır • {sheet.totalColumns} sütun
                  </span>
                </div>
              </div>

              {/* Classification Selector */}
              <div className="flex items-center gap-1.5 mt-3 pt-2 border-t border-[#303c4a]/50" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => onClassificationChange(sheet.name, 'TEST_CASES')}
                  className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-all ${
                    config.classification === 'TEST_CASES'
                      ? 'bg-[#66fcf1]/20 text-[#66fcf1] border border-[#66fcf1]'
                      : 'bg-[#1f2833] text-[#8a95a5] hover:text-white border border-transparent'
                  }`}
                >
                  <Layers size={13} />
                  <span>Test Senaryoları</span>
                </button>

                <button
                  type="button"
                  onClick={() => onClassificationChange(sheet.name, 'TEST_DATA')}
                  className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-all ${
                    config.classification === 'TEST_DATA'
                      ? 'bg-amber-500/20 text-amber-400 border border-amber-500'
                      : 'bg-[#1f2833] text-[#8a95a5] hover:text-white border border-transparent'
                  }`}
                >
                  <Database size={13} />
                  <span>Test Verisi</span>
                </button>

                <button
                  type="button"
                  onClick={() => onClassificationChange(sheet.name, 'IGNORE')}
                  className={`py-1.5 px-2.5 rounded-lg text-xs font-medium flex items-center justify-center gap-1 transition-all ${
                    config.classification === 'IGNORE'
                      ? 'bg-gray-700/50 text-gray-300 border border-gray-500'
                      : 'bg-[#1f2833] text-[#8a95a5] hover:text-white border border-transparent'
                  }`}
                  title="Bu sayfayı içe aktarma"
                >
                  <EyeOff size={13} />
                  <span>Yoksay</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
