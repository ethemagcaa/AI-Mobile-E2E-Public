import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GenericAuthAdapter } from '../../src/services/auth/genericAuthAdapter.ts';
import { DEFAULT_GENERIC_PROFILE } from '../../src/types/appProfile.ts';

function makeElement(overrides = {}) {
  return {
    id: 'el-1',
    text: '',
    contentDescription: '',
    resourceId: '',
    className: 'android.widget.TextView',
    packageName: 'com.example.demoshop',
    clickable: false,
    enabled: true,
    focusable: false,
    focused: false,
    scrollable: false,
    selected: false,
    checked: false,
    bounds: [0, 0, 400, 100],
    centerX: 200,
    centerY: 50,
    visible: true,
    role: 'TEXT',
    ...overrides,
  };
}

function makeScreen(elements) {
  return {
    deviceId: 'emulator-5554',
    packageName: 'com.example.demoshop',
    screenWidth: 1080,
    screenHeight: 2400,
    timestamp: Date.now(),
    elementCount: elements.length,
    clickableElementCount: elements.filter((e) => e.clickable).length,
    scrollableElementCount: 0,
    rawXml: '<hierarchy />',
    xmlSizeBytes: 13,
    xmlHash: 'mock-hash',
    elements,
  };
}

function createMockDriver(screenSequence) {
  const calls = [];
  let idx = 0;

  const driver = {
    async inspectScreen(deviceId) {
      calls.push({ op: 'inspect_screen', deviceId });
      const current = screenSequence[Math.min(idx, screenSequence.length - 1)];
      if (idx < screenSequence.length - 1) idx++;
      return current;
    },
    async tap(deviceId, x, y) {
      calls.push({ op: 'device_tap', deviceId, x, y });
    },
    async inputText(deviceId, text) {
      calls.push({ op: 'device_input_text', deviceId, text });
    },
    async clearInput(deviceId, count) {
      calls.push({ op: 'device_clear_input', deviceId, count });
    },
    async isKeyboardOpen() {
      return true;
    },
    async hideKeyboard(deviceId) {
      calls.push({ op: 'hide_keyboard', deviceId });
    },
    async launchApp(deviceId, packageName, stopFirst) {
      calls.push({ op: 'launch_app', deviceId, packageName, stopFirst });
    },
    async sleep() {
      return;
    },
  };

  return { driver, calls };
}

const TARGET_APP = {
  appName: 'DemoShop',
  packageName: 'com.example.demoshop',
  platform: 'ANDROID',
};

describe('GenericAuthAdapter — Configurable Profile Authentication Tests', () => {
  it('1. Reuses already authenticated session when account identity matches', async () => {
    const dashboardScreen = makeScreen([
      makeElement({ id: 'e1', text: 'Dashboard', resourceId: 'com.example.demoshop:id/nav_dashboard' }),
      makeElement({ id: 'e2', text: '0555 000 00 02', resourceId: 'com.example.demoshop:id/account_phone' }),
    ]);

    const { driver, calls } = createMockDriver([dashboardScreen]);
    const adapter = new GenericAuthAdapter({
      profile: DEFAULT_GENERIC_PROFILE,
      driver,
      pollIntervalMs: 1,
      pollTimeoutMs: 5,
    });

    const res = await adapter.ensureAuthenticatedAccount('emulator-5554', TARGET_APP, {
      requiresLogin: true,
      targetMsisdn: '05550000002',
    });

    assert.equal(res.status, 'SESSION_REUSED');
    assert.equal(res.verifiedMsisdn, '5550000002');
    assert.equal(calls.filter((c) => c.op === 'device_tap').length, 0);
  });

  it('2. Performs welcome -> form -> keyboard dismiss -> submit -> post-login verification cleanly', async () => {
    const welcomeScreen = makeScreen([
      makeElement({
        id: 'w1',
        text: 'Sign In',
        clickable: true,
        bounds: [100, 1200, 980, 1340],
        centerX: 540,
        centerY: 1270,
        role: 'BUTTON',
      }),
    ]);

    const loginFormScreen = makeScreen([
      makeElement({
        id: 'i1',
        text: '',
        resourceId: 'com.example.demoshop:id/phone_input',
        className: 'android.widget.EditText',
        clickable: true,
        bounds: [100, 600, 980, 720],
        role: 'INPUT',
      }),
      makeElement({
        id: 'i2',
        text: '',
        resourceId: 'com.example.demoshop:id/password_input',
        className: 'android.widget.EditText',
        clickable: true,
        bounds: [100, 760, 980, 880],
        role: 'INPUT',
      }),
      makeElement({
        id: 's1',
        text: 'Continue',
        resourceId: 'com.example.demoshop:id/btn_submit',
        clickable: true,
        bounds: [100, 940, 980, 1060],
        role: 'BUTTON',
      }),
    ]);

    const verifiedDashboard = makeScreen([
      makeElement({ id: 'd1', text: 'My Account', resourceId: 'com.example.demoshop:id/tab_account' }),
      makeElement({ id: 'd2', text: '5550000002', resourceId: 'com.example.demoshop:id/user_phone' }),
    ]);

    const { driver, calls } = createMockDriver([
      welcomeScreen, // initial inspect
      loginFormScreen, // poll after welcome tap
      loginFormScreen, // inspect before submit tap
      verifiedDashboard, // post-submit verification
    ]);

    const adapter = new GenericAuthAdapter({
      profile: DEFAULT_GENERIC_PROFILE,
      driver,
      pollIntervalMs: 1,
      pollTimeoutMs: 20,
    });

    const res = await adapter.ensureAuthenticatedAccount('emulator-5554', TARGET_APP, {
      requiresLogin: true,
      targetMsisdn: '5550000002',
      targetPassword: 'DemoPassword123!',
    });

    assert.equal(res.status, 'LOGGED_IN_VERIFIED');
    assert.equal(res.verifiedMsisdn, '5550000002');
    assert.ok(calls.some((c) => c.op === 'device_tap' && c.x === 540 && c.y === 1270));
    assert.ok(calls.some((c) => c.op === 'device_input_text' && c.text === '5550000002'));
    assert.ok(calls.some((c) => c.op === 'hide_keyboard'));
    assert.ok(calls.some((c) => c.op === 'device_tap' && c.x === 540 && c.y === 1000));
  });

  it('3. NEVER returns LOGGED_IN_VERIFIED when screen stays unverified after submit', async () => {
    const loginFormScreen = makeScreen([
      makeElement({
        id: 'i1',
        resourceId: 'com.example.demoshop:id/username',
        className: 'android.widget.EditText',
        clickable: true,
        bounds: [100, 600, 980, 720],
        role: 'INPUT',
      }),
      makeElement({
        id: 's1',
        text: 'Submit',
        clickable: true,
        bounds: [100, 900, 980, 1020],
        role: 'BUTTON',
      }),
    ]);

    const errorScreen = makeScreen([
      makeElement({ id: 'err1', text: 'Invalid credentials', resourceId: 'com.example.demoshop:id/error_msg' }),
    ]);

    const { driver } = createMockDriver([loginFormScreen, loginFormScreen, errorScreen, errorScreen]);
    const adapter = new GenericAuthAdapter({
      profile: DEFAULT_GENERIC_PROFILE,
      driver,
      pollIntervalMs: 1,
      pollTimeoutMs: 5,
    });

    const res = await adapter.ensureAuthenticatedAccount('emulator-5554', TARGET_APP, {
      requiresLogin: true,
      targetMsisdn: '5550000002',
    });

    assert.equal(res.status, 'LOGIN_FAILED');
    assert.notEqual(res.status, 'LOGGED_IN_VERIFIED');
  });

  it('4. Blocks safely on UNKNOWN_SCREEN instead of fabricating authentication', async () => {
    const unknownScreen = makeScreen([
      makeElement({ id: 'u1', text: 'Maintenance Notice', resourceId: 'com.example.demoshop:id/banner' }),
    ]);

    const { driver } = createMockDriver([unknownScreen]);
    const adapter = new GenericAuthAdapter({
      profile: DEFAULT_GENERIC_PROFILE,
      driver,
      pollIntervalMs: 1,
      pollTimeoutMs: 5,
    });

    const res = await adapter.ensureAuthenticatedAccount('emulator-5554', TARGET_APP, {
      requiresLogin: true,
      targetMsisdn: '5550000002',
    });

    assert.equal(res.status, 'AUTH_PREREQUISITE_BLOCKED');
    assert.equal(res.screenState, 'UNKNOWN_SCREEN');
  });

  it('5. Switches account via logout + login when a different account is signed in', async () => {
    const differentAccountScreen = makeScreen([
      makeElement({ id: 'd1', text: 'Dashboard' }),
      makeElement({ id: 'd2', text: '5550000009' }),
      makeElement({ id: 'lo1', text: 'Sign Out', clickable: true, bounds: [100, 1800, 980, 1920], role: 'BUTTON' }),
    ]);
    const loginFormScreen = makeScreen([
      makeElement({
        id: 'i1',
        resourceId: 'com.example.demoshop:id/phone',
        className: 'android.widget.EditText',
        clickable: true,
        bounds: [100, 600, 980, 720],
        role: 'INPUT',
      }),
      makeElement({ id: 's1', text: 'Sign In', clickable: true, bounds: [100, 820, 980, 940], role: 'BUTTON' }),
    ]);
    const matchedScreen = makeScreen([
      makeElement({ id: 'd1', text: 'Dashboard' }),
      makeElement({ id: 'd2', text: '5550000002' }),
    ]);

    const { driver } = createMockDriver([
      differentAccountScreen, // initial inspect
      loginFormScreen, // inspect after logout tap
      loginFormScreen, // inspect before submit
      matchedScreen, // post-submit verification
    ]);

    const adapter = new GenericAuthAdapter({
      profile: DEFAULT_GENERIC_PROFILE,
      driver,
      pollIntervalMs: 1,
      pollTimeoutMs: 10,
    });

    const res = await adapter.ensureAuthenticatedAccount('emulator-5554', TARGET_APP, {
      requiresLogin: true,
      targetMsisdn: '5550000002',
    });

    assert.equal(res.status, 'ACCOUNT_SWITCHED_VERIFIED');
    assert.equal(res.verifiedMsisdn, '5550000002');
  });
});
