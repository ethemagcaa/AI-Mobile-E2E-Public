import { invoke } from '@tauri-apps/api/core';
import catalogData from '../../config/emulator-catalog.json';
import {
  CatalogCategory,
  CatalogManifest,
  DeviceProfile,
  ProfileLifecycleState,
  ProfileWithStatus,
} from '../types/emulatorCatalog';
import { AvdInfo, EmulatorBootStatus } from '../types/emulator';
import { EmulatorService } from './emulatorService';

export class EmulatorCatalogService {
  private static manifest: CatalogManifest = catalogData as unknown as CatalogManifest;

  /**
   * Retrieves all catalog categories.
   */
  static getCategories(): CatalogCategory[] {
    return this.manifest.categories;
  }

  /**
   * Returns profiles decorated with real-time AVD disk & runtime status.
   */
  static async getProfilesWithStatus(
    categoryId?: string,
    searchQuery?: string
  ): Promise<ProfileWithStatus[]> {
    let installedAvds: AvdInfo[] = [];
    try {
      installedAvds = await EmulatorService.listAvds();
    } catch (e) {
      console.warn('[EmulatorCatalogService] Failed to list AVDs:', e);
    }

    const query = searchQuery ? searchQuery.trim().toLowerCase() : '';

    return this.manifest.profiles
      .filter((profile) => {
        if (categoryId && categoryId !== 'all' && profile.category !== categoryId) {
          return false;
        }
        if (query) {
          const matchName = profile.marketingName.toLowerCase().includes(query);
          const matchModel = profile.modelName.toLowerCase().includes(query);
          const matchBrand = profile.brand.toLowerCase().includes(query);
          const matchRes = `${profile.resolution.width}x${profile.resolution.height}`.includes(query);
          if (!matchName && !matchModel && !matchBrand && !matchRes) {
            return false;
          }
        }
        return true;
      })
      .map((profile) => {
        // Map to installed AVDs
        // Matching heuristic: defaultAvdName, modelName, or preset in AVD displayName
        const matched = installedAvds.find((avd) => {
          if (avd.name.toLowerCase() === profile.defaultAvdName.toLowerCase()) return true;
          if (avd.name.toLowerCase() === profile.id.toLowerCase().replace(/-/g, '_')) return true;
          if (avd.displayName.toLowerCase().includes(profile.modelName.toLowerCase())) return true;
          if (avd.deviceName && avd.deviceName.toLowerCase().includes(profile.modelName.toLowerCase())) return true;
          return false;
        });

        let status: ProfileLifecycleState = 'not_installed';
        let matchedAvdName: string | undefined = undefined;
        let runningDeviceId: string | undefined = undefined;
        let isBootCompleted = false;

        if (matched) {
          matchedAvdName = matched.name;
          if (matched.isRunning && matched.runningDeviceId) {
            runningDeviceId = matched.runningDeviceId;
            status = 'ready'; // tentatively, verified if boot completes
            isBootCompleted = true;
          } else {
            status = 'installed';
          }
        }

        return {
          ...profile,
          status,
          matchedAvdName,
          runningDeviceId,
          isBootCompleted,
        };
      });
  }

  /**
   * Checks the exact boot status for a running profile device ID.
   */
  static async verifyBootStatus(deviceId: string): Promise<EmulatorBootStatus> {
    return await EmulatorService.getBootStatus(deviceId);
  }

  /**
   * Creates an AVD specifically configured for this catalog profile.
   */
  static async createProfileAvd(
    profile: DeviceProfile,
    customName?: string,
    systemImage?: string
  ): Promise<string> {
    const avdName = customName || profile.defaultAvdName;
    const sysImage = systemImage || profile.recommendedSysImage;

    return await invoke<string>('create_profile_avd', {
      request: {
        name: avdName,
        systemImage: sysImage,
        devicePreset: profile.devicePreset || null,
        width: profile.resolution.width,
        height: profile.resolution.height,
        density: profile.densityDpi,
        displayName: profile.marketingName,
      },
    });
  }

  /**
   * Starts an emulator matching this profile.
   */
  static async startProfile(profile: ProfileWithStatus, headless: boolean = false): Promise<string> {
    const avdName = profile.matchedAvdName || profile.defaultAvdName;
    return await EmulatorService.startEmulator(avdName, headless);
  }

  /**
   * Finds a catalog profile by its unique ID.
   */
  static getProfileById(id: string): DeviceProfile | undefined {
    return this.manifest.profiles.find((p) => p.id === id);
  }

  /**
   * Matches a connected Device (emulator or physical) to a catalog profile.
   */
  static getProfileForDevice(device: any): DeviceProfile | null {
    if (!device) return null;

    const deviceName = (device.name || '').toLowerCase();
    const deviceModel = (device.model || '').toLowerCase();
    const deviceId = (device.id || '').toLowerCase();

    // 1. Exact defaultAvdName or id match
    for (const p of this.manifest.profiles) {
      if (deviceName.includes(p.defaultAvdName.toLowerCase())) return p;
      if (deviceModel.includes(p.modelName.toLowerCase())) return p;
    }

    // 2. Specific brand & form-factor heuristics
    if (deviceName.includes('fold') || deviceModel.includes('fold')) {
      return this.manifest.profiles.find((p) => p.id === 'samsung-galaxy-z-fold5') || null;
    }
    if (deviceName.includes('flip') || deviceModel.includes('flip')) {
      return this.manifest.profiles.find((p) => p.id === 'samsung-galaxy-z-flip5') || null;
    }
    if (deviceName.includes('ultra') || deviceModel.includes('ultra')) {
      return this.manifest.profiles.find((p) => p.id === 'samsung-galaxy-s24-ultra') || null;
    }
    if (deviceName.includes('tablet') || (device.screenWidth && device.screenHeight && device.screenWidth > device.screenHeight)) {
      return this.manifest.profiles.find((p) => p.id === 'other-tablet-10-inch') || null;
    }
    if (deviceName.includes('pixel_8') || deviceId.includes('5554')) {
      return this.manifest.profiles.find((p) => p.id === 'google-pixel-8') || null;
    }

    // 3. Fallback: match by resolution or default phone
    const resMatched = this.manifest.profiles.find(
      (p) => p.resolution.width === device.screenWidth && p.resolution.height === device.screenHeight
    );
    if (resMatched) return resMatched;

    return this.manifest.profiles.find((p) => p.id === 'google-pixel-8') || this.manifest.profiles[0];
  }

  /**
   * Sets the hardware foldable posture on the active emulator (unfolded, folded, half_folded).
   */
  static async setPosture(deviceId: string, posture: string): Promise<string> {
    return await invoke<string>('set_emulator_posture', {
      deviceId,
      posture,
    });
  }

  /**
   * Stops a running profile emulator.
   */
  static async stopProfile(profile: ProfileWithStatus): Promise<string> {
    if (!profile.runningDeviceId) {
      throw new Error(`Profile '${profile.modelName}' aktif bir cihaza bağlı değil.`);
    }
    return await EmulatorService.stopEmulator(profile.runningDeviceId);
  }
}
