import { invoke } from '@tauri-apps/api/core';
import * as XLSX from './excel/safeXlsxCodec.mjs';
import {
  DeepLinkTestRequest,
  DeepLinkTestResult,
  AppLinksDiagnostic,
  ExcelLinkTestCase,
  BatchLinkTestProgress,
} from '../types/linkTest';

export class DeepLinkService {
  /**
   * Runs a single deep link test against an Android device via Tauri command.
   */
  static async testSingleLink(request: DeepLinkTestRequest): Promise<DeepLinkTestResult> {
    return await invoke<DeepLinkTestResult>('test_deep_link', { request });
  }

  /**
   * Retrieves domain verification and App Links configuration diagnostics.
   */
  static async diagnoseAppLinks(deviceId: string, packageName?: string): Promise<AppLinksDiagnostic[]> {
    return await invoke<AppLinksDiagnostic[]>('diagnose_app_links', {
      deviceId,
      packageName: packageName || null,
    });
  }

  /**
   * Parses an uploaded Excel buffer into executable Link Test cases.
   */
  static async parseExcelLinkSheet(fileData: ArrayBuffer | Uint8Array): Promise<ExcelLinkTestCase[]> {
    const workbook = XLSX.read(fileData, { type: 'array' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      throw new Error('Excel dosyasında sayfa bulunamadı.');
    }

    const worksheet = workbook.Sheets[firstSheetName];
    const rawRows: Record<string, any>[] = XLSX.utils.sheet_to_json(worksheet, { defval: '' });

    const cases: ExcelLinkTestCase[] = [];

    for (let i = 0; i < rawRows.length; i++) {
      const row = rawRows[i];

      // Normalize keys to find relevant columns
      const rowKeys = Object.keys(row);
      const getKey = (...candidates: string[]): string | undefined => {
        return rowKeys.find((k) => {
          const lower = k.toLowerCase().replace(/[^a-z0-9]/g, '');
          return candidates.some((c) => lower.includes(c.toLowerCase().replace(/[^a-z0-9]/g, '')));
        });
      };

      const uriKey = getKey('uri', 'deeplink', 'applink', 'link', 'url', 'hedef');
      const pkgKey = getKey('package', 'paket', 'uygulamapaketi', 'apppackage');
      const targetKey = getKey('expectedtarget', 'beklenenekran', 'hedefoge', 'expectedtext', 'beklenenmetin', 'element');
      const idKey = getKey('testid', 'senaryono', 'caseid', 'id', 'no');
      const catKey = getKey('category', 'kategori', 'notes', 'notlar', 'aciklama');

      const uri = uriKey ? String(row[uriKey]).trim() : '';
      const expectedPackage = pkgKey ? String(row[pkgKey]).trim() : '';

      if (!uri) continue; // Skip rows without URI

      const testId = idKey && String(row[idKey]).trim() ? String(row[idKey]).trim() : `LT_${i + 1}`;
      const expectedTarget = targetKey && String(row[targetKey]).trim() ? String(row[targetKey]).trim() : undefined;
      const category = catKey && String(row[catKey]).trim() ? String(row[catKey]).trim() : 'Genel';

      cases.push({
        id: testId,
        uri,
        expectedPackage,
        expectedTarget,
        category,
        description: `Satır ${i + 2}: ${uri}`,
      });
    }

    return cases;
  }

  /**
   * Executes a batch of link test cases sequentially with real-time progress callbacks.
   */
  static async runBatchLinkTests(
    cases: ExcelLinkTestCase[],
    deviceId: string,
    onProgress: (p: BatchLinkTestProgress) => void,
    abortSignal?: AbortSignal
  ): Promise<ExcelLinkTestCase[]> {
    const updatedCases: ExcelLinkTestCase[] = [...cases];
    let passed = 0;
    let failed = 0;
    let blocked = 0;

    for (let i = 0; i < updatedCases.length; i++) {
      if (abortSignal?.aborted) {
        break;
      }

      const tc = updatedCases[i];
      onProgress({
        total: cases.length,
        completed: i,
        passed,
        failed,
        blocked,
        currentIndex: i,
        currentTestId: tc.id,
      });

      try {
        const result = await this.testSingleLink({
          testId: tc.id,
          deviceId,
          uri: tc.uri,
          expectedPackage: tc.expectedPackage,
          expectedText: tc.expectedTarget,
        });

        tc.result = result;

        if (result.status === 'PASS') passed++;
        else if (result.status === 'BLOCKED') blocked++;
        else failed++;
      } catch (err: any) {
        tc.result = {
          testId: tc.id,
          uri: tc.uri,
          expectedPackage: tc.expectedPackage,
          status: 'FAIL',
          failureReason: 'INTENT_RESOLUTION_FAILED',
          durationMs: 0,
          details: `Çalıştırma istisnası: ${String(err)}`,
          browserFallbackDetected: false,
          chooserDetected: false,
          timestamp: new Date().toISOString(),
        };
        failed++;
      }

      onProgress({
        total: cases.length,
        completed: i + 1,
        passed,
        failed,
        blocked,
        currentIndex: i + 1,
        currentTestId: tc.id,
      });
    }

    return updatedCases;
  }

  /**
   * Generates a styled Excel workbook containing detailed link test results.
   */
  static exportResultsToExcelBlob(cases: ExcelLinkTestCase[]): Blob {
    const rows = cases.map((c, idx) => ({
      'Sıra': idx + 1,
      'Test ID': c.id,
      'Kategori': c.category || '-',
      'Deep Link / URI': c.uri,
      'Beklenen Paket': c.expectedPackage,
      'Beklenen Ekran/Öğe': c.expectedTarget || '-',
      'Sonuç Durumu': c.result?.status || 'NOT_RUN',
      'Hata Nedeni': c.result?.failureReason || '-',
      'Açılan Paket': c.result?.resolvedPackage || '-',
      'Açılan Aktivite': c.result?.resolvedActivity || '-',
      'Süre (ms)': c.result?.durationMs ?? '-',
      'Browser Fallback?': c.result?.browserFallbackDetected ? 'EVET' : 'HAYIR',
      'Uygulama Seçici?': c.result?.chooserDetected ? 'EVET' : 'HAYIR',
      'App Links Doğrulama': c.result?.appLinksStatus || '-',
      'Kanıt Klasörü': c.result?.evidencePath || '-',
      'Açıklama / Tanı': c.result?.details || '-',
      'Zaman Damgası': c.result?.timestamp || '-',
    }));

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Link Test Sonuçları');

    const wbout = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
    return new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
}
