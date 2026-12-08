import React from 'react';
import { TestDataRecord } from '../../types/excel';
import { ExcelService } from '../../services/excelService';
import { Database, ShieldCheck } from 'lucide-react';

interface TestDataSourceCardProps {
  testData: TestDataRecord[];
  sourceSheetName?: string;
}

export const TestDataSourceCard: React.FC<TestDataSourceCardProps> = ({
  testData,
  sourceSheetName,
}) => {
  if (!testData || testData.length === 0) {
    return null;
  }

  return (
    <div className="bg-[#1f2833] p-4 rounded-xl border border-[#303c4a] space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Database size={16} className="text-amber-400" />
          <span className="text-xs font-bold text-white uppercase tracking-wider">
            Test Data Source {sourceSheetName ? `(${sourceSheetName})` : ''}
          </span>
          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
            {testData.length} Kayıt Algılandı
          </span>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-emerald-400 font-mono">
          <ShieldCheck size={13} />
          <span>Maskelenmiş Veri</span>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 pt-1">
        {testData.map((td) => {
          const displayPhone = td.maskedMsisdn || (td.fields.msisdn ? ExcelService.maskSensitiveValue('msisdn', td.fields.msisdn) : '');

          return (
            <div
              key={td.id}
              className="px-3 py-1.5 rounded-lg bg-[#0b0c10] border border-[#303c4a] flex items-center gap-2 text-xs"
            >
              <span className="font-semibold text-white">{td.key}</span>
              {td.subProfile && (
                <span className="text-gray-400 text-[11px]">• {td.subProfile}</span>
              )}
              {displayPhone && (
                <>
                  <span className="text-[#8a95a5]">→</span>
                  <span className="font-mono text-amber-300 text-[11px]">{displayPhone}</span>
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
