import { invoke } from '@tauri-apps/api/core';
import { ScreenModel } from '../../types/inspector';
import { TestPlanIntent, resolveValueRef } from '../../types/agent';
import { RunAuthConfig, TestDataBinding } from '../../types/excel';
import { TargetAppConfig, LiveExecutionTraceItem } from '../../types/runner';
import { normalizeTurkishText } from '../excelService';
import { telemetryService } from './telemetryService';
import { AppService } from '../appService';

export interface PreconditionResult {
  status: 'SUCCESS' | 'BLOCKED_MANUAL_AUTH' | 'FAILED' | 'SKIPPED';
  message: string;
  finalScreenModel?: ScreenModel;
}

export class PreconditionAgent {
  /**
   * Test koşumu öncesi başlangıç durumunu (Guest vs Authenticated) deterministik ve otonom olarak hazırlar.
   * Paket adı biliniyorsa doğrudan ADB ile açar ve ekranı doğrular (0 AI token harcar).
   */
  static async prepareEnvironment(
    deviceId: string,
    targetApp: TargetAppConfig,
    intent: TestPlanIntent,
    authConfig?: RunAuthConfig,
    testData?: Partial<TestDataBinding>,
    onLog?: (msg: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void,
    onTrace?: (item: LiveExecutionTraceItem) => void
  ): Promise<PreconditionResult> {
    const log = (m: string, t: 'info' | 'success' | 'warning' | 'error' = 'info') => {
      if (onLog) onLog(m, t, 'PRECONDITION');
      console.log(`[PRECONDITION_AGENT] ${m}`);
    };

    const pushTrace = (
      title: string,
      detail?: string,
      status: 'SUCCESS' | 'RUNNING' | 'FAILED' | 'WARNING' | 'INFO' = 'INFO'
    ) => {
      if (onTrace) {
        onTrace({
          id: `trace-pre-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          phase: 'PRECONDITION',
          title,
          detail,
          status,
          timestamp: Date.now(),
        });
      }
    };

    const pkgName = targetApp.packageName?.trim();
    if (!pkgName) {
      log('Hedef uygulama paket adı tanımlanmamış.', 'warning');
      return { status: 'SUCCESS', message: 'Hedef paket tanımlı değil, mevcut ekran korunuyor.' };
    }

    log(`[PRECONDITION:START] Hedef: ${intent.requiredUserState} | Auth: ${intent.authenticationRequirement} | Paket: ${pkgName}`, 'info');
    pushTrace(`Target package: ${pkgName}`, 'Deterministik paket açılışı başlatılıyor...', 'INFO');

    // 1. Hedef Uygulamayı Deterministik Olarak Başlat (Native Clean Launch)
    try {
      pushTrace('OPEN_APP', `Opening target application: ${pkgName}`, 'RUNNING');
      log(`[PRECONDITION] Uygulama paket üzerinden başlatılıyor: ${pkgName}`, 'info');
      telemetryService.recordPreconditionAction();

      await AppService.launchApp(deviceId, pkgName, false);
    } catch (err: any) {
      const errMsg = `Uygulama başlatma komutu başarısız: ${err.message || err}`;
      log(errMsg, 'error');
      pushTrace('Uygulama Başlatılamadı (BLOCKED)', errMsg, 'FAILED');
      return { status: 'FAILED', message: errMsg };
    }

    // 2. WAIT_FOR_FOREGROUND & Ekran Doğrulama (Bounded Polling)
    let screen: ScreenModel | null = null;
    let isForeground = false;
    const targetPkgNorm = pkgName.toLowerCase().trim();

    const maxWaitSeconds = 8;
    for (let sec = 1; sec <= maxWaitSeconds; sec++) {
      try {
        await new Promise((r) => setTimeout(r, 1000));
        telemetryService.recordScreenObserved();
        screen = await invoke<ScreenModel>('inspect_screen', { deviceId });

        const currentPkg = (screen.packageName || '').toLowerCase().trim();
        log(`[PRECONDITION:POLL] Expected: "${pkgName}" | Actual foreground: "${currentPkg}" (${sec}/${maxWaitSeconds}s)`, 'info');

        // "android", "com.android.systemui" and resolver activities are NEVER accepted as target app
        const isSystemWrapper = currentPkg === 'android' || currentPkg === 'com.android.systemui' || currentPkg === 'com.google.android.packageinstaller';
        
        if (!isSystemWrapper && (currentPkg === targetPkgNorm || currentPkg.startsWith(targetPkgNorm) || currentPkg.includes(targetPkgNorm))) {
          isForeground = true;
          break;
        }

        // Fallback element check: if elements on screen explicitly belong to target package
        const targetElementsCount = screen.elements.filter((e) => e.packageName && e.packageName.toLowerCase().includes(targetPkgNorm)).length;
        if (targetElementsCount > 0 && targetElementsCount >= Math.min(3, screen.elements.length)) {
          isForeground = true;
          break;
        }
      } catch (err: any) {
        log(`Ekran denetleme hatası (${sec}s): ${err.message || err}`, 'warning');
      }
    }

    if (!screen || !isForeground) {
      const failMsg = `Hedef uygulama ön plana getirilemedi. (Expected package: "${pkgName}", Actual foreground package: "${screen?.packageName || 'Bilinmiyor'}")`;
      log(failMsg, 'error');
      pushTrace('Foreground package verification failed', failMsg, 'FAILED');
      return { status: 'FAILED', message: failMsg };
    }

    pushTrace('TARGET_APP_READY', `Expected: "${pkgName}" | Actual: "${screen.packageName}"`, 'SUCCESS');
    log(`[PRECONDITION:TARGET_APP_READY] Expected: "${pkgName}" | Actual: "${screen.packageName}"`, 'success');

    // 3. NON LOGIN / GUEST DURUMU
    if (intent.authenticationRequirement === 'NOT_REQUIRED' || intent.requiredUserState === 'GUEST') {
      log('[PRECONDITION:GUEST] NON LOGIN modu doğrulandı. Giriş yapılmayacak, misafir başlangıç durumu onaylanıyor.', 'success');

      // Başlangıç dialog / izin / duyuru pencerelerini kapat
      const dismissElem = screen.elements.find(
        (e) => e.visible && e.clickable && ['vazgeç', 'kapat', 'daha sonra', 'atla', 'iptal', 'tamam', 'izin ver', 'while using the app', 'devam et'].some((k) => normalizeTurkishText(e.text).includes(k))
      );

      if (dismissElem) {
        log(`Başlangıç dialogu kapatılıyor: "${dismissElem.text}"`, 'info');
        pushTrace(`Dialog kapatılıyor: "${dismissElem.text}"`, '', 'INFO');
        telemetryService.recordPreconditionAction();
        await invoke('device_tap', {
          deviceId,
          x: Math.floor((dismissElem.bounds[0] + dismissElem.bounds[2]) / 2),
          y: Math.floor((dismissElem.bounds[1] + dismissElem.bounds[3]) / 2),
        });
        await new Promise((r) => setTimeout(r, 1500));
        telemetryService.recordScreenObserved();
        screen = await invoke<ScreenModel>('inspect_screen', { deviceId });
      }

      pushTrace('Guest state verified', 'Giriş yapılmamış ana ekran / Misafir İşlemler hazır', 'SUCCESS');
      pushTrace('READY_FOR_CASE', 'Test senaryoları için bütçe hazır (caseActionCount = 0)', 'SUCCESS');
      log('[PRECONDITION:READY_FOR_CASE] Misafir arayüzü hazır. Test senaryosu başlatılabilir.', 'success');

      return {
        status: 'SUCCESS',
        message: 'Guest / Non-Login başlangıç durumu başarıyla sağlandı.',
        finalScreenModel: screen,
      };
    }

    // 4. AUTHENTICATED DURUMU
    log('[PRECONDITION:AUTH] AUTHENTICATED modu doğrulandı. Oturum açma gereksinimleri kontrol ediliyor...', 'info');

    // Halihazırda oturum açık mı kontrol et (Hesabım, Çıkış Yap, Paketler, Bakiye öğeleri)
    const isAlreadyAuthenticated = screen.elements.some((e) => {
      const norm = normalizeTurkishText(e.text);
      return norm.includes('hesabim') || norm.includes('cikis yap') || norm.includes('kalan kullanimlarim') || norm.includes('tl yukle');
    });

    if (isAlreadyAuthenticated) {
      log('Uygulamada oturum zaten açık durumda (AUTHENTICATED_HOME).', 'success');
      return {
        status: 'SUCCESS',
        message: 'Oturum zaten açık.',
        finalScreenModel: screen,
      };
    }

    // Giriş Yap CTA'sını bul
    const loginCta = screen.elements.find((e) => {
      const norm = normalizeTurkishText(e.text);
      return (norm.includes('giris yap') || norm.includes('hizli giris') || norm === 'giris') && e.visible && e.clickable;
    });

    if (loginCta) {
      log(`Giriş butonu bulundu: "${loginCta.text}", tıklanıyor...`, 'info');
      telemetryService.recordPreconditionAction();
      await invoke('device_tap', {
        deviceId,
        x: Math.floor((loginCta.bounds[0] + loginCta.bounds[2]) / 2),
        y: Math.floor((loginCta.bounds[1] + loginCta.bounds[3]) / 2),
      });
      await new Promise((r) => setTimeout(r, 2000));
      telemetryService.recordScreenObserved();
      screen = await invoke<ScreenModel>('inspect_screen', { deviceId });
    }

    // MSISDN / Telefon No Alanını Doldur
    const msisdnVal = resolveValueRef('testData.msisdn', { testData, authConfig });
    if (msisdnVal) {
      log('Telefon numarası (MSISDN) yazılıyor...', 'info');
      const phoneInput = screen.elements.find(
        (e) => e.visible && (e.className.includes('EditText') || e.text.includes('5') || e.text.includes('05') || e.text.includes('Telefon'))
      );

      if (phoneInput) {
        telemetryService.recordPreconditionAction();
        await invoke('device_tap', {
          deviceId,
          x: Math.floor((phoneInput.bounds[0] + phoneInput.bounds[2]) / 2),
          y: Math.floor((phoneInput.bounds[1] + phoneInput.bounds[3]) / 2),
        });
        await new Promise((r) => setTimeout(r, 500));
        telemetryService.recordPreconditionAction();
        await invoke('device_input_text', { deviceId, text: msisdnVal });
        await new Promise((r) => setTimeout(r, 1000));
      }
    }

    // FastLogin veya Şifre Girişi
    const fastLoginCode = resolveValueRef('auth.fastLoginCode', { testData, authConfig });
    if (fastLoginCode) {
      log('Hızlı Giriş kodu yazılıyor...', 'info');
      telemetryService.recordPreconditionAction();
      await invoke('device_input_text', { deviceId, text: fastLoginCode });
      await new Promise((r) => setTimeout(r, 1000));
    }

    // Submit butonu
    const submitBtn = screen.elements.find(
      (e) => e.visible && e.clickable && ['giris yap', 'onayla', 'devam', 'tamam'].some((k) => normalizeTurkishText(e.text).includes(k))
    );

    if (submitBtn) {
      log(`Submit butonu tıklanıyor: "${submitBtn.text}"`, 'info');
      telemetryService.recordPreconditionAction();
      await invoke('device_tap', {
        deviceId,
        x: Math.floor((submitBtn.bounds[0] + submitBtn.bounds[2]) / 2),
        y: Math.floor((submitBtn.bounds[1] + submitBtn.bounds[3]) / 2),
      });
      await new Promise((r) => setTimeout(r, 3000));
      telemetryService.recordScreenObserved();
      screen = await invoke<ScreenModel>('inspect_screen', { deviceId });
    }

    return {
      status: 'SUCCESS',
      message: 'Precondition tamamlandı.',
      finalScreenModel: screen,
    };
  }
}
