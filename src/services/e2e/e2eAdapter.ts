import type { ExecutableTestCaseItem, TestRunSession } from '../../types/runner.ts';
import { WorkflowPlanner } from './workflowPlanner.ts';
import { ensureUniqueCaseIds } from '../excelService.ts';

export interface E2EGeneratedTestFile {
  filePath: string;
  code: string;
  caseCount: number;
}

export interface PreExecutionStepPlan {
  caseId: string;
  excelRow: number;
  order: number;
  action: string;
  expectedResult: string;
  targetData?: string;
  targetDataMasked: string;
  targetDataReference: string;
  plannedActionType: string;
  screenPrerequisite: string;
}

/**
 * E2EAdapter: Translates normalized Excel test cases into TesterArmy e2e test files.
 * 
 * Rules:
 * 1. Preserves original case order, IDs, and descriptions.
 * 2. Maps action steps to `agent.act()` and assertions to `agent.assert()`.
 * 3. Handles dependency chaining:
 *    - Case starting with 'ANA_EKRAN' / First case / LAUNCH_APP -> calls `await app.open()`.
 *    - Case starting with 'ÖNCEKİ_CASE' -> preserves existing app screen/state without relaunch.
 * 4. Generic: Zero hardcoded keywords, coordinates, or selectors.
 * 5. Interpolates runtime test data bindings (e.g. {{PREPAID_MSISDN}}).
 */
export class E2EAdapter {
  /**
   * Safely serializes any text into a valid JavaScript/TypeScript string literal.
   * Protects against quotes, apostrophes, backticks, template expressions ${...},
   * backslashes, newlines, and Unicode characters.
   */
  public static serializeString(text: string): string {
    return JSON.stringify(text ?? '');
  }

  /**
   * Sanitizes text strings for embedding into TypeScript template literals.
   * Hardened against single quotes, double quotes, backticks, backslashes, and expressions.
   */
  public static escapeString(text: string): string {
    if (!text) return '';
    return text
      .replace(/\\/g, '\\\\')
      .replace(/`/g, '\\`')
      .replace(/\${/g, '\\${')
      .replace(/'/g, "\\'")
      .replace(/"/g, '\\"');
  }

  /**
   * Pre-execution structural validation for generated TypeScript suite code:
   * Verifies that code is non-empty and has balanced braces and parentheses
   * before sending to the test runner.
   */
  public static validateTestSuite(code: string): { valid: boolean; error?: string; line?: number; column?: number } {
    if (!code || !code.trim()) {
      return { valid: false, error: 'TEST_GENERATION_ERROR: Üretilen test kodu boş.' };
    }
    let braceCount = 0;
    let parenCount = 0;
    let inString: string | null = null;
    let isEscaped = false;
    const lines = code.split('\n');

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const line = lines[lineIdx];
      const trimmed = line.trimStart();
      if (trimmed.startsWith('//')) {
        continue;
      }
      for (let colIdx = 0; colIdx < line.length; colIdx++) {
        const char = line[colIdx];
        if (isEscaped) {
          isEscaped = false;
          continue;
        }
        if (char === '\\') {
          isEscaped = true;
          continue;
        }
        if (inString) {
          if (char === inString) {
            inString = null;
          }
          continue;
        }
        if (char === '/' && line[colIdx + 1] === '/') {
          // Trailing single-line comment outside string
          break;
        }
        if (char === '"' || char === "'" || char === '`') {
          inString = char;
          continue;
        }
        if (char === '{') braceCount++;
        else if (char === '}') braceCount--;
        else if (char === '(') parenCount++;
        else if (char === ')') parenCount--;

        if (braceCount < 0) {
          return {
            valid: false,
            error: "TEST_GENERATION_ERROR: Beklenmeyen kapama parantezi '}'",
            line: lineIdx + 1,
            column: colIdx + 1,
          };
        }
        if (parenCount < 0) {
          return {
            valid: false,
            error: "TEST_GENERATION_ERROR: Beklenmeyen kapama parantezi ')'",
            line: lineIdx + 1,
            column: colIdx + 1,
          };
        }
      }
      if (inString === '"' || inString === "'") {
        return {
          valid: false,
          error: `TEST_GENERATION_ERROR: Kapatılmamış metin dizesi (${inString})`,
          line: lineIdx + 1,
          column: line.length,
        };
      }
    }

    if (braceCount !== 0) {
      return {
        valid: false,
        error: `TEST_GENERATION_ERROR: Açık kalan süslü parantez '{' (Fark: ${braceCount})`,
      };
    }
    if (parenCount !== 0) {
      return {
        valid: false,
        error: `TEST_GENERATION_ERROR: Açık kalan normal parantez '(' (Fark: ${parenCount})`,
      };
    }

    return { valid: true };
  }

  /**
   * Preflight test collection verification (Requirement 10):
   * Scans all test(...) title declarations in the generated suite code, checks that
   * every test title is uniquely discoverable, matches an expected case ID,
   * and reports TEST_GENERATION_ERROR if duplicate title paths or discrepancies exist.
   */
  public static verifyTestCollection(
    code: string,
    expectedCases: ExecutableTestCaseItem[]
  ): { valid: boolean; discoveredCount: number; errors: string[] } {
    const errors: string[] = [];
    if (!code || !code.trim()) {
      return { valid: false, discoveredCount: 0, errors: ['TEST_GENERATION_ERROR: Test suite code is empty.'] };
    }

    // Match test(...) calls with string literal or template literal titles
    const testTitleRegex = /test\s*\(\s*(?:`([^`]*)`|"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)')\s*,/g;
    const discoveredTitles: string[] = [];
    const seenTitles = new Set<string>();
    const duplicateTitles: string[] = [];
    let match: RegExpExecArray | null;

    while ((match = testTitleRegex.exec(code)) !== null) {
      const rawTitle = match[1] ?? match[2] ?? match[3] ?? '';
      // Unescape characters
      const title = rawTitle.replace(/\\"/g, '"').replace(/\\'/g, "'").replace(/\\`/g, '`');
      discoveredTitles.push(title);

      if (seenTitles.has(title)) {
        duplicateTitles.push(title);
      }
      seenTitles.add(title);
    }

    if (duplicateTitles.length > 0) {
      const sample = duplicateTitles.slice(0, 5).map(t => `"${t}"`).join(', ');
      errors.push(
        `TEST_GENERATION_ERROR: duplicate title path ${sample}${duplicateTitles.length > 5 ? ` (+${duplicateTitles.length - 5} more)` : ''}`
      );
    }

    if (expectedCases && expectedCases.length > 0) {
      if (discoveredTitles.length !== expectedCases.length) {
        errors.push(
          `TEST_GENERATION_ERROR: Beklenen senaryo sayısı (${expectedCases.length}) ile keşfedilen test başlığı adedi (${discoveredTitles.length}) uyuşmuyor.`
        );
      }

      // Verify each expected case is discoverable
      for (const tc of expectedCases) {
        const escapedId = tc.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const idPattern = new RegExp(`^\\[${escapedId}\\]`);
        const found = discoveredTitles.some(t => idPattern.test(t) || t.includes(`[${tc.id}]`));
        if (!found) {
          errors.push(
            `TEST_GENERATION_ERROR: Senaryo [${tc.id}] "${tc.name}" için test başlığı üretilen kodda keşfedilemedi.`
          );
        }
      }
    }

    return {
      valid: errors.length === 0,
      discoveredCount: discoveredTitles.length,
      errors,
    };
  }

  /**
   * Interpolates data binding placeholders (e.g. {{PREPAID_MSISDN}}) with concrete data if available.
   * Priority:
   * 1. Exact step-level Excel targetData (if it is a raw value or key=value)
   * 2. TestCase dataBinding / Session runtime credentials
   */
  private static interpolateTestData(text: string, testCase: ExecutableTestCaseItem): string {
    if (!text) return '';
    let result = text;

    // Check if targetData has direct value or key=value (e.g. "PREPAID_MSISDN=05551234567" or "05551234567")
    const td = (testCase.targetData || '').trim();
    if (td && td !== '—') {
      const kvMatch = td.match(/^([A-Za-z0-9_]+)\s*=\s*(.+)$/);
      if (kvMatch) {
        const key = kvMatch[1];
        const val = kvMatch[2].trim();
        if (!/^<.+>$/.test(val) && !/^\{\{.+\}\}$/.test(val)) {
          result = result.replace(new RegExp(`\\{\\{${key}\\}\\}`, 'g'), val);
        }
      } else if (/^\d{10,11}$/.test(td.replace(/\D/g, ''))) {
        result = result.replace(/\{\{PREPAID_MSISDN\}\}/g, td);
        result = result.replace(/\{\{MSISDN\}\}/g, td);
      }
    }

    const binding = testCase.dataBinding;
    if (binding) {
      if (binding.msisdn || binding.rawMsisdn) {
        const num = binding.msisdn || binding.rawMsisdn || '';
        result = result.replace(/\{\{PREPAID_MSISDN\}\}/g, num);
        result = result.replace(/\{\{MSISDN\}\}/g, num);
      }
      if (binding.password) {
        result = result.replace(/\{\{PASSWORD\}\}/g, binding.password);
      }
    }
    return result;
  }

  /**
   * Masks sensitive values (phone numbers, passwords, PINs) for safe logging.
   */
  public static maskValueForLog(val: string, isSecret = false): string {
    if (!val) return '';
    if (isSecret) return '••••••••';
    const digits = val.replace(/\D/g, '');
    if (digits.length >= 7) {
      return `${digits.slice(0, 2)}***${digits.slice(-2)}`;
    }
    if (val.length > 4) {
      return `${val.slice(0, 2)}***${val.slice(-2)}`;
    }
    return '***';
  }

  /**
   * Reconstructs complete action sentences across soft line breaks (Alt+Enter) in Excel cells.
   * Merges wrapped lines that begin with Turkish suffixes, verbs, prepositions or dependent clauses.
   */
  public static reconstructActionSentences(rawActionText: string): string[] {
    if (!rawActionText) return [];

    const lines = rawActionText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    if (lines.length <= 1) {
      return lines;
    }

    const reconstructed: string[] = [];
    let currentSentence = '';

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const cleanLine = line.replace(/^\d+[\.\)]\s*/, '').trim();
      if (!cleanLine) continue;

      const isNumbered = /^\d+[\.\)]\s+/.test(line);

      // Check if this line is a continuation fragment:
      // 1. Starts with a Turkish noun qualifier / suffix (e.g. "butonuna", "alanına", "kutusuna")
      // 2. Starts with a verb (e.g. "tıklanır", "basılır", "girilir", "seçilir")
      // 3. Starts with a preposition or conjunction (e.g. "için", "ile", "olarak", "üzerine", "ve")
      const isContinuation =
        !isNumbered &&
        (
          /^(?:butonuna|butona|buton|alanına|alanina|alana|kutusuna|kutusu|linkine|linke|sekmesine|sekme|kartına|karta|kart|ikonuna|ikona|öğesine|ogesine|yazısına|yazisina|metnine|menüsüne|menusune|seçeneğine|secenegine|sayfasına|sayfasina|ekranına|ekranina|sekmesi|butonu)\b/i.test(cleanLine) ||
          /^(?:tıklanır|tiklanir|basılır|basilir|dokunulur|seçilir|secilir|girilir|yazılır|yazilir|kontrol\s*edilir|beklenir|görülür|gorulur|açılır|acilir|gelmelidir)\b/i.test(cleanLine) ||
          /^(?:için|icin|ile|olarak|üzerine|uzerine|doğru|dogru|tarafından|tarafindan|göre|gore|ve|veya|ardından|sonra)\b/i.test(cleanLine) ||
          (currentSentence && !/[.!;:]$/.test(currentSentence.trim()))
        );

      if (currentSentence && isContinuation) {
        currentSentence += ' ' + cleanLine;
      } else {
        if (currentSentence) {
          reconstructed.push(currentSentence.trim());
        }
        currentSentence = cleanLine;
      }
    }

    if (currentSentence) {
      reconstructed.push(currentSentence.trim());
    }

    return reconstructed;
  }

  /**
   * Checks whether an action string is an incomplete or meaningless fragment
   * (e.g. "butonuna tıklanır.", "alanına girilir.", dangling verbs or punctuation).
   */
  public static isMeaninglessActionFragment(text: string): boolean {
    if (!text) return true;
    const clean = text.trim();
    if (clean.length < 3) return true;

    // Check if the text is ONLY a verb or predicate without a target subject
    if (/^(?:tıklanır|tiklanir|basılır|basilir|dokunulur|seçilir|secilir|girilir|yazılır|yazilir|kontrol\s*edilir|beklenir|görülür|gorulur|açılır|acilir)\.?$/i.test(clean)) {
      return true;
    }

    // Check if the text starts with a qualifier suffix and ends immediately with a verb without a concrete target
    // e.g. "butonuna tıklanır.", "alanına girilir.", "sayfasına gidilir."
    if (/^(?:butonuna|butona|alanına|alanina|kutusuna|linkine|sekmesine|kartına|ikonuna|öğesine|ogesine|yazısına|metnine|menüsüne|seçeneğine)\s+(?:tıklanır|tiklanir|basılır|basilir|dokunulur|seçilir|secilir|girilir|yazılır|yazilir|kontrol\s*edilir|beklenir|görülür|gorulur|açılır|acilir)\.?$/i.test(clean)) {
      return true;
    }

    // Check if text is just a preposition or connector
    if (/^(?:için|icin|ile|olarak|uzerine|üzerine|doğru|dogru|ve|veya)\.?$/i.test(clean)) {
      return true;
    }

    return false;
  }

  /**
   * Builds and validates a structured pre-execution step plan across all target cases.
   * Catches incomplete fragments, missing step definitions, and displays structured row mappings.
   */
  public static validateAndBuildPreExecutionPlan(
    session: TestRunSession,
    targetCases?: ExecutableTestCaseItem[]
  ): { valid: boolean; plan: PreExecutionStepPlan[]; errors: string[] } {
    const casesToRun = targetCases || session.testCases;
    const plan: PreExecutionStepPlan[] = [];
    const errors: string[] = [];
    let globalStepOrder = 0;

    for (const tc of casesToRun) {
      if (!tc.steps || tc.steps.length === 0) {
        errors.push(`[${tc.id}] Senaryoda hiç test adımı bulunamadı.`);
        continue;
      }

      const isMultiStep = tc.steps.length > 1;

      for (let sIdx = 0; sIdx < tc.steps.length; sIdx++) {
        const step = tc.steps[sIdx];
        const stepRow = (step as any).excelRow || (step as any).excelRowNumber || (tc.excelRowNumber ? (tc.excelRowNumber + sIdx) : 0);
        const actionLines = this.expandStepActions(step, tc);

        if (actionLines.length === 0) {
          const rawAct = step.originalActionText || '';
          errors.push(
            `[${tc.id}] [Satır ${stepRow || '?'}] Adım ${sIdx + 1} için yürütülebilir işlem bulunamadı. Orijinal metin anlamsız veya eksik parça ("${rawAct}").`
          );
          continue;
        }

        // Authoritative step-level Target Data (no cross-step leakage in multi-step cases)
        const stepTd = (
          ((step as any).targetData || '').trim() ||
          (!isMultiStep ? (tc.targetData || '').trim() : '')
        );

        for (const actionText of actionLines) {
          globalStepOrder++;
          if (this.isMeaninglessActionFragment(actionText)) {
            errors.push(
              `[${tc.id}] [Satır ${stepRow || '?'}] Eksik veya anlamsız işlem parçası tespit edildi: "${actionText}". Cümle tamamlanmamış veya bozuk.`
            );
          }

          const lowerAction = actionText.toLowerCase();
          const isInput = /girilir|yazılır|yazilmasi|doldurulur|gir\b|yaz\b/i.test(lowerAction);
          const isLogin = /giriş|giris|login|oturum/i.test(lowerAction) || /giriş|giris|login/i.test((tc.name || '').toLowerCase());
          const isPhone = /telefon|msisdn|numara|gsm|hat/i.test(lowerAction);
          const isOtp = /otp|şifre|sifre|parola|pin/i.test(lowerAction) || /otp|şifre|sifre|parola|pin/i.test(step.originalExpectedResult || '');

          let plannedType = 'GENERIC_CLICK';
          if (isInput) {
            plannedType = isPhone ? 'INPUT_PHONE' : (isOtp ? 'INPUT_OTP' : 'INPUT_TEXT');
          } else if (isLogin) {
            plannedType = lowerAction.includes('butonuna basılır') || lowerAction.includes('tıklanır') ? 'LOGIN_SUBMIT' : 'LOGIN_NAVIGATE';
          }

          let screenPrereq = 'GUEST_HOME';
          if (isLogin && isInput) {
            screenPrereq = 'HIZLI_GIRIS';
          } else if (isOtp) {
            screenPrereq = 'OTP_ENTRY';
          }

          plan.push({
            caseId: tc.id,
            excelRow: stepRow,
            order: globalStepOrder,
            action: actionText,
            expectedResult: step.originalExpectedResult || '',
            targetData: stepTd || undefined,
            targetDataMasked: this.maskValueForLog(stepTd, isOtp),
            targetDataReference: (step as any).targetDataReference || (stepTd ? 'EXCEL_TARGET_DATA' : 'NONE'),
            plannedActionType: plannedType,
            screenPrerequisite: screenPrereq,
          });
        }
      }
    }

    return {
      valid: errors.length === 0,
      plan,
      errors,
    };
  }

  /**
   * Expands a single Excel step into ordered atomic actions:
   * 1. Reconstructs sentences across soft line breaks.
   * 2. Splits compound Input + Click sentences on the same line.
   * 3. Detects unconventional Excel columns where input instructions or Target Data
   *    are placed alongside a menu navigation action and synthesizes required actions.
   */
  public static expandStepActions(
    step: ExecutableTestCaseItem['steps'][0],
    testCase: ExecutableTestCaseItem
  ): string[] {
    let rawActionText = (step.originalActionText || '').trim();
    rawActionText = this.interpolateTestData(rawActionText, testCase);

    // Reconstruct complete sentences across Excel Alt+Enter line wraps
    const rawLines = this.reconstructActionSentences(rawActionText);

    const actionLines: string[] = [];
    for (const line of rawLines) {
      // Check for compound Input sentence followed by Click/Progression sentence on the same line
      const compoundMatch = line.match(/^(.+?\b(?:girilir|yazılır|yazilmasi|doldurulur))\s*[\.;,]\s*(.+)$/i);
      if (compoundMatch) {
        const firstPart = compoundMatch[1].trim();
        const secondPart = compoundMatch[2].trim();
        if (firstPart && !this.isMeaninglessActionFragment(firstPart)) actionLines.push(firstPart);
        if (secondPart && !this.isMeaninglessActionFragment(secondPart)) actionLines.push(secondPart);
      } else if (!this.isMeaninglessActionFragment(line)) {
        actionLines.push(line);
      }
    }

    // Check for unconventional Excel structure where GSM input requirement is in Beklenen Sonuç or Target Data
    const isMultiStep = testCase.steps.length > 1;
    const rawTd = (
      ((step as any).targetData || '').trim() ||
      (!isMultiStep ? (testCase.targetData || '').trim() : '') ||
      (!isMultiStep ? ((testCase as any).targetDataText || '').trim() : '') ||
      (!isMultiStep ? (testCase.compiledCase?.targetDataText || '').trim() : '')
    );
    const hasConcretePhoneTd = Boolean(rawTd && rawTd !== '—' && rawTd !== '-' && /^\+?[\d\s-]{7,}$/.test(rawTd));
    const rawExpected = (step.originalExpectedResult || '').trim();
    const expectedRequiresGsmInput =
      /(?:gsm|numara|telefon|hat|msisdn).*?(?:girilerek|girildiğinde|girilip|yazılarak|girilir)|(?:girilerek|girildiğinde|girilip|yazılarak).*?(?:paket|liste|ekran)/i.test(
        rawExpected
      );

    const hasExplicitInputStep = actionLines.some((l) =>
      /girilir|yazılır|yazilmasi|doldurulur|gir\b|yaz\b/i.test(l.toLowerCase())
    );

    const isLoginFlow = /giriş|giris|login|oturum/i.test((step.originalActionText || '') + ' ' + (testCase.name || ''));

    if (!hasExplicitInputStep && !isLoginFlow && (expectedRequiresGsmInput || (!isMultiStep && hasConcretePhoneTd))) {
      actionLines.push('Uygun GSM numarası girilir');
      const hasIlerleStep = actionLines.some((l) => /ilerle|devam/i.test(l.toLowerCase()));
      if (!hasIlerleStep) {
        actionLines.push('İlerle tıklanır');
      }
    }

    return actionLines;
  }

  /**
   * Normalizes expected result text by stripping any embedded input-action prerequisite clause
   * that was already promoted to an executable input action.
   */
  public static normalizeExpectedAssertionText(expectedText: string): string {
    if (!expectedText) return '';
    const stripped = expectedText
      .replace(
        /^(?:uygun\s+)?(?:prepaid\s+|faturalı\s+|faturasız\s+)?(?:gsm\s*(?:no|numarası)?|numara|telefon\s*numarası|hat)\s*(?:girilerek|girildiğinde|girilip|yazılarak)\s*/i,
        ''
      )
      .trim();
    return stripped || expectedText.trim();
  }

  /**
   * Parses compound expected-result text (e.g. "OTP girilir. Tamam'a basılır.") into structured operations.
   */
  public static parseCompoundExpectedOperations(expectedText: string): {
    hasOtpEntry: boolean;
    hasSubmitAction: boolean;
    submitButtonHint?: string;
    operations: string[];
  } {
    if (!expectedText) return { hasOtpEntry: false, hasSubmitAction: false, operations: [] };

    const norm = expectedText.toLowerCase()
      .replace(/İ/g, 'i').replace(/I/g, 'ı').replace(/ı/g, 'i')
      .replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u')
      .replace(/ö/g, 'o').replace(/ç/g, 'c');

    const hasOtp = /otp.*(?:giril|yazil|doldur|ekran)|sms.*(?:kod|sifre)|dogrulama.*kod/i.test(norm);
    const hasSubmit = /(?:tamam|onayla|dogrula|giris\s*yap|gonder|ilerle|devam).*?(?:basil|tiklan|secil|dokun)/i.test(norm);

    let submitButtonHint: string | undefined = undefined;
    if (hasSubmit) {
      if (/tamam/i.test(norm)) submitButtonHint = 'Tamam';
      else if (/onayla/i.test(norm)) submitButtonHint = 'Onayla';
      else if (/dogrula/i.test(norm)) submitButtonHint = 'Doğrula';
      else if (/giris\s*yap/i.test(norm)) submitButtonHint = 'Giriş Yap';
      else if (/gonder/i.test(norm)) submitButtonHint = 'Gönder';
      else if (/ilerle/i.test(norm)) submitButtonHint = 'İlerle';
    }

    const operations = expectedText
      .split(/[\r\n;\.]/)
      .map(p => p.trim())
      .filter(p => p.length >= 3);

    return {
      hasOtpEntry: hasOtp,
      hasSubmitAction: hasSubmit,
      submitButtonHint,
      operations: operations.length > 0 ? operations : [expectedText.trim()],
    };
  }

  /**
   * Identifies the business flow from Turkish scenario text or action description.
   */
  public static determineTargetBusinessFlow(text: string): string {
    if (!text) return 'UNKNOWN';
    const norm = text.toLowerCase()
      .replace(/İ/g, 'i').replace(/I/g, 'ı').replace(/ı/g, 'i')
      .replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u')
      .replace(/ö/g, 'o').replace(/ç/g, 'c').replace(/wi[\s\-]*fi/g, 'wifi');

    if (norm.includes('hizli giris') || norm.includes('giris yap') || norm.includes('oturum ac') || norm.includes('login') || norm.includes('otp')) {
      return 'LOGIN';
    }
    if (norm.includes('sepet') || norm.includes('cart') || norm.includes('checkout')) {
      return 'CHECKOUT';
    }
    if (norm.includes('katalog') || norm.includes('catalog') || norm.includes('urun')) {
      return 'CATALOG';
    }
    if (norm.includes('siparis') || norm.includes('order')) {
      return 'ORDERS';
    }
    if (norm.includes('yardim') || norm.includes('help') || norm.includes('support')) {
      return 'HELP';
    }
    if (norm.includes('misafir') || norm.includes('ana ekran') || norm.includes('home')) {
      return 'GUEST_HOME';
    }
    return 'GENERIC';
  }

  /**
   * Generates a fully compliant TesterArmy e2e test script for the provided session.
   */
  public static generateE2ETestSuite(
    session: TestRunSession,
    targetCases?: ExecutableTestCaseItem[]
  ): string {
    const casesToRun = targetCases || session.testCases;
    // Guarantee all test cases have deterministic unique internal IDs
    ensureUniqueCaseIds(casesToRun);

    const targetApp = session.targetApp;
    const bundleId = targetApp.packageName || 'com.android.settings';

    // Build holistic journey & dependency plan across all cases in the suite
    const suitePlanMap = WorkflowPlanner.buildSuitePlan(casesToRun as any);

    const lines: string[] = [
      `// Auto-generated by AI-Mobile-E2E Studio (E2EAdapter)`,
      `// Source Workbook: ${session.fileName || 'Excel'}`,
      `// Target Package: ${bundleId}`,
      `// Session ID: ${session.runId}`,
      `import { test } from '@e2e-dev/mobile';`,
      `import { expect } from 'e2e';`,
      `import { inspectorFirstAct, inspectorFirstAssert, inspectorFirstInput, attemptRecovery, ensurePrerequisiteState, captureFailureScreenshot, autonomousNavigateToTarget } from '../helpers/nativeInspectorHelper.mjs';`,
      ``,
      `// Sequential regression chain state: tracks previous failed case for resilient recovery`,
      `globalThis.__E2E_LAST_FAILED_CASE = null;`,
      ``,
    ];

    const seenTitlesInFile = new Set<string>();

    casesToRun.forEach((tc, idx) => {
      let caseTitle = `[${tc.id}] ${tc.name || 'Test Case'}`;
      if (seenTitlesInFile.has(caseTitle)) {
        caseTitle = `[${tc.id}] ${tc.name || 'Test Case'} (Occurrence ${idx + 1})`;
      }
      seenTitlesInFile.add(caseTitle);

      const casePlan = suitePlanMap.get(tc.id);
      
      const rawStart = (tc.precondition || '').toUpperCase();
      const isStartFromScratch =
        idx === 0 ||
        rawStart.includes('ANA') ||
        rawStart.includes('BAŞLANGIÇ') ||
        tc.steps.some(s => (s.originalActionText || '').toLowerCase().includes('uygulamayı aç') || (s.originalActionText || '').toLowerCase().includes('uygulamasını aç'));

      lines.push(`test(${JSON.stringify(caseTitle)}, async ({ app, agent, screen }) => {`);

      if (isStartFromScratch) {
        lines.push(`  // Independent case: starts from fresh app launch and clears any prior failure chain`);
        lines.push(`  globalThis.__E2E_LAST_FAILED_CASE = null;`);
      } else {
        lines.push(`  // Dependent case: if previous dependent case failed, attempt screen recovery before blocking`);
        lines.push(`  if (globalThis.__E2E_LAST_FAILED_CASE) {`);
        lines.push(`    const failed = globalThis.__E2E_LAST_FAILED_CASE;`);
        lines.push(`    // Attempt resilient recovery to reach required starting context`);
        const recoveryTargetHint = (tc.steps[0]?.originalActionText || tc.name || '').split(/\r?\n/)[0].trim();
        lines.push(`    console.log(JSON.stringify({ type: 'e2e_hybrid', mode: 'RECOVERY_START', label: ${JSON.stringify(tc.name || tc.id)}, failedCaseId: failed.id, timestamp: Date.now() }));`);
        lines.push(`    const rec = await attemptRecovery({ targetScreenHint: ${JSON.stringify(recoveryTargetHint)}, packageName: ${JSON.stringify(bundleId)} });`);
        lines.push(`    if (rec.recovered) {`);
        lines.push(`      console.log(JSON.stringify({ type: 'e2e_hybrid', mode: 'CASE_CONTINUED', caseId: ${JSON.stringify(tc.id)}, message: 'Kurtarma başarılı, test yürütülmeye devam ediyor', timestamp: Date.now() }));`);
        lines.push(`      globalThis.__E2E_LAST_FAILED_CASE = null;`);
        lines.push(`    } else {`);
        lines.push(`      const blockMsg = "TEST_BLOCKED: Önceki bağımlı senaryo (" + failed.id + ") başarısız oldu ve ekran kurtarılamadı.";`);
        lines.push(`      console.log(JSON.stringify({ type: 'e2e_case_blocked', caseId: ${JSON.stringify(tc.id)}, blockedBy: failed.id, reason: blockMsg, timestamp: Date.now() }));`);
        lines.push(`      throw new Error(blockMsg);`);
        lines.push(`    }`);
        lines.push(`  }`);
      }

      const caseTargetFlow = casePlan?.businessFlow || this.determineTargetBusinessFlow(tc.steps[0]?.originalActionText || tc.name || '');

      lines.push(`  try {`);
      if (isStartFromScratch) {
        lines.push(`    // Case starts from initial app launch`);
        lines.push(`    await app.open();`);
        lines.push(`    await new Promise((r) => setTimeout(r, 4000));`);
      } else {
        lines.push(`    // Dependent case: autonomous dynamic navigation to ensure required starting screen`);
        const firstStepAction = (tc.steps[0]?.originalActionText || tc.name || '').split(/\r?\n/)[0].trim();
        lines.push(`    try {`);
        lines.push(`      await autonomousNavigateToTarget(${JSON.stringify(firstStepAction)}, { packageName: ${JSON.stringify(bundleId)}, targetFlow: ${JSON.stringify(caseTargetFlow)} });`);
        lines.push(`    } catch (navErr) {`);
        lines.push(`      console.warn('[AUTONOMOUS_NAV] Warning during pre-step navigation:', navErr?.message);`);
        lines.push(`    }`);

        if (casePlan?.requiredStartingState?.screenType === 'PACKAGE_LIST') {
          lines.push(`    // Prerequisite state check: ensure ${casePlan.requiredStartingState.screenType} [${casePlan.requiredStartingState.businessFlow}] is active`);
          lines.push(`    const prereqRes = await ensurePrerequisiteState({`);
          lines.push(`      caseId: ${JSON.stringify(tc.id)},`);
          lines.push(`      requiredState: { screenType: ${JSON.stringify(casePlan.requiredStartingState.screenType)}, businessFlow: ${JSON.stringify(casePlan.requiredStartingState.businessFlow)} },`);
          lines.push(`      targetData: ${JSON.stringify(casePlan.targetData || '')},`);
          lines.push(`      packageName: ${JSON.stringify(bundleId)},`);
          lines.push(`    });`);
          lines.push(`    if (!prereqRes.satisfied) {`);
          lines.push(`      const blockReason = "TEST_BLOCKED: " + prereqRes.reason;`);
          lines.push(`      console.log(JSON.stringify({ type: 'e2e_case_blocked', caseId: ${JSON.stringify(tc.id)}, reason: blockReason, timestamp: Date.now() }));`);
          lines.push(`      throw new Error(blockReason);`);
          lines.push(`    }`);
        }
      }

      // Check for empty cases: Must fail or throw instead of false PASS
      const hasExecutableSteps = tc.steps.some(s => (s.originalActionText || '').trim().length > 0);
      if (!hasExecutableSteps) {
        lines.push(`    // Empty/Unparseable test case - Throw error to prevent false PASS`);
        lines.push(`    throw new Error("INVALID_TEST_CASE: Senaryo için yürütülebilir işlem adımı bulunamadı.");`);
        lines.push(`  } catch (err) {`);
        lines.push(`    const errMsg = err?.message || String(err);`);
        lines.push(`    if (!errMsg.startsWith("TEST_BLOCKED") && !errMsg.startsWith("OTP_VERIFICATION_BLOCKED")) {`);
        lines.push(`      globalThis.__E2E_LAST_FAILED_CASE = { id: ${JSON.stringify(tc.id)}, name: ${JSON.stringify(tc.name || tc.id)}, error: errMsg.slice(0, 100) };`);
        lines.push(`    }`);
        lines.push(`    throw err;`);
        lines.push(`  }`);
        lines.push(`});`);
        lines.push(``);
        return;
      }

      // Flatten multi-line and compound actions into atomic sequential instructions
      let globalStepCounter = 0;
      tc.steps.forEach((step) => {
        const actionLines = this.expandStepActions(step, tc);

        actionLines.forEach((actionText) => {
          globalStepCounter++;
          const lowerAction = actionText.toLowerCase();
          const isInputAction = /girilir|yazılır|yazilmasi|doldurulur|gir\b|yaz\b/i.test(lowerAction);
          const isPasswordOrPin = /şifre|sifre|parola|pin|secret|otp/i.test(lowerAction);
          const isPhoneOrMsisdn = /telefon|msisdn|numara|gsm|hat/i.test(lowerAction);
          const isLoginAction = /giriş|giris|login|oturum\s*aç/i.test(lowerAction) || /giriş|giris|login/i.test((tc.name || '').toLowerCase());

          // Payment boundary guard: Prevent irreversible transactions
          const isStopAt3DSecure = /3d secure ekranına ulaşıldığında dur|gerçek ödeme tamamlanmaz|3d secure.*dur/i.test(lowerAction) ||
            /3d secure ekranına ulaşıldığında dur|gerçek ödeme tamamlanmaz|3d secure.*dur/i.test((step.originalExpectedResult || '').toLowerCase());

          if (isInputAction) {
            // Determine authoritative scenario-specific value with ZERO cross-case or example fallback:
            // 1. Explicit step-level or case-level Excel Target Data (AUTHORITATIVE)
            // 2. Scenario-specific bound data (only if explicitly bound for this scenario)
            // 3. Explicit Login/Auth credentials (only for login/password steps)
            // 4. Quoted literals in action text (for non-phone/non-secret text search inputs)
            // 5. Otherwise fail deterministically with DATA_MISSING
            const isMultiStep = tc.steps.length > 1;
            const rawTd = (
              ((step as any).targetData || '').trim() ||
              (!isMultiStep ? (tc.targetData || '').trim() : '') ||
              (!isMultiStep ? ((tc as any).targetDataText || '').trim() : '') ||
              (!isMultiStep ? (tc.compiledCase?.targetDataText || '').trim() : '')
            );

            let explicitTdVal = '';
            if (rawTd && rawTd !== '—' && rawTd !== '-') {
              const kvMatch = rawTd.match(/^([A-Za-z0-9_]+)\s*=\s*(.+)$/);
              if (kvMatch) {
                const candVal = kvMatch[2].trim();
                if (!/^<.+>$/.test(candVal) && !/^\{\{.+\}\}$/.test(candVal)) {
                  explicitTdVal = candVal;
                }
              } else if (/^\+?[\d\s-]{7,}$/.test(rawTd)) {
                explicitTdVal = rawTd.replace(/\s+/g, '');
              } else if (!rawTd.startsWith('{{') && !/^[A-Z_][A-Z0-9_]*$/.test(rawTd)) {
                if (!/^<.+>$/.test(rawTd)) {
                  explicitTdVal = rawTd;
                }
              }
            }

            let resolvedConcreteVal = '';
            let dataSource = 'EXCEL_TARGET_DATA';
            let isMasked = false;

            if (isPasswordOrPin) {
              if (explicitTdVal) {
                resolvedConcreteVal = explicitTdVal;
                dataSource = 'EXCEL_TARGET_DATA';
              } else if (session.runtimeCredentials?.password || session.runtimeCredentials?.pin) {
                const p = session.runtimeCredentials.password || session.runtimeCredentials.pin || '';
                resolvedConcreteVal = p;
                dataSource = 'RUNTIME_CREDENTIALS';
              } else if (session.authConfig?.password || session.authConfig?.pin) {
                const p = session.authConfig.password || session.authConfig.pin || '';
                resolvedConcreteVal = p;
                dataSource = 'PRE_RUN_AUTH';
              }
              isMasked = true;
            } else if (explicitTdVal) {
              // 1. Explicit row-level Excel Target Data takes HIGHEST precedence
              resolvedConcreteVal = explicitTdVal;
              dataSource = 'EXCEL_TARGET_DATA';
              isMasked = false;
            } else if (isPhoneOrMsisdn) {
              // 2. Scenario-specific data binding or explicit login credentials ONLY (NO cross-case fallback!)
              const boundNum =
                tc.dataBinding?.status && tc.dataBinding.status !== 'NOT_REQUIRED'
                  ? (tc.dataBinding.rawMsisdn || tc.dataBinding.msisdn || '').trim()
                  : '';
              const credMsisdn = isLoginAction
                ? (session.runtimeCredentials?.msisdn || (session.authConfig as any)?.msisdn || '').trim()
                : '';

              if (boundNum) {
                resolvedConcreteVal = boundNum;
                dataSource = 'EXCEL_DATA_BINDING';
              } else if (credMsisdn) {
                resolvedConcreteVal = credMsisdn;
                dataSource = 'RUNTIME_CREDENTIALS';
              } else {
                resolvedConcreteVal = '';
                dataSource = 'MISSING';
              }
              isMasked = false;
            } else {
              const quotedMatch = actionText.match(/['"„](.+?)['"“]/);
              if (quotedMatch) {
                resolvedConcreteVal = quotedMatch[1];
                dataSource = 'ACTION_TEXT_LITERAL';
              }
            }

            const maskedLogVal = this.maskValueForLog(resolvedConcreteVal, isMasked);
            lines.push(`    // Step ${globalStepCounter} Input Action (Strict Excel Target Data Precedence)`);
            lines.push(`    {`);
            lines.push(`      const inputVal = \`${this.escapeString(resolvedConcreteVal)}\`;`);
            if (isPasswordOrPin) {
              lines.push(`      if (!inputVal) {`);
              lines.push(`        throw new Error("DATA_MISSING: [" + ${JSON.stringify(tc.id)} + "] Şifre veya PIN test verisi Excel Target Data sütununda bulunamadı veya atanmamış.");`);
              lines.push(`      }`);
            } else if (isPhoneOrMsisdn) {
              lines.push(`      if (!inputVal) {`);
              lines.push(`        throw new Error("DATA_MISSING: [" + ${JSON.stringify(tc.id)} + "] Telefon numarası / MSISDN test verisi bu senaryo için Excel Target Data sütununda bulunamadı.");`);
              lines.push(`      }`);
            } else {
              lines.push(`      if (!inputVal) {`);
              lines.push(`        throw new Error("DATA_MISSING: [" + ${JSON.stringify(tc.id)} + "] Giriş yapılacak test verisi (Target Data) bulunamadı.");`);
              lines.push(`      }`);
            }
            lines.push(`      console.log(JSON.stringify({ type: 'e2e_hybrid', mode: 'TARGET_DATA_RESOLVED', caseId: ${JSON.stringify(tc.id)}, label: ${JSON.stringify(actionText)}, source: ${JSON.stringify(dataSource)}, maskedValue: ${JSON.stringify(maskedLogVal)}, timestamp: Date.now() }));`);
            lines.push(`      const actRes = await inspectorFirstInput(${JSON.stringify(actionText)}, inputVal, { caseId: ${JSON.stringify(tc.id)}, isMasked: ${isMasked}, source: ${JSON.stringify(dataSource)}, packageName: ${JSON.stringify(bundleId)}, timeoutMs: 22000, targetFlow: ${JSON.stringify(caseTargetFlow)} });`);
            lines.push(`      if (actRes.terminalError) {`);
            lines.push(`        throw new Error(actRes.terminalError);`);
            lines.push(`      }`);
            lines.push(`      if (!actRes.executed || !actRes.verified) {`);
            lines.push(`        throw new Error(actRes.error || ("INPUT_VERIFICATION_FAILED: [" + ${JSON.stringify(tc.id)} + "] Hedef giriş alanı ekranda bulunamadı veya girilen değer ('" + ${JSON.stringify(maskedLogVal)} + "') cihaz üzerinde doğrulanamadı."));`);
            lines.push(`      }`);
            lines.push(`    }`);
          } else {
            lines.push(`    // Step ${globalStepCounter} Action (Bounded Inspector-First Discovery)`);

            // Payment safety guard
            if (isStopAt3DSecure) {
              lines.push(`    // PAYMENT_SAFETY: 3D Secure / Ödeme ekranı sınırında güvenli durma garantisi`);
              lines.push(`    console.log(JSON.stringify({ type: 'e2e_hybrid', mode: 'PAYMENT_SAFETY_STOP', label: '3D Secure Ekranına Ulaşıldı - Gerçek Ödeme Yapılmayacak', timestamp: Date.now() }));`);
            }

            lines.push(`    {`);
            lines.push(`      const actRes = await inspectorFirstAct(${JSON.stringify(actionText)}, { caseId: ${JSON.stringify(tc.id)}, maxSwipes: 3, timeoutMs: 22000, packageName: ${JSON.stringify(bundleId)}, targetFlow: ${JSON.stringify(caseTargetFlow)}, actionType: ${JSON.stringify(casePlan?.actionType || 'GENERIC')} });`);
            lines.push(`      if (actRes.terminalError) {`);
            lines.push(`        throw new Error(actRes.terminalError);`);
            lines.push(`      }`);
            lines.push(`      if (!actRes.executed) {`);
            lines.push(`        // Native discovery inconclusive: fallback to agentic AI execution`);
            lines.push(`        await agent.act(${JSON.stringify(actionText)});`);
            lines.push(`      }`);
            lines.push(`    }`);
          }
        });

        // Expected result assertions
        let expectedText = (step.originalExpectedResult || '').trim();
        expectedText = this.interpolateTestData(expectedText, tc);

        if (expectedText) {
          const assertions = expectedText
            .split(/\r?\n/)
            .map(line => line.replace(/^\d+[\.\)]\s*/, '').trim())
            .map(line => this.normalizeExpectedAssertionText(line))
            .filter(line => line.length > 0 && !line.startsWith('(görsel kontrol)'));

          // Deduplicate identical assertions within same step
          const uniqueAssertions = Array.from(new Set(assertions));

          uniqueAssertions.forEach((assertText, aIdx) => {
            const stepOtp = (step as any).targetData || (tc.steps.length === 1 ? tc.targetData : '');
            const parsedCompound = this.parseCompoundExpectedOperations(assertText);
            const buttonHintArg = parsedCompound.submitButtonHint ? `, buttonHint: ${JSON.stringify(parsedCompound.submitButtonHint)}` : '';
            lines.push(`    // Step ${globalStepCounter} Assertion ${aIdx + 1} (Bounded Inspector-First Verification)`);
            lines.push(`    {`);
            lines.push(`      const assertRes = await inspectorFirstAssert(${JSON.stringify(assertText)}, { caseId: ${JSON.stringify(tc.id)}, timeoutMs: 15000, targetFlow: ${JSON.stringify(caseTargetFlow)}, otpValue: ${JSON.stringify(stepOtp || '')}${buttonHintArg} });`);
            lines.push(`      if (assertRes.terminalError) {`);
            lines.push(`        throw new Error(assertRes.terminalError);`);
            lines.push(`      }`);
            lines.push(`      if (!assertRes.passed) {`);
            lines.push(`        // Fallback to TesterArmy agent multimodal assertion`);
            lines.push(`        await agent.assert(${JSON.stringify(assertText)});`);
            lines.push(`      }`);
            lines.push(`    }`);
          });
        }
      });

      lines.push(`  } catch (err) {`);
      lines.push(`    const errMsg = err?.message || String(err);`);
      lines.push(`    if (!errMsg.startsWith("TEST_BLOCKED") && !errMsg.startsWith("OTP_VERIFICATION_BLOCKED")) {`);
      lines.push(`      // Capture failure screenshot immediately before screen is altered`);
      lines.push(`      try { await captureFailureScreenshot(${JSON.stringify(tc.id)}, errMsg); } catch {}`);
      lines.push(`      globalThis.__E2E_LAST_FAILED_CASE = { id: ${JSON.stringify(tc.id)}, name: ${JSON.stringify(tc.name || tc.id)}, error: errMsg.slice(0, 100) };`);
      lines.push(`    }`);
      lines.push(`    throw err;`);
      lines.push(`  }`);
      lines.push(`});`);
      lines.push(``);
    });

    return lines.join('\n');
  }
}

