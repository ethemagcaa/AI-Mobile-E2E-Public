export interface EmulatorEnvironment {
  isAvailable: boolean;
  sdkRoot?: string;
  emulatorPath?: string;
  avdmanagerPath?: string;
  sdkmanagerPath?: string;
  adbPath?: string;
  hardwareAccelAvailable: boolean;
  hardwareAccelDetails: string;
  installedSystemImages: string[];
}

export interface AvdInfo {
  name: string;
  displayName: string;
  apiLevel?: number;
  target?: string;
  abi?: string;
  skin?: string;
  deviceName?: string;
  screenWidth?: number;
  screenHeight?: number;
  density?: number;
  isRunning: boolean;
  runningDeviceId?: string;
  configPath?: string;
}

export interface EmulatorBootStatus {
  deviceId: string;
  isConnected: boolean;
  isBootCompleted: boolean;
  bootAnimStopped: boolean;
  state: 'ready' | 'booting' | 'offline' | string;
  avdName?: string;
}

export interface CreateAvdRequest {
  name: string;
  systemImage: string;
  devicePreset?: string;
}
