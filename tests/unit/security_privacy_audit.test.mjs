import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { SessionStorageManager } from '../../src/services/sessionStorageManager.ts';
import { maskMsisdn, redactCredentialsInText } from '../../src/services/deepLinkExcelService.ts';
import {
  DEFAULT_GEMINI_MODEL,
  HEALTH_CHECK_IPC_TIMEOUT_MS,
  classifyGeminiError,
  extractSuggestedModelFromError,
  getGeminiApiKey,
  getGeminiModel,
  setGeminiModel,
} from '../../src/config/aiConfig.ts';

describe('Public Edition — Security & Privacy Safeguard Tests', () => {
  it('1. SessionStorageManager strips passwords, OTPs, and raw credentials from serialized checkpoints', () => {
    const fakeSession = {
      runId: 'RUN-PRIVACY-1',
      fileName: 'DemoShop.xlsx',
      targetApp: { appName: 'DemoShop', packageName: 'com.example.demoshop', platform: 'ANDROID' },
      status: 'RUNNING',
      startedAt: new Date().toISOString(),
      runtimeCredentials: {
        msisdn: '5550000002',
        password: 'SuperSecretPassword!',
        otp: '998877',
      },
      authConfig: {
        mode: 'LOGIN',
        password: 'AnotherSecretPassword!',
        otp: '112233',
      },
      testCases: [
        {
          id: 'DL_1',
          testCaseId: 'DL_1',
          name: 'Catalog Deep Link',
          status: 'PASS',
          targetDataPassword: 'RowSecretPassword!',
          deepLinkMeta: {
            targetData: '5550000002',
            targetDataPassword: 'RowSecretPassword!',
            expectedNotes: 'Catalog',
          },
        },
      ],
    };

    const sanitized = SessionStorageManager['createSanitizedSession'](fakeSession);
    const json = JSON.stringify(sanitized);

    assert.ok(!json.includes('SuperSecretPassword!'));
    assert.ok(!json.includes('AnotherSecretPassword!'));
    assert.ok(!json.includes('RowSecretPassword!'));
    assert.ok(!json.includes('998877'));
    assert.ok(!json.includes('112233'));
  });

  it('2. redactCredentialsInText masks phone numbers and credential assignments in log messages', () => {
    const raw = 'Login failed for 05550000002 with password=MySecret123 otp=654321';
    const clean = redactCredentialsInText(raw);
    assert.ok(!clean.includes('MySecret123'));
    assert.ok(!clean.includes('654321'));
    assert.equal(maskMsisdn('05550000002'), '555****002');
  });

  it('3. Frontend aiConfig never reads VITE_GEMINI_API_KEY and .env.example contains no VITE_ secret vars', () => {
    const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');
    assert.ok(!envExample.includes('VITE_GEMINI_API_KEY'));
    assert.ok(envExample.includes('GEMINI_API_KEY=your_gemini_api_key_here'));

    const aiConfigSource = fs.readFileSync(path.resolve(process.cwd(), 'src/config/aiConfig.ts'), 'utf8');
    assert.ok(!/\.\.[\\/]/.test(aiConfigSource), 'aiConfig must not reference sibling directories');
    assert.ok(!aiConfigSource.includes("localStorage.setItem('VITE_GEMINI_API_KEY"));
    assert.ok(!aiConfigSource.includes('metaEnv?.VITE_GEMINI_API_KEY'));

    const prev = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      assert.equal(getGeminiApiKey(), undefined);
    } finally {
      if (prev !== undefined) process.env.GEMINI_API_KEY = prev;
    }
  });

  it('4. Dynamic Gemini model configuration avoids retired defaults and extracts 404 replacement suggestions', () => {
    assert.equal(DEFAULT_GEMINI_MODEL, 'gemini-flash-latest');
    assert.notEqual(DEFAULT_GEMINI_MODEL, 'gemini-2.5-flash');

    const suggested = extractSuggestedModelFromError(
      'GEMINI_HTTP_404: {"error":{"code":404,"message":"This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-2.5-flash-lite."}}',
      'gemini-2.5-flash'
    );
    assert.equal(suggested, 'gemini-2.5-flash-lite');

    const prevModel = getGeminiModel();
    setGeminiModel('gemini-2.5-flash-lite');
    assert.equal(getGeminiModel(), 'gemini-2.5-flash-lite');
    setGeminiModel(prevModel);
  });

  it('5. classifyGeminiError accurately separates 401, 403, 404, 429, 5xx, DNS/TLS, and timeout errors', () => {
    assert.ok(HEALTH_CHECK_IPC_TIMEOUT_MS >= 40000, 'Frontend IPC timeout must exceed Rust attempt timeout');

    // Regression: "15000ms" contains "500" and MUST still classify as REQUEST_TIMEOUT, never 500/TRANSIENT
    const t1 = classifyGeminiError('REQUEST_TIMEOUT: Gemini health check timed out (15000ms)', 'gemini-flash-latest');
    assert.equal(t1.reason, 'REQUEST_TIMEOUT');
    assert.equal(t1.category, 'NETWORK');

    const t2 = classifyGeminiError('GEMINI_TIMEOUT: Backend request timed out after 20s (attempt 1).', 'gemini-flash-latest');
    assert.equal(t2.reason, 'REQUEST_TIMEOUT');

    assert.equal(classifyGeminiError('GEMINI_HTTP_401: API_KEY_INVALID', 'gemini-flash-latest').reason, 'INVALID_API_KEY');
    assert.equal(classifyGeminiError('GEMINI_HTTP_403: PERMISSION_DENIED', 'gemini-flash-latest').reason, 'FORBIDDEN');
    assert.equal(classifyGeminiError('GEMINI_HTTP_404: NOT_FOUND', 'gemini-2.5-flash').reason, 'MODEL_NOT_FOUND');
    assert.equal(classifyGeminiError('GEMINI_HTTP_429: RESOURCE_EXHAUSTED', 'gemini-flash-latest').reason, 'QUOTA_EXCEEDED');
    assert.equal(classifyGeminiError('GEMINI_HTTP_503: Service Unavailable', 'gemini-flash-latest').reason, 'TRANSIENT_PROVIDER_ERROR');
    assert.equal(classifyGeminiError('GEMINI_DNS_ERROR: DNS lookup failed', 'gemini-flash-latest').reason, 'NETWORK_ERROR');
    assert.equal(classifyGeminiError('GEMINI_TLS_ERROR: Certificate error', 'gemini-flash-latest').reason, 'NETWORK_ERROR');
  });
});
