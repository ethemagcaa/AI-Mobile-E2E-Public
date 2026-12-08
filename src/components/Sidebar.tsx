import React from 'react';
import {
  LayoutDashboard,
  Smartphone,
  Play,
  Activity,
  Layers,
  FileText,
  Settings,
  HardDrive,
  CheckCircle,
  AlertTriangle,
  XCircle,
  RefreshCw,
  ExternalLink,
  Cpu,
} from 'lucide-react';
import { Device, AdbStatus } from '../types/device';

interface SidebarProps {
  currentView: string;
  onViewChange: (view: string) => void;
  selectedDevice: Device | null;
  adbStatus: AdbStatus;
  devicesCount: number;
  onRefreshDevices: () => void;
  isLoadingDevices: boolean;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentView,
  onViewChange,
  selectedDevice,
  adbStatus,
  devicesCount,
  onRefreshDevices,
  isLoadingDevices,
}) => {
  const navItems = [
    { id: 'studio', label: 'Studio Dashboard', icon: LayoutDashboard },
    { id: 'execution', label: 'Live Device Studio', icon: Smartphone, highlight: true },
    { id: 'new-test', label: 'Yeni Test Planla', icon: Play },
    { id: 'runs', label: 'Test Koşumları', icon: Activity },
    { id: 'cases', label: 'Test Senaryoları', icon: Layers },
    { id: 'reports', label: 'Raporlar', icon: FileText },
    { id: 'links', label: 'Link Testleri', icon: ExternalLink },
    { id: 'emulator', label: 'Emülatör Laboratuvarı', icon: Cpu },
    { id: 'devices', label: 'Cihaz Yöneticisi', icon: HardDrive },
  ];

  return (
    <div className="w-64 flex flex-col border-r dark:border-[#303c4a] border-slate-800/80 dark:bg-[#1f2833] bg-[#0d131f] shrink-0 shadow-2xl z-20 select-none transition-colors">
      {/* Brand Header */}
      <div className="p-5 shrink-0 flex items-center gap-3 border-b dark:border-[#303c4a]/60 border-slate-800/80">
        <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-teal-500 to-cyan-400 dark:from-[#66fcf1] dark:to-[#45a29e] flex items-center justify-center text-black font-extrabold text-sm shadow-[0_0_15px_rgba(102,252,241,0.4)]">
          AI
        </div>
        <div className="flex flex-col">
          <span className="text-white font-bold tracking-wide text-base leading-tight">
            Mobile Test Studio
          </span>
          <span className="text-[10px] text-teal-400 dark:text-[#66fcf1] font-mono font-medium tracking-wider">
            V1.0 GLASS QA
          </span>
        </div>
      </div>

      {/* Navigation List */}
      <div className="flex-1 flex flex-col gap-1 py-4 px-2.5 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = currentView === item.id;
          return (
            <div
              key={item.id}
              onClick={() => onViewChange(item.id)}
              className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl cursor-pointer transition-all ${
                isActive
                  ? 'bg-teal-500/20 text-teal-300 dark:bg-[#66fcf1]/15 dark:text-[#66fcf1] font-semibold border-l-2 border-teal-400 dark:border-[#66fcf1] shadow-[0_0_15px_rgba(102,252,241,0.1)]'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/70 dark:hover:bg-[#2c394b]'
              }`}
            >
              <Icon size={18} className={isActive ? 'text-teal-400 dark:text-[#66fcf1]' : ''} />
              <span className="text-sm">{item.label}</span>
              {item.highlight && devicesCount > 0 && (
                <span className="ml-auto w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
              )}
            </div>
          );
        })}
      </div>

      {/* Device Quick Status Footer */}
      <div className="p-3.5 border-t dark:border-[#303c4a] border-slate-800/80 dark:bg-[#161a22] bg-[#0a0f18] flex flex-col gap-2">
        <div className="flex items-center justify-between text-xs text-[#8a95a5]">
          <span className="font-semibold uppercase tracking-wider text-[10px]">Cihaz Durumu</span>
          <button
            onClick={onRefreshDevices}
            disabled={isLoadingDevices}
            title="Cihazları Yenile"
            className="p-1 hover:text-white rounded hover:bg-slate-800 dark:hover:bg-[#1f2833] transition-colors"
          >
            <RefreshCw size={12} className={isLoadingDevices ? 'animate-spin text-teal-400 dark:text-[#66fcf1]' : ''} />
          </button>
        </div>

        {adbStatus.available ? (
          <div className="dark:bg-[#1f2833] bg-slate-900/90 p-2.5 rounded-xl border dark:border-[#303c4a]/80 border-slate-800 flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <span className="text-xs text-white font-medium truncate max-w-[140px]">
                {selectedDevice ? selectedDevice.name : 'Cihaz Seçilmedi'}
              </span>
              {selectedDevice?.status === 'CONNECTED' ? (
                <span className="flex items-center text-[10px] text-emerald-400 gap-1 font-mono font-bold">
                  <CheckCircle size={10} /> Aktif
                </span>
              ) : selectedDevice?.status === 'UNAUTHORIZED' ? (
                <span className="flex items-center text-[10px] text-amber-400 gap-1 font-mono font-bold">
                  <AlertTriangle size={10} /> Yetkisiz
                </span>
              ) : (
                <span className="flex items-center text-[10px] text-[#8a95a5] gap-1 font-mono">
                  <XCircle size={10} /> {devicesCount} cihaz
                </span>
              )}
            </div>
            {selectedDevice && (
              <div className="text-[10px] text-slate-400 dark:text-[#8a95a5] font-mono flex justify-between">
                <span>{selectedDevice.androidVersion}</span>
                <span>{selectedDevice.connectionType}</span>
              </div>
            )}
          </div>
        ) : (
          <div className="bg-red-500/10 p-2.5 rounded-xl border border-red-500/30 text-red-400 text-xs flex items-center gap-2">
            <AlertTriangle size={14} className="shrink-0" />
            <span className="text-[11px] leading-tight">ADB Bulunamadı</span>
          </div>
        )}

        <div
          onClick={() => onViewChange('settings')}
          className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs cursor-pointer transition-colors ${
            currentView === 'settings' ? 'text-teal-400 dark:text-[#66fcf1]' : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
          }`}
        >
          <Settings size={14} />
          <span>Ayarlar & Platform</span>
        </div>
      </div>
    </div>
  );
};
