import { ScreenModel } from '../../types/inspector';
import {
  TargetAppConfig,
  SessionDetectionState,
  AuthScreenState,
  LiveExecutionTraceItem,
} from '../../types/runner';
import { normalizeMsisdn } from '../deepLinkExcelService';

export interface AuthAdapterCallbacks {
  onLog?: (message: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void;
  onTrace?: (traceItem: LiveExecutionTraceItem) => void;
}

export interface AuthDriverBridge {
  inspectScreen(deviceId: string): Promise<ScreenModel>;
  tap(deviceId: string, x: number, y: number): Promise<void>;
  inputText(deviceId: string, text: string): Promise<void>;
  clearInput(deviceId: string, count?: number): Promise<void>;
  isKeyboardOpen(deviceId: string): Promise<boolean>;
  hideKeyboard(deviceId: string): Promise<void>;
  launchApp(deviceId: string, packageName: string, stopFirst?: boolean): Promise<void>;
  sleep(ms: number): Promise<void>;
}

export interface SessionInspectionResult {
  sessionState: SessionDetectionState;
  screenState: AuthScreenState;
  activeMsisdn?: string;
  maskedActiveMsisdn?: string;
  identityVerified: boolean;
  screen: ScreenModel;
  details: string;
}

export interface AccountEnsureRequirement {
  requiresLogin: boolean;
  authRequirementAmbiguous?: boolean;
  targetMsisdn?: string;
  targetPassword?: string;
}

export interface EnsureAccountResult {
  status:
    | 'NON_LOGIN_READY'
    | 'SESSION_REUSED'
    | 'LOGGED_IN_VERIFIED'
    | 'ACCOUNT_SWITCHED_VERIFIED'
    | 'LOGIN_FAILED'
    | 'AUTH_PREREQUISITE_BLOCKED'
    | 'DEVICE_SETUP_BLOCKED';
  screenState?: AuthScreenState;
  verifiedMsisdn?: string;
  maskedMsisdn?: string;
  missingUiStep?: string;
  message: string;
}

export interface AuthenticationAdapter {
  readonly adapterId: string;
  supportsPackage(packageName: string): boolean;
  resetCircuitBreaker?(): void;
  inspectSessionAndIdentity(
    deviceId: string,
    targetApp: TargetAppConfig,
    callbacks?: AuthAdapterCallbacks,
    expectedMsisdn?: string
  ): Promise<SessionInspectionResult>;
  logoutOrSwitchAccount(
    deviceId: string,
    targetApp: TargetAppConfig,
    currentScreen: ScreenModel,
    callbacks?: AuthAdapterCallbacks
  ): Promise<{ success: boolean; message: string; missingUiStep?: string; screen?: ScreenModel }>;
  loginWithCredentials(
    deviceId: string,
    targetApp: TargetAppConfig,
    credentials: { msisdn: string; maskedMsisdn: string; otpOrPassword?: string },
    initialScreen?: ScreenModel,
    callbacks?: AuthAdapterCallbacks
  ): Promise<{
    status: 'AUTHENTICATED_VERIFIED' | 'LOGIN_FAILED' | 'AUTH_PREREQUISITE_BLOCKED';
    verifiedMsisdn?: string;
    maskedVerifiedMsisdn?: string;
    missingUiStep?: string;
    message: string;
  }>;
  ensureAuthenticatedAccount(
    deviceId: string,
    targetApp: TargetAppConfig,
    requirement: AccountEnsureRequirement,
    callbacks?: AuthAdapterCallbacks
  ): Promise<EnsureAccountResult>;
}

/**
 * Extracts visible non-input numeric account/phone identifiers from a ScreenModel.
 * Excludes EditText fields by default so pre-filled login forms are not mistaken
 * for an active authenticated session.
 */
export function extractScreenMsisdns(
  screen: ScreenModel,
  options: { includeInputFields?: boolean } = {}
): string[] {
  const found = new Set<string>();
  const phoneRegex = /(?:\+\d{1,3}[\s.-]*)?\b(?:0[\s.-]*)?\(?(\d{3})\)?[\s.-]*(\d{3})[\s.-]*(\d{2})[\s.-]*(\d{2})\b/g;

  for (const el of screen.elements || []) {
    if (!options.includeInputFields) {
      const cls = (el.className || '').toLowerCase();
      if (cls.includes('edittext') || el.role === 'INPUT') {
        continue;
      }
    }

    const combined = `${el.text || ''} ${el.contentDescription || ''}`;
    let match: RegExpExecArray | null;
    phoneRegex.lastIndex = 0;
    while ((match = phoneRegex.exec(combined)) !== null) {
      const norm = normalizeMsisdn(`${match[1]}${match[2]}${match[3]}${match[4]}`);
      if (norm.length === 10) {
        found.add(norm);
      }
    }
  }

  return Array.from(found);
}

/**
 * Extracts visible email or username identifiers from non-input screen elements.
 */
export function extractScreenEmails(screen: ScreenModel): string[] {
  const found = new Set<string>();
  const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

  for (const el of screen.elements || []) {
    const cls = (el.className || '').toLowerCase();
    if (cls.includes('edittext') || el.role === 'INPUT') continue;
    const combined = `${el.text || ''} ${el.contentDescription || ''}`;
    let match: RegExpExecArray | null;
    emailRegex.lastIndex = 0;
    while ((match = emailRegex.exec(combined)) !== null) {
      found.add(match[0].toLowerCase());
    }
  }

  return Array.from(found);
}

import { GenericAuthAdapter } from './genericAuthAdapter';

export class AuthenticationAdapterRegistry {
  private static defaultGenericAdapter: AuthenticationAdapter | null = null;
  private static adapters: AuthenticationAdapter[] = [];
  private static customAdapter: AuthenticationAdapter | null = null;

  public static registerAdapter(adapter: AuthenticationAdapter): void {
    this.customAdapter = adapter;
  }

  public static addAdapter(adapter: AuthenticationAdapter): void {
    this.adapters = [adapter, ...this.adapters.filter((a) => a.adapterId !== adapter.adapterId)];
  }

  public static clearCustomAdapter(): void {
    this.customAdapter = null;
  }

  public static getAdapterForPackage(packageName: string): AuthenticationAdapter {
    if (this.customAdapter) {
      return this.customAdapter;
    }
    const matched = this.adapters.find((a) => a.supportsPackage(packageName));
    if (matched) return matched;
    if (!this.defaultGenericAdapter) {
      this.defaultGenericAdapter = new GenericAuthAdapter();
    }
    return this.defaultGenericAdapter;
  }
}
