import { invoke } from '@tauri-apps/api/core';
import {
  DeviceCapabilities,
  DeviceReadinessReport,
  DeviceActionResult,
} from '../../types/device';

export class UniversalAndroidDriverService {
  private static isTauri(): boolean {
    return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  }

  /**
   * Cihaz donanım, marka, model, çözünürlük, DPI, klavye ve yeteneklerini dinamik tespit eder.
   */
  static async getDeviceCapabilities(deviceId: string): Promise<DeviceCapabilities> {
    if (!this.isTauri()) {
      return {
        deviceId,
        manufacturer: 'Simulated',
        brand: 'Generic',
        model: 'Mock Android Device',
        androidVersion: 'Android 14',
        screenWidth: 1080,
        screenHeight: 2400,
        densityDpi: 440,
        keyboardOpen: false,
        hasAdb: true,
        isAuthorized: true,
        canScreencap: true,
        canUiautomator: true,
        canInjectInput: true,
        snapshotHelperStatus: 'AVAILABLE',
        selectedInspectionMethod: 'SNAPSHOT_HELPER',
        blockers: [],
        remediationSteps: [],
      };
    }

    return await invoke<DeviceCapabilities>('get_device_capabilities', { deviceId });
  }

  /**
   * Koşum öncesi 6 aşamalı hazırlık doğrulamasını yürütür (Gereksinim 3).
   */
  static async verifyDeviceReadiness(
    deviceId: string,
    targetPackage?: string
  ): Promise<DeviceReadinessReport> {
    if (!this.isTauri()) {
      const caps = await this.getDeviceCapabilities(deviceId);
      return {
        deviceId,
        ready: true,
        targetPackage,
        packageInstalled: true,
        selectedInspectionMethod: 'SNAPSHOT_HELPER',
        capabilities: caps,
        blockers: [],
        checks: [
          { id: 'adb_auth', name: 'ADB Bağlantısı & Yetkilendirme', passed: true, status: 'PASS', message: 'Mock ADB hazır' },
          { id: 'target_package', name: 'Hedef Paket', passed: true, status: 'PASS', message: 'Paket hazır' },
          { id: 'screencap', name: 'Ekran Yakalama', passed: true, status: 'PASS', message: 'Ekran görüntüsü hazır' },
          { id: 'ui_hierarchy', name: 'Hiyerarşi Denetimi', passed: true, status: 'PASS', message: 'Katman 1: Snapshot Helper hazır' },
          { id: 'input_actions', name: 'Dokunma ve Girdi', passed: true, status: 'PASS', message: 'Girdi hazır' },
          { id: 'snapshot_helper', name: 'Snapshot Helper', passed: true, status: 'PASS', message: 'Helper hazır' },
        ],
      };
    }

    return await invoke<DeviceReadinessReport>('verify_device_readiness', {
      deviceId,
      targetPackage: targetPackage || null,
    });
  }

  /**
   * Generic Android yöntemleriyle (Escape -> Back) klavyeyi kapatır ve doğrular.
   */
  static async hideKeyboard(deviceId: string): Promise<DeviceActionResult> {
    if (!this.isTauri()) {
      return { success: true, action: 'HIDE_KEYBOARD', message: 'Mock ortamında klavye kapatıldı.' };
    }

    return await invoke<DeviceActionResult>('universal_hide_keyboard', { deviceId });
  }
}
