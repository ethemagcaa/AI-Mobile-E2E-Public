import { invoke } from '@tauri-apps/api/core';
import { ScreenModel } from '../../types/inspector';
import { WaitStrategyConfig } from '../../types/agent';
import { normalizeTurkishText } from '../excelService';
import { telemetryService } from './telemetryService';

export interface SettleResult {
  settled: boolean;
  reason: string;
  durationMs: number;
  finalScreen: ScreenModel;
}

export class UIStabilityDetector {
  public static readonly DEFAULT_TIMEOUT_MS = 8000;
  public static readonly POLL_INTERVAL_MS = 400;

  /**
   * Compact fingerprint for screen comparison (package, element count, top texts/ids).
   * Automatically ignores auto-rotating banner/slider items to prevent false instability.
   */
  static computeFingerprint(screen: ScreenModel): string {
    const keyItems = (screen.elements || [])
      .filter((e) => {
        if (!e.visible) return false;
        const res = (e.resourceId || '').toLowerCase();
        const cls = (e.className || '').toLowerCase();
        // Ignore self-rotating banner / slider elements from layout jitter
        if (res.includes('banner') || res.includes('slider') || cls.includes('viewflipper') || cls.includes('viewpager')) {
          return false;
        }
        return true;
      })
      .slice(0, 30)
      .map((e) => `${e.text || ''}:${e.contentDescription || ''}:${e.resourceId ? e.resourceId.split('/').pop() : ''}`)
      .join('|');
    return `${screen.packageName || ''}:${screen.elementCount}:${keyItems}`;
  }

  /**
   * Ekranda aktif bir yükleme (ProgressBar, Spinner, Yükleniyor vb.) olup olmadığını tespit eder.
   */
  static hasLoadingIndicator(screen: ScreenModel): boolean {
    return screen.elements.some((e) => {
      const cls = (e.className || '').toLowerCase();
      const txt = normalizeTurkishText(`${e.text || ''} ${e.contentDescription || ''}`);
      const isProgressClass = cls.includes('progressbar') || cls.includes('progressindicator') || cls.includes('loadingview');
      const isProgressText = txt.includes('yukleniyor') || txt.includes('lutfen bekleyin') || txt.includes('hazirlaniyor');
      return (isProgressClass || isProgressText) && e.visible;
    });
  }

  static isDialogOpen(screen: ScreenModel): boolean {
    return screen.elements.some((e) => {
      const cls = (e.className || '').toLowerCase();
      const res = (e.resourceId || '').toLowerCase();
      const isExplicitDialogClass =
        cls.includes('alertdialog') ||
        cls.includes('dialog') ||
        cls.includes('popupwindow') ||
        cls.includes('bottomsheet') ||
        res.includes('parentpanel') ||
        res.includes('contentpanel') ||
        res.includes('dialog_root') ||
        res.includes('alerttitle');
      return isExplicitDialogClass && e.visible;
    });
  }

  /**
   * Smart Wait / UI Stabilization Engine:
   * Her aksiyon sonrası UI stabil olana veya beklenen koşul sağlanana kadar akıllı bekleme yapar.
   */
  static async waitForSettle(
    deviceId: string,
    config?: WaitStrategyConfig,
    onProgress?: (msg: string) => void,
    abortSignal?: AbortSignal
  ): Promise<SettleResult> {
    const startTime = Date.now();
    const timeoutMs = config?.timeoutMs || this.DEFAULT_TIMEOUT_MS;
    const strategyType = config?.type || 'WAIT_FOR_UI_STABLE';
    const targetTextNorm = config?.targetText ? normalizeTurkishText(config.targetText) : '';

    // Initial settle grace period
    if (abortSignal?.aborted) {
      return {
        settled: false,
        reason: 'Bekleme kullanıcı tarafından durduruldu (ABORTED).',
        durationMs: 0,
        finalScreen: {
          deviceId,
          packageName: '',
          screenWidth: 1080,
          screenHeight: 2400,
          timestamp: Date.now(),
          elementCount: 0,
          clickableElementCount: 0,
          scrollableElementCount: 0,
          elements: [],
        },
      };
    }

    await new Promise((r) => setTimeout(r, 350));

    if (abortSignal?.aborted) {
      return {
        settled: false,
        reason: 'Bekleme kullanıcı tarafından durduruldu (ABORTED).',
        durationMs: Date.now() - startTime,
        finalScreen: {
          deviceId,
          packageName: '',
          screenWidth: 1080,
          screenHeight: 2400,
          timestamp: Date.now(),
          elementCount: 0,
          clickableElementCount: 0,
          scrollableElementCount: 0,
          elements: [],
        },
      };
    }

    let lastFingerprint = '';
    let stableObservationCount = 0;
    let currentScreen: ScreenModel;

    try {
      telemetryService.recordScreenObserved();
      currentScreen = await invoke<ScreenModel>('inspect_screen', { deviceId });
      lastFingerprint = this.computeFingerprint(currentScreen);
    } catch {
      currentScreen = {
        deviceId,
        packageName: 'Unknown',
        screenWidth: 1080,
        screenHeight: 2400,
        timestamp: Date.now(),
        elementCount: 0,
        clickableElementCount: 0,
        scrollableElementCount: 0,
        elements: [],
      };
    }

    while (Date.now() - startTime < timeoutMs) {
      if (abortSignal?.aborted) {
        return {
          settled: false,
          reason: 'Bekleme kullanıcı tarafından durduruldu (ABORTED).',
          durationMs: Date.now() - startTime,
          finalScreen: currentScreen,
        };
      }
      await new Promise((r) => setTimeout(r, this.POLL_INTERVAL_MS));

      if (abortSignal?.aborted) {
        return {
          settled: false,
          reason: 'Bekleme kullanıcı tarafından durduruldu (ABORTED).',
          durationMs: Date.now() - startTime,
          finalScreen: currentScreen,
        };
      }

      let nextScreen: ScreenModel;
      try {
        telemetryService.recordScreenObserved();
        nextScreen = await invoke<ScreenModel>('inspect_screen', { deviceId });
      } catch {
        continue;
      }

      currentScreen = nextScreen;
      const currentFingerprint = this.computeFingerprint(nextScreen);
      const isLoading = this.hasLoadingIndicator(nextScreen);

      // 1. Condition: WAIT_FOR_DIALOG
      if (strategyType === 'WAIT_FOR_DIALOG' && this.isDialogOpen(nextScreen)) {
        const durationMs = Date.now() - startTime;
        if (onProgress) onProgress(`Dialog algılandı (${(durationMs / 1000).toFixed(1)}s)`);
        return {
          settled: true,
          reason: 'Dialog / Modal pencere başarıyla açıldı.',
          durationMs,
          finalScreen: nextScreen,
        };
      }

      // 2. Condition: WAIT_FOR_TEXT
      if (strategyType === 'WAIT_FOR_TEXT' && targetTextNorm) {
        const allText = nextScreen.elements.map((e) => normalizeTurkishText(`${e.text || ''} ${e.contentDescription || ''}`)).join(' ');
        if (allText.includes(targetTextNorm)) {
          const durationMs = Date.now() - startTime;
          if (onProgress) onProgress(`Hedef metin algılandı: "${config?.targetText}" (${(durationMs / 1000).toFixed(1)}s)`);
          return {
            settled: true,
            reason: `Beklenen metin ("${config?.targetText}") ekranda tespit edildi.`,
            durationMs,
            finalScreen: nextScreen,
          };
        }
      }

      // 3. Condition: WAIT_FOR_SCREEN_CHANGE
      if (strategyType === 'WAIT_FOR_SCREEN_CHANGE' && currentFingerprint !== lastFingerprint && !isLoading) {
        const durationMs = Date.now() - startTime;
        if (onProgress) onProgress(`Ekran değişimi ve stabilizasyon tamamlandı (${(durationMs / 1000).toFixed(1)}s)`);
        return {
          settled: true,
          reason: 'Ekran değişimi gerçekleşti ve kararlı hale geldi.',
          durationMs,
          finalScreen: nextScreen,
        };
      }

      // 4. Default: WAIT_FOR_UI_STABLE (Fingerprint unchanged across 2 consecutive checks & no loading)
      if (currentFingerprint === lastFingerprint && !isLoading) {
        stableObservationCount++;
        if (stableObservationCount >= 2) {
          const durationMs = Date.now() - startTime;
          return {
            settled: true,
            reason: `Arayüz hiyerarşisi kararlı hale geldi (${nextScreen.elementCount} öğe, ${nextScreen.packageName}).`,
            durationMs,
            finalScreen: nextScreen,
          };
        }
      } else {
        stableObservationCount = 0;
        lastFingerprint = currentFingerprint;
      }
    }

    const durationMs = Date.now() - startTime;
    return {
      settled: false,
      reason: `UI stabilizasyon zaman aşımı (${(durationMs / 1000).toFixed(1)}s, UI_SETTLE_TIMEOUT).`,
      durationMs,
      finalScreen: currentScreen,
    };
  }
}
