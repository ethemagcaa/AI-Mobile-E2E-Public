import { invoke } from '@tauri-apps/api/core';
import {
  AdbStatus,
  Device,
  DeviceActionResult,
  ScreenCaptureResult,
  ScreenRecordStatus,
  StreamInfo,
} from '../types/device';

export class DeviceService {
  private static isTauri(): boolean {
    return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  }

  /**
   * ADB'nin kurulu ve çalışır durumda olup olmadığını kontrol eder.
   */
  static async checkAdb(): Promise<AdbStatus> {
    if (!this.isTauri()) {
      return {
        available: false,
        errorMessage: 'Tauri masaüstü ortamı tespit edilemedi.',
      };
    }
    return await invoke<AdbStatus>('check_adb');
  }

  /**
   * Bağlı olan tüm Android cihazları listeler.
   */
  static async listDevices(): Promise<Device[]> {
    if (!this.isTauri()) return [];
    return await invoke<Device[]>('list_devices');
  }

  /**
   * Belirtilen cihazın ekran çözünürlüğünü alır.
   */
  static async getDeviceScreenSize(deviceId: string): Promise<[number, number]> {
    return await invoke<[number, number]>('get_device_screen_size', { deviceId });
  }

  /**
   * Cihazın mevcut ekran görüntüsünü PNG Base64 olarak çeker.
   */
  static async captureScreen(deviceId: string): Promise<ScreenCaptureResult> {
    return await invoke<ScreenCaptureResult>('capture_screen', { deviceId });
  }

  /**
   * Cihazın ekran görüntüsünü alır ve evidence klasörüne kaydeder.
   */
  static async saveScreenshot(deviceId: string): Promise<DeviceActionResult> {
    return await invoke<DeviceActionResult>('save_screenshot', { deviceId });
  }

  /**
   * Cihazda belirtilen (x, y) koordinatlarına tıklar.
   */
  static async tap(deviceId: string, x: number, y: number): Promise<DeviceActionResult> {
    return await invoke<DeviceActionResult>('device_tap', {
      deviceId,
      x: Math.round(x),
      y: Math.round(y),
    });
  }

  /**
   * Cihazda (x1, y1) noktasından (x2, y2) noktasına kaydırma yapar.
   */
  static async swipe(
    deviceId: string,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    durationMs: number = 300
  ): Promise<DeviceActionResult> {
    return await invoke<DeviceActionResult>('device_swipe', {
      deviceId,
      x1: Math.round(x1),
      y1: Math.round(y1),
      x2: Math.round(x2),
      y2: Math.round(y2),
      durationMs,
    });
  }

  /**
   * Cihaza metin gönderir.
   */
  static async inputText(deviceId: string, text: string): Promise<DeviceActionResult> {
    return await invoke<DeviceActionResult>('device_input_text', {
      deviceId,
      text,
    });
  }

  /**
   * Cihazda Back butonunu tetikler.
   */
  static async back(deviceId: string): Promise<DeviceActionResult> {
    return await invoke<DeviceActionResult>('device_back', { deviceId });
  }

  /**
   * Klavyenin açık olup olmadığını dumpsys ile kontrol eder.
   */
  static async isKeyboardOpen(deviceId: string): Promise<boolean> {
    if (!this.isTauri()) return false;
    return await invoke<boolean>('is_keyboard_open', { deviceId });
  }

  /**
   * Klavyeyi güvenli şekilde kapatır (açıksa BACK gönderir, kapalıysa hiçbir şey yapmaz, sonrasında kontrol eder).
   */
  static async hideKeyboard(deviceId: string): Promise<DeviceActionResult> {
    if (!this.isTauri()) {
      return { success: true, action: 'HIDE_KEYBOARD', message: 'Mock ortamında klavye kapatıldı.' };
    }
    return await invoke<DeviceActionResult>('hide_keyboard', { deviceId });
  }

  /**
   * Cihazda Home butonunu tetikler.
   */
  static async home(deviceId: string): Promise<DeviceActionResult> {
    return await invoke<DeviceActionResult>('device_home', { deviceId });
  }

  /**
   * Cihazda ekran kaydı başlatır.
   */
  static async startRecording(deviceId: string): Promise<DeviceActionResult> {
    return await invoke<DeviceActionResult>('device_start_recording', { deviceId });
  }

  /**
   * Cihazdaki ekran kaydını durdurur ve bilgisayara çeker.
   */
  static async stopRecording(deviceId: string): Promise<DeviceActionResult> {
    return await invoke<DeviceActionResult>('device_stop_recording', { deviceId });
  }

  /**
   * Aktif kayıt durumunu sorgular.
   */
  static async getRecordingStatus(deviceId: string): Promise<ScreenRecordStatus> {
    return await invoke<ScreenRecordStatus>('device_get_recording_status', { deviceId });
  }

  /**
   * Yüksek performanslı H.264 canlı yayın akışını başlatır.
   */
  static async startDeviceStream(
    deviceId: string,
    width?: number,
    height?: number,
    bitRate?: number
  ): Promise<StreamInfo> {
    return await invoke<StreamInfo>('start_device_stream', {
      deviceId,
      width,
      height,
      bitRate,
    });
  }

  /**
   * Canlı yayın akışını durdurur.
   */
  static async stopDeviceStream(deviceId: string): Promise<void> {
    return await invoke<void>('stop_device_stream', { deviceId });
  }

  /**
   * Güncel yayın durumunu sorgular.
   */
  static async getDeviceStreamInfo(deviceId: string): Promise<StreamInfo | null> {
    return await invoke<StreamInfo | null>('get_device_stream_info', { deviceId });
  }

  /**
   * Evidence klasörü yolunu alır.
   */
  static async getEvidenceDirectory(): Promise<string> {
    return await invoke<string>('get_evidence_directory');
  }

  /**
   * Evidence klasörünü Windows Explorer ile açar.
   */
  static async openEvidenceFolder(): Promise<void> {
    return await invoke<void>('open_evidence_folder');
  }
}
