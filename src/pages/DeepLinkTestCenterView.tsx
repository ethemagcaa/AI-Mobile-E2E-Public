import React, { useState, useEffect } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import {
  ExternalLink,
  Play,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Upload,
  Download,
  ShieldCheck,
  Smartphone,
  Globe,
  Layers,
  Clock,
  FolderOpen,
  StopCircle,
} from 'lucide-react';
import { Device } from '../types/device';
import {
  DeepLinkTestRequest,
  DeepLinkTestResult,
  AppLinksDiagnostic,
  ExcelLinkTestCase,
  BatchLinkTestProgress,
} from '../types/linkTest';
import { DeepLinkService } from '../services/deepLinkService';

interface DeepLinkTestCenterViewProps {
  devices: Device[];
  selectedDevice: Device | null;
  onSelectDevice: (device: Device) => void;
  onOpenEvidenceFolder?: () => void;
}

export const DeepLinkTestCenterView: React.FC<DeepLinkTestCenterViewProps> = ({
  devices,
  selectedDevice,
  onSelectDevice,
  onOpenEvidenceFolder,
}) => {
  const [activeTab, setActiveTab] = useState<'single' | 'batch' | 'diagnostics'>('single');

  // Single Test State
  const [singleUri, setSingleUri] = useState<string>('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  const [singlePkg, setSinglePkg] = useState<string>('com.google.android.youtube');
  const [singleTarget, setSingleTarget] = useState<string>('');
  const [isRunningSingle, setIsRunningSingle] = useState<boolean>(false);
  const [singleResult, setSingleResult] = useState<DeepLinkTestResult | null>(null);

  // Batch Test State
  const [batchCases, setBatchCases] = useState<ExcelLinkTestCase[]>([]);
  const [isRunningBatch, setIsRunningBatch] = useState<boolean>(false);
  const [batchProgress, setBatchProgress] = useState<BatchLinkTestProgress | null>(null);
  const [batchAbortController, setBatchAbortController] = useState<AbortController | null>(null);

  // Diagnostics State
  const [diagnostics, setDiagnostics] = useState<AppLinksDiagnostic[]>([]);
  const [diagFilter, setDiagFilter] = useState<string>('');
  const [isLoadingDiag, setIsLoadingDiag] = useState<boolean>(false);

  // Load diagnostics when tab selected
  useEffect(() => {
    if (activeTab === 'diagnostics' && selectedDevice) {
      loadDiagnostics();
    }
  }, [activeTab, selectedDevice?.id]);

  const loadDiagnostics = async () => {
    if (!selectedDevice) return;
    setIsLoadingDiag(true);
    try {
      const data = await DeepLinkService.diagnoseAppLinks(selectedDevice.id);
      setDiagnostics(data);
    } catch (e) {
      console.error('Domain diagnostics load error:', e);
    } finally {
      setIsLoadingDiag(false);
    }
  };

  // Run Single Test
  const handleRunSingleTest = async () => {
    if (!selectedDevice) {
      alert('Lütfen önce aktif bir Android cihazı seçin.');
      return;
    }

    setIsRunningSingle(true);
    setSingleResult(null);

    try {
      const req: DeepLinkTestRequest = {
        deviceId: selectedDevice.id,
        uri: singleUri.trim(),
        expectedPackage: singlePkg.trim(),
        expectedText: singleTarget.trim() ? singleTarget.trim() : undefined,
      };

      const result = await DeepLinkService.testSingleLink(req);
      setSingleResult(result);
    } catch (e: any) {
      setSingleResult({
        testId: 'ERR',
        uri: singleUri,
        expectedPackage: singlePkg,
        status: 'FAIL',
        failureReason: 'INTENT_RESOLUTION_FAILED',
        durationMs: 0,
        details: `Test yürütme hatası: ${String(e)}`,
        browserFallbackDetected: false,
        chooserDetected: false,
        timestamp: new Date().toISOString(),
      });
    } finally {
      setIsRunningSingle(false);
    }
  };

  // Preset shortcuts
  const applyPreset = (presetType: 'youtube' | 'chrome' | 'custom') => {
    if (presetType === 'youtube') {
      setSingleUri('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
      setSinglePkg('com.google.android.youtube');
      setSingleTarget('');
    } else if (presetType === 'chrome') {
      setSingleUri('https://www.google.com');
      setSinglePkg('com.android.chrome');
      setSingleTarget('');
    } else if (presetType === 'custom') {
      setSingleUri('myapp://checkout/success?orderId=9821');
      setSinglePkg('com.example.app');
      setSingleTarget('Sipariş Onaylandı');
    }
  };

  // Handle Excel Upload
  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const buffer = await file.arrayBuffer();
      const parsed = await DeepLinkService.parseExcelLinkSheet(buffer);
      setBatchCases(parsed);
      setBatchProgress(null);
    } catch (err: any) {
      alert(`Excel yükleme hatası: ${String(err.message || err)}`);
    }
  };

  // Run Batch Tests
  const handleRunBatch = async () => {
    if (!selectedDevice) {
      alert('Lütfen önce bir Android cihaz seçin.');
      return;
    }
    if (batchCases.length === 0) {
      alert('Koşulacak test senaryosu bulunamadı.');
      return;
    }

    const controller = new AbortController();
    setBatchAbortController(controller);
    setIsRunningBatch(true);

    try {
      const updated = await DeepLinkService.runBatchLinkTests(
        batchCases,
        selectedDevice.id,
        (progress) => setBatchProgress(progress),
        controller.signal
      );
      setBatchCases(updated);
    } catch (err: any) {
      console.error('Batch execution error:', err);
    } finally {
      setIsRunningBatch(false);
      setBatchAbortController(null);
    }
  };

  // Cancel Batch
  const handleCancelBatch = () => {
    if (batchAbortController) {
      batchAbortController.abort();
    }
  };

  // Export Results
  const handleExportExcel = () => {
    if (batchCases.length === 0) return;
    const blob = DeepLinkService.exportResultsToExcelBlob(batchCases);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `DeepLink_Test_Sonuclari_${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Filtered diagnostics
  const filteredDiagnostics = diagnostics.filter(
    (d) =>
      d.packageName.toLowerCase().includes(diagFilter.toLowerCase()) ||
      d.domains.some((dom) => dom.toLowerCase().includes(diagFilter.toLowerCase()))
  );

  return (
    <div className="h-full flex flex-col p-6 space-y-6 overflow-y-auto dark:bg-[#0b0c10] bg-slate-50 transition-colors select-none text-slate-900 dark:text-slate-100">
      {/* Top Header Card */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-5 rounded-2xl border dark:border-[#303c4a]/70 border-slate-200/80 dark:bg-[#161a22]/80 bg-white/80 backdrop-blur-xl shadow-xl">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-gradient-to-tr from-teal-500/20 to-cyan-500/30 dark:from-[#66fcf1]/20 dark:to-[#45a29e]/30 flex items-center justify-center border border-teal-500/30 dark:border-[#66fcf1]/40 text-teal-400 dark:text-[#66fcf1] shadow-[0_0_20px_rgba(102,252,241,0.2)]">
            <ExternalLink size={24} />
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-extrabold tracking-tight">App Link & Deep Link Test Merkezi</h1>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-teal-500/10 text-teal-400 dark:bg-[#66fcf1]/10 dark:text-[#66fcf1] border border-teal-500/20">
                PHASE J
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-[#8a95a5] mt-0.5">
              Android Intent çözümleme, HTTPS App Link doğrulama, Browser Fallback tespiti ve UI hiyerarşi assertion
            </p>
          </div>
        </div>

        {/* Device Selector Card */}
        <div className="flex items-center gap-3 bg-slate-100 dark:bg-[#1f2833] p-2.5 rounded-xl border dark:border-[#303c4a] border-slate-200">
          <Smartphone size={18} className="text-teal-400 dark:text-[#66fcf1]" />
          <div className="flex flex-col">
            <span className="text-[10px] uppercase font-semibold text-slate-400">Hedef Cihaz</span>
            <select
              value={selectedDevice?.id || ''}
              onChange={(e) => {
                const dev = devices.find((d) => d.id === e.target.value);
                if (dev) onSelectDevice(dev);
              }}
              className="bg-transparent text-xs font-medium focus:outline-none cursor-pointer pr-4"
            >
              {devices.length === 0 && <option value="">Cihaz Bağlı Değil</option>}
              {devices.map((d) => (
                <option key={d.id} value={d.id} className="dark:bg-[#161a22] text-slate-900 dark:text-white">
                  {d.name || d.model} ({d.id})
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-2 border-b dark:border-[#303c4a] border-slate-200 pb-2">
        <button
          onClick={() => setActiveTab('single')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
            activeTab === 'single'
              ? 'bg-teal-500/20 text-teal-300 dark:bg-[#66fcf1]/20 dark:text-[#66fcf1] border border-teal-500/30 shadow-md'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-[#1f2833]/50'
          }`}
        >
          <Play size={15} />
          Tekli Link Testi
        </button>
        <button
          onClick={() => setActiveTab('batch')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
            activeTab === 'batch'
              ? 'bg-teal-500/20 text-teal-300 dark:bg-[#66fcf1]/20 dark:text-[#66fcf1] border border-teal-500/30 shadow-md'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-[#1f2833]/50'
          }`}
        >
          <Layers size={15} />
          Toplu Excel Testi ({batchCases.length})
        </button>
        <button
          onClick={() => setActiveTab('diagnostics')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
            activeTab === 'diagnostics'
              ? 'bg-teal-500/20 text-teal-300 dark:bg-[#66fcf1]/20 dark:text-[#66fcf1] border border-teal-500/30 shadow-md'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-[#1f2833]/50'
          }`}
        >
          <ShieldCheck size={15} />
          App Links Doğrulama Tanısı
        </button>
      </div>

      {/* TAB 1: SINGLE LINK TEST */}
      {activeTab === 'single' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Form Side */}
          <div className="lg:col-span-5 flex flex-col space-y-4">
            <div className="p-5 rounded-2xl border dark:border-[#303c4a]/70 border-slate-200 dark:bg-[#161a22]/80 bg-white/80 backdrop-blur-xl shadow-xl space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-400">Test Parametreleri</span>
                {/* Presets */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] text-slate-400">Şablonlar:</span>
                  <button
                    onClick={() => applyPreset('youtube')}
                    className="text-[10px] px-2 py-0.5 rounded bg-slate-200 dark:bg-[#1f2833] hover:text-teal-400"
                  >
                    YouTube
                  </button>
                  <button
                    onClick={() => applyPreset('chrome')}
                    className="text-[10px] px-2 py-0.5 rounded bg-slate-200 dark:bg-[#1f2833] hover:text-teal-400"
                  >
                    Web/Chrome
                  </button>
                  <button
                    onClick={() => applyPreset('custom')}
                    className="text-[10px] px-2 py-0.5 rounded bg-slate-200 dark:bg-[#1f2833] hover:text-teal-400"
                  >
                    Custom Scheme
                  </button>
                </div>
              </div>

              {/* URI Input */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                  <Globe size={13} className="text-teal-400" />
                  Hedef URI / Deep Link
                </label>
                <input
                  type="text"
                  value={singleUri}
                  onChange={(e) => setSingleUri(e.target.value)}
                  placeholder="https://example.com/page veya myapp://item/123"
                  className="w-full px-3.5 py-2.5 rounded-xl border dark:border-[#303c4a] border-slate-300 dark:bg-[#0b0c10] bg-white text-xs font-mono focus:outline-none focus:ring-1 focus:ring-teal-400"
                />
              </div>

              {/* Expected Package Input */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                  <Smartphone size={13} className="text-teal-400" />
                  Beklenen Uygulama Paketi (Expected Package)
                </label>
                <input
                  type="text"
                  value={singlePkg}
                  onChange={(e) => setSinglePkg(e.target.value)}
                  placeholder="com.example.app"
                  className="w-full px-3.5 py-2.5 rounded-xl border dark:border-[#303c4a] border-slate-300 dark:bg-[#0b0c10] bg-white text-xs font-mono focus:outline-none focus:ring-1 focus:ring-teal-400"
                />
              </div>

              {/* Expected Target / Element Text (Optional) */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                  <Layers size={13} className="text-teal-400" />
                  Beklenen Ekran / Metin / Öğe (Opsiyonel Assertion)
                </label>
                <input
                  type="text"
                  value={singleTarget}
                  onChange={(e) => setSingleTarget(e.target.value)}
                  placeholder="Ekranda doğrulanacak metin veya resource-id"
                  className="w-full px-3.5 py-2.5 rounded-xl border dark:border-[#303c4a] border-slate-300 dark:bg-[#0b0c10] bg-white text-xs focus:outline-none focus:ring-1 focus:ring-teal-400"
                />
                <span className="text-[10px] text-slate-400">
                  Uygulama açıldıktan sonra UI hiyerarşisinde bu metin/öğe aranır.
                </span>
              </div>

              {/* Run Button */}
              <button
                onClick={handleRunSingleTest}
                disabled={isRunningSingle || !singleUri || !singlePkg}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-teal-500 to-cyan-500 dark:from-[#66fcf1] dark:to-[#45a29e] text-slate-900 font-bold text-xs flex items-center justify-center gap-2 shadow-lg hover:opacity-95 disabled:opacity-50 transition-all cursor-pointer"
              >
                {isRunningSingle ? (
                  <>
                    <div className="w-4 h-4 border-2 border-slate-900 border-t-transparent rounded-full animate-spin" />
                    <span>Intent Çözümleniyor & Doğrulanıyor...</span>
                  </>
                ) : (
                  <>
                    <Play size={16} />
                    <span>Deep Link Testini Başlat</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Results Side */}
          <div className="lg:col-span-7 flex flex-col space-y-4">
            {singleResult ? (
              <div className="p-5 rounded-2xl border dark:border-[#303c4a]/70 border-slate-200 dark:bg-[#161a22]/80 bg-white/80 backdrop-blur-xl shadow-xl space-y-5 animate-fade-in">
                {/* Result Header */}
                <div className="flex items-center justify-between pb-3 border-b dark:border-[#303c4a]/60 border-slate-200">
                  <div className="flex items-center gap-3">
                    {singleResult.status === 'PASS' && (
                      <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-xs font-bold">
                        <CheckCircle2 size={16} />
                        PASS
                      </div>
                    )}
                    {singleResult.status === 'FAIL' && (
                      <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-500/20 text-red-400 border border-red-500/30 text-xs font-bold">
                        <XCircle size={16} />
                        FAIL
                      </div>
                    )}
                    {singleResult.status === 'BLOCKED' && (
                      <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/30 text-xs font-bold">
                        <AlertTriangle size={16} />
                        BLOCKED
                      </div>
                    )}
                    {singleResult.failureReason && (
                      <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-lg bg-red-500/10 text-red-400 border border-red-500/20">
                        {singleResult.failureReason}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3 text-xs text-slate-400 font-mono">
                    <span className="flex items-center gap-1">
                      <Clock size={13} />
                      {singleResult.durationMs}ms
                    </span>
                    {onOpenEvidenceFolder && (
                      <button
                        onClick={onOpenEvidenceFolder}
                        title="Kanıt klasörünü aç"
                        className="p-1.5 hover:text-white rounded hover:bg-slate-800"
                      >
                        <FolderOpen size={15} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Details Narrative */}
                <div className="p-3.5 rounded-xl dark:bg-[#0b0c10] bg-slate-100 text-xs leading-relaxed font-mono">
                  {singleResult.details}
                </div>

                {/* Diagnostic metrics */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-xl dark:bg-[#1f2833]/50 bg-slate-100/70 border dark:border-[#303c4a]/40 border-slate-200">
                    <span className="text-[10px] text-slate-400 block">Açılan Paket</span>
                    <span className="font-mono font-medium truncate block" title={singleResult.resolvedPackage}>
                      {singleResult.resolvedPackage || '-'}
                    </span>
                  </div>
                  <div className="p-3 rounded-xl dark:bg-[#1f2833]/50 bg-slate-100/70 border dark:border-[#303c4a]/40 border-slate-200">
                    <span className="text-[10px] text-slate-400 block">Açılan Aktivite</span>
                    <span className="font-mono font-medium truncate block" title={singleResult.resolvedActivity}>
                      {singleResult.resolvedActivity || '-'}
                    </span>
                  </div>
                  <div className="p-3 rounded-xl dark:bg-[#1f2833]/50 bg-slate-100/70 border dark:border-[#303c4a]/40 border-slate-200">
                    <span className="text-[10px] text-slate-400 block">Browser Fallback</span>
                    <span
                      className={`font-semibold ${
                        singleResult.browserFallbackDetected ? 'text-red-400' : 'text-emerald-400'
                      }`}
                    >
                      {singleResult.browserFallbackDetected ? 'EVET (Tarayıcı)' : 'HAYIR'}
                    </span>
                  </div>
                  <div className="p-3 rounded-xl dark:bg-[#1f2833]/50 bg-slate-100/70 border dark:border-[#303c4a]/40 border-slate-200">
                    <span className="text-[10px] text-slate-400 block">App Chooser</span>
                    <span
                      className={`font-semibold ${
                        singleResult.chooserDetected ? 'text-amber-400' : 'text-emerald-400'
                      }`}
                    >
                      {singleResult.chooserDetected ? 'EVET (Seçici)' : 'HAYIR'}
                    </span>
                  </div>
                </div>

                {/* Before / After Screenshots */}
                {(singleResult.beforeScreenshot || singleResult.afterScreenshot) && (
                  <div className="space-y-2 pt-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                      Görsel Kanıt (Önce / Sonra)
                    </span>
                    <div className="grid grid-cols-2 gap-4">
                      <div className="flex flex-col items-center p-2 rounded-xl dark:bg-[#0b0c10] bg-slate-200/50 border dark:border-[#303c4a]">
                        <span className="text-[10px] font-semibold text-slate-400 mb-1">Intent Öncesi</span>
                        {singleResult.beforeScreenshot ? (
                          <img
                            src={
                              singleResult.beforeScreenshot.startsWith('data:')
                                ? singleResult.beforeScreenshot
                                : convertFileSrc(singleResult.beforeScreenshot)
                            }
                            alt="Before Screenshot"
                            className="w-full max-h-64 object-contain rounded-lg"
                          />
                        ) : (
                          <div className="h-40 flex items-center justify-center text-xs text-slate-500">
                            Görsel Yok
                          </div>
                        )}
                      </div>

                      <div className="flex flex-col items-center p-2 rounded-xl dark:bg-[#0b0c10] bg-slate-200/50 border dark:border-[#303c4a]">
                        <span className="text-[10px] font-semibold text-slate-400 mb-1">Intent Sonrası</span>
                        {singleResult.afterScreenshot ? (
                          <img
                            src={
                              singleResult.afterScreenshot.startsWith('data:')
                                ? singleResult.afterScreenshot
                                : convertFileSrc(singleResult.afterScreenshot)
                            }
                            alt="After Screenshot"
                            className="w-full max-h-64 object-contain rounded-lg"
                          />
                        ) : (
                          <div className="h-40 flex items-center justify-center text-xs text-slate-500">
                            Görsel Yok
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-12 rounded-2xl border dark:border-[#303c4a]/40 border-slate-200/70 border-dashed dark:bg-[#161a22]/40 bg-white/40 flex flex-col items-center justify-center text-center space-y-3">
                <ExternalLink size={40} className="text-slate-400/50" />
                <h3 className="text-sm font-semibold text-slate-400">Sonuç Bekleniyor</h3>
                <p className="text-xs text-slate-500 max-w-sm">
                  Hedef URI ve beklenen paketi girerek "Deep Link Testini Başlat" butonuna tıklayın.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: BATCH EXCEL TEST */}
      {activeTab === 'batch' && (
        <div className="flex flex-col space-y-5">
          {/* Batch Actions Bar */}
          <div className="flex flex-wrap items-center justify-between gap-4 p-5 rounded-2xl border dark:border-[#303c4a]/70 border-slate-200 dark:bg-[#161a22]/80 bg-white/80 backdrop-blur-xl shadow-xl">
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-teal-500/20 text-teal-300 dark:bg-[#66fcf1]/15 dark:text-[#66fcf1] border border-teal-500/30 text-xs font-semibold cursor-pointer hover:bg-teal-500/30 transition-all">
                <Upload size={16} />
                Excel Dosyası Yükle (.xlsx)
                <input type="file" accept=".xlsx,.xls" onChange={handleExcelUpload} className="hidden" />
              </label>

              {batchCases.length > 0 && (
                <span className="text-xs text-slate-400 font-mono">
                  {batchCases.length} senaryo yüklendi
                </span>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              {isRunningBatch ? (
                <button
                  onClick={handleCancelBatch}
                  className="flex items-center gap-2 px-4 py-2 rounded-xl bg-red-500/20 text-red-400 border border-red-500/30 text-xs font-semibold hover:bg-red-500/30 transition-all cursor-pointer"
                >
                  <StopCircle size={15} />
                  Durdur
                </button>
              ) : (
                <button
                  onClick={handleRunBatch}
                  disabled={batchCases.length === 0 || !selectedDevice}
                  className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-teal-500 to-cyan-500 dark:from-[#66fcf1] dark:to-[#45a29e] text-slate-900 text-xs font-bold shadow-lg hover:opacity-95 disabled:opacity-50 transition-all cursor-pointer"
                >
                  <Play size={16} />
                  Tümünü Koş ({batchCases.length})
                </button>
              )}

              <button
                onClick={handleExportExcel}
                disabled={batchCases.length === 0}
                className="flex items-center gap-2 px-4 py-2 rounded-xl border dark:border-[#303c4a] border-slate-300 text-xs font-semibold hover:bg-slate-200 dark:hover:bg-[#1f2833] disabled:opacity-50 transition-all cursor-pointer"
              >
                <Download size={15} />
                Sonuçları Dışa Aktar (results.xlsx)
              </button>
            </div>
          </div>

          {/* Batch Progress Bar */}
          {batchProgress && (
            <div className="p-4 rounded-xl dark:bg-[#161a22] bg-white border dark:border-[#303c4a] border-slate-200 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>
                  Koşum Durumu: {batchProgress.completed} / {batchProgress.total} (
                  {Math.round((batchProgress.completed / batchProgress.total) * 100)}%)
                </span>
                <div className="flex items-center gap-3 text-xs font-mono">
                  <span className="text-emerald-400 font-bold">{batchProgress.passed} PASS</span>
                  <span className="text-red-400 font-bold">{batchProgress.failed} FAIL</span>
                  <span className="text-amber-400 font-bold">{batchProgress.blocked} BLOCKED</span>
                </div>
              </div>
              <div className="w-full h-2.5 rounded-full bg-slate-700/40 overflow-hidden flex">
                <div
                  className="h-full bg-emerald-400 transition-all"
                  style={{ width: `${(batchProgress.passed / batchProgress.total) * 100}%` }}
                />
                <div
                  className="h-full bg-red-400 transition-all"
                  style={{ width: `${(batchProgress.failed / batchProgress.total) * 100}%` }}
                />
                <div
                  className="h-full bg-amber-400 transition-all"
                  style={{ width: `${(batchProgress.blocked / batchProgress.total) * 100}%` }}
                />
              </div>
            </div>
          )}

          {/* Test Cases Table */}
          <div className="rounded-2xl border dark:border-[#303c4a]/70 border-slate-200 dark:bg-[#161a22]/80 bg-white/80 backdrop-blur-xl shadow-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="dark:bg-[#1f2833]/80 bg-slate-100 text-slate-400 uppercase text-[10px] tracking-wider border-b dark:border-[#303c4a] border-slate-200">
                  <tr>
                    <th className="py-3 px-4">#</th>
                    <th className="py-3 px-4">ID</th>
                    <th className="py-3 px-4">Kategori</th>
                    <th className="py-3 px-4">Deep Link / URI</th>
                    <th className="py-3 px-4">Beklenen Paket</th>
                    <th className="py-3 px-4">Hedef Öğe</th>
                    <th className="py-3 px-4">Sonuç</th>
                    <th className="py-3 px-4">Açılan Paket</th>
                    <th className="py-3 px-4">Süre</th>
                  </tr>
                </thead>
                <tbody className="divide-y dark:divide-[#303c4a]/50 divide-slate-200">
                  {batchCases.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-slate-500">
                        Henüz Excel yüklenmedi. Yukarıdaki "Excel Dosyası Yükle" butonunu kullanarak test setinizi yükleyin.
                      </td>
                    </tr>
                  ) : (
                    batchCases.map((c, idx) => (
                      <tr key={c.id || idx} className="hover:dark:bg-[#1f2833]/40 hover:bg-slate-50 transition-colors">
                        <td className="py-3 px-4 font-mono text-slate-400">{idx + 1}</td>
                        <td className="py-3 px-4 font-mono font-bold">{c.id}</td>
                        <td className="py-3 px-4 text-slate-400">{c.category || '-'}</td>
                        <td className="py-3 px-4 font-mono text-teal-400 max-w-xs truncate" title={c.uri}>
                          {c.uri}
                        </td>
                        <td className="py-3 px-4 font-mono">{c.expectedPackage}</td>
                        <td className="py-3 px-4 text-slate-400">{c.expectedTarget || '-'}</td>
                        <td className="py-3 px-4">
                          {c.result?.status === 'PASS' && (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 font-bold text-[10px]">
                              PASS
                            </span>
                          )}
                          {c.result?.status === 'FAIL' && (
                            <span className="px-2 py-0.5 rounded-full bg-red-500/20 text-red-400 font-bold text-[10px]">
                              FAIL: {c.result.failureReason || 'ERR'}
                            </span>
                          )}
                          {c.result?.status === 'BLOCKED' && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 font-bold text-[10px]">
                              BLOCKED
                            </span>
                          )}
                          {!c.result && <span className="text-slate-500 text-[10px]">NOT_RUN</span>}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-400 truncate max-w-xs">
                          {c.result?.resolvedPackage || '-'}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-400">
                          {c.result ? `${c.result.durationMs}ms` : '-'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: APP LINKS DIAGNOSTICS */}
      {activeTab === 'diagnostics' && (
        <div className="flex flex-col space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-5 rounded-2xl border dark:border-[#303c4a]/70 border-slate-200 dark:bg-[#161a22]/80 bg-white/80 backdrop-blur-xl shadow-xl">
            <div>
              <h2 className="text-sm font-bold">Android App Links Alan Adı Doğrulama Kayıtları</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Cihazda kayıtlı doğrulanmış HTTPS alan adları, kullanıcı tercihleri ve browser fallback riskleri
              </p>
            </div>

            <div className="flex items-center gap-3">
              <input
                type="text"
                value={diagFilter}
                onChange={(e) => setDiagFilter(e.target.value)}
                placeholder="Paket veya domain ara..."
                className="px-3.5 py-2 rounded-xl border dark:border-[#303c4a] border-slate-300 dark:bg-[#0b0c10] bg-white text-xs focus:outline-none focus:ring-1 focus:ring-teal-400"
              />
              <button
                onClick={loadDiagnostics}
                disabled={isLoadingDiag || !selectedDevice}
                className="px-4 py-2 rounded-xl bg-teal-500/20 text-teal-300 dark:bg-[#66fcf1]/15 dark:text-[#66fcf1] border border-teal-500/30 text-xs font-semibold hover:bg-teal-500/30 transition-all cursor-pointer"
              >
                {isLoadingDiag ? 'Taranıyor...' : 'Yenile'}
              </button>
            </div>
          </div>

          {/* Diagnostics Cards Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredDiagnostics.length === 0 ? (
              <div className="col-span-full py-12 text-center text-slate-500 text-xs">
                {isLoadingDiag ? 'Cihaz App Link kayıtları okunuyor...' : 'Eşleşen alan adı kaydı bulunamadı.'}
              </div>
            ) : (
              filteredDiagnostics.map((diag, idx) => (
                <div
                  key={`${diag.packageName}_${idx}`}
                  className="p-4 rounded-xl border dark:border-[#303c4a]/60 border-slate-200 dark:bg-[#161a22]/70 bg-white/70 backdrop-blur-md shadow space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-mono font-bold text-xs text-teal-400 truncate" title={diag.packageName}>
                      {diag.packageName}
                    </span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase ${
                        diag.isVerified
                          ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                          : 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                      }`}
                    >
                      {diag.status.split(' ')[0] || 'undefined'}
                    </span>
                  </div>

                  <div className="space-y-1">
                    <span className="text-[10px] uppercase font-semibold text-slate-400 block">Kayıtlı Domainler:</span>
                    <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto">
                      {diag.domains.map((dom, dIdx) => (
                        <span
                          key={dIdx}
                          className="text-[10px] font-mono px-1.5 py-0.5 rounded dark:bg-[#1f2833] bg-slate-200 text-slate-700 dark:text-slate-300"
                        >
                          {dom}
                        </span>
                      ))}
                    </div>
                  </div>

                  {!diag.isVerified && (
                    <div className="flex items-center gap-1.5 text-[10px] text-amber-400 pt-1">
                      <AlertTriangle size={12} />
                      <span>Doğrulanmamış: Link tıklamaları Chrome'a düşebilir</span>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
