import { execSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Circuit breaker & state tracking per device serial
const circuitBreakers = new Map();

// Cache device viewport dimensions
const deviceViewports = new Map();

/**
 * Resolves ADB executable path reliably across Windows and Unix platforms.
 */
export function resolveAdbPath() {
  if (process.env.ADB_PATH && fs.existsSync(process.env.ADB_PATH)) {
    return process.env.ADB_PATH;
  }

  const candidates = [
    'C:\\adb\\adb.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk', 'platform-tools', 'adb.exe'),
    path.join(process.env.ANDROID_HOME || '', 'platform-tools', 'adb.exe'),
    path.join(process.env.ANDROID_SDK_ROOT || '', 'platform-tools', 'adb.exe'),
  ];

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }

  // Fallback to 'adb' from PATH
  return 'adb';
}

/**
 * Executes an ADB command for a specific device serial with safe buffer allocation (25MB default)
 * preventing ENOBUFS crashes on high-res modern devices.
 */
export function runAdb(serial, args, options = {}) {
  const adbPath = resolveAdbPath();
  const fullArgs = serial ? ['-s', serial, ...args] : args;

  try {
    const isBuffer = options.encoding === 'buffer';
    const stdout = execFileSync(adbPath, fullArgs, {
      encoding: isBuffer ? null : (options.encoding || 'utf8'),
      timeout: options.timeout || 10000,
      maxBuffer: options.maxBuffer || 25 * 1024 * 1024, // 25 MB safe buffer
      stdio: options.stdio || ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    return {
      success: true,
      stdout: isBuffer ? stdout : (stdout || '').toString().trim(),
      stderr: '',
    };
  } catch (err) {
    return {
      success: false,
      stdout: (err.stdout || '').toString().trim(),
      stderr: (err.stderr || err.message || '').toString().trim(),
      error: err,
    };
  }
}

/**
 * Captures raw screenshot buffer via `adb exec-out screencap -p` with disk fallback.
 */
export function captureDeviceScreenshotBuffer(serial = resolveDeviceSerial()) {
  const adbPath = resolveAdbPath();
  const fullArgs = serial ? ['-s', serial, 'exec-out', 'screencap', '-p'] : ['exec-out', 'screencap', '-p'];

  try {
    const buffer = execFileSync(adbPath, fullArgs, {
      encoding: null, // raw buffer
      timeout: 10000,
      maxBuffer: 25 * 1024 * 1024, // 25 MB
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const check = validatePngBuffer(buffer);
    if (check.valid) {
      return { success: true, buffer, width: check.width, height: check.height };
    }
  } catch (execErr) {
    // If exec-out fails or throws, try disk-based screencap fallback
  }

  // Fallback via disk
  try {
    const ts = Date.now();
    const remoteFile = `/data/local/tmp/sc_${ts}.png`;
    runAdb(serial, ['shell', 'screencap', '-p', remoteFile], { timeout: 8000 });
    const localDir = path.join(process.cwd(), '.e2e', 'temp');
    if (!fs.existsSync(localDir)) fs.mkdirSync(localDir, { recursive: true });
    const localFile = path.join(localDir, `sc_${ts}.png`);

    const pullRes = runAdb(serial, ['pull', remoteFile, localFile], { timeout: 8000 });
    runAdb(serial, ['shell', 'rm', '-f', remoteFile]);

    if (fs.existsSync(localFile)) {
      const buffer = fs.readFileSync(localFile);
      try { fs.unlinkSync(localFile); } catch {}
      const check = validatePngBuffer(buffer);
      if (check.valid) {
        return { success: true, buffer, width: check.width, height: check.height };
      }
    }
  } catch (diskErr) {}

  return { success: false, error: new Error(`Screenshot capture failed on device: ${serial}`) };
}

/**
 * Validates that a buffer contains a legitimate, uncorrupted PNG image.
 * Checks byte length, 8-byte PNG magic signature, and extracts width & height from IHDR.
 */
export function validatePngBuffer(buf) {
  if (!buf || !Buffer.isBuffer(buf) || buf.length < 1000) {
    return { valid: false, error: `Buffer is empty or too short (${buf ? buf.length : 0} bytes)` };
  }

  // PNG magic header: \x89 P N G \r \n \x1a \n (0x89 0x50 0x4E 0x47 0x0D 0x0A 0x1A 0x0A)
  const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== pngSig[i]) {
      return { valid: false, error: `Invalid PNG signature at offset ${i} (got 0x${buf[i].toString(16)})` };
    }
  }

  // IHDR chunk starts at byte 12: Length (4 bytes), Type "IHDR" (4 bytes), Width (4 bytes), Height (4 bytes)
  if (buf.length < 24) {
    return { valid: false, error: 'Buffer too short to read PNG IHDR chunk' };
  }

  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);

  if (width < 100 || height < 100) {
    return { valid: false, error: `Unreasonable dimensions in PNG IHDR: ${width}x${height}` };
  }

  return { valid: true, width, height };
}

/**
 * Resolves the target device serial dynamically from process environment or agent-device.
 */
export function resolveDeviceSerial() {
  return process.env.ANDROID_SERIAL || process.env.DEVICE_ID || '';
}

/**
 * Queries and caches device viewport dimensions via `wm size`.
 */
export function getDeviceViewport(serial = resolveDeviceSerial()) {
  if (serial && deviceViewports.has(serial)) {
    return deviceViewports.get(serial);
  }

  const defaultVp = { width: 1080, height: 2400 };
  if (!serial) return defaultVp;

  const res = runAdb(serial, ['shell', 'wm', 'size']);
  if (res.success && res.stdout) {
    // Matches "Physical size: 1080x2400" or "Override size: 1080x2400"
    const matches = [...res.stdout.matchAll(/(\d+)x(\d+)/g)];
    if (matches.length > 0) {
      const last = matches[matches.length - 1];
      const w = parseInt(last[1], 10);
      const h = parseInt(last[2], 10);
      if (w > 0 && h > 0) {
        const vp = { width: w, height: h };
        deviceViewports.set(serial, vp);
        return vp;
      }
    }
  }

  deviceViewports.set(serial, defaultVp);
  return defaultVp;
}

/**
 * Maps Android View class name to standardized semantic role.
 */
export function mapAndroidClassToRole(className = '', clickable = false, scrollable = false) {
  const lower = className.toLowerCase();

  if (lower.includes('edittext') || lower.includes('autocompletetextview')) {
    return 'textbox';
  }
  if (lower.includes('imagebutton')) {
    return 'button';
  }
  if (lower.includes('button')) {
    return 'button';
  }
  if (lower.includes('switch') || lower.includes('togglebutton')) {
    return 'switch';
  }
  if (lower.includes('checkbox')) {
    return 'checkbox';
  }
  if (lower.includes('radiobutton')) {
    return 'radio';
  }
  if (scrollable || lower.includes('recyclerview') || lower.includes('scrollview') || lower.includes('listview') || lower.includes('viewpager')) {
    return 'scroll-area';
  }
  if (clickable) {
    return 'button';
  }
  if (lower.includes('imageview')) {
    return 'image';
  }
  if (lower.includes('textview')) {
    return 'text';
  }
  if (lower.includes('layout') || lower.includes('viewgroup') || lower.includes('container') || lower.includes('panel')) {
    return 'group';
  }
  return 'generic';
}

/**
 * Parses UIAutomator bounds attribute: `[startX,startY][endX,endY]` into `{ x, y, width, height }`.
 */
export function parseBounds(boundsStr) {
  if (!boundsStr || typeof boundsStr !== 'string') {
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  const match = boundsStr.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
  if (!match) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  const x1 = parseInt(match[1], 10);
  const y1 = parseInt(match[2], 10);
  const x2 = parseInt(match[3], 10);
  const y2 = parseInt(match[4], 10);

  return {
    x: x1,
    y: y1,
    width: Math.max(0, x2 - x1),
    height: Math.max(0, y2 - y1),
  };
}

function decodeXmlEntities(s) {
  if (!s) return '';
  return s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * Parses raw XML from `uiautomator dump` into standardized snapshot format.
 */
export function parseUiAutomatorXml(xmlContent, defaultViewport) {
  if (!xmlContent || typeof xmlContent !== 'string') {
    throw new Error('XML content is empty or invalid');
  }

  const nodes = [];
  const nodeRegex = /<node\s+([^>]+?)\s*(\/?>)/g;
  let match;
  let elementIndex = 0;

  const rootViewport = defaultViewport || { width: 1080, height: 2400 };

  const attrRegex = /([a-zA-Z0-9_-]+)="([^"]*)"/g;

  while ((match = nodeRegex.exec(xmlContent)) !== null) {
    const rawAttrs = match[1];
    const attrs = {};
    let attrMatch;

    attrRegex.lastIndex = 0;
    while ((attrMatch = attrRegex.exec(rawAttrs)) !== null) {
      attrs[attrMatch[1]] = attrMatch[2];
    }

    const bounds = parseBounds(attrs.bounds);
    if (bounds.width <= 0 || bounds.height <= 0) {
      continue;
    }

    const text = decodeXmlEntities((attrs.text || '').trim());
    const contentDesc = decodeXmlEntities((attrs['content-desc'] || '').trim());
    const resourceId = (attrs['resource-id'] || '').trim();
    const className = (attrs['class'] || '').trim();
    const clickable = attrs.clickable === 'true';
    const scrollable = attrs.scrollable === 'true';
    const enabled = attrs.enabled !== 'false';
    const focused = attrs.focused === 'true';
    const checked = attrs.checked === 'true';
    const checkable = attrs.checkable === 'true';
    const password = attrs.password === 'true';

    const label = contentDesc || text || resourceId || '';
    const role = mapAndroidClassToRole(className, clickable, scrollable);

    elementIndex++;
    const node = {
      id: `@e${elementIndex}`,
      role,
      label,
      text,
      bounds,
      clickable,
      scrollable,
      enabled,
      focused,
      checked: checkable ? checked : undefined,
      password: password || undefined,
      resourceId: resourceId || undefined,
      className: className || undefined,
      contentDesc: contentDesc || undefined,
      visibleToUser: true,
    };

    nodes.push(node);
  }

  if (nodes.length === 0) {
    throw new Error('parseUiAutomatorXml found 0 valid elements with positive dimensions in XML');
  }

  return {
    viewport: rootViewport,
    nodes,
    rawXml: xmlContent,
  };
}

/**
 * Layer 2: Captures UI hierarchy directly via native Android `uiautomator dump`.
 * Completely isolated from agent-device, working universally across all OEMs.
 */
export async function captureUiAutomatorSnapshot(serial = resolveDeviceSerial()) {
  const ts = Date.now();
  const candidates = [
    `/data/local/tmp/dump_${ts}.xml`,
    `/sdcard/window_dump_${ts}.xml`,
  ];

  let rawXml = '';

  for (const targetPath of candidates) {
    // 1. Remove stale probe
    runAdb(serial, ['shell', 'rm', '-f', targetPath]);

    // 2. Execute uiautomator dump
    const dumpRes = runAdb(serial, ['shell', 'uiautomator', 'dump', targetPath], { timeout: 8000 });
    const dumpOut = (dumpRes.stdout + ' ' + dumpRes.stderr).toLowerCase();
    const dumpOk = dumpRes.success || dumpOut.includes('ui hierchary dumped to') || dumpOut.includes('dumped to');

    if (!dumpOk) {
      continue;
    }

    // 3. Read dump file contents via cat
    const catRes = runAdb(serial, ['shell', 'cat', targetPath], { timeout: 8000, maxBuffer: 10 * 1024 * 1024 });
    // 4. Clean up probe
    runAdb(serial, ['shell', 'rm', '-f', targetPath]);

    if (catRes.success && catRes.stdout && catRes.stdout.includes('<hierarchy') && catRes.stdout.includes('</hierarchy>')) {
      rawXml = catRes.stdout;
      break;
    }
  }

  if (!rawXml || rawXml.length < 150) {
    throw new Error(`[UIAUTOMATOR_DUMP_FAILED] Native uiautomator dump failed to extract valid XML hierarchy on device: ${serial}`);
  }

  const xmlStart = rawXml.indexOf('<?xml') !== -1 ? rawXml.indexOf('<?xml') : rawXml.indexOf('<hierarchy');
  const cleanXml = rawXml.slice(Math.max(0, xmlStart));
  const viewport = getDeviceViewport(serial);

  return parseUiAutomatorXml(cleanXml, viewport);
}

/**
 * Layer 3: Visual fallback descriptor.
 * Captures screenshot with PNG verification and provides a valid envelope with viewport.
 */
export async function captureVisualFallbackSnapshot(serial = resolveDeviceSerial()) {
  const scRes = captureDeviceScreenshotBuffer(serial);
  if (!scRes.success || !scRes.buffer) {
    throw new Error(`[VISUAL_FALLBACK_FAILED] Screenshot capture failed on device: ${serial} (${scRes.error?.message || 'Buffer error'})`);
  }

  const viewport = {
    width: scRes.width || getDeviceViewport(serial).width,
    height: scRes.height || getDeviceViewport(serial).height,
  };

  return {
    viewport,
    nodes: [
      {
        id: '@e1',
        role: 'group',
        label: 'Visual Screen Area',
        text: '',
        bounds: { x: 0, y: 0, width: viewport.width, height: viewport.height },
        clickable: false,
        scrollable: false,
        enabled: true,
      },
    ],
    screenshotBuffer: scRes.buffer,
    isVisualFallback: true,
  };
}

/**
 * Retrieves or initializes the Circuit Breaker for a given device serial.
 */
export function getDeviceCircuitBreaker(serial = resolveDeviceSerial()) {
  const s = serial || 'default';
  if (!circuitBreakers.has(s)) {
    circuitBreakers.set(s, {
      serial: s,
      consecutiveFailures: {
        SNAPSHOT_HELPER: 0,
        UIAUTOMATOR_XML: 0,
        SCREENSHOT_VISUAL: 0,
      },
      disabledMethods: new Set(),
      lastFailureReason: new Map(),
      totalObservations: 0,
      activeMethod: null,
      isCompletelyBlocked: false,
    });
  }
  return circuitBreakers.get(s);
}

/**
 * Resets the Circuit Breaker state for a device serial.
 */
export function resetObservationCircuitBreaker(serial = resolveDeviceSerial()) {
  const s = serial || 'default';
  circuitBreakers.delete(s);
}

/**
 * Centralized Screen Observation Engine (Requirements 1, 2, 3).
 * 
 * Strict execution hierarchy:
 * Layer 1: Native Agent-Device Snapshot Helper (isolated, never re-entering wrapper)
 * Layer 2: Native Android UIAutomator XML Inspection
 * Layer 3: Direct ADB Screencap (Visual Fallback with PNG verification)
 * 
 * Circuit Breaker & Fail-Fast:
 * - After 2 consecutive failures, an individual method is disabled.
 * - If all methods are disabled, fails fast with DEVICE_OBSERVATION_BLOCKED.
 * - Prevents infinite fallback loops and cascading application test failures.
 */
export async function observeScreen(clientOrDevice, options = {}) {
  const serial = options.serial || resolveDeviceSerial();
  const cb = getDeviceCircuitBreaker(serial);

  if (cb.isCompletelyBlocked) {
    const lastReasons = Array.from(cb.lastFailureReason.entries())
      .map(([m, r]) => `${m}: ${r}`)
      .join('; ');
    const blockedError = new Error(`DEVICE_OBSERVATION_BLOCKED: Cihaz (${serial}) için tüm ekran denetim yöntemleri devre dışı kaldı veya başarısız oldu. Fail-Fast devrede. Son hatalar: ${lastReasons}`);
    blockedError.code = 'DEVICE_OBSERVATION_BLOCKED';
    throw blockedError;
  }

  cb.totalObservations++;

  // -------------------------------------------------------------
  // Layer 1: Native Agent-Device Snapshot Helper
  // -------------------------------------------------------------
  const canTryLayer1 = !cb.disabledMethods.has('SNAPSHOT_HELPER') &&
    (!cb.activeMethod || cb.activeMethod === 'SNAPSHOT_HELPER');

  if (canTryLayer1) {
    try {
      let rawSnap = null;
      // Extract genuine native snapshot function avoiding any wrapped recursion!
      const rawSnapshotFn = options.nativeSnapshotFn ||
        (clientOrDevice && clientOrDevice.__rawSnapshotFn) ||
        (clientOrDevice && clientOrDevice.capture && clientOrDevice.capture.__rawSnapshot) ||
        (clientOrDevice && clientOrDevice.capture && !clientOrDevice.__isUniversalWrapped ? clientOrDevice.capture.snapshot : null);

      if (typeof rawSnapshotFn === 'function') {
        rawSnap = await rawSnapshotFn.call(clientOrDevice.capture || clientOrDevice);
      }

      if (rawSnap && Array.isArray(rawSnap.nodes) && rawSnap.nodes.length > 0) {
        cb.consecutiveFailures.SNAPSHOT_HELPER = 0;
        cb.activeMethod = 'SNAPSHOT_HELPER';
        return {
          source: 'SNAPSHOT_HELPER',
          viewport: rawSnap.viewport || getDeviceViewport(serial),
          nodes: rawSnap.nodes,
          isVisualOnly: false,
          timestamp: Date.now(),
        };
      } else if (rawSnapshotFn) {
        throw new Error('Snapshot helper returned empty or invalid nodes array');
      }
    } catch (err) {
      const errMsg = err?.message || String(err);
      cb.consecutiveFailures.SNAPSHOT_HELPER++;
      cb.lastFailureReason.set('SNAPSHOT_HELPER', errMsg);

      const isPermanentOemRestriction =
        errMsg.includes('INSTALL_FAILED_USER_RESTRICTED') ||
        errMsg.includes('COMMAND_FAILED') ||
        errMsg.includes('failed to install') ||
        errMsg.includes('Install canceled by user') ||
        errMsg.includes('unreachable') ||
        errMsg.includes('Maximum call stack size exceeded');

      if (isPermanentOemRestriction || cb.consecutiveFailures.SNAPSHOT_HELPER >= 2) {
        cb.disabledMethods.add('SNAPSHOT_HELPER');
        console.log(JSON.stringify({
          type: 'e2e_hybrid',
          mode: 'INSPECTION_STRATEGY_SELECTED',
          layer: 2,
          method: 'UIAUTOMATOR_XML',
          serial,
          reason: `Layer 1 (Snapshot Helper) devre dışı bırakıldı (${errMsg.slice(0, 80)}). Layer 2 (UIAutomator XML) seçildi.`,
          timestamp: Date.now(),
        }));
      }
    }
  }

  // -------------------------------------------------------------
  // Layer 2: Native Android UIAutomator XML Inspection
  // -------------------------------------------------------------
  const canTryLayer2 = !cb.disabledMethods.has('UIAUTOMATOR_XML');

  if (canTryLayer2) {
    try {
      const snap = await captureUiAutomatorSnapshot(serial);
      if (snap && Array.isArray(snap.nodes) && snap.nodes.length > 0) {
        cb.consecutiveFailures.UIAUTOMATOR_XML = 0;
        cb.activeMethod = 'UIAUTOMATOR_XML';
        return {
          source: 'UIAUTOMATOR_XML',
          viewport: snap.viewport,
          nodes: snap.nodes,
          rawXml: snap.rawXml,
          isVisualOnly: false,
          timestamp: Date.now(),
        };
      } else {
        throw new Error('UIAutomator XML parsed 0 nodes');
      }
    } catch (xmlErr) {
      const errMsg = xmlErr?.message || String(xmlErr);
      cb.consecutiveFailures.UIAUTOMATOR_XML++;
      cb.lastFailureReason.set('UIAUTOMATOR_XML', errMsg);

      if (cb.consecutiveFailures.UIAUTOMATOR_XML >= 2) {
        cb.disabledMethods.add('UIAUTOMATOR_XML');
        console.warn(`[UNIVERSAL_INSPECTOR] Layer 2 (UIAutomator XML) art arda ${cb.consecutiveFailures.UIAUTOMATOR_XML} kez başarısız oldu. Layer 3 (Görsel Yakalama) devreye alınıyor.`);
      }
    }
  }

  // -------------------------------------------------------------
  // Layer 3: Direct ADB Screencap (Visual Fallback with PNG verification)
  // -------------------------------------------------------------
  const canTryLayer3 = !cb.disabledMethods.has('SCREENSHOT_VISUAL');

  if (canTryLayer3) {
    try {
      const snap = await captureVisualFallbackSnapshot(serial);
      if (snap && snap.isVisualFallback) {
        cb.consecutiveFailures.SCREENSHOT_VISUAL = 0;
        cb.activeMethod = 'SCREENSHOT_VISUAL';
        return {
          source: 'SCREENSHOT_VISUAL',
          viewport: snap.viewport,
          nodes: snap.nodes,
          screenshotBuffer: snap.screenshotBuffer,
          isVisualOnly: true,
          timestamp: Date.now(),
        };
      }
    } catch (visErr) {
      const errMsg = visErr?.message || String(visErr);
      cb.consecutiveFailures.SCREENSHOT_VISUAL++;
      cb.lastFailureReason.set('SCREENSHOT_VISUAL', errMsg);

      if (cb.consecutiveFailures.SCREENSHOT_VISUAL >= 2) {
        cb.disabledMethods.add('SCREENSHOT_VISUAL');
      }
    }
  }

  // If all methods failed: Circuit Breaker trips completely!
  cb.isCompletelyBlocked = true;
  cb.disabledMethods.add('SNAPSHOT_HELPER');
  cb.disabledMethods.add('UIAUTOMATOR_XML');
  cb.disabledMethods.add('SCREENSHOT_VISUAL');
  const failSummary = Array.from(cb.lastFailureReason.entries())
    .map(([m, r]) => `${m} -> ${r}`)
    .join(' | ');

  const blockedError = new Error(`DEVICE_OBSERVATION_BLOCKED: Cihazda (${serial}) hiçbir ekran gözlem katmanı çalıştırılamadı. Fail-Fast devreye girdi. Hatalar: ${failSummary}`);
  blockedError.code = 'DEVICE_OBSERVATION_BLOCKED';
  throw blockedError;
}

/**
 * Backward compatibility alias: forwards to observeScreen.
 */
export async function universalTakeSnapshot(client, options = {}) {
  return await observeScreen(client, options);
}

/**
 * Universal Click Action with automatic fallback to ADB input tap.
 */
export async function universalClick(point, { client, serial = resolveDeviceSerial() } = {}) {
  const x = Math.round(point.x || 0);
  const y = Math.round(point.y || 0);

  // 1. Try agent-device client interaction
  if (client && client.interactions && typeof client.interactions.click === 'function') {
    try {
      await client.interactions.click({ x, y });
      return { success: true, method: 'AGENT_DEVICE_CLICK' };
    } catch (clientErr) {
      // Fallback to ADB input tap
    }
  }

  // 2. Direct ADB input tap fallback
  const res = runAdb(serial, ['shell', 'input', 'tap', String(x), String(y)]);
  if (!res.success) {
    throw new Error(`[TAP_FAILED] adb input tap failed at (${x}, ${y}): ${res.stderr}`);
  }

  return { success: true, method: 'ADB_INPUT_TAP' };
}

/**
 * Universal Bounded Swipe Action with dynamic viewport boundaries.
 */
export async function universalSwipe(from, to, { client, serial = resolveDeviceSerial(), viewport } = {}) {
  const vp = viewport || getDeviceViewport(serial);

  const safeFrom = {
    x: Math.max(10, Math.min(vp.width - 10, Math.round(from.x))),
    y: Math.max(10, Math.min(vp.height - 10, Math.round(from.y))),
  };

  const safeTo = {
    x: Math.max(10, Math.min(vp.width - 10, Math.round(to.x))),
    y: Math.max(10, Math.min(vp.height - 10, Math.round(to.y))),
  };

  // 1. Try agent-device client interaction
  if (client && client.interactions && typeof client.interactions.swipe === 'function') {
    try {
      await client.interactions.swipe({ from: safeFrom, to: safeTo });
      return { success: true, method: 'AGENT_DEVICE_SWIPE' };
    } catch (clientErr) {
      // Fallback to ADB input swipe
    }
  }

  // 2. Direct ADB input swipe fallback
  const durationMs = 350;
  const res = runAdb(serial, [
    'shell',
    'input',
    'swipe',
    String(safeFrom.x),
    String(safeFrom.y),
    String(safeTo.x),
    String(safeTo.y),
    String(durationMs),
  ]);

  if (!res.success) {
    throw new Error(`[SWIPE_FAILED] adb input swipe failed from (${safeFrom.x},${safeFrom.y}) to (${safeTo.x},${safeTo.y}): ${res.stderr}`);
  }

  return { success: true, method: 'ADB_INPUT_SWIPE' };
}

/**
 * Universal Text Input Action with dynamic fallback to ADB input text.
 */
export async function universalInputText(text, { client, targetRef, point, serial = resolveDeviceSerial() } = {}) {
  const cleanText = String(text || '');

  // 1. Tap input field first if coordinates provided
  if (point) {
    await universalClick(point, { client, serial });
    await new Promise((r) => setTimeout(r, 400));
  }

  // 2. Try agent-device client input
  if (client && client.interactions && typeof client.interactions.type === 'function') {
    try {
      await client.interactions.type({ text: cleanText });
      return { success: true, method: 'AGENT_DEVICE_TYPE' };
    } catch (clientErr) {
      // Fallback to ADB text
    }
  }

  // 3. Direct ADB input text fallback (escapes spaces and special characters)
  const escapedText = cleanText.replace(/ /g, '%s').replace(/[&|;$><`!\\]/g, '\\$&');
  const res = runAdb(serial, ['shell', 'input', 'text', escapedText]);
  if (!res.success) {
    throw new Error(`[INPUT_FAILED] adb input text failed: ${res.stderr}`);
  }

  return { success: true, method: 'ADB_INPUT_TEXT' };
}

/**
 * Universal Soft Keyboard Dismissal with generic Android back key fallback.
 */
export async function universalDismissKeyboard(serial = resolveDeviceSerial()) {
  // Check if keyboard is currently visible via dumpsys
  const dumpRes = runAdb(serial, ['shell', 'dumpsys', 'input_method']);
  const isShown =
    dumpRes.success &&
    (dumpRes.stdout.includes('mInputShown=true') ||
      dumpRes.stdout.includes('mIsInputViewShown=true') ||
      dumpRes.stdout.includes('mCurMethodId=') && dumpRes.stdout.includes('mShowRequested=true'));

  if (isShown) {
    // Send KEYCODE_BACK (4) to dismiss soft keyboard without navigating back in app
    runAdb(serial, ['shell', 'input', 'keyevent', '4']);
    await new Promise((r) => setTimeout(r, 400));
    return { dismissed: true, method: 'KEYEVENT_BACK' };
  }

  return { dismissed: false, reason: 'KEYBOARD_NOT_VISIBLE' };
}
