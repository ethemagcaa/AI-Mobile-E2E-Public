import React, { useState, KeyboardEvent } from 'react';
import {
  Sliders,
  Camera,
  Video,
  ArrowLeft,
  Home,
  Send,
  ArrowUp,
  ArrowDown,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  FileCheck,
} from 'lucide-react';
import { Device } from '../types/device';

interface DeviceControlPanelProps {
  device: Device | null;
  isRecording: boolean;
  recordingSeconds: number;
  lastScreenshotPath: string | null;
  lastVideoPath: string | null;
  onTakeScreenshot: () => void;
  onToggleRecording: () => void;
  onBack: () => void;
  onHome: () => void;
  onInputText: (text: string) => void;
  onSwipeDirection: (dir: 'UP' | 'DOWN' | 'LEFT' | 'RIGHT') => void;
  onOpenEvidenceFolder: () => void;
  isPerformingAction: boolean;
}

export const DeviceControlPanel: React.FC<DeviceControlPanelProps> = ({
  device,
  isRecording,
  recordingSeconds,
  lastScreenshotPath,
  lastVideoPath,
  onTakeScreenshot,
  onToggleRecording,
  onBack,
  onHome,
  onInputText,
  onSwipeDirection,
  onOpenEvidenceFolder,
  isPerformingAction,
}) => {
  const [inputText, setInputText] = useState('');

  const handleSendText = () => {
    if (inputText.trim() && device) {
      onInputText(inputText);
      setInputText('');
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      handleSendText();
    }
  };

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60)
      .toString()
      .padStart(2, '0');
    const s = (secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  return (
    <div className="w-88 border-l border-[#303c4a] bg-[#161a22] flex flex-col shrink-0 select-none overflow-y-auto">
      {/* Header */}
      <div className="p-4 border-b border-[#303c4a] bg-[#1f2833] flex items-center justify-between shrink-0">
        <h3 className="text-white font-semibold flex items-center gap-2 text-xs uppercase tracking-wider">
          <Sliders size={15} className="text-[#66fcf1]" />
          Cihaz Kontrol Paneli
        </h3>
        {device && (
          <span className="text-[10px] text-[#4ade80] font-mono bg-[#4ade80]/10 px-2 py-0.5 rounded border border-[#4ade80]/30">
            ONLINE
          </span>
        )}
      </div>

      <div className="p-5 flex-1 flex flex-col gap-6">
        {/* Device Information Card */}
        <div className="bg-[#1f2833] rounded-lg p-3.5 border border-[#303c4a]">
          <div className="text-[10px] text-[#8a95a5] uppercase tracking-wider mb-1 font-semibold">
            Aktif Cihaz
          </div>
          <div className="text-sm font-bold text-white truncate">
            {device ? device.name : 'Cihaz Seçilmedi'}
          </div>
          {device ? (
            <div className="mt-2 space-y-1 text-[11px] font-mono text-[#8a95a5]">
              <div className="flex justify-between">
                <span className="text-gray-400">ID / Serial:</span>
                <span className="text-gray-200 truncate max-w-[130px]">{device.id}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-400">Android Sürümü:</span>
                <span className="text-gray-200">{device.androidVersion}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-400">Çözünürlük:</span>
                <span className="text-gray-200">
                  {device.screenWidth} x {device.screenHeight} px
                </span>
              </div>
            </div>
          ) : (
            <p className="text-xs text-gray-500 mt-1 italic">
              Kontrolleri kullanmak için bir cihaz seçin.
            </p>
          )}
        </div>

        {/* Action Buttons: Screenshot & Recording */}
        <div className="space-y-2">
          <div className="text-[10px] text-[#8a95a5] uppercase tracking-wider font-semibold">
            Medya & Kanıt Yakalama
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={onTakeScreenshot}
              disabled={!device || isPerformingAction}
              className="flex items-center justify-center gap-2 py-2.5 px-3 bg-[#1f2833] hover:bg-[#2c394b] text-white rounded-lg border border-[#303c4a] transition-all hover:border-[#66fcf1] text-xs font-semibold shadow-sm"
            >
              <Camera size={15} className="text-[#66fcf1]" />
              <span>Screenshot</span>
            </button>

            <button
              onClick={onToggleRecording}
              disabled={!device}
              className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg border text-xs font-semibold transition-all shadow-sm ${
                isRecording
                  ? 'bg-red-500/20 border-red-500/50 text-red-400 hover:bg-red-500/30 animate-pulse'
                  : 'bg-[#1f2833] hover:bg-[#2c394b] text-white border-[#303c4a] hover:border-red-400'
              }`}
            >
              <Video size={15} className={isRecording ? 'text-red-400' : 'text-red-400'} />
              <span>{isRecording ? `REC ${formatTime(recordingSeconds)}` : 'Kayıt Başlat'}</span>
            </button>
          </div>
        </div>

        {/* Navigation Keys: Back & Home */}
        <div className="space-y-2">
          <div className="text-[10px] text-[#8a95a5] uppercase tracking-wider font-semibold">
            Navigasyon Tuşları
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={onBack}
              disabled={!device || isPerformingAction}
              className="flex items-center justify-center gap-2 py-2.5 px-3 bg-[#1f2833] hover:bg-[#2c394b] text-white rounded-lg border border-[#303c4a] transition-all hover:border-[#66fcf1] text-xs font-medium"
            >
              <ArrowLeft size={15} className="text-[#66fcf1]" />
              <span>Geri (Back)</span>
            </button>
            <button
              onClick={onHome}
              disabled={!device || isPerformingAction}
              className="flex items-center justify-center gap-2 py-2.5 px-3 bg-[#1f2833] hover:bg-[#2c394b] text-white rounded-lg border border-[#303c4a] transition-all hover:border-[#66fcf1] text-xs font-medium"
            >
              <Home size={15} className="text-[#66fcf1]" />
              <span>Ana Sayfa (Home)</span>
            </button>
          </div>
        </div>

        {/* Text Input */}
        <div className="space-y-2">
          <div className="text-[10px] text-[#8a95a5] uppercase tracking-wider font-semibold">
            Cihaza Metin Girişi
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={!device}
              placeholder="Yazı girin ve gönderin..."
              className="flex-1 bg-[#0b0c10] border border-[#303c4a] rounded-lg px-3 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#66fcf1] transition-colors"
            />
            <button
              onClick={handleSendText}
              disabled={!device || !inputText.trim() || isPerformingAction}
              className="px-3.5 bg-[#66fcf1] hover:bg-[#45a29e] disabled:opacity-40 disabled:hover:bg-[#66fcf1] text-black font-bold rounded-lg flex items-center justify-center transition-colors shadow-md shadow-[#66fcf1]/10"
            >
              <Send size={14} />
            </button>
          </div>
        </div>

        {/* Directional Swipe Controls */}
        <div className="space-y-2">
          <div className="text-[10px] text-[#8a95a5] uppercase tracking-wider font-semibold">
            Kaydırma Kontrolleri (Swipe)
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => onSwipeDirection('UP')}
              disabled={!device || isPerformingAction}
              className="flex items-center justify-center gap-1.5 py-2 px-3 bg-[#1f2833] hover:bg-[#2c394b] text-white rounded-lg border border-[#303c4a] text-xs transition-all hover:border-[#66fcf1]"
            >
              <ArrowUp size={14} className="text-[#66fcf1]" />
              <span>Yukarı Kaydır</span>
            </button>
            <button
              onClick={() => onSwipeDirection('DOWN')}
              disabled={!device || isPerformingAction}
              className="flex items-center justify-center gap-1.5 py-2 px-3 bg-[#1f2833] hover:bg-[#2c394b] text-white rounded-lg border border-[#303c4a] text-xs transition-all hover:border-[#66fcf1]"
            >
              <ArrowDown size={14} className="text-[#66fcf1]" />
              <span>Aşağı Kaydır</span>
            </button>
            <button
              onClick={() => onSwipeDirection('LEFT')}
              disabled={!device || isPerformingAction}
              className="flex items-center justify-center gap-1.5 py-2 px-3 bg-[#1f2833] hover:bg-[#2c394b] text-white rounded-lg border border-[#303c4a] text-xs transition-all hover:border-[#66fcf1]"
            >
              <ChevronLeft size={14} className="text-[#66fcf1]" />
              <span>Sola Kaydır</span>
            </button>
            <button
              onClick={() => onSwipeDirection('RIGHT')}
              disabled={!device || isPerformingAction}
              className="flex items-center justify-center gap-1.5 py-2 px-3 bg-[#1f2833] hover:bg-[#2c394b] text-white rounded-lg border border-[#303c4a] text-xs transition-all hover:border-[#66fcf1]"
            >
              <ChevronRight size={14} className="text-[#66fcf1]" />
              <span>Sağa Kaydır</span>
            </button>
          </div>
        </div>

        {/* Evidence Notification & Path Display */}
        {(lastScreenshotPath || lastVideoPath) && (
          <div className="bg-[#1f2833] p-3 rounded-lg border border-[#66fcf1]/30 text-xs flex flex-col gap-1.5 animate-fade-in">
            <div className="flex items-center justify-between text-[#66fcf1] font-semibold text-[11px]">
              <span className="flex items-center gap-1.5">
                <FileCheck size={14} />
                Son Kanıt Dosyası
              </span>
              <button
                onClick={onOpenEvidenceFolder}
                className="text-gray-300 hover:text-white flex items-center gap-1 text-[10px] underline"
              >
                <FolderOpen size={12} /> Klasörde Göster
              </button>
            </div>
            <p className="text-[10px] font-mono text-gray-400 break-all leading-tight">
              {lastScreenshotPath || lastVideoPath}
            </p>
          </div>
        )}

        {/* Evidence Folder Link */}
        <div className="mt-auto pt-2">
          <button
            onClick={onOpenEvidenceFolder}
            className="w-full py-2 px-3 bg-[#0b0c10] hover:bg-[#1f2833] text-[#8a95a5] hover:text-white rounded-lg border border-[#303c4a] text-xs font-mono flex items-center justify-center gap-2 transition-colors"
          >
            <FolderOpen size={14} className="text-[#66fcf1]" />
            <span>Kanıt (Evidence) Klasörünü Aç</span>
          </button>
        </div>
      </div>
    </div>
  );
};
