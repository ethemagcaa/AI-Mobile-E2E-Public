import {
  NormalizedTestPlan,
  TestSuite,
  TestCase,
  RawSheet,
  WorkbookMetadata,
} from '../types/excel';
import { ExecutableTestCaseItem, ExecutableStep } from '../types/runner';
import { LinkExecutionSubResult, FinalCaseOutcome } from '../types/linkTest';

export interface CorporateDeepLinkRow {
  rowNumber: number; // 1-based original Excel row
  excelRowNumber: number; // Alias matching Part 1 spec
  caseId: string;
  testCaseId: string; // Alias matching Part 1 spec
  segment: string;
  shortLink?: string;
  directLink?: string;
  appLinkUri?: string;
  deepLinkUri?: string;
  notes: string;
  expectedDestination: string;
  targetData?: string;
  targetDataPassword?: string; // Secret in memory only
  hasTargetDataPassword?: boolean;
  extractedMsisdn?: string;
  maskedMsisdn?: string;
  requiresLogin: boolean;
  authRequirementAmbiguous?: boolean;
  appLinkResult: LinkExecutionSubResult;
  deepLinkResult: LinkExecutionSubResult;
  overallResult: FinalCaseOutcome;
  iosResult?: string;
  androidSamsungResult?: string;
  androidOtherResult?: string;
  originalColumns?: Record<string, string>;
}

// In-memory secret vault for the active session only (Part 2.3: never persisted to disk/JSON)
interface SecretEntry {
  rawTargetData?: string;
  targetDataPassword?: string;
}

const inMemorySecretVault = new Map<string, SecretEntry>();
const knownSecretValues = new Set<string>();

export function attachNonEnumerableSecret<T extends object>(
  obj: T,
  prop: 'targetDataPassword' | 'rawTargetData',
  value: string | undefined
): T {
  Object.defineProperty(obj, prop, {
    value,
    enumerable: false, // Prevents JSON.stringify from ever persisting secrets to execution.json / sessionStorage
    writable: true,
    configurable: true,
  });
  return obj;
}

export function storeRowSecret(
  keys: (string | number | undefined)[],
  entry: SecretEntry
): void {
  if (entry.targetDataPassword && entry.targetDataPassword.trim().length >= 3) {
    knownSecretValues.add(entry.targetDataPassword.trim());
  }
  for (const k of keys) {
    if (k !== undefined && k !== null && String(k).trim() !== '') {
      inMemorySecretVault.set(String(k).trim(), entry);
    }
  }
}

export function getRowSecretPassword(
  ...keys: (string | number | undefined)[]
): string | undefined {
  for (const k of keys) {
    if (k !== undefined && k !== null && String(k).trim() !== '') {
      const found = inMemorySecretVault.get(String(k).trim());
      if (found?.targetDataPassword) {
        return found.targetDataPassword;
      }
    }
  }
  return undefined;
}

export function getRowRawTargetData(
  ...keys: (string | number | undefined)[]
): string | undefined {
  for (const k of keys) {
    if (k !== undefined && k !== null && String(k).trim() !== '') {
      const found = inMemorySecretVault.get(String(k).trim());
      if (found?.rawTargetData) {
        return found.rawTargetData;
      }
    }
  }
  return undefined;
}

export function clearSecretVault(): void {
  inMemorySecretVault.clear();
  knownSecretValues.clear();
}

export function normalizeMsisdn(val?: string | null): string {
  if (!val) return '';
  const digits = val.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('905')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('05')) {
    return digits.slice(1);
  }
  if (digits.length === 10 && digits.startsWith('5')) {
    return digits;
  }
  return digits;
}

export function maskMsisdn(val?: string | null): string {
  if (!val) return '';
  const clean = normalizeMsisdn(val);
  if (clean.length === 10) {
    return `${clean.slice(0, 3)}****${clean.slice(7)}`;
  } else if (clean.length === 11 && clean.startsWith('0')) {
    return `0${clean.slice(1, 4)}****${clean.slice(8)}`;
  } else if (clean.length > 4) {
    return `${clean.slice(0, 2)}****${clean.slice(-2)}`;
  }
  return '****';
}

/**
 * Redacts full MSISDNs and any known OTP/password values from logs, traces, and error strings (Part 2.3).
 */
export function redactCredentialsInText(text?: string | null): string {
  if (!text) return '';
  let sanitized = String(text);

  // 1. Mask any 10-to-12 digit Turkish MSISDN patterns
  sanitized = sanitized.replace(/\b(?:90|0)?(5\d{2})[\s-]?(\d{3})[\s-]?(\d{2})[\s-]?(\d{2})\b/g, (_m, p1, _p2, _p3, p4) => {
    return `${p1}****${p4}`;
  });

  // 2. Mask key=value password/otp patterns
  sanitized = sanitized.replace(
    /(password|target\s*data\s*password|sifre|şifre|pin|otp|onay\s*kodu)\s*[:=]\s*[^\s,;)]+/gi,
    '$1=******'
  );

  // 3. Redact any known OTP values from the active workbook
  for (const secret of knownSecretValues) {
    if (secret && secret.length >= 4 && sanitized.includes(secret)) {
      const escaped = secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      sanitized = sanitized.replace(new RegExp(`\\b${escaped}\\b`, 'g'), '******');
    }
  }

  return sanitized;
}

export function isPlaceholderTargetData(val?: string | null): boolean {
  if (!val) return true;
  const trimmed = val.trim().toLowerCase();
  return (
    trimmed === '' ||
    trimmed === '-' ||
    trimmed === '--' ||
    trimmed === 'n/a' ||
    trimmed === 'na' ||
    trimmed === 'none' ||
    trimmed === 'yok' ||
    trimmed === 'tanımsız' ||
    trimmed === 'tanimsiz' ||
    trimmed === 'null' ||
    trimmed === 'undefined' ||
    isExplicitNonLoginMarker(trimmed)
  );
}

export function isExplicitNonLoginMarker(val?: string | null): boolean {
  if (!val) return false;
  const norm = val
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .trim();
  return (
    norm.includes('non_login') ||
    norm.includes('non-login') ||
    norm.includes('non login') ||
    norm.includes('nologin') ||
    norm.includes('girissiz') ||
    norm.includes('oturumsuz') ||
    norm.includes('login gerekmez') ||
    norm.includes('giris gerekmez') ||
    norm === 'guest' ||
    norm === 'misafir'
  );
}

export function cleanUri(val?: string | null): string | undefined {
  if (!val) return undefined;
  const trimmed = val.trim();
  if (!trimmed || trimmed.toUpperCase() === 'N/A' || trimmed === '-' || trimmed.toLowerCase() === 'yok') {
    return undefined;
  }

  // Handle multiple lines or comments: e.g. "https://demo.app.link/packages : paketler sekmesi"
  const lines = trimmed.split(/[\r\n]+/);
  for (const line of lines) {
    const cleanLine = line.trim().replace(/^["']|["']$/g, '');
    const colonIdx = cleanLine.indexOf(' :');
    const cand = colonIdx > 0 ? cleanLine.substring(0, colonIdx).trim() : cleanLine;

    // Remove any trailing quotes or spaces
    const candidate = cand.replace(/["'\s]+$/, '').trim();

    if (candidate.startsWith('http://') || candidate.startsWith('https://') || candidate.includes('://')) {
      return candidate;
    }
  }

  // Fallback: regex search for any URL or scheme://
  const urlMatch = trimmed.match(/(https?:\/\/[^\s"':]+|[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\s"']+)/);
  if (urlMatch) {
    return urlMatch[1].replace(/["']+$/, '').trim();
  }

  return undefined;
}

export function makeInitialSubResult(
  linkType: 'APP_LINK' | 'DEEP_LINK',
  uri?: string
): LinkExecutionSubResult {
  return {
    uri,
    linkType,
    status: uri ? 'NOT_RUN' : 'NOT_APPLICABLE',
    durationMs: 0,
    destinationVerified: false,
  };
}

export class DeepLinkExcelService {
  /**
   * Detects whether a sheet has the corporate Deep Link structure.
   */
  static isCorporateDeepLinkSheet(sheet: RawSheet): boolean {
    const allText = sheet.headers.join(' ').toLowerCase();
    const hasDeeplink = allText.includes('deeplink') || allText.includes('deep link');
    const hasLink = allText.includes('link') || allText.includes('url');
    const hasNotes = allText.includes('notlar') || allText.includes('not');
    const hasData = allText.includes('data') || allText.includes('segment');

    if (hasDeeplink && (hasNotes || hasLink || hasData)) {
      return true;
    }

    for (const row of sheet.previewRows) {
      const rowText = row.join(' ').toLowerCase();
      if (
        (rowText.includes('deeplink') || rowText.includes('://')) &&
        (rowText.includes('http://') || rowText.includes('https://') || rowText.includes('.link') || rowText.includes('.li'))
      ) {
        return true;
      }
    }

    return false;
  }

  /**
   * Discovers header row index and column positions dynamically, including Target Data Password.
   * Never confuses Target Data with Target Data Password.
   */
  static findCorporateColumns(rows: string[][]): {
    headerIndex: number;
    caseIdCol: number;
    segmentCol: number;
    shortLinkCol: number;
    directLinkCol: number;
    notesCol: number;
    targetDataCol: number;
    targetDataPasswordCol: number;
    iosCol: number;
    samsungCol: number;
    huaweiCol: number;
  } {
    let bestHeaderIdx = 0;
    let maxMatches = -1;

    for (let r = 0; r < Math.min(rows.length, 15); r++) {
      const row = rows[r] || [];
      let matches = 0;
      for (const cell of row) {
        if (!cell) continue;
        const lower = String(cell).toLowerCase().replace(/[^a-z0-9]/g, '');
        if (lower.includes('deeplink') || lower.includes('link')) matches += 3;
        if (lower.includes('notlar') || lower.includes('not')) matches += 2;
        if (lower.includes('targetdata') || lower.includes('data')) matches += 2;
        if (lower.includes('password') || lower.includes('sifre') || lower.includes('otp')) matches += 2;
        if (lower.includes('segment') || lower.includes('yapilacak')) matches += 2;
        if (lower.includes('samsung') || lower.includes('ios')) matches += 1;
      }
      if (matches > maxMatches) {
        maxMatches = matches;
        bestHeaderIdx = r;
      }
    }

    const headerRow = rows[bestHeaderIdx] || [];

    let caseIdCol = -1;
    let segmentCol = -1;
    let shortLinkCol = -1;
    let directLinkCol = -1;
    let notesCol = -1;
    let targetDataCol = -1;
    let targetDataPasswordCol = -1;
    let iosCol = -1;
    let samsungCol = -1;
    let huaweiCol = -1;

    headerRow.forEach((rawCell, idx) => {
      const cell = String(rawCell || '');
      const norm = cell
        .toLowerCase()
        .replace(/ı/g, 'i')
        .replace(/ğ/g, 'g')
        .replace(/ü/g, 'u')
        .replace(/ş/g, 's')
        .replace(/ö/g, 'o')
        .replace(/ç/g, 'c')
        .trim();
      const clean = norm.replace(/[^a-z0-9]/g, '');

      if (!clean) return;

      // 1. Check Target Data Password FIRST so it never overwrites Target Data
      const isPasswordCol =
        clean.includes('targetdatapassword') ||
        (clean.includes('targetdata') &&
          (clean.includes('password') || clean.includes('sifre') || clean.includes('otp') || clean.includes('pin'))) ||
        clean === 'password' ||
        clean === 'sifre' ||
        clean === 'otp' ||
        clean === 'testotp';

      if (isPasswordCol) {
        targetDataPasswordCol = idx;
      } else if (clean === 'targetdata' || norm === 'target data' || clean === 'target' || clean.includes('hedefveri')) {
        targetDataCol = idx;
      } else if (clean.includes('notlar') || clean.includes('beklenen') || clean.includes('notes')) {
        notesCol = idx;
      } else if (
        norm.includes('deeplink/link') ||
        norm.includes('deeplink / link') ||
        norm.includes('applink') ||
        norm.includes('app link') ||
        norm.includes('kisa link')
      ) {
        shortLinkCol = idx;
      } else if (norm === 'deeplink' || clean === 'deeplink' || norm.includes('deep link') || norm.includes('direkt link')) {
        if (directLinkCol === -1) {
          directLinkCol = idx;
        } else if (shortLinkCol === -1) {
          shortLinkCol = idx;
        }
      } else if (clean.includes('yapilacak') || clean.includes('segment') || clean.includes('girisyapilacak')) {
        segmentCol = idx;
      } else if (clean.includes('samsung')) {
        samsungCol = idx;
      } else if (clean.includes('huawei') || clean.includes('xiaomi')) {
        huaweiCol = idx;
      } else if (clean.includes('ios')) {
        if (iosCol === -1) iosCol = idx;
      } else if (clean === 'no' || clean === 'id' || clean === 'testid' || clean === 'sno' || clean === 'senaryono') {
        caseIdCol = idx;
      }
    });

    // Handle merged corporate header where Col 0 is "Giriş Yapılacak Data" (containing Case No 1..29)
    // and Col 1 has an empty header cell (containing Segment: Tümü, Postpaid, Sol, etc.)
    if (segmentCol === 0 && caseIdCol === -1) {
      const col1Header = String(headerRow[1] || '').trim();
      if (!col1Header) {
        let col0NumericCount = 0;
        let col1TextCount = 0;
        for (let r = bestHeaderIdx + 1; r < Math.min(rows.length, bestHeaderIdx + 10); r++) {
          const dataRow = rows[r] || [];
          const c0 = String(dataRow[0] || '').trim();
          const c1 = String(dataRow[1] || '').trim();
          if (/^\d+$/.test(c0)) col0NumericCount++;
          if (c1 && !/^\d+$/.test(c1)) col1TextCount++;
        }
        if (col0NumericCount > 0 && col1TextCount > 0) {
          caseIdCol = 0;
          segmentCol = 1;
        }
      }
    }

    // Fallbacks based on corporate ordering if column names were missing/blank
    if (caseIdCol === -1) caseIdCol = 0;
    if (segmentCol === -1) segmentCol = caseIdCol === 0 ? 1 : 0;
    if (shortLinkCol === -1 && directLinkCol !== -1 && directLinkCol === 3) shortLinkCol = 2;
    if (directLinkCol === -1 && shortLinkCol !== -1 && shortLinkCol === 2) directLinkCol = 3;
    if (shortLinkCol === -1 && directLinkCol === -1) {
      shortLinkCol = 2;
      directLinkCol = 3;
    }
    if (notesCol === -1) notesCol = 4;

    if (targetDataCol === -1) {
      // Find column by inspecting data rows for 10-digit MSISDNs (5xxxxxxxxx)
      for (let c = Math.max(notesCol + 1, 5); c < headerRow.length; c++) {
        if (c === targetDataPasswordCol || c === iosCol || c === samsungCol || c === huaweiCol) continue;
        const sampleVal = String(rows[bestHeaderIdx + 1]?.[c] || '').replace(/\D/g, '');
        if (sampleVal.length >= 10 && sampleVal.startsWith('5')) {
          targetDataCol = c;
          break;
        }
      }
      if (targetDataCol === -1 && headerRow.length > 9) {
        targetDataCol = 9;
      }
    }

    if (targetDataPasswordCol === -1 && targetDataCol >= 0 && targetDataCol + 1 < headerRow.length) {
      const nextHdr = String(headerRow[targetDataCol + 1] || '').toLowerCase();
      if (nextHdr.includes('password') || nextHdr.includes('sifre') || nextHdr.includes('otp')) {
        targetDataPasswordCol = targetDataCol + 1;
      }
    }

    return {
      headerIndex: bestHeaderIdx,
      caseIdCol,
      segmentCol,
      shortLinkCol,
      directLinkCol,
      notesCol,
      targetDataCol,
      targetDataPasswordCol,
      iosCol,
      samsungCol,
      huaweiCol,
    };
  }

  /**
   * Parses corporate rows into structured test items.
   * ONE EXCEL ROW = ONE TEST CASE = UP TO TWO INDEPENDENT LINK TESTS + ONE FINAL RESULT.
   */
  static parseCorporateRows(sheet: RawSheet): CorporateDeepLinkRow[] {
    const rows = sheet.allRows;
    if (!rows || rows.length === 0) return [];

    const cols = this.findCorporateColumns(rows);
    const headerRow = rows[cols.headerIndex] || [];
    const parsedRows: CorporateDeepLinkRow[] = [];

    for (let r = cols.headerIndex + 1; r < rows.length; r++) {
      const row = rows[r];
      if (!row || row.every((c) => !c || !String(c).trim())) continue;

      const rawId =
        cols.caseIdCol >= 0 && cols.caseIdCol < row.length && cols.caseIdCol !== cols.segmentCol
          ? String(row[cols.caseIdCol] || '').trim()
          : '';
      const rawSegment =
        cols.segmentCol >= 0 && cols.segmentCol < row.length ? String(row[cols.segmentCol] || '').trim() : '';
      const rawShortLink =
        cols.shortLinkCol >= 0 && cols.shortLinkCol < row.length ? String(row[cols.shortLinkCol] || '') : '';
      const rawDirectLink =
        cols.directLinkCol >= 0 && cols.directLinkCol < row.length ? String(row[cols.directLinkCol] || '') : '';
      const rawNotes =
        cols.notesCol >= 0 && cols.notesCol < row.length ? String(row[cols.notesCol] || '').trim() : '';
      const rawTargetData =
        cols.targetDataCol >= 0 && cols.targetDataCol < row.length ? String(row[cols.targetDataCol] || '').trim() : '';
      const rawTargetDataPassword =
        cols.targetDataPasswordCol >= 0 &&
        cols.targetDataPasswordCol !== cols.targetDataCol &&
        cols.targetDataPasswordCol < row.length
          ? String(row[cols.targetDataPasswordCol] || '').trim()
          : '';

      const cleanShort = cleanUri(rawShortLink);
      const cleanDirect = cleanUri(rawDirectLink);

      // Skip blank trailing rows that have no links, no notes, and no case ID
      if (!cleanShort && !cleanDirect && !rawNotes && !rawId) {
        continue;
      }

      // Preserve all original columns
      const originalColumns: Record<string, string> = {};
      for (let c = 0; c < Math.max(headerRow.length, row.length); c++) {
        const colHeader = String(headerRow[c] || `COL_${c + 1}`).trim() || `COL_${c + 1}`;
        // Redact password column in originalColumns snapshot so it cannot leak into logs
        if (c === cols.targetDataPasswordCol) {
          originalColumns[colHeader] = rawTargetDataPassword ? '******' : '';
        } else {
          originalColumns[colHeader] = String(row[c] ?? '');
        }
      }

      // Authoritative Target Data resolution:
      // 1. Prefer explicit Target Data column (Col 9)
      // 2. Fallback to embedded phone inside segment column ONLY if Target Data column is empty/placeholder
      let extractedMsisdn = normalizeMsisdn(rawTargetData);
      const segmentPhoneMatch = rawSegment.match(/\b(5\d{9})\b/);
      if ((!extractedMsisdn || extractedMsisdn.length < 10) && segmentPhoneMatch) {
        extractedMsisdn = segmentPhoneMatch[1];
      }

      // Clean segment name (remove embedded phone number from segment label)
      const cleanSegment = rawSegment.replace(/\b5\d{9}\b/g, '').replace(/[\r\n]+/g, ' ').trim() || 'Tümü';

      // Part 2.1 Business Rule:
      // - A valid Target Data value means login is required by default unless the row is explicitly marked NON_LOGIN.
      // - The segment `Tümü` does not mean login is unnecessary.
      // - If Target Data is empty and the row is explicitly NON_LOGIN, run without authentication.
      // - If authentication requirements are ambiguous, mark them as needing configuration rather than silently bypassing login.
      const explicitlyNonLogin =
        isExplicitNonLoginMarker(rawSegment) ||
        isExplicitNonLoginMarker(rawNotes) ||
        isExplicitNonLoginMarker(rawTargetData);

      const hasValidTargetData =
        (!isPlaceholderTargetData(rawTargetData) && extractedMsisdn.length >= 10) ||
        (extractedMsisdn.length === 10 && extractedMsisdn !== '5555555550');

      let requiresLogin = true;
      let authRequirementAmbiguous = false;

      if (explicitlyNonLogin && !hasValidTargetData) {
        requiresLogin = false;
        authRequirementAmbiguous = false;
      } else if (explicitlyNonLogin && hasValidTargetData) {
        // Row explicitly marked NON_LOGIN
        requiresLogin = false;
        authRequirementAmbiguous = false;
      } else if (hasValidTargetData) {
        requiresLogin = true;
        authRequirementAmbiguous = false;
      } else {
        // Target Data is empty and row is NOT explicitly marked NON_LOGIN -> ambiguous / needs configuration
        requiresLogin = true;
        authRequirementAmbiguous = true;
      }

      const excelRowNumber = r + 1; // 1-based original Excel row
      const caseId = rawId ? `DL_${rawId}` : `DL_ROW_${excelRowNumber}`;
      const effectiveTargetData = extractedMsisdn.length >= 10 ? extractedMsisdn : (rawTargetData || undefined);
      const effectivePassword =
        rawTargetDataPassword && !isPlaceholderTargetData(rawTargetDataPassword)
          ? rawTargetDataPassword
          : undefined;

      // Store secret in in-memory vault keyed by caseId, rowNumber, and sheet+rowNumber
      storeRowSecret(
        [caseId, excelRowNumber, `${sheet.name}#${excelRowNumber}`, `${sheet.name}#${caseId}`],
        {
          rawTargetData: effectiveTargetData,
          targetDataPassword: effectivePassword,
        }
      );

      const appLinkResult = makeInitialSubResult('APP_LINK', cleanShort);
      const deepLinkResult = makeInitialSubResult('DEEP_LINK', cleanDirect);
      const overallResult: FinalCaseOutcome =
        !cleanShort && !cleanDirect ? 'NOT_APPLICABLE' : 'NOT_RUN';

      const rowItem: CorporateDeepLinkRow = {
        rowNumber: excelRowNumber,
        excelRowNumber,
        caseId,
        testCaseId: caseId,
        segment: cleanSegment,
        shortLink: cleanShort,
        directLink: cleanDirect,
        appLinkUri: cleanShort,
        deepLinkUri: cleanDirect,
        notes: rawNotes,
        expectedDestination: rawNotes,
        targetData: effectiveTargetData,
        hasTargetDataPassword: Boolean(effectivePassword),
        extractedMsisdn: extractedMsisdn.length >= 10 ? extractedMsisdn : undefined,
        maskedMsisdn: extractedMsisdn ? maskMsisdn(extractedMsisdn) : undefined,
        requiresLogin,
        authRequirementAmbiguous,
        appLinkResult,
        deepLinkResult,
        overallResult,
        iosResult: cols.iosCol >= 0 ? row[cols.iosCol] : undefined,
        androidSamsungResult: cols.samsungCol >= 0 ? row[cols.samsungCol] : undefined,
        androidOtherResult: cols.huaweiCol >= 0 ? row[cols.huaweiCol] : undefined,
        originalColumns,
      };

      // Attach targetDataPassword as non-enumerable in-memory property
      attachNonEnumerableSecret(rowItem, 'targetDataPassword', effectivePassword);

      parsedRows.push(rowItem);
    }

    return parsedRows;
  }

  /**
   * Builds the 6-stage live progression steps required by Part 5:
   * 1. Oturum Kontrolü
   * 2. Giriş / Hesap Doğrulama
   * 3. App Link
   * 4. Deep Link
   * 5. Hedef Ekran Doğrulama
   * 6. Sonuç & Kanıt
   */
  static createSixStageSteps(r: {
    excelRowNumber: number;
    segment: string;
    requiresLogin: boolean;
    authRequirementAmbiguous?: boolean;
    maskedMsisdn?: string;
    appLinkUri?: string;
    deepLinkUri?: string;
    expectedDestination?: string;
  }): ExecutableStep[] {
    return [
      {
        order: 1,
        originalActionText: `1. Oturum Kontrolü (Segment: ${r.segment})`,
        originalExpectedResult: r.requiresLogin
          ? `Aktif oturum ve hesap kimliği (${r.maskedMsisdn || 'Hedef Hesap'}) kontrol edilmeli`
          : 'Girişsiz (NON_LOGIN) senaryo kontrolü',
        status: 'PENDING',
        excelRowNumber: r.excelRowNumber,
      },
      {
        order: 2,
        originalActionText: r.authRequirementAmbiguous
          ? '2. Giriş / Hesap Doğrulama (Kimlik Bilgisi Yapılandırması Gerekli)'
          : r.requiresLogin
          ? `2. Giriş / Hesap Doğrulama (${r.maskedMsisdn || 'Hedef Hesap'})`
          : '2. Giriş / Hesap Doğrulama (NON_LOGIN — Giriş Gerekmiyor)',
        originalExpectedResult: r.requiresLogin
          ? 'Hedef hesap doğrulanmalı veya OTP ile giriş tamamlanmalı'
          : 'Atlandı (NON_LOGIN)',
        status: 'PENDING',
        excelRowNumber: r.excelRowNumber,
      },
      {
        order: 3,
        originalActionText: `3. App Link (${r.appLinkUri || 'N/A'})`,
        originalExpectedResult: r.appLinkUri
          ? 'HTTPS App Link tarayıcıya düşmeden hedef uygulamayı açmalı'
          : 'N/A (App Link tanımlı değil)',
        status: 'PENDING',
        excelRowNumber: r.excelRowNumber,
      },
      {
        order: 4,
        originalActionText: `4. Deep Link (${r.deepLinkUri || 'N/A'})`,
        originalExpectedResult: r.deepLinkUri
          ? 'Doğrudan uygulama URI şeması hedef aktiviteyi açmalı'
          : 'N/A (Deep Link tanımlı değil)',
        status: 'PENDING',
        excelRowNumber: r.excelRowNumber,
      },
      {
        order: 5,
        originalActionText: `5. Hedef Ekran Doğrulama ("${r.expectedDestination || 'Hedef Ekran'}")`,
        originalExpectedResult: r.expectedDestination || 'Notlar sütunundaki hedef ekran doğrulanmalı',
        status: 'PENDING',
        excelRowNumber: r.excelRowNumber,
      },
      {
        order: 6,
        originalActionText: '6. Sonuç & Kanıt',
        originalExpectedResult: 'App Link ve Deep Link sonuçları bağımsız kaydedilmeli ve kanıt üretilmeli',
        status: 'PENDING',
        excelRowNumber: r.excelRowNumber,
      },
    ];
  }

  /**
   * Converts corporate deep link rows into standard ExecutableTestCaseItem items.
   */
  static convertToExecutableCases(
    parsedRows: CorporateDeepLinkRow[],
    suiteName: string,
    _defaultPackage: string = 'com.example.demoshop'
  ): ExecutableTestCaseItem[] {
    const items: ExecutableTestCaseItem[] = [];

    for (const r of parsedRows) {
      const hasAppLink = Boolean(r.appLinkUri);
      const hasDeepLink = Boolean(r.deepLinkUri);
      const hasAnyLink = hasAppLink || hasDeepLink;
      const activeUri = r.appLinkUri || r.deepLinkUri || '';
      const uriType: 'SHORT_LINK' | 'APP_LINK' | 'BOTH' =
        hasAppLink && hasDeepLink ? 'BOTH' : hasAppLink ? 'SHORT_LINK' : 'APP_LINK';

      const steps = this.createSixStageSteps({
        excelRowNumber: r.excelRowNumber,
        segment: r.segment,
        requiresLogin: r.requiresLogin,
        authRequirementAmbiguous: r.authRequirementAmbiguous,
        maskedMsisdn: r.maskedMsisdn,
        appLinkUri: r.appLinkUri,
        deepLinkUri: r.deepLinkUri,
        expectedDestination: r.expectedDestination,
      });

      const metaObj: NonNullable<ExecutableTestCaseItem['deepLinkMeta']> = {
        shortUri: r.appLinkUri,
        appUri: r.deepLinkUri,
        appLinkUri: r.appLinkUri,
        deepLinkUri: r.deepLinkUri,
        activeUri,
        uriType,
        segment: r.segment,
        notes: r.notes,
        expectedDestination: r.expectedDestination,
        requiresLogin: r.requiresLogin,
        authRequirementAmbiguous: r.authRequirementAmbiguous,
        maskedTargetData: r.maskedMsisdn,
        targetAccount: r.extractedMsisdn || r.targetData,
        hasTargetDataPassword: r.hasTargetDataPassword,
        appLinkStatus: hasAppLink ? 'NOT_RUN' : 'NOT_APPLICABLE',
        appLinkResult: { ...r.appLinkResult },
        deepLinkStatus: hasDeepLink ? 'NOT_RUN' : 'NOT_APPLICABLE',
        deepLinkResult: { ...r.deepLinkResult },
        overallResult: r.overallResult,
      };
      attachNonEnumerableSecret(metaObj, 'targetDataPassword', r.targetDataPassword);

      const execItem: ExecutableTestCaseItem = {
        id: r.caseId,
        testCaseId: r.testCaseId,
        name: `[${r.segment}] ${r.notes || activeUri || 'Deep Link Testi'}`,
        originalCaseId: r.caseId.replace(/^DL_/, ''),
        suiteId: suiteName,
        suiteName,
        precondition: r.requiresLogin ? `Giriş Yapılmalı (${r.segment})` : 'Giriş Gerekmiyor (NON_LOGIN)',
        description: `Segment: ${r.segment} | App Link: ${r.appLinkUri || 'N/A'} | Deep Link: ${r.deepLinkUri || 'N/A'} | Notlar: ${r.notes}`,
        targetData: r.maskedMsisdn || (r.targetData ? maskMsisdn(r.targetData) : undefined),
        segment: r.segment,
        appLinkUri: r.appLinkUri,
        deepLinkUri: r.deepLinkUri,
        expectedDestination: r.expectedDestination,
        requiresLogin: r.requiresLogin,
        authRequirementAmbiguous: r.authRequirementAmbiguous,
        appLinkResult: { ...r.appLinkResult },
        deepLinkResult: { ...r.deepLinkResult },
        overallResult: r.overallResult,
        status: hasAnyLink ? 'PENDING' : 'NOT_APPLICABLE',
        errorMessage: hasAnyLink ? undefined : 'Her iki bağlantı da N/A (Uygulanamaz)',
        steps,
        sourceSheet: suiteName,
        excelRowNumber: r.excelRowNumber,
        testType: 'DEEP_LINK',
        deepLinkMeta: metaObj,
      };

      attachNonEnumerableSecret(execItem, 'targetDataPassword', r.targetDataPassword);
      items.push(execItem);
    }

    return items;
  }

  /**
   * Builds a full NormalizedTestPlan from a corporate deep link workbook.
   */
  static buildNormalizedPlan(meta: WorkbookMetadata, _targetPackage: string = 'com.example.demoshop'): NormalizedTestPlan {
    const suites: TestSuite[] = [];
    let totalCases = 0;

    for (const sheet of meta.sheets) {
      const parsedRows = this.parseCorporateRows(sheet);
      if (parsedRows.length === 0) continue;

      const cases: TestCase[] = parsedRows.map((r) => {
        const detailsObj = {
          shortUri: r.appLinkUri || '',
          directUri: r.deepLinkUri || '',
          appLinkUri: r.appLinkUri,
          deepLinkUri: r.deepLinkUri,
          segment: r.segment,
          notes: r.notes,
          expectedDestination: r.expectedDestination,
          requiresLogin: r.requiresLogin,
          authRequirementAmbiguous: r.authRequirementAmbiguous,
          targetAccount: r.extractedMsisdn || r.targetData,
          maskedTargetData: r.maskedMsisdn,
          hasTargetDataPassword: r.hasTargetDataPassword,
          appLinkStatus: r.appLinkResult.status,
          appLinkResult: { ...r.appLinkResult },
          deepLinkStatus: r.deepLinkResult.status,
          deepLinkResult: { ...r.deepLinkResult },
          overallResult: r.overallResult,
        };
        attachNonEnumerableSecret(detailsObj, 'targetDataPassword', r.targetDataPassword);
        attachNonEnumerableSecret(detailsObj, 'rawTargetData', r.extractedMsisdn || r.targetData);

        const tcObj: TestCase = {
          id: r.caseId,
          testCaseId: r.testCaseId,
          name: `[${r.segment}] ${r.notes || r.deepLinkUri || r.appLinkUri || 'Deep Link'}`,
          originalCaseId: r.caseId.replace(/^DL_/, ''),
          precondition: r.requiresLogin ? `Oturum Açılmalı (${r.segment})` : 'Giriş Gerekmiyor (NON_LOGIN)',
          description: r.notes,
          targetData: r.maskedMsisdn || (r.targetData ? maskMsisdn(r.targetData) : undefined),
          segment: r.segment,
          appLinkUri: r.appLinkUri,
          deepLinkUri: r.deepLinkUri,
          expectedDestination: r.expectedDestination,
          requiresLogin: r.requiresLogin,
          authRequirementAmbiguous: r.authRequirementAmbiguous,
          appLinkResult: { ...r.appLinkResult },
          deepLinkResult: { ...r.deepLinkResult },
          overallResult: r.overallResult,
          sourceSheet: sheet.name,
          excelRowNumber: r.excelRowNumber,
          deepLinkDetails: detailsObj,
          steps: [
            {
              order: 1,
              originalActionText:
                r.appLinkUri && r.deepLinkUri
                  ? `App Link (${r.appLinkUri}) + Deep Link (${r.deepLinkUri})`
                  : r.appLinkUri
                  ? `App Link: ${r.appLinkUri}`
                  : r.deepLinkUri
                  ? `Deep Link: ${r.deepLinkUri}`
                  : 'Bağlantı Yok (N/A)',
              originalExpectedResult: r.notes || 'Hedef ekran UI doğrulanmalı',
              targetData: r.maskedMsisdn || (r.targetData ? maskMsisdn(r.targetData) : undefined),
              excelRowNumber: r.excelRowNumber,
            },
          ],
        };

        attachNonEnumerableSecret(tcObj, 'targetDataPassword', r.targetDataPassword);
        return tcObj;
      });

      totalCases += cases.length;

      suites.push({
        id: `SUITE_${sheet.name}`,
        name: sheet.name,
        sourceSheet: sheet.name,
        cases,
        testDataBinding: 'AUTO_RESOLVED',
      });
    }

    return {
      fileName: meta.fileName,
      suites,
      testData: [],
      originalWorkbookPath: meta.filePath,
      testType: 'DEEP_LINK',
      isDeepLinkPlan: true,
      validation: {
        totalImportedCases: totalCases,
        totalImportedSteps: totalCases,
        totalTestDataRecords: 0,
        warnings: [],
        errors: [],
        ignoredRowsCount: 0,
      },
      authConfig: {
        mode: 'AUTO_DETECT',
        ready: true,
      },
    };
  }
}
