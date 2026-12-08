import React, { useState, useEffect } from 'react';
import {
  UploadCloud,
  X,
  Play,
  Trash2,
  Copy,
  Check,
  Smartphone,
  AlertTriangle,
  CheckCircle2,
  Package,
  ShieldCheck,
  Loader2,
  Plus,
} from 'lucide-react';
import { ApkMetadata } from '../../types/emulatorCatalog';
import { AppLibraryService } from '../../services/appLibraryService';
import { Device } from '../../types/device';

interface AppLibraryModalProps {
  isOpen: boolean;
  onClose: () => void;
  devices: Device[];
  selectedDevice?: Device | null;
  targetDeviceId?: string;
  onRefreshDevices?: () => void;
}

export const AppLibraryModal: React.FC<AppLibraryModalProps> = ({
  isOpen,
  onClose,
  devices,
  selectedDevice,
  targetDeviceId,
  onRefreshDevices,
}) => {
  const [apps, setApps] = useState<ApkMetadata[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string>('');
  const [isInspecting, setIsInspecting] = useState<boolean>(false);
  const [installingAppPath, setInstallingAppPath] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (isOpen) {
      loadApps();
      if (targetDeviceId) {
        setActiveDeviceId(targetDeviceId);
      } else if (selectedDevice) {
        setActiveDeviceId(selectedDevice.id);
      } else if (devices.length > 0) {
        setActiveDeviceId(devices[0].id);
      }
    }
  }, [isOpen, targetDeviceId, selectedDevice, devices]);

  const loadApps = () => {
    const list = AppLibraryService.getStoredApps();
    setApps(list);
  };

  const handlePickApk = async () => {
    setIsInspecting(true);
    setFeedback(null);
    try {
      const inspected = await AppLibraryService.pickAndInspectApk();
      if (inspected) {
        loadApps();
        setFeedback({
          type: 'success',
          text: `'${inspected.packageName}' (${inspected.versionName}) kütüphaneye eklendi.`,
        });
      }
    } catch (e: any) {
      setFeedback({ type: 'error', text: `APK incelenirken hata: ${String(e)}` });
    } finally {
      setIsInspecting(false);
    }
  };

  const handleInstall = async (app: ApkMetadata) => {
    if (!activeDeviceId) {
      alert('Lütfen önce kurulum yapılacak hedef Android cihazını veya emülatörü seçin.');
      return;
    }

    setInstallingAppPath(app.filePath);
    setFeedback(null);
    try {
      const res = await AppLibraryService.installApk(activeDeviceId, app.filePath);
      if (res.success) {
        setFeedback({
          type: 'success',
          text: `'${app.packageName}' başarıyla ${activeDeviceId} üzerine kuruldu.`,
        });
        if (onRefreshDevices) onRefreshDevices();
      } else {
        setFeedback({
          type: 'error',
          text: `Kurulum Hatası: ${res.message}`,
        });
      }
    } catch (e: any) {
      setFeedback({ type: 'error', text: `Yükleme başarısız: ${String(e)}` });
    } finally {
      setInstallingAppPath(null);
    }
  };

  const handleLaunch = async (app: ApkMetadata) => {
    if (!activeDeviceId) return;
    try {
      await AppLibraryService.launchApp(activeDeviceId, app.packageName);
      setFeedback({
        type: 'success',
        text: `'${app.packageName}' uygulaması ${activeDeviceId} üzerinde başlatıldı.`,
      });
    } catch (e: any) {
      setFeedback({ type: 'error', text: `Uygulama başlatılamadı: ${String(e)}` });
    }
  };

  const handleRemove = (filePath: string) => {
    const updated = AppLibraryService.removeApp(filePath);
    setApps(updated);
  };

  const handleCopyHash = (hash: string) => {
    navigator.clipboard.writeText(hash);
    setCopiedHash(hash);
    setTimeout(() => setCopiedHash(null), 2000);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4 animate-fade-in select-none">
      <div className="w-full max-w-4xl max-h-[85vh] flex flex-col rounded-3xl dark:bg-[#0e1117] bg-white border dark:border-[#303c4a] border-slate-300 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b dark:border-[#303c4a]/70 border-slate-200 dark:bg-[#161a22]/90 bg-slate-50/90 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-500/20 text-teal-400 dark:bg-[#66fcf1]/20 dark:text-[#66fcf1] border border-teal-500/30 flex items-center justify-center shadow-[0_0_15px_rgba(102,252,241,0.2)]">
              <Package size={22} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Android APK Uygulama Kütüphanesi
                </h2>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-teal-500/10 text-teal-400 border border-teal-500/20">
                  APP LAB
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-[#8a95a5]">
                APK paket yönetimi, SHA-256 doğrulama ve çoklu emülatör / cihaz kurulum merkezi
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={handlePickApk}
              disabled={isInspecting}
              className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-gradient-to-r from-teal-500 to-cyan-500 dark:from-[#66fcf1] dark:to-[#45a29e] text-slate-900 text-xs font-bold shadow-md hover:opacity-95 transition-all cursor-pointer"
            >
              {isInspecting ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>İnceleniyor...</span>
                </>
              ) : (
                <>
                  <Plus size={15} />
                  <span>Yeni APK Ekle</span>
                </>
              )}
            </button>
            <button
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Target Device Selector Bar */}
        <div className="p-4 border-b dark:border-[#303c4a]/50 border-slate-200 dark:bg-[#12161f] bg-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-slate-400">
            <Smartphone size={16} className="text-teal-400" />
            <span className="font-semibold">Hedef Kurulum Cihazı / Emülatör:</span>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={activeDeviceId}
              onChange={(e) => setActiveDeviceId(e.target.value)}
              className="px-3 py-1.5 rounded-xl border dark:border-[#303c4a] border-slate-300 dark:bg-[#0b0c10] bg-white text-xs font-mono font-medium focus:outline-none focus:border-teal-400"
            >
              {devices.length === 0 ? (
                <option value="">Bağlı Cihaz / Emülatör Bulunamadı</option>
              ) : (
                devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.id}) - {d.androidVersion}
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        {/* Feedback message */}
        {feedback && (
          <div
            className={`p-3 mx-6 mt-4 rounded-xl border text-xs flex items-center gap-2 animate-fade-in ${
              feedback.type === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                : 'bg-red-500/10 border-red-500/30 text-red-400'
            }`}
          >
            {feedback.type === 'success' ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Apps List */}
        <div className="flex-1 p-6 overflow-y-auto space-y-4">
          {apps.length === 0 ? (
            <div className="p-12 rounded-2xl border dark:border-[#303c4a]/50 border-slate-200 border-dashed dark:bg-[#161a22]/30 bg-white/40 flex flex-col items-center justify-center text-center space-y-3">
              <Package size={44} className="text-slate-500/40" />
              <h3 className="text-sm font-semibold text-slate-300">Kütüphanede APK Bulunmuyor</h3>
              <p className="text-xs text-slate-500 max-w-sm">
                Kurumsal veya test amaçlı APK dosyasını eklemek için yukarıdaki "Yeni APK Ekle" butonunu tıklayın.
              </p>
            </div>
          ) : (
            apps.map((app) => {
              const isInstalling = installingAppPath === app.filePath;

              return (
                <div
                  key={app.filePath}
                  className="p-5 rounded-2xl border dark:border-[#303c4a]/70 border-slate-200 dark:bg-[#161a22]/80 bg-white/80 backdrop-blur-xl shadow-lg flex flex-col md:flex-row md:items-center justify-between gap-4 hover:border-teal-500/40 transition-all"
                >
                  {/* Left: App Info */}
                  <div className="flex items-start gap-3.5 flex-1 min-w-0">
                    <div className="w-12 h-12 rounded-xl bg-teal-500/15 text-teal-400 border border-teal-500/30 flex items-center justify-center shrink-0">
                      <Package size={24} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="font-bold text-sm text-slate-900 dark:text-white truncate">
                          {app.applicationLabel || app.fileName}
                        </h4>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-slate-800 text-teal-400 border border-teal-500/20">
                          v{app.versionName} ({app.versionCode})
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">
                          {app.fileSizeFormatted}
                        </span>
                      </div>

                      <span className="text-xs font-mono text-teal-400 block truncate mt-0.5">
                        {app.packageName}
                      </span>

                      {/* Path & Min SDK */}
                      <div className="flex items-center gap-3 text-[11px] text-slate-400 font-mono mt-2 flex-wrap">
                        <span>Min SDK: {app.minSdk ? `API ${app.minSdk}` : 'Standart'}</span>
                        <span>•</span>
                        <span>Hedef: {app.targetSdk ? `API ${app.targetSdk}` : 'Bilinmiyor'}</span>
                        <span>•</span>
                        <span className="truncate max-w-xs" title={app.filePath}>
                          {app.filePath}
                        </span>
                      </div>

                      {/* SHA-256 Hash with Copy */}
                      <div className="flex items-center gap-1.5 mt-2 text-[10px] font-mono text-slate-400 bg-black/30 px-2.5 py-1 rounded-lg w-fit">
                        <ShieldCheck size={12} className="text-emerald-400" />
                        <span className="truncate max-w-xs">SHA-256: {app.sha256Hash}</span>
                        <button
                          onClick={() => handleCopyHash(app.sha256Hash)}
                          className="hover:text-white transition-colors cursor-pointer ml-1"
                          title="SHA-256 Kopyala"
                        >
                          {copiedHash === app.sha256Hash ? (
                            <Check size={12} className="text-emerald-400" />
                          ) : (
                            <Copy size={12} />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Right: Actions */}
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => handleInstall(app)}
                      disabled={isInstalling || !activeDeviceId}
                      className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-teal-500 to-cyan-500 dark:from-[#66fcf1] dark:to-[#45a29e] text-slate-900 text-xs font-bold shadow-md hover:opacity-95 transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {isInstalling ? (
                        <>
                          <Loader2 size={13} className="animate-spin" />
                          <span>Yükleniyor...</span>
                        </>
                      ) : (
                        <>
                          <UploadCloud size={14} />
                          <span>Seçili Cihaza Kur</span>
                        </>
                      )}
                    </button>

                    <button
                      onClick={() => handleLaunch(app)}
                      disabled={!activeDeviceId}
                      className="p-2.5 rounded-xl border dark:border-[#303c4a] border-slate-300 text-teal-400 hover:bg-slate-800 transition-colors cursor-pointer"
                      title="Uygulamayı Cihazda Aç"
                    >
                      <Play size={14} />
                    </button>

                    <button
                      onClick={() => handleRemove(app.filePath)}
                      className="p-2.5 rounded-xl border dark:border-[#303c4a] border-slate-300 text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                      title="Kütüphaneden Kaldır"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
