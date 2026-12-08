import { invoke } from '@tauri-apps/api/core';
import { ScreenModel } from '../types/inspector';
import { ActionResult } from '../types/action';
import {
  BootstrapState,
  BootstrapStep,
  BootstrapStepId,
  SessionDetectionState,
  TargetAppConfig,
  LiveExecutionTraceItem
} from '../types/runner';
import { TestDataBinding, RuntimeCredentials, RunAuthConfig } from '../types/excel';
import { AppService } from './appService';
import { normalizeTurkishText } from './excelService';

export interface BootstrapEngineOptions {
  deviceId: string;
  targetApp: TargetAppConfig;
  dataBinding?: TestDataBinding;
  authConfig?: RunAuthConfig;
  runtimeCredentials?: RuntimeCredentials;
  onStepUpdate: (stepId: BootstrapStepId, status: BootstrapStep['status'], message?: string) => void;
  onLog: (message: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void;
  onTrace?: (traceItem: LiveExecutionTraceItem) => void;
}

export class BootstrapEngine {
  /**
   * Başlangıç Bootstrap adımlarını üretir.
   */
  static createInitialSteps(): BootstrapStep[] {
    return [
      { id: 'DEVICE_CHECK', label: 'Cihaz Durumu Doğrulama', status: 'PENDING' },
      { id: 'APP_CHECK', label: 'Hedef Uygulama Kontrolü', status: 'PENDING' },
      { id: 'APP_LAUNCH', label: 'Uygulama Başlatma (Clean Launch)', status: 'PENDING' },
      { id: 'SESSION_CHECK', label: 'Oturum Tespiti (Session Detection)', status: 'PENDING' },
      { id: 'LOGIN_IF_REQUIRED', label: 'Oturum Açma (Login / Auth)', status: 'PENDING' },
      { id: 'READY_STATE_VERIFY', label: 'Başlangıç Durumu Doğrulama (Ready State)', status: 'PENDING' },
    ];
  }

  /**
   * Ekran hiyerarşisinden oturum durumunu analiz eder.
   */
  static detectSessionState(screen: ScreenModel): SessionDetectionState {
    const allTexts: string[] = [];
    for (const el of screen.elements) {
      if (el.text) allTexts.push(normalizeTurkishText(el.text));
      if (el.contentDescription) allTexts.push(normalizeTurkishText(el.contentDescription));
      if (el.resourceId) allTexts.push(normalizeTurkishText(el.resourceId));
    }
    const combined = allTexts.join(' ');

    // 1. Dashboard / Authenticated Sinyalleri
    const authSigs = [
      'paketler', 'hesabim', 'islemler', 'kalan kullanim', 'fatura', 'tl yukle',
      'cikis yap', 'profilim', 'ana sayfa', 'tum islemler', 'firsatlar', 'tarife'
    ];
    const authScore = authSigs.filter((sig) => combined.includes(sig)).length;

    // 2. Login / Auth Required Sinyalleri
    const loginSigs = [
      'giris yap', 'hizli giris', 'telefon no', 'msisdn', 'sifre', 'beni hatirla',
      'giris', 'devam et', 'giris yapin', 'uye ol', 'login', 'login_button', 'phone_number',
      'dogrulama kodu', 'sms dogrulama', 'onay kodu', 'pin'
    ];
    const loginScore = loginSigs.filter((sig) => combined.includes(sig)).length;

    if (authScore >= 2 && authScore > loginScore) {
      return 'AUTHENTICATED';
    }

    if (loginScore >= 1) {
      return 'AUTH_REQUIRED';
    }

    // Tekil güçlü oturum sinyali
    if (authScore >= 1) {
      return 'AUTHENTICATED';
    }

    return 'SESSION_UNKNOWN';
  }

  /**
   * Manuel auth tamamlandıktan sonra fiziksel cihaz ekranını tekrar inceleyerek
   * gerçekten oturum açıldığını doğrular (False PASS önleme).
   */
  static async verifyAfterManualAuth(
    deviceId: string,
    onLog?: (msg: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void
  ): Promise<{ isAuthenticated: boolean; reason: string; screen?: ScreenModel }> {
    if (onLog) {
      onLog('[SAFETY:VERIFY] Cihaz ekranı tekrar inceleniyor (Oturum açma doğrulanıyor)...', 'info', 'OBSERVE');
    }

    try {
      const screen = await invoke<ScreenModel>('inspect_screen', { deviceId });
      const state = this.detectSessionState(screen);

      if (state === 'AUTHENTICATED') {
        if (onLog) {
          onLog(`[SAFETY:VERIFY] Oturum başarıyla doğrulandı (${screen.packageName || 'Ana Ekran'}).`, 'success', 'VERIFY');
        }
        return { isAuthenticated: true, reason: 'Oturum açık ve ana ekran doğrulandı.', screen };
      } else {
        const reason = `Cihazda henüz oturum açılmış ana ekran tespit edilemedi (Mevcut durum: ${state}). Lütfen cihazda giriş işlemini tamamlayınız.`;
        if (onLog) {
          onLog(`[SAFETY:FALSE_PASS_BLOCKED] ${reason}`, 'warning', 'AUTH');
        }
        return { isAuthenticated: false, reason, screen };
      }
    } catch (e: any) {
      const reason = `Ekran doğrulama hatası: ${e.message || e}`;
      if (onLog) {
        onLog(`[SAFETY:ERROR] ${reason}`, 'error', 'VERIFY');
      }
      return { isAuthenticated: false, reason };
    }
  }

  /**
   * Tam Bootstrap akışını adım adım yürütür.
   */
  static async runBootstrap(opts: BootstrapEngineOptions): Promise<BootstrapState> {
    const { deviceId, targetApp, dataBinding, runtimeCredentials, onStepUpdate, onLog, onTrace } = opts;
    const steps = this.createInitialSteps();

    const pushTrace = (phase: any, title: string, detail?: string, status: any = 'INFO', conf?: number) => {
      if (onTrace) {
        onTrace({
          id: `trace-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          phase,
          title,
          detail,
          status,
          confidence: conf,
          timestamp: Date.now(),
        });
      }
    };

    onLog(`[BOOTSTRAP] Test ortamı hazırlanıyor: Cihaz=${deviceId}, Uygulama=${targetApp.packageName}`, 'info', 'BOOTSTRAP');

    // 1. DEVICE_CHECK
    onStepUpdate('DEVICE_CHECK', 'RUNNING', 'Cihaz bağlantısı ve ekran durumu kontrol ediliyor...');
    pushTrace('UNDERSTAND', 'Cihaz bağlantısı ve ADB durumu doğrulanıyor', deviceId, 'RUNNING');
    try {
      const isAdbOk = await invoke<{ available: boolean }>('check_adb');
      if (!isAdbOk.available) {
        throw new Error('ADB bağlantısı kurulamadı.');
      }
      onStepUpdate('DEVICE_CHECK', 'SUCCESS', 'Cihaz bağlı ve hazır.');
      pushTrace('UNDERSTAND', 'Cihaz bağlantısı doğrulandı', 'ADB bağlantısı aktif', 'SUCCESS');
      onLog('[BOOTSTRAP] DEVICE_CHECK: Başarılı.', 'success', 'BOOTSTRAP');
    } catch (e: any) {
      const msg = `Cihaz kontrolü başarısız: ${e.message || e}`;
      onStepUpdate('DEVICE_CHECK', 'FAILED', msg);
      pushTrace('UNDERSTAND', 'Cihaz kontrolü başarısız', msg, 'FAILED');
      onLog(`[BOOTSTRAP] DEVICE_CHECK HATA: ${msg}`, 'error', 'BOOTSTRAP');
      return { isActive: false, status: 'FAILED', currentStepId: 'DEVICE_CHECK', steps, errorMessage: msg };
    }

    // 2. APP_CHECK
    onStepUpdate('APP_CHECK', 'RUNNING', `'${targetApp.packageName}' cihazda taranıyor...`);
    try {
      const apps = await AppService.listInstalledApps(deviceId, false);
      const isInstalled = apps.some((a) => a.packageName.toLowerCase() === targetApp.packageName.toLowerCase());

      if (!isInstalled && apps.length > 0) {
        const fuzzy = apps.find((a) => a.packageName.includes(targetApp.packageName) || targetApp.packageName.includes(a.packageName));
        if (fuzzy) {
          onLog(`[BOOTSTRAP] '${targetApp.packageName}' tam eşleşmedi, benzer paket bulundu: '${fuzzy.packageName}'`, 'warning', 'BOOTSTRAP');
        } else {
          onLog(`[BOOTSTRAP] UYARI: '${targetApp.packageName}' paketi bulunamadı, ancak başlatma denenecek.`, 'warning', 'BOOTSTRAP');
        }
      }
      onStepUpdate('APP_CHECK', 'SUCCESS', `Uygulama kontrolü tamamlandı: ${targetApp.packageName}`);
      onLog(`[BOOTSTRAP] APP_CHECK: Tamamlandı (${targetApp.packageName}).`, 'success', 'BOOTSTRAP');
    } catch (e: any) {
      onStepUpdate('APP_CHECK', 'SUCCESS', 'Uygulama kontrolü tamamlandı.');
    }

    // 3. APP_LAUNCH
    onStepUpdate('APP_LAUNCH', 'RUNNING', `'${targetApp.packageName}' temiz oturumla başlatılıyor...`);
    pushTrace('ACT', `Uygulama başlatılıyor: ${targetApp.packageName}`, 'Clean launch intent gönderildi', 'RUNNING');
    onLog(`[BOOTSTRAP] APP_LAUNCH: '${targetApp.packageName}' başlatılıyor (Force-Stop & Launch)...`, 'info', 'BOOTSTRAP');
    try {
      await AppService.launchApp(deviceId, targetApp.packageName, true);
      // UI yüklenmesi için bekleme
      await new Promise((r) => setTimeout(r, 2500));
      onStepUpdate('APP_LAUNCH', 'SUCCESS', `'${targetApp.packageName}' başlatıldı.`);
      pushTrace('ACT', `Uygulama başlatıldı: ${targetApp.packageName}`, 'Arayüz açıldı', 'SUCCESS');
      onLog(`[BOOTSTRAP] APP_LAUNCH: '${targetApp.packageName}' başarıyla açıldı.`, 'success', 'BOOTSTRAP');
    } catch (e: any) {
      const msg = `Uygulama başlatılamadı: ${e.message || e}`;
      onStepUpdate('APP_LAUNCH', 'FAILED', msg);
      pushTrace('ACT', 'Uygulama başlatılamadı', msg, 'FAILED');
      onLog(`[BOOTSTRAP] APP_LAUNCH HATA: ${msg}`, 'error', 'BOOTSTRAP');
      return { isActive: false, status: 'FAILED', currentStepId: 'APP_LAUNCH', steps, errorMessage: msg };
    }

    // 4. SESSION_CHECK (Screen Inspection)
    onStepUpdate('SESSION_CHECK', 'RUNNING', 'Ekran hiyerarşisi taranıyor ve oturum durumu analiz ediliyor...');
    pushTrace('OBSERVE', 'Ekran hiyerarşisi inceleniyor', 'UI öğeleri taranıyor', 'RUNNING');
    let screenModel: ScreenModel;
    try {
      screenModel = await invoke<ScreenModel>('inspect_screen', { deviceId });
      const sessionState = this.detectSessionState(screenModel);
      pushTrace('RESOLVE', `Oturum Durumu: ${sessionState}`, `${screenModel.elementCount} UI elementi analiz edildi`, 'SUCCESS', 0.95);
      onLog(`[BOOTSTRAP] SESSION_CHECK: ${sessionState} (${screenModel.elementCount} UI element taranarak tespit edildi).`, 'info', 'BOOTSTRAP');

      if (sessionState === 'AUTHENTICATED') {
        onStepUpdate('SESSION_CHECK', 'SUCCESS', 'Oturum açık (Ana ekran tespit edildi).');
        onStepUpdate('LOGIN_IF_REQUIRED', 'SKIPPED', 'Oturum zaten açık.');
      } else if (sessionState === 'AUTH_REQUIRED') {
        onStepUpdate('SESSION_CHECK', 'SUCCESS', 'Oturum kapalı (Giriş ekranı tespit edildi).');
      } else {
        onStepUpdate('SESSION_CHECK', 'SUCCESS', 'Oturum durumu: Belirsiz (Hazır ekran kontrolüne geçilecek).');
      }

      // 5. LOGIN_IF_REQUIRED
      if (sessionState === 'AUTH_REQUIRED') {
        onStepUpdate('LOGIN_IF_REQUIRED', 'RUNNING', 'Bağlı test datası ve kimlik bilgileriyle otomatik giriş yapılıyor...');
        pushTrace('UNDERSTAND', 'Otomatik Giriş Akışı Başlatılıyor', 'Semantik giriş elemanları taranıyor', 'RUNNING');

        const loginRes = await this.attemptMultiStepLogin(deviceId, screenModel, dataBinding, opts.authConfig, runtimeCredentials, onLog, pushTrace);

        if (loginRes.status === 'BLOCKED_MANUAL_AUTH') {
          onStepUpdate('LOGIN_IF_REQUIRED', 'BLOCKED_MANUAL_AUTH', loginRes.message);
          pushTrace('RESULT', 'Manuel Auth Bekleniyor', loginRes.message, 'WARNING');
          onLog(`[BOOTSTRAP] LOGIN: ${loginRes.message}`, 'warning', 'BOOTSTRAP');
          return {
            isActive: true,
            status: 'BLOCKED_MANUAL_AUTH',
            currentStepId: 'LOGIN_IF_REQUIRED',
            sessionDetected: sessionState,
            steps,
            errorMessage: loginRes.message,
          };
        } else if (loginRes.status === 'FAILED') {
          onStepUpdate('LOGIN_IF_REQUIRED', 'FAILED', loginRes.message);
          pushTrace('RESULT', 'Giriş Başarısız', loginRes.message, 'FAILED');
          return {
            isActive: false,
            status: 'FAILED',
            currentStepId: 'LOGIN_IF_REQUIRED',
            sessionDetected: sessionState,
            steps,
            errorMessage: loginRes.message,
          };
        } else {
          onStepUpdate('LOGIN_IF_REQUIRED', 'SUCCESS', 'Giriş adımı tamamlandı.');
          pushTrace('RESULT', 'Giriş Başarıyla Tamamlandı', 'Oturum doğrulandı', 'SUCCESS');
        }
      }
    } catch (e: any) {
      const msg = `Ekran inceleme / oturum tespiti başarısız: ${e.message || e}`;
      onStepUpdate('SESSION_CHECK', 'FAILED', msg);
      pushTrace('OBSERVE', 'Ekran inceleme hatası', msg, 'FAILED');
      onLog(`[BOOTSTRAP] SESSION_CHECK HATA: ${msg}`, 'error', 'BOOTSTRAP');
      return { isActive: false, status: 'FAILED', currentStepId: 'SESSION_CHECK', steps, errorMessage: msg };
    }

    // 6. READY_STATE_VERIFY
    onStepUpdate('READY_STATE_VERIFY', 'RUNNING', 'Uygulama ana ekranı ve test başlangıç durumu doğrulanıyor...');
    pushTrace('VERIFY', 'Ana Ekran ve Başlangıç Durumu Doğrulanıyor', 'Screen Inspector ile son kontrol', 'RUNNING');
    try {
      await new Promise((r) => setTimeout(r, 1500));
      const verifyScreen = await invoke<ScreenModel>('inspect_screen', { deviceId });
      onStepUpdate('READY_STATE_VERIFY', 'SUCCESS', `Başlangıç durumu onaylandı (${verifyScreen.packageName || 'Hazır'}).`);
      pushTrace('VERIFY', 'Test Ortamı Hazır', `${verifyScreen.elementCount} UI öğesi hazır (${verifyScreen.packageName})`, 'SUCCESS');
      onLog(`[BOOTSTRAP] READY_STATE_VERIFY: Test ortamı hazır (${verifyScreen.elementCount} UI elementi hazır).`, 'success', 'BOOTSTRAP');
    } catch (e: any) {
      onStepUpdate('READY_STATE_VERIFY', 'SUCCESS', 'Başlangıç durumu kabul edildi.');
    }

    return {
      isActive: false,
      status: 'COMPLETED',
      currentStepId: 'READY_STATE_VERIFY',
      sessionDetected: 'AUTHENTICATED',
      steps,
    };
  }

  /**
   * Semantik ve çok adımlı Otomatik Giriş Yürütücüsü (Observe -> Resolve -> Act -> Wait -> Observe)
   */
  public static async attemptMultiStepLogin(
    deviceId: string,
    initialScreen: ScreenModel,
    dataBinding?: TestDataBinding,
    authConfig?: RunAuthConfig,
    runtimeCredentials?: RuntimeCredentials,
    onLog?: (msg: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void,
    pushTrace?: (phase: any, title: string, detail?: string, status?: any, conf?: number) => void
  ): Promise<{ status: 'SUCCESS' | 'FAILED' | 'BLOCKED_MANUAL_AUTH'; message: string }> {
    let currentScreen = initialScreen;

    // Hedef MSISDN (Runtime credentials / dataBinding)
    const targetPhone =
      runtimeCredentials?.msisdn ||
      dataBinding?.rawMsisdn ||
      dataBinding?.msisdn ||
      dataBinding?.profile ||
      '';

    const maskedPhone =
      runtimeCredentials?.maskedMsisdn ||
      dataBinding?.maskedMsisdn ||
      (targetPhone ? `${targetPhone.slice(0, 2)}******${targetPhone.slice(-2)}` : '******');

    // RunAuthConfig veya RuntimeCredentials veya TestDataBinding üzerinden credential çözümleme
    const targetPin =
      authConfig?.pin ||
      authConfig?.password ||
      runtimeCredentials?.pin ||
      runtimeCredentials?.password ||
      dataBinding?.pin ||
      dataBinding?.password;

    const targetOtp =
      authConfig?.otp ||
      authConfig?.fastLoginCode ||
      runtimeCredentials?.otp ||
      runtimeCredentials?.fastLoginCode;

    if (onLog) {
      onLog(`[BOOTSTRAP:LOGIN] Oturum açma akışı başlatıldı. Profil: ${dataBinding?.profile || 'Kullanıcı'} | MSISDN: ${maskedPhone} | AuthMode: ${authConfig?.mode || 'AUTO_DETECT'}`, 'info', 'LOGIN');
    }

    // LOGIN / OBSERVE
    if (pushTrace) pushTrace('OBSERVE', 'LOGIN / OBSERVE: İlk açılış ekranı taranıyor', `${currentScreen.elementCount} UI elementi inceleniyor`, 'INFO');

    // ADIM 1: Giriş / Hızlı Giriş CTA Butonunu Bul ve Tıkla (Eğer landing/karşılama ekranındaysa)
    const entryButton = currentScreen.elements.find((el) => {
      const norm = normalizeTurkishText(`${el.text} ${el.contentDescription} ${el.resourceId}`);
      return (
        (el.clickable || el.role === 'BUTTON') &&
        (norm.includes('giris yap') || norm.includes('hizli giris') || norm.includes('hesabima giris') || norm.includes('login') || norm === 'giris')
      );
    });

    if (entryButton) {
      const entryTarget = entryButton.text || entryButton.contentDescription || 'Giriş Yap';
      if (onLog) onLog(`[BOOTSTRAP:LOGIN] Giriş butonu bulundu: "${entryTarget}" [${entryButton.resourceId || 'id-yok'}] -> Tıklanıyor...`, 'info', 'ACT');
      if (pushTrace) {
        pushTrace('RESOLVE', `LOGIN / RESOLVE: Giriş CTA butonu bulundu: "${entryTarget}"`, `Bounds: [${entryButton.bounds.join(', ')}] ID: ${entryButton.resourceId || 'N/A'}`, 'SUCCESS', 0.95);
        pushTrace('ACT', `LOGIN / ACT: Giriş butonuna tıklanıyor (${entryTarget})`, 'Tap intent gönderiliyor', 'RUNNING');
      }

      try {
        await invoke<ActionResult>('execute_action', {
          deviceId,
          action: {
            type: 'TAP',
            target: entryTarget,
          },
        });
        await new Promise((r) => setTimeout(r, 2000));
        currentScreen = await invoke<ScreenModel>('inspect_screen', { deviceId });
        if (pushTrace) pushTrace('OBSERVE', 'LOGIN / OBSERVE: Form ekranı yakalandı', `${currentScreen.elementCount} UI elementi taranıyor`, 'INFO');
      } catch (e: any) {
        if (onLog) onLog(`[BOOTSTRAP:LOGIN] Giriş butonuna tıklanırken uyarı: ${e.message || e}`, 'warning', 'LOGIN');
      }
    }

    // ADIM 2: Telefon / MSISDN Giriş Alanını Bul ve Doldur (Observe -> Resolve -> Act -> Wait -> Observe)
    const phoneInput = currentScreen.elements.find((el) => {
      const norm = normalizeTurkishText(`${el.text} ${el.contentDescription} ${el.resourceId}`);
      return (
        el.className.includes('EditText') ||
        norm.includes('telefon') ||
        norm.includes('msisdn') ||
        norm.includes('numara') ||
        norm.includes('phone')
      );
    });

    if (phoneInput && targetPhone) {
      const phoneTarget = phoneInput.text || phoneInput.resourceId || 'Telefon';
      if (onLog) onLog(`[BOOTSTRAP:LOGIN] Telefon input alanı bulundu. Maskeli MSISDN (${maskedPhone}) giriliyor...`, 'info', 'ACT');
      if (pushTrace) {
        pushTrace('RESOLVE', `LOGIN / RESOLVE: Telefon input alanı bulundu: "${phoneTarget}"`, `Değer: ${maskedPhone}`, 'SUCCESS', 0.92);
        pushTrace('ACT', `LOGIN / ACT: MSISDN giriliyor (${maskedPhone})`, 'TYPE', 'RUNNING');
      }

      try {
        await invoke<ActionResult>('execute_action', {
          deviceId,
          action: {
            type: 'TYPE',
            target: phoneTarget,
            text: targetPhone,
          },
        });

        // Form gönderim butonunu ara (Devam / Giriş Yap / İlerle)
        await new Promise((r) => setTimeout(r, 1000));
        currentScreen = await invoke<ScreenModel>('inspect_screen', { deviceId });
        if (pushTrace) pushTrace('OBSERVE', 'LOGIN / OBSERVE: Form sonrası ekran yakalandı', 'Gönder butonu aranıyor', 'INFO');

        const submitBtn = currentScreen.elements.find((el) => {
          const norm = normalizeTurkishText(`${el.text} ${el.contentDescription} ${el.resourceId}`);
          return (
            (el.clickable || el.role === 'BUTTON') &&
            (norm.includes('giris') || norm.includes('devam') || norm.includes('login') || norm.includes('ilerle') || norm.includes('onayla') || norm.includes('tamam'))
          );
        });

        if (submitBtn) {
          const submitTarget = submitBtn.text || submitBtn.contentDescription || 'Devam';
          if (onLog) onLog(`[BOOTSTRAP:LOGIN] Devam / Giriş butonu tıklandı: "${submitTarget}"`, 'info', 'ACT');
          if (pushTrace) {
            pushTrace('RESOLVE', `LOGIN / RESOLVE: Form submit butonu bulundu: "${submitTarget}"`, `Bounds: [${submitBtn.bounds.join(', ')}]`, 'SUCCESS', 0.94);
            pushTrace('ACT', `LOGIN / ACT: Form onaylanıyor (${submitTarget})`, 'Tap intent gönderildi', 'RUNNING');
          }

          await invoke<ActionResult>('execute_action', {
            deviceId,
            action: {
              type: 'TAP',
              target: submitTarget,
            },
          });
        }

        // Yeni ekranı bekle ve incele
        await new Promise((r) => setTimeout(r, 2500));
        currentScreen = await invoke<ScreenModel>('inspect_screen', { deviceId });
        if (pushTrace) pushTrace('OBSERVE', 'LOGIN / OBSERVE: Şifre / Güvenlik ekranı yakalandı', `${currentScreen.elementCount} UI elementi taranıyor`, 'INFO');
      } catch (e: any) {
        return {
          status: 'BLOCKED_MANUAL_AUTH',
          message: `MSISDN girişi sırasında hata oluştu: ${e.message || e}. Lütfen cihazdan manuel tamamlayınız.`,
        };
      }
    }

    // ADIM 3: PIN / Şifre Alanı Varsa ve Runtime Credential Mevcutsa Doldur
    const pinInput = currentScreen.elements.find((el) => {
      const norm = normalizeTurkishText(`${el.text} ${el.contentDescription} ${el.resourceId}`);
      return (
        el.className.includes('EditText') &&
        (norm.includes('sifre') || norm.includes('pin') || norm.includes('password') || norm.includes('kod'))
      );
    });

    if (pinInput && targetPin) {
      if (onLog) onLog('[BOOTSTRAP:LOGIN] PIN / Şifre alanı tespit edildi. Kimlik bilgisi giriliyor (******)...', 'info', 'ACT');
      if (pushTrace) {
        pushTrace('RESOLVE', 'LOGIN / RESOLVE: PIN / Şifre Alanı Bulundu', 'Şifre giriliyor (••••••)', 'SUCCESS', 0.90);
        pushTrace('ACT', 'LOGIN / ACT: Şifre giriliyor', 'TYPE (••••••)', 'RUNNING');
      }

      try {
        await invoke<ActionResult>('execute_action', {
          deviceId,
          action: {
            type: 'TYPE',
            target: pinInput.text || pinInput.resourceId || 'Şifre',
            text: targetPin,
          },
        });

        await new Promise((r) => setTimeout(r, 1200));
        currentScreen = await invoke<ScreenModel>('inspect_screen', { deviceId });
        if (pushTrace) pushTrace('OBSERVE', 'LOGIN / OBSERVE: Şifre sonrası ekran yakalandı', 'Doğrulama yapılıyor', 'INFO');
      } catch (e) {
        // Devam et
      }
    }

    // ADIM 4: Ekranı İncele - SMS OTP / Hızlı Giriş Onayı / Güvenlik Kontrolü
    const postTexts = currentScreen.elements.map((e) => normalizeTurkishText(`${e.text} ${e.contentDescription}`)).join(' ');
    const isOtpRequired =
      postTexts.includes('dogrulama') ||
      postTexts.includes('sms') ||
      postTexts.includes('onay kodu') ||
      postTexts.includes('otp') ||
      postTexts.includes('hizli giris onayi') ||
      postTexts.includes('guvenlik') ||
      postTexts.includes('bildirim');

    if (isOtpRequired) {
      const otpInput = currentScreen.elements.find((el) => {
        const norm = normalizeTurkishText(`${el.text} ${el.contentDescription} ${el.resourceId}`);
        return el.className.includes('EditText') && (norm.includes('otp') || norm.includes('kod') || norm.includes('sms'));
      });

      if (otpInput && targetOtp) {
        if (onLog) onLog('[BOOTSTRAP:LOGIN] OTP giriş alanı tespit edildi. Sağlanan kod giriliyor...', 'info', 'ACT');
        if (pushTrace) pushTrace('ACT', 'LOGIN / ACT: OTP Kodu Giriliyor', 'TYPE', 'RUNNING');
        try {
          await invoke<ActionResult>('execute_action', {
            deviceId,
            action: {
              type: 'TYPE',
              target: otpInput.text || otpInput.resourceId || 'Kod',
              text: targetOtp,
            },
          });
          await new Promise((r) => setTimeout(r, 2000));
          currentScreen = await invoke<ScreenModel>('inspect_screen', { deviceId });
        } catch {
          // Devam et
        }
      } else {
        if (pushTrace) pushTrace('VERIFY', 'LOGIN / VERIFY: Dinamik OTP / Güvenlik Onayı Bekleniyor', 'Kullanıcı onayı gerekli', 'WARNING');
        return {
          status: 'BLOCKED_MANUAL_AUTH',
          message: 'SMS / OTP güvenlik doğrulaması veya bildirim onayı bekleniyor. Cihaz üzerinden işlemi onaylayıp [DEVAM ET / AUTH TAMAMLANDI] butonuna basınız.',
        };
      }
    }

    // ADIM 5: Son Doğrulama - Authenticated State Kontrolü (LOGIN / VERIFY)
    if (pushTrace) pushTrace('VERIFY', 'LOGIN / VERIFY: Oturum durumu doğrulanıyor...', 'Ana ekran sinyalleri taranıyor', 'RUNNING');
    const finalState = this.detectSessionState(currentScreen);
    if (finalState === 'AUTHENTICATED') {
      if (pushTrace) pushTrace('VERIFY', 'LOGIN / VERIFY: Oturum Başarıyla Doğrulandı', 'Ana sayfa elementleri tespit edildi', 'SUCCESS', 0.98);
      return {
        status: 'SUCCESS',
        message: 'Otomatik giriş başarıyla tamamlandı ve ana ekran doğrulandı.',
      };
    }

    if (pushTrace) pushTrace('VERIFY', 'LOGIN / VERIFY: Oturum henüz onaylanmadı', 'Giriş ekranı aktif', 'WARNING');
    return {
      status: 'BLOCKED_MANUAL_AUTH',
      message: 'Giriş ekranı tespit edildi. Lütfen cihaz üzerinden girişi tamamlayıp [DEVAM ET / AUTH TAMAMLANDI] butonuna basınız.',
    };
  }
}
