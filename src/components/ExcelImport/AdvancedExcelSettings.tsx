import React, { useState } from 'react';
import {
  RawSheet,
  SheetClassificationConfig,
  SheetType,
  TestDataRecord,
} from '../../types/excel';
import { SheetClassifier } from './SheetClassifier';
import { ColumnMapper } from './ColumnMapper';
import { Settings2, ChevronDown, ChevronUp } from 'lucide-react';

interface AdvancedExcelSettingsProps {
  rawSheets: RawSheet[];
  classifications: Record<string, SheetClassificationConfig>;
  selectedSheetName: string;
  testData: TestDataRecord[];
  onClassificationChange: (sheetName: string, classification: SheetType) => void;
  onSelectSheetForMapping: (sheetName: string) => void;
  onUpdateMapping: (concept: string, excelCol: string) => void;
  onUpdateDataBinding: (testDataKey?: string) => void;
  onAutoSuggest: () => void;
}

export const AdvancedExcelSettings: React.FC<AdvancedExcelSettingsProps> = ({
  rawSheets,
  classifications,
  selectedSheetName,
  testData,
  onClassificationChange,
  onSelectSheetForMapping,
  onUpdateMapping,
  onUpdateDataBinding,
  onAutoSuggest,
}) => {
  const [isOpen, setIsOpen] = useState<boolean>(false);

  const selectedRawSheet = rawSheets.find((s) => s.name === selectedSheetName);
  const selectedConfig = selectedSheetName ? classifications[selectedSheetName] : null;

  return (
    <div className="bg-[#1f2833] rounded-xl border border-[#303c4a] overflow-hidden transition-all">
      {/* Accordion Toggle Header */}
      <div
        onClick={() => setIsOpen(!isOpen)}
        className="p-4 flex items-center justify-between cursor-pointer hover:bg-white/[0.02] select-none"
      >
        <div className="flex items-center gap-2.5">
          <Settings2 size={16} className="text-[#8a95a5]" />
          <div>
            <span className="text-xs font-bold text-white uppercase tracking-wider">
              Gelişmiş Excel Ayarları
            </span>
            <span className="text-[11px] text-[#8a95a5] ml-2">
              (Manuel Sayfa Rolleri & Sütun Eşleştirme)
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-[#66fcf1] font-mono">
          <span>{isOpen ? 'Gizle' : 'Yapılandır'}</span>
          {isOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </div>
      </div>

      {/* Expanded Content */}
      {isOpen && (
        <div className="p-6 border-t border-[#303c4a] space-y-6 bg-[#0b0c10]/40">
          <SheetClassifier
            rawSheets={rawSheets}
            classifications={classifications}
            onClassificationChange={onClassificationChange}
            onSelectSheetForMapping={onSelectSheetForMapping}
            selectedSheetName={selectedSheetName}
          />

          {selectedRawSheet && selectedConfig && (
            <ColumnMapper
              sheet={selectedRawSheet}
              config={selectedConfig}
              availableTestData={testData}
              onUpdateMapping={onUpdateMapping}
              onUpdateDataBinding={onUpdateDataBinding}
              onAutoSuggest={onAutoSuggest}
            />
          )}
        </div>
      )}
    </div>
  );
};
