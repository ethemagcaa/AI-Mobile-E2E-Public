import { invoke } from '@tauri-apps/api/core';

export type DevicePlatform = 'ANDROID' | 'IOS';
export type DeviceConnectionType = 'PHYSICAL_USB' | 'LOCAL_EMULATOR' | 'REMOTE_CLOUD_HOST';

export interface DeviceDriverSummary {
  deviceId: string;
  platform: DevicePlatform;
  connectionType: DeviceConnectionType;
  name: string;
  model: string;
  osVersion: string;
  isReady: boolean;
  capabilities: string[];
}

export interface DriverOpenUriResult {
  success: boolean;
  uri: string;
  resolvedIdentifier?: string;
  latencyMs: number;
  message: string;
}

/**
 * Universal Mobile Device Driver Interface.
 *
 * Provides a platform-neutral execution layer for:
 * 1. Physical Android devices (USB / Wi-Fi ADB)
 * 2. Local Android Virtual Devices (AVD / QEMU)
 * 3. Remote iOS test runners (WebDriverAgent on macOS host / cloud farm)
 */
export interface DeviceDriver {
  platform: DevicePlatform;
  connectionType: DeviceConnectionType;
  deviceId: string;

  getSummary(): Promise<DeviceDriverSummary>;
  captureScreenshot(): Promise<string>;
  tap(x: number, y: number): Promise<boolean>;
  swipe(x1: number, y1: number, x2: number, y2: number, durationMs?: number): Promise<boolean>;
  inputText(text: string): Promise<boolean>;
  launchApp(appIdentifier: string): Promise<boolean>;
  terminateApp(appIdentifier: string): Promise<boolean>;
  openUri(uri: string): Promise<DriverOpenUriResult>;
}

/**
 * Driver for Physical Android Hardware via ADB
 */
export class AndroidPhysicalDriver implements DeviceDriver {
  platform: DevicePlatform = 'ANDROID';
  connectionType: DeviceConnectionType = 'PHYSICAL_USB';
  deviceId: string;

  constructor(deviceId: string) {
    this.deviceId = deviceId;
  }

  async getSummary(): Promise<DeviceDriverSummary> {
    return {
      deviceId: this.deviceId,
      platform: 'ANDROID',
      connectionType: 'PHYSICAL_USB',
      name: `Physical Android (${this.deviceId})`,
      model: 'Android Device',
      osVersion: 'Android OS',
      isReady: true,
      capabilities: ['ADB_SHELL', 'SCREENCAP', 'UIAUTOMATOR', 'AGENT_SNAPSHOT', 'INTENT_RESOLUTION'],
    };
  }

  async captureScreenshot(): Promise<string> {
    const res = await invoke<{ imageBase64: string }>('capture_screen', { deviceId: this.deviceId });
    return res.imageBase64;
  }

  async tap(x: number, y: number): Promise<boolean> {
    const res = await invoke<{ success: boolean }>('device_tap', { deviceId: this.deviceId, x, y });
    return res.success;
  }

  async swipe(x1: number, y1: number, x2: number, y2: number, durationMs: number = 300): Promise<boolean> {
    const res = await invoke<{ success: boolean }>('device_swipe', { deviceId: this.deviceId, x1, y1, x2, y2, durationMs });
    return res.success;
  }

  async inputText(text: string): Promise<boolean> {
    const res = await invoke<{ success: boolean }>('device_input_text', { deviceId: this.deviceId, text });
    return res.success;
  }

  async launchApp(appIdentifier: string): Promise<boolean> {
    const res = await invoke<{ success: boolean }>('launch_app', { deviceId: this.deviceId, packageName: appIdentifier });
    return res.success;
  }

  async terminateApp(appIdentifier: string): Promise<boolean> {
    const res = await invoke<{ success: boolean }>('stop_app', { deviceId: this.deviceId, packageName: appIdentifier });
    return res.success;
  }

  async openUri(uri: string): Promise<DriverOpenUriResult> {
    const start = Date.now();
    try {
      const res = await invoke<any>('test_deep_link', {
        request: {
          deviceId: this.deviceId,
          uri,
          expectedPackage: '',
        },
      });
      return {
        success: res.status === 'PASS',
        uri,
        resolvedIdentifier: res.resolvedPackage,
        latencyMs: Date.now() - start,
        message: res.details,
      };
    } catch (e: any) {
      return {
        success: false,
        uri,
        latencyMs: Date.now() - start,
        message: String(e),
      };
    }
  }
}

/**
 * Driver for Local Android Virtual Devices (AVD) running via QEMU / WHPX
 */
export class AndroidEmulatorDriver implements DeviceDriver {
  platform: DevicePlatform = 'ANDROID';
  connectionType: DeviceConnectionType = 'LOCAL_EMULATOR';
  deviceId: string;
  avdName?: string;

  constructor(deviceId: string, avdName?: string) {
    this.deviceId = deviceId;
    this.avdName = avdName;
  }

  async getSummary(): Promise<DeviceDriverSummary> {
    return {
      deviceId: this.deviceId,
      platform: 'ANDROID',
      connectionType: 'LOCAL_EMULATOR',
      name: `Virtual Device (${this.avdName || this.deviceId})`,
      model: this.avdName || 'AVD Emulator',
      osVersion: 'Android Virtual Device',
      isReady: true,
      capabilities: ['ADB_SHELL', 'EMU_CONSOLE', 'SCREENCAP', 'UIAUTOMATOR', 'INTENT_RESOLUTION'],
    };
  }

  async captureScreenshot(): Promise<string> {
    const res = await invoke<{ imageBase64: string }>('capture_screen', { deviceId: this.deviceId });
    return res.imageBase64;
  }

  async tap(x: number, y: number): Promise<boolean> {
    const res = await invoke<{ success: boolean }>('device_tap', { deviceId: this.deviceId, x, y });
    return res.success;
  }

  async swipe(x1: number, y1: number, x2: number, y2: number, durationMs: number = 300): Promise<boolean> {
    const res = await invoke<{ success: boolean }>('device_swipe', { deviceId: this.deviceId, x1, y1, x2, y2, durationMs });
    return res.success;
  }

  async inputText(text: string): Promise<boolean> {
    const res = await invoke<{ success: boolean }>('device_input_text', { deviceId: this.deviceId, text });
    return res.success;
  }

  async launchApp(appIdentifier: string): Promise<boolean> {
    const res = await invoke<{ success: boolean }>('launch_app', { deviceId: this.deviceId, packageName: appIdentifier });
    return res.success;
  }

  async terminateApp(appIdentifier: string): Promise<boolean> {
    const res = await invoke<{ success: boolean }>('stop_app', { deviceId: this.deviceId, packageName: appIdentifier });
    return res.success;
  }

  async openUri(uri: string): Promise<DriverOpenUriResult> {
    const start = Date.now();
    try {
      const res = await invoke<any>('test_deep_link', {
        request: {
          deviceId: this.deviceId,
          uri,
          expectedPackage: '',
        },
      });
      return {
        success: res.status === 'PASS',
        uri,
        resolvedIdentifier: res.resolvedPackage,
        latencyMs: Date.now() - start,
        message: res.details,
      };
    } catch (e: any) {
      return {
        success: false,
        uri,
        latencyMs: Date.now() - start,
        message: String(e),
      };
    }
  }
}

/**
 * Future Remote iOS Driver Contract.
 *
 * iOS execution cannot run natively on Windows host OS due to Apple Darwin/Metal
 * kernel constraints and licensing.
 * This class implements the complete remote client protocol to communicate with
 * a macOS host or cloud farm running WebDriverAgent (WDA).
 */
export interface IOSRemoteConfig {
  macHostUrl: string; // e.g. "http://example-mac-host.example:8100"
  wdaPort: number;
  deviceUdid: string;
  bundleId: string;
  authToken?: string;
}

export class FutureIOSRemoteDriver implements DeviceDriver {
  platform: DevicePlatform = 'IOS';
  connectionType: DeviceConnectionType = 'REMOTE_CLOUD_HOST';
  deviceId: string;
  config: IOSRemoteConfig;

  constructor(config: IOSRemoteConfig) {
    this.deviceId = config.deviceUdid;
    this.config = config;
  }

  async getSummary(): Promise<DeviceDriverSummary> {
    return {
      deviceId: this.config.deviceUdid,
      platform: 'IOS',
      connectionType: 'REMOTE_CLOUD_HOST',
      name: `Remote iOS Device (${this.config.deviceUdid})`,
      model: 'Apple iPhone / iPad',
      osVersion: 'iOS Remote WDA',
      isReady: false,
      capabilities: ['WDA_REST', 'XCTEST_HIERARCHY', 'UNIVERSAL_LINKS', 'REMOTE_SCREENSHOT'],
    };
  }

  private getHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.config.authToken) {
      headers['Authorization'] = `Bearer ${this.config.authToken}`;
    }
    return headers;
  }

  async captureScreenshot(): Promise<string> {
    const url = `${this.config.macHostUrl}/screenshot`;
    const res = await fetch(url, { headers: this.getHeaders() });
    const json = await res.json();
    return `data:image/png;base64,${json.value}`;
  }

  async tap(x: number, y: number): Promise<boolean> {
    const url = `${this.config.macHostUrl}/session/${this.config.deviceUdid}/wda/touch/perform`;
    const res = await fetch(url, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({
        actions: [{ action: 'tap', options: { x, y } }],
      }),
    });
    return res.ok;
  }

  async swipe(x1: number, y1: number, x2: number, y2: number, durationMs: number = 300): Promise<boolean> {
    const url = `${this.config.macHostUrl}/session/${this.config.deviceUdid}/wda/dragfromtoforduration`;
    const res = await fetch(url, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({
        fromX: x1,
        fromY: y1,
        toX: x2,
        toY: y2,
        duration: durationMs / 1000,
      }),
    });
    return res.ok;
  }

  async inputText(text: string): Promise<boolean> {
    const url = `${this.config.macHostUrl}/session/${this.config.deviceUdid}/wda/keys`;
    const res = await fetch(url, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ value: Array.from(text) }),
    });
    return res.ok;
  }

  async launchApp(appIdentifier: string): Promise<boolean> {
    const url = `${this.config.macHostUrl}/session/${this.config.deviceUdid}/wda/apps/launch`;
    const res = await fetch(url, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ bundleId: appIdentifier || this.config.bundleId }),
    });
    return res.ok;
  }

  async terminateApp(appIdentifier: string): Promise<boolean> {
    const url = `${this.config.macHostUrl}/session/${this.config.deviceUdid}/wda/apps/terminate`;
    const res = await fetch(url, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ bundleId: appIdentifier || this.config.bundleId }),
    });
    return res.ok;
  }

  async openUri(uri: string): Promise<DriverOpenUriResult> {
    const start = Date.now();
    try {
      const url = `${this.config.macHostUrl}/session/${this.config.deviceUdid}/url`;
      const res = await fetch(url, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({ url: uri }),
      });
      return {
        success: res.ok,
        uri,
        latencyMs: Date.now() - start,
        message: res.ok ? 'Universal Link / URL açıldı' : `Hata: ${res.statusText}`,
      };
    } catch (e: any) {
      return {
        success: false,
        uri,
        latencyMs: Date.now() - start,
        message: `Remote macOS bağlantı hatası: ${String(e)}`,
      };
    }
  }
}
