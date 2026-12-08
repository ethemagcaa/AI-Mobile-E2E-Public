import React from 'react';
import { Cpu, X } from 'lucide-react';
import { EmulatorCatalogSection } from './EmulatorCatalogSection';
import { Device } from '../../types/device';

interface EmulatorCatalogModalProps {
  isOpen: boolean;
  onClose: () => void;
  devices: Device[];
  selectedDevice?: Device | null;
  onSelectDevice: (device: Device) => void;
  onOpenLiveStudio?: () => void;
  onOpenLinkTest?: (deviceId?: string) => void;
  onOpenAppLibrary?: (targetDeviceId?: string) => void;
  onRefreshDevices?: () => void;
}

export const EmulatorCatalogModal: React.FC<EmulatorCatalogModalProps> = ({
  isOpen,
  onClose,
  devices,
  selectedDevice,
  onSelectDevice,
  onOpenLiveStudio,
  onOpenLinkTest,
  onOpenAppLibrary,
  onRefreshDevices,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4 animate-fade-in select-none">
      <div className="w-full max-w-6xl max-h-[90vh] flex flex-col rounded-3xl dark:bg-[#0e1117] bg-white border dark:border-[#303c4a] border-slate-300 shadow-2xl overflow-hidden">
        {/* Modal Top Bar */}
        <div className="flex items-center justify-between p-5 border-b dark:border-[#303c4a]/70 border-slate-200 dark:bg-[#161a22]/90 bg-slate-50/90 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-500/20 text-teal-400 dark:bg-[#66fcf1]/20 dark:text-[#66fcf1] border border-teal-500/30 flex items-center justify-center shadow-[0_0_15px_rgba(102,252,241,0.2)]">
              <Cpu size={22} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Universal Android Emulator Kataloğu
                </h2>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-teal-500/10 text-teal-400 border border-teal-500/20">
                  PORTABLE LAB V1.0
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-[#8a95a5]">
                Samsung, Google Pixel, Xiaomi ve Tablet AVD profilleri yönetimi ve 1-tık kurulum
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        {/* Modal Content Scroll Area */}
        <div className="flex-1 p-6 overflow-y-auto">
          <EmulatorCatalogSection
            devices={devices}
            selectedDevice={selectedDevice}
            onSelectDevice={onSelectDevice}
            onOpenLiveStudio={() => {
              onClose();
              if (onOpenLiveStudio) onOpenLiveStudio();
            }}
            onOpenLinkTest={(devId) => {
              onClose();
              if (onOpenLinkTest) onOpenLinkTest(devId);
            }}
            onOpenAppLibrary={(devId) => {
              if (onOpenAppLibrary) onOpenAppLibrary(devId);
            }}
            onRefreshDevices={onRefreshDevices}
          />
        </div>
      </div>
    </div>
  );
};
