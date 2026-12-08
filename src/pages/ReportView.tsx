import React, { useState, useEffect } from 'react';
import {
  FileText,
  FolderOpen,
  ArrowLeft,
  FileSpreadsheet,
  Video,
  CheckCircle2,
  XCircle,
  Clock,
  RefreshCw,
  Search,
} from 'lucide-react';
import { HistoricalRunSummary } from '../types/runner';
import { RunHistoryService } from '../services/runHistoryService';

interface ReportViewProps {
  onBackToStudio: () => void;
  onOpenEvidenceFolder: () => void;
}

export const ReportView: React.FC<ReportViewProps> = ({
  onBackToStudio,
  onOpenEvidenceFolder,
}) => {
  const [runs, setRuns] = useState<HistoricalRunSummary[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const fetchRuns = async () => {
    setIsLoading(true);
    try {
      const data = await RunHistoryService.getHistoricalRuns();
      setRuns(data);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchRuns();
  }, []);

  const filteredRuns = runs.filter((r) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      r.runId.toLowerCase().includes(q) ||
      (r.workbookName && r.workbookName.toLowerCase().includes(q)) ||
      (r.formattedDate && r.formattedDate.toLowerCase().includes(q))
    );
  });

  return (
    <div className="p-8 max-w-6xl mx-auto animate-fade-in select-none space-y-8">
      {/* Top Bar */}
      <div className="flex justify-between items-end border-b border-[#303c4a] pb-4">
        <div>
          <button
            onClick={onBackToStudio}
            className="text-xs text-[#8a95a5] hover:text-white flex items-center gap-1.5 mb-2 font-mono transition-colors"
          >
            <ArrowLeft size={13} /> Dashboard'a Dön
          </button>
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-[#66fcf1]/10 text-[#66fcf1] border border-[#66fcf1]/30">
              <FileText size={22} />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-white tracking-tight">Regresyon ve Test Raporları</h1>
              <p className="text-xs text-[#8a95a5]">
                Dışa aktarılan Excel sonuç tabloları, video kayıtları ve çalışma telemetrisi
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={fetchRuns}
            disabled={isLoading}
            className="flex items-center gap-2 bg-[#1f2833] hover:bg-[#2c394b] text-white px-4 py-2 rounded-lg border border-[#303c4a] hover:border-[#66fcf1] text-xs font-semibold transition-all"
          >
            <RefreshCw size={14} className={isLoading ? 'animate-spin text-[#66fcf1]' : ''} />
            <span>Yenile</span>
          </button>

          <button
            onClick={onOpenEvidenceFolder}
            className="flex items-center gap-2 text-xs font-bold text-black bg-[#66fcf1] hover:bg-[#45a29e] px-4 py-2 rounded-lg shadow-md shadow-[#66fcf1]/20 transition-all"
          >
            <FolderOpen size={14} />
            <span>Kanıt Klasörünü Aç</span>
          </button>
        </div>
      </div>

      {runs.length === 0 ? (
        <div className="p-12 text-center rounded-xl bg-[#161a22] border border-[#303c4a] space-y-4">
          <FileSpreadsheet size={40} className="text-[#8a95a5] mx-auto opacity-50" />
          <h3 className="text-base font-bold text-white">Henüz Kaydedilmiş Rapor Bulunmuyor</h3>
          <p className="text-xs text-[#8a95a5] max-w-md mx-auto leading-relaxed">
            Test yürütmeleri tamamlandığında üretilen Excel sonuç dosyaları ve ekran kayıtları burada listelenir.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Search Bar */}
          <div className="relative max-w-md">
            <Search size={14} className="text-[#8a95a5] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Rapor ara..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-[#161a22] border border-[#303c4a] rounded-lg pl-9 pr-3 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#66fcf1]"
            />
          </div>

          {/* Reports Table */}
          <div className="rounded-xl bg-[#161a22] border border-[#303c4a] overflow-hidden shadow-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0b0c10] text-[#8a95a5] border-b border-[#303c4a] font-mono">
                <tr>
                  <th className="p-3.5">KOŞUM & RAPOR</th>
                  <th className="p-3.5">TARİH</th>
                  <th className="p-3.5">DURUM</th>
                  <th className="p-3.5">SENARYO SONUCU</th>
                  <th className="p-3.5 text-right">EYLEMLER</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#303c4a]/50">
                {filteredRuns.map((run) => {
                  const isAllPass = run.failedCases === 0 && run.blockedCases === 0;

                  return (
                    <tr key={run.runId} className="hover:bg-[#1f2833]/50 transition-colors">
                      <td className="p-3.5">
                        <div className="flex items-center gap-3">
                          <div className="p-2 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                            <FileSpreadsheet size={16} />
                          </div>
                          <div>
                            <span className="font-bold text-white block font-mono text-xs">
                              {run.runId}
                            </span>
                            {run.workbookName && (
                              <span className="text-[11px] text-[#8a95a5] font-mono block">
                                {run.workbookName}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="p-3.5 text-[#8a95a5] font-mono">
                        <div className="flex items-center gap-1.5">
                          <Clock size={12} />
                          <span>{run.formattedDate}</span>
                        </div>
                      </td>

                      <td className="p-3.5">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold inline-flex items-center gap-1 ${
                            isAllPass
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                              : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                          }`}
                        >
                          {isAllPass ? <CheckCircle2 size={10} /> : <XCircle size={10} />}
                          <span>{run.status}</span>
                        </span>
                      </td>

                      <td className="p-3.5 font-mono">
                        <div className="flex items-center gap-2">
                          <span className="text-emerald-400 font-bold">{run.passedCases} PASS</span>
                          {run.failedCases > 0 && (
                            <span className="text-red-400 font-bold">{run.failedCases} FAIL</span>
                          )}
                          {run.blockedCases > 0 && (
                            <span className="text-orange-400 font-bold">{run.blockedCases} BLOCKED</span>
                          )}
                          <span className="text-[#8a95a5]">/ {run.totalCases}</span>
                        </div>
                      </td>

                      <td className="p-3.5 text-right">
                        <div className="flex items-center justify-end gap-2">
                          {run.resultsWorkbookPath && (
                            <button
                              onClick={() => RunHistoryService.openPath(run.resultsWorkbookPath!)}
                              className="px-2.5 py-1.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-[11px] font-bold flex items-center gap-1.5 transition-all"
                              title="Excel Sonuç Raporunu Aç"
                            >
                              <FileSpreadsheet size={12} />
                              <span>Excel Aç</span>
                            </button>
                          )}

                          {run.videoFiles.length > 0 && (
                            <button
                              onClick={() => RunHistoryService.openPath(run.videoFiles[0])}
                              className="px-2.5 py-1.5 rounded bg-purple-500/20 hover:bg-purple-500/30 text-purple-300 border border-purple-500/40 text-[11px] font-bold flex items-center gap-1.5 transition-all"
                              title="MP4 Ekran Kaydını Oynat"
                            >
                              <Video size={12} />
                              <span>Video</span>
                            </button>
                          )}

                          <button
                            onClick={() => RunHistoryService.openPath(run.runDir)}
                            className="p-1.5 rounded bg-[#0b0c10] hover:bg-[#303c4a] text-[#8a95a5] hover:text-white border border-[#303c4a] transition-all"
                            title="Klasörü Aç"
                          >
                            <FolderOpen size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
