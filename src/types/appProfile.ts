/**
 * AppProfile & Generic Automation Configuration
 * Fully configurable, vendor-agnostic mobile app profiles.
 */

export interface SelectorConfig {
  /** Text, content-desc, or resource-id tokens for the welcome/landing screen login trigger */
  welcomeLoginKeywords?: string[];
  /** Candidate resource IDs, hints, or labels for the username / email / phone input */
  userInputKeywords?: string[];
  /** Candidate resource IDs or labels for the password / OTP / PIN input */
  passwordOrOtpKeywords?: string[];
  /** Candidate resource IDs or labels for the primary submit / sign-in / continue button */
  submitButtonKeywords?: string[];
  /** Keywords or resource-id tokens indicating an authenticated dashboard / home screen */
  dashboardKeywords?: string[];
  /** Candidate selectors for opening the profile / account drawer */
  profileTriggerKeywords?: string[];
  /** Candidate selectors for logging out or switching accounts */
  logoutKeywords?: string[];
  /** Candidate selectors for confirming a logout modal dialog */
  logoutConfirmKeywords?: string[];
}

export interface DeepLinkConfig {
  /** Default custom URI scheme (e.g. "demoshop://") */
  defaultScheme?: string;
  /** Known universal App Link domains (e.g. ["demo.app.link", "demoshop.example.com"]) */
  shortLinkDomains?: string[];
  /** Whether to execute cold-start process isolation (am force-stop) before launching */
  coldStartIsolation?: boolean;
  /** Explicit destination Activity class if intent resolution is constrained */
  targetActivity?: string;
}

export interface AppProfile {
  profileId: string;
  appName: string;
  packageName: string;
  deepLinkConfig: DeepLinkConfig;
  selectors: SelectorConfig;
  isDefault?: boolean;
}

export const DEFAULT_GENERIC_PROFILE: AppProfile = {
  profileId: 'demoshop_sample_app',
  appName: 'DemoShop',
  packageName: 'com.example.demoshop',
  deepLinkConfig: {
    defaultScheme: 'demoshop://',
    shortLinkDomains: ['demoshop.example.com', 'demo.app.link'],
    coldStartIsolation: true,
  },
  selectors: {
    welcomeLoginKeywords: [
      'sign in',
      'log in',
      'login',
      'get started',
      'giriş yap',
      'giris yap',
      'giriş',
      'giris',
    ],
    userInputKeywords: [
      'username',
      'email',
      'phone',
      'phone_input',
      'user_id',
      'account',
      'telefon',
      'numara',
      'kullanıcı',
    ],
    passwordOrOtpKeywords: [
      'password',
      'passwd',
      'otp',
      'verification_code',
      'pin',
      'passcode',
      'şifre',
      'sifre',
      'doğrulama kodu',
      'kod',
    ],
    submitButtonKeywords: [
      'submit',
      'sign in',
      'log in',
      'continue',
      'verify',
      'confirm',
      'giriş yap',
      'giris yap',
      'devam',
      'devam et',
      'onayla',
    ],
    dashboardKeywords: [
      'dashboard',
      'home',
      'my account',
      'catalog',
      'orders',
      'cart',
      'profile',
      'settings',
      'ana sayfa',
      'hesabım',
      'siparişlerim',
      'sepet',
    ],
    profileTriggerKeywords: ['profile', 'account', 'my account', 'profil', 'hesabım'],
    logoutKeywords: ['sign out', 'log out', 'logout', 'switch account', 'çıkış yap', 'cikis yap', 'çıkış'],
    logoutConfirmKeywords: ['confirm', 'yes', 'sign out', 'ok', 'evet', 'onayla', 'çıkış'],
  },
  isDefault: true,
};
