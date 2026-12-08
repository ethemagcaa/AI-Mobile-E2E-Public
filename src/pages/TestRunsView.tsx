import React, { useState, useEffect } from 'react';
import {
  Activity,
  CheckCircle2,
  XCircle,
  Clock,
  FolderOpen,
  FileSpreadsheet,
  Video,
  ExternalLink,
  RefreshCw,
  Search,
  Layers,
} from 'lucide-react';
import { HistoricalRunSummary } from '../types/runner';
import { RunHistoryService } from '../services/runHistoryService';

interface TestRunsViewProps {
  onOpenLiveStudio: () => void;
}

export const TestRunsView: React.FC<TestRunsViewProps> = ({ onOpenLiveStudio }) => {
  const [runs, setRuns] = useState<HistoricalRunSummary[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRun, setSelectedRun] = useState<HistoricalRunSummary | null>(null);
  const [executionDetails, setExecutionDetails] = useState<any[] | null>(null);
  const [isLoadingDetails, setIsLoadingDetails] = useState(false);

  const fetchRuns = async () => {
    setIsLoading(true);
    try {
      const data = await RunHistoryService.getHistoricalRuns();
      setRuns(data);
      if (data.length > 0) {
        if (!selectedRun || !data.some((r) => r.runId === selectedRun.runId)) {
          setSelectedRun(data[0]);
        }
      }
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchRuns();
  }, []);

  useEffect(() => {
    if (selectedRun?.runDir) {
      setIsLoadingDetails(true);
      RunHistoryService.getRunExecutionDetails(selectedRun.runDir)
        .then((details) => setExecutionDetails(details))
        .catch(() => setExecutionDetails(null))
        .finally(() => setIsLoadingDetails(false));
    } else {
      setExecutionDetails(null);
    }
  }, [selectedRun?.runId, selectedRun?.runDir]);

  const filteredRuns = runs.filter((r) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      r.runId.toLowerCase().includes(q) ||
      (r.workbookName && r.workbookName.toLowerCase().includes(q)) ||
      (r.sheetName && r.sheetName.toLowerCase().includes(q)) ||
      (r.formattedDate && r.formattedDate.toLowerCase().includes(q))
    );
  });

  const formatDuration = (ms?: number) => {
    if (!ms || ms <= 0) return '—';
    const totalSec = Math.round(ms / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    if (mins === 0) return `${secs} sn`;
    return `${mins} dk ${secs} sn`;
  };

  return (
    <div className="p-8 max-w-6xl mx-auto animate-fade-in select-none space-y-8">
      {/* Header */}
      <div className="flex items-end justify-between border-b border-[#303c4a] pb-4">
        <div>
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-[#66fcf1]/10 text-[#66fcf1] border border-[#66fcf1]/30">
              <Activity size={22} />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-white tracking-tight">Test Koşumları</h1>
              <p className="text-xs text-[#8a95a5]">
                Cihazda yürütülen geçmiş regresyon koşumları, sonuçlar, videolar ve kanıt klasörleri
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
        </div>
      </div>

      {runs.length === 0 ? (
        <div className="p-12 text-center rounded-xl bg-[#161a22] border border-[#303c4a] space-y-4">
          <Activity size={40} className="text-[#8a95a5] mx-auto opacity-50" />
          <h3 className="text-base font-bold text-white">Henüz Tamamlanan Test Koşumu Yok</h3>
          <p className="text-xs text-[#8a95a5] max-w-md mx-auto leading-relaxed">
            Live Device Studio üzerinden bir test süiti başlattığınızda koşum sonuçları, ekran kayıtları ve Excel raporları burada listelenecektir.
          </p>
          <button
            onClick={onOpenLiveStudio}
            className="px-5 py-2.5 rounded-lg bg-[#66fcf1] hover:bg-[#45a29e] text-black font-bold text-xs transition-all shadow-lg shadow-[#66fcf1]/20"
          >
            Live Device Studio'ya Git
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left Column: Runs List */}
          <div className="lg:col-span-1 space-y-3">
            <div className="relative">
              <Search size={14} className="text-[#8a95a5] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Koşum ID, sayfa veya tarih ara..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-[#161a22] border border-[#303c4a] rounded-lg pl-9 pr-3 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#66fcf1]"
              />
            </div>

            <div className="space-y-2 max-h-[640px] overflow-y-auto custom-scrollbar">
              {filteredRuns.map((run) => {
                const isSelected = selectedRun?.runId === run.runId;
                const isAllPass = run.failedCases === 0 && run.blockedCases === 0 && run.passedCases > 0;

                return (
                  <div
                    key={run.runId}
                    onClick={() => setSelectedRun(run)}
                    className={`p-4 rounded-xl border transition-all cursor-pointer space-y-2 ${
                      isSelected
                        ? 'bg-[#1f2833] border-[#66fcf1] shadow-[0_0_15px_rgba(102,252,241,0.1)]'
                        : 'bg-[#161a22] border-[#303c4a] hover:border-[#8a95a5]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold text-white truncate max-w-[170px]" title={run.runId}>
                        {run.runId}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold flex items-center gap-1 ${
                          isAllPass
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                            : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                        }`}
                      >
                        {isAllPass ? <CheckCircle2 size={10} /> : <XCircle size={10} />}
                        <span>{isAllPass ? 'PASS' : 'FAIL'}</span>
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-xs text-[#8a95a5]">
                      <span className="flex items-center gap-1">
                        <Clock size={12} />
                        <span>{run.formattedDate}</span>
                      </span>
                      <span className="font-mono text-white font-semibold">
                        {run.passedCases}/{run.totalCases} PASS
                      </span>
                    </div>

                    {(run.workbookName || run.sheetName) && (
                      <div className="text-[11px] font-mono text-teal-400 truncate flex items-center gap-1">
                        <FileSpreadsheet size={11} className="shrink-0" />
                        <span className="truncate">
                          {run.workbookName || ''} {run.sheetName ? `[${run.sheetName}]` : ''}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right Column: Selected Run Detail Card */}
          <div className="lg:col-span-2">
            {selectedRun ? (
              <div className="p-6 rounded-xl bg-[#161a22] border border-[#303c4a] space-y-6 shadow-xl">
                {/* Header Info */}
                <div className="flex items-start justify-between border-b border-[#303c4a] pb-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-base font-bold text-white font-mono">{selectedRun.runId}</span>
                      <span className="px-2 py-0.5 rounded bg-[#66fcf1]/10 text-[#66fcf1] border border-[#66fcf1]/30 font-mono text-[10px] font-bold">
                        {selectedRun.status}
                      </span>
                    </div>
                    <div className="text-xs text-[#8a95a5] flex items-center gap-3">
                      <span className="flex items-center gap-1">
                        <Clock size={13} />
                        <span>{selectedRun.formattedDate}</span>
                      </span>
                      {selectedRun.workbookName && (
                        <span className="flex items-center gap-1 text-cyan-300 font-mono">
                          <FileSpreadsheet size={13} />
                          <span>{selectedRun.workbookName} {selectedRun.sheetName ? `(${selectedRun.sheetName})` : ''}</span>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => RunHistoryService.openPath(selectedRun.runDir)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1f2833] hover:bg-[#303c4a] text-[#66fcf1] border border-[#303c4a] text-xs font-semibold transition-all shadow-sm"
                      title="Kanıt klasörünü Windows Explorer'da aç"
                    >
                      <FolderOpen size={13} />
                      <span>Kanıt Klasörünü Aç</span>
                    </button>
                  </div>
                </div>

                {/* Scorecards */}
                <div className="grid grid-cols-5 gap-2.5 text-center">
                  <div className="p-3 rounded-lg bg-[#0b0c10] border border-[#303c4a]">
                    <span className="text-[10px] text-[#8a95a5] font-mono block">TOPLAM</span>
                    <span className="text-base font-bold text-white mt-1 block">
                      {selectedRun.totalCases}
                    </span>
                  </div>
                  <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30">
                    <span className="text-[10px] text-emerald-400 font-mono block">BAŞARILI</span>
                    <span className="text-base font-bold text-emerald-300 mt-1 block">
                      {selectedRun.passedCases}
                    </span>
                  </div>
                  <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30">
                    <span className="text-[10px] text-red-400 font-mono block">BAŞARISIZ</span>
                    <span className="text-base font-bold text-red-300 mt-1 block">
                      {selectedRun.failedCases}
                    </span>
                  </div>
                  <div className="p-3 rounded-lg bg-orange-500/10 border border-orange-500/30">
                    <span className="text-[10px] text-orange-400 font-mono block">ENGELLENEN</span>
                    <span className="text-base font-bold text-orange-300 mt-1 block">
                      {selectedRun.blockedCases}
                    </span>
                  </div>
                  <div className="p-3 rounded-lg bg-[#0b0c10] border border-[#303c4a]">
                    <span className="text-[10px] text-cyan-400 font-mono block">TOPLAM SÜRE</span>
                    <span className="text-xs font-bold text-white mt-1.5 block font-mono">
                      {formatDuration(selectedRun.durationMs)}
                    </span>
                  </div>
                </div>

                {/* Artifacts & Evidence Actions */}
                <div className="space-y-3 pt-2 border-t border-[#303c4a]">
                  <h3 className="text-xs font-bold text-gray-300 uppercase tracking-wider">
                    Koşum Kanıtları ve Raporlar
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {/* Excel Report Action */}
                    {selectedRun.resultsWorkbookPath && (
                      <div
                        onClick={() => RunHistoryService.openPath(selectedRun.resultsWorkbookPath!)}
                        className="p-3.5 rounded-lg bg-[#0b0c10] border border-[#303c4a] hover:border-emerald-500/60 cursor-pointer transition-all flex items-center justify-between group"
                      >
                        <div className="flex items-center gap-3">
                          <div className="p-2 rounded bg-emerald-500/20 text-emerald-400">
                            <FileSpreadsheet size={18} />
                          </div>
                          <div>
                            <span className="text-xs font-bold text-white block group-hover:text-emerald-300">
                              Excel Sonuçlarını Aç
                            </span>
                            <span className="text-[10px] text-[#8a95a5] font-mono">results.xlsx (Microsoft Excel)</span>
                          </div>
                        </div>
                        <ExternalLink size={14} className="text-[#8a95a5] group-hover:text-emerald-400" />
                      </div>
                    )}

                    {/* Video Recording Action */}
                    {selectedRun.videoFiles.length > 0 && (
                      <div
                        onClick={() => RunHistoryService.openPath(selectedRun.videoFiles[0])}
                        className="p-3.5 rounded-lg bg-[#0b0c10] border border-[#303c4a] hover:border-purple-500/60 cursor-pointer transition-all flex items-center justify-between group"
                      >
                        <div className="flex items-center gap-3">
                          <div className="p-2 rounded bg-purple-500/20 text-purple-400">
                            <Video size={18} />
                          </div>
                          <div>
                            <span className="text-xs font-bold text-white block group-hover:text-purple-300">
                              Kaydı Oynat
                            </span>
                            <span className="text-[10px] text-[#8a95a5] font-mono">
                              {selectedRun.videoFiles.length} MP4 Video Dosyası
                            </span>
                          </div>
                        </div>
                        <ExternalLink size={14} className="text-[#8a95a5] group-hover:text-purple-400" />
                      </div>
                    )}
                  </div>
                </div>

                {/* Scenario Execution List from execution.json */}
                <div className="space-y-3 pt-2 border-t border-[#303c4a]">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold text-gray-300 uppercase tracking-wider flex items-center gap-1.5">
                      <Layers size={13} className="text-[#66fcf1]" />
                      <span>Yürütülen Senaryolar ({executionDetails?.length || selectedRun.totalCases})</span>
                    </h3>
                    {selectedRun.workbookName && (
                      <span className="text-[10px] text-[#8a95a5] font-mono">
                        Şablon: {selectedRun.workbookName}
                      </span>
                    )}
                  </div>

                  {isLoadingDetails ? (
                    <div className="p-4 rounded-lg bg-[#0b0c10] border border-[#303c4a] text-center text-xs text-gray-500">
                      Senaryo detayları yükleniyor...
                    </div>
                  ) : executionDetails && executionDetails.length > 0 ? (
                    <div className="max-h-64 overflow-y-auto custom-scrollbar space-y-1.5">
                      {executionDetails.map((item, idx) => (
                        <div
                          key={item.caseId || idx}
                          className="p-2.5 rounded bg-[#0b0c10] border border-[#303c4a]/50 text-xs flex items-center justify-between"
                        >
                          <div className="min-w-0 flex-1 pr-3">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[11px] font-bold text-[#66fcf1]">
                                #{item.caseId || idx + 1}
                              </span>
                              <span className="font-medium text-white truncate text-[11px]">
                                {item.caseName || `Senaryo ${idx + 1}`}
                              </span>
                            </div>
                            {item.originalActionText && (
                              <p className="text-[10px] text-gray-400 truncate mt-0.5 font-sans">
                                {item.originalActionText}
                              </p>
                            )}
                          </div>

                          <div className="shrink-0 flex items-center gap-2 font-mono">
                            {item.durationMs ? (
                              <span className="text-[10px] text-gray-400">
                                {(item.durationMs / 1000).toFixed(1)}s
                              </span>
                            ) : null}
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                item.status === 'PASS'
                                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                  : item.status === 'FAIL' || item.status === 'ERROR'
                                  ? 'bg-red-500/20 text-red-300 border border-red-500/30'
                                  : item.status === 'BLOCKED'
                                  ? 'bg-orange-500/20 text-orange-300 border border-orange-500/30'
                                  : 'bg-gray-800 text-gray-400'
                              }`}
                            >
                              {item.status}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-3 rounded-lg bg-[#0b0c10] border border-[#303c4a] text-center text-xs text-gray-500 italic">
                      Detaylı kayıt verisi doğrudan execution.json içinde kayıtlıdır.
                    </div>
                  )}
                </div>

                {/* Raw Run Directory Link */}
                <div className="p-3 rounded-lg bg-[#0b0c10] border border-[#303c4a] text-xs font-mono flex items-center justify-between">
                  <div className="truncate">
                    <span className="text-[#8a95a5] block text-[10px]">DİZİN YOLU:</span>
                    <span className="text-gray-300 truncate block mt-0.5">{selectedRun.runDir}</span>
                  </div>
                  <button
                    onClick={() => RunHistoryService.openPath(selectedRun.runDir)}
                    className="ml-3 shrink-0 text-cyan-400 hover:underline text-[11px]"
                  >
                    Explorer'da Aç
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-12 text-center rounded-xl bg-[#161a22] border border-[#303c4a] text-[#8a95a5] text-xs">
                Detayları görüntülemek için sol listeden bir koşum seçin.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
