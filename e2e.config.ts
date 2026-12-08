import type { E2EConfig } from 'e2e';
import { mobile } from '@e2e-dev/mobile';
import { google } from '@ai-sdk/google';

export default {
  projectId: 'ai-mobile-e2e',
  targets: [
    {
      name: 'android',
      engine: mobile({
        platform: 'android',
        device: process.env.DEVICE_ID || process.env.ANDROID_SERIAL,
      }),
      app: { bundleId: process.env.AUT_PACKAGE_NAME || 'com.android.settings' },
    },
  ],
  agents: {
    default: {
      model: google(process.env.E2E_AI_MODEL || process.env.GEMINI_MODEL || 'gemini-flash-latest'),
    },
  },
  tests: [
    'tests/**/*.e2e.ts',
    'tests/generated/**/*.e2e.ts',
  ],
  cache: {
    mode: 'off',
  },
  timeout: 180_000,
  actionTimeout: 60_000,
  assertionTimeout: 60_000,
  workers: 1,
} satisfies E2EConfig;
