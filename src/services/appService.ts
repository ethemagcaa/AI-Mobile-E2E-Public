import { invoke } from '@tauri-apps/api/core';
import { InstalledApp, DeviceActionResult } from '../types/device';

export class AppService {
  private static isTauri(): boolean {
    return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  }

  /**
   * Cihazda kurulu uygulamaları packageName listesiyle çeker.
   */
  static async listInstalledApps(deviceId: string, thirdPartyOnly = true): Promise<InstalledApp[]> {
    if (!this.isTauri()) return [];
    return await invoke<InstalledApp[]>('list_installed_apps', {
      deviceId,
      thirdPartyOnly,
    });
  }

  /**
   * Hedef uygulamayı package name üzerinden başlatır.
   */
  static async launchApp(deviceId: string, packageName: string, stopFirst = true): Promise<DeviceActionResult> {
    if (!this.isTauri()) {
      throw new Error('Tauri masaüstü ortamı tespit edilemedi.');
    }
    return await invoke<DeviceActionResult>('launch_app', {
      deviceId,
      packageName,
      stopFirst,
    });
  }

  /**
   * Hedef uygulamayı durdurur.
   */
  static async stopApp(deviceId: string, packageName: string): Promise<DeviceActionResult> {
    if (!this.isTauri()) {
      throw new Error('Tauri masaüstü ortamı tespit edilemedi.');
    }
    return await invoke<DeviceActionResult>('stop_app', {
      deviceId,
      packageName,
    });
  }

  /**
   * Cihaza APK dosyası yükler.
   */
  static async installApk(deviceId: string, apkPath: string): Promise<DeviceActionResult> {
    if (!this.isTauri()) {
      throw new Error('Tauri masaüstü ortamı tespit edilemedi.');
    }
    return await invoke<DeviceActionResult>('install_apk', {
      deviceId,
      apkPath,
    });
  }
}
