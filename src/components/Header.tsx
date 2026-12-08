import React from 'react';
import { Smartphone, RefreshCw, Play, CheckCircle2, AlertCircle, Sun, Moon } from 'lucide-react';
import { Device, AdbStatus } from '../types/device';
import { useTheme } from '../context/ThemeContext';

interface HeaderProps {
  selectedDevice: Device | null;
  adbStatus: AdbStatus;
  isRecording: boolean;
  recordingSeconds: number;
  onRefreshDevices: () => void;
  isLoadingDevices: boolean;
  onNewTest: () => void;
  currentView: string;
}

export const Header: React.FC<HeaderProps> = ({
  selectedDevice,
  adbStatus,
  isRecording,
  recordingSeconds,
  onRefreshDevices,
  isLoadingDevices,
  onNewTest,
  currentView,
}) => {
  const { isDark, toggleTheme } = useTheme();

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60)
      .toString()
      .padStart(2, '0');
    const s = (secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  return (
    <div className="h-14 border-b border-[#303c4a]/70 dark:border-[#303c4a]/70 dark:bg-[#161a22] bg-white/95 border-slate-200/80 backdrop-blur-md flex items-center justify-between px-6 shrink-0 select-none z-10 transition-colors">
      {/* Left section: App context */}
      <div className="flex items-center gap-6">
        <div className="flex items-center gap-3">
          <span className="font-bold text-sm tracking-wide text-slate-900 dark:text-white">
            AI Mobile Test Studio
          </span>
          <span className="text-[10px] text-[#8a95a5] font-mono bg-slate-100 dark:bg-[#1f2833] px-2 py-0.5 rounded border border-slate-300 dark:border-[#303c4a]">
            V1.0 GLASS
          </span>
        </div>

        {/* Selected device chip */}
        <div className="flex items-center gap-2 border-l border-slate-300 dark:border-[#303c4a] pl-6 text-xs text-slate-600 dark:text-gray-300">
          <Smartphone size={15} className="text-teal-500 dark:text-[#66fcf1]" />
          {selectedDevice ? (
            <span className="font-medium text-slate-800 dark:text-white flex items-center gap-1.5">
              <span>{selectedDevice.name}</span>
              <span className="text-slate-400 dark:text-[#8a95a5]">•</span>
              <span className="text-slate-400 dark:text-[#8a95a5]">{selectedDevice.androidVersion}</span>
              <span className="text-slate-400 dark:text-[#8a95a5]">•</span>
              <span className="text-emerald-500 dark:text-[#4ade80] flex items-center gap-1 font-mono text-[11px]">
                <CheckCircle2 size={11} /> Connected
              </span>
            </span>
          ) : adbStatus.available ? (
            <span className="text-slate-400 dark:text-[#8a95a5]">Cihaz bekleniyor...</span>
          ) : (
            <span className="text-red-500 dark:text-red-400 flex items-center gap-1">
              <AlertCircle size={12} /> ADB Bağlantısı Yok
            </span>
          )}
        </div>
      </div>

      {/* Right section: Global status & Actions */}
      <div className="flex items-center gap-3">
        {isRecording && (
          <div className="flex items-center gap-2 px-3 py-1 bg-red-500/15 border border-red-500/40 rounded text-red-500 dark:text-red-400 font-mono text-xs animate-pulse">
            <span className="w-2 h-2 rounded-full bg-red-500"></span>
            <span>● REC {formatTime(recordingSeconds)}</span>
          </div>
        )}

        {/* Theme Toggle Button with Circular Reveal Animation */}
        <button
          onClick={(e) => toggleTheme(e)}
          title={isDark ? 'Aydınlık Temaya Geç' : 'Karanlık Temaya Geç'}
          className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-[#1f2833] dark:hover:bg-[#2c394b] text-slate-700 dark:text-gray-200 border border-slate-300 dark:border-[#303c4a] transition-all hover:scale-105 active:scale-95"
          aria-label="Toggle theme"
        >
          {isDark ? (
            <Sun size={15} className="text-amber-400 transition-transform rotate-0 hover:rotate-45" />
          ) : (
            <Moon size={15} className="text-indigo-600 transition-transform rotate-0 hover:-rotate-12" />
          )}
        </button>

        <button
          onClick={onRefreshDevices}
          disabled={isLoadingDevices}
          title="Cihazları Yeniden Tara"
          className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-[#1f2833] dark:hover:bg-[#2c394b] text-slate-700 dark:text-gray-300 border border-slate-300 dark:border-[#303c4a] transition-colors"
        >
          <RefreshCw size={14} className={isLoadingDevices ? 'animate-spin text-teal-500 dark:text-[#66fcf1]' : ''} />
        </button>

        {currentView !== 'new-test' && (
          <button
            onClick={onNewTest}
            className="flex items-center gap-2 bg-teal-500 hover:bg-teal-600 dark:bg-[#66fcf1] dark:hover:bg-[#45a29e] text-white dark:text-black px-4 py-1.5 rounded-lg text-xs font-bold transition-all shadow-md shadow-teal-500/20 dark:shadow-[#66fcf1]/10 hover:scale-[1.02]"
          >
            <Play size={13} fill="currentColor" />
            <span>Yeni Test</span>
          </button>
        )}
      </div>
    </div>
  );
};
