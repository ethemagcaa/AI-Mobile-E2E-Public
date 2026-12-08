import React, { useRef, useEffect, useState } from 'react';
import {
  Terminal,
  Trash2,
  CheckCircle,
  AlertTriangle,
  XCircle,
  Info,
  Maximize2,
  Minimize2,
  Target,
  ArrowRight,
  Camera,
  Video,
  GripHorizontal,
} from 'lucide-react';
import { DeviceLogItem } from '../types/device';

interface DeviceLogPanelProps {
  logs: DeviceLogItem[];
  onClearLogs: () => void;
  engineerMode: boolean;
  onToggleEngineerMode: () => void;
}

export const DeviceLogPanel: React.FC<DeviceLogPanelProps> = ({
  logs,
  onClearLogs,
  engineerMode,
  onToggleEngineerMode,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [isExpanded, setIsExpanded] = useState(false);

  // Drag-to-resize log panel height
  const DEFAULT_LOG_HEIGHT = 160;
  const EXPANDED_LOG_HEIGHT = 320;
  const MIN_LOG_HEIGHT = 90;
  const MAX_LOG_HEIGHT = 650;

  const [panelHeight, setPanelHeight] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('ai_mobile_log_panel_height');
      if (saved) {
        const parsed = parseInt(saved, 10);
        if (!isNaN(parsed) && parsed >= MIN_LOG_HEIGHT) return parsed;
      }
    } catch {}
    return DEFAULT_LOG_HEIGHT;
  });

  const [isResizing, setIsResizing] = useState(false);

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizing(true);
  };

  const handleResetHeight = () => {
    setPanelHeight(DEFAULT_LOG_HEIGHT);
    setIsExpanded(false);
    try {
      localStorage.setItem('ai_mobile_log_panel_height', String(DEFAULT_LOG_HEIGHT));
    } catch {}
  };

  useEffect(() => {
    if (!isResizing) return;

    const handleMouseMove = (e: MouseEvent) => {
      // Panel is at bottom of viewport, height = window.innerHeight - e.clientY
      const newHeight = window.innerHeight - e.clientY;
      const clamped = Math.max(MIN_LOG_HEIGHT, Math.min(newHeight, MAX_LOG_HEIGHT));
      setPanelHeight(clamped);
      if (clamped > 240) {
        setIsExpanded(true);
      } else if (clamped <= 180) {
        setIsExpanded(false);
      }
    };

    const handleMouseUp = () => {
      setIsResizing(false);
      setPanelHeight((current) => {
        try {
          localStorage.setItem('ai_mobile_log_panel_height', String(current));
        } catch {}
        return current;
      });
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizing]);

  const toggleExpand = () => {
    const nextState = !isExpanded;
    setIsExpanded(nextState);
    const targetHeight = nextState ? EXPANDED_LOG_HEIGHT : DEFAULT_LOG_HEIGHT;
    setPanelHeight(targetHeight);
    try {
      localStorage.setItem('ai_mobile_log_panel_height', String(targetHeight));
    } catch {}
  };

  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [logs]);

  const getLogIcon = (type: string, action?: string) => {
    switch (action) {
      case 'TAP':
        return <Target size={13} className="text-[#66fcf1]" />;
      case 'SWIPE':
        return <ArrowRight size={13} className="text-[#66fcf1]" />;
      case 'SCREENSHOT':
        return <Camera size={13} className="text-[#4ade80]" />;
      case 'RECORD_START':
      case 'RECORD_STOP':
      case 'RECORD_SAVED':
        return <Video size={13} className="text-[#fbbf24]" />;
      default:
        break;
    }

    switch (type) {
      case 'success':
        return <CheckCircle size={13} className="text-[#4ade80]" />;
      case 'warning':
        return <AlertTriangle size={13} className="text-[#fbbf24]" />;
      case 'error':
        return <XCircle size={13} className="text-[#f87171]" />;
      default:
        return <Info size={13} className="text-[#8a95a5]" />;
    }
  };

  const getLogTextColor = (type: string) => {
    switch (type) {
      case 'success':
        return 'text-[#4ade80]';
      case 'warning':
        return 'text-[#fbbf24]';
      case 'error':
        return 'text-[#f87171] font-semibold';
      default:
        return 'text-[#c5c6c7]';
    }
  };

  return (
    <div
      style={{ height: `${panelHeight}px` }}
      className={`border-t border-[#303c4a] bg-[#0b0c10] flex flex-col shrink-0 relative ${
        isResizing ? 'select-none pointer-events-auto' : 'transition-[height] duration-150'
      }`}
    >
      {/* Vertical Drag Handle (Drag up/down to resize Log Panel, Double click to reset) */}
      <div
        onMouseDown={handleMouseDown}
        onDoubleClick={handleResetHeight}
        title="Log panelini yeniden boyutlandırmak için yukarı/aşağı sürükleyin (Varsayılana dönmek için çift tıklayın)"
        className={`group relative h-2 bg-[#0b0c10] border-b border-[#1f2833] cursor-row-resize flex items-center justify-center transition-colors shrink-0 z-10 ${
          isResizing ? 'bg-[#66fcf1]/30 border-[#66fcf1]' : 'hover:bg-[#1f2833] hover:border-[#66fcf1]/50'
        }`}
      >
        <div className="flex items-center gap-1 px-3 py-0.5 rounded bg-[#161a22] border border-[#303c4a] group-hover:border-[#66fcf1]/40 shadow-sm pointer-events-none">
          <GripHorizontal size={11} className={`transition-colors ${isResizing ? 'text-[#66fcf1]' : 'text-gray-500 group-hover:text-[#66fcf1]'}`} />
          <span className="text-[9px] font-mono text-gray-500 group-hover:text-gray-300">LOG AYIRICI</span>
        </div>
      </div>

      {/* Log Header Bar */}
      <div className="px-5 py-2 flex items-center justify-between border-b border-[#1f2833] bg-[#161a22] shrink-0 select-none">
        <div className="flex items-center gap-2">
          <Terminal size={14} className="text-[#66fcf1]" />
          <span className="text-xs text-white font-bold uppercase tracking-wider">
            Cihaz & Yürütme Logları
          </span>
          <span className="text-[10px] text-[#8a95a5] font-mono bg-[#1f2833] px-2 py-0.5 rounded border border-[#303c4a]">
            {logs.length} olay
          </span>
        </div>

        <div className="flex items-center gap-4">
          <label className="text-xs text-[#8a95a5] flex items-center gap-2 cursor-pointer hover:text-white transition-colors">
            <span>Geliştirici Modu</span>
            <input
              type="checkbox"
              checked={engineerMode}
              onChange={onToggleEngineerMode}
              className="rounded border-gray-600 bg-gray-800 text-[#66fcf1] focus:ring-0 focus:ring-offset-0 cursor-pointer"
            />
          </label>

          <button
            onClick={onClearLogs}
            title="Logları Temizle"
            className="text-[#8a95a5] hover:text-white p-1 rounded hover:bg-[#1f2833] transition-colors"
          >
            <Trash2 size={13} />
          </button>

          <button
            onClick={toggleExpand}
            title={isExpanded ? 'Küçült (160px)' : 'Genişlet (320px)'}
            className="text-[#8a95a5] hover:text-white p-1 rounded hover:bg-[#1f2833] transition-colors"
          >
            {isExpanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        </div>
      </div>

      {/* Log Terminal List */}
      <div
        ref={containerRef}
        className="flex-1 overflow-y-auto p-4 font-mono text-xs space-y-1.5 scroll-smooth select-text bg-[#07080a]"
      >
        {logs.length === 0 ? (
          <div className="text-gray-600 text-xs italic font-sans py-2">
            Henüz bir aksiyon veya cihaz olayı kaydedilmedi.
          </div>
        ) : (
          logs.map((log) => (
            <div key={log.id} className="flex gap-3 items-start leading-relaxed hover:bg-white/5 px-1 py-0.5 rounded">
              <span className="text-gray-600 shrink-0 select-none">[{log.time}]</span>
              <span className="mt-[2px] opacity-90 shrink-0">{getLogIcon(log.type, log.action)}</span>
              {engineerMode && log.action && (
                <span className="text-[10px] text-[#66fcf1] bg-[#66fcf1]/10 px-1.5 py-0.2 rounded border border-[#66fcf1]/20 font-bold">
                  {log.action}
                </span>
              )}
              <span className={`break-all ${getLogTextColor(log.type)}`}>{log.msg}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
