import React, { useState, useEffect } from 'react';
import {
  Play,
  Smartphone,
  CheckCircle2,
  ArrowRight,
  Clock,
  Layers,
  Activity,
  FileSpreadsheet,
  Video,
  FolderOpen,
  ShieldCheck,
  Cpu,
  Sparkles,
  TrendingUp,
  RefreshCw,
} from 'lucide-react';
import { Device, AdbStatus } from '../types/device';
import { NormalizedTestPlan } from '../types/excel';
import { HistoricalRunSummary } from '../types/runner';
import { RunHistoryService } from '../services/runHistoryService';
import { formatDurationHms, formatDurationHuman } from '../utils/formatDuration';

interface StudioViewProps {
  onNewTest: () => void;
  onOpenLiveStudio: () => void;
  onOpenRuns: () => void;
  onOpenCases: () => void;
  selectedDevice: Device | null;
  devices: Device[];
  adbStatus: AdbStatus;
  currentTestPlan: NormalizedTestPlan | null;
}

export const StudioView: React.FC<StudioViewProps> = ({
  onNewTest,
  onOpenLiveStudio,
  onOpenRuns,
  onOpenCases,
  selectedDevice,
  devices,
  adbStatus,
  currentTestPlan,
}) => {
  const [runs, setRuns] = useState<HistoricalRunSummary[]>([]);
  const [isLoadingRuns, setIsLoadingRuns] = useState(false);

  const loadRuns = async () => {
    setIsLoadingRuns(true);
    try {
      const data = await RunHistoryService.getHistoricalRuns();
      setRuns(data);
    } catch (e) {
      console.error('Failed to load historical runs:', e);
    } finally {
      setIsLoadingRuns(false);
    }
  };

  useEffect(() => {
    loadRuns();
  }, []);

  // Real aggregate metrics calculated strictly from real persisted execution data
  const totalRuns = runs.length;
  const totalCasesAllRuns = runs.reduce((acc, r) => acc + (r.totalCases || 0), 0);
  const totalPassedAllRuns = runs.reduce((acc, r) => acc + (r.passedCases || 0), 0);
  const totalFailedAllRuns = runs.reduce((acc, r) => acc + (r.failedCases || 0), 0);
  const totalBlockedAllRuns = runs.reduce((acc, r) => acc + (r.blockedCases || 0), 0);

  const overallPassRate =
    totalCasesAllRuns > 0
      ? ((totalPassedAllRuns / totalCasesAllRuns) * 100).toFixed(1)
      : null;

  const totalCasesInPlan =
    currentTestPlan?.suites?.reduce((acc, s) => acc + s.cases.length, 0) || 0;

  const latestRun = runs[0] || null;

  return (
    <div className="p-8 max-w-7xl mx-auto animate-fade-in space-y-8 select-none transition-colors">
      {/* 1. Header Hero Area (V14 Glass Style) */}
      <div className="relative rounded-2xl p-6 sm:p-8 overflow-hidden glass-panel border border-slate-200/80 dark:border-[#303c4a]/60 shadow-xl">
        <div className="absolute top-0 right-0 w-96 h-96 bg-gradient-to-bl from-teal-500/10 via-cyan-500/5 to-transparent rounded-full blur-3xl pointer-events-none" />
        <div className="absolute bottom-0 left-0 w-72 h-72 bg-gradient-to-tr from-orange-500/10 via-amber-500/5 to-transparent rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <span className="px-3 py-1 rounded-full text-[11px] font-mono font-bold tracking-wider uppercase bg-teal-500/15 dark:bg-[#66fcf1]/15 text-teal-700 dark:text-[#66fcf1] border border-teal-500/30 dark:border-[#66fcf1]/30">
                Otonom Test Motoru V1.0
              </span>
              <span className="px-2.5 py-1 rounded-full text-[11px] font-mono font-medium bg-slate-200/60 dark:bg-[#1f2833] text-slate-700 dark:text-gray-300 border border-slate-300 dark:border-[#303c4a]">
                Universal Android
              </span>
            </div>
            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              AI Mobile QA Studio
            </h1>
            <p className="text-slate-600 dark:text-[#8a95a5] text-sm max-w-2xl leading-relaxed">
              Çok katmanlı ekran gözlemleme (Native Accessibility, UIAutomator XML ve Görsel Yedek),
              otonom navigasyon ve kanıt paketleme ile deterministik mobil test otomasyonu.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              onClick={onOpenLiveStudio}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl font-semibold text-xs transition-all border border-slate-300 dark:border-[#303c4a] bg-white/80 dark:bg-[#1f2833] text-slate-800 dark:text-white hover:border-teal-500 dark:hover:border-[#66fcf1] shadow-sm hover:scale-[1.02] active:scale-95"
            >
              <Smartphone size={15} className="text-teal-600 dark:text-[#66fcf1]" />
              <span>Live Device Studio</span>
            </button>

            <button
              onClick={onNewTest}
              className="flex items-center gap-2 px-6 py-2.5 rounded-xl font-bold text-xs transition-all bg-gradient-to-r from-teal-500 to-cyan-500 hover:from-teal-600 hover:to-cyan-600 dark:from-[#66fcf1] dark:to-[#45a29e] text-white dark:text-black shadow-lg shadow-teal-500/20 dark:shadow-[#66fcf1]/20 hover:scale-[1.03] active:scale-95"
            >
              <Play size={15} fill="currentColor" />
              <span>Yeni Test Planla</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2. Key Metrics Grid (4 Glass Cards) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {/* Card 1: Total Runs */}
        <div
          onClick={onOpenRuns}
          className="glass-card p-5 rounded-2xl cursor-pointer group select-none relative overflow-hidden"
        >
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#8a95a5]">
              Toplam Koşum
            </span>
            <div className="p-2 rounded-xl bg-teal-500/10 dark:bg-[#66fcf1]/10 text-teal-600 dark:text-[#66fcf1] border border-teal-500/20 dark:border-[#66fcf1]/20 group-hover:scale-110 transition-transform">
              <Activity size={18} />
            </div>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-slate-900 dark:text-white font-mono">
              {totalRuns}
            </span>
            <span className="text-xs text-slate-500 dark:text-[#8a95a5] font-medium">koşum</span>
          </div>
          <div className="flex items-center justify-between mt-3 text-xs">
            <span className="text-slate-600 dark:text-gray-400 truncate text-[11px]">
              {latestRun ? latestRun.formattedDate : 'Henüz koşum yok'}
            </span>
            <span className="text-teal-600 dark:text-[#66fcf1] group-hover:translate-x-1 transition-transform inline-flex items-center font-bold text-[11px]">
              Detay <ArrowRight size={12} className="ml-0.5" />
            </span>
          </div>
        </div>

        {/* Card 2: Pass Rate */}
        <div className="glass-card p-5 rounded-2xl relative overflow-hidden select-none">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#8a95a5]">
              Başarı Oranı (Pass Rate)
            </span>
            <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
              <TrendingUp size={18} />
            </div>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-emerald-600 dark:text-emerald-400 font-mono">
              {overallPassRate !== null ? `%${overallPassRate}` : '—'}
            </span>
            <span className="text-xs text-slate-500 dark:text-[#8a95a5] font-medium">
              {totalPassedAllRuns}/{totalCasesAllRuns || 0} PASS
            </span>
          </div>
          <div className="flex items-center gap-1.5 mt-1.5 text-[10px] font-mono text-slate-500 dark:text-[#8a95a5]">
            <span className="text-emerald-500 font-bold">{totalPassedAllRuns}P</span>
            <span>/</span>
            <span className="text-rose-500 font-bold">{totalFailedAllRuns}F</span>
            {totalBlockedAllRuns > 0 && (
              <>
                <span>/</span>
                <span className="text-amber-500 font-bold">{totalBlockedAllRuns}B</span>
              </>
            )}
          </div>
          {/* Progress bar */}
          <div className="w-full bg-slate-200 dark:bg-[#0b0c10] h-1.5 rounded-full mt-2 overflow-hidden">
            <div
              className="bg-emerald-500 h-full rounded-full transition-all duration-500"
              style={{
                width: `${overallPassRate !== null ? Math.min(100, Math.max(0, Number(overallPassRate))) : 0}%`,
              }}
            />
          </div>
        </div>

        {/* Card 3: Active Device */}
        <div
          onClick={onOpenLiveStudio}
          className="glass-card p-5 rounded-2xl cursor-pointer group select-none relative overflow-hidden"
        >
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#8a95a5]">
              Aktif Donanım
            </span>
            <div className="p-2 rounded-xl bg-cyan-500/10 text-cyan-500 border border-cyan-500/20 group-hover:scale-110 transition-transform">
              <Smartphone size={18} />
            </div>
          </div>
          <div className="text-lg font-bold text-slate-900 dark:text-white truncate">
            {selectedDevice ? selectedDevice.name : adbStatus.available ? 'Cihaz Bekleniyor' : 'ADB Yok'}
          </div>
          <div className="flex items-center justify-between mt-3 text-xs font-mono">
            {selectedDevice ? (
              <span className="text-emerald-500 flex items-center gap-1 font-semibold text-[11px]">
                <CheckCircle2 size={12} /> {selectedDevice.status} ({selectedDevice.connectionType})
              </span>
            ) : (
              <span className="text-slate-500 dark:text-[#8a95a5] text-[11px]">
                {devices.length > 0 ? `${devices.length} cihaz bağlı` : 'USB bağlayın'}
              </span>
            )}
            <span className="text-slate-500 dark:text-[#8a95a5] text-[11px]">
              {selectedDevice ? `${selectedDevice.screenWidth || 1080}x${selectedDevice.screenHeight || 2340}` : '---'}
            </span>
          </div>
        </div>

        {/* Card 4: Loaded Test Plan */}
        <div
          onClick={onOpenCases}
          className="glass-card p-5 rounded-2xl cursor-pointer group select-none relative overflow-hidden"
        >
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#8a95a5]">
              Yüklü Test Planı
            </span>
            <div className="p-2 rounded-xl bg-orange-500/10 text-orange-500 border border-orange-500/20 group-hover:scale-110 transition-transform">
              <Layers size={18} />
            </div>
          </div>
          <div className="text-lg font-bold text-slate-900 dark:text-white truncate" title={currentTestPlan?.fileName || 'Aktif Plan Yok'}>
            {currentTestPlan?.fileName || 'Aktif Plan Yok'}
          </div>
          <div className="flex items-center justify-between mt-3 text-xs font-mono">
            <span className="text-teal-600 dark:text-[#66fcf1] font-bold text-[11px]">
              {totalCasesInPlan} Senaryo
            </span>
            <span className="text-slate-500 dark:text-[#8a95a5] text-[11px]">
              {currentTestPlan?.suites?.length || 0} Sayfa / Süit
            </span>
          </div>
        </div>
      </div>

      {/* 3. Middle Spotlight Section: Latest Run + Universal Compatibility Card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column (7 cols): Latest Run Spotlight */}
        <div className="lg:col-span-7 glass-panel p-6 rounded-2xl border border-slate-200/80 dark:border-[#303c4a]/60 shadow-xl space-y-5">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#303c4a] pb-4">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-teal-500/10 dark:bg-[#66fcf1]/10 text-teal-600 dark:text-[#66fcf1]">
                <Sparkles size={16} />
              </div>
              <div>
                <div className="text-xs font-mono font-bold uppercase tracking-wider text-teal-600 dark:text-[#66fcf1]">
                  Son Koşum Raporu
                </div>
                <div className="text-base font-bold text-slate-900 dark:text-white font-mono">
                  {latestRun ? latestRun.runId : 'Henüz Koşum Yapılmadı'}
                </div>
              </div>
            </div>

            {latestRun && (
              <div className="flex items-center gap-2 font-mono text-xs">
                {/* Live Duration Badge */}
                <div className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-slate-100 dark:bg-[#1f2833] border border-slate-300 dark:border-[#303c4a] text-slate-800 dark:text-gray-200 font-bold">
                  <Clock size={12} className="text-teal-500 dark:text-[#66fcf1]" />
                  <span>{formatDurationHms(latestRun.durationMs)}</span>
                  {latestRun.durationMs ? (
                    <span className="text-[10px] text-slate-500 dark:text-[#8a95a5] font-normal">
                      ({formatDurationHuman(latestRun.durationMs)})
                    </span>
                  ) : null}
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/30 font-bold text-[11px]">
                  {latestRun.status || 'COMPLETED'}
                </span>
              </div>
            )}
          </div>

          {latestRun ? (
            <>
              {/* Counters Grid */}
              <div className="grid grid-cols-4 gap-3 text-center font-mono">
                <div className="p-3 rounded-xl bg-slate-100/80 dark:bg-[#0b0c10] border border-slate-200 dark:border-[#303c4a]">
                  <span className="text-slate-500 dark:text-[#8a95a5] text-[11px] block">Toplam</span>
                  <span className="text-xl font-bold text-slate-900 dark:text-white mt-0.5 block">
                    {latestRun.totalCases}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30">
                  <span className="text-emerald-600 dark:text-emerald-400 text-[11px] block">PASS</span>
                  <span className="text-xl font-bold text-emerald-600 dark:text-emerald-300 mt-0.5 block">
                    {latestRun.passedCases}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30">
                  <span className="text-rose-600 dark:text-rose-400 text-[11px] block">FAIL</span>
                  <span className="text-xl font-bold text-rose-600 dark:text-rose-300 mt-0.5 block">
                    {latestRun.failedCases}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30">
                  <span className="text-amber-600 dark:text-amber-400 text-[11px] block">BLOCKED</span>
                  <span className="text-xl font-bold text-amber-600 dark:text-amber-300 mt-0.5 block">
                    {latestRun.blockedCases || 0}
                  </span>
                </div>
              </div>

              {/* Action Buttons for Evidence & Exported Excel */}
              <div className="flex flex-wrap items-center gap-3 pt-2">
                {latestRun.resultsWorkbookPath && (
                  <button
                    onClick={() => RunHistoryService.openPath(latestRun.resultsWorkbookPath!)}
                    className="flex-1 min-w-[150px] flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40 text-xs font-bold transition-all shadow-sm hover:scale-[1.02]"
                    title="Excel Sonuçları ve Koşum Özeti sayfasını aç"
                  >
                    <FileSpreadsheet size={15} className="text-emerald-500" />
                    <span>Excel Sonuçlarını Aç</span>
                  </button>
                )}

                {latestRun.videoFiles && latestRun.videoFiles.length > 0 && (
                  <button
                    onClick={() => RunHistoryService.openPath(latestRun.videoFiles[0])}
                    className="flex-1 min-w-[130px] flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-purple-600/15 hover:bg-purple-600/25 text-purple-700 dark:text-purple-300 border border-purple-500/40 text-xs font-bold transition-all shadow-sm hover:scale-[1.02]"
                    title="Koşum video kaydını oynat"
                  >
                    <Video size={15} className="text-purple-500" />
                    <span>Kaydı Oynat</span>
                  </button>
                )}

                <button
                  onClick={() => RunHistoryService.openPath(latestRun.runDir)}
                  className="flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-slate-100 dark:bg-[#1f2833] hover:bg-slate-200 dark:hover:bg-[#2c394b] text-slate-800 dark:text-[#66fcf1] border border-slate-300 dark:border-[#303c4a] text-xs font-bold transition-all shadow-sm"
                  title="Kanıt klasörünü aç"
                >
                  <FolderOpen size={15} />
                  <span>Kanıt Klasörü</span>
                </button>
              </div>
            </>
          ) : (
            <div className="text-center py-8 space-y-2">
              <Clock size={32} className="mx-auto text-slate-400 dark:text-[#8a95a5]" />
              <p className="text-sm font-medium text-slate-700 dark:text-gray-300">
                Henüz yürütülmüş bir test bulunmuyor.
              </p>
              <p className="text-xs text-slate-500 dark:text-[#8a95a5]">
                Yukarıdaki "Yeni Test Planla" butonuna tıklayarak Excel test listenizi içeri aktarabilir ve ilk koşumunuzu başlatabilirsiniz.
              </p>
            </div>
          )}
        </div>

        {/* Right Column (5 cols): Universal Driver & Compatibility Engine Widget */}
        <div className="lg:col-span-5 glass-panel p-6 rounded-2xl border border-slate-200/80 dark:border-[#303c4a]/60 shadow-xl space-y-5">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#303c4a] pb-4">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-cyan-500/10 text-cyan-500">
                <Cpu size={16} />
              </div>
              <div>
                <div className="text-xs font-mono font-bold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">
                  Universal Android Driver
                </div>
                <div className="text-base font-bold text-slate-900 dark:text-white">
                  İnceleme & Dayanıklılık
                </div>
              </div>
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 text-[10px] font-mono font-bold">
              AKTİF
            </span>
          </div>

          <div className="space-y-3 text-xs">
            {/* Layered Inspection Strategy */}
            <div className="p-3.5 rounded-xl bg-slate-100/70 dark:bg-[#0b0c10] border border-slate-200 dark:border-[#303c4a]/60 space-y-2">
              <span className="font-semibold text-slate-800 dark:text-gray-200 block text-[11px] uppercase tracking-wide">
                Çok Katmanlı Ekran İnceleme Stratejisi
              </span>
              <div className="space-y-1.5 font-mono text-[11px]">
                <div className="flex items-center justify-between text-emerald-600 dark:text-emerald-400">
                  <span className="flex items-center gap-1.5">
                    <CheckCircle2 size={12} /> 1. Native Accessibility Snapshot
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-[#8a95a5]">Birincil</span>
                </div>
                <div className="flex items-center justify-between text-cyan-600 dark:text-cyan-400">
                  <span className="flex items-center gap-1.5">
                    <CheckCircle2 size={12} /> 2. UIAutomator XML Dump
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-[#8a95a5]">Yedek</span>
                </div>
                <div className="flex items-center justify-between text-slate-600 dark:text-gray-400">
                  <span className="flex items-center gap-1.5">
                    <CheckCircle2 size={12} /> 3. ADB Visual Screenshot Fallback
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-[#8a95a5]">Görsel</span>
                </div>
              </div>
            </div>

            {/* Device Safety & Capabilities */}
            <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
              <div className="p-2.5 rounded-xl bg-slate-100/70 dark:bg-[#0b0c10] border border-slate-200 dark:border-[#303c4a]/60">
                <span className="text-slate-500 dark:text-[#8a95a5] block text-[10px]">Klavye Koruması</span>
                <span className="font-bold text-slate-800 dark:text-white flex items-center gap-1 mt-0.5">
                  <ShieldCheck size={12} className="text-emerald-500" /> Otomatik Gizleme
                </span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-100/70 dark:bg-[#0b0c10] border border-slate-200 dark:border-[#303c4a]/60">
                <span className="text-slate-500 dark:text-[#8a95a5] block text-[10px]">Hata İzolasyonu</span>
                <span className="font-bold text-slate-800 dark:text-white flex items-center gap-1 mt-0.5">
                  <ShieldCheck size={12} className="text-emerald-500" /> Bounded Recovery
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 4. Execution History Section (Glass Table) */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Geçmiş Test Koşumları
            </h2>
            <p className="text-xs text-slate-500 dark:text-[#8a95a5]">
              Gerçek cihaz koşumlarının süreleri, video kayıtları ve otomatik üretilen Excel sonuçları
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={loadRuns}
              disabled={isLoadingRuns}
              title="Koşum listesini yenile"
              className="p-1.5 rounded-lg border border-slate-300 dark:border-[#303c4a] bg-slate-100 dark:bg-[#1f2833] text-slate-700 dark:text-gray-300 hover:text-teal-600 dark:hover:text-[#66fcf1] transition-all"
            >
              <RefreshCw size={13} className={isLoadingRuns ? 'animate-spin text-teal-500' : ''} />
            </button>
            <button
              onClick={onOpenRuns}
              className="text-xs text-teal-600 dark:text-[#66fcf1] hover:underline font-mono flex items-center gap-1 font-semibold"
            >
              <span>Tümünü Gör ({runs.length})</span>
              <ArrowRight size={12} />
            </button>
          </div>
        </div>

        {runs.length === 0 ? (
          <div className="glass-panel rounded-2xl border border-slate-200/80 dark:border-[#303c4a]/60 p-12 text-center shadow-lg">
            <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-[#0b0c10] border border-slate-300 dark:border-[#303c4a] flex items-center justify-center text-slate-400 dark:text-[#8a95a5] mx-auto mb-3">
              <Clock size={24} />
            </div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white mb-1">
              Kayıtlı Test Koşumu Bulunmuyor
            </h3>
            <p className="text-xs text-slate-500 dark:text-[#8a95a5] max-w-sm mx-auto">
              Testleri başlattığınızda sistem otonom olarak video kaydeder ve 'Koşum Özeti' içeren Excel sonuç dosyasını üretir.
            </p>
          </div>
        ) : (
          <div className="glass-panel rounded-2xl border border-slate-200/80 dark:border-[#303c4a]/60 overflow-hidden shadow-xl divide-y divide-slate-200 dark:divide-[#303c4a]/50">
            {runs.slice(0, 6).map((run) => (
              <div
                key={run.runId}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-100/50 dark:hover:bg-[#1f2833]/40 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="p-2.5 rounded-xl bg-teal-500/10 dark:bg-[#66fcf1]/10 text-teal-600 dark:text-[#66fcf1] border border-teal-500/20 dark:border-[#66fcf1]/20 shrink-0">
                    <FileSpreadsheet size={16} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900 dark:text-white font-mono text-xs truncate">
                        {run.runId}
                      </span>
                      {run.workbookName && (
                        <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-slate-100 dark:bg-[#1f2833] text-slate-600 dark:text-gray-300 border border-slate-200 dark:border-[#303c4a] truncate max-w-[140px]">
                          {run.workbookName}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-500 dark:text-[#8a95a5] font-mono block mt-0.5">
                      {run.formattedDate}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-4 sm:gap-6 shrink-0 justify-between sm:justify-end">
                  {/* Duration Badge */}
                  <div className="flex items-center gap-1.5 text-xs font-mono text-slate-700 dark:text-gray-300 bg-slate-100 dark:bg-[#0b0c10] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#303c4a]">
                    <Clock size={11} className="text-teal-500" />
                    <span className="font-bold">{formatDurationHms(run.durationMs)}</span>
                  </div>

                  {/* Pass / Fail Count */}
                  <div className="font-mono text-xs text-right">
                    <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                      {run.passedCases}/{run.totalCases} PASS
                    </span>
                    {run.failedCases > 0 && (
                      <span className="text-rose-500 font-bold ml-1.5">
                        ({run.failedCases} FAIL)
                      </span>
                    )}
                  </div>

                  {/* Action Buttons */}
                  <div className="flex items-center gap-1.5">
                    {run.resultsWorkbookPath && (
                      <button
                        onClick={() => RunHistoryService.openPath(run.resultsWorkbookPath!)}
                        className="px-2.5 py-1 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-xs font-mono font-bold transition-all"
                        title="Excel sonuçlarını aç"
                      >
                        Excel
                      </button>
                    )}
                    {run.videoFiles && run.videoFiles.length > 0 && (
                      <button
                        onClick={() => RunHistoryService.openPath(run.videoFiles[0])}
                        className="px-2.5 py-1 rounded-lg bg-purple-500/10 hover:bg-purple-500/20 text-purple-700 dark:text-purple-300 border border-purple-500/30 text-xs font-mono font-bold transition-all"
                        title="Video kaydını aç"
                      >
                        Video
                      </button>
                    )}
                    <button
                      onClick={() => RunHistoryService.openPath(run.runDir)}
                      className="p-1 rounded-lg hover:bg-slate-200 dark:hover:bg-[#1f2833] text-slate-500 dark:text-gray-400 hover:text-slate-800 dark:hover:text-white transition-colors"
                      title="Kanıt klasörünü aç"
                    >
                      <FolderOpen size={14} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
