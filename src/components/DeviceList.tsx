import React, { useState, useEffect } from 'react';
import {
  Smartphone,
  Wifi,
  RefreshCw,
  AlertTriangle,
  Layers,
  Cpu,
  Play,
  Square,
  Plus,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Package,
  Loader2,
} from 'lucide-react';
import { Device, AdbStatus } from '../types/device';
import { AvdInfo, CreateAvdRequest, EmulatorEnvironment } from '../types/emulator';
import { EmulatorService } from '../services/emulatorService';
import { EmulatorCatalogModal } from './EmulatorCatalog/EmulatorCatalogModal';
import { AppLibraryModal } from './AppLibrary/AppLibraryModal';

interface DeviceListProps {
  devices: Device[];
  selectedDevice: Device | null;
  onSelectDevice: (device: Device) => void;
  onRefresh: () => void;
  isLoading: boolean;
  adbStatus: AdbStatus;
}

export const DeviceList: React.FC<DeviceListProps> = ({
  devices,
  selectedDevice,
  onSelectDevice,
  onRefresh,
  isLoading,
  adbStatus,
}) => {
  // AVDs State
  const [avds, setAvds] = useState<AvdInfo[]>([]);
  const [isLoadingAvds, setIsLoadingAvds] = useState<boolean>(false);
  const [bootingAvd, setBootingAvd] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Section expand states
  const [showPhysical, setShowPhysical] = useState<boolean>(true);
  const [showVirtual, setShowVirtual] = useState<boolean>(true);

  // New AVD Modal state
  const [showCreateAvdModal, setShowCreateAvdModal] = useState<boolean>(false);
  const [showCatalogModal, setShowCatalogModal] = useState<boolean>(false);
  const [showAppLibraryModal, setShowAppLibraryModal] = useState<boolean>(false);
  const [newAvdName, setNewAvdName] = useState<string>('pixel_8_api_30');
  const [selectedImage, setSelectedImage] = useState<string>('');
  const [selectedPreset, setSelectedPreset] = useState<string>('pixel_8');
  const [environment, setEnvironment] = useState<EmulatorEnvironment | null>(null);
  const [isCreatingAvd, setIsCreatingAvd] = useState<boolean>(false);

  // Load AVDs
  useEffect(() => {
    loadAvds();
  }, [devices.length]);

  const loadAvds = async () => {
    setIsLoadingAvds(true);
    try {
      const [list, env] = await Promise.all([
        EmulatorService.listAvds(),
        EmulatorService.discoverEnvironment(),
      ]);
      setAvds(list);
      setEnvironment(env);
      if (env.installedSystemImages.length > 0 && !selectedImage) {
        setSelectedImage(env.installedSystemImages[0]);
      }
    } catch (e) {
      console.warn('AVD list error:', e);
    } finally {
      setIsLoadingAvds(false);
    }
  };

  const handleStartEmulator = async (avd: AvdInfo) => {
    setBootingAvd(avd.name);
    setActionMsg(null);
    try {
      await EmulatorService.startEmulator(avd.name, false);

      // Poll until boot completed
      let attempts = 0;
      const interval = setInterval(async () => {
        attempts++;
        try {
          const freshAvds = await EmulatorService.listAvds();
          const target = freshAvds.find((a) => a.name === avd.name);

          if (target?.runningDeviceId) {
            const status = await EmulatorService.getBootStatus(target.runningDeviceId);
            if (status.isBootCompleted) {
              clearInterval(interval);
              setBootingAvd(null);
              setAvds(freshAvds);
              onRefresh();
              setActionMsg({
                type: 'success',
                text: `'${avd.displayName || avd.name}' başlatıldı ve Live Studio'ya bağlandı.`,
              });
              return;
            }
          }
        } catch {
          // ignore polling errors
        }

        if (attempts > 30) {
          clearInterval(interval);
          setBootingAvd(null);
          onRefresh();
          loadAvds();
        }
      }, 2000);
    } catch (e: any) {
      setBootingAvd(null);
      setActionMsg({ type: 'error', text: `Emülatör başlatılamadı: ${String(e)}` });
    }
  };

  const handleStopEmulator = async (avd: AvdInfo) => {
    if (!avd.runningDeviceId) return;
    setActionMsg(null);
    try {
      await EmulatorService.stopEmulator(avd.runningDeviceId);
      setActionMsg({ type: 'success', text: `'${avd.displayName || avd.name}' durduruldu.` });
      setTimeout(() => {
        loadAvds();
        onRefresh();
      }, 1500);
    } catch (e: any) {
      setActionMsg({ type: 'error', text: `Emülatör durdurulamadı: ${String(e)}` });
    }
  };

  const handleCreateAvd = async () => {
    if (!newAvdName.trim() || !selectedImage) {
      alert('Lütfen AVD adı ve sistem imajını seçin.');
      return;
    }

    setIsCreatingAvd(true);
    setActionMsg(null);
    try {
      const req: CreateAvdRequest = {
        name: newAvdName.trim(),
        systemImage: selectedImage,
        devicePreset: selectedPreset,
      };
      const res = await EmulatorService.createAvd(req);
      setActionMsg({ type: 'success', text: res });
      setShowCreateAvdModal(false);
      loadAvds();
    } catch (e: any) {
      setActionMsg({ type: 'error', text: `AVD oluşturulamadı: ${String(e)}` });
    } finally {
      setIsCreatingAvd(false);
    }
  };

  const physicalDevices = devices.filter((d) => d.connectionType !== 'EMULATOR' && !d.id.startsWith('emulator-'));
  const activeEmulators = devices.filter((d) => d.connectionType === 'EMULATOR' || d.id.startsWith('emulator-'));

  const getConnectionIcon = (type: string) => {
    switch (type) {
      case 'EMULATOR':
        return <Cpu size={14} className="text-[#66fcf1]" />;
      case 'NETWORK':
        return <Wifi size={14} className="text-[#38bdf8]" />;
      default:
        return <Smartphone size={14} className="text-[#4ade80]" />;
    }
  };

  return (
    <div className="w-80 border-r border-[#303c4a] bg-[#161a22] flex flex-col shrink-0 select-none">
      {/* Header */}
      <div className="p-3.5 border-b border-[#303c4a] flex items-center justify-between bg-[#1f2833]/70 shrink-0">
        <div className="flex items-center gap-2">
          <Layers size={16} className="text-[#66fcf1]" />
          <h3 className="text-white font-bold text-xs uppercase tracking-wider">
            Android Cihazlar ({devices.length})
          </h3>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => {
              onRefresh();
              loadAvds();
            }}
            disabled={isLoading || isLoadingAvds}
            className="flex items-center gap-1 text-[11px] bg-[#0b0c10] hover:bg-[#2c394b] text-[#c5c6c7] px-2 py-1 rounded border border-[#303c4a] transition-all hover:border-[#66fcf1]"
            title="Cihazları ve AVD'leri Yenile"
          >
            <RefreshCw size={11} className={isLoading || isLoadingAvds ? 'animate-spin text-[#66fcf1]' : ''} />
            <span>Yenile</span>
          </button>
        </div>
      </div>

      {/* Action Notification */}
      {actionMsg && (
        <div
          className={`m-2.5 p-2 rounded-lg text-[11px] flex items-center gap-1.5 leading-snug animate-fade-in ${
            actionMsg.type === 'success'
              ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-300'
              : 'bg-red-500/10 border border-red-500/30 text-red-300'
          }`}
        >
          {actionMsg.type === 'success' ? <CheckCircle2 size={13} className="shrink-0" /> : <AlertTriangle size={13} className="shrink-0" />}
          <span className="truncate">{actionMsg.text}</span>
        </div>
      )}

      {/* Action Bar: Catalog, APK Library, & New AVD */}
      <div className="p-2 border-b border-[#303c4a]/60 bg-[#12161f] flex items-center gap-1.5 flex-wrap">
        <button
          onClick={() => setShowCatalogModal(true)}
          className="flex-1 py-1.5 px-2 rounded-lg bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/30 text-teal-300 text-[11px] font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer"
          title="Çok Markalı Emülatör Kataloğunu Aç"
        >
          <Cpu size={12} className="text-[#66fcf1]" />
          <span>Katalog</span>
        </button>

        <button
          onClick={() => setShowAppLibraryModal(true)}
          className="flex-1 py-1.5 px-2 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 text-[11px] font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer"
          title="APK Uygulama Kütüphanesini Aç"
        >
          <Package size={12} className="text-cyan-400" />
          <span>APK Lab</span>
        </button>

        <button
          onClick={() => setShowCreateAvdModal(true)}
          className="py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[11px] font-semibold flex items-center gap-1 transition-all cursor-pointer"
          title="Yeni Android Sanal Cihazı oluştur"
        >
          <Plus size={12} />
          <span>AVD</span>
        </button>
      </div>

      {/* Device List Body */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-3">
        {/* ADB Warning */}
        {!adbStatus.available && (
          <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-xs">
            <div className="flex items-center gap-2 text-red-400 font-bold mb-1">
              <AlertTriangle size={14} />
              <span>ADB Servisi Bulunamadı</span>
            </div>
            <p className="text-[#c5c6c7] text-[11px] leading-relaxed">
              Android Platform Tools kurulumunu kontrol edin veya PATH değişkenine ekleyin.
            </p>
          </div>
        )}

        {/* SECTION 1: PHYSICAL USB DEVICES */}
        <div className="space-y-1.5">
          <div
            onClick={() => setShowPhysical(!showPhysical)}
            className="flex items-center justify-between px-1 py-1 text-[11px] font-bold uppercase tracking-wider text-slate-400 cursor-pointer hover:text-white"
          >
            <div className="flex items-center gap-1.5">
              {showPhysical ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <span>Fiziksel USB Cihazlar ({physicalDevices.length})</span>
            </div>
          </div>

          {showPhysical && (
            <div className="space-y-1.5">
              {physicalDevices.length === 0 ? (
                <div className="p-3 text-center text-[#8a95a5] text-[11px] border border-dashed border-[#303c4a]/60 rounded-lg">
                  Fiziksel Android cihaz bağlı değil
                </div>
              ) : (
                physicalDevices.map((device) => {
                  const isSelected = selectedDevice?.id === device.id;
                  return (
                    <div
                      key={device.id}
                      onClick={() => onSelectDevice(device)}
                      className={`p-3 rounded-xl border cursor-pointer transition-all ${
                        isSelected
                          ? 'bg-[#1f2833] border-[#66fcf1] shadow-[0_0_15px_rgba(102,252,241,0.15)]'
                          : 'bg-[#12161f] border-[#303c4a] hover:bg-[#1f2833]/60'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-1 mb-1.5">
                        <div className="flex items-center gap-1.5">
                          {getConnectionIcon(device.connectionType)}
                          <span className="font-bold text-white text-xs truncate max-w-[130px]" title={device.name}>
                            {device.name}
                          </span>
                        </div>
                        <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                          USB
                        </span>
                      </div>

                      <div className="space-y-0.5 text-[10px] font-mono text-[#8a95a5]">
                        <div className="flex justify-between">
                          <span>Sürüm:</span>
                          <span className="text-gray-300">{device.androidVersion}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Çözünürlük:</span>
                          <span className="text-gray-300">{device.screenWidth}x{device.screenHeight}</span>
                        </div>
                      </div>

                      {isSelected && (
                        <div className="mt-2 pt-1.5 border-t border-[#303c4a] flex items-center justify-between text-[10px] text-[#66fcf1] font-mono font-semibold">
                          <span className="flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#66fcf1] animate-ping" />
                            CANLI SEÇİLİ
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* SECTION 2: LOCAL ANDROID EMULATORS (AVDs) */}
        <div className="space-y-1.5 pt-1">
          <div
            onClick={() => setShowVirtual(!showVirtual)}
            className="flex items-center justify-between px-1 py-1 text-[11px] font-bold uppercase tracking-wider text-slate-400 cursor-pointer hover:text-white"
          >
            <div className="flex items-center gap-1.5">
              {showVirtual ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <span>Sanal Emülatörler ({avds.length})</span>
            </div>
            {environment?.hardwareAccelAvailable && (
              <span className="text-[9px] font-mono text-teal-400 uppercase">WHPX Aktif</span>
            )}
          </div>

          {showVirtual && (
            <div className="space-y-1.5">
              {avds.length === 0 ? (
                <div className="p-3 text-center text-[#8a95a5] text-[11px] border border-dashed border-[#303c4a]/60 rounded-lg">
                  Kayıtlı AVD bulunamadı ("Yeni AVD" ile oluşturun)
                </div>
              ) : (
                avds.map((avd) => {
                  const runningDevice = activeEmulators.find(
                    (d) => d.id === avd.runningDeviceId || d.name.toLowerCase().includes(avd.name.toLowerCase())
                  );
                  const isRunning = Boolean(avd.isRunning || runningDevice);
                  const isSelected = selectedDevice && (selectedDevice.id === avd.runningDeviceId || selectedDevice.name.includes(avd.name));
                  const isBooting = bootingAvd === avd.name;

                  return (
                    <div
                      key={avd.name}
                      className={`p-3 rounded-xl border transition-all ${
                        isSelected
                          ? 'bg-[#1f2833] border-[#66fcf1] shadow-[0_0_15px_rgba(102,252,241,0.15)]'
                          : 'bg-[#12161f] border-[#303c4a] hover:bg-[#1f2833]/60'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-1 mb-1.5">
                        <div className="flex items-center gap-1.5">
                          <Cpu size={14} className={isRunning ? 'text-[#66fcf1]' : 'text-slate-400'} />
                          <span className="font-bold text-white text-xs truncate max-w-[130px]" title={avd.displayName || avd.name}>
                            {avd.displayName || avd.name}
                          </span>
                        </div>
                        <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-400 border border-cyan-500/30">
                          AVD
                        </span>
                      </div>

                      <div className="space-y-0.5 text-[10px] font-mono text-[#8a95a5] mb-2">
                        <div className="flex justify-between">
                          <span>Sürüm:</span>
                          <span className="text-gray-300">{avd.apiLevel ? `API ${avd.apiLevel}` : avd.target || 'Android'}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Profil:</span>
                          <span className="text-gray-300 truncate max-w-[130px]">{avd.deviceName || 'Pixel'}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Durum:</span>
                          <span className={isRunning ? 'text-emerald-400 font-bold' : isBooting ? 'text-amber-400 font-bold' : 'text-slate-400'}>
                            {isBooting ? 'Önyükleniyor...' : isRunning ? `ÇALIŞIYOR (${avd.runningDeviceId || 'Aktif'})` : 'KAPALI'}
                          </span>
                        </div>
                      </div>

                      {/* Emulator Actions */}
                      <div className="flex items-center gap-1.5 pt-1 border-t border-[#303c4a]/60">
                        {isRunning ? (
                          <>
                            <button
                              onClick={() => {
                                if (runningDevice) {
                                  onSelectDevice(runningDevice);
                                } else if (avd.runningDeviceId) {
                                  const matched = devices.find((d) => d.id === avd.runningDeviceId);
                                  if (matched) onSelectDevice(matched);
                                }
                              }}
                              className={`flex-1 py-1 px-2 rounded text-[10px] font-semibold transition-all cursor-pointer ${
                                isSelected
                                  ? 'bg-teal-500/20 text-teal-300 border border-teal-500/30'
                                  : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                              }`}
                            >
                              {isSelected ? 'Seçili' : 'Seç'}
                            </button>
                            <button
                              onClick={() => handleStopEmulator(avd)}
                              className="py-1 px-2 rounded bg-red-500/20 text-red-400 border border-red-500/30 hover:bg-red-500/30 text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                              title="Emülatörü Kapat"
                            >
                              <Square size={10} />
                              <span>Durdur</span>
                            </button>
                          </>
                        ) : (
                          <button
                            onClick={() => handleStartEmulator(avd)}
                            disabled={Boolean(bootingAvd)}
                            className="w-full py-1.5 px-2 rounded bg-gradient-to-r from-teal-500 to-cyan-500 text-slate-900 text-[10px] font-bold hover:opacity-95 disabled:opacity-50 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            {isBooting ? (
                              <>
                                <Loader2 size={11} className="animate-spin" />
                                <span>Açılıyor...</span>
                              </>
                            ) : (
                              <>
                                <Play size={11} />
                                <span>Başlat & Studio'da Aç</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>

      {/* CREATE AVD MODAL */}
      {showCreateAvdModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-fade-in select-none">
          <div className="w-full max-w-md p-5 rounded-2xl bg-[#161a22] border border-[#303c4a] shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-[#303c4a]">
              <div className="flex items-center gap-2">
                <Cpu size={18} className="text-[#66fcf1]" />
                <h3 className="text-sm font-bold text-white">Yeni Android Sanal Cihazı (AVD)</h3>
              </div>
              <button
                onClick={() => setShowCreateAvdModal(false)}
                className="text-slate-400 hover:text-white text-xs"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-slate-300">AVD Adı</label>
                <input
                  type="text"
                  value={newAvdName}
                  onChange={(e) => setNewAvdName(e.target.value)}
                  placeholder="pixel_8_api_30"
                  className="w-full px-3 py-1.5 rounded-lg border border-[#303c4a] bg-[#0b0c10] text-white font-mono"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-300">Sistem İmajı</label>
                <select
                  value={selectedImage}
                  onChange={(e) => setSelectedImage(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-[#303c4a] bg-[#0b0c10] text-white font-mono text-[11px]"
                >
                  {environment?.installedSystemImages.map((img) => (
                    <option key={img} value={img}>
                      {img}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-300">Cihaz Profili Preset</label>
                <select
                  value={selectedPreset}
                  onChange={(e) => setSelectedPreset(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-[#303c4a] bg-[#0b0c10] text-white font-mono text-[11px]"
                >
                  <option value="pixel_8">Google Pixel 8 (Standart Telefon)</option>
                  <option value="Galaxy S24 Ultra">Samsung Galaxy S24 Ultra (Yüksek Çözünürlüklü Profil)</option>
                  <option value="Nexus 5X">Nexus 5X (Kompakt Telefon)</option>
                  <option value="pixel_fold">Google Pixel Fold (Katlanabilir Telefon)</option>
                  <option value="pixel_tablet">Google Pixel Tablet (Tablet)</option>
                </select>
                <p className="text-[10px] text-amber-300/80 pt-1 leading-relaxed">
                  * Galaxy stili donanım profilleri ekran boyutunu ve yoğunluğunu simüle eder, orijinal Samsung One UI yazılımı içermez.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#303c4a]">
              <button
                onClick={() => setShowCreateAvdModal(false)}
                className="px-3 py-1.5 rounded-lg border border-[#303c4a] text-xs font-semibold text-slate-300"
              >
                İptal
              </button>
              <button
                onClick={handleCreateAvd}
                disabled={isCreatingAvd || !newAvdName}
                className="px-4 py-1.5 rounded-lg bg-gradient-to-r from-teal-500 to-cyan-500 text-slate-900 text-xs font-bold"
              >
                {isCreatingAvd ? 'Oluşturuluyor...' : 'AVD Oluştur'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EMULATOR CATALOG MODAL */}
      <EmulatorCatalogModal
        isOpen={showCatalogModal}
        onClose={() => setShowCatalogModal(false)}
        devices={devices}
        selectedDevice={selectedDevice}
        onSelectDevice={onSelectDevice}
        onOpenLiveStudio={() => {
          setShowCatalogModal(false);
          loadAvds();
          onRefresh();
        }}
        onRefreshDevices={() => {
          loadAvds();
          onRefresh();
        }}
      />

      {/* APK APPLICATION LIBRARY MODAL */}
      <AppLibraryModal
        isOpen={showAppLibraryModal}
        onClose={() => setShowAppLibraryModal(false)}
        devices={devices}
        selectedDevice={selectedDevice}
        onRefreshDevices={() => {
          loadAvds();
          onRefresh();
        }}
      />
    </div>
  );
};
