import { invoke } from '@tauri-apps/api/core';
import type {
  WorkbookMetadata,
  NormalizeWorkbookRequest,
  NormalizedTestPlan,
  SheetClassificationConfig,
  RawSheet,
  TestDataRecord,
  TestDataBinding,
  TestDataCandidate,
} from '../types/excel.ts';

export function normalizeTurkishText(text: string): string {
  if (!text) return '';
  return text
    .replace(/İ/g, 'i')
    .replace(/I/g, 'i')
    .replace(/ı/g, 'i')
    .replace(/Ş/g, 's')
    .replace(/ş/g, 's')
    .replace(/Ğ/g, 'g')
    .replace(/ğ/g, 'g')
    .replace(/Ü/g, 'u')
    .replace(/ü/g, 'u')
    .replace(/Ö/g, 'o')
    .replace(/ö/g, 'o')
    .replace(/Ç/g, 'c')
    .replace(/ç/g, 'c')
    .toLowerCase()
    .replace(/\u0307/g, '') // remove combining dot above (U+0307)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeToken(text: string): string {
  if (!text) return '';
  return normalizeTurkishText(text).replace(/\s+/g, '');
}

export class ExcelService {
  private static isTauri(): boolean {
    return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  }

  /**
   * Excel dosyasını (byte dizisi / base64 olarak) yerel calamine motoru ile ayrıştırır.
   */
  static async parseExcelBytes(fileName: string, bytes: Uint8Array | number[]): Promise<WorkbookMetadata> {
    if (!this.isTauri()) {
      throw new Error('Tauri masaüstü ortamı tespit edilemedi.');
    }

    const uint8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let binary = '';
    const len = uint8.byteLength;
    const chunkSize = 8192;
    for (let i = 0; i < len; i += chunkSize) {
      const chunk = uint8.subarray(i, Math.min(i + chunkSize, len));
      binary += String.fromCharCode.apply(null, Array.from(chunk));
    }
    const base64Data = window.btoa(binary);

    return await invoke<WorkbookMetadata>('parse_excel_bytes', {
      fileName,
      base64Data,
    });
  }

  /**
   * Yerel disk yolundaki Excel dosyasını ayrıştırır.
   */
  static async parseExcelFile(filePath: string): Promise<WorkbookMetadata> {
    if (!this.isTauri()) {
      throw new Error('Tauri masaüstü ortamı tespit edilemedi.');
    }
    return await invoke<WorkbookMetadata>('parse_excel_file', { filePath });
  }

  /**
   * Yerel işletim sistemi dosya seçici dialogunu açarak Excel dosyasının mutlak yolunu döndürür.
   */
  static async pickExcelFile(): Promise<string | null> {
    if (!this.isTauri()) {
      return null;
    }
    return await invoke<string | null>('pick_excel_file');
  }

  /**
   * Sayfa sınıflandırması ve sütun eşleştirmelerini uygulayarak normalize edilmiş test planını üretir.
   */
  static async normalizeWorkbook(request: NormalizeWorkbookRequest): Promise<NormalizedTestPlan> {
    if (!this.isTauri()) {
      throw new Error('Tauri masaüstü ortamı tespit edilemedi.');
    }
    return await invoke<NormalizedTestPlan>('normalize_excel_workbook', { request });
  }

  /**
   * Sayfa adı, hücre içerikleri ve başlıklarına göre akıllı rol ve sütun eşleştirmesi önerir.
   */
  static suggestInitialClassification(sheet: RawSheet): SheetClassificationConfig {
    const normSheetName = normalizeTurkishText(sheet.name);
    const rawHeaders = sheet.headers.map((h) => h.trim()).filter(Boolean);
    const normHeaders = rawHeaders.map(normalizeTurkishText);

    // Boş veya tamamen ilgisiz sayfa kontrolü
    if (rawHeaders.length === 0 || sheet.totalRows <= 1) {
      return {
        sheetName: sheet.name,
        classification: 'IGNORE',
        headerRowIndex: sheet.detectedHeaderRow,
        columnMapping: {},
      };
    }

    // 1. Hücre içeriklerini analiz et (Content Inspection)
    let phoneCount = 0;
    let actionSentenceCount = 0;
    let dataKeyCount = 0;

    const actionKeywords = [
      'tiklanir', 'acilir', 'secilir', 'dokun', 'girilir', 'gorulur', 'dogrulanir',
      'kontrol', 'yonlendirilir', 'kapatilir', 'beklenir', 'gosterilir', 'buton', 'ekran'
    ];

    const dataKeyKeywords = [
      'test_data', 'profile', 'credentials', 'password', 'sifre', 'msisdn', 'phone', 'user', 'email', 'account'
    ];

    const scanRows = (sheet.previewRows || []).slice(0, 15);
    for (const row of scanRows) {
      for (const cell of row) {
        const normCell = normalizeTurkishText(cell);
        const digits = cell.replace(/\D/g, '');

        if ((digits.startsWith('05') && digits.length === 11) || (digits.startsWith('5') && digits.length === 10)) {
          phoneCount++;
        }

        if (actionKeywords.some((k) => normCell.includes(k))) {
          actionSentenceCount++;
        }

        if (dataKeyKeywords.some((k) => normCell.includes(k))) {
          dataKeyCount++;
        }
      }
    }

    // 2. Sürüm/Değişiklik geçmişi sayfası kontrolü
    if (
      (normSheetName.includes('tarihce') ||
        normSheetName.includes('surum') ||
        normSheetName.includes('version') ||
        normSheetName.includes('changelog') ||
        normSheetName.includes('notlar') ||
        normSheetName.includes('history')) &&
      actionSentenceCount === 0
    ) {
      return {
        sheetName: sheet.name,
        classification: 'IGNORE',
        headerRowIndex: sheet.detectedHeaderRow,
        columnMapping: {},
      };
    }

    // 3. TEST_DATA Tespiti:
    const isExplicitDataName =
      normSheetName.includes('data') ||
      normSheetName.includes('veri') ||
      normSheetName.includes('hesap') ||
      normSheetName.includes('user') ||
      normSheetName.includes('kullanici') ||
      normSheetName.includes('account') ||
      normSheetName.includes('yuzde');

    const isContentTestData = (phoneCount >= 1 || dataKeyCount >= 2) && actionSentenceCount === 0;

    if (isExplicitDataName || isContentTestData) {
      const columnMapping: Record<string, string> = {};

      const dataAliases: Record<string, string[]> = {
        DATA_KEY: ['kullanici tipi', 'profilekey', 'key', 'kullanici', 'user', 'hesap', 'tip', 'type', 'rol', 'profile', 'ad', 'profil'],
        SUB_PROFILE: ['alt profil', 'operator', 'tanim', 'aciklama', 'sub profile', 'segment', 'grup'],
        MSISDN: ['telefon no', 'telefon', 'msisdn', 'phone', 'numara', 'tel', 'gsm', 'hat'],
        PASSWORD: ['sifre', 'password', 'securitycode', 'pin', 'pass', 'parola', 'sifresi'],
        EMAIL: ['eposta', 'e-posta', 'email', 'mail'],
        DESCRIPTION: ['aciklama', 'not', 'desc', 'note', 'bilgi'],
      };

      for (const [concept, aliases] of Object.entries(dataAliases)) {
        for (let i = 0; i < rawHeaders.length; i++) {
          const raw = rawHeaders[i];
          const norm = normHeaders[i];
          if (aliases.some((alias) => norm === alias || norm.includes(alias))) {
            if (!columnMapping[concept]) {
              columnMapping[concept] = raw;
            }
          }
        }
      }

      if (!columnMapping['DATA_KEY'] && rawHeaders.length > 0) {
        columnMapping['DATA_KEY'] = rawHeaders[0];
      }

      return {
        sheetName: sheet.name,
        classification: 'TEST_DATA',
        headerRowIndex: sheet.detectedHeaderRow,
        columnMapping,
      };
    }

    // 4. TEST_CASES Tespiti:
    const caseAliases: Record<string, string[]> = {
      ACTION_TEXT: [
        'test senaryosu',
        'islem tanimi',
        'islem metni',
        'islem',
        'test adimi',
        'adim',
        'eylem',
        'action description',
        'action',
        'komut',
        'step',
        'senaryo',
        'description',
      ],
      EXPECTED_RESULT: [
        'beklenen sonuc',
        'beklenen netice',
        'beklenen',
        'expected outcome',
        'expected result',
        'expected',
        'sonuc',
        'dogrulama',
        'verification',
        'kriter',
      ],
      CASE_ID: ['senaryo no', 'senaryo id', 'case id', 'tc id', 'tc_id', 'test no', 'caseid', 'no', 'id', 's no'],
      CASE_NAME: [
        'test summary',
        'summary',
        'ozet',
        'senaryo ozeti',
        'test senaryo basligi',
        'senaryo basligi',
        'senaryo adi',
        'test adi',
        'baslik',
        'case name',
        'title',
        'modul',
        'senaryo tanimi',
        'test senaryo alani',
      ],
      STEP_NO: ['adim no', 'sira no', 'sira', 'step no', 'step number', 'step'],
      TARGET_DATA: ['target data', 'targetdata', 'test verisi', 'test verileri', 'test data', 'testdata', 'veri', 'target_data'],
      PRECONDITION: ['on kosul', 'precondition', 'on sart', 'kosul', 'prerequisite'],
      DESCRIPTION: ['aciklama', 'detay', 'description', 'not'],
      PRIORITY: ['oncelik', 'priority', 'onem'],
      TAG: ['etiket', 'tag', 'kategori', 'alan', 'test senaryo alani', 'modul'],
    };

    const columnMapping: Record<string, string> = {};

    for (const [concept, aliases] of Object.entries(caseAliases)) {
      let matchedRaw: string | null = null;

      for (let i = 0; i < rawHeaders.length; i++) {
        const raw = rawHeaders[i];
        const norm = normHeaders[i];
        if (aliases.some((alias) => norm === alias)) {
          matchedRaw = raw;
          break;
        }
      }

      if (!matchedRaw) {
        for (let i = 0; i < rawHeaders.length; i++) {
          const raw = rawHeaders[i];
          const norm = normHeaders[i];
          if (aliases.some((alias) => norm.includes(alias))) {
            matchedRaw = raw;
            break;
          }
        }
      }

      if (matchedRaw) {
        columnMapping[concept] = matchedRaw;
      }
    }

    if (!columnMapping['ACTION_TEXT'] && rawHeaders.length > 0) {
      columnMapping['ACTION_TEXT'] = rawHeaders[0];
    }

    return {
      sheetName: sheet.name,
      classification: 'TEST_CASES',
      headerRowIndex: sheet.detectedHeaderRow,
      columnMapping,
    };
  }

  /**
   * Test Suite için akıllı ve generic test verisi çözümleyicisi.
   */
  static resolveSuiteBinding(
    suiteName: string,
    _suiteSheet: string,
    manualKey: string | undefined,
    availableTestData: TestDataRecord[]
  ): TestDataBinding {
    if (!availableTestData.length) {
      return {
        status: 'UNRESOLVED',
        bindingMethod: 'UNRESOLVED',
        confidence: 0,
        candidates: [],
      };
    }

    // 1. Manuel seçim
    if (manualKey) {
      const cleanManual = normalizeToken(manualKey);
      const matched = availableTestData.find(
        (r) => r.id === manualKey || r.key === manualKey || normalizeToken(r.key) === cleanManual
      );

      if (matched) {
        const msisdn = matched.maskedMsisdn || this.extractMaskedMsisdn(matched);
        return {
          status: 'MANUAL',
          sourceSheet: matched.sourceSheet || 'TestData',
          profile: matched.profile || matched.key,
          subProfile: matched.subProfile,
          recordId: matched.id,
          maskedMsisdn: msisdn,
          bindingMethod: 'MANUAL',
          confidence: 1.0,
          candidates: [],
        };
      }
    }

    const normSuite = normalizeToken(suiteName);

    // 1.1 Non-Login / Guest Suite Tespiti: Bu suite'ler için test datası aranmaz/bağlanmaz
    if (
      normSuite.includes('nonlogin') ||
      normSuite.includes('nologin') ||
      normSuite.includes('guest') ||
      normSuite.includes('girissiz') ||
      normSuite.includes('oturumsuz')
    ) {
      return {
        status: 'NOT_REQUIRED',
        bindingMethod: 'NOT_REQUIRED',
        confidence: 1.0,
        candidates: [],
      };
    }

    interface Scored {
      record: TestDataRecord;
      score: number;
      method: string;
      reason: string;
    }

    const scoredList: Scored[] = [];
    const stopWords = ['non', 'login', 'guest', 'test', 'suite', 'case', 'senaryo', 'adim', 'no', 'sayfa', 'ekran', 'oturum', 've', 'ile', 'veya', 'icin'];

    for (const record of availableTestData) {
      const normKey = normalizeToken(record.key);
      const normProfile = normalizeToken(record.profile || '');
      const normSub = normalizeToken(record.subProfile || '');

      let score = 0;
      let method = '';
      let reason = '';

      if ((normKey && normSuite === normKey) || (normProfile && normSuite === normProfile)) {
        score = 1.0;
        method = 'EXACT_NORMALIZED_PROFILE';
        reason = `Suite '${suiteName}' ile profil '${record.key}' tam eşleşti`;
      } else if (
        (normKey && (normSuite.includes(normKey) || normKey.includes(normSuite))) ||
        (normProfile && (normSuite.includes(normProfile) || normProfile.includes(normSuite))) ||
        (normSub && (normSuite.includes(normSub) || normSub.includes(normSuite)))
      ) {
        score = 0.85;
        method = 'PROFILE_SUBPROFILE_MATCH';
        reason = `Suite '${suiteName}' ile profil/alt profil '${record.key}' kısmi eşleşti`;
      } else {
        const words = suiteName.split(/\s+/).map(normalizeToken).filter(Boolean);
        const hasWordMatch = words.some((w) => {
          if (w.length <= 3 || stopWords.includes(w)) return false;
          return (normKey && normKey.includes(w)) || (normProfile && normProfile.includes(w)) || (normSub && normSub.includes(w));
        });
        if (hasWordMatch) {
          score = 0.70;
          method = 'TOKEN_MATCH';
          reason = `Suite '${suiteName}' ile profil '${record.key}' kelime bazında eşleşti`;
        }
      }

      if (score >= 0.70) {
        scoredList.push({ record, score, method, reason });
      }
    }

    scoredList.sort((a, b) => b.score - a.score);

    const candidates: TestDataCandidate[] = scoredList.map((c) => ({
      recordId: c.record.id,
      key: c.record.key,
      profile: c.record.profile || c.record.key,
      subProfile: c.record.subProfile,
      maskedMsisdn: c.record.maskedMsisdn || this.extractMaskedMsisdn(c.record),
      confidence: c.score,
      reason: c.reason,
    }));

    // Exact matches
    const exactMatches = scoredList.filter((c) => c.score >= 0.99);
    if (exactMatches.length === 1) {
      const best = exactMatches[0];
      return {
        status: 'AUTO_BOUND',
        sourceSheet: best.record.sourceSheet || 'TestData',
        profile: best.record.profile || best.record.key,
        subProfile: best.record.subProfile,
        recordId: best.record.id,
        maskedMsisdn: best.record.maskedMsisdn || this.extractMaskedMsisdn(best.record),
        bindingMethod: best.method,
        confidence: best.score,
        candidates,
      };
    } else if (exactMatches.length > 1) {
      return {
        status: 'AMBIGUOUS_DATA',
        sourceSheet: exactMatches[0].record.sourceSheet || 'TestData',
        profile: exactMatches[0].record.profile || exactMatches[0].record.key,
        bindingMethod: 'AMBIGUOUS',
        confidence: exactMatches[0].score,
        candidates,
      };
    }

    // Profile / Subprofile matches
    if (scoredList.length > 0) {
      const topScore = scoredList[0].score;
      const topCandidates = scoredList.filter((c) => Math.abs(c.score - topScore) < 0.05);

      if (topCandidates.length === 1) {
        const best = topCandidates[0];
        return {
          status: 'AUTO_BOUND',
          sourceSheet: best.record.sourceSheet || 'TestData',
          profile: best.record.profile || best.record.key,
          subProfile: best.record.subProfile,
          recordId: best.record.id,
          maskedMsisdn: best.record.maskedMsisdn || this.extractMaskedMsisdn(best.record),
          bindingMethod: best.method,
          confidence: best.score,
          candidates,
        };
      } else {
        return {
          status: 'AMBIGUOUS_DATA',
          sourceSheet: topCandidates[0].record.sourceSheet || 'TestData',
          profile: topCandidates[0].record.profile || topCandidates[0].record.key,
          bindingMethod: 'AMBIGUOUS',
          confidence: topScore,
          candidates,
        };
      }
    }

    // Unique compatible record
    if (availableTestData.length === 1) {
      const single = availableTestData[0];
      return {
        status: 'AUTO_BOUND',
        sourceSheet: single.sourceSheet || 'TestData',
        profile: single.profile || single.key,
        subProfile: single.subProfile,
        recordId: single.id,
        maskedMsisdn: single.maskedMsisdn || this.extractMaskedMsisdn(single),
        bindingMethod: 'UNIQUE_COMPATIBLE_RECORD',
        confidence: 0.60,
        candidates: [],
      };
    }

    return {
      status: 'UNRESOLVED',
      bindingMethod: 'UNRESOLVED',
      confidence: 0,
      candidates: [],
    };
  }

  private static extractMaskedMsisdn(record: TestDataRecord): string {
    const phoneKey = Object.keys(record.fields).find(
      (k) => k.includes('msisdn') || k.includes('tel') || k.includes('phone')
    );
    if (phoneKey && record.fields[phoneKey]) {
      return this.maskSensitiveValue(phoneKey, record.fields[phoneKey]);
    }
    return '******';
  }

  /**
   * Senaryo paketi adına göre en uygun TestDataRecord anahtarını otomatik eşleştirir.
   */
  static findBestTestDataBinding(sheetName: string, availableTestData: TestDataRecord[]): string | undefined {
    const binding = this.resolveSuiteBinding(sheetName, sheetName, undefined, availableTestData);
    if (binding.status === 'AUTO_BOUND') {
      return binding.profile || binding.recordId;
    }
    return undefined;
  }

  /**
   * Güvenlik ve gizlilik: Telefon numaralarını (MSISDN) ve şifreleri maskeler.
   * Örnek: 05XXXXXXXXX -> 05******XX, 55XXXXXXXXX -> 55******XX, pass123 -> ••••••••
   */
  static maskSensitiveValue(fieldKey: string, value: string): string {
    if (!value) return '';
    const key = normalizeTurkishText(fieldKey);

    // Şifre maskeleme
    if (key.includes('pass') || key.includes('sifre') || key.includes('pin') || key.includes('secret') || key.includes('security')) {
      return '••••••••';
    }

    // Telefon / MSISDN maskeleme
    const clean = value.replace(/\D/g, '');
    if (key.includes('msisdn') || key.includes('tel') || key.includes('phone') || clean.length >= 7) {
      if (clean.length >= 7) {
        return clean.substring(0, 2) + '******' + clean.substring(clean.length - 2);
      }
      return '******';
    }

    return value;
  }
}

/**
 * Generates a deterministic unique internal ID for a test case.
 * Incorporates occurrence/sequence index, Excel row number, and source sheet when appropriate.
 */
export function generateDeterministicCaseId(options: {
  sourceSheet?: string;
  excelRowNumber?: number;
  originalId?: string;
  occurrenceIndex: number;
  totalCasesCount?: number;
}): string {
  const { sourceSheet, excelRowNumber, occurrenceIndex } = options;
  const seqPad = String(occurrenceIndex).padStart(3, '0');
  const rowPart = excelRowNumber ? `-R${excelRowNumber}` : '';

  if (sourceSheet && sourceSheet !== 'Sheet1' && sourceSheet !== 'Otomasyon') {
    const cleanSheet = normalizeToken(sourceSheet).toUpperCase().slice(0, 10);
    return `${cleanSheet}_TC-${seqPad}${rowPart}`;
  }
  return `TC-${seqPad}${rowPart}`;
}

/**
 * Ensures all test cases in a plan, suite or session have strictly unique deterministic internal IDs.
 * Preserves original scenario names and original case IDs for reporting, traceability and display.
 */
export function ensureUniqueCaseIds<T extends {
  id: string;
  name?: string;
  sourceSheet?: string;
  excelRowNumber?: number;
  originalCaseId?: string;
}>(cases: T[]): T[] {
  if (!cases || cases.length === 0) return cases;

  // Track raw IDs to detect duplicates across cases
  const idCounts = new Map<string, number>();
  for (const c of cases) {
    const rawId = (c.id || '').trim();
    if (rawId) {
      idCounts.set(rawId, (idCounts.get(rawId) || 0) + 1);
    }
  }

  const seenAssignedIds = new Set<string>();

  cases.forEach((c, idx) => {
    const seq = idx + 1;
    const rawId = (c.id || '').trim();
    if (!c.originalCaseId) {
      c.originalCaseId = rawId || String(seq);
    }

    const hasCollision = !rawId || (idCounts.get(rawId) || 0) > 1 || seenAssignedIds.has(rawId);

    if (hasCollision) {
      // Generate deterministic unique internal ID
      const uniqueId = generateDeterministicCaseId({
        sourceSheet: c.sourceSheet,
        excelRowNumber: c.excelRowNumber,
        originalId: rawId,
        occurrenceIndex: seq,
        totalCasesCount: cases.length,
      });
      c.id = uniqueId;
    }

    if ((c as any).name !== undefined) {
      const rawName = String((c as any).name || '').trim();
      if (!rawName) {
        (c as any).name = `Senaryo ${c.originalCaseId || seq}`;
      }
    }

    seenAssignedIds.add(c.id);
  });

  return cases;
}
