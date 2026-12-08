import React, { useState, useEffect } from 'react';
import {
  Smartphone,
  HardDrive,
  RefreshCw,
  Camera,
  CheckCircle2,
  Terminal,
  Activity,
  Monitor,
  ExternalLink,
} from 'lucide-react';
import { Device, AdbStatus } from '../types/device';
import { DeviceService } from '../services/deviceService';
import { CompatibilityDiagnosticPanel } from '../components/CompatibilityDiagnosticPanel';


interface DeviceManagerViewProps {
  devices: Device[];
  selectedDevice: Device | null;
  adbStatus: AdbStatus;
  isLoadingDevices: boolean;
  onRefreshDevices: () => void;
  onSelectDevice: (device: Device) => void;
  onOpenLiveStudio: () => void;
  onTakeScreenshot?: () => void;
}

export const DeviceManagerView: React.FC<DeviceManagerViewProps> = ({
  devices,
  selectedDevice,
  adbStatus,
  isLoadingDevices,
  onRefreshDevices,
  onSelectDevice,
  onOpenLiveStudio,
}) => {
  const [deviceScreenSizes, setDeviceScreenSizes] = useState<Record<string, [number, number]>>({});
  const [isCapturing, setIsCapturing] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  useEffect(() => {
    const fetchSizes = async () => {
      for (const dev of devices) {
        if (!deviceScreenSizes[dev.id]) {
          try {
            const size = await DeviceService.getDeviceScreenSize(dev.id);
            setDeviceScreenSizes((prev) => ({ ...prev, [dev.id]: size }));
          } catch {}
        }
      }
    };
    if (devices.length > 0) {
      fetchSizes();
    }
  }, [devices]);

  const handleCaptureScreenshot = async (devId: string) => {
    setIsCapturing(true);
    setActionMessage(null);
    try {
      await DeviceService.saveScreenshot(devId);
      setActionMessage('Ekran görüntüsü başarıyla alındı ve evidence klasörüne kaydedildi.');
      setTimeout(() => setActionMessage(null), 4000);
    } catch (err: any) {
      setActionMessage(`Ekran görüntüsü alınamadı: ${err?.message || err}`);
      setTimeout(() => setActionMessage(null), 5000);
    } finally {
      setIsCapturing(false);
    }
  };

  return (
    <div className="p-8 max-w-6xl mx-auto animate-fade-in select-none space-y-8">
      {/* Header */}
      <div className="flex items-end justify-between border-b border-[#303c4a] pb-4">
        <div>
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-[#66fcf1]/10 text-[#66fcf1] border border-[#66fcf1]/30">
              <HardDrive size={22} />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-white tracking-tight">Cihaz Yöneticisi</h1>
              <p className="text-xs text-[#8a95a5]">
                Fiziksel USB / Wi-Fi Android cihazları ve ADB bağlantı durumunu yönetin
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={onRefreshDevices}
            disabled={isLoadingDevices}
            className="flex items-center gap-2 bg-[#1f2833] hover:bg-[#2c394b] text-white px-4 py-2 rounded-lg border border-[#303c4a] hover:border-[#66fcf1] text-xs font-semibold transition-all disabled:opacity-50"
          >
            <RefreshCw size={14} className={isLoadingDevices ? 'animate-spin text-[#66fcf1]' : ''} />
            <span>Cihazları Tara</span>
          </button>

          <button
            onClick={onOpenLiveStudio}
            className="flex items-center gap-2 bg-[#66fcf1] hover:bg-[#45a29e] text-black px-4 py-2 rounded-lg font-bold text-xs shadow-md shadow-[#66fcf1]/20 transition-all"
          >
            <Monitor size={14} />
            <span>Live Studio'ya Git</span>
          </button>
        </div>
      </div>

      {/* Action Notification */}
      {actionMessage && (
        <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={15} />
            <span>{actionMessage}</span>
          </div>
          <button
            onClick={() => DeviceService.openEvidenceFolder()}
            className="underline hover:text-white flex items-center gap-1 font-mono"
          >
            <span>Klasörü Aç</span>
            <ExternalLink size={12} />
          </button>
        </div>
      )}

      {/* ADB Status Overview Banner */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl bg-[#161a22] border border-[#303c4a] flex items-center gap-3">
          <div className={`p-2.5 rounded-lg ${adbStatus.available ? 'bg-emerald-500/20 text-emerald-400' : 'bg-red-500/20 text-red-400'}`}>
            <Terminal size={18} />
          </div>
          <div>
            <span className="text-[10px] text-[#8a95a5] block font-mono">ADB SERVER DURUMU</span>
            <span className="text-white font-bold text-xs mt-0.5 block">
              {adbStatus.available ? 'Çalışıyor (Ready)' : 'ADB Bulunamadı'}
            </span>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-[#161a22] border border-[#303c4a] flex items-center gap-3">
          <div className="p-2.5 rounded-lg bg-cyan-500/20 text-[#66fcf1]">
            <Smartphone size={18} />
          </div>
          <div>
            <span className="text-[10px] text-[#8a95a5] block font-mono">BAĞLI CİHAZ SAYISI</span>
            <span className="text-white font-bold text-xs mt-0.5 block font-mono">
              {devices.length} Cihaz Algılandı
            </span>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-[#161a22] border border-[#303c4a] flex items-center gap-3">
          <div className="p-2.5 rounded-lg bg-purple-500/20 text-purple-400">
            <Activity size={18} />
          </div>
          <div>
            <span className="text-[10px] text-[#8a95a5] block font-mono">AKTİF ÇALIŞMA CİHAZI</span>
            <span className="text-white font-bold text-xs mt-0.5 block truncate">
              {selectedDevice ? `${selectedDevice.name} (${selectedDevice.id})` : 'Seçilmedi'}
            </span>
          </div>
        </div>
      </div>

      {/* Devices List Section */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-white tracking-tight">Kullanılabilir Cihazlar</h2>
          <span className="text-xs text-[#8a95a5] font-mono">
            {devices.length} Fiziksel / Sanal Cihaz
          </span>
        </div>

        {devices.length === 0 ? (
          <div className="p-12 text-center rounded-xl bg-[#161a22] border border-[#303c4a] space-y-3">
            <Smartphone size={36} className="text-[#8a95a5] mx-auto opacity-50" />
            <h3 className="text-sm font-bold text-white">Bağlı Cihaz Tespit Edilemedi</h3>
            <p className="text-xs text-[#8a95a5] max-w-md mx-auto">
              Lütfen telefonunuzun USB Hata Ayıklama (USB Debugging) modunu etkinleştirip bilgisayara bağlayın veya bir Android Emulator başlatın.
            </p>
            <button
              onClick={onRefreshDevices}
              className="mt-2 px-4 py-2 rounded-lg bg-[#1f2833] hover:bg-[#2c394b] text-[#66fcf1] border border-[#303c4a] text-xs font-semibold"
            >
              Yeniden Tara
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {devices.map((device) => {
              const isSelected = selectedDevice?.id === device.id;
              const screenSize = deviceScreenSizes[device.id] || [
                device.screenWidth || 1080,
                device.screenHeight || 2340,
              ];

              return (
                <div
                  key={device.id}
                  className={`p-5 rounded-xl border transition-all space-y-4 ${
                    isSelected
                      ? 'bg-[#1f2833] border-[#66fcf1] shadow-[0_0_20px_rgba(102,252,241,0.12)]'
                      : 'bg-[#161a22] border-[#303c4a] hover:border-[#8a95a5]'
                  }`}
                >
                  {/* Device Header */}
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div
                        className={`p-2.5 rounded-lg ${
                          isSelected ? 'bg-[#66fcf1]/20 text-[#66fcf1]' : 'bg-[#0b0c10] text-gray-400'
                        }`}
                      >
                        <Smartphone size={22} />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-base font-bold text-white">{device.name}</h3>
                          {isSelected && (
                            <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[9px] font-mono font-bold">
                              AKTİF
                            </span>
                          )}
                        </div>
                        <span className="text-xs font-mono text-[#8a95a5]">{device.model}</span>
                      </div>
                    </div>

                    <span
                      className={`px-2 py-1 rounded text-[10px] font-mono font-bold flex items-center gap-1 ${
                        device.status === 'CONNECTED'
                          ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                          : 'bg-amber-500/10 text-amber-400 border border-amber-500/30'
                      }`}
                    >
                      <CheckCircle2 size={11} />
                      <span>{device.status}</span>
                    </span>
                  </div>

                  {/* Device Metadata Grid */}
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                    <div className="p-2.5 rounded-lg bg-[#0b0c10] border border-[#303c4a]">
                      <span className="text-[10px] text-[#8a95a5] block">SERİ NO / ID</span>
                      <span className="text-white font-bold text-[11px] truncate block mt-0.5">
                        {device.id}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-lg bg-[#0b0c10] border border-[#303c4a]">
                      <span className="text-[10px] text-[#8a95a5] block">ÇÖZÜNÜRLÜK</span>
                      <span className="text-[#66fcf1] font-bold text-[11px] block mt-0.5">
                        {screenSize[0]} x {screenSize[1]} px
                      </span>
                    </div>

                    <div className="p-2.5 rounded-lg bg-[#0b0c10] border border-[#303c4a]">
                      <span className="text-[10px] text-[#8a95a5] block">BAĞLANTI TİPİ</span>
                      <span className="text-gray-300 font-bold text-[11px] block mt-0.5">
                        {device.connectionType === 'NETWORK' ? 'Wi-Fi (TCP/IP)' : device.connectionType === 'EMULATOR' ? 'Emülatör' : 'USB Kablosu'}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-lg bg-[#0b0c10] border border-[#303c4a]">
                      <span className="text-[10px] text-[#8a95a5] block">İŞLETİM SİSTEMİ</span>
                      <span className="text-gray-300 font-bold text-[11px] block mt-0.5">
                        Android OS
                      </span>
                    </div>
                  </div>

                  {/* Actions Bar */}
                  <div className="flex items-center gap-2 pt-2 border-t border-[#303c4a]">
                    {!isSelected ? (
                      <button
                        onClick={() => onSelectDevice(device)}
                        className="flex-1 py-2 rounded-lg bg-[#66fcf1] hover:bg-[#45a29e] text-black font-bold text-xs transition-all shadow-sm"
                      >
                        Bu Cihazı Seç
                      </button>
                    ) : (
                      <button
                        onClick={onOpenLiveStudio}
                        className="flex-1 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-black font-bold text-xs flex items-center justify-center gap-1.5 transition-all shadow-sm"
                      >
                        <Monitor size={13} />
                        <span>Canlı Ekrana Bağlan</span>
                      </button>
                    )}

                    <button
                      onClick={() => handleCaptureScreenshot(device.id)}
                      disabled={isCapturing}
                      title="Anlık Ekran Görüntüsü Al"
                      className="p-2 rounded-lg bg-[#0b0c10] hover:bg-[#303c4a] text-gray-300 hover:text-white border border-[#303c4a] text-xs transition-all disabled:opacity-50"
                    >
                      <Camera size={15} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Universal Android Compatibility & Diagnostic Panel (Requirement 13) */}
      {selectedDevice && (
        <div className="space-y-3 pt-2">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-white tracking-tight">Evrensel Uyumluluk ve Tanılama Paneli</h2>
            <span className="text-xs text-[#8a95a5] font-mono">
              Katmanlı Denetim Stratejisi & Ön Koşum Doğrulaması
            </span>
          </div>
          <CompatibilityDiagnosticPanel
            selectedDevice={selectedDevice}
            onRefreshDevices={onRefreshDevices}
          />
        </div>
      )}
    </div>
  );
};

