import React, { useState, useEffect } from 'react';
import {
  Cpu,
  Play,
  Square,
  RefreshCw,
  Plus,
  CheckCircle2,
  AlertTriangle,
  Smartphone,
  Eye,
  Package,
  UploadCloud,
} from 'lucide-react';
import { AvdInfo, CreateAvdRequest, EmulatorBootStatus, EmulatorEnvironment } from '../types/emulator';
import { EmulatorService } from '../services/emulatorService';
import { Device } from '../types/device';
import { EmulatorCatalogSection } from '../components/EmulatorCatalog/EmulatorCatalogSection';
import { AppLibraryModal } from '../components/AppLibrary/AppLibraryModal';

interface EmulatorLabViewProps {
  devices: Device[];
  selectedDevice?: Device | null;
  onSelectDevice: (device: Device) => void;
  onOpenLiveStudio: () => void;
  onOpenLinkTest?: (deviceId?: string) => void;
  onRefreshDevices: () => void;
}

export const EmulatorLabView: React.FC<EmulatorLabViewProps> = ({
  devices,
  selectedDevice,
  onSelectDevice,
  onOpenLiveStudio,
  onOpenLinkTest,
  onRefreshDevices,
}) => {
  const [activeTab, setActiveTab] = useState<'catalog' | 'avds' | 'library'>('catalog');
  const [environment, setEnvironment] = useState<EmulatorEnvironment | null>(null);
  const [avds, setAvds] = useState<AvdInfo[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [actionInProgress, setActionInProgress] = useState<string | null>(null);
  const [bootStatusMap, setBootStatusMap] = useState<Record<string, EmulatorBootStatus>>({});
  const [actionMessage, setActionMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // App Library Modal
  const [isAppLibraryOpen, setIsAppLibraryOpen] = useState<boolean>(false);
  const [appLibraryTargetDeviceId, setAppLibraryTargetDeviceId] = useState<string | undefined>(undefined);

  // New AVD Modal state
  const [showCreateModal, setShowCreateModal] = useState<boolean>(false);
  const [newAvdName, setNewAvdName] = useState<string>('pixel_8_api_30');
  const [selectedImage, setSelectedImage] = useState<string>('');
  const [selectedPreset, setSelectedPreset] = useState<string>('pixel_8');
  const [isCreatingAvd, setIsCreatingAvd] = useState<boolean>(false);

  // Load environment & AVDs
  useEffect(() => {
    loadLabData();
  }, []);

  const loadLabData = async () => {
    setIsLoading(true);
    setActionMessage(null);
    try {
      const [env, avdList] = await Promise.all([
        EmulatorService.discoverEnvironment(),
        EmulatorService.listAvds(),
      ]);
      setEnvironment(env);
      setAvds(avdList);

      if (env.installedSystemImages.length > 0 && !selectedImage) {
        setSelectedImage(env.installedSystemImages[0]);
      }

      for (const avd of avdList) {
        if (avd.isRunning && avd.runningDeviceId) {
          checkBootStatus(avd.runningDeviceId);
        }
      }
    } catch (e: any) {
      setActionMessage({ type: 'error', text: `Veriler yüklenirken hata oluştu: ${String(e)}` });
    } finally {
      setIsLoading(false);
    }
  };

  const checkBootStatus = async (deviceId: string) => {
    try {
      const status = await EmulatorService.getBootStatus(deviceId);
      setBootStatusMap((prev) => ({ ...prev, [deviceId]: status }));
    } catch (e) {
      console.error('Boot status check error:', e);
    }
  };

  const handleStartAvd = async (avd: AvdInfo, headless: boolean = false) => {
    setActionInProgress(avd.name);
    setActionMessage(null);
    try {
      const msg = await EmulatorService.startEmulator(avd.name, headless);
      setActionMessage({ type: 'success', text: msg });
      setTimeout(() => {
        loadLabData();
        onRefreshDevices();
      }, 3000);
    } catch (e: any) {
      setActionMessage({ type: 'error', text: `Emülatör başlatılamadı: ${String(e)}` });
    } finally {
      setActionInProgress(null);
    }
  };

  const handleStopAvd = async (avd: AvdInfo) => {
    if (!avd.runningDeviceId) return;
    setActionInProgress(avd.name);
    setActionMessage(null);
    try {
      const msg = await EmulatorService.stopEmulator(avd.runningDeviceId);
      setActionMessage({ type: 'success', text: msg });
      setTimeout(() => {
        loadLabData();
        onRefreshDevices();
      }, 2000);
    } catch (e: any) {
      setActionMessage({ type: 'error', text: `Emülatör durdurulamadı: ${String(e)}` });
    } finally {
      setActionInProgress(null);
    }
  };

  const handleCreateAvd = async () => {
    if (!newAvdName.trim() || !selectedImage) {
      alert('Lütfen AVD adı ve sistem imajını seçin.');
      return;
    }

    setIsCreatingAvd(true);
    setActionMessage(null);
    try {
      const req: CreateAvdRequest = {
        name: newAvdName.trim(),
        systemImage: selectedImage,
        devicePreset: selectedPreset || undefined,
      };
      const res = await EmulatorService.createAvd(req);
      setActionMessage({ type: 'success', text: res });
      setShowCreateModal(false);
      loadLabData();
    } catch (e: any) {
      setActionMessage({ type: 'error', text: `AVD oluşturulamadı: ${String(e)}` });
    } finally {
      setIsCreatingAvd(false);
    }
  };

  const openAppLibraryForDevice = (targetDevId?: string) => {
    setAppLibraryTargetDeviceId(targetDevId);
    setIsAppLibraryOpen(true);
  };

  return (
    <div className="h-full flex flex-col p-6 space-y-6 overflow-y-auto dark:bg-[#0b0c10] bg-slate-50 transition-colors select-none text-slate-900 dark:text-slate-100">
      {/* Top Header Card */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-5 rounded-2xl border dark:border-[#303c4a]/70 border-slate-200/80 dark:bg-[#161a22]/80 bg-white/80 backdrop-blur-xl shadow-xl">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-gradient-to-tr from-cyan-500/20 to-teal-500/30 dark:from-[#66fcf1]/20 dark:to-[#45a29e]/30 flex items-center justify-center border border-teal-500/30 dark:border-[#66fcf1]/40 text-teal-400 dark:text-[#66fcf1] shadow-[0_0_20px_rgba(102,252,241,0.2)]">
            <Cpu size={24} />
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-extrabold tracking-tight">Android Emülatör Laboratuvarı</h1>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-teal-500/10 text-teal-400 dark:bg-[#66fcf1]/10 dark:text-[#66fcf1] border border-teal-500/20">
                UNIVERSAL LAB V1.0
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-[#8a95a5] mt-0.5">
              Çok markalı AVD kataloğu, APK kütüphanesi, donanım hızlandırma ve Deep Link test entegrasyonu
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => openAppLibraryForDevice()}
            className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border dark:border-[#303c4a] border-slate-300 dark:bg-[#1f2833] bg-white text-xs font-semibold hover:border-teal-400 transition-colors cursor-pointer"
          >
            <Package size={15} className="text-teal-400" />
            <span>APK Kütüphanesi</span>
          </button>
          <button
            onClick={() => setShowCreateModal(true)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-teal-500 to-cyan-500 dark:from-[#66fcf1] dark:to-[#45a29e] text-slate-900 text-xs font-bold shadow-lg hover:opacity-95 transition-all cursor-pointer"
          >
            <Plus size={16} />
            Yeni AVD Oluştur
          </button>
          <button
            onClick={loadLabData}
            disabled={isLoading}
            className="p-2.5 rounded-xl border dark:border-[#303c4a] border-slate-300 hover:bg-slate-200 dark:hover:bg-[#1f2833] transition-colors cursor-pointer"
            title="Yenile"
          >
            <RefreshCw size={16} className={isLoading ? 'animate-spin text-teal-400' : ''} />
          </button>
        </div>
      </div>

      {/* Lab Tabs Navigation */}
      <div className="flex items-center gap-2 p-1.5 rounded-2xl dark:bg-[#161a22]/70 bg-white/70 border dark:border-[#303c4a]/50 border-slate-200/80 backdrop-blur-md w-fit shadow-sm">
        <button
          onClick={() => setActiveTab('catalog')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'catalog'
              ? 'bg-gradient-to-r from-teal-500/20 to-cyan-500/20 text-teal-300 dark:text-[#66fcf1] border border-teal-500/40 shadow-sm'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
          }`}
        >
          <Cpu size={15} />
          <span>Emülatör Kataloğu</span>
          <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-teal-500/10 text-teal-400 font-mono">
            15 Model
          </span>
        </button>

        <button
          onClick={() => setActiveTab('avds')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'avds'
              ? 'bg-gradient-to-r from-teal-500/20 to-cyan-500/20 text-teal-300 dark:text-[#66fcf1] border border-teal-500/40 shadow-sm'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
          }`}
        >
          <Smartphone size={15} />
          <span>Mevcut AVD'ler</span>
          <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-slate-700/50 text-slate-300 font-mono">
            {avds.length}
          </span>
        </button>

        <button
          onClick={() => openAppLibraryForDevice()}
          className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold text-slate-400 hover:text-slate-200 hover:bg-slate-800/40 transition-all cursor-pointer"
        >
          <UploadCloud size={15} />
          <span>APK Yükleme & Test</span>
        </button>
      </div>

      {/* Action Notification Message */}
      {actionMessage && (
        <div
          className={`p-4 rounded-xl border text-xs flex items-center gap-2 animate-fade-in ${
            actionMessage.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
              : 'bg-red-500/10 border-red-500/30 text-red-400'
          }`}
        >
          {actionMessage.type === 'success' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
          <span>{actionMessage.text}</span>
        </div>
      )}

      {/* Environment & Hardware Virtualization Status */}
      {environment && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Card 1: Virtualization Acceleration */}
          <div className="p-4 rounded-2xl border dark:border-[#303c4a]/60 border-slate-200 dark:bg-[#161a22]/70 bg-white/70 backdrop-blur-md shadow flex flex-col justify-between space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">
                Donanım Hızlandırma
              </span>
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase ${
                  environment.hardwareAccelAvailable
                    ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                    : 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                }`}
              >
                {environment.hardwareAccelAvailable ? 'WHPX / KVM AKTİF' : 'DEVRE DIŞI'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-[#8a95a5] font-mono truncate" title={environment.hardwareAccelDetails}>
              {environment.hardwareAccelDetails}
            </p>
          </div>

          {/* Card 2: Emulator Engine */}
          <div className="p-4 rounded-2xl border dark:border-[#303c4a]/60 border-slate-200 dark:bg-[#161a22]/70 bg-white/70 backdrop-blur-md shadow flex flex-col justify-between space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">
                Emulator Binary
              </span>
              <span className="text-[10px] font-mono text-teal-400 font-bold">Resmi Android SDK</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-[#8a95a5] font-mono truncate" title={environment.emulatorPath}>
              {environment.emulatorPath || 'Bulunamadı'}
            </p>
          </div>

          {/* Card 3: Android SDK & System Images */}
          <div className="p-4 rounded-2xl border dark:border-[#303c4a]/60 border-slate-200 dark:bg-[#161a22]/70 bg-white/70 backdrop-blur-md shadow flex flex-col justify-between space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">
                Yüklü Sistem İmajları
              </span>
              <span className="text-[10px] font-mono text-teal-400 font-bold">
                {environment.installedSystemImages.length} İmaj
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-[#8a95a5] font-mono truncate" title={environment.sdkRoot}>
              {environment.sdkRoot || 'SDK Belirlenemedi'}
            </p>
          </div>
        </div>
      )}

      {/* TAB 1: EMULATOR CATALOG */}
      {activeTab === 'catalog' && (
        <EmulatorCatalogSection
          devices={devices}
          selectedDevice={selectedDevice}
          onSelectDevice={onSelectDevice}
          onOpenLiveStudio={onOpenLiveStudio}
          onOpenLinkTest={onOpenLinkTest}
          onOpenAppLibrary={(targetId) => openAppLibraryForDevice(targetId)}
          onRefreshDevices={() => {
            loadLabData();
            onRefreshDevices();
          }}
        />
      )}

      {/* TAB 2: ACTIVE AVDS */}
      {activeTab === 'avds' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-400">
              Tanımlı Sanal Cihazlar ({avds.length})
            </h2>
            <span className="text-xs text-slate-500">
              {avds.filter((a) => a.isRunning).length} cihaz çalışıyor
            </span>
          </div>

          {avds.length === 0 ? (
            <div className="p-12 rounded-2xl border dark:border-[#303c4a]/50 border-slate-200 border-dashed dark:bg-[#161a22]/40 bg-white/40 flex flex-col items-center justify-center text-center space-y-3">
              <Smartphone size={40} className="text-slate-400/50" />
              <h3 className="text-sm font-semibold text-slate-400">Hiçbir AVD Bulunamadı</h3>
              <p className="text-xs text-slate-500 max-w-sm">
                Sanal cihaz profili oluşturmak için yukarıdaki "Yeni AVD Oluştur" veya Katalog sekmesini kullanın.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {avds.map((avd) => (
                <div
                  key={avd.name}
                  className={`p-5 rounded-2xl border transition-all dark:bg-[#161a22]/80 bg-white/80 backdrop-blur-xl shadow-xl flex flex-col justify-between space-y-4 ${
                    avd.isRunning
                      ? 'border-emerald-500/50 shadow-[0_0_20px_rgba(74,222,128,0.15)] ring-1 ring-emerald-500/30'
                      : 'dark:border-[#303c4a]/70 border-slate-200'
                  }`}
                >
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                          avd.isRunning
                            ? 'bg-emerald-500/20 text-emerald-400'
                            : 'bg-slate-200 dark:bg-[#1f2833] text-slate-400'
                        }`}
                      >
                        <Smartphone size={20} />
                      </div>
                      <div>
                        <h3 className="font-bold text-sm leading-tight">{avd.displayName || avd.name}</h3>
                        <span className="text-[10px] font-mono text-slate-400">{avd.name}</span>
                      </div>
                    </div>

                    <div className="flex flex-col items-end">
                      {avd.isRunning ? (
                        <div className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px] font-bold">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                          {avd.runningDeviceId && bootStatusMap[avd.runningDeviceId]?.isBootCompleted
                            ? 'BOOT TAMAMLANDI'
                            : 'ÇALIŞIYOR'}
                        </div>
                      ) : (
                        <div className="px-2.5 py-0.5 rounded-full bg-slate-200 dark:bg-[#1f2833] text-slate-400 text-[10px] font-bold">
                          KAPALI
                        </div>
                      )}
                      {avd.runningDeviceId && (
                        <span className="text-[9px] font-mono text-emerald-400 mt-0.5">
                          {avd.runningDeviceId}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Device Specs */}
                  <div className="grid grid-cols-2 gap-2 text-xs py-2 border-y dark:border-[#303c4a]/50 border-slate-200 font-mono">
                    <div>
                      <span className="text-[10px] text-slate-400 block uppercase">Android Sürümü</span>
                      <span className="text-slate-800 dark:text-slate-200 font-medium">
                        {avd.apiLevel ? `API ${avd.apiLevel}` : avd.target || 'Bilinmiyor'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 block uppercase">Mimari (ABI)</span>
                      <span className="text-slate-800 dark:text-slate-200 font-medium">
                        {avd.abi || 'x86'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 block uppercase">Çözünürlük</span>
                      <span className="text-slate-800 dark:text-slate-200 font-medium">
                        {avd.screenWidth && avd.screenHeight
                          ? `${avd.screenWidth}x${avd.screenHeight}`
                          : '1440x3120'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 block uppercase">Yoğunluk (DPI)</span>
                      <span className="text-slate-800 dark:text-slate-200 font-medium">
                        {avd.density ? `${avd.density} dpi` : '440 dpi'}
                      </span>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2 pt-1">
                    {avd.isRunning ? (
                      <>
                        <button
                          onClick={() => handleStopAvd(avd)}
                          disabled={actionInProgress === avd.name}
                          className="flex-1 py-2 rounded-xl bg-red-500/20 text-red-400 border border-red-500/30 text-xs font-semibold hover:bg-red-500/30 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Square size={13} />
                          Durdur
                        </button>
                        <button
                          onClick={() => {
                            if (avd.runningDeviceId) {
                              const dev = devices.find((d) => d.id === avd.runningDeviceId);
                              if (dev) onSelectDevice(dev);
                              onOpenLiveStudio();
                            }
                          }}
                          className="flex-1 py-2 rounded-xl bg-teal-500/20 text-teal-300 dark:bg-[#66fcf1]/20 dark:text-[#66fcf1] border border-teal-500/30 text-xs font-semibold hover:bg-teal-500/30 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Eye size={13} />
                          Studio'da İzle
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          onClick={() => handleStartAvd(avd, false)}
                          disabled={actionInProgress === avd.name}
                          className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-teal-500 to-cyan-500 dark:from-[#66fcf1] dark:to-[#45a29e] text-slate-900 text-xs font-bold shadow-md hover:opacity-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Play size={14} />
                          Başlat (Pencere)
                        </button>
                        <button
                          onClick={() => handleStartAvd(avd, true)}
                          disabled={actionInProgress === avd.name}
                          title="Pencersiz (Headless) Başlat"
                          className="px-3 py-2.5 rounded-xl border dark:border-[#303c4a] border-slate-300 text-xs font-semibold hover:bg-slate-200 dark:hover:bg-[#1f2833] transition-all cursor-pointer"
                        >
                          Headless
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* CREATE AVD MODAL */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-fade-in select-none">
          <div className="w-full max-w-md p-6 rounded-2xl dark:bg-[#161a22] bg-white border dark:border-[#303c4a] border-slate-300 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b dark:border-[#303c4a] border-slate-200">
              <h3 className="text-base font-bold">Yeni Android Sanal Cihazı (AVD)</h3>
              <button
                onClick={() => setShowCreateModal(false)}
                className="text-slate-400 hover:text-white text-sm"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-slate-400">AVD Adı</label>
                <input
                  type="text"
                  value={newAvdName}
                  onChange={(e) => setNewAvdName(e.target.value)}
                  placeholder="pixel_8_api_30"
                  className="w-full px-3 py-2 rounded-xl border dark:border-[#303c4a] border-slate-300 dark:bg-[#0b0c10] bg-white font-mono"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-400">Sistem İmajı</label>
                <select
                  value={selectedImage}
                  onChange={(e) => setSelectedImage(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border dark:border-[#303c4a] border-slate-300 dark:bg-[#0b0c10] bg-white font-mono"
                >
                  {environment?.installedSystemImages.map((img) => (
                    <option key={img} value={img}>
                      {img}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-400">Cihaz Profili Preset</label>
                <select
                  value={selectedPreset}
                  onChange={(e) => setSelectedPreset(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border dark:border-[#303c4a] border-slate-300 dark:bg-[#0b0c10] bg-white font-mono"
                >
                  <option value="pixel_8">Google Pixel 8</option>
                  <option value="pixel_7">Google Pixel 7</option>
                  <option value="Galaxy S24 Ultra">Samsung Galaxy S24 Ultra</option>
                  <option value="Nexus 5X">Nexus 5X</option>
                  <option value="10.1in WXGA (Tablet)">10.1" Tablet</option>
                </select>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t dark:border-[#303c4a] border-slate-200">
              <button
                onClick={() => setShowCreateModal(false)}
                className="px-4 py-2 rounded-xl border dark:border-[#303c4a] border-slate-300 text-xs font-semibold"
              >
                İptal
              </button>
              <button
                onClick={handleCreateAvd}
                disabled={isCreatingAvd || !newAvdName}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-teal-500 to-cyan-500 dark:from-[#66fcf1] dark:to-[#45a29e] text-slate-900 text-xs font-bold"
              >
                {isCreatingAvd ? 'Oluşturuluyor...' : 'AVD Oluştur'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* APK APPLICATION LIBRARY MODAL */}
      <AppLibraryModal
        isOpen={isAppLibraryOpen}
        onClose={() => setIsAppLibraryOpen(false)}
        devices={devices}
        selectedDevice={selectedDevice}
        targetDeviceId={appLibraryTargetDeviceId}
        onRefreshDevices={onRefreshDevices}
      />
    </div>
  );
};
