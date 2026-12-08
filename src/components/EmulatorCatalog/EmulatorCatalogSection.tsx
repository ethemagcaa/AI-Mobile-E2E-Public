import React, { useState, useEffect } from 'react';
import {
  Smartphone,
  Play,
  Square,
  RefreshCw,
  Search,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  UploadCloud,
  Eye,
  Info,
  FolderPlus,
} from 'lucide-react';
import {
  CatalogCategory,
  DeviceProfile,
  ProfileWithStatus,
} from '../../types/emulatorCatalog';
import { EmulatorCatalogService } from '../../services/emulatorCatalogService';
import { Device } from '../../types/device';
import { EmulatorEnvironment } from '../../types/emulator';
import { EmulatorService } from '../../services/emulatorService';

interface EmulatorCatalogSectionProps {
  devices: Device[];
  selectedDevice?: Device | null;
  onSelectDevice: (device: Device) => void;
  onOpenLiveStudio?: () => void;
  onOpenLinkTest?: (deviceId?: string) => void;
  onOpenAppLibrary?: (targetDeviceId?: string) => void;
  onRefreshDevices?: () => void;
}

export const EmulatorCatalogSection: React.FC<EmulatorCatalogSectionProps> = ({
  devices,
  selectedDevice: _selectedDevice,
  onSelectDevice,
  onOpenLiveStudio,
  onOpenLinkTest,
  onOpenAppLibrary,
  onRefreshDevices,
}) => {
  const [categories, setCategories] = useState<CatalogCategory[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [profiles, setProfiles] = useState<ProfileWithStatus[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [actionInProgress, setActionInProgress] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Environment info
  const [environment, setEnvironment] = useState<EmulatorEnvironment | null>(null);

  // Quick Create Modal
  const [profileToCreate, setProfileToCreate] = useState<DeviceProfile | null>(null);
  const [customAvdName, setCustomAvdName] = useState<string>('');
  const [selectedSysImage, setSelectedSysImage] = useState<string>('');
  const [isCreating, setIsCreating] = useState<boolean>(false);

  useEffect(() => {
    setCategories(EmulatorCatalogService.getCategories());
    loadCatalog();
  }, [selectedCategory, searchQuery, devices.length]);

  const loadCatalog = async () => {
    setIsLoading(true);
    try {
      const [profs, env] = await Promise.all([
        EmulatorCatalogService.getProfilesWithStatus(selectedCategory, searchQuery),
        EmulatorService.discoverEnvironment(),
      ]);
      setProfiles(profs);
      setEnvironment(env);
      if (env.installedSystemImages.length > 0 && !selectedSysImage) {
        setSelectedSysImage(env.installedSystemImages[0]);
      }
    } catch (e: any) {
      setFeedbackMsg({ type: 'error', text: `Katalog yüklenirken hata oluştu: ${String(e)}` });
    } finally {
      setIsLoading(false);
    }
  };

  const handleStart = async (profile: ProfileWithStatus, headless: boolean = false) => {
    setActionInProgress(profile.id);
    setFeedbackMsg(null);
    try {
      await EmulatorCatalogService.startProfile(profile, headless);
      setFeedbackMsg({
        type: 'success',
        text: `'${profile.marketingName}' başlatıldı. Önyükleme (boot) işlemi devam ediyor...`,
      });

      // Poll boot completion
      setTimeout(async () => {
        await loadCatalog();
        if (onRefreshDevices) onRefreshDevices();
      }, 3500);
    } catch (e: any) {
      setFeedbackMsg({ type: 'error', text: `Emülatör başlatılamadı: ${String(e)}` });
    } finally {
      setActionInProgress(null);
    }
  };

  const handleStop = async (profile: ProfileWithStatus) => {
    if (!profile.runningDeviceId) return;
    setActionInProgress(profile.id);
    setFeedbackMsg(null);
    try {
      await EmulatorCatalogService.stopProfile(profile);
      setFeedbackMsg({ type: 'success', text: `'${profile.marketingName}' durduruldu.` });
      setTimeout(async () => {
        await loadCatalog();
        if (onRefreshDevices) onRefreshDevices();
      }, 2000);
    } catch (e: any) {
      setFeedbackMsg({ type: 'error', text: `Emülatör durdurulamadı: ${String(e)}` });
    } finally {
      setActionInProgress(null);
    }
  };

  const openCreateModal = (profile: DeviceProfile) => {
    setProfileToCreate(profile);
    setCustomAvdName(profile.defaultAvdName);
    if (environment?.installedSystemImages.length) {
      setSelectedSysImage(environment.installedSystemImages[0]);
    }
  };

  const handleCreateAvd = async () => {
    if (!profileToCreate) return;
    setIsCreating(true);
    setFeedbackMsg(null);
    try {
      const res = await EmulatorCatalogService.createProfileAvd(
        profileToCreate,
        customAvdName.trim(),
        selectedSysImage
      );
      setFeedbackMsg({ type: 'success', text: res });
      setProfileToCreate(null);
      await loadCatalog();
      if (onRefreshDevices) onRefreshDevices();
    } catch (e: any) {
      setFeedbackMsg({ type: 'error', text: `AVD oluşturulamadı: ${String(e)}` });
    } finally {
      setIsCreating(false);
    }
  };

  const handleOpenInLiveStudio = (profile: ProfileWithStatus) => {
    if (!profile.runningDeviceId) return;
    const targetDev = devices.find((d) => d.id === profile.runningDeviceId);
    if (targetDev) {
      onSelectDevice(targetDev);
    }
    if (onOpenLiveStudio) {
      onOpenLiveStudio();
    }
  };

  const handleStartLinkTest = (profile: ProfileWithStatus) => {
    if (profile.runningDeviceId) {
      const targetDev = devices.find((d) => d.id === profile.runningDeviceId);
      if (targetDev) {
        onSelectDevice(targetDev);
      }
    }
    if (onOpenLinkTest) {
      onOpenLinkTest(profile.runningDeviceId);
    }
  };

  return (
    <div className="flex flex-col space-y-5 select-none">
      {/* Category Tabs & Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-4 rounded-2xl border dark:border-[#303c4a]/60 border-slate-200 dark:bg-[#161a22]/80 bg-white/80 backdrop-blur-md shadow-lg">
        {/* Categories */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => setSelectedCategory('all')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              selectedCategory === 'all'
                ? 'bg-teal-500/20 text-teal-300 dark:bg-[#66fcf1]/20 dark:text-[#66fcf1] border border-teal-500/40 shadow-sm'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
            }`}
          >
            <span>Tümü</span>
            <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-slate-700/50">15</span>
          </button>

          {categories.map((cat) => {
            const count = profiles.filter((p) => p.category === cat.id).length;
            const isActive = selectedCategory === cat.id;
            return (
              <button
                key={cat.id}
                onClick={() => setSelectedCategory(cat.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                  isActive
                    ? 'bg-teal-500/20 text-teal-300 dark:bg-[#66fcf1]/20 dark:text-[#66fcf1] border border-teal-500/40 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
                }`}
              >
                <span>{cat.name}</span>
                {count > 0 && (
                  <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-slate-700/50">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Search Input & Refresh */}
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Model, marka veya çözünürlük ara..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-xl border dark:border-[#303c4a] border-slate-300 dark:bg-[#0b0c10] bg-white placeholder-slate-400 focus:outline-none focus:border-teal-400 w-64"
            />
          </div>
          <button
            onClick={loadCatalog}
            disabled={isLoading}
            className="p-2 rounded-xl border dark:border-[#303c4a] border-slate-300 hover:bg-slate-200 dark:hover:bg-[#1f2833] transition-colors"
            title="Kataloğu Yenile"
          >
            <RefreshCw size={14} className={isLoading ? 'animate-spin text-teal-400' : 'text-slate-400'} />
          </button>
        </div>
      </div>

      {/* Feedback Toast */}
      {feedbackMsg && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center gap-2 animate-fade-in ${
            feedbackMsg.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
              : 'bg-red-500/10 border-red-500/30 text-red-400'
          }`}
        >
          {feedbackMsg.type === 'success' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
          <span>{feedbackMsg.text}</span>
        </div>
      )}

      {/* Profiles Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {profiles.map((profile) => {
          const isRunning = profile.status === 'ready' || profile.status === 'booting';
          const isInstalled = profile.status === 'installed' || isRunning;

          return (
            <div
              key={profile.id}
              className={`p-5 rounded-2xl border transition-all dark:bg-[#161a22]/80 bg-white/80 backdrop-blur-xl shadow-xl flex flex-col justify-between space-y-4 hover:border-teal-500/40 ${
                isRunning
                  ? 'border-emerald-500/50 shadow-[0_0_20px_rgba(74,222,128,0.15)] ring-1 ring-emerald-500/30'
                  : isInstalled
                  ? 'dark:border-teal-500/30 border-teal-200'
                  : 'dark:border-[#303c4a]/70 border-slate-200 opacity-90 hover:opacity-100'
              }`}
            >
              {/* Card Header */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div
                    className={`w-11 h-11 rounded-xl flex items-center justify-center font-bold text-xs ${
                      isRunning
                        ? 'bg-emerald-500/20 text-emerald-400 ring-1 ring-emerald-500/40 shadow-[0_0_15px_rgba(74,222,128,0.3)]'
                        : isInstalled
                        ? 'bg-teal-500/15 text-teal-400 border border-teal-500/30'
                        : 'bg-slate-200 dark:bg-[#1f2833] text-slate-400'
                    }`}
                  >
                    <Smartphone size={22} />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-teal-400">
                        {profile.brand}
                      </span>
                      {profile.isFoldable && (
                        <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30">
                          FOLDABLE
                        </span>
                      )}
                    </div>
                    <h3 className="font-extrabold text-sm text-slate-900 dark:text-white leading-tight">
                      {profile.marketingName}
                    </h3>
                    <span className="text-[10px] font-mono text-slate-400 block mt-0.5">
                      {profile.modelName}
                    </span>
                  </div>
                </div>

                {/* Status Badge */}
                <div className="flex flex-col items-end">
                  {profile.status === 'ready' && (
                    <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px] font-extrabold shadow-sm">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      HAZIR / ÇALIŞIYOR
                    </div>
                  )}
                  {profile.status === 'booting' && (
                    <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/30 text-[10px] font-bold">
                      <RefreshCw size={10} className="animate-spin" />
                      AÇILIYOR
                    </div>
                  )}
                  {profile.status === 'installed' && (
                    <div className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-teal-500/15 text-teal-300 border border-teal-500/30 text-[10px] font-bold">
                      <CheckCircle2 size={11} />
                      YÜKLÜ
                    </div>
                  )}
                  {profile.status === 'not_installed' && (
                    <div className="px-2.5 py-1 rounded-full bg-slate-200 dark:bg-[#1f2833] text-slate-400 text-[10px] font-bold">
                      YÜKLENMEDİ
                    </div>
                  )}

                  {profile.runningDeviceId && (
                    <span className="text-[9px] font-mono text-emerald-400 mt-1 font-bold">
                      {profile.runningDeviceId}
                    </span>
                  )}
                </div>
              </div>

              {/* Profile Type Explanation Pill */}
              <div className="flex items-center justify-between text-[10px] py-1 border-t dark:border-[#303c4a]/40 border-slate-200">
                <span className="text-slate-400">Profil Türü:</span>
                {profile.profileType === 'official' ? (
                  <span className="font-semibold text-emerald-400 flex items-center gap-1">
                    <CheckCircle2 size={11} />
                    Resmi AVD Tanımı (Google SDK)
                  </span>
                ) : (
                  <span className="font-semibold text-amber-400 flex items-center gap-1" title="Standart Android sistem imajı üzerinde OEM donanım ekran ve yoğunluk parametreleri yaklaşımı.">
                    <Info size={11} />
                    Donanım Profil Yaklaşımı
                  </span>
                )}
              </div>

              {/* Hardware Specifications */}
              <div className="grid grid-cols-2 gap-2 text-xs py-2.5 px-3 rounded-xl dark:bg-[#0b0c10]/60 bg-slate-100/70 border dark:border-[#303c4a]/40 border-slate-200 font-mono">
                <div>
                  <span className="text-[10px] text-slate-400 block uppercase">Çözünürlük</span>
                  <span className="text-slate-800 dark:text-slate-200 font-bold">
                    {profile.resolution.width}x{profile.resolution.height}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block uppercase">Ekran & Yoğunluk</span>
                  <span className="text-slate-800 dark:text-slate-200 font-bold">
                    {profile.screenInches}" • {profile.densityDpi} dpi
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block uppercase">En-Boy Oranı</span>
                  <span className="text-slate-800 dark:text-slate-200 font-bold">
                    {profile.aspectRatio}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block uppercase">Önerilen Hedef</span>
                  <span className="text-teal-400 font-bold">
                    API {profile.recommendedApi} ({profile.recommendedAbi})
                  </span>
                </div>
              </div>

              {/* Description */}
              <p className="text-[11px] text-slate-500 dark:text-[#8a95a5] line-clamp-2">
                {profile.description}
              </p>

              {/* Action Buttons */}
              <div className="pt-2 border-t dark:border-[#303c4a]/50 border-slate-200 flex flex-wrap items-center gap-2">
                {profile.status === 'ready' ? (
                  <>
                    <button
                      onClick={() => handleOpenInLiveStudio(profile)}
                      className="flex-1 py-2 px-3 rounded-xl bg-teal-500/20 text-teal-300 dark:bg-[#66fcf1]/20 dark:text-[#66fcf1] border border-teal-500/30 text-xs font-bold hover:bg-teal-500/30 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Eye size={13} />
                      Studio'da Aç
                    </button>
                    <button
                      onClick={() => handleStartLinkTest(profile)}
                      className="py-2 px-3 rounded-xl bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 text-xs font-bold hover:bg-cyan-500/30 transition-all flex items-center justify-center gap-1 cursor-pointer"
                      title="Bu emülatör üzerinde Deep Link testi başlat"
                    >
                      <ExternalLink size={13} />
                      Link Testi
                    </button>
                    {onOpenAppLibrary && (
                      <button
                        onClick={() => onOpenAppLibrary(profile.runningDeviceId)}
                        className="p-2 rounded-xl border dark:border-[#303c4a] border-slate-300 text-slate-300 hover:bg-slate-800 transition-colors cursor-pointer"
                        title="Bu cihaza APK kur"
                      >
                        <UploadCloud size={14} />
                      </button>
                    )}
                    <button
                      onClick={() => handleStop(profile)}
                      disabled={actionInProgress === profile.id}
                      className="py-2 px-2.5 rounded-xl bg-red-500/20 text-red-400 border border-red-500/30 text-xs font-semibold hover:bg-red-500/30 transition-all flex items-center justify-center cursor-pointer"
                      title="Emülatörü Durdur"
                    >
                      <Square size={13} />
                    </button>
                  </>
                ) : profile.status === 'installed' ? (
                  <>
                    <button
                      onClick={() => handleStart(profile, false)}
                      disabled={actionInProgress === profile.id}
                      className="flex-1 py-2.5 px-3 rounded-xl bg-gradient-to-r from-teal-500 to-cyan-500 dark:from-[#66fcf1] dark:to-[#45a29e] text-slate-900 text-xs font-bold shadow-md hover:opacity-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Play size={13} />
                      Başlat (Pencere)
                    </button>
                    <button
                      onClick={() => handleStart(profile, true)}
                      disabled={actionInProgress === profile.id}
                      className="py-2.5 px-3 rounded-xl border dark:border-[#303c4a] border-slate-300 text-xs font-semibold hover:bg-slate-200 dark:hover:bg-[#1f2833] transition-all cursor-pointer"
                      title="Pencersiz (Headless) Arka Planda Başlat"
                    >
                      Headless
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => openCreateModal(profile)}
                    className="w-full py-2.5 px-3 rounded-xl bg-teal-500/10 text-teal-400 dark:bg-[#66fcf1]/10 dark:text-[#66fcf1] border border-teal-500/30 text-xs font-bold hover:bg-teal-500/20 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <FolderPlus size={14} />
                    1-Tık AVD Oluştur ({profile.modelName})
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* QUICK AVD CREATION MODAL */}
      {profileToCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-fade-in select-none">
          <div className="w-full max-w-md p-6 rounded-2xl dark:bg-[#161a22] bg-white border dark:border-[#303c4a] border-slate-300 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b dark:border-[#303c4a] border-slate-200">
              <div>
                <h3 className="text-base font-bold">AVD Profili Oluştur</h3>
                <span className="text-xs text-teal-400 font-mono">{profileToCreate.marketingName}</span>
              </div>
              <button
                onClick={() => setProfileToCreate(null)}
                className="text-slate-400 hover:text-white text-sm"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-slate-400">AVD Tanım Adı</label>
                <input
                  type="text"
                  value={customAvdName}
                  onChange={(e) => setCustomAvdName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border dark:border-[#303c4a] border-slate-300 dark:bg-[#0b0c10] bg-white font-mono"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-400">Kullanılacak Sistem İmajı</label>
                <select
                  value={selectedSysImage}
                  onChange={(e) => setSelectedSysImage(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border dark:border-[#303c4a] border-slate-300 dark:bg-[#0b0c10] bg-white font-mono"
                >
                  {environment?.installedSystemImages.map((img) => (
                    <option key={img} value={img}>
                      {img}
                    </option>
                  ))}
                </select>
              </div>

              <div className="p-3 rounded-xl bg-slate-800/40 border border-slate-700/50 space-y-1 font-mono text-[11px]">
                <div className="flex justify-between text-slate-400">
                  <span>Hedef Çözünürlük:</span>
                  <span className="text-white font-bold">{profileToCreate.resolution.width}x{profileToCreate.resolution.height}</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Piksel Yoğunluğu:</span>
                  <span className="text-white font-bold">{profileToCreate.densityDpi} DPI</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Donanım Yaklaşımı:</span>
                  <span className="text-amber-400">{profileToCreate.profileType === 'official' ? 'Resmi' : 'Yaklaşık Donanım'}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t dark:border-[#303c4a] border-slate-200">
              <button
                onClick={() => setProfileToCreate(null)}
                className="px-4 py-2 rounded-xl border dark:border-[#303c4a] border-slate-300 text-xs font-semibold"
              >
                İptal
              </button>
              <button
                onClick={handleCreateAvd}
                disabled={isCreating || !customAvdName}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-teal-500 to-cyan-500 dark:from-[#66fcf1] dark:to-[#45a29e] text-slate-900 text-xs font-bold"
              >
                {isCreating ? 'Oluşturuluyor...' : 'AVD Oluştur ve Uygula'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
