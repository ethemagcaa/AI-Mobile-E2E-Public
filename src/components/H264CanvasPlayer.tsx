import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Loader2 } from 'lucide-react';
// @ts-ignore
import JMuxer from 'jmuxer';

interface H264CanvasPlayerProps {
  wsUrl: string;
  width: number;
  height: number;
  onFpsUpdate: (fps: number) => void;
  onStatusChange: (status: 'CONNECTING' | 'LIVE' | 'RECONNECTING' | 'ERROR' | 'FALLBACK') => void;
  onDiagnosticLog?: (msg: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void;
  className?: string;
}

export const H264CanvasPlayer: React.FC<H264CanvasPlayerProps> = ({
  wsUrl,
  onFpsUpdate,
  onStatusChange,
  onDiagnosticLog,
  className = '',
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [hasReceivedFirstFrame, setHasReceivedFirstFrame] = useState(false);

  const fpsCountRef = useRef<number>(0);
  const fpsTimerRef = useRef<NodeJS.Timeout | null>(null);
  const startupTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const jmuxerRef = useRef<any>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const totalBytesRef = useRef<number>(0);

  const logDiag = useCallback(
    (msg: string, type: 'info' | 'success' | 'warning' | 'error' = 'info', action?: string) => {
      if (onDiagnosticLog) {
        onDiagnosticLog(msg, type, action);
      }
    },
    [onDiagnosticLog]
  );

  // FPS Timer Loop
  useEffect(() => {
    fpsTimerRef.current = setInterval(() => {
      const currentFps = fpsCountRef.current;
      onFpsUpdate(currentFps);
      fpsCountRef.current = 0;
    }, 1000);

    return () => {
      if (fpsTimerRef.current) clearInterval(fpsTimerRef.current);
    };
  }, [onFpsUpdate]);

  // Video Frame Render Callback
  const handleFrameRendered = useCallback(() => {
    fpsCountRef.current += 1;
    setHasReceivedFirstFrame((prev) => {
      if (!prev) {
        if (startupTimeoutRef.current) {
          clearTimeout(startupTimeoutRef.current);
          startupTimeoutRef.current = null;
        }
        logDiag('FIRST_FRAME_RENDERED (Scrcpy MSE Low-Latency Video)', 'success', 'FIRST_FRAME');
        onStatusChange('LIVE');
        return true;
      }
      return true;
    });
  }, [logDiag, onStatusChange]);

  // RequestVideoFrameCallback Loop
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let isCancelled = false;

    const onFrame = () => {
      if (isCancelled) return;
      handleFrameRendered();
      const v = videoRef.current as any;
      if (v && v.requestVideoFrameCallback) {
        v.requestVideoFrameCallback(onFrame);
      }
    };

    const onTimeUpdate = () => {
      if (!isCancelled) handleFrameRendered();
    };

    const v = video as any;
    if (v.requestVideoFrameCallback) {
      v.requestVideoFrameCallback(onFrame);
    } else {
      video.addEventListener('timeupdate', onTimeUpdate);
    }

    return () => {
      isCancelled = true;
      if (video) {
        video.removeEventListener('timeupdate', onTimeUpdate);
      }
    };
  }, [handleFrameRendered]);

  // WebSocket & JMuxer Pipeline
  useEffect(() => {
    if (!wsUrl || !videoRef.current) return;

    let isCancelled = false;
    onStatusChange('CONNECTING');
    totalBytesRef.current = 0;
    setHasReceivedFirstFrame(false);

    logDiag(`STREAM_INIT connecting to ${wsUrl}`, 'info', 'STREAM_INIT');

    // Initialize JMuxer with MSE
    try {
      jmuxerRef.current = new JMuxer({
        node: videoRef.current,
        mode: 'video',
        flushingTime: 0, // Zero latency real-time
        fps: 30,
        debug: false,
        onError: (data: any) => {
          logDiag(`JMuxer decode uyarısı: ${JSON.stringify(data)}`, 'warning', 'DECODER_WARN');
        },
      });
      logDiag('DECODER_INITIALIZED (Hardware Accelerated MSE Video Pipeline)', 'info', 'DECODER_INIT');
    } catch (err: any) {
      logDiag(`JMuxer başlatılamadı: ${err?.message || err}`, 'error', 'DECODER_ERROR');
      onStatusChange('FALLBACK');
      return;
    }

    // 5-Second Startup Timeout
    startupTimeoutRef.current = setTimeout(() => {
      if (!isCancelled && !hasReceivedFirstFrame) {
        logDiag('H.264 video karesi 5 saniye içinde alınamadı. Otomatik Fallback (Screencap) moduna geçildi.', 'warning', 'STREAM_TIMEOUT');
        onStatusChange('FALLBACK');
      }
    }, 5000);

    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;

    let firstChunkReceived = false;

    ws.onopen = () => {
      if (isCancelled) return;
      logDiag('STREAM_PROCESS_CONNECTED (scrcpy video socket açık)', 'success', 'WS_OPEN');
    };

    ws.onmessage = (event) => {
      if (isCancelled) return;
      if (event.data instanceof ArrayBuffer) {
        const bytes = new Uint8Array(event.data);
        totalBytesRef.current += bytes.length;

        if (!firstChunkReceived) {
          firstChunkReceived = true;
          logDiag(`STREAM_BYTES_RECEIVED first_chunk=${bytes.length} bytes (Scrcpy H.264 NAL)`, 'info', 'FIRST_BYTES');
        }

        if (jmuxerRef.current) {
          try {
            jmuxerRef.current.feed({
              video: bytes,
            });
            // Also trigger frame rendered if requestVideoFrameCallback is delayed
            handleFrameRendered();
          } catch (_) {}
        }
      }
    };

    ws.onerror = (err) => {
      logDiag(`WebSocket hata: ${err}`, 'error', 'WS_ERROR');
      if (!isCancelled) {
        onStatusChange('RECONNECTING');
      }
    };

    ws.onclose = () => {
      if (!isCancelled && !hasReceivedFirstFrame) {
        onStatusChange('FALLBACK');
      }
    };

    return () => {
      isCancelled = true;
      if (startupTimeoutRef.current) {
        clearTimeout(startupTimeoutRef.current);
        startupTimeoutRef.current = null;
      }
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
      if (jmuxerRef.current) {
        try {
          jmuxerRef.current.destroy();
        } catch (_) {}
        jmuxerRef.current = null;
      }
    };
  }, [wsUrl, logDiag, onStatusChange, handleFrameRendered, hasReceivedFirstFrame]);

  return (
    <div className={`relative w-full h-full flex items-center justify-center overflow-hidden ${className}`}>
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        className="w-full h-full object-contain pointer-events-none select-none bg-black"
      />

      {!hasReceivedFirstFrame && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/80 text-[#66fcf1] gap-2 z-20 animate-fade-in pointer-events-none">
          <Loader2 size={24} className="animate-spin" />
          <span className="text-[11px] font-mono tracking-wider">Scrcpy H.264 Akışı Başlatılıyor...</span>
          <span className="text-[9px] font-mono text-[#8a95a5]">MSE Donanım Kod Çözücü Hazırlanıyor</span>
        </div>
      )}
    </div>
  );
};
