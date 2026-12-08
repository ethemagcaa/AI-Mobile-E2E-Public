import { invoke } from '@tauri-apps/api/core';
import { AvdInfo, CreateAvdRequest, EmulatorBootStatus, EmulatorEnvironment } from '../types/emulator';

export class EmulatorService {
  /**
   * Inspects the host machine for Android SDK, emulator binary, and virtualization acceleration.
   */
  static async discoverEnvironment(): Promise<EmulatorEnvironment> {
    return await invoke<EmulatorEnvironment>('discover_emulator_environment');
  }

  /**
   * Lists all existing Android Virtual Devices (AVDs) and maps currently running emulator device IDs.
   */
  static async listAvds(): Promise<AvdInfo[]> {
    return await invoke<AvdInfo[]>('list_avds');
  }

  /**
   * Spawns an emulator instance in the background.
   */
  static async startEmulator(avdName: string, headless: boolean = false, gpu?: string): Promise<string> {
    return await invoke<string>('start_emulator', {
      avdName,
      headless,
      gpu: gpu || null,
    });
  }

  /**
   * Gracefully shuts down a running emulator via ADB emu kill.
   */
  static async stopEmulator(deviceId: string): Promise<string> {
    return await invoke<string>('stop_emulator', { deviceId });
  }

  /**
   * Polls the live boot status of an emulator instance.
   */
  static async getBootStatus(deviceId: string): Promise<EmulatorBootStatus> {
    return await invoke<EmulatorBootStatus>('get_emulator_boot_status', { deviceId });
  }

  /**
   * Creates a new AVD profile using avdmanager.
   */
  static async createAvd(request: CreateAvdRequest): Promise<string> {
    return await invoke<string>('create_avd', { request });
  }
}
