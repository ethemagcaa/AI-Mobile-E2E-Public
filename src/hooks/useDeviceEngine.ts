import { useState, useEffect, useRef, useCallback } from 'react';
import {
  AdbStatus,
  Device,
  DeviceLogItem,
  StreamInfo,
  StreamState,
} from '../types/device';
import { DeviceService } from '../services/deviceService';
import { ScreenModel, UIElement, ElementMatchResult } from '../types/inspector';
import { InspectorService } from '../services/inspectorService';
import { Action, ActionResult } from '../types/action';
import { ActionService } from '../services/actionService';
import { EmulatorService } from '../services/emulatorService';

export function useDeviceEngine() {
  const [adbStatus, setAdbStatus] = useState<AdbStatus>({ available: false });
  const [devices, setDevices] = useState<Device[]>([]);
  const [selectedDevice, setSelectedDevice] = useState<Device | null>(null);
  const [isLoadingDevices, setIsLoadingDevices] = useState<boolean>(false);

  // Live Stream State
  const [streamInfo, setStreamInfo] = useState<StreamInfo | null>(null);
  const [streamStatus, setStreamStatus] = useState<StreamState>('STOPPED');
  const [measuredFps, setMeasuredFps] = useState<number>(0);

  // Fallback Screencap State
  const [screenImage, setScreenImage] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState<boolean>(false);

  // Screen Intelligence / Inspector State
  const [screenModel, setScreenModel] = useState<ScreenModel | null>(null);
  const [isInspecting, setIsInspecting] = useState<boolean>(false);
  const [selectedElement, setSelectedElement] = useState<UIElement | null>(null);
  const [hoveredElement, setHoveredElement] = useState<UIElement | null>(null);
  const [showOverlay, setShowOverlay] = useState<boolean>(true);
  const [searchResult, setSearchResult] = useState<ElementMatchResult | null>(null);

  // ActionEngine (V0.2.1) State
  const [lastActionResult, setLastActionResult] = useState<ActionResult | null>(null);
  const [actionHistory, setActionHistory] = useState<ActionResult[]>([]);
  const [isExecutingAction, setIsExecutingAction] = useState<boolean>(false);

  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordingSeconds, setRecordingSeconds] = useState<number>(0);
  const [lastScreenshotPath, setLastScreenshotPath] = useState<string | null>(null);
  const [lastVideoPath, setLastVideoPath] = useState<string | null>(null);
  const [evidenceDir, setEvidenceDir] = useState<string>('');
  const [logs, setLogs] = useState<DeviceLogItem[]>([]);
  const [isPerformingAction, setIsPerformingAction] = useState<boolean>(false);

  const selectedDeviceRef = useRef<Device | null>(null);
  selectedDeviceRef.current = selectedDevice;

  const streamStatusRef = useRef<StreamState>(streamStatus);
  streamStatusRef.current = streamStatus;

  const isCapturingRef = useRef<boolean>(false);
  const recordingTimerRef = useRef<NodeJS.Timeout | null>(null);

  const addLog = useCallback(
    (msg: string, type: 'info' | 'success' | 'warning' | 'error' = 'info', action?: string) => {
      const now = new Date();
      const time = now.toLocaleTimeString('tr-TR', { hour12: false });
      const item: DeviceLogItem = {
        id: `${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        time,
        msg,
        type,
        action,
        deviceId: selectedDeviceRef.current?.id,
      };
      setLogs((prev) => [...prev.slice(-300), item]);
    },
    []
  );

  // Start H.264 Stream on Selected Device with Boot-Aware Readiness
  const startStreamForDevice = useCallback(
    async (device: Device) => {
      try {
        setStreamStatus('CONNECTING');

        // Check if emulator is still booting up
        const isEmulator = device.connectionType === 'EMULATOR' || device.id.startsWith('emulator-');
        if (isEmulator) {
          try {
            const boot = await EmulatorService.getBootStatus(device.id);
            if (!boot.isBootCompleted || boot.state === 'booting') {
              addLog(`Emülatör boot sürecinde (${boot.state}). Tam açılış bekleniyor...`, 'info', 'STREAM_BOOT_WAIT');
              // Wait for emulator to complete boot up (up to 12s)
              for (let i = 0; i < 6; i++) {
                await new Promise((r) => setTimeout(r, 2000));
                const check = await EmulatorService.getBootStatus(device.id).catch(() => null);
                if (check && check.isBootCompleted) {
                  addLog('Emülatör açılışı tamamlandı, H.264 yayını başlatılıyor.', 'success', 'STREAM_BOOTED');
                  break;
                }
              }
            }
          } catch {
            // Non-critical, proceed with direct stream attempt
          }
        }

        // Target high-quality 720p aspect ratio or native
        const targetWidth = Math.min(device.screenWidth || 720, 1080);
        const targetHeight = Math.min(device.screenHeight || 1600, 2400);

        let info: StreamInfo | null = null;
        let lastErr: any = null;

        // Try starting stream up to 2 attempts with backoff
        for (let attempt = 1; attempt <= 2; attempt++) {
          try {
            info = await DeviceService.startDeviceStream(device.id, targetWidth, targetHeight, 6_000_000);
            if (info) break;
          } catch (e) {
            lastErr = e;
            if (attempt < 2) {
              await new Promise((r) => setTimeout(r, 1000));
            }
          }
        }

        if (info) {
          setStreamInfo(info);
          setStreamStatus('LIVE');
          addLog(`H.264 yayın akışı başlatıldı (ws://127.0.0.1:${info.wsPort})`, 'success', 'STREAM_START');
        } else {
          throw lastErr || new Error('Stream başlatılamadı');
        }
      } catch (err: any) {
        console.warn('Stream başlatma hatası, fallback moduna geçiliyor:', err);
        setStreamStatus('FALLBACK');
        addLog(`H.264 stream başlatılamadı, Fallback moduna geçildi: ${err?.message || err}`, 'warning', 'STREAM_FALLBACK');
      }
    },
    [addLog]
  );

  // Initialize ADB & Devices
  const checkAdbAndDevices = useCallback(async () => {
    setIsLoadingDevices(true);
    try {
      const status = await DeviceService.checkAdb();
      setAdbStatus(status);

      if (status.available) {
        addLog(`ADB tespit edildi: ${status.version || 'Hazır'}`, 'info', 'ADB_INIT');
        const list = await DeviceService.listDevices();
        setDevices(list);

        if (list.length > 0) {
          addLog(`${list.length} cihaz bulundu.`, 'success', 'DEVICE_SCAN');
          if (!selectedDeviceRef.current) {
            const first = list[0];
            setSelectedDevice(first);
            addLog(`Cihaz seçildi: ${first.name} (${first.id})`, 'info', 'DEVICE_SELECT');
            startStreamForDevice(first);
          } else {
            const updated = list.find((d) => d.id === selectedDeviceRef.current?.id);
            if (updated) {
              setSelectedDevice(updated);
            } else {
              setSelectedDevice(list[0]);
              startStreamForDevice(list[0]);
            }
          }
        } else {
          addLog('Bağlı Android cihaz bulunamadı. Lütfen USB veya Emülatör bağlayın.', 'warning', 'DEVICE_SCAN');
        }

        const evDir = await DeviceService.getEvidenceDirectory().catch(() => '');
        setEvidenceDir(evDir);
      } else {
        addLog(`ADB bulunamadı: ${status.errorMessage || 'Platform Tools yolunu kontrol edin'}`, 'error', 'ADB_ERROR');
      }
    } catch (err: any) {
      addLog(`Cihaz tarama hatası: ${err?.message || err}`, 'error', 'SCAN_ERROR');
    } finally {
      setIsLoadingDevices(false);
    }
  }, [addLog, startStreamForDevice]);

  // Initial check on mount
  useEffect(() => {
    checkAdbAndDevices();
    const interval = setInterval(() => {
      DeviceService.listDevices()
        .then((list) => {
          setDevices(list);
          if (selectedDeviceRef.current) {
            const stillThere = list.find((d) => d.id === selectedDeviceRef.current?.id);
            if (!stillThere && list.length > 0) {
              setSelectedDevice(list[0]);
              startStreamForDevice(list[0]);
            }
          } else if (list.length > 0) {
            setSelectedDevice(list[0]);
            startStreamForDevice(list[0]);
          }
        })
        .catch(() => {});
    }, 4000);

    return () => clearInterval(interval);
  }, [checkAdbAndDevices, startStreamForDevice]);

  // Handle device selection
  const selectDevice = useCallback(
    (device: Device) => {
      if (selectedDeviceRef.current?.id) {
        DeviceService.stopDeviceStream(selectedDeviceRef.current.id).catch(() => {});
      }
      setSelectedDevice(device);
      setScreenImage(null);
      setMeasuredFps(0);
      addLog(`Cihaz değiştirildi: ${device.name} (${device.id})`, 'info', 'DEVICE_CHANGE');
      startStreamForDevice(device);
    },
    [addLog, startStreamForDevice]
  );

  // Fallback Polling Loop: Runs ONLY when streamStatus is FALLBACK
  useEffect(() => {
    let isActive = true;
    let timeoutId: NodeJS.Timeout | null = null;
    let fallbackFrameCount = 0;

    const pollScreen = async () => {
      if (!isActive) return;

      const device = selectedDeviceRef.current;
      const isFallback = streamStatusRef.current === 'FALLBACK';

      // If H.264 stream is active or no device, DO NOT run screencap
      if (!device || device.status !== 'CONNECTED' || !isFallback || isCapturingRef.current) {
        timeoutId = setTimeout(pollScreen, 1000);
        return;
      }

      // Check if we should attempt recovery back to H.264 stream (every 25 fallback frames)
      fallbackFrameCount++;
      if (fallbackFrameCount % 25 === 0 && device) {
        const isEmulator = device.connectionType === 'EMULATOR' || device.id.startsWith('emulator-');
        if (isEmulator) {
          const boot = await EmulatorService.getBootStatus(device.id).catch(() => null);
          if (boot?.isBootCompleted) {
            addLog('Emülatör hazır duruma geldi. H.264 stream bağlantısı yeniden deneniyor...', 'info', 'STREAM_UPGRADE');
            startStreamForDevice(device);
            timeoutId = setTimeout(pollScreen, 2000);
            return;
          }
        }
      }

      isCapturingRef.current = true;
      setIsCapturing(true);

      try {
        const result = await DeviceService.captureScreen(device.id);
        if (isActive && result.imageBase64) {
          setScreenImage(result.imageBase64);
          if (
            result.width > 0 &&
            result.height > 0 &&
            (result.width !== device.screenWidth || result.height !== device.screenHeight)
          ) {
            setSelectedDevice((prev) =>
              prev ? { ...prev, screenWidth: result.width, screenHeight: result.height } : null
            );
          }
        }
      } catch (err: any) {
        // Safe suppression
      } finally {
        isCapturingRef.current = false;
        setIsCapturing(false);
        if (isActive) {
          timeoutId = setTimeout(pollScreen, 250);
        }
      }
    };

    pollScreen();

    return () => {
      isActive = false;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [selectedDevice?.id]);

  // Tap Action
  const tap = useCallback(
    async (x: number, y: number) => {
      const device = selectedDeviceRef.current;
      if (!device) {
        addLog('Dokunma hatası: Seçili cihaz yok', 'error', 'TAP');
        return;
      }

      try {
        setIsPerformingAction(true);
        await DeviceService.tap(device.id, x, y);
        addLog(`Tap → x:${Math.round(x)} y:${Math.round(y)}`, 'info', 'TAP');
      } catch (err: any) {
        addLog(`Tap başarısız: ${err?.message || err}`, 'error', 'TAP');
      } finally {
        setIsPerformingAction(false);
      }
    },
    [addLog]
  );

  // Swipe Action
  const swipe = useCallback(
    async (x1: number, y1: number, x2: number, y2: number, durationMs: number = 250) => {
      const device = selectedDeviceRef.current;
      if (!device) {
        addLog('Kaydırma hatası: Seçili cihaz yok', 'error', 'SWIPE');
        return;
      }

      try {
        setIsPerformingAction(true);
        const res = await DeviceService.swipe(device.id, x1, y1, x2, y2, durationMs);
        addLog(res.message, 'info', 'SWIPE');
      } catch (err: any) {
        addLog(`Swipe başarısız: ${err?.message || err}`, 'error', 'SWIPE');
      } finally {
        setIsPerformingAction(false);
      }
    },
    [addLog]
  );

  // Directional Swipe Helpers
  const swipeDirection = useCallback(
    async (direction: 'UP' | 'DOWN' | 'LEFT' | 'RIGHT') => {
      const device = selectedDeviceRef.current;
      if (!device) return;

      const w = device.screenWidth || 1080;
      const h = device.screenHeight || 2400;
      const midX = w / 2;
      const midY = h / 2;

      let x1 = midX,
        y1 = midY,
        x2 = midX,
        y2 = midY;

      switch (direction) {
        case 'UP':
          y1 = h * 0.75;
          y2 = h * 0.25;
          break;
        case 'DOWN':
          y1 = h * 0.25;
          y2 = h * 0.75;
          break;
        case 'LEFT':
          x1 = w * 0.8;
          x2 = w * 0.2;
          break;
        case 'RIGHT':
          x1 = w * 0.2;
          x2 = w * 0.8;
          break;
      }

      await swipe(x1, y1, x2, y2, 300);
    },
    [swipe]
  );

  // Input Text
  const inputText = useCallback(
    async (text: string) => {
      const device = selectedDeviceRef.current;
      if (!device) return;
      if (!text.trim()) return;

      try {
        setIsPerformingAction(true);
        const res = await DeviceService.inputText(device.id, text);
        addLog(res.message, 'info', 'INPUT');
      } catch (err: any) {
        addLog(`Metin girişi başarısız: ${err?.message || err}`, 'error', 'INPUT');
      } finally {
        setIsPerformingAction(false);
      }
    },
    [addLog]
  );

  // Back Key
  const back = useCallback(async () => {
    const device = selectedDeviceRef.current;
    if (!device) return;

    try {
      await DeviceService.back(device.id);
      addLog('Navigasyon: BACK', 'info', 'BACK');
    } catch (err: any) {
      addLog(`Back tuşu başarısız: ${err?.message || err}`, 'error', 'BACK');
    }
  }, [addLog]);

  // Home Key
  const home = useCallback(async () => {
    const device = selectedDeviceRef.current;
    if (!device) return;

    try {
      await DeviceService.home(device.id);
      addLog('Navigasyon: HOME', 'info', 'HOME');
    } catch (err: any) {
      addLog(`Home tuşu başarısız: ${err?.message || err}`, 'error', 'HOME');
    }
  }, [addLog]);

  // Take Full Quality Evidence Screenshot
  const takeScreenshot = useCallback(async () => {
    const device = selectedDeviceRef.current;
    if (!device) return;

    try {
      addLog('Yüksek kaliteli kanıt ekran görüntüsü alınıyor...', 'info', 'SCREENSHOT');
      const res = await DeviceService.saveScreenshot(device.id);
      if (res.evidencePath) {
        setLastScreenshotPath(res.evidencePath);
        addLog(`📸 ${res.message}`, 'success', 'SCREENSHOT');
      }
    } catch (err: any) {
      addLog(`Ekran görüntüsü alma başarısız: ${err?.message || err}`, 'error', 'SCREENSHOT');
    }
  }, [addLog]);

  // Screen Recording Toggle
  const toggleRecording = useCallback(async () => {
    const device = selectedDeviceRef.current;
    if (!device) return;

    if (!isRecording) {
      try {
        await DeviceService.startRecording(device.id);
        setIsRecording(true);
        setRecordingSeconds(0);
        addLog('● Ekran kaydı başlatıldı (maks 3 dk)', 'warning', 'RECORD_START');

        recordingTimerRef.current = setInterval(() => {
          setRecordingSeconds((prev) => prev + 1);
        }, 1000);
      } catch (err: any) {
        addLog(`Ekran kaydı başlatılamadı: ${err?.message || err}`, 'error', 'RECORD_ERROR');
      }
    } else {
      try {
        if (recordingTimerRef.current) {
          clearInterval(recordingTimerRef.current);
          recordingTimerRef.current = null;
        }
        setIsRecording(false);
        addLog('Ekran kaydı durduruluyor ve kaydediliyor...', 'info', 'RECORD_STOP');

        const res = await DeviceService.stopRecording(device.id);
        if (res.evidencePath) {
          setLastVideoPath(res.evidencePath);
          addLog(`📹 ${res.message}`, 'success', 'RECORD_SAVED');
        }
      } catch (err: any) {
        addLog(`Ekran kaydı durdurma hatası: ${err?.message || err}`, 'error', 'RECORD_ERROR');
      }
    }
  }, [isRecording, addLog]);

  // Screen Intelligence: Inspect current screen UI hierarchy
  const inspectScreen = useCallback(async (): Promise<ScreenModel | null> => {
    const device = selectedDeviceRef.current;
    if (!device) {
      addLog('Ekran inceleme hatası: Seçili cihaz yok', 'error', 'INSPECT');
      return null;
    }

    try {
      setIsInspecting(true);
      addLog(`Ekran UI hiyerarşisi taranıyor (UIAutomator XML Dump)...`, 'info', 'INSPECT_START');
      const model = await InspectorService.inspectScreen(device.id);

      // Screen change detection compared to previous screen
      setScreenModel((prev) => {
        if (prev) {
          const isSamePackage = prev.packageName === model.packageName;
          const isSameCount = prev.elementCount === model.elementCount;
          if (isSamePackage && isSameCount) {
            addLog(`Ekran Durumu: SCREEN_UNCHANGED (${model.elementCount} öğe, ${model.packageName})`, 'info', 'SCREEN_UNCHANGED');
          } else {
            addLog(`Ekran Durumu: SCREEN_CHANGED (Yeni paket: ${model.packageName || 'Bilinmiyor'}, ${model.elementCount} öğe)`, 'success', 'SCREEN_CHANGED');
          }
        } else {
          addLog(`Ekran Haritası Çıkarıldı: ${model.elementCount} öğe (${model.clickableElementCount} tıklanabilir)`, 'success', 'INSPECT_SUCCESS');
        }
        return model;
      });

      return model;
    } catch (err: any) {
      addLog(`Ekran inceleme başarısız: ${err?.message || err}`, 'error', 'INSPECT_ERROR');
      return null;
    } finally {
      setIsInspecting(false);
    }
  }, [addLog]);

  // Screen Intelligence: Find element deterministically
  const findElement = useCallback(
    async (query: string): Promise<ElementMatchResult | null> => {
      const device = selectedDeviceRef.current;
      if (!device) {
        addLog('Öğe arama hatası: Seçili cihaz yok', 'error', 'FIND_ELEMENT');
        return null;
      }
      if (!query.trim()) return null;

      try {
        addLog(`Öğe aranıyor: "${query}"...`, 'info', 'FIND_ELEMENT');
        const result = await InspectorService.findElement(device.id, query);
        if (result) {
          setSearchResult(result);
          setSelectedElement(result.element);
          addLog(
            `Öğe Bulundu: "${result.element.text || result.element.resourceId}" (%${result.confidenceScore} Güven - ${result.matchReason})`,
            'success',
            'FIND_MATCH'
          );
        } else {
          setSearchResult(null);
          addLog(`"${query}" ile eşleşen öğe bulunamadı.`, 'warning', 'FIND_NONE');
        }
        return result;
      } catch (err: any) {
        addLog(`Öğe arama hatası: ${err?.message || err}`, 'error', 'FIND_ERROR');
        return null;
      }
    },
    [addLog]
  );

  // Screen Intelligence: Tap specific UI Element
  const tapElement = useCallback(
    async (element: UIElement) => {
      const device = selectedDeviceRef.current;
      if (!device) return;

      const label = element.text || element.contentDescription || element.resourceId || element.role;
      addLog(`Öğeye Dokunuluyor: ${label} @ (${element.centerX}, ${element.centerY})`, 'info', 'TAP_ELEMENT');
      await tap(element.centerX, element.centerY);
    },
    [addLog, tap]
  );

  const openEvidenceFolder = useCallback(async () => {
    try {
      await DeviceService.openEvidenceFolder();
      addLog('Kanıt klasörü açıldı.', 'info', 'SYSTEM');
    } catch (err: any) {
      addLog(`Klasör açılamadı: ${err?.message || err}`, 'error', 'SYSTEM');
    }
  }, [addLog]);

  const clearLogs = useCallback(() => {
    setLogs([]);
  }, []);

  const handleFpsUpdate = useCallback((newFps: number) => {
    setMeasuredFps(newFps);
  }, []);

  const handleStatusChange = useCallback(
    (status: StreamState) => {
      setStreamStatus(status);
      if (status === 'FALLBACK') {
        addLog('Stream kesildi veya desteklenmiyor, Screencap Fallback moduna geçildi.', 'warning', 'FALLBACK');
      }
    },
    [addLog]
  );

  // ActionEngine (V0.2.1): Execute Structured Action
  const executeAction = useCallback(
    async (action: Action): Promise<ActionResult | null> => {
      const device = selectedDeviceRef.current;
      if (!device) {
        addLog('Eylem hatası: Seçili cihaz yok', 'error', 'ACTION_ENGINE');
        return null;
      }

      try {
        setIsExecutingAction(true);
        addLog(
          `[ACTION_ENGINE] Yürütülüyor: ${action.type} ${action.target ? `"${action.target}"` : ''}`,
          'info',
          'ACTION_START'
        );

        const result = await ActionService.executeAction(device.id, action);
        setLastActionResult(result);
        setActionHistory((prev) => [result, ...prev.slice(0, 99)]);

        if (result.status === 'PASS') {
          addLog(
            `[ACTION_ENGINE] Eylem Başarılı (PASS): ${action.type} (${result.durationMs}ms)`,
            'success',
            'ACTION_PASS'
          );
        } else if (result.status === 'BLOCKED') {
          addLog(
            `[ACTION_ENGINE] Eylem Engellendi (BLOCKED): ${result.message}`,
            'warning',
            'ACTION_BLOCKED'
          );
        } else {
          addLog(
            `[ACTION_ENGINE] Eylem Başarısız (FAIL): ${result.errorCode || ''} - ${result.message}`,
            'error',
            'ACTION_FAIL'
          );
        }

        return result;
      } catch (err: any) {
        addLog(`[ACTION_ENGINE] Sistem hatası: ${err?.message || err}`, 'error', 'ACTION_ERROR');
        return null;
      } finally {
        setIsExecutingAction(false);
      }
    },
    [addLog]
  );

  // ActionEngine: Parse Turkish Command and Execute
  const parseAndExecuteTurkish = useCallback(
    async (command: string): Promise<ActionResult | null> => {
      try {
        addLog(`[PARSER] Komut ayrıştırılıyor: "${command}"`, 'info', 'PARSER');
        const parsedAction = await ActionService.parseTurkishCommand(command);
        addLog(`[PARSER] Ayrıştırıldı: ${parsedAction.type} ${parsedAction.target ? `"${parsedAction.target}"` : ''}`, 'success', 'PARSER');
        return await executeAction(parsedAction);
      } catch (err: any) {
        addLog(`[PARSER] Ayrıştırma başarısız: ${err?.message || err}`, 'error', 'PARSER_ERROR');
        return null;
      }
    },
    [addLog, executeAction]
  );

  const clearActionHistory = useCallback(async () => {
    try {
      await ActionService.clearActionHistory();
      setActionHistory([]);
      setLastActionResult(null);
      addLog('Eylem geçmişi temizlendi.', 'info', 'ACTION_HISTORY');
    } catch (err: any) {
      addLog(`Geçmiş temizleme hatası: ${err?.message || err}`, 'error', 'ACTION_HISTORY');
    }
  }, [addLog]);

  return {
    adbStatus,
    devices,
    selectedDevice,
    isLoadingDevices,
    streamInfo,
    streamStatus,
    measuredFps,
    screenImage,
    isCapturing,
    screenModel,
    isInspecting,
    selectedElement,
    hoveredElement,
    showOverlay,
    searchResult,
    lastActionResult,
    actionHistory,
    isExecutingAction,
    isRecording,
    recordingSeconds,
    lastScreenshotPath,
    lastVideoPath,
    evidenceDir,
    logs,
    isPerformingAction,
    refreshDevices: checkAdbAndDevices,
    selectDevice,
    tap,
    swipe,
    swipeDirection,
    inputText,
    back,
    home,
    takeScreenshot,
    toggleRecording,
    openEvidenceFolder,
    clearLogs,
    addLog,
    handleFpsUpdate,
    handleStatusChange,
    inspectScreen,
    findElement,
    tapElement,
    setShowOverlay,
    setSelectedElement,
    setHoveredElement,
    executeAction,
    parseAndExecuteTurkish,
    clearActionHistory,
  };
}
