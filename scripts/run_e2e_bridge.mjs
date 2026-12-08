import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

// Ensure Windows agent-device patches are present
try {
  const { applyAgentDevicePatches } = await import('./patch_agent_device.mjs');
  applyAgentDevicePatches();
} catch (e) {
  // Ignore if patch script is already applied
}

// Load environment variables from .env if available
try {
  const envPath = path.join(rootDir, '.env');
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx !== -1) {
        const key = trimmed.slice(0, eqIdx).trim();
        const val = trimmed.slice(eqIdx + 1).trim();
        if (!process.env[key]) {
          process.env[key] = val;
        }
      }
    }
  }
} catch {}

// Ensure GOOGLE_GENERATIVE_AI_API_KEY is populated from backend-only GEMINI_API_KEY
if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY && process.env.GEMINI_API_KEY) {
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = process.env.GEMINI_API_KEY;
}

// Parse command line arguments
const args = process.argv.slice(2);
let testFilePath = '';
let targetPackage = '';
let targetDevice = '';
let aiModel = '';

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--file' || args[i] === '-f') {
    testFilePath = args[++i];
  } else if (args[i] === '--pkg' || args[i] === '-p') {
    targetPackage = args[++i];
  } else if (args[i] === '--device' || args[i] === '-d') {
    targetDevice = args[++i];
  } else if (args[i] === '--model' || args[i] === '-m') {
    aiModel = args[++i];
  } else if (!testFilePath && !args[i].startsWith('-')) {
    testFilePath = args[i];
  }
}

if (aiModel) {
  process.env.E2E_AI_MODEL = aiModel;
}

if (!testFilePath) {
  console.error(JSON.stringify({
    type: 'e2e_error',
    error: 'Test file path not specified (--file <path>)'
  }));
  process.exit(1);
}

const resolvedPath = path.isAbsolute(testFilePath)
  ? testFilePath
  : path.resolve(rootDir, testFilePath);

if (!fs.existsSync(resolvedPath)) {
  console.error(JSON.stringify({
    type: 'e2e_error',
    error: `Test file not found: ${resolvedPath}`
  }));
  process.exit(1);
}

if (targetPackage) {
  process.env.AUT_PACKAGE_NAME = targetPackage;
}

if (targetDevice) {
  let resolvedDevice = targetDevice;
  try {
    const { createAgentDeviceClient } = await import('agent-device');
    const client = createAgentDeviceClient();
    const devs = await client.devices.list();
    const matched = devs.find(d => 
      d.id === targetDevice || 
      d.name === targetDevice || 
      d.android?.serial === targetDevice ||
      d.identifiers?.serial === targetDevice ||
      d.identifiers?.deviceId === targetDevice
    );
    if (matched && matched.name) {
      resolvedDevice = matched.name;
    }
  } catch (err) {
    // If agent-device query fails, keep targetDevice as-is
  }

  process.env.DEVICE_ID = resolvedDevice;
  process.env.ANDROID_SERIAL = targetDevice;
}

// Abort Controller for clean stopping
const abortController = new AbortController();
const interruptSignal = abortController.signal;

process.on('SIGINT', () => {
  console.log(JSON.stringify({ type: 'e2e_log', message: 'SIGINT received. Aborting runner...' }));
  abortController.abort();
});

process.on('SIGTERM', () => {
  console.log(JSON.stringify({ type: 'e2e_log', message: 'SIGTERM received. Aborting runner...' }));
  abortController.abort();
});

// Also allow stopping via stdin: reading line "STOP"
if (process.stdin.isTTY === false) {
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    if (chunk.toString().trim() === 'STOP') {
      console.log(JSON.stringify({ type: 'e2e_log', message: 'STOP received via stdin. Aborting runner...' }));
      abortController.abort();
    }
  });
}

// Notify bridge started
console.log(JSON.stringify({
  type: 'e2e_bridge_ready',
  file: resolvedPath,
  pkg: targetPackage || process.env.AUT_PACKAGE_NAME || 'default',
  device: targetDevice || process.env.ANDROID_SERIAL || 'default',
  model: process.env.E2E_AI_MODEL || process.env.GEMINI_MODEL || 'gemini-flash-latest',
  timestamp: Date.now()
}));

// Pre-flight universal device readiness verification (Requirements 3, 5, 9, 10)
const preflightSerial = process.env.ANDROID_SERIAL || targetDevice;
if (preflightSerial && preflightSerial !== 'default') {
  try {
    const {
      runAdb,
      observeScreen,
      captureDeviceScreenshotBuffer,
      validatePngBuffer,
    } = await import('../tests/helpers/universalInspectionEngine.mjs');

    // 1. Verify ADB connection & authorization
    const stateRes = runAdb(preflightSerial, ['get-state']);
    if (!stateRes.success || stateRes.stdout !== 'device') {
      const isUnauth = (stateRes.stderr || '').includes('unauthorized') || (stateRes.stdout || '').includes('unauthorized');
      const errCode = isUnauth ? 'DEVICE_UNAUTHORIZED' : 'DEVICE_NOT_FOUND';
      const errMsg = `DEVICE_SETUP_BLOCKED: Cihaz (${preflightSerial}) ${isUnauth ? 'yetkilendirilmemiş (unauthorized)' : 'bağlı değil veya çevrimdışı'}.`;
      console.error(JSON.stringify({
        type: 'e2e_device_setup_blocked',
        code: errCode,
        error: errMsg,
        serial: preflightSerial,
      }));
      process.exit(3);
    }

    // 2. Verify target package if specified
    const pkg = targetPackage || process.env.AUT_PACKAGE_NAME;
    if (pkg && pkg !== 'default' && pkg !== 'com.android.settings') {
      const pkgRes = runAdb(preflightSerial, ['shell', 'pm', 'path', pkg]);
      if (!pkgRes.success || !pkgRes.stdout.includes('package:')) {
        console.warn(`[E2E_BRIDGE] Hedef paket (${pkg}) cihazda kurulu bulunamadı veya listelenemedi. Test yürütülürken kontrol edilecek.`);
      }
    }

    // 3. Verify screen observation capability (Layer 1 -> Layer 2 -> Layer 3)
    try {
      const probeSnap = await observeScreen(null, { serial: preflightSerial });
      console.log(JSON.stringify({
        type: 'e2e_log',
        message: `[UNIVERSAL_DRIVER] Ekran gözlem yöntemi hazır (${probeSnap.source}): ${probeSnap.nodes?.length || 0} öğe tespit edildi. Viewport: ${probeSnap.viewport?.width}x${probeSnap.viewport?.height}`,
      }));
    } catch (probeErr) {
      console.error(JSON.stringify({
        type: 'e2e_device_setup_blocked',
        code: 'DEVICE_OBSERVATION_BLOCKED',
        error: `DEVICE_SETUP_BLOCKED: Güvenilir ekran gözlem yöntemi bulunamadı: ${probeErr?.message || probeErr}`,
        serial: preflightSerial,
      }));
      process.exit(3);
    }

    // 4. Verify screenshot capability with PNG verification
    const scCheck = captureDeviceScreenshotBuffer(preflightSerial);
    if (!scCheck.success || !scCheck.buffer) {
      console.warn(`[E2E_BRIDGE] Ekran görüntüsü yakalama uyarısı: ${scCheck.error?.message || 'Buffer boş'}`);
    } else {
      console.log(JSON.stringify({
        type: 'e2e_log',
        message: `[UNIVERSAL_DRIVER] Ekran görüntüsü doğrulandı: PNG ${scCheck.width}x${scCheck.height} (${(scCheck.buffer.length / 1024).toFixed(0)} KB)`,
      }));
    }
  } catch (preErr) {
    console.warn('[E2E_BRIDGE] Pre-flight device verification warning:', preErr?.message);
  }
}

try {
  // Ensure stale .e2e/cache entries from prior runs are purged so wrong AI actions are never replayed
  try {
    const cacheDir = path.join(rootDir, '.e2e', 'cache');
    if (fs.existsSync(cacheDir)) {
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  } catch {}


  // Pre-flight TypeScript syntax validation to prevent test runner collection crashes
  try {
    const ts = await import('typescript');
    const sourceText = fs.readFileSync(resolvedPath, 'utf8');
    const sourceFile = ts.default.createSourceFile(
      resolvedPath,
      sourceText,
      ts.default.ScriptTarget.Latest,
      true
    );
    const diagnostics = sourceFile.parseDiagnostics || [];
    if (diagnostics.length > 0) {
      const firstDiag = diagnostics[0];
      const { line, character } = sourceFile.getLineAndCharacterOfPosition(firstDiag.start);
      const lineNum = line + 1;
      const colNum = character + 1;
      const diagMsg = typeof firstDiag.messageText === 'string'
        ? firstDiag.messageText
        : firstDiag.messageText?.messageText || 'TypeScript syntax error';

      console.error(JSON.stringify({
        type: 'e2e_syntax_error',
        error: `TEST_GENERATION_ERROR: Test dosyasında sözdizimi (syntax) hatası tespit edildi [Satır ${lineNum}, Sütun ${colNum}]: ${diagMsg}`,
        line: lineNum,
        column: colNum,
        file: resolvedPath,
        diagnosticsCount: diagnostics.length,
        sampleLine: sourceText.split(/\r?\n/)[line] || '',
      }));
      process.exit(2);
    }
  } catch (diagErr) {
    if (diagErr?.message && !diagErr.message.includes('Cannot find module')) {
      console.warn('[E2E_BRIDGE] Pre-flight syntax validation warning:', diagErr?.message);
    }
  }

  // Pre-flight duplicate test title detection (Requirement 9, 10, 11)
  try {
    const sourceText = fs.readFileSync(resolvedPath, 'utf8');
    const testTitleRegex = /test\s*\(\s*(?:`([^`]*)`|"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)')\s*,/g;
    const seenTitles = new Set();
    const duplicateTitles = [];
    let match;
    while ((match = testTitleRegex.exec(sourceText)) !== null) {
      const rawTitle = match[1] ?? match[2] ?? match[3] ?? '';
      const title = rawTitle.replace(/\\"/g, '"').replace(/\\'/g, "'").replace(/\\`/g, '`');
      if (seenTitles.has(title)) {
        duplicateTitles.push(title);
      }
      seenTitles.add(title);
    }

    if (duplicateTitles.length > 0) {
      const sample = duplicateTitles.slice(0, 5).map(t => `"${t}"`).join(', ');
      console.error(JSON.stringify({
        type: 'e2e_test_generation_error',
        error: `TEST_GENERATION_ERROR: duplicate title path ${sample} in ${resolvedPath}`,
        duplicateTitles,
        file: resolvedPath
      }));
      process.exit(2);
    }
  } catch (collErr) {
    console.warn('[E2E_BRIDGE] Pre-flight collection verification warning:', collErr?.message);
  }

  const runnerFilePath = path.join(rootDir, 'node_modules', 'e2e', 'dist', 'run', 'runner.js');
  const { run } = await import(pathToFileURL(runnerFilePath).href);

  const outcome = await run({
    files: [resolvedPath],
    quiet: true,
    interruptSignal,
    onEvent: (event) => {
      // Stream structured event to stdout
      console.log(JSON.stringify({
        type: 'e2e_event',
        event
      }));
    }
  });

  // Try reading .e2e/report.json for token and model telemetry
  let reportData = null;
  try {
    const reportPath = path.join(rootDir, '.e2e', 'report.json');
    if (fs.existsSync(reportPath)) {
      reportData = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    }
  } catch {}

  // Output final outcome
  console.log(JSON.stringify({
    type: 'e2e_done',
    outcome,
    report: reportData
  }));

  const exitCode = typeof outcome.exitCode === 'number'
    ? outcome.exitCode
    : (outcome.status === 'passed' ? 0 : 1);

  process.exit(exitCode);
} catch (err) {
  const errMsg = err?.message || String(err);
  if (errMsg.includes('duplicate title path')) {
    console.error(JSON.stringify({
      type: 'e2e_test_generation_error',
      error: `TEST_GENERATION_ERROR: ${errMsg}`,
      stack: err?.stack
    }));
    process.exit(2);
  }

  console.error(JSON.stringify({
    type: 'e2e_error',
    error: errMsg,
    stack: err?.stack
  }));
  process.exit(1);
}
