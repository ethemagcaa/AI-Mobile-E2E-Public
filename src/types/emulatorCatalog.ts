export type CatalogCategoryId = 'samsung' | 'google' | 'xiaomi' | 'other' | 'all';
export type ProfileType = 'official' | 'approximate';
export type FidelityLevel = 'official' | 'approximate' | 'functional_foldable' | 'remote_physical';
export type FrameType = 'squared_phone' | 'rounded_phone' | 'foldable_dual' | 'flip_vertical' | 'tablet_landscape';
export type DeviceFormFactor = 'phone' | 'foldable' | 'flip' | 'tablet';
export type PostureType = 'standard' | 'unfolded' | 'folded' | 'half_folded' | 'portrait';
export type ProfileLifecycleState = 'not_installed' | 'installed' | 'booting' | 'ready';

export interface CatalogCategory {
  id: string;
  name: string;
  brand: string;
  badge: string;
  description: string;
}

export interface DeviceResolution {
  width: number;
  height: number;
}

export interface DisplayConfiguration {
  width: number;
  height: number;
  densityDpi: number;
  aspectRatio: string;
}

export interface DeviceProfile {
  id: string;
  category: string;
  brand: string;
  modelName: string;
  marketingName: string;
  profileType: ProfileType;
  fidelityLevel: FidelityLevel;
  visualFrameId: string;
  frameAssetSource: string;
  frameType: FrameType;
  deviceFormFactor: DeviceFormFactor;
  supportedPostures: PostureType[];
  resolution: DeviceResolution;
  densityDpi: number;
  screenInches: number;
  aspectRatio: string;
  isFoldable?: boolean;
  outerResolution?: DeviceResolution;
  recommendedApi: number;
  recommendedAbi: string;
  recommendedSysImage: string;
  systemImageCompatibility: string[];
  devicePreset: string;
  defaultAvdName: string;
  displayConfigurations?: Record<string, DisplayConfiguration>;
  description: string;
}

export interface CatalogManifest {
  version: string;
  metadata: {
    title: string;
    description: string;
    totalProfiles: number;
  };
  categories: CatalogCategory[];
  profiles: DeviceProfile[];
}

export interface ProfileWithStatus extends DeviceProfile {
  status: ProfileLifecycleState;
  matchedAvdName?: string;
  runningDeviceId?: string;
  isBootCompleted?: boolean;
  currentPosture?: PostureType;
}

export interface ApkMetadata {
  filePath: string;
  fileName: string;
  fileSizeBytes: number;
  fileSizeFormatted: string;
  sha256Hash: string;
  packageName: string;
  versionName: string;
  versionCode: string;
  minSdk?: number;
  targetSdk?: number;
  applicationLabel?: string;
  addedAt?: string;
}

export interface ApkInstallResult {
  success: boolean;
  deviceId: string;
  packageName?: string;
  message: string;
  rawOutput?: string;
}
