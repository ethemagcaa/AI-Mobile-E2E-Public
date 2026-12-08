import { invoke } from '@tauri-apps/api/core';
import { ApkInstallResult, ApkMetadata } from '../types/emulatorCatalog';

const APP_LIBRARY_STORAGE_KEY = 'ai_mobile_app_library';

export class AppLibraryService {
  /**
   * Reads stored APK applications from local browser persistence.
   */
  static getStoredApps(): ApkMetadata[] {
    try {
      const data = localStorage.getItem(APP_LIBRARY_STORAGE_KEY);
      return data ? JSON.parse(data) : [];
    } catch (e) {
      console.warn('[AppLibraryService] Error reading stored apps:', e);
      return [];
    }
  }

  /**
   * Persists an inspected APK to the local library.
   */
  static addApp(app: ApkMetadata): ApkMetadata[] {
    const list = this.getStoredApps();
    const existingIndex = list.findIndex(
      (item) => item.filePath === app.filePath || (item.packageName === app.packageName && item.versionCode === app.versionCode)
    );

    const updatedApp = {
      ...app,
      addedAt: new Date().toISOString(),
    };

    if (existingIndex >= 0) {
      list[existingIndex] = updatedApp;
    } else {
      list.unshift(updatedApp);
    }

    try {
      localStorage.setItem(APP_LIBRARY_STORAGE_KEY, JSON.stringify(list));
    } catch (e) {
      console.error('[AppLibraryService] Failed to save app list:', e);
    }

    return list;
  }

  /**
   * Removes an APK entry from the library.
   */
  static removeApp(filePath: string): ApkMetadata[] {
    const list = this.getStoredApps().filter((item) => item.filePath !== filePath);
    try {
      localStorage.setItem(APP_LIBRARY_STORAGE_KEY, JSON.stringify(list));
    } catch (e) {
      console.error('[AppLibraryService] Failed to update app list:', e);
    }
    return list;
  }

  /**
   * Prompts user with native file dialog, then extracts metadata and SHA-256 hash.
   */
  static async pickAndInspectApk(): Promise<ApkMetadata | null> {
    const filePath = await invoke<string | null>('pick_apk_file');
    if (!filePath) {
      return null;
    }

    const metadata = await this.inspectApk(filePath);
    this.addApp(metadata);
    return metadata;
  }

  /**
   * Inspects an APK at a given path.
   */
  static async inspectApk(filePath: string): Promise<ApkMetadata> {
    return await invoke<ApkMetadata>('inspect_apk_metadata', { filePath });
  }

  /**
   * Installs an APK to the specified device/emulator with rich error diagnostics.
   */
  static async installApk(deviceId: string, filePath: string): Promise<ApkInstallResult> {
    return await invoke<ApkInstallResult>('install_apk_advanced', {
      deviceId,
      filePath,
    });
  }

  /**
   * Launches the application on the specified device.
   */
  static async launchApp(deviceId: string, packageName: string): Promise<any> {
    return await invoke('launch_app', {
      deviceId,
      packageName,
    });
  }
}
