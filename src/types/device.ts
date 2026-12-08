export type ConnectionType = 'USB' | 'EMULATOR' | 'NETWORK';

export type DeviceStatus = 'CONNECTED' | 'UNAUTHORIZED' | 'OFFLINE' | 'BOOTLOADER' | 'UNKNOWN';

export interface Device {
  id: string;
  name: string;
  model: string;
  product?: string;
  device?: string;
  androidVersion: string;
  sdkVersion?: string;
  connectionType: ConnectionType;
  status: DeviceStatus;
  screenWidth: number;
  screenHeight: number;
}

export interface ScreenCaptureResult {
  deviceId: string;
  imageBase64: string;
  width: number;
  height: number;
  timestamp: number;
}

export interface ScreenRecordStatus {
  isRecording: boolean;
  deviceId?: string;
  startTime?: number;
  remotePath?: string;
}

export type StreamState = 'CONNECTING' | 'LIVE' | 'RECONNECTING' | 'STOPPED' | 'ERROR' | 'FALLBACK';

export interface StreamInfo {
  deviceId: string;
  wsUrl: string;
  wsPort: number;
  state: StreamState;
  width: number;
  height: number;
  bitRate: number;
  errorMessage?: string;
}

export interface AdbStatus {
  available: boolean;
  version?: string;
  adbPath?: string;
  errorMessage?: string;
}

export interface DeviceActionResult {
  success: boolean;
  action: string;
  message: string;
  command?: string;
  evidencePath?: string;
}

export interface InstalledApp {
  packageName: string;
  displayName?: string;
  isThirdParty: boolean;
}

export interface DeviceLogItem {
  id: string;
  time: string;
  msg: string;
  type: 'info' | 'success' | 'warning' | 'error';
  action?: string;
  deviceId?: string;
}

export type InspectionMethod = 'SNAPSHOT_HELPER' | 'UIAUTOMATOR_XML' | 'VISUAL_FALLBACK' | 'NONE';

export type SnapshotHelperStatus =
  | 'AVAILABLE'
  | 'REJECTED_USER_RESTRICTED'
  | 'REJECTED_STORAGE'
  | 'FAILED'
  | 'NOT_TESTED';

export interface DeviceSetupBlocker {
  code: string;
  title: string;
  description: string;
  remediation: string;
  severity: 'BLOCKER' | 'WARNING';
}

export interface ReadinessCheckItem {
  id: string;
  name: string;
  passed: boolean;
  status: 'PASS' | 'FAIL' | 'WARNING' | 'SKIPPED';
  message: string;
  details?: string;
}

export interface DeviceCapabilities {
  deviceId: string;
  manufacturer: string;
  brand: string;
  model: string;
  product?: string;
  deviceCode?: string;
  androidVersion: string;
  sdkVersion?: string;
  screenWidth: number;
  screenHeight: number;
  densityDpi: number;
  keyboardOpen: boolean;
  activeIme?: string;
  hasAdb: boolean;
  isAuthorized: boolean;
  canScreencap: boolean;
  canUiautomator: boolean;
  canInjectInput: boolean;
  snapshotHelperStatus: SnapshotHelperStatus;
  selectedInspectionMethod: InspectionMethod;
  blockers: DeviceSetupBlocker[];
  remediationSteps: string[];
}

export interface DeviceReadinessReport {
  deviceId: string;
  ready: boolean;
  targetPackage?: string;
  packageInstalled: boolean;
  selectedInspectionMethod: InspectionMethod;
  capabilities: DeviceCapabilities;
  blockers: DeviceSetupBlocker[];
  checks: ReadinessCheckItem[];
}



