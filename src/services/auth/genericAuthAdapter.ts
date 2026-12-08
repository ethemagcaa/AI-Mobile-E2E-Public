import { invoke } from '@tauri-apps/api/core';
import { ScreenModel, UIElement } from '../../types/inspector';
import {
  TargetAppConfig,
  SessionDetectionState,
  AuthScreenState,
} from '../../types/runner';
import { AppProfile, DEFAULT_GENERIC_PROFILE } from '../../types/appProfile';
import { AppProfileRegistry } from '../appProfile/appProfileRegistry';
import { normalizeTurkishText } from '../excelService';
import { maskMsisdn, normalizeMsisdn } from '../deepLinkExcelService';
import {
  AuthenticationAdapter,
  AuthAdapterCallbacks,
  AuthDriverBridge,
  SessionInspectionResult,
  AccountEnsureRequirement,
  EnsureAccountResult,
  extractScreenMsisdns,
  extractScreenEmails,
} from './authenticationAdapter';

const DEFAULT_TAURI_BRIDGE: AuthDriverBridge = {
  async inspectScreen(deviceId: string): Promise<ScreenModel> {
    return invoke<ScreenModel>('inspect_screen', { deviceId });
  },
  async tap(deviceId: string, x: number, y: number): Promise<void> {
    await invoke('device_tap', { deviceId, x: Math.round(x), y: Math.round(y) });
  },
  async inputText(deviceId: string, text: string): Promise<void> {
    await invoke('device_input_text', { deviceId, text });
  },
  async clearInput(deviceId: string, count = 24): Promise<void> {
    await invoke('device_clear_input', { deviceId, count });
  },
  async isKeyboardOpen(deviceId: string): Promise<boolean> {
    return invoke<boolean>('is_keyboard_open', { deviceId }).catch(() => false);
  },
  async hideKeyboard(deviceId: string): Promise<void> {
    await invoke('hide_keyboard', { deviceId }).catch(() => undefined);
  },
  async launchApp(deviceId: string, packageName: string, stopFirst = false): Promise<void> {
    await invoke('launch_app', { deviceId, packageName, stopFirst });
  },
  async sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
  },
};

export interface GenericAuthAdapterOptions {
  profile?: AppProfile;
  driver?: AuthDriverBridge;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
}

interface CircuitBreakerState {
  key: string;
  status: 'LOGIN_FAILED' | 'AUTH_PREREQUISITE_BLOCKED';
  message: string;
  screenState: AuthScreenState;
}

/**
 * Vendor-agnostic, profile-driven Authentication Adapter.
 * Uses real Tauri ADB IPC commands (`inspect_screen`, `device_tap`, `device_input_text`,
 * `device_clear_input`, `is_keyboard_open`, `hide_keyboard`) and dynamic element bounds.
 * Never returns LOGGED_IN_VERIFIED without post-action UI state verification.
 */
export class GenericAuthAdapter implements AuthenticationAdapter {
  public readonly adapterId = 'generic_mobile_auth_adapter';
  protected profile: AppProfile;
  protected driver: AuthDriverBridge;
  protected pollIntervalMs: number;
  protected pollTimeoutMs: number;
  private circuitBreaker: CircuitBreakerState | null = null;

  constructor(optionsOrProfile?: GenericAuthAdapterOptions | AppProfile) {
    if (optionsOrProfile && 'profileId' in optionsOrProfile) {
      this.profile = optionsOrProfile;
      this.driver = DEFAULT_TAURI_BRIDGE;
      this.pollIntervalMs = 500;
      this.pollTimeoutMs = 10000;
    } else {
      const opts = optionsOrProfile || {};
      this.profile = opts.profile || AppProfileRegistry.getActiveProfile() || DEFAULT_GENERIC_PROFILE;
      this.driver = opts.driver || DEFAULT_TAURI_BRIDGE;
      this.pollIntervalMs = opts.pollIntervalMs ?? 500;
      this.pollTimeoutMs = opts.pollTimeoutMs ?? 10000;
    }
  }

  public supportsPackage(packageName: string): boolean {
    if (!packageName) return true;
    const registered = AppProfileRegistry.getProfileForPackage(packageName);
    return Boolean(registered) || this.profile.packageName === packageName || this.profile.isDefault === true;
  }

  public resetCircuitBreaker(): void {
    this.circuitBreaker = null;
  }

  protected getEffectiveProfile(packageName?: string): AppProfile {
    if (packageName) {
      const byPkg = AppProfileRegistry.getProfileForPackage(packageName);
      if (byPkg) return byPkg;
    }
    return this.profile || AppProfileRegistry.getActiveProfile() || DEFAULT_GENERIC_PROFILE;
  }

  protected emitLog(
    callbacks: AuthAdapterCallbacks | undefined,
    message: string,
    type: 'info' | 'success' | 'warning' | 'error' = 'info'
  ): void {
    callbacks?.onLog?.(message, type, 'AUTH');
  }

  protected computeCenter(el: UIElement): { x: number; y: number } {
    const [x1, y1, x2, y2] = el.bounds || [0, 0, 0, 0];
    if (x2 > x1 && y2 > y1) {
      return { x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2) };
    }
    return { x: Math.round(el.centerX || 0), y: Math.round(el.centerY || 0) };
  }

  protected findElementByKeywords(
    screen: ScreenModel,
    keywords: string[],
    options: { requireInput?: boolean; preferClickable?: boolean } = {}
  ): UIElement | undefined {
    if (!keywords || keywords.length === 0) return undefined;
    const normalizedKeywords = keywords.map((k) => normalizeTurkishText(k.toLowerCase()));

    let best: { el: UIElement; score: number } | undefined;

    for (const el of screen.elements || []) {
      if (el.visible === false) continue;
      const cls = (el.className || '').toLowerCase();
      const isInput = cls.includes('edittext') || el.role === 'INPUT';
      if (options.requireInput && !isInput) continue;

      const text = normalizeTurkishText((el.text || '').toLowerCase());
      const desc = normalizeTurkishText((el.contentDescription || '').toLowerCase());
      const resId = (el.resourceId || '').toLowerCase();

      let score = 0;
      for (const kw of normalizedKeywords) {
        if (!kw) continue;
        if (text === kw || desc === kw) score = Math.max(score, 100);
        else if (resId.includes(kw)) score = Math.max(score, 85);
        else if (text.includes(kw) || desc.includes(kw)) score = Math.max(score, 65);
      }

      if (score > 0) {
        if (options.preferClickable && el.clickable) score += 15;
        if (options.requireInput && isInput) score += 20;
        if (!best || score > best.score) {
          best = { el, score };
        }
      }
    }

    return best?.el;
  }

  public detectScreenState(
    screen: ScreenModel,
    profile: AppProfile,
    expectedAccount?: string
  ): {
    sessionState: SessionDetectionState;
    screenState: AuthScreenState;
    activeAccount?: string;
    identityVerified: boolean;
    reason: string;
  } {
    const selectors = profile.selectors;

    const otpOrPwdInput = this.findElementByKeywords(screen, selectors.passwordOrOtpKeywords || [], {
      requireInput: true,
    });
    const userInput = this.findElementByKeywords(screen, selectors.userInputKeywords || [], {
      requireInput: true,
    });
    const welcomeBtn = this.findElementByKeywords(screen, selectors.welcomeLoginKeywords || [], {
      preferClickable: true,
    });
    const dashboardMarker = this.findElementByKeywords(screen, selectors.dashboardKeywords || []);

    // 1. OTP / Password-only screen (no username input visible)
    if (otpOrPwdInput && !userInput && !dashboardMarker) {
      return {
        sessionState: 'AUTH_REQUIRED',
        screenState: 'OTP_FORM',
        identityVerified: false,
        reason: 'Password / OTP input field detected on screen.',
      };
    }

    // 2. Login form (username/email/phone input visible)
    if (userInput && !dashboardMarker) {
      return {
        sessionState: 'AUTH_REQUIRED',
        screenState: 'LOGIN_FORM',
        identityVerified: false,
        reason: 'Login form input field detected on screen.',
      };
    }

    // 3. Logged-out welcome / landing screen
    if (welcomeBtn && !dashboardMarker) {
      return {
        sessionState: 'AUTH_REQUIRED',
        screenState: 'LOGGED_OUT_WELCOME',
        identityVerified: false,
        reason: `Welcome sign-in control detected ("${welcomeBtn.text || welcomeBtn.contentDescription || welcomeBtn.resourceId}").`,
      };
    }

    // 4. Authenticated dashboard / home screen
    if (dashboardMarker) {
      const phones = extractScreenMsisdns(screen);
      const emails = extractScreenEmails(screen);
      const activeAccount = phones[0] || emails[0];

      if (!expectedAccount) {
        return {
          sessionState: 'AUTHENTICATED',
          screenState: activeAccount ? 'AUTHENTICATED_MATCHED' : 'AUTHENTICATED_UNKNOWN',
          activeAccount,
          identityVerified: true,
          reason: 'Authenticated dashboard marker detected.',
        };
      }

      const normExpectedPhone = normalizeMsisdn(expectedAccount);
      const normExpectedEmail = expectedAccount.trim().toLowerCase();

      if (activeAccount) {
        const matched =
          (normExpectedPhone.length === 10 && phones.includes(normExpectedPhone)) ||
          emails.includes(normExpectedEmail);
        return {
          sessionState: 'AUTHENTICATED',
          screenState: matched ? 'AUTHENTICATED_MATCHED' : 'AUTHENTICATED_DIFFERENT',
          activeAccount,
          identityVerified: matched,
          reason: matched
            ? 'Authenticated dashboard verified for requested account.'
            : 'Authenticated dashboard detected for a different account.',
        };
      }

      return {
        sessionState: 'AUTHENTICATED',
        screenState: 'AUTHENTICATED_UNKNOWN',
        identityVerified: false,
        reason: 'Dashboard detected, but active account identity could not be read from screen.',
      };
    }

    return {
      sessionState: 'SESSION_UNKNOWN',
      screenState: 'UNKNOWN_SCREEN',
      identityVerified: false,
      reason: 'Current screen did not match any configured AppProfile auth or dashboard selector.',
    };
  }

  protected async pollUntil<T>(
    predicate: () => Promise<T | undefined>,
    timeoutMs: number = this.pollTimeoutMs
  ): Promise<T | undefined> {
    const start = Date.now();
    while (true) {
      const res = await predicate();
      if (res !== undefined) return res;
      if (Date.now() - start >= timeoutMs) return undefined;
      await this.driver.sleep(this.pollIntervalMs);
    }
  }

  public async inspectSessionAndIdentity(
    deviceId: string,
    targetApp: TargetAppConfig,
    callbacks?: AuthAdapterCallbacks,
    expectedMsisdn?: string
  ): Promise<SessionInspectionResult> {
    const profile = this.getEffectiveProfile(targetApp.packageName);
    const screen = await this.driver.inspectScreen(deviceId);
    const detection = this.detectScreenState(screen, profile, expectedMsisdn);

    this.emitLog(callbacks, `[AUTH:INSPECT] ${detection.screenState} — ${detection.reason}`, 'info');

    return {
      sessionState: detection.sessionState,
      screenState: detection.screenState,
      activeMsisdn: detection.activeAccount,
      maskedActiveMsisdn: detection.activeAccount ? maskMsisdn(detection.activeAccount) : undefined,
      identityVerified: detection.identityVerified,
      screen,
      details: `[${detection.screenState}] ${detection.reason}`,
    };
  }

  public async logoutOrSwitchAccount(
    deviceId: string,
    targetApp: TargetAppConfig,
    currentScreen: ScreenModel,
    callbacks?: AuthAdapterCallbacks
  ): Promise<{ success: boolean; message: string; missingUiStep?: string; screen?: ScreenModel }> {
    const profile = this.getEffectiveProfile(targetApp.packageName);
    let screen = currentScreen;

    let logoutBtn = this.findElementByKeywords(screen, profile.selectors.logoutKeywords || [], {
      preferClickable: true,
    });

    // If logout is inside a profile drawer/tab, try opening profile trigger first
    if (!logoutBtn && profile.selectors.profileTriggerKeywords?.length) {
      const profileBtn = this.findElementByKeywords(screen, profile.selectors.profileTriggerKeywords, {
        preferClickable: true,
      });
      if (profileBtn) {
        const pt = this.computeCenter(profileBtn);
        await this.driver.tap(deviceId, pt.x, pt.y);
        await this.driver.sleep(this.pollIntervalMs);
        screen = await this.driver.inspectScreen(deviceId);
        logoutBtn = this.findElementByKeywords(screen, profile.selectors.logoutKeywords || [], {
          preferClickable: true,
        });
      }
    }

    if (!logoutBtn) {
      return {
        success: false,
        missingUiStep: 'logout_button',
        message: 'Configured logout button selector was not found on screen.',
        screen,
      };
    }

    const pt = this.computeCenter(logoutBtn);
    await this.driver.tap(deviceId, pt.x, pt.y);
    this.emitLog(callbacks, '[AUTH:LOGOUT] Tapped configured logout control.', 'info');
    await this.driver.sleep(this.pollIntervalMs);

    // Handle optional logout confirmation dialog
    let postScreen = await this.driver.inspectScreen(deviceId);
    const confirmBtn = this.findElementByKeywords(
      postScreen,
      profile.selectors.logoutConfirmKeywords || [],
      { preferClickable: true }
    );
    if (confirmBtn) {
      const cPt = this.computeCenter(confirmBtn);
      await this.driver.tap(deviceId, cPt.x, cPt.y);
      await this.driver.sleep(this.pollIntervalMs);
      postScreen = await this.driver.inspectScreen(deviceId);
    }

    const postState = this.detectScreenState(postScreen, profile);
    const loggedOut =
      postState.screenState === 'LOGGED_OUT_WELCOME' ||
      postState.screenState === 'LOGIN_FORM';

    return {
      success: loggedOut,
      screen: postScreen,
      missingUiStep: loggedOut ? undefined : 'logout_verification',
      message: loggedOut
        ? `Logged out successfully (${postState.screenState}).`
        : `Logout could not be verified (current screen state: ${postState.screenState}).`,
    };
  }

  public async loginWithCredentials(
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
  }> {
    const profile = this.getEffectiveProfile(targetApp.packageName);
    let screen = initialScreen || (await this.driver.inspectScreen(deviceId));
    let state = this.detectScreenState(screen, profile, credentials.msisdn);

    // Step 1: If on welcome screen, tap welcome login trigger and wait for form
    if (state.screenState === 'LOGGED_OUT_WELCOME') {
      const welcomeBtn = this.findElementByKeywords(screen, profile.selectors.welcomeLoginKeywords || [], {
        preferClickable: true,
      });
      if (!welcomeBtn) {
        return {
          status: 'AUTH_PREREQUISITE_BLOCKED',
          missingUiStep: 'welcome_login_button',
          message: 'Welcome login button was not found via AppProfile selectors.',
        };
      }
      const wPt = this.computeCenter(welcomeBtn);
      await this.driver.tap(deviceId, wPt.x, wPt.y);
      this.emitLog(callbacks, '[AUTH:LOGIN] Tapped welcome login button; polling for login form.', 'info');

      const formScreen = await this.pollUntil(async () => {
        const snap = await this.driver.inspectScreen(deviceId);
        const st = this.detectScreenState(snap, profile, credentials.msisdn);
        if (st.screenState === 'LOGIN_FORM' || st.screenState === 'OTP_FORM') {
          return snap;
        }
        return undefined;
      });

      if (!formScreen) {
        return {
          status: 'LOGIN_FAILED',
          missingUiStep: 'login_form_transition',
          message: 'Login form did not appear after tapping welcome login button.',
        };
      }
      screen = formScreen;
      state = this.detectScreenState(screen, profile, credentials.msisdn);
    }

    // Step 2: Fill username / phone input on LOGIN_FORM
    if (state.screenState === 'LOGIN_FORM') {
      const userInput = this.findElementByKeywords(screen, profile.selectors.userInputKeywords || [], {
        requireInput: true,
      });
      if (!userInput) {
        return {
          status: 'AUTH_PREREQUISITE_BLOCKED',
          missingUiStep: 'user_input',
          message: 'Username/phone input field not found on screen.',
        };
      }

      const uPt = this.computeCenter(userInput);
      await this.driver.tap(deviceId, uPt.x, uPt.y);
      await this.driver.clearInput(deviceId, 24);
      await this.driver.inputText(deviceId, credentials.msisdn);
      this.emitLog(callbacks, `[AUTH:LOGIN] Entered masked account identifier (${credentials.maskedMsisdn}).`, 'info');

      // Fill password on same screen if both username & password inputs are co-located
      const inlinePasswordInput = this.findElementByKeywords(
        screen,
        profile.selectors.passwordOrOtpKeywords || [],
        { requireInput: true }
      );
      if (inlinePasswordInput && inlinePasswordInput.id !== userInput.id) {
        if (!credentials.otpOrPassword) {
          return {
            status: 'AUTH_PREREQUISITE_BLOCKED',
            missingUiStep: 'password_missing',
            message: 'Password/OTP input is visible on login form, but no credential was provided.',
          };
        }
        const pPt = this.computeCenter(inlinePasswordInput);
        await this.driver.tap(deviceId, pPt.x, pPt.y);
        await this.driver.clearInput(deviceId, 24);
        await this.driver.inputText(deviceId, credentials.otpOrPassword);
      }

      if (await this.driver.isKeyboardOpen(deviceId)) {
        await this.driver.hideKeyboard(deviceId);
      }

      const submitScreen = await this.driver.inspectScreen(deviceId);
      const submitBtn = this.findElementByKeywords(
        submitScreen,
        profile.selectors.submitButtonKeywords || [],
        { preferClickable: true }
      );
      if (!submitBtn) {
        return {
          status: 'LOGIN_FAILED',
          missingUiStep: 'submit_button',
          message: 'Submit button not found after entering credentials.',
        };
      }
      const sPt = this.computeCenter(submitBtn);
      await this.driver.tap(deviceId, sPt.x, sPt.y);
      this.emitLog(callbacks, '[AUTH:LOGIN] Tapped submit button.', 'info');
    }

    // Step 3: Poll for post-submit transition (OTP_FORM or AUTHENTICATED dashboard)
    const afterSubmit = await this.pollUntil(async () => {
      const snap = await this.driver.inspectScreen(deviceId);
      const st = this.detectScreenState(snap, profile, credentials.msisdn);
      if (
        st.screenState === 'OTP_FORM' ||
        st.sessionState === 'AUTHENTICATED'
      ) {
        return { snap, st };
      }
      return undefined;
    });

    if (!afterSubmit) {
      return {
        status: 'LOGIN_FAILED',
        missingUiStep: 'post_submit_verification',
        message: 'Post-login state could not be verified (neither OTP form nor authenticated dashboard appeared).',
      };
    }

    screen = afterSubmit.snap;
    state = afterSubmit.st;

    // Step 4: Two-step OTP / Password screen
    if (state.screenState === 'OTP_FORM') {
      if (!credentials.otpOrPassword) {
        return {
          status: 'AUTH_PREREQUISITE_BLOCKED',
          missingUiStep: 'otp_credential_missing',
          message: 'OTP/Password form appeared, but no OTP/password credential is available.',
        };
      }

      const otpInput = this.findElementByKeywords(screen, profile.selectors.passwordOrOtpKeywords || [], {
        requireInput: true,
      });
      if (!otpInput) {
        return {
          status: 'LOGIN_FAILED',
          missingUiStep: 'otp_input',
          message: 'OTP/Password input disappeared before entry.',
        };
      }
      const oPt = this.computeCenter(otpInput);
      await this.driver.tap(deviceId, oPt.x, oPt.y);
      await this.driver.inputText(deviceId, credentials.otpOrPassword);

      if (await this.driver.isKeyboardOpen(deviceId)) {
        await this.driver.hideKeyboard(deviceId);
      }

      const otpSubmitScreen = await this.driver.inspectScreen(deviceId);
      const otpSubmitBtn = this.findElementByKeywords(
        otpSubmitScreen,
        profile.selectors.submitButtonKeywords || [],
        { preferClickable: true }
      );
      if (otpSubmitBtn) {
        const osPt = this.computeCenter(otpSubmitBtn);
        await this.driver.tap(deviceId, osPt.x, osPt.y);
      }

      const verifiedAfterOtp = await this.pollUntil(async () => {
        const snap = await this.driver.inspectScreen(deviceId);
        const st = this.detectScreenState(snap, profile, credentials.msisdn);
        return st.sessionState === 'AUTHENTICATED' ? { snap, st } : undefined;
      });

      if (!verifiedAfterOtp) {
        return {
          status: 'LOGIN_FAILED',
          missingUiStep: 'post_otp_verification',
          message: 'Authentication could not be verified after OTP/Password submission.',
        };
      }
      state = verifiedAfterOtp.st;
    }

    // Step 5: Strict final verification (NEVER return AUTHENTICATED_VERIFIED unless dashboard confirmed)
    if (state.sessionState !== 'AUTHENTICATED') {
      return {
        status: 'LOGIN_FAILED',
        missingUiStep: 'final_session_verification',
        message: `Login ended in unverified state: ${state.screenState}.`,
      };
    }

    if (state.screenState === 'AUTHENTICATED_DIFFERENT') {
      return {
        status: 'LOGIN_FAILED',
        missingUiStep: 'account_mismatch',
        message: 'Authenticated session belongs to a different account than requested.',
      };
    }

    return {
      status: 'AUTHENTICATED_VERIFIED',
      verifiedMsisdn: state.activeAccount || credentials.msisdn,
      maskedVerifiedMsisdn: maskMsisdn(state.activeAccount || credentials.msisdn),
      message: `Login verified via GenericAuthAdapter (${state.screenState}).`,
    };
  }

  public async ensureAuthenticatedAccount(
    deviceId: string,
    targetApp: TargetAppConfig,
    requirement: AccountEnsureRequirement,
    callbacks?: AuthAdapterCallbacks
  ): Promise<EnsureAccountResult> {
    if (!requirement.requiresLogin) {
      return {
        status: 'NON_LOGIN_READY',
        message: 'Scenario does not require authentication.',
      };
    }

    const accountId = (requirement.targetMsisdn || '').trim();
    if (!accountId) {
      return {
        status: 'AUTH_PREREQUISITE_BLOCKED',
        screenState: 'UNKNOWN_SCREEN',
        missingUiStep: 'missing_account_credential',
        message: 'Scenario requires authentication, but no target account identifier was provided.',
      };
    }

    const masked = maskMsisdn(accountId);
    const cbKey = `${deviceId}::${targetApp.packageName}::${accountId}`;
    if (this.circuitBreaker && this.circuitBreaker.key === cbKey) {
      return {
        status: this.circuitBreaker.status,
        screenState: this.circuitBreaker.screenState,
        message: `[Circuit Breaker] Skipping repeated auth failure for ${masked}: ${this.circuitBreaker.message}`,
      };
    }

    const inspection = await this.inspectSessionAndIdentity(deviceId, targetApp, callbacks, accountId);

    // 1. Already authenticated with the right account
    if (
      inspection.sessionState === 'AUTHENTICATED' &&
      (inspection.screenState === 'AUTHENTICATED_MATCHED' || inspection.identityVerified)
    ) {
      this.circuitBreaker = null;
      return {
        status: 'SESSION_REUSED',
        screenState: inspection.screenState,
        verifiedMsisdn: inspection.activeMsisdn || accountId,
        maskedMsisdn: inspection.maskedActiveMsisdn || masked,
        message: `Existing authenticated session reused (${masked}).`,
      };
    }

    // 2. Ambiguous / unknown screen -> fail safely instead of pretending logged in
    if (inspection.screenState === 'UNKNOWN_SCREEN') {
      const msg = 'Authentication state is UNKNOWN_SCREEN; cannot verify or automate login safely.';
      this.circuitBreaker = {
        key: cbKey,
        status: 'AUTH_PREREQUISITE_BLOCKED',
        message: msg,
        screenState: 'UNKNOWN_SCREEN',
      };
      return {
        status: 'AUTH_PREREQUISITE_BLOCKED',
        screenState: 'UNKNOWN_SCREEN',
        missingUiStep: 'unknown_auth_screen',
        message: msg,
      };
    }

    // 3. Authenticated with a different account -> logout first, then login
    let screenForLogin = inspection.screen;
    let switchedAccount = false;

    if (
      inspection.screenState === 'AUTHENTICATED_DIFFERENT' ||
      inspection.screenState === 'AUTHENTICATED_UNKNOWN'
    ) {
      const logoutRes = await this.logoutOrSwitchAccount(deviceId, targetApp, inspection.screen, callbacks);
      if (!logoutRes.success) {
        this.circuitBreaker = {
          key: cbKey,
          status: 'AUTH_PREREQUISITE_BLOCKED',
          message: logoutRes.message,
          screenState: inspection.screenState,
        };
        return {
          status: 'AUTH_PREREQUISITE_BLOCKED',
          screenState: inspection.screenState,
          missingUiStep: logoutRes.missingUiStep,
          message: `Account switch blocked during logout: ${logoutRes.message}`,
        };
      }
      switchedAccount = true;
      screenForLogin = logoutRes.screen || (await this.driver.inspectScreen(deviceId));
    }

    // 4. Perform login and verify post-login UI state
    const loginRes = await this.loginWithCredentials(
      deviceId,
      targetApp,
      {
        msisdn: accountId,
        maskedMsisdn: masked,
        otpOrPassword: requirement.targetPassword,
      },
      screenForLogin,
      callbacks
    );

    if (loginRes.status === 'AUTHENTICATED_VERIFIED') {
      this.circuitBreaker = null;
      return {
        status: switchedAccount ? 'ACCOUNT_SWITCHED_VERIFIED' : 'LOGGED_IN_VERIFIED',
        screenState: 'AUTHENTICATED_MATCHED',
        verifiedMsisdn: loginRes.verifiedMsisdn,
        maskedMsisdn: loginRes.maskedVerifiedMsisdn,
        message: loginRes.message,
      };
    }

    this.circuitBreaker = {
      key: cbKey,
      status: loginRes.status,
      message: loginRes.message,
      screenState: 'UNKNOWN_SCREEN',
    };

    return {
      status: loginRes.status,
      screenState: 'UNKNOWN_SCREEN',
      missingUiStep: loginRes.missingUiStep,
      message: loginRes.message,
    };
  }
}
