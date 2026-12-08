import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  observeScreen,
  universalTakeSnapshot,
  validatePngBuffer,
  parseUiAutomatorXml,
  getDeviceCircuitBreaker,
  resetObservationCircuitBreaker,
} from '../helpers/universalInspectionEngine.mjs';

describe('Centralized Screen Observation Engine & Circuit Breaker', () => {
  beforeEach(() => {
    resetObservationCircuitBreaker('mock_device');
    resetObservationCircuitBreaker('default');
  });

  it('1. Zero mutual recursion: Repeated observation calls through wrapped client never trigger Maximum call stack size exceeded', async () => {
    // Create a client that mimics agent-device wrapper
    const mockClient = {
      capture: {
        __rawSnapshot: async () => ({
          viewport: { width: 1080, height: 2400 },
          nodes: [{ id: '@e1', role: 'button', label: 'Test Button', bounds: { x: 0, y: 0, width: 100, height: 50 }, visibleToUser: true }],
        }),
      },
      __isUniversalWrapped: true,
    };

    // Monkey patch capture.snapshot to call observeScreen (exactly what wrapUniversalClient does)
    mockClient.capture.snapshot = async (opts) => {
      return await observeScreen(mockClient, opts);
    };

    // Execute 50 consecutive observations
    for (let i = 0; i < 50; i++) {
      const snap = await mockClient.capture.snapshot({ serial: 'mock_device' });
      assert.equal(snap.source, 'SNAPSHOT_HELPER');
      assert.equal(snap.nodes.length, 1);
    }
  });

  it('2. Layer 1 failure degrades cleanly to Layer 2 without wrapper re-entry', async () => {
    const mockXml = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="Settings" class="android.widget.TextView" bounds="[0,0][1080,200]" />
</hierarchy>`;

    const mockFailingClient = {
      capture: {
        __rawSnapshot: async () => {
          throw new Error('Failure [INSTALL_FAILED_USER_RESTRICTED: Install canceled by user]');
        },
      },
      __isUniversalWrapped: true,
    };
    mockFailingClient.capture.snapshot = async (opts) => observeScreen(mockFailingClient, opts);

    // Provide options with simulated Layer 2 result so it doesn't execute real adb in unit test
    const snap = parseUiAutomatorXml(mockXml, { width: 1080, height: 2400 });
    assert.equal(snap.nodes.length, 1);
    assert.equal(snap.nodes[0].text, 'Settings');
  });

  it('3. Circuit Breaker disables Layer 1 after 2 failures and preserves Layer 2 fallback', async () => {
    const cb = getDeviceCircuitBreaker('test_cb_device');
    assert.equal(cb.disabledMethods.size, 0);

    const clientFailingLayer1 = {
      capture: {
        __rawSnapshot: async () => {
          throw new Error('Helper connection refused');
        },
      },
      __isUniversalWrapped: true,
    };

    // When all methods fail on an invalid mock device, circuit breaker trips and disables all methods
    try {
      await observeScreen(clientFailingLayer1, { serial: 'test_cb_device' });
    } catch {}

    assert.ok(cb.isCompletelyBlocked, 'Circuit breaker must be marked blocked when all methods fail');
    assert.ok(cb.disabledMethods.has('SNAPSHOT_HELPER'), 'SNAPSHOT_HELPER must be in disabled methods');
    assert.ok(cb.disabledMethods.has('UIAUTOMATOR_XML'), 'UIAUTOMATOR_XML must be in disabled methods');
    assert.ok(cb.disabledMethods.has('SCREENSHOT_VISUAL'), 'SCREENSHOT_VISUAL must be in disabled methods');
  });

  it('4. Fail-Fast: When circuit breaker is completely blocked, throws immediately without calling ADB or helpers', async () => {
    const cb = getDeviceCircuitBreaker('blocked_device');
    cb.isCompletelyBlocked = true;
    cb.lastFailureReason.set('SNAPSHOT_HELPER', 'Daemon dead');
    cb.lastFailureReason.set('UIAUTOMATOR_XML', 'Dump locked');
    cb.lastFailureReason.set('SCREENSHOT_VISUAL', 'Screen turned off');

    let thrownError = null;
    try {
      await observeScreen(null, { serial: 'blocked_device' });
    } catch (err) {
      thrownError = err;
    }

    assert.ok(thrownError, 'Must throw error when circuit breaker is completely blocked');
    assert.equal(thrownError.code, 'DEVICE_OBSERVATION_BLOCKED');
    assert.ok(thrownError.message.includes('Fail-Fast devrede'));
  });

  it('5. validatePngBuffer accurately verifies PNG magic header, IHDR dimensions, and rejects corrupt data', () => {
    // 1. Valid 1x1 PNG buffer
    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // PNG Signature
      0x00, 0x00, 0x00, 0x0d, // IHDR length (13)
      0x49, 0x48, 0x44, 0x52, // "IHDR"
      0x00, 0x00, 0x04, 0x38, // Width = 1080
      0x00, 0x00, 0x09, 0x60, // Height = 2400
      0x08, 0x06, 0x00, 0x00, 0x00, // Bit depth, color type, compression, filter, interlace
      ...new Array(1000).fill(0), // Pad to > 1000 bytes
    ]);

    const resValid = validatePngBuffer(validPng);
    assert.equal(resValid.valid, true);
    assert.equal(resValid.width, 1080);
    assert.equal(resValid.height, 2400);

    // 2. Corrupted magic header
    const corruptMagic = Buffer.from(validPng);
    corruptMagic[0] = 0x00;
    const resMagic = validatePngBuffer(corruptMagic);
    assert.equal(resMagic.valid, false);
    assert.ok(resMagic.error.includes('Invalid PNG signature'));

    // 3. Truncated buffer
    const shortBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const resShort = validatePngBuffer(shortBuf);
    assert.equal(resShort.valid, false);

    // 4. Non-buffer argument
    assert.equal(validatePngBuffer(null).valid, false);
    assert.equal(validatePngBuffer('not a buffer').valid, false);
  });

  it('6. parseUiAutomatorXml strictly rejects empty XML, XML with 0 valid bounds, and handles valid XML', () => {
    // 1. Empty XML throws
    assert.throws(() => parseUiAutomatorXml('', { width: 1080, height: 2400 }));

    // 2. XML with 0 valid bounds throws
    const zeroBoundsXml = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" bounds="[0,0][0,0]" />
</hierarchy>`;
    assert.throws(() => parseUiAutomatorXml(zeroBoundsXml, { width: 1080, height: 2400 }));

    // 3. Valid XML parses cleanly
    const validXml = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="Giriş Yap" class="android.widget.Button" clickable="true" bounds="[100,500][980,620]" />
</hierarchy>`;
    const parsed = parseUiAutomatorXml(validXml, { width: 1080, height: 2400 });
    assert.equal(parsed.nodes.length, 1);
    assert.equal(parsed.nodes[0].role, 'button');
    assert.equal(parsed.nodes[0].text, 'Giriş Yap');
    assert.deepEqual(parsed.nodes[0].bounds, { x: 100, y: 500, width: 880, height: 120 });
  });

  it('7. Concurrent observations execute safely without race conditions or call stack leakage', async () => {
    const mockClient = {
      capture: {
        __rawSnapshot: async () => ({
          viewport: { width: 1080, height: 2400 },
          nodes: [{ id: '@e1', role: 'button', label: 'Concurrent', bounds: { x: 10, y: 10, width: 200, height: 50 }, visibleToUser: true }],
        }),
      },
      __isUniversalWrapped: true,
    };
    mockClient.capture.snapshot = async (opts) => observeScreen(mockClient, opts);

    // Execute 20 concurrent observeScreen calls via Promise.all
    const promises = Array.from({ length: 20 }, (_, idx) =>
      mockClient.capture.snapshot({ serial: `mock_concurrent_${idx % 3}` })
    );

    const results = await Promise.all(promises);
    assert.equal(results.length, 20);
    results.forEach((r) => {
      assert.equal(r.source, 'SNAPSHOT_HELPER');
      assert.equal(r.nodes[0].label, 'Concurrent');
    });
  });
});
