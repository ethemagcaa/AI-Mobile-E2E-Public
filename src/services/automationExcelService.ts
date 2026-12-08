import * as XLSX from './excel/safeXlsxCodec.mjs';
import { CompiledCase, CompiledPlan } from '../engine/dsl/types';
import { AutomationNarrator } from '../engine/compiler/automationNarrator';
import { ScenarioCompiler } from '../engine/compiler/scenarioCompiler';
import { PlanLinter } from '../engine/compiler/planLinter';
import { normalizeTurkishText } from '../engine/resolver/semanticDictionary';

export interface RawExtractedCase {
  no: number | string;
  title: string;
  tag?: string;
  stepText: string;
  expectedText: string;
  targetDataText: string;
  dataKeys: string[];
}

export interface ExtractedDataRecord {
  id: string;
  sheetName: string;
  key: string;
  subProfile?: string;
  identifier?: string;
  rawCells: string[];
  disabled: boolean;
  disableReason?: string;
}

export interface AutomationImportResult {
  isAutomationExcel: boolean;
  compiledPlan?: CompiledPlan;
  totalCases: number;
  modifiedCasesCount: number;
  recompiledCaseIds: string[];
  cases: Array<{
    caseData: CompiledCase;
    status: string;
    originalNo: number | string;
    isModified: boolean;
  }>;
}

export function computeRowHash(stepsText: string, expectText: string, status: string): string {
  const content = `${stepsText.trim()}|${expectText.trim()}|${status.trim()}`;
  let hash = 0;
  for (let i = 0; i < content.length; i++) {
    const char = content.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return `hash_${Math.abs(hash).toString(16)}`;
}

export function formatCellLossless(cell: any): string {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'number') {
    if (Number.isInteger(cell)) {
      return cell.toString();
    }
    const str = cell.toString();
    if (str.includes('e') || str.includes('E')) {
      return BigInt(Math.round(cell)).toString();
    }
    return str;
  }
  if (typeof cell === 'boolean') return cell ? 'true' : 'false';
  if (cell instanceof Date) return cell.toISOString();
  if (typeof cell === 'object') {
    if (cell.v !== undefined && cell.v !== null) return formatCellLossless(cell.v);
    if (cell.w !== undefined && cell.w !== null) return String(cell.w).trim();
  }
  return String(cell).trim();
}

export class AutomationExcelService {
  /**
   * Automatically parses any raw Excel workbook, identifies Scenario vs Data sheets,
   * detects header rows, extracts cases and test data records.
   */
  public static parseRawWorkbook(
    fileBytes: Uint8Array | ArrayBuffer,
    _exclusionCategories: string[] = ['Ödeme', 'Kredi kartı', '3D Secure', 'OTP']
  ): {
    scenarioSheetName: string;
    dataSheetName?: string;
    cases: RawExtractedCase[];
    dataRecords: ExtractedDataRecord[];
  } {
    const wb = XLSX.read(fileBytes, { type: 'array' });
    let scenarioSheetName = '';
    let dataSheetName = '';

    // 1. Identify Sheets
    for (const name of wb.SheetNames) {
      const norm = normalizeTurkishText(name);
      if (norm.includes('_dsl') || norm === 'cikarilanlar' || norm === 'test verisi esleme') {
        continue;
      }
      const sheet = wb.Sheets[name];
      const rows: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1 });
      if (!rows || rows.length < 2) continue;

      // Check for scenario indicators in rows
      let hasScenarioContent = false;
      let hasPhoneNumberOrData = false;

      for (let r = 0; r < Math.min(rows.length, 10); r++) {
        const row = rows[r] || [];
        for (const cell of row) {
          const str = formatCellLossless(cell);
          const normCell = normalizeTurkishText(str);
          if (
            normCell.includes('senaryo') ||
            normCell.includes('beklenen') ||
            normCell.includes('adim') ||
            normCell.includes('action') ||
            normCell.includes('tiklanir') ||
            normCell.includes('acilir') ||
            normCell.includes('dokun')
          ) {
            hasScenarioContent = true;
          }
          const digits = str.replace(/\D/g, '');
          if (digits.length >= 10 && digits.startsWith('5')) {
            hasPhoneNumberOrData = true;
          }
        }
      }

      if (hasScenarioContent && !scenarioSheetName) {
        scenarioSheetName = name;
      } else if (!hasScenarioContent && hasPhoneNumberOrData && !dataSheetName) {
        dataSheetName = name;
      } else if (!dataSheetName && name !== scenarioSheetName) {
        dataSheetName = name;
      }
    }

    if (!scenarioSheetName && wb.SheetNames.length > 0) {
      scenarioSheetName = wb.SheetNames[0];
    }

    // 2. Parse Scenarios
    const cases: RawExtractedCase[] = [];
    if (scenarioSheetName && wb.Sheets[scenarioSheetName]) {
      const rows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[scenarioSheetName], { header: 1 });
      
      // Auto-detect header row
      let headerRowIndex = 0;
      let colNo = -1;
      let colTitle = -1;
      let colTag = -1;
      let colScenario = -1;
      let colExpected = -1;
      let colTargetData = -1;

      for (let r = 0; r < Math.min(rows.length, 10); r++) {
        const row = rows[r] || [];
        let matches = 0;
        row.forEach((cell, idx) => {
          const norm = normalizeTurkishText(formatCellLossless(cell));
          if (norm === 'no' || norm === 'id' || norm === 'sira no') { colNo = idx; matches++; }
          if (norm.includes('baslik') || norm.includes('title') || norm.includes('summary')) { colTitle = idx; matches++; }
          if (norm.includes('alan') || norm.includes('kategori') || norm.includes('tag')) { colTag = idx; matches++; }
          if (norm.includes('senaryo') || norm.includes('step') || norm.includes('islem') || norm.includes('adim')) { colScenario = idx; matches++; }
          if (norm.includes('beklenen') || norm.includes('expected') || norm.includes('sonuc')) { colExpected = idx; matches++; }
          if (
            norm.includes('target data') ||
            norm.includes('targetdata') ||
            norm.includes('test data') ||
            norm.includes('testdata') ||
            norm.includes('test verisi') ||
            norm.includes('test verileri') ||
            norm.includes('veri') ||
            norm === 'data'
          ) {
            colTargetData = idx;
            matches++;
          }
        });

        if (colScenario !== -1 || matches >= 2) {
          headerRowIndex = r;
          break;
        }
      }

      // Fallback columns if not explicitly detected by name
      if (colScenario === -1) {
        // Pick the longest text column as scenario
        colScenario = 3;
      }
      if (colExpected === -1) {
        colExpected = colScenario + 1;
      }
      if (colNo === -1) {
        colNo = 0;
      }

      // Extract rows
      for (let r = headerRowIndex + 1; r < rows.length; r++) {
        const row = rows[r] || [];
        const stepText = formatCellLossless(row[colScenario]);
        if (!stepText || stepText === 'undefined' || stepText === 'null') continue;

        const rawNoVal = row[colNo];
        const noVal = rawNoVal !== undefined && rawNoVal !== null ? formatCellLossless(rawNoVal) : cases.length + 1;
        const titleVal = colTitle !== -1 && row[colTitle] !== undefined && row[colTitle] !== null ? formatCellLossless(row[colTitle]) : `Case ${noVal}`;
        const tagVal = colTag !== -1 && row[colTag] !== undefined && row[colTag] !== null ? formatCellLossless(row[colTag]) : undefined;
        const expVal = colExpected !== -1 && row[colExpected] !== undefined && row[colExpected] !== null ? formatCellLossless(row[colExpected]) : '';
        const rawTargetData = colTargetData !== -1 && row[colTargetData] !== undefined && row[colTargetData] !== null ? formatCellLossless(row[colTargetData]) : '';
        const targetDataVal = rawTargetData || '—';

        console.log(`[IMPORT] satır ${r + 1} TargetData="${rawTargetData}"`);

        // Extract data keys (e.g. "PREPAID_MSISDN=<NUMARA>", "CLOSED_BILL_TCKN, CLOSED_BILL_MSISDN")
        const dataKeys: string[] = [];
        if (targetDataVal && targetDataVal !== '—' && targetDataVal !== '-') {
          const parts = targetDataVal.split(/[,;\n]+/);
          for (const p of parts) {
            const cleanKey = p.split('=')[0].trim();
            if (cleanKey && !dataKeys.includes(cleanKey)) {
              dataKeys.push(cleanKey);
            }
          }
        }

        cases.push({
          no: noVal,
          title: titleVal,
          tag: tagVal,
          stepText,
          expectedText: expVal,
          targetDataText: targetDataVal,
          dataKeys,
        });
      }
    }

    // 3. Parse Data Sheet (if available)
    const dataRecords: ExtractedDataRecord[] = [];
    if (dataSheetName && wb.Sheets[dataSheetName]) {
      const rows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[dataSheetName], { header: 1 });
      const seenIdentifiers = new Set<string>();

      for (let r = 0; r < rows.length; r++) {
        const row = rows[r] || [];
        if (row.length === 0) continue;

        const cellStrings = row.map((c) => formatCellLossless(c));
        const key = cellStrings[0] || `DATA_${r + 1}`;
        const subProfile = cellStrings[1] || '';
        const phoneOrId = cellStrings.find((c) => (c || '').replace(/\D/g, '').length >= 10) || cellStrings[2] || '';
        const digits = (phoneOrId || '').replace(/\D/g, '');

        let disabled = false;
        let disableReason = '';

        // Rule: Rows with notes / comments in 4th+ columns
        const noteCell = cellStrings.slice(3).find((c) => (c || '').length > 0 && !(c || '').replace(/\D/g, '').length);
        if (noteCell) {
          disabled = true;
          disableReason = `Not/Açıklama içeriyor: "${noteCell}"`;
        }

        // Rule: Rows with no phone / missing identifier
        if (!digits && !phoneOrId) {
          disabled = true;
          disableReason = 'Tanımlayıcı / Numara bulunamadı';
        }

        // Rule: Duplicate identifier
        if (digits && seenIdentifiers.has(digits)) {
          disabled = true;
          disableReason = `Tekrarlanan numara (${digits})`;
        } else if (digits) {
          seenIdentifiers.add(digits);
        }

        dataRecords.push({
          id: `REC_${r + 1}`,
          sheetName: dataSheetName,
          key,
          subProfile,
          identifier: digits || phoneOrId,
          rawCells: cellStrings,
          disabled,
          disableReason,
        });
      }
    }

    return {
      scenarioSheetName,
      dataSheetName,
      cases,
      dataRecords,
    };
  }

  /**
   * Generates and exports the 4-sheet Automation Excel workbook as a binary Uint8Array.
   */
  public static exportAutomationExcel(
    compiledPlan: CompiledPlan,
    rawCases: RawExtractedCase[] = [],
    dataRecords: ExtractedDataRecord[] = [],
    exclusionCategories: string[] = ['Ödeme', 'Kredi kartı', '3D Secure', 'OTP']
  ): Uint8Array {
    const wb = XLSX.utils.book_new();

    // Sheet 1: Otomasyon
    const otomasyonRows: any[][] = [
      ['No', 'Başlangıç', 'Orijinal Senaryo', 'Otomasyon Adımları', 'Doğrulama', 'Test Verisi', 'Durum', 'Lint', 'Not'],
    ];

    // Sheet 2: Çıkarılanlar
    const cikarilanlarRows: any[][] = [
      ['No', 'Orijinal Senaryo', 'Kategori', 'Neden'],
    ];

    // Sheet 4: _dsl (Hidden)
    const dslRows: any[][] = [
      ['CaseId', 'RowHash', 'FormatVersion', 'DslJson'],
    ];

    // Build data summary for Lint L7 check
    const allDataKeys = new Set<string>();
    rawCases.forEach((c) => (c.dataKeys || []).forEach((k) => allDataKeys.add(k)));

    const matchedKeys = new Set<string>();
    const unmatchedKeys = new Set<string>();

    allDataKeys.forEach((key) => {
      const normK = normalizeTurkishText(key);
      let matchingCount = 0;
      if (normK.includes('prepaid')) {
        matchingCount = dataRecords.filter(
          (r) => !r.disabled && (normalizeTurkishText(r.key).includes('prepaid') || normalizeTurkishText(r.subProfile || '').includes('prepaid'))
        ).length;
      } else if (normK.includes('wifi')) {
        matchingCount = dataRecords.filter(
          (r) => !r.disabled && (normalizeTurkishText(r.key).includes('wifi') || normalizeTurkishText(r.rawCells.join(' ')).includes('wifi'))
        ).length;
      }
      if (matchingCount > 0) {
        matchedKeys.add(key);
      } else {
        unmatchedKeys.add(key);
      }
    });

    const lintResults = PlanLinter.lintSuite(
      compiledPlan.cases,
      rawCases.map((c) => ({
        stepText: c.stepText,
        expectedText: c.expectedText,
        targetDataText: c.targetDataText,
        dataKeys: c.dataKeys,
      })),
      { matchedKeys, unmatchedKeys }
    );

    lintResults.forEach((lintRes, idx) => {
      const cCase = lintRes.caseData;
      const raw = rawCases[idx] || {
        no: idx + 1,
        stepText: cCase.source.stepText,
        expectedText: cCase.source.expectedText,
        targetDataText: '—',
        dataKeys: [],
      };

      const stepsText = AutomationNarrator.narrateSteps(cCase);
      const expectText = AutomationNarrator.narrateExpectations(cCase);
      const evalStatus = AutomationNarrator.evaluateCaseStatus(cCase, exclusionCategories);

      let finalStatus = cCase.status || evalStatus.status;
      if (lintRes.lintTag !== 'OK' && (finalStatus === 'HAZIR' || !finalStatus)) {
        finalStatus = lintRes.lintTag;
      }

      const isFirst = idx === 0;
      const hasLaunchApp = cCase.steps.some((s) => s.op === 'LAUNCH_APP');
      const normRawStep = normalizeTurkishText(raw.stepText);
      const isAnaEkranMention =
        normRawStep.startsWith('ana ekranda') ||
        normRawStep.startsWith('ana ekrandaki') ||
        normRawStep.startsWith('ana ekrandan') ||
        normRawStep.startsWith('ana sayfada') ||
        normRawStep.startsWith('ana sayfadan') ||
        normRawStep.includes('alanina git') ||
        normRawStep.includes('alanina don') ||
        normRawStep.includes('ekranina git') ||
        normRawStep.includes('ekranina don') ||
        normRawStep.includes('sayfasina git') ||
        normRawStep.includes('sayfasina don') ||
        !cCase.dependsOn ||
        cCase.dependsOn.length === 0;

      const baslangic = (isFirst || hasLaunchApp || isAnaEkranMention)
        ? 'ANA_EKRAN'
        : 'ÖNCEKİ_CASE';

      const finalNote = [cCase.notes, evalStatus.note].filter(Boolean).join('; ');
      const testDataStr = raw.dataKeys && raw.dataKeys.length > 0 ? raw.dataKeys.join(', ') : raw.targetDataText || '—';

      otomasyonRows.push([
        raw.no,
        baslangic,
        raw.stepText,
        stepsText,
        expectText,
        testDataStr,
        finalStatus,
        lintRes.lintTag,
        finalNote,
      ]);

      if (finalStatus.startsWith('ÇIKARILDI') || evalStatus.exclusionCategory) {
        cikarilanlarRows.push([
          raw.no,
          raw.stepText,
          evalStatus.exclusionCategory || 'Hariç Tutuldu',
          evalStatus.exclusionReason || finalNote,
        ]);
      }

      // Hash for change detection
      const cCaseWithStart: CompiledCase = {
        ...cCase,
        status: finalStatus,
        startFrom: baslangic as 'ANA_EKRAN' | 'ÖNCEKİ_CASE',
      };
      const rowHash = computeRowHash(stepsText, expectText, finalStatus);
      dslRows.push([
        cCase.id,
        rowHash,
        '1.0',
        JSON.stringify(cCaseWithStart),
      ]);
    });

    // Sheet 3: Test Verisi Eşleme
    const eslemeRows: any[][] = [
      ['Anahtar (DataKey)', 'Kaynak Sayfa', 'Filtre / Kategori', 'Eşleşen Kayıt Sayısı', 'Durum', 'Not'],
    ];

    allDataKeys.forEach((key) => {
      const normK = normalizeTurkishText(key);
      const sheetName = dataRecords[0]?.sheetName || 'Yüzde';

      let matchingCount = 0;
      let filterCategory = '—';
      let status = 'KAYNAKTA YOK';
      let note = 'Veri sayfasında karşılığı yok.';

      if (normK.includes('prepaid')) {
        filterCategory = 'PREPAID';
        matchingCount = dataRecords.filter(
          (r) => !r.disabled && (normalizeTurkishText(r.key).includes('prepaid') || normalizeTurkishText(r.subProfile || '').includes('prepaid'))
        ).length;
        if (matchingCount > 0) {
          status = 'EŞLEŞTİ';
          note = `${matchingCount} aktif hat kaydı eşleşti (notlu/geçersiz olanlar elendi).`;
        }
      } else if (normK.includes('wifi')) {
        filterCategory = 'mobil-wifi';
        matchingCount = dataRecords.filter(
          (r) => !r.disabled && (normalizeTurkishText(r.key).includes('wifi') || normalizeTurkishText(r.rawCells.join(' ')).includes('wifi'))
        ).length;
        if (matchingCount > 0) {
          status = 'EŞLEŞTİ';
          note = `${matchingCount} aktif mobil-wifi kaydı eşleşti.`;
        }
      }

      eslemeRows.push([
        key,
        sheetName,
        filterCategory,
        matchingCount,
        status,
        note,
      ]);
    });

    // Create sheets
    const wsOtomasyon = XLSX.utils.aoa_to_sheet(otomasyonRows);
    const wsCikarilanlar = XLSX.utils.aoa_to_sheet(cikarilanlarRows);
    const wsEsleme = XLSX.utils.aoa_to_sheet(eslemeRows);
    const wsDsl = XLSX.utils.aoa_to_sheet(dslRows);

    // Append sheets
    XLSX.utils.book_append_sheet(wb, wsOtomasyon, 'Otomasyon');
    XLSX.utils.book_append_sheet(wb, wsCikarilanlar, 'Çıkarılanlar');
    XLSX.utils.book_append_sheet(wb, wsEsleme, 'Test Verisi Eşleme');
    XLSX.utils.book_append_sheet(wb, wsDsl, '_dsl');

    // Hide _dsl sheet
    if (!wb.Workbook) wb.Workbook = {};
    if (!wb.Workbook.Sheets) wb.Workbook.Sheets = [];
    wb.Workbook.Sheets = [
      { name: 'Otomasyon', Hidden: 0 },
      { name: 'Çıkarılanlar', Hidden: 0 },
      { name: 'Test Verisi Eşleme', Hidden: 0 },
      { name: '_dsl', Hidden: 2 }, // 2 = veryHidden / hidden
    ];

    return XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  }

  /**
   * Imports an Automation Excel workbook.
   * If _dsl exists: loads unchanged cases from stored DSL with zero AI calls,
   * and recompiles ONLY modified rows where user altered the text!
   */
  public static async importAutomationExcel(
    fileBytes: Uint8Array | ArrayBuffer
  ): Promise<AutomationImportResult> {
    const wb = XLSX.read(fileBytes, { type: 'array' });

    if (!wb.Sheets['_dsl']) {
      return {
        isAutomationExcel: false,
        totalCases: 0,
        modifiedCasesCount: 0,
        recompiledCaseIds: [],
        cases: [],
      };
    }

    // 1. Read stored DSL map
    const dslRows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets['_dsl'], { header: 1 });
    const storedDslMap = new Map<string, { rowHash: string; dslJson: string }>();

    for (let r = 1; r < dslRows.length; r++) {
      const row = dslRows[r] || [];
      const caseId = String(row[0] || '');
      const rowHash = String(row[1] || '');
      const dslJson = String(row[3] || '');
      if (caseId && dslJson) {
        storedDslMap.set(caseId, { rowHash, dslJson });
      }
    }

    // 2. Read Otomasyon Sheet
    const otoRows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets['Otomasyon'] || wb.Sheets[wb.SheetNames[0]], { header: 1 });
    const casesResult: Array<{
      caseData: CompiledCase;
      status: string;
      originalNo: number | string;
      isModified: boolean;
    }> = [];

    const recompiledCaseIds: string[] = [];

    const headerRow: any[] = otoRows[0] || [];
    let colNo = 0;
    let colBaslangic = 1;
    let colSteps = 3;
    let colExp = 4;
    let colTargetData = 5;
    let colStatus = 6;

    headerRow.forEach((cell, idx) => {
      const norm = normalizeTurkishText(formatCellLossless(cell));
      if (norm === 'no' || norm === 'sira no') colNo = idx;
      if (norm.includes('baslangic') || norm.includes('start')) colBaslangic = idx;
      if (norm.includes('otomasyon') || norm.includes('adim')) colSteps = idx;
      if (norm.includes('dogrulama') || norm.includes('expect') || norm.includes('beklenen')) colExp = idx;
      if (
        norm.includes('target data') ||
        norm.includes('targetdata') ||
        norm.includes('test verisi') ||
        norm.includes('test verileri') ||
        norm.includes('test data') ||
        norm.includes('testdata') ||
        norm.includes('veri') ||
        norm === 'data'
      ) {
        colTargetData = idx;
      }
      if (norm.includes('durum') || norm.includes('status')) colStatus = idx;
    });

    for (let r = 1; r < otoRows.length; r++) {
      const row = otoRows[r] || [];
      if (row.length === 0) continue;

      const noVal = formatCellLossless(row[colNo]) || r;
      const rawBaslangic = colBaslangic !== -1 && row[colBaslangic] ? formatCellLossless(row[colBaslangic]).trim().toUpperCase() : '';
      const baslangicVal: 'ANA_EKRAN' | 'ÖNCEKİ_CASE' = rawBaslangic.includes('ANA_EKRAN') || rawBaslangic.includes('ANA') ? 'ANA_EKRAN' : 'ÖNCEKİ_CASE';
      const autoStepsText = formatCellLossless(row[colSteps]);
      const expText = formatCellLossless(row[colExp]);
      const rawTargetData = colTargetData !== -1 && row[colTargetData] !== undefined && row[colTargetData] !== null ? formatCellLossless(row[colTargetData]) : '';
      const statusVal = (formatCellLossless(row[colStatus]) || 'HAZIR').trim();

      console.log(`[IMPORT] satır ${r + 1} TargetData="${rawTargetData}"`);

      const caseId = `TC_${noVal}`;
      const currentRowHash = computeRowHash(autoStepsText, expText, statusVal);
      const stored = storedDslMap.get(caseId);

      if (stored && stored.rowHash === currentRowHash) {
        // Unchanged -> Load directly from DSL
        try {
          const parsedCase: CompiledCase = JSON.parse(stored.dslJson);
          parsedCase.status = statusVal;
          if (rawBaslangic) parsedCase.startFrom = baslangicVal;
          if (rawTargetData) parsedCase.targetDataText = rawTargetData;
          casesResult.push({
            caseData: parsedCase,
            status: statusVal,
            originalNo: noVal,
            isModified: false,
          });
        } catch (err) {
          // fallback recompile
          const recompiled = await ScenarioCompiler.compileCase(caseId, `Case ${noVal}`, autoStepsText, expText, { targetDataText: rawTargetData });
          recompiled.status = statusVal;
          recompiled.startFrom = baslangicVal;
          if (rawTargetData) recompiled.targetDataText = rawTargetData;
          casesResult.push({
            caseData: recompiled,
            status: statusVal,
            originalNo: noVal,
            isModified: true,
          });
          recompiledCaseIds.push(caseId);
        }
      } else {
        // MODIFIED by user -> Recompile only this single case
        console.log(`[AUTOMATION_IMPORT:RECOMPILE] Satır #${noVal} kullanıcı tarafından değiştirilmiş (Hash uyuşmazlığı); yalnızca bu satır yeniden derleniyor...`);
        const recompiled = await ScenarioCompiler.compileCase(caseId, `Case ${noVal}`, autoStepsText, expText, { targetDataText: rawTargetData });
        recompiled.status = statusVal;
        recompiled.startFrom = baslangicVal;
        if (rawTargetData) recompiled.targetDataText = rawTargetData;
        casesResult.push({
          caseData: recompiled,
          status: statusVal,
          originalNo: noVal,
          isModified: true,
        });
        recompiledCaseIds.push(caseId);
      }
    }

    const compiledPlan: CompiledPlan = {
      version: '1.0',
      hash: `plan_auto_${Date.now()}`,
      compiledAt: new Date().toISOString(),
      model: 'automation-excel-engine',
      cases: casesResult.map((c) => c.caseData),
    };

    return {
      isAutomationExcel: true,
      compiledPlan,
      totalCases: casesResult.length,
      modifiedCasesCount: recompiledCaseIds.length,
      recompiledCaseIds,
      cases: casesResult,
    };
  }
}
