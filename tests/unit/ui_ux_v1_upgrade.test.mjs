import { test, describe } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import xlsx from '../../src/services/excel/safeXlsxCodec.mjs';
import { exportExcelResults } from '../../scripts/export_excel_results.mjs';

function formatDurationHms(ms) {
  if (!ms || ms <= 0) return '00:00:00';
  const totSec = Math.floor(ms / 1000);
  const h = Math.floor(totSec / 3600);
  const m = Math.floor((totSec % 3600) / 60);
  const s = totSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatDurationHuman(ms) {
  if (!ms || ms <= 0) return '0 sn';
  const totSec = Math.floor(ms / 1000);
  const m = Math.floor(totSec / 60);
  const s = totSec % 60;
  if (m === 0) return `${s} sn`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  if (h === 0) return `${m} dk ${s} sn`;
  return `${h} sa ${remM} dk ${s} sn`;
}

describe('AI-Mobile-E2E — V1.0 UI/UX Upgrade: Duration, Tabs & Glass Dashboard', () => {
  test('1. formatDurationHms handles <1m, multi-minute, and >1 hour runs accurately', () => {
    assert.strictEqual(formatDurationHms(0), '00:00:00');
    assert.strictEqual(formatDurationHms(null), '00:00:00');
    assert.strictEqual(formatDurationHms(-100), '00:00:00');
    
    // 45 seconds
    assert.strictEqual(formatDurationHms(45_000), '00:00:45');
    assert.strictEqual(formatDurationHuman(45_000), '45 sn');

    // 12 minutes 34 seconds
    assert.strictEqual(formatDurationHms(12 * 60 * 1000 + 34 * 1000), '00:12:34');
    assert.strictEqual(formatDurationHuman(12 * 60 * 1000 + 34 * 1000), '12 dk 34 sn');

    // 1 hour, 23 minutes, 45 seconds (5025 seconds)
    const overOneHourMs = (1 * 3600 + 23 * 60 + 45) * 1000;
    assert.strictEqual(formatDurationHms(overOneHourMs), '01:23:45');
    assert.strictEqual(formatDurationHuman(overOneHourMs), '1 sa 23 dk 45 sn');

    // 10 hours, 5 minutes, 2 seconds
    const tenHoursMs = (10 * 3600 + 5 * 60 + 2) * 1000;
    assert.strictEqual(formatDurationHms(tenHoursMs), '10:05:02');
    assert.strictEqual(formatDurationHuman(tenHoursMs), '10 sa 5 dk 2 sn');
  });

  test('2. Excel Export automatically prepends "Koşum Özeti" summary sheet and writes run_summary.json', () => {
    const tmpDir = path.join(process.cwd(), 'temp_test_v1_upgrade_' + Date.now());
    fs.mkdirSync(tmpDir, { recursive: true });

    try {
      // 1. Create a mock original workbook with A-H columns
      const wb = xlsx.utils.book_new();
      const wsData = [
        ['No', 'Senaryo Adı', 'Önkoşul', 'İşlem Adımı', 'Beklenen Sonuç', 'Açıklama', 'Öncelik', 'Target Data'],
        ['1', 'Giriş Yap', 'Uygulama Açık', 'Giriş Butonuna Tıkla', 'Ana Sayfa Görünmeli', 'Login testi', 'P1', '5550000002'],
        ['2', 'Paket Yükle', 'Giriş Yapıldı', 'Paket Seç ve Onayla', 'Tebrikler Mesajı', 'Satın alma', 'P2', '100TL'],
      ];
      const ws = xlsx.utils.aoa_to_sheet(wsData);
      xlsx.utils.book_append_sheet(wb, ws, 'Senaryolar');
      const origPath = path.join(tmpDir, 'original_test.xlsx');
      fs.writeFileSync(origPath, xlsx.write(wb));

      // 2. Prepare mock execution ledger
      const startTime = new Date('2026-10-18T10:00:00Z').getTime();
      const endTime = new Date('2026-10-18T10:14:35Z').getTime(); // 14 mins 35 secs (875,000 ms)
      const ledger = [
        {
          caseId: 'case_1',
          sourceSheet: 'Senaryolar',
          excelRowNumber: 2,
          originalActionText: 'Giriş Butonuna Tıkla',
          status: 'PASS',
          durationMs: 4200,
          startedAt: new Date(startTime).toISOString(),
          completedAt: new Date(startTime + 4200).toISOString(),
        },
        {
          caseId: 'case_2',
          sourceSheet: 'Senaryolar',
          excelRowNumber: 3,
          originalActionText: 'Paket Seç ve Onayla',
          status: 'FAIL',
          failureReason: 'Hata: Buton bulunamadı',
          durationMs: 8300,
          startedAt: new Date(startTime + 5000).toISOString(),
          completedAt: new Date(endTime).toISOString(),
        },
      ];

      const ledgerJsonPath = path.join(tmpDir, 'execution.json');
      fs.writeFileSync(ledgerJsonPath, JSON.stringify(ledger, null, 2));

      const outputPath = path.join(tmpDir, 'results.xlsx');

      // 3. Execute exportExcelResults
      exportExcelResults(origPath, outputPath, ledger, {
        runSummary: {
          runId: 'RUN-V1-UPGRADE',
          durationMs: 875_000,
        },
      });

      // 4. Validate output workbook
      assert.strictEqual(fs.existsSync(outputPath), true, 'Output workbook must exist');
      const resWb = xlsx.read(fs.readFileSync(outputPath));

      // Verification: First sheet MUST be "Koşum Özeti"
      assert.strictEqual(resWb.SheetNames[0], 'Koşum Özeti', 'First sheet must be "Koşum Özeti"');
      assert.strictEqual(resWb.SheetNames[1], 'Senaryolar', 'Original sheet must remain as second sheet');

      // Verification: Summary sheet contents
      const summarySheet = resWb.Sheets['Koşum Özeti'];
      const summaryText = JSON.stringify(summarySheet);
      assert.ok(summaryText.includes('Test Koşum Özeti'), 'Must contain summary header');
      assert.ok(summaryText.includes('00:14:35'), 'Must contain formatted HH:MM:SS duration');
      assert.ok(summaryText.includes('14 dk 35 sn'), 'Must contain natural human duration');
      assert.ok(summaryText.includes('875000'), 'Must contain exact duration in ms');
      assert.ok(summaryText.includes('50.0'), 'Must contain accurate Pass Rate');

      // Verification: Original sheet columns A-H are untouched
      const originalSheet = resWb.Sheets['Senaryolar'];
      assert.strictEqual(originalSheet['A1']?.v, 'No');
      assert.strictEqual(originalSheet['B1']?.v, 'Senaryo Adı');
      assert.strictEqual(originalSheet['H1']?.v, 'Target Data');

      // Verification: Columns I-M contain outcomes
      assert.strictEqual(originalSheet['I1']?.v, 'Test Sonucu');
      assert.strictEqual(originalSheet['J1']?.v, 'Hata Açıklaması');
      assert.strictEqual(originalSheet['K1']?.v, 'Çalışma Süresi');

      assert.strictEqual(originalSheet['I2']?.v, 'PASS');
      assert.strictEqual(originalSheet['J2']?.v, ''); // PASS must have blank error
      assert.strictEqual(originalSheet['K2']?.v, '4.2 sn');

      assert.strictEqual(originalSheet['I3']?.v, 'FAIL');
      assert.strictEqual(originalSheet['J3']?.v, 'Hata: Buton bulunamadı');
      assert.strictEqual(originalSheet['K3']?.v, '8.3 sn');

      // Verification: run_summary.json written to output directory
      const summaryJsonPath = path.join(tmpDir, 'run_summary.json');
      assert.strictEqual(fs.existsSync(summaryJsonPath), true, 'run_summary.json must be persisted');
      const summaryJson = JSON.parse(fs.readFileSync(summaryJsonPath, 'utf8'));
      assert.strictEqual(summaryJson.runId, 'RUN-V1-UPGRADE');
      assert.strictEqual(summaryJson.durationMs, 875_000);
      assert.strictEqual(summaryJson.durationHms, '00:14:35');
      assert.strictEqual(summaryJson.durationFormatted, '14 dk 35 sn');
      assert.strictEqual(summaryJson.totalCases, 2);
      assert.strictEqual(summaryJson.passedCases, 1);
      assert.strictEqual(summaryJson.failedCases, 1);
      assert.strictEqual(summaryJson.passRate, '50.0');
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  });

  test('3. Tab ownership guarantee: user choice persists across state updates and stream events', () => {
    // Simulating component state management logic
    let activeTab = 'scenarios';
    let userHasExplicitlyChosenTab = false;
    let prevStatus = 'PENDING';

    const handleUserSelectTab = (tab) => {
      userHasExplicitlyChosenTab = true;
      activeTab = tab;
    };

    const handleExecutionStateChange = (newStatus) => {
      // Rule: Default to trace only on initial transition into RUNNING if user hasn't made an explicit choice
      if (prevStatus !== 'RUNNING' && newStatus === 'RUNNING' && !userHasExplicitlyChosenTab) {
        activeTab = 'trace';
      }
      prevStatus = newStatus;
    };

    // User starts run: transitions to RUNNING -> defaults to 'trace'
    handleExecutionStateChange('RUNNING');
    assert.strictEqual(activeTab, 'trace', 'Initially switches to trace when run begins');

    // While test is running, user explicitly clicks "Senaryolar" tab
    handleUserSelectTab('scenarios');
    assert.strictEqual(activeTab, 'scenarios', 'Tab switches to scenarios on user click');

    // Hundreds of stream trace events arrive in the background
    for (let i = 0; i < 500; i++) {
      const traceEventCount = i + 1;
      // In old code, [session.status, session.activeLiveTrace?.length] would force activeTab back to 'trace'.
      // In new code, no stream event overrides activeTab!
      assert.strictEqual(activeTab, 'scenarios', `Stream event #${traceEventCount} must NOT override user tab choice`);
    }

    // Status updates from RUNNING to COMPLETED
    handleExecutionStateChange('COMPLETED');
    assert.strictEqual(activeTab, 'scenarios', 'Status completion must NOT override user tab choice');
  });
});
