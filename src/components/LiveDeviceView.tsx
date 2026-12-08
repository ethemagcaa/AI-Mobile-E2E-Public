import React, { useRef, useState, useCallback, MouseEvent } from 'react';
import {
  Smartphone,
  Loader2,
  Camera,
  Video,
  RefreshCw,
  Zap,
  AlertTriangle,
} from 'lucide-react';
import { Device, StreamInfo, StreamState } from '../types/device';
import { UIElement } from '../types/inspector';
import { ScrollContainerInfo } from '../services/agent/scrollContainerAnalyzer';
import { H264CanvasPlayer } from './H264CanvasPlayer';
import { VisualElementOverlay } from './VisualElementOverlay';
import { DeviceFrameWrapper } from './DeviceFrame/DeviceFrameWrapper';
import { PostureType } from '../types/emulatorCatalog';
import { EmulatorCatalogService } from '../services/emulatorCatalogService';

interface LiveDeviceViewProps {
  device: Device | null;
  streamInfo: StreamInfo | null;
  streamStatus: StreamState;
  measuredFps: number;
  screenImage: string | null;
  isCapturing: boolean;
  isRecording: boolean;
  recordingSeconds: number;
  elements?: UIElement[];
  selectedElement?: UIElement | null;
  hoveredElement?: UIElement | null;
  selectedScrollContainer?: ScrollContainerInfo | null;
  showOverlay?: boolean;
  onSelectElement?: (el: UIElement) => void;
  onHoverElement?: (el: UIElement | null) => void;
  onTapElement?: (el: UIElement) => void;
  onTap: (x: number, y: number) => void;
  onSwipe: (x1: number, y1: number, x2: number, y2: number) => void;
  onTakeScreenshot: () => void;
  onToggleRecording: () => void;
  onRefresh: () => void;
  onFpsUpdate: (fps: number) => void;
  onStatusChange: (status: StreamState) => void;
  onDiagnosticLog?: (msg: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void;
  isPerformingAction: boolean;
}

interface TouchRipple {
  id: number;
  x: number;
  y: number;
}

export const LiveDeviceView: React.FC<LiveDeviceViewProps> = ({
  device,
  streamInfo,
  streamStatus,
  measuredFps,
  screenImage,
  isCapturing,
  isRecording,
  recordingSeconds,
  elements = [],
  selectedElement = null,
  hoveredElement = null,
  selectedScrollContainer = null,
  showOverlay = false,
  onSelectElement,
  onHoverElement,
  onTapElement,
  onTap,
  onSwipe,
  onTakeScreenshot,
  onToggleRecording,
  onRefresh,
  onFpsUpdate,
  onStatusChange,
  onDiagnosticLog,
  isPerformingAction,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);

  const [dragStart, setDragStart] = useState<{ x: number; y: number; time: number } | null>(null);
  const [ripples, setRipples] = useState<TouchRipple[]>([]);
  const [currentPosture, setCurrentPosture] = useState<PostureType>('unfolded');

  const activeProfile = device ? EmulatorCatalogService.getProfileForDevice(device) : null;
  const currentResolution = (activeProfile?.displayConfigurations && activeProfile.displayConfigurations[currentPosture])
    ? {
        width: activeProfile.displayConfigurations[currentPosture].width,
        height: activeProfile.displayConfigurations[currentPosture].height,
      }
    : {
        width: device?.screenWidth || 1080,
        height: device?.screenHeight || 2400,
      };

  // Format seconds to mm:ss
  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60)
      .toString()
      .padStart(2, '0');
    const s = (secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  const handlePostureChange = (newPosture: PostureType) => {
    setCurrentPosture(newPosture);
    if (onDiagnosticLog) {
      onDiagnosticLog(`Cihaz duruşu (posture) değiştirildi: ${newPosture}`, 'info', 'POSTURE');
    }
  };

  // Convert client viewport coordinates to Native Device (X, Y)
  const getDeviceCoordinates = useCallback(
    (clientX: number, clientY: number): { x: number; y: number; visualX: number; visualY: number } | null => {
      if (!viewportRef.current || !device) return null;

      const rect = viewportRef.current.getBoundingClientRect();
      const clickX = clientX - rect.left;
      const clickY = clientY - rect.top;

      if (clickX < 0 || clickX > rect.width || clickY < 0 || clickY > rect.height) {
        return null;
      }

      const nativeWidth = currentResolution.width;
      const nativeHeight = currentResolution.height;

      const scaleX = nativeWidth / rect.width;
      const scaleY = nativeHeight / rect.height;

      const deviceX = Math.min(Math.max(0, clickX * scaleX), nativeWidth);
      const deviceY = Math.min(Math.max(0, clickY * scaleY), nativeHeight);

      return {
        x: Math.round(deviceX),
        y: Math.round(deviceY),
        visualX: clickX,
        visualY: clickY,
      };
    },
    [device, currentResolution.width, currentResolution.height]
  );

  const triggerRipple = (visualX: number, visualY: number) => {
    const id = Date.now();
    setRipples((prev) => [...prev, { id, x: visualX, y: visualY }]);
    setTimeout(() => {
      setRipples((prev) => prev.filter((r) => r.id !== id));
    }, 600);
  };

  const handleMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    if (!device) return;
    const coords = getDeviceCoordinates(e.clientX, e.clientY);
    if (!coords) return;

    setDragStart({
      x: coords.x,
      y: coords.y,
      time: Date.now(),
    });
  };

  const handleMouseUp = (e: MouseEvent<HTMLDivElement>) => {
    if (!device || !dragStart) return;

    const coords = getDeviceCoordinates(e.clientX, e.clientY);
    if (!coords) {
      setDragStart(null);
      return;
    }

    const deltaX = coords.x - dragStart.x;
    const deltaY = coords.y - dragStart.y;
    const distance = Math.hypot(deltaX, deltaY);
    const deltaTime = Date.now() - dragStart.time;

    // If moved less than 25 native pixels and under 450ms, consider it a TAP
    if (distance < 25 && deltaTime < 450) {
      triggerRipple(coords.visualX, coords.visualY);
      onTap(coords.x, coords.y);
    } else {
      // It's a drag / swipe gesture
      onSwipe(dragStart.x, dragStart.y, coords.x, coords.y);
    }

    setDragStart(null);
  };

  const getStreamBadge = () => {
    switch (streamStatus) {
      case 'LIVE':
        return (
          <div className="flex items-center gap-1.5 text-xs text-[#4ade80] font-mono font-bold bg-[#4ade80]/15 px-2.5 py-1 rounded-md border border-[#4ade80]/30">
            <span className="w-2 h-2 rounded-full bg-[#4ade80] animate-pulse"></span>
            <span>H.264 STREAM</span>
            <span className="text-white font-bold ml-1">{measuredFps} FPS</span>
          </div>
        );
      case 'CONNECTING':
      case 'RECONNECTING':
        return (
          <div className="flex items-center gap-1.5 text-xs text-[#fbbf24] font-mono font-semibold bg-[#fbbf24]/15 px-2.5 py-1 rounded-md border border-[#fbbf24]/30">
            <Loader2 size={12} className="animate-spin" />
            <span>BAĞLANILIYOR...</span>
          </div>
        );
      case 'FALLBACK':
        return (
          <div className="flex items-center gap-1.5 text-xs text-[#fbbf24] font-mono font-semibold bg-[#fbbf24]/15 px-2.5 py-1 rounded-md border border-[#fbbf24]/30">
            <AlertTriangle size={12} />
            <span>FALLBACK (Screencap)</span>
            <span className="text-white ml-1">~1 FPS</span>
          </div>
        );
      default:
        return null;
    }
  };

  return (
    <div
      ref={containerRef}
      className="flex-1 flex flex-col items-center justify-center bg-[#0b0c10] relative p-4 select-none overflow-hidden"
    >
      {/* Top Floating Info Bar */}
      <div className="absolute top-4 left-6 right-6 flex items-center justify-between z-10 pointer-events-none">
        <div className="flex items-center gap-3 bg-[#1f2833]/90 backdrop-blur-md border border-[#303c4a] rounded-lg px-3.5 py-1.5 shadow-lg pointer-events-auto">
          <div className="flex items-center gap-2">
            <Zap size={14} className="text-[#66fcf1]" />
            <span className="text-xs text-white font-bold tracking-wider">CANLI CİHAZ EKRANI</span>
          </div>
          {device && (
            <span className="text-[11px] text-[#8a95a5] font-mono border-l border-[#303c4a] pl-2">
              {device.screenWidth}x{device.screenHeight}
            </span>
          )}
          {getStreamBadge()}
        </div>

        {/* Quick Toolbar */}
        <div className="flex items-center gap-2 bg-[#1f2833]/90 backdrop-blur-md border border-[#303c4a] rounded-lg p-1 shadow-lg pointer-events-auto">
          {isRecording ? (
            <div className="flex items-center gap-2 px-3 py-1 bg-red-500/20 border border-red-500/40 rounded text-red-400 text-xs font-mono animate-pulse">
              <span className="w-2 h-2 rounded-full bg-red-500"></span>
              <span>REC {formatTime(recordingSeconds)}</span>
            </div>
          ) : null}

          <button
            onClick={onTakeScreenshot}
            disabled={!device}
            title="Yüksek Kaliteli Kanıt Ekran Görüntüsü Al"
            className="p-1.5 hover:bg-[#2c394b] rounded text-[#c5c6c7] hover:text-white transition-colors"
          >
            <Camera size={16} />
          </button>

          <button
            onClick={onToggleRecording}
            disabled={!device}
            title={isRecording ? 'Kaydı Durdur' : 'Ekran Kaydı Başlat'}
            className={`p-1.5 rounded transition-colors ${
              isRecording
                ? 'bg-red-500/30 text-red-400 hover:bg-red-500/40'
                : 'hover:bg-[#2c394b] text-[#c5c6c7] hover:text-white'
            }`}
          >
            <Video size={16} />
          </button>

          <button
            onClick={onRefresh}
            title="Yayını ve Cihazları Yenile"
            className="p-1.5 hover:bg-[#2c394b] rounded text-[#c5c6c7] hover:text-white transition-colors"
          >
            <RefreshCw size={16} className={isCapturing ? 'animate-spin text-[#66fcf1]' : ''} />
          </button>
        </div>
      </div>

      {/* Center Device Frame with Realistic Model Silhouette & Foldable Controls */}
      {device ? (
        <DeviceFrameWrapper
          device={device}
          viewportRef={viewportRef}
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
          currentPosture={currentPosture}
          onPostureChange={handlePostureChange}
        >
          {/* 1. Primary H.264 Stream Player */}
          {streamStatus !== 'FALLBACK' && streamInfo?.wsUrl ? (
            <H264CanvasPlayer
              wsUrl={streamInfo.wsUrl}
              width={currentResolution.width}
              height={currentResolution.height}
              onFpsUpdate={onFpsUpdate}
              onStatusChange={onStatusChange}
              onDiagnosticLog={onDiagnosticLog}
            />
          ) : screenImage ? (
            /* 2. Fallback Screencap Image */
            <img
              src={screenImage}
              alt="Android Screen Fallback"
              className="w-full h-full object-contain pointer-events-none select-none"
              draggable={false}
            />
          ) : (
            /* 3. Connecting / Initializing Placeholder */
            <div className="flex flex-col items-center justify-center text-center p-6 text-[#8a95a5]">
              <Loader2 size={32} className="animate-spin text-[#66fcf1] mb-3" />
              <p className="text-xs font-semibold text-white mb-1">Cihaz Ekranı Başlatılıyor...</p>
              <p className="text-[11px] font-mono text-[#8a95a5]">{device.name}</p>
            </div>
          )}

          {/* 4. Screen Intelligence Visual Element Overlay */}
          <VisualElementOverlay
            elements={elements}
            selectedElement={selectedElement}
            hoveredElement={hoveredElement}
            selectedScrollContainer={selectedScrollContainer}
            visible={showOverlay}
            nativeWidth={currentResolution.width}
            nativeHeight={currentResolution.height}
            onSelectElement={(el) => onSelectElement?.(el)}
            onHoverElement={(el) => onHoverElement?.(el)}
            onTapElement={(el) => onTapElement?.(el)}
          />

          {/* Touch Ripple Visual Effects */}
          {ripples.map((r) => (
            <div
              key={r.id}
              style={{ left: r.x, top: r.y }}
              className="absolute -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full border-2 border-[#66fcf1] bg-[#66fcf1]/30 animate-ping pointer-events-none z-40"
            />
          ))}

          {/* Action Indicator Overlay */}
          {isPerformingAction && (
            <div className="absolute top-3 right-3 bg-black/60 backdrop-blur-sm rounded-full p-1 border border-[#66fcf1]/40 z-30">
              <Loader2 size={12} className="animate-spin text-[#66fcf1]" />
            </div>
          )}
        </DeviceFrameWrapper>
      ) : (
        /* No Device Selected State */
        <div className="flex flex-col items-center justify-center text-center p-8 max-w-md bg-[#1f2833]/40 border border-[#303c4a] rounded-2xl shadow-xl">
          <div className="w-16 h-16 rounded-full bg-[#1f2833] border border-[#303c4a] flex items-center justify-center text-[#66fcf1] mb-4 shadow-inner">
            <Smartphone size={32} />
          </div>
          <h3 className="text-lg font-bold text-white mb-2">Canlı Cihaz Seçilmedi</h3>
          <p className="text-xs text-[#8a95a5] leading-relaxed mb-6">
            Lütfen sol paneldeki listeden bağlı bir Android cihazı seçin veya USB / Emülatör bağlantınızı kontrol edin.
          </p>
          <button
            onClick={onRefresh}
            className="flex items-center gap-2 px-5 py-2.5 bg-[#66fcf1] text-black font-semibold text-xs rounded-lg hover:bg-[#45a29e] transition-colors shadow-lg shadow-[#66fcf1]/10"
          >
            <RefreshCw size={14} />
            Cihazları Tara
          </button>
        </div>
      )}
    </div>
  );
};
