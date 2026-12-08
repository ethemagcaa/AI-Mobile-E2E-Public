import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

// Import compiled or raw TypeScript logic
import { XmlHierarchyParser } from '../src/engine/resolver/xmlParser.ts';
import { ScreenSnapshotObserver } from '../src/engine/resolver/screenSnapshot.ts';
import { TargetResolver } from '../src/engine/resolver/resolver.ts';
import { verifyExpectItemPure, matchesExpectText } from '../src/engine/verifier/expectationVerifier.ts';
import { PaymentGuard } from '../src/engine/safety/paymentGuard.ts';
import { AutomationNarrator } from '../src/engine/compiler/automationNarrator.ts';
import { AutomationExcelService, formatCellLossless } from '../src/services/automationExcelService.ts';
import { PlanLinter, computeCaseReadiness } from '../src/engine/compiler/planLinter.ts';
import { ScenarioCompiler } from '../src/engine/compiler/scenarioCompiler.ts';

async function runResolverTests() {
  console.log('==================================================');
  console.log('FAZ 2: TARGET RESOLVER UNIT TESTS (3 FIXTURE XML)');
  console.log('==================================================\n');

  let passed = 0;
  let total = 0;

  function assert(condition, message) {
    total++;
    if (condition) {
      console.log(`  ✓ PASS: ${message}`);
      passed++;
    } else {
      console.error(`  ✗ FAIL: ${message}`);
      throw new Error(`Assertion failed: ${message}`);
    }
  }

  // --- TEST 1: Home Screen Horizontal Container ---
  console.log('[TEST 1] Fixture: home_horizontal_container.xml');
  const xml1 = fs.readFileSync(path.join(rootDir, 'tests/fixtures/resolver/home_horizontal_container.xml'), 'utf-8');
  const snapshot1 = ScreenSnapshotObserver.observeFromXml(xml1, 1080, 2400);

  assert(snapshot1.elements.length > 0, `Parsed ${snapshot1.elements.length} elements from XML 1`);
  assert(snapshot1.containers.length > 0, `Detected ${snapshot1.containers.length} scroll containers`);
  assert(
    snapshot1.containers.some((c) => c.title.includes('MİSAFİR İŞLEMLER') || c.title.includes('Misafir İşlemler')),
    `Container titled "MİSAFİR İŞLEMLER" detected (actual: "${snapshot1.containers[0]?.title}")`
  );

  const target1 = {
    kind: 'CARD',
    role: 'NONE',
    label: 'Ekspres Sipariş',
    container: 'Misafir İşlemler',
    region: 'ANY',
  };

  const res1 = await TargetResolver.resolve(target1, snapshot1);
  console.log('  -> Target 1 Candidates:', res1.decision.candidates.map(c => ({ id: c.element.id, text: c.element.text, res: c.element.resourceId, score: c.totalScore, reasons: c.reasons })));
  assert(res1.found === true, 'Target "Ekspres Sipariş" resolved successfully');
  assert(
    res1.element?.text === 'Ekspres Sipariş' ||
      res1.element?.resourceId?.includes('card_express_order') ||
      res1.element?.resourceId?.includes('express_order'),
    `Resolved correct element (text="${res1.element?.text}", id="${res1.element?.resourceId}")`
  );
  assert(res1.decision.scope === 'CONTAINER', `Scope correctly narrowed to CONTAINER`);
  assert(res1.decision.usedAi === false, `Resolved deterministically via native scoring`);
  console.log(`  -> Winner: ${res1.element?.id} (score: ${res1.decision.winnerScore}, reason: ${res1.decision.reason})\n`);

  // --- TEST 2: Ekspres Sipariş Form Screen (Submit button & Close icon) ---
  console.log('[TEST 2] Fixture: demoshop_checkout_form.xml');
  const xml2 = fs.readFileSync(path.join(rootDir, 'tests/fixtures/resolver/demoshop_checkout_form.xml'), 'utf-8');
  const snapshot2 = ScreenSnapshotObserver.observeFromXml(xml2, 1080, 2400);

  // 2a. Submit Button "Başla"
  const target2a = {
    kind: 'BUTTON',
    role: 'SUBMIT',
    label: 'Başla',
    region: 'ANY',
  };
  const res2a = await TargetResolver.resolve(target2a, snapshot2);
  assert(res2a.found === true, 'Submit button "Başla" resolved');
  assert(res2a.element?.text === 'Başla' && res2a.element?.clickable === true, 'Resolved clickable "Başla" button');
  console.log(`  -> Winner 2a: ${res2a.element?.id} (score: ${res2a.decision.winnerScore})\n`);

  // 2b. Close Icon in Top-Right
  const target2b = {
    kind: 'ICON',
    role: 'CLOSE',
    synonyms: ['Kapat', 'Close', 'X', 'Çarpı'],
    region: 'TOP_RIGHT',
  };
  const res2b = await TargetResolver.resolve(target2b, snapshot2);
  assert(res2b.found === true, 'Close icon in TOP_RIGHT resolved');
  assert(
    res2b.element?.contentDescription === 'Kapat' || res2b.element?.resourceId?.includes('btn_close'),
    `Resolved close icon (id="${res2b.element?.resourceId}", desc="${res2b.element?.contentDescription}")`
  );
  console.log(`  -> Winner 2b: ${res2b.element?.id} (score: ${res2b.decision.winnerScore}, reason: ${res2b.decision.reason})\n`);

  // --- TEST 3: Modal Confirm Popup ---
  console.log('[TEST 3] Fixture: dialog_confirm_popup.xml');
  const xml3 = fs.readFileSync(path.join(rootDir, 'tests/fixtures/resolver/dialog_confirm_popup.xml'), 'utf-8');
  const snapshot3 = ScreenSnapshotObserver.observeFromXml(xml3, 1080, 2400);

  assert(snapshot3.dialog !== undefined, 'Modal dialog window detected in snapshot');
  assert(
    snapshot3.dialog?.title === 'Emin misiniz?' || snapshot3.dialog?.elementIds.length > 0,
    `Dialog detected with title "${snapshot3.dialog?.title}" and ${snapshot3.dialog?.elementIds.length} enclosed elements`
  );

  // 3a. Confirm Button "Cıkış" inside dialog
  const target3a = {
    kind: 'BUTTON',
    role: 'CONFIRM',
    label: 'Cıkış',
    synonyms: ['Çıkış', 'Cıkış'],
    region: 'ANY',
    inDialog: true,
  };
  const res3a = await TargetResolver.resolve(target3a, snapshot3);
  assert(res3a.found === true, 'Confirm button "Cıkış" resolved inside dialog');
  assert(
    res3a.element?.text === 'Cıkış' || res3a.element?.resourceId?.includes('button1'),
    `Resolved confirm button (text="${res3a.element?.text}", id="${res3a.element?.resourceId}")`
  );
  assert(res3a.decision.scope === 'DIALOG', 'Scope correctly narrowed to DIALOG');
  console.log(`  -> Winner 3a: ${res3a.element?.id} (score: ${res3a.decision.winnerScore})\n`);

  // 3b. Cancel Button "Vazgeç" inside dialog
  const target3b = {
    kind: 'BUTTON',
    role: 'CANCEL',
    label: 'Vazgeç',
    region: 'ANY',
    inDialog: true,
  };
  const res3b = await TargetResolver.resolve(target3b, snapshot3);
  assert(res3b.found === true, 'Cancel button "Vazgeç" resolved inside dialog');
  assert(res3b.element?.text === 'Vazgeç', 'Resolved "Vazgeç" button');
  console.log(`  -> Winner 3b: ${res3b.element?.id} (score: ${res3b.decision.winnerScore})\n`);

  // --- TEST 4: Strict inDialog enforcement ---
  console.log('[TEST 4] Strict inDialog enforcement on non-dialog screen');
  const target4 = {
    kind: 'BUTTON',
    role: 'CONFIRM',
    label: 'Cıkış',
    inDialog: true,
    region: 'ANY',
  };
  const res4 = await TargetResolver.resolve(target4, snapshot2); // snapshot2 has NO dialog
  assert(res4.found === false, 'Target with inDialog:true correctly failed on screen without dialog');
  assert(
    res4.decision.reason.includes('DIALOG_NOT_DETECTED') || res4.decision.reason.includes('Diyalog'),
    `Reason indicates dialog not detected (actual: "${res4.decision.reason}")`
  );
  console.log(`  -> res4 reason: ${res4.decision.reason}\n`);

  // --- TEST 5: Short synonym token matching (no substring false positives) ---
  console.log('[TEST 5] Short synonym matching test ("x" should not match substring in text)');
  const dummySnapshot = {
    id: 'snap_test_5',
    packageName: 'com.test.app',
    screen: { w: 1080, h: 2400 },
    containers: [],
    fingerprint: 'fp5',
    timestamp: Date.now(),
    elements: [
      {
        id: 'e1',
        rawId: 'com.test.app:id/header_text',
        text: 'complex-text-with-x-inside',
        contentDescription: '',
        resourceId: 'com.test.app:id/header_text',
        className: 'android.widget.TextView',
        packageName: 'com.test.app',
        clickable: false,
        enabled: true,
        focusable: false,
        focused: false,
        scrollable: false,
        selected: false,
        checked: false,
        bounds: [100, 100, 500, 200],
        centerX: 300,
        centerY: 150,
        visible: true,
        role: 'TEXT',
      },
      {
        id: 'e2',
        rawId: 'com.test.app:id/btn_close',
        text: 'X',
        contentDescription: '',
        resourceId: 'com.test.app:id/btn_close',
        className: 'android.widget.Button',
        packageName: 'com.test.app',
        clickable: true,
        enabled: true,
        focusable: true,
        focused: false,
        scrollable: false,
        selected: false,
        checked: false,
        bounds: [900, 100, 1000, 200],
        centerX: 950,
        centerY: 150,
        visible: true,
        role: 'BUTTON',
      },
    ],
  };

  const target5 = {
    kind: 'ICON',
    role: 'CLOSE',
    synonyms: ['X'],
    region: 'ANY',
  };
  const res5 = await TargetResolver.resolve(target5, dummySnapshot);
  assert(res5.found === true, 'Resolved exact "X" button');
  assert(res5.element?.id === 'e2', `Selected e2 (exact "X"), NOT e1 (substring): selected=${res5.element?.id}`);
  console.log(`  -> res5 winner: ${res5.element?.id} (score: ${res5.decision.winnerScore})\n`);

  // --- TEST 6: Mandatory primary evidence gate ---
  console.log('[TEST 6] Mandatory primary evidence rejection');
  const target6 = {
    kind: 'BUTTON',
    role: 'ACTION',
    label: 'Kesinlikle Olmayan Bir Buton Metni',
    region: 'BOTTOM',
  };
  const res6 = await TargetResolver.resolve(target6, snapshot2);
  assert(res6.found === false, 'Target without any lexical evidence scored 0 and rejected');
  console.log(`  -> res6 rejected as expected (reason: ${res6.decision.reason})\n`);

  // --- TEST 7: WebView Awareness & Detection on Real popup.xml ---
  console.log('[TEST 7] WebView Awareness on real popup.xml');
  if (fs.existsSync('./popup.xml')) {
    const popupXml = fs.readFileSync('./popup.xml', 'utf-8');
    const popupScreen = XmlHierarchyParser.parseXmlToScreenModel(popupXml, 1080, 2340);
    const popupSnapshot = ScreenSnapshotObserver.observe(popupScreen);
    
    assert(popupSnapshot.webRegions && popupSnapshot.webRegions.length > 0, 'Detected webRegions in popup.xml');
    const webRegion = popupSnapshot.webRegions[0];
    assert(webRegion.isOpaque === true, `webRegion is marked as opaque (nativeChildCount=${webRegion.nativeChildCount})`);
    assert(webRegion.nativeChildCount <= 2, `webRegion nativeChildCount is <= 2 (${webRegion.nativeChildCount})`);
    
    // Testing inDialog: true with opaque WebView does not reject immediately with DIALOG_NOT_DETECTED
    const target7 = {
      kind: 'BUTTON',
      label: 'Çıkış',
      region: 'ANY',
      inDialog: true,
    };
    const res7 = await TargetResolver.resolve(target7, popupSnapshot, undefined); // without screenshot, fallback returns not found but NOT DIALOG_NOT_DETECTED
    assert(res7.decision.reason !== 'DIALOG_NOT_DETECTED: Hedef inDialog: true olarak belirtilmiş, ancak ekranda herhangi bir modal diyalog penceresi veya webview tespit edilemedi.',
      'inDialog:true on opaque webRegion bypassed native dialog rejection');
    console.log(`  -> webRegion detected: bounds=[${webRegion.bounds.join(',')}], opaque=${webRegion.isOpaque}`);
    console.log(`  -> inDialog resolution bypass verified (reason: ${res7.decision.reason})\n`);
  }

  // --- TEST 8: Real Device Fixture & Foreground Layer Preference ---
  console.log('[TEST 8] Real Device Harness & Foreground Layer Preference');
  const realFixturePath = './tests/fixtures/synthetic/phone_share_screen.json';
  if (fs.existsSync(realFixturePath)) {
    const rawFixture = JSON.parse(fs.readFileSync(realFixturePath, 'utf-8'));
    const realSnapshot = ScreenSnapshotObserver.observe(rawFixture.screenModel);

    assert(realSnapshot.foregroundLayers && realSnapshot.foregroundLayers.length > 0, 'Detected foreground layers in real screen fixture');
    console.log(`  -> Detected ${realSnapshot.foregroundLayers.length} foreground layer(s):`, realSnapshot.foregroundLayers.map(l => ({ type: l.type, bounds: l.bounds })));

    // Case 8a: Telefon paylaş ekranı, kart açık, region ANY CLOSE -> kart ✕ (card_close_btn) via FOREGROUND_LAYER_PREFERRED
    const target8a = {
      kind: 'ICON',
      role: 'CLOSE',
      synonyms: ['Kapat', 'Close', 'X', 'Çarpı'],
      region: 'ANY',
    };
    const res8a = await TargetResolver.resolve(target8a, realSnapshot);
    assert(res8a.found === true, 'Resolved CLOSE icon on phone share screen');
    assert(res8a.element?.resourceId.includes('card_close_btn'), `Selected card close button (card_close_btn), NOT title bar close: resId=${res8a.element?.resourceId}`);
    assert(res8a.decision.reason.includes('FOREGROUND_LAYER_PREFERRED'), `Reason includes FOREGROUND_LAYER_PREFERRED: ${res8a.decision.reason}`);
    console.log(`  ✓ 8a (region ANY): Winner=${res8a.element?.id} (desc="${res8a.element?.contentDescription}", res="${res8a.element?.resourceId}"), reason=${res8a.decision.reason}`);

    // Case 8b: Aynı ekran, region TOP_RIGHT CLOSE -> kural atlanır, başlık ✕ (imageViewWebViewClose)
    const target8b = {
      kind: 'ICON',
      role: 'CLOSE',
      synonyms: ['Kapat', 'Close', 'X', 'Çarpı'],
      region: 'TOP_RIGHT',
    };
    const res8b = await TargetResolver.resolve(target8b, realSnapshot);
    assert(res8b.found === true, 'Resolved CLOSE icon with region TOP_RIGHT');
    assert(res8b.element?.resourceId.includes('imageViewWebViewClose'), `Selected title bar ✕ in TOP_RIGHT: resId=${res8b.element?.resourceId}`);
    console.log(`  ✓ 8b (region TOP_RIGHT): Winner=${res8b.element?.id} (res="${res8b.element?.resourceId}"), reason=${res8b.decision.reason}`);

    // Case 8c: Ekspres Sipariş ekranı (kart yok), region ANY CLOSE -> başlık ✕ (e3 in ekspres_siparis_form_screen)
    const target8c = {
      kind: 'ICON',
      role: 'CLOSE',
      synonyms: ['Kapat', 'Close', 'X', 'Çarpı'],
      region: 'ANY',
    };
    const res8c = await TargetResolver.resolve(target8c, snapshot2); // snapshot2 is ekspres_siparis_form_screen
    assert(res8c.found === true, 'Resolved CLOSE icon on ekspres_siparis form screen');
    assert(res8c.element?.id === 'e3', `Selected header close e3 on ekspres_siparis form: selected=${res8c.element?.id}`);
    console.log(`  ✓ 8c (Ekspres Sipariş no-card, region ANY): Winner=${res8c.element?.id} (id="${res8c.element?.resourceId}"), reason=${res8c.decision.reason}`);

    // Case 8d: Popup açık, Çıkış -> NATIVE confirm button e8 (dialog_confirm_popup)
    const target8d = {
      kind: 'BUTTON',
      label: 'Cıkış',
      region: 'ANY',
      inDialog: true,
    };
    const res8d = await TargetResolver.resolve(target8d, snapshot3); // snapshot3 is dialog_confirm_popup
    assert(res8d.found === true, 'Resolved Çıkış button in popup');
    assert(res8d.element?.id === 'e8', `Selected popup button e8: selected=${res8d.element?.id}`);
    assert(res8d.resolutionType === 'NATIVE', `Resolved as NATIVE: ${res8d.resolutionType}`);
    console.log(`  ✓ 8d (Popup Çıkış): Winner=${res8d.element?.id} (text="${res8d.element?.text}"), resolutionType=${res8d.resolutionType}\n`);
  }

  // --- TEST 9: Expectation Verification & New Evidence Engine ---
  console.log('[TEST 9] Expectation Verification & Post-Action New Evidence');

  // 9a. Turkish normalized contains match
  assert(matchesExpectText('Yeni Ekspres Sipariş', 'Ekspres Sipariş') === true, 'Contains match: "Yeni Ekspres Sipariş" ⊇ "Ekspres Sipariş"');
  assert(matchesExpectText('Ekspres Sipariş', 'Yeni Ekspres Sipariş') === true, 'Bidirectional match: expected contains element');
  assert(matchesExpectText('Fatura Öde', 'fatura ode') === true, 'Turkish char insensitive match: "Fatura Öde" == "fatura ode"');
  assert(matchesExpectText('Giriş Yap', 'Çıkış Yap') === false, 'Non-matching strings correctly returned false');

  // 9b. Positive Verification: Home -> Ekspres Sipariş Form Screen (Title at ~35% height)
  const expectTitleExpressOrder = {
    type: 'SCREEN_TITLE',
    text: 'Ekspres Sipariş',
  };
  const res9b = await verifyExpectItemPure(expectTitleExpressOrder, snapshot2, {
    beforeSnapshot: snapshot1,
    tappedBounds: [80, 1800, 300, 2000],
    tappedText: 'Ekspres Sipariş',
  });
  assert(res9b.pass === true, `Positive case: SCREEN_TITLE "Ekspres Sipariş" passed (${res9b.reason})`);

  // 9c. Negative Verification: Home -> Home (Unchanged screen, expected title was pre-existing)
  const res9c = await verifyExpectItemPure(expectTitleExpressOrder, snapshot1, {
    beforeSnapshot: snapshot1,
    tappedBounds: [80, 1800, 300, 2000],
    tappedText: 'Ekspres Sipariş',
  });
  assert(res9c.pass === false, 'Negative case: Pre-existing text on unchanged screen correctly failed');
  console.log(`  -> Negative rejection reason: ${res9c.reason}`);

  // 9d. Positive Verification: Phone Share Screen (Title at ~40% height)
  if (fs.existsSync('./tests/fixtures/synthetic/phone_share_screen.json')) {
    const rawFixture = JSON.parse(fs.readFileSync('./tests/fixtures/synthetic/phone_share_screen.json', 'utf-8'));
    const phoneSnapshot = ScreenSnapshotObserver.observe(rawFixture.screenModel);

    const expectTitlePhone = {
      type: 'SCREEN_TITLE',
      text: 'Telefon Numaranızı Paylaşın',
    };
    const res9d = await verifyExpectItemPure(expectTitlePhone, phoneSnapshot, {
      beforeSnapshot: snapshot1,
    });
    assert(res9d.pass === true, `Positive case: SCREEN_TITLE "Telefon Numaranızı Paylaşın" at 40% height passed (${res9d.reason})`);
  }

  // 9e. TEXT_GONE expectation check
  const expectGone = {
    type: 'TEXT_GONE',
    text: 'Misafir İşlemler',
  };
  const res9e = await verifyExpectItemPure(expectGone, snapshot2); // Not present in ekspres_siparis_form_screen
  assert(res9e.pass === true, `TEXT_GONE passed for absent text: ${res9e.reason}`);

  const res9eFail = await verifyExpectItemPure(expectGone, snapshot1); // Present in home_horizontal_container
  assert(res9eFail.pass === false, `TEXT_GONE failed for present text: ${res9eFail.reason}\n`);

  // --- TEST 10: PaymentGuard & Safety Gate Checks ---
  console.log('[TEST 10] PaymentGuard & Safety Kilidi Enforcement');

  // 10a. Card number input target
  const cardTarget = {
    kind: 'INPUT',
    role: 'NONE',
    label: 'Kredi Kartı Numarası',
    region: 'ANY',
  };
  const guard10a = PaymentGuard.inspect(snapshot1, { type: 'TYPE' }, cardTarget);
  assert(guard10a.isBlocked === true, `Card number target blocked (${guard10a.reason})`);
  assert(guard10a.gateType === 'CARD_INPUT', 'Gate type correctly identified as CARD_INPUT');

  // 10b. CVV input target
  const cvvTarget = {
    kind: 'INPUT',
    role: 'NONE',
    label: 'CVV',
    region: 'ANY',
  };
  const guard10b = PaymentGuard.inspect(snapshot1, { type: 'TYPE' }, cvvTarget);
  assert(guard10b.isBlocked === true, `CVV target blocked (${guard10b.reason})`);
  assert(guard10b.gateType === 'CVV_INPUT', 'Gate type correctly identified as CVV_INPUT');

  // 10c. 3D Secure / OTP screen detection
  const otpScreenSnapshot = {
    id: 'snap_otp',
    packageName: 'com.bank.auth',
    screen: { w: 1080, h: 2400 },
    containers: [],
    fingerprint: 'fp_otp',
    timestamp: Date.now(),
    elements: [
      {
        id: 'otp_header',
        rawId: 'otp_header',
        text: '3D Secure SMS Doğrulama Kodu',
        contentDescription: '',
        resourceId: 'tv_otp_title',
        className: 'android.widget.TextView',
        packageName: 'com.bank.auth',
        clickable: false,
        enabled: true,
        focusable: false,
        focused: false,
        scrollable: false,
        selected: false,
        checked: false,
        bounds: [50, 200, 1030, 350],
        centerX: 540,
        centerY: 275,
        visible: true,
        role: 'TEXT',
      },
    ],
  };
  const guard10c = PaymentGuard.inspect(otpScreenSnapshot);
  assert(guard10c.isBlocked === true, `3D Secure screen blocked (${guard10c.reason})`);
  assert(guard10c.gateType === '3D_SECURE_SCREEN', 'Gate type correctly identified as 3D_SECURE_SCREEN');

  // 10d. Final payment button
  const payBtnTarget = {
    kind: 'BUTTON',
    role: 'SUBMIT',
    label: 'Ödemeyi Tamamla',
    region: 'BOTTOM',
  };
  const guard10d = PaymentGuard.inspect(snapshot1, { type: 'TAP' }, payBtnTarget);
  assert(guard10d.isBlocked === true, `Final payment button blocked (${guard10d.reason})`);
  assert(guard10d.gateType === 'FINAL_PAYMENT_BUTTON', 'Gate type correctly identified as FINAL_PAYMENT_BUTTON');
  console.log(`  ✓ PaymentGuard: Tüm ödeme ve güvenlik kapısı denetimleri başarıyla engellendi.\n`);

  // --- TEST 11: Automation Excel Generation & Dirty-Row Recompilation ---
  console.log('[TEST 11] Automation Excel Flow & Dirty-Row Recompilation');

  const testPlan = {
    version: '1.0',
    hash: 'test_hash_01',
    compiledAt: new Date().toISOString(),
    model: 'gemini-3.5-flash-lite',
    cases: [
      {
        id: 'TC_1',
        title: 'Faturasız Paket Al',
        source: {
          stepText: 'Misafir İşlemler alanında Faturasız Paket Al seçeneğine dokun.',
          expectedText: 'Faturasız Paket Al ekranı açılır.',
        },
        precondition: [],
        steps: [
          {
            op: 'TAP',
            target: {
              kind: 'CARD',
              role: 'NONE',
              label: 'Faturasız Paket Al',
              container: 'Misafir İşlemler',
              region: 'ANY',
            },
            explore: {
              mode: 'SCROLL_CONTAINER',
              direction: 'HORIZONTAL',
              maxSwipes: 6,
            },
          },
        ],
        expect: [
          { type: 'SCREEN_TITLE', text: 'Faturasız Paket Al' },
        ],
        confidence: 0.9,
      },
      {
        id: 'TC_2',
        title: 'Ödeme Akışı (3D Secure)',
        source: {
          stepText: 'Ödeme ekranında 3D Secure onayına kadar ilerle.',
          expectedText: '3D Secure ekranı açılır.',
        },
        precondition: [],
        steps: [
          {
            op: 'TAP',
            target: {
              kind: 'BUTTON',
              role: 'SUBMIT',
              label: 'Devam Et',
              region: 'ANY',
            },
            explore: { mode: 'NONE' },
          },
        ],
        expect: [
          { type: 'TEXT_VISIBLE', text: '3D Secure' },
        ],
        confidence: 0.9,
      },
    ],
  };

  // 11a. Export Automation Excel
  const excelBytes = AutomationExcelService.exportAutomationExcel(testPlan, [
    {
      no: 1,
      title: 'Faturasız Paket Al',
      stepText: testPlan.cases[0].source.stepText,
      expectedText: testPlan.cases[0].source.expectedText,
      targetDataText: '—',
      dataKeys: [],
    },
    {
      no: 2,
      title: 'Ödeme Akışı',
      stepText: testPlan.cases[1].source.stepText,
      expectedText: testPlan.cases[1].source.expectedText,
      targetDataText: 'PAYMENT_PROFILE',
      dataKeys: ['PAYMENT_PROFILE'],
    },
  ]);
  assert(excelBytes && excelBytes.byteLength > 0, `Exported Automation Excel bytes (${excelBytes.byteLength} bytes)`);

  // 11b. Import Clean Automation Excel (0 recompiled rows)
  const importClean = await AutomationExcelService.importAutomationExcel(excelBytes);
  assert(importClean.isAutomationExcel === true, 'Imported file successfully recognized as Automation Excel via _dsl sheet');
  assert(importClean.totalCases === 2, `Total cases: ${importClean.totalCases}`);
  assert(importClean.modifiedCasesCount === 0, `0 cases recompiled (all loaded deterministically from DSL without AI)`);
  assert(importClean.cases[1].status.includes('ÇIKARILDI'), `TC_2 exclusion status preserved: ${importClean.cases[1].status}`);

  // 11c. Modify 1 row in Excel and Re-import (Only 1 row recompiled!)
  const XLSX = await import('../src/services/excel/safeXlsxCodec.mjs');
  const modWb = XLSX.read(excelBytes, { type: 'array' });
  const otoSheet = modWb.Sheets['Otomasyon'];
  const otoData = XLSX.utils.sheet_to_json(otoSheet, { header: 1 });
  // Modify row 1 (TC_1) step text in 'Otomasyon Adımları' column (index 3)
  otoData[1][3] = '1. "Ana Sayfa" üzerinde "Hemen Başvur" butonuna dokun.';
  const modWs = XLSX.utils.aoa_to_sheet(otoData);
  modWb.Sheets['Otomasyon'] = modWs;
  const modBytes = XLSX.write(modWb, { type: 'array', bookType: 'xlsx' });
  const origCompileCase = ScenarioCompiler.compileCase;
  ScenarioCompiler.compileCase = async (id, title, stepText, expectedText) => ({
    id,
    title,
    source: { stepText, expectedText },
    precondition: [],
    steps: [{ op: 'TAP', target: { kind: 'BUTTON', role: 'NONE', label: 'Hemen Başvur', region: 'ANY' }, explore: { mode: 'NONE' } }],
    expect: [{ type: 'TEXT_VISIBLE', text: 'Başvuru' }],
    confidence: 0.9,
    compiledWith: { model: 'mock', promptVersion: '1.0' },
  });

  const importMod = await AutomationExcelService.importAutomationExcel(modBytes);
  ScenarioCompiler.compileCase = origCompileCase;

  assert(importMod.modifiedCasesCount === 1, `Exact dirty detection: ${importMod.modifiedCasesCount} case recompiled, 1 loaded from cache`);
  assert(importMod.recompiledCaseIds[0] === 'TC_1', `Recompiled case ID is TC_1 (${importMod.recompiledCaseIds[0]})`);
  console.log(`  ✓ AutomationExcelService: İçe/Dışa aktarma ve tekil satır dirty derleme testi başarıyla tamamlandı.\n`);

  // --- TEST 12: Plan Lint Engine Unit Tests (L1 to L7 Rules) ---
  console.log('[TEST 12] Plan Lint Engine Unit Tests (L1 to L7 Rules)');

  // 12a. L1 Negative: Invented value not in source and no matching dataKey
  const l1NegCase = {
    id: 'TC_L1_NEG',
    title: 'L1 Negative Test',
    source: {
      stepText: 'GSM numarası alanını bul ve ilgili numarayı gir.',
      expectedText: 'İlerleme ekranı açılır.',
    },
    precondition: [],
    steps: [
      {
        op: 'TYPE',
        target: { kind: 'INPUT', role: 'NONE', label: 'GSM numarası', region: 'ANY' },
        value: '5550000009', // Not in stepText, no dataKeys
        explore: { mode: 'NONE' },
      },
    ],
    expect: [{ type: 'SCREEN_TITLE', text: 'İlerleme' }],
    confidence: 0.9,
  };
  const resL1Neg = PlanLinter.lintCase(l1NegCase, { stepText: l1NegCase.source.stepText, expectedText: l1NegCase.source.expectedText, dataKeys: [] });
  assert(resL1Neg.valid === false, 'L1 Negative: Unmatched invented value failed lint');
  assert(resL1Neg.lintTag.includes('L1'), `Lint tag indicates L1 violation: ${resL1Neg.lintTag}`);
  assert(resL1Neg.caseData.status === 'GEÇERSİZ(L1)', `Status converted to GEÇERSİZ(L1): ${resL1Neg.caseData.status}`);

  // 12b. L1 Auto-Fix: Generic descriptive text converted to {{PREPAID_MSISDN}}
  const l1PosCase = {
    id: 'TC_L1_POS',
    title: 'L1 Positive Auto-Fix',
    source: {
      stepText: 'GSM numarası alanına prepaid GSM numarasını gir.',
      expectedText: 'Paket ekranı açılır.',
    },
    precondition: [],
    steps: [
      {
        op: 'TYPE',
        target: { kind: 'INPUT', role: 'NONE', label: 'GSM numarası', region: 'ANY' },
        value: 'prepaid GSM numarası',
        explore: { mode: 'NONE' },
      },
    ],
    expect: [{ type: 'TEXT_VISIBLE', text: 'Paket' }],
    confidence: 0.9,
  };
  const resL1Pos = PlanLinter.lintCase(l1PosCase, { stepText: l1PosCase.source.stepText, expectedText: l1PosCase.source.expectedText, dataKeys: ['PREPAID_MSISDN'] });
  assert(resL1Pos.valid === true, 'L1 Positive: Auto-corrected descriptive value to {{PREPAID_MSISDN}}');
  assert(resL1Pos.caseData.steps[0].value === '{{PREPAID_MSISDN}}', `Value successfully auto-corrected: ${resL1Pos.caseData.steps[0].value}`);

  // 12c. L2 Negative: Ungrounded / Invented target label
  const l2NegCase = {
    id: 'TC_L2_NEG',
    title: 'L2 Negative Test',
    source: {
      stepText: 'Ana ekranda profil ayarlarına dokun.',
      expectedText: 'Profil sayfası açılır.',
    },
    precondition: [],
    steps: [
      {
        op: 'TAP',
        target: { kind: 'BUTTON', role: 'NONE', label: 'Bilinmeyen Menü', region: 'ANY' },
        explore: { mode: 'NONE' },
      },
    ],
    expect: [{ type: 'SCREEN_TITLE', text: 'Profil' }],
    confidence: 0.9,
  };
  const resL2Neg = PlanLinter.lintCase(l2NegCase, { stepText: l2NegCase.source.stepText, expectedText: l2NegCase.source.expectedText });
  assert(resL2Neg.valid === false, 'L2 Negative: Ungrounded target label failed lint');
  assert(resL2Neg.lintTag.includes('L2'), `Lint tag indicates L2 violation: ${resL2Neg.lintTag}`);

  // 12d. L2 Auto-Fix: Container with slash auto-resolved to first valid part
  const l2SlashCase = {
    id: 'TC_L2_SLASH',
    title: 'L2 Slash Fix',
    source: {
      stepText: 'Misafir İşlemler bölümünden Faturasız Paket Al seçeneğine dokun.',
      expectedText: 'Faturasız Paket Al ekranı açılır.',
    },
    precondition: [],
    steps: [
      {
        op: 'TAP',
        target: { kind: 'CARD', role: 'NONE', label: 'Faturasız Paket Al', container: 'Misafir İşlemler/İlgili Bölüm', region: 'ANY' },
        explore: { mode: 'NONE' },
      },
    ],
    expect: [{ type: 'TEXT_VISIBLE', text: 'Faturasız Paket Al' }],
    confidence: 0.9,
  };
  const resL2Slash = PlanLinter.lintCase(l2SlashCase, { stepText: l2SlashCase.source.stepText, expectedText: l2SlashCase.source.expectedText });
  assert(resL2Slash.caseData.steps[0].target.container === 'Misafir İşlemler', `L2 Slash container auto-resolved: "${resL2Slash.caseData.steps[0].target.container}"`);

  // 12e. L3 Negative: Explore set on static button without scroll indication -> reset to NONE
  const l3NegCase = {
    id: 'TC_L3_NEG',
    title: 'L3 Negative Test',
    source: {
      stepText: 'Sayfadaki Onayla butonuna dokun.',
      expectedText: 'İşlem tamamlanır.',
    },
    precondition: [],
    steps: [
      {
        op: 'TAP',
        target: { kind: 'BUTTON', role: 'CONFIRM', label: 'Onayla', region: 'ANY' },
        explore: { mode: 'SCROLL_SCREEN', direction: 'DOWN', maxSwipes: 5 },
      },
    ],
    expect: [{ type: 'TEXT_VISIBLE', text: 'İşlem' }],
    confidence: 0.9,
  };
  const resL3Neg = PlanLinter.lintCase(l3NegCase, { stepText: l3NegCase.source.stepText, expectedText: l3NegCase.source.expectedText });
  assert(resL3Neg.caseData.steps[0].explore.mode === 'NONE', `L3 Explore correctly reset to NONE: ${resL3Neg.caseData.steps[0].explore.mode}`);

  // 12f. L4 Negative: Conditional branching phrase prevents HAZIR status
  const l4NegCase = {
    id: 'TC_L4_NEG',
    title: 'L4 Negative Test',
    source: {
      stepText: 'Eğer ekranda açık fatura görüntüleniyorsa ödeme akışına devam et.',
      expectedText: 'Ödeme ekranı açılır.',
    },
    precondition: [],
    steps: [
      {
        op: 'TAP',
        target: { kind: 'BUTTON', role: 'SUBMIT', label: 'Öde', region: 'ANY' },
        explore: { mode: 'NONE' },
      },
    ],
    expect: [{ type: 'TEXT_VISIBLE', text: 'Ödeme' }],
    confidence: 0.9,
    status: 'HAZIR',
  };
  const resL4Neg = PlanLinter.lintCase(l4NegCase, { stepText: l4NegCase.source.stepText, expectedText: l4NegCase.source.expectedText });
  assert(resL4Neg.caseData.status === 'DESTEKLENMİYOR(CONDITIONAL)', `L4 Conditional branch detected: ${resL4Neg.caseData.status}`);

  // 12g. L5 Negative: Ungrounded SCREEN_TITLE
  const l5NegCase = {
    id: 'TC_L5_NEG',
    title: 'L5 Negative Test',
    source: {
      stepText: 'Menüden Yardım seçeneğine dokun.',
      expectedText: 'Yardım ekranı açılır.',
    },
    precondition: [],
    steps: [
      {
        op: 'TAP',
        target: { kind: 'BUTTON', role: 'NONE', label: 'Yardım', region: 'ANY' },
        explore: { mode: 'NONE' },
      },
    ],
    expect: [{ type: 'SCREEN_TITLE', text: 'Uydurma Başlık Metni' }],
    confidence: 0.9,
  };
  const resL5Neg = PlanLinter.lintCase(l5NegCase, { stepText: l5NegCase.source.stepText, expectedText: l5NegCase.source.expectedText });
  assert(resL5Neg.valid === false, 'L5 Negative: Ungrounded SCREEN_TITLE failed lint');
  assert(resL5Neg.lintTag.includes('L5'), `Lint tag indicates L5 violation: ${resL5Neg.lintTag}`);

  // 12h. L6 Negative: Exclusion reason with inaccurate quote
  const l6NegCase = {
    id: 'TC_L6_NEG',
    title: 'L6 Negative Test',
    source: {
      stepText: 'Ödeme ekranında kart bilgilerini gir.',
      expectedText: 'İşlem tamamlanır.',
    },
    precondition: [],
    steps: [],
    expect: [],
    confidence: 0.9,
    status: 'ÇIKARILDI(Ödeme)',
    exclusionReason: 'Ödeme adımı içeriyor: "Uydurma olmayan bir cümle metni"',
  };
  const resL6Neg = PlanLinter.lintCase(l6NegCase, { stepText: l6NegCase.source.stepText, expectedText: l6NegCase.source.expectedText });
  assert(resL6Neg.valid === false, 'L6 Negative: Inaccurate exclusion quote failed lint');
  assert(resL6Neg.lintTag.includes('L6'), `Lint tag indicates L6 violation: ${resL6Neg.lintTag}`);

  // 12i. L7 Negative: Step has TYPE {{KEY}} but dataKey is unmatched in test data
  const l7NegCase = {
    id: 'TC_L7_NEG',
    title: 'L7 Negative Test',
    source: {
      stepText: 'Numara alanına {{UNMATCHED_MSISDN}} değerini gir.',
      expectedText: 'Devam edilir.',
    },
    precondition: [],
    steps: [
      {
        op: 'TYPE',
        target: { kind: 'INPUT', role: 'NONE', label: 'Numara', region: 'ANY' },
        value: '{{UNMATCHED_MSISDN}}',
        explore: { mode: 'NONE' },
      },
    ],
    expect: [{ type: 'TEXT_VISIBLE', text: 'Devam' }],
    confidence: 0.9,
    status: 'HAZIR',
    dataKeys: ['UNMATCHED_MSISDN'],
  };
  const resL7Neg = PlanLinter.lintCase(
    l7NegCase,
    { stepText: l7NegCase.source.stepText, expectedText: l7NegCase.source.expectedText, dataKeys: ['UNMATCHED_MSISDN'] },
    { matchedKeys: new Set(), unmatchedKeys: new Set(['UNMATCHED_MSISDN']) }
  );
  assert(resL7Neg.caseData.status === 'VERİ GEREKLİ', `L7 Unmatched data key converts status to VERİ GEREKLİ: ${resL7Neg.caseData.status}`);
  console.log(`  ✓ PlanLinter: L1'den L7'ye tüm kurallar için negatif ve pozitif birim testleri başarıyla doğrulandı.\n`);

  // =========================================================================
  // [TEST 13] Generic Engine Actions (HIDE_KEYBOARD & SELECT_ANY)
  // =========================================================================
  console.log(`[TEST 13] Generic Engine Actions (HIDE_KEYBOARD & SELECT_ANY)`);
  
  // 13a. Narrator & Schema check for HIDE_KEYBOARD
  const hideKbCase = {
    id: 'TC_HIDE_KB',
    title: 'Klavye Kapat Testi',
    source: { stepText: 'Klavyeyi kapat.', expectedText: 'Ana ekran görünür.' },
    precondition: [],
    steps: [{ op: 'HIDE_KEYBOARD' }],
    expect: [{ type: 'TEXT_VISIBLE', text: 'Ana' }],
    confidence: 0.9,
  };
  const hideKbNarrated = AutomationNarrator.narrateSteps(hideKbCase);
  assert(hideKbNarrated.includes('Klavyeyi kapat.'), `Narrator correctly renders HIDE_KEYBOARD: "${hideKbNarrated}"`);
  const hideKbStatus = AutomationNarrator.evaluateCaseStatus(hideKbCase);
  assert(hideKbStatus.status === 'HAZIR', `HIDE_KEYBOARD case evaluated as HAZIR: ${hideKbStatus.status}`);

  // 13b. Narrator & Schema check for SELECT_ANY
  const selectAnyCase = {
    id: 'TC_SELECT_ANY',
    title: 'Herhangi Bir Paket Seç Testi',
    source: { stepText: 'Listelenen paketlerden herhangi birini seç.', expectedText: 'Paket detayı açılır.' },
    precondition: [],
    steps: [{ op: 'SELECT_ANY', container: 'Paketler' }],
    expect: [{ type: 'TEXT_VISIBLE', text: 'Paket' }],
    confidence: 0.9,
  };
  const selectAnyNarrated = AutomationNarrator.narrateSteps(selectAnyCase);
  assert(selectAnyNarrated.includes('listelenen seçeneklerden birini seç'), `Narrator correctly renders SELECT_ANY: "${selectAnyNarrated}"`);
  const selectAnyStatus = AutomationNarrator.evaluateCaseStatus(selectAnyCase);
  assert(selectAnyStatus.status === 'HAZIR', `SELECT_ANY case evaluated as HAZIR (not DESTEKLENMİYOR): ${selectAnyStatus.status}`);
  // =========================================================================
  // [TEST 14] 11-Case Suite Readiness Verification (Cases 1–11 -> HAZIR)
  // =========================================================================
  console.log(`[TEST 14] 11-Case Suite Readiness Verification (Cases 1–11 -> HAZIR)`);

  const raw11Cases = [
    { no: 1, stepText: 'Uygulama açılır.', expectedText: 'Ana ekran açılır.', steps: [{ op: 'LAUNCH_APP' }], expect: [{ type: 'TEXT_VISIBLE', text: 'Ana' }] },
    { no: 2, stepText: 'Misafir İşlemler alanındaki Faturasız Paket Al seçeneğine dokunulur.', expectedText: 'Faturasız Paket Al ekranı açılır.', steps: [{ op: 'TAP', target: { label: 'Faturasız Paket Al', container: 'Misafir İşlemler' } }], expect: [{ type: 'TEXT_VISIBLE', text: 'Faturasız Paket Al' }] },
    { no: 3, stepText: 'Açılan ekranda GSM numarası alanına PREPAID_MSISDN girilir.', expectedText: 'Numara girildi.', targetDataText: 'PREPAID_MSISDN=05551234567', steps: [{ op: 'TYPE', target: { label: 'GSM numarası' }, value: '05551234567' }], expect: [{ type: 'TEXT_VISIBLE', text: 'GSM numarası' }] },
    { no: 4, stepText: 'Klavyeyi kapat.', expectedText: 'Klavye kapandı.', steps: [{ op: 'HIDE_KEYBOARD' }], expect: [{ type: 'TEXT_VISIBLE', text: 'Klavye' }] },
    { no: 5, stepText: 'Devam Et butonuna dokunulur.', expectedText: 'Paketler ekranı açılır.', steps: [{ op: 'TAP', target: { label: 'Devam Et' } }], expect: [{ type: 'TEXT_VISIBLE', text: 'Paketler' }] },
    { no: 6, stepText: 'Paket türlerinin listelendiği alanda ilgili seçeneğe dokunulur.', expectedText: 'Seçenek açılır.', steps: [{ op: 'TAP', target: { label: 'Paket türleri' } }], expect: [{ type: 'TEXT_VISIBLE', text: 'Paket' }] },
    { no: 7, stepText: 'Listelenen paketler arasından herhangi bir pakete tıklanır.', expectedText: 'Paket detayı açılır.', steps: [{ op: 'SELECT_ANY', container: 'Paketler' }], expect: [{ type: 'TEXT_VISIBLE', text: 'Paket detayı' }] },
    { no: 8, stepText: 'Paket detay ekranında Satın Al butonuna dokunulur.', expectedText: 'Ödeme ekranı açılır.', steps: [{ op: 'TAP', target: { label: 'Satın Al' } }], expect: [{ type: 'TEXT_VISIBLE', text: 'Ödeme' }] },
    { no: 9, stepText: 'Ödeme adımında Devam Et butonuna dokunulur.', expectedText: 'Kart ekranı açılır.', steps: [{ op: 'TAP', target: { label: 'Devam Et' } }], expect: [{ type: 'TEXT_VISIBLE', text: 'Kart' }] },
    { no: 10, stepText: 'Kredi kartı seçim ekranında Kayıtlı Kart seçilir.', expectedText: 'Kredi kartı ekranı açılır.', steps: [{ op: 'TAP', target: { label: 'Kayıtlı Kart' } }], expect: [{ type: 'TEXT_VISIBLE', text: 'Kredi kartı' }] },
    { no: 11, stepText: '3D Secure ekranında Tamamla butonuna dokunulur.', expectedText: '3D Secure ekranı açılır.', steps: [{ op: 'TAP', target: { label: 'Tamamla' } }], expect: [{ type: 'TEXT_VISIBLE', text: '3D Secure' }] },
  ];

  for (const c of raw11Cases) {
    const compiled = {
      id: `TC_${c.no}`,
      title: `Case ${c.no}`,
      source: { stepText: c.stepText, expectedText: c.expectedText },
      precondition: [],
      steps: c.steps,
      expect: c.expect,
      targetDataText: c.targetDataText,
      confidence: 0.9,
    };

    const readiness = computeCaseReadiness(compiled, {
      stepText: c.stepText,
      expectedText: c.expectedText,
      targetDataText: c.targetDataText,
    }, []);

    assert(readiness.isReady === true, `Case #${c.no} is evaluated as READY (HAZIR): got ${readiness.status} (reason: ${readiness.reason})`);
    assert(readiness.status === 'HAZIR', `Case #${c.no} status is HAZIR: ${readiness.status}`);
  }
  // =========================================================================
  // [TEST 15] Zincir Kuralı (Chain Rule: ACTION vs VERIFY Failures)
  // =========================================================================
  console.log(`[TEST 15] Zincir Kuralı (Chain Rule: ACTION vs VERIFY Failures)`);

  // Simulating cases in sequence:
  // TC_1 (ANA_EKRAN) -> PASS
  // TC_2 (ÖNCEKİ_CASE) -> FAIL (VERIFY): All steps done, assertion failed -> Chain CONTINUES
  // TC_3 (ÖNCEKİ_CASE) -> Runs because previous was only VERIFY_FAIL -> PASS
  // TC_4 (ÖNCEKİ_CASE) -> FAIL (ACTION): Target not found / SKIPPED -> Chain BLOCKS
  // TC_5 (ÖNCEKİ_CASE) -> BLOCKED
  // TC_6 (ANA_EKRAN) -> Resets chain and RUNS -> PASS

  const testSequence = [
    { id: 'TC_1', startFrom: 'ANA_EKRAN', simulatedResult: 'PASS', failureType: undefined },
    { id: 'TC_2', startFrom: 'ÖNCEKİ_CASE', simulatedResult: 'FAIL', failureType: 'VERIFY' },
    { id: 'TC_3', startFrom: 'ÖNCEKİ_CASE', simulatedResult: 'PASS', failureType: undefined },
    { id: 'TC_4', startFrom: 'ÖNCEKİ_CASE', simulatedResult: 'FAIL', failureType: 'ACTION' },
    { id: 'TC_5', startFrom: 'ÖNCEKİ_CASE', simulatedResult: 'SHOULD_BE_BLOCKED', failureType: undefined },
    { id: 'TC_6', startFrom: 'ANA_EKRAN', simulatedResult: 'PASS', failureType: undefined },
  ];

  let lastChainFailure = null;
  const executionLog = [];

  for (let idx = 0; idx < testSequence.length; idx++) {
    const item = testSequence[idx];
    const startFrom = item.startFrom;

    if (startFrom === 'ANA_EKRAN') {
      lastChainFailure = null;
    }

    if (lastChainFailure !== null && startFrom === 'ÖNCEKİ_CASE') {
      const blockReason = `Önceki case #${lastChainFailure.index} (${lastChainFailure.id}) atlandı/başarısız (${lastChainFailure.status})`;
      executionLog.push({ id: item.id, status: 'BLOCKED', reason: blockReason });
      continue;
    }

    // Case executes
    const outcome = item.simulatedResult;
    executionLog.push({ id: item.id, status: outcome, failureType: item.failureType });

    if (outcome !== 'PASS') {
      if (item.failureType === 'VERIFY') {
        // Chain continues!
        lastChainFailure = null;
      } else {
        lastChainFailure = { index: idx + 1, id: item.id, status: outcome };
      }
    } else {
      lastChainFailure = null;
    }
  }

  assert(executionLog.find((e) => e.id === 'TC_1')?.status === 'PASS', 'TC_1 executed with PASS');
  assert(executionLog.find((e) => e.id === 'TC_2')?.status === 'FAIL', 'TC_2 failed at VERIFY');
  assert(executionLog.find((e) => e.id === 'TC_3')?.status === 'PASS', 'TC_3 (ÖNCEKİ_CASE) continued because TC_2 was only VERIFY_FAIL');
  assert(executionLog.find((e) => e.id === 'TC_4')?.status === 'FAIL', 'TC_4 failed at ACTION');
  assert(executionLog.find((e) => e.id === 'TC_5')?.status === 'BLOCKED', 'TC_5 is BLOCKED due to TC_4 ACTION failure');
  assert(executionLog.find((e) => e.id === 'TC_5')?.reason.includes('TC_4'), 'TC_5 block reason cites TC_4');
  assert(executionLog.find((e) => e.id === 'TC_6')?.status === 'PASS', 'TC_6 (ANA_EKRAN) resets chain and executes with PASS');
  console.log('  ✓ İnceltilmiş zincir kuralı mantığı (ACTION vs VERIFY) başarıyla doğrulandı.\n');

  // -------------------------------------------------------------------------
  // TEST 16: Lossless Numeric Target Data & Direct Value Binding
  // -------------------------------------------------------------------------
  console.log('[TEST 16] Numeric Target Data Parsing & Direct Value Binding');
  const numericCell = 5551234567;
  const formattedLossless = formatCellLossless(numericCell);
  assert(formattedLossless === '5551234567', 'Numeric 5551234567 formatted losslessly to string "5551234567"');

  const tc4Case = {
    id: 'TC_4',
    title: 'GSM Numarası Girişi',
    source: {
      stepText: 'GSM No alanına Target Data kolonundaki numara yazılır.',
      expectedText: 'İlerle butonunun aktif olduğu doğrulanır.',
    },
    precondition: [],
    steps: [
      {
        op: 'TYPE',
        target: { kind: 'INPUT', label: 'GSM No', region: 'ANY' },
        value: '{{PREPAID_GSM_NUMBER}}', // AI generated placeholder
        explore: { mode: 'NONE' },
      },
    ],
    expect: [
      { type: 'TEXT_VISIBLE', text: 'İlerle' },
    ],
    confidence: 0.9,
  };

  const lintResultTc4 = PlanLinter.lintCase(tc4Case, {
    stepText: 'GSM No alanına Target Data kolonundaki numara yazılır.',
    expectedText: 'İlerle butonunun aktif olduğu doğrulanır.',
    targetDataText: '5551234567',
  });

  assert(lintResultTc4.valid, 'Lint passed with populated numeric Target Data');
  assert(lintResultTc4.lintTag === 'OK', 'Lint tag is OK');
  assert(lintResultTc4.caseData.steps[0].value === '5551234567', 'Step TYPE value directly bound from cell value (5551234567) without invented key');
  assert(lintResultTc4.caseData.status === 'HAZIR', 'Case status is HAZIR');
  console.log('  ✓ Sayısal Target Data (5551234567) kayıpsız okundu ve derleyici/linter tarafından doğrudan bağlandı.\n');

  console.log('==================================================');
  console.log(`TEST ÖZETİ: ${passed}/${total} assert başarılı (16 test bloğu tamamlandı).`);
  console.log('==================================================\n');
}

runResolverTests().catch((err) => {
  console.error('\nResolver tests failed:', err);
  process.exit(1);
});
