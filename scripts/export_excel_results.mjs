import fs from 'node:fs';
import path from 'node:path';
import xlsx from '../src/services/excel/safeXlsxCodec.mjs';

/**
 * Exports either a Standard Scenario Results Workbook or a Phase J.3 Corporate Deep Link Results Workbook.
 *
 * For Deep Link Workbooks (Part 6):
 * - Preserves all original sheets and columns without overwriting existing business data.
 * - Sanitizes any OTP / Target Data Password cells ("******") and masks MSISDNs ("537****83").
 * - Appends 9 Deep Link result columns after the last original column:
 *   1. App Link Sonucu
 *   2. App Link Hata Nedeni
 *   3. App Link Süresi (ms)
 *   4. Deep Link Sonucu
 *   5. Deep Link Hata Nedeni
 *   6. Deep Link Süresi (ms)
 *   7. Genel Sonuç
 *   8. Giriş / Oturum Sonucu
 *   9. Kanıt Referansı
 * - Generates a "Koşum Özeti" sheet with Device model & Android version, Target package,
 *   Start & end time, Actual elapsed duration, Total scenarios, PASS/FAIL/BLOCKED/NOT_RUN counts,
 *   and App Link & Deep Link pass/fail totals.
 */

export function exportResultsExcel(optionsOrOrigPath, outPathArg, ledgerArg, extraOptions = {}) {
  let originalWorkbookPath = '';
  let outputWorkbookPath = '';
  let ledger = [];
  let videoRelativePath = '';
  let options = {};

  if (typeof optionsOrOrigPath === 'object' && optionsOrOrigPath !== null) {
    options = optionsOrOrigPath;
    originalWorkbookPath = options.originalWorkbookPath;
    outputWorkbookPath = options.outputWorkbookPath;
    ledger = options.ledger || [];
    videoRelativePath = options.videoRelativePath || '';
  } else {
    originalWorkbookPath = optionsOrOrigPath;
    outputWorkbookPath = outPathArg;
    ledger = ledgerArg || [];
    options = extraOptions || {};
    videoRelativePath = options.videoRelativePath || '';
  }

  if (!originalWorkbookPath || !fs.existsSync(originalWorkbookPath)) {
    throw new Error(`Orijinal Excel dosyası bulunamadı: ${originalWorkbookPath}`);
  }

  const workbook = xlsx.read(fs.readFileSync(originalWorkbookPath));

  const isDeepLinkLedger = ledger.some(
    (item) =>
      item.isDeepLinkCase ||
      item.inputDataSource === 'CORPORATE_DEEPLINK_EXCEL' ||
      item.appLinkStatus !== undefined ||
      item.deepLinkStatus !== undefined
  );

  // Calculate reference recording start timestamp (t0) across all cases
  let t0 = null;
  for (const item of ledger) {
    if (item.startedAt) {
      const t = new Date(item.startedAt).getTime();
      if (!isNaN(t) && (t0 === null || t < t0)) {
        t0 = t;
      }
    }
  }

  const normKey = (s) =>
    s
      ? String(s)
          .toLowerCase()
          .replace(/ı/g, 'i')
          .replace(/ğ/g, 'g')
          .replace(/ü/g, 'u')
          .replace(/ş/g, 's')
          .replace(/ö/g, 'o')
          .replace(/ç/g, 'c')
          .replace(/[^a-z0-9]/g, '')
      : '';

  // Map ledger items by multiple match keys: exact sheet+row, row, caseId, and originalCaseId
  const ledgerMap = new Map();
  for (const item of ledger) {
    if (item.excelRowNumber) {
      ledgerMap.set(`row_${item.excelRowNumber}`, item);
      if (item.sheetName) {
        ledgerMap.set(`${normKey(item.sheetName)}_row_${item.excelRowNumber}`, item);
      }
    }
    if (Array.isArray(item.steps)) {
      for (const step of item.steps) {
        const sRow = step.excelRow || step.excelRowNumber;
        if (sRow) {
          ledgerMap.set(`row_${sRow}`, item);
          if (item.sheetName) {
            ledgerMap.set(`${normKey(item.sheetName)}_row_${sRow}`, item);
          }
        }
      }
    }
    if (item.caseId) {
      const cleanId = String(item.caseId).trim();
      ledgerMap.set(`case_${cleanId}`, item);
      const cleanNum = cleanId.replace(/^(?:TC-|DL_?)0*/i, '').trim();
      if (cleanNum) ledgerMap.set(`case_${cleanNum}`, item);
      if (item.sheetName) {
        ledgerMap.set(`${normKey(item.sheetName)}_case_${cleanId}`, item);
        if (cleanNum) ledgerMap.set(`${normKey(item.sheetName)}_case_${cleanNum}`, item);
      }
    }
    if (item.originalCaseId) {
      const origId = String(item.originalCaseId).trim();
      if (!ledgerMap.has(`origcase_${origId}`)) {
        ledgerMap.set(`origcase_${origId}`, item);
      }
      if (item.sheetName && !ledgerMap.has(`${normKey(item.sheetName)}_origcase_${origId}`)) {
        ledgerMap.set(`${normKey(item.sheetName)}_origcase_${origId}`, item);
      }
    }
  }

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet || !sheet['!ref']) continue;

    const range = xlsx.utils.decode_range(sheet['!ref']);
    const normCurrentSheet = normKey(sheetName);

    let headerRowIdx = -1;
    let noColIdx = -1;
    let actionColIdx = -1;
    let expectedColIdx = -1;
    let isSheetDeepLink = false;
    let targetDataColIdx = -1;
    let targetPasswordColIdx = -1;
    let maxPopulatedHeaderCol = -1;
    let bestScore = 0;

    for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 15); r++) {
      let rowScore = 0;
      let rowNoCol = -1;
      let rowActionCol = -1;
      let rowExpectedCol = -1;
      let rowHasDeeplink = false;
      let rowTargetDataCol = -1;
      let rowTargetPasswordCol = -1;
      let rowMaxCol = -1;
      let nonEmptyCells = 0;

      for (let c = range.s.c; c <= range.e.c; c++) {
        const cell = sheet[xlsx.utils.encode_cell({ r, c })];
        const rawVal = cell && cell.v !== undefined && cell.v !== null ? String(cell.v).trim() : '';
        if (rawVal) {
          rowMaxCol = Math.max(rowMaxCol, c);
          nonEmptyCells++;
        }
        const val = normKey(rawVal);
        if (!val) continue;

        if (val === 'no' || val === 'caseid' || val === 'senaryono') {
          rowNoCol = c;
          rowScore += 2;
        } else if (val.includes('girisyapilacakdata') || val === 'deeplink' || val === 'deeplinklink') {
          rowHasDeeplink = true;
          rowScore += 3;
          if (val.includes('girisyapilacakdata') && rowNoCol === -1) {
            rowNoCol = c;
          }
          if (val.includes('deeplink') && rowActionCol === -1) {
            rowActionCol = c;
          }
        } else if (val.includes('senaryo') || val.includes('islem') || val.includes('action')) {
          rowActionCol = c;
          rowScore += 1;
        } else if (val.includes('beklenen') || val.includes('expected') || val === 'notlar') {
          rowExpectedCol = c;
          rowScore += 3;
        }

        if (
          val.includes('targetdatapassword') ||
          (val.includes('targetdata') && (val.includes('password') || val.includes('sifre') || val.includes('otp')))
        ) {
          rowTargetPasswordCol = c;
          rowScore += 3;
        } else if (val === 'targetdata' || val === 'target') {
          rowTargetDataCol = c;
          rowScore += 3;
        }
      }

      // Require at least 2 distinct populated columns so a single-cell title banner never wins
      if (nonEmptyCells >= 2 && rowScore > bestScore && (rowNoCol !== -1 || rowActionCol !== -1 || rowHasDeeplink)) {
        bestScore = rowScore;
        headerRowIdx = r;
        noColIdx = rowNoCol;
        actionColIdx = rowActionCol;
        expectedColIdx = rowExpectedCol;
        isSheetDeepLink = rowHasDeeplink || isDeepLinkLedger;
        targetDataColIdx = rowTargetDataCol;
        targetPasswordColIdx = rowTargetPasswordCol;
        maxPopulatedHeaderCol = rowMaxCol;
      }
    }

    if (headerRowIdx === -1) continue;

    if (isSheetDeepLink) {
      // Corporate Deep Link Workbook (Part 6)
      const deepLinkHeaders = [
        'App Link Sonucu',
        'App Link Hata Nedeni',
        'App Link Süresi (ms)',
        'Deep Link Sonucu',
        'Deep Link Hata Nedeni',
        'Deep Link Süresi (ms)',
        'Genel Sonuç',
        'Giriş / Oturum Sonucu',
        'Kanıt Referansı',
      ];

      // Append after all existing header columns (e.g. Col L / index 11 when A-K are indices 0-10)
      const startAppendCol = Math.max(maxPopulatedHeaderCol + 1, 11);

      deepLinkHeaders.forEach((hdr, idx) => {
        const cellRef = xlsx.utils.encode_cell({ r: headerRowIdx, c: startAppendCol + idx });
        sheet[cellRef] = { t: 's', v: hdr };
      });

      let matchedAnyCase = false;

      for (let r = headerRowIdx + 1; r <= range.e.r; r++) {
        // Sanitize OTP / Target Data Password cell and mask any MSISDNs in the row (Part 2.3 & Part 6)
        if (targetPasswordColIdx !== -1) {
          const pwRef = xlsx.utils.encode_cell({ r, c: targetPasswordColIdx });
          if (sheet[pwRef] && sheet[pwRef].v !== undefined && String(sheet[pwRef].v).trim() !== '') {
            sheet[pwRef] = { t: 's', v: '******' };
          }
        }
        if (targetDataColIdx !== -1) {
          const tdRef = xlsx.utils.encode_cell({ r, c: targetDataColIdx });
          if (sheet[tdRef] && sheet[tdRef].v !== undefined && String(sheet[tdRef].v).trim() !== '') {
            sheet[tdRef] = { t: 's', v: maskSensitiveText(String(sheet[tdRef].v)) };
          }
        }
        // Also mask any embedded MSISDN inside Segment column (Col 1)
        const segRef = xlsx.utils.encode_cell({ r, c: 1 });
        if (sheet[segRef] && sheet[segRef].v !== undefined && String(sheet[segRef].v).trim() !== '') {
          sheet[segRef].v = maskSensitiveText(String(sheet[segRef].v));
        }

        const currentRowNum = r + 1; // 1-based Excel row
        const noCell = noColIdx !== -1 ? sheet[xlsx.utils.encode_cell({ r, c: noColIdx })] : null;
        const rawNo = noCell && noCell.v !== undefined ? String(noCell.v).trim() : '';

        let matchedItem =
          ledgerMap.get(`${normCurrentSheet}_row_${currentRowNum}`) ||
          ledgerMap.get(`row_${currentRowNum}`);

        if (!matchedItem && rawNo) {
          matchedItem =
            ledgerMap.get(`${normCurrentSheet}_case_DL_${rawNo}`) ||
            ledgerMap.get(`case_DL_${rawNo}`) ||
            ledgerMap.get(`${normCurrentSheet}_case_${rawNo}`) ||
            ledgerMap.get(`case_${rawNo}`) ||
            ledgerMap.get(`origcase_${rawNo}`);
        }

        if (matchedItem) {
          matchedAnyCase = true;

          const appLinkStatus = matchedItem.appLinkStatus || 'NOT_RUN';
          const appLinkError =
            appLinkStatus === 'PASS' || appLinkStatus === 'NOT_APPLICABLE' || appLinkStatus === 'NOT_RUN'
              ? ''
              : maskSensitiveText(matchedItem.appLinkFailureReason || matchedItem.appLinkErrorReason || '');
          const appLinkDuration =
            typeof matchedItem.appLinkDurationMs === 'number' && matchedItem.appLinkDurationMs > 0
              ? String(matchedItem.appLinkDurationMs)
              : '0';

          const deepLinkStatus = matchedItem.deepLinkStatus || 'NOT_RUN';
          const deepLinkError =
            deepLinkStatus === 'PASS' || deepLinkStatus === 'NOT_APPLICABLE' || deepLinkStatus === 'NOT_RUN'
              ? ''
              : maskSensitiveText(matchedItem.deepLinkFailureReason || matchedItem.deepLinkErrorReason || '');
          const deepLinkDuration =
            typeof matchedItem.deepLinkDurationMs === 'number' && matchedItem.deepLinkDurationMs > 0
              ? String(matchedItem.deepLinkDurationMs)
              : '0';

          const rawOverall = matchedItem.overallStatus || matchedItem.overallResult || matchedItem.finalStatus || matchedItem.status || 'NOT_RUN';
          const overallStatus = rawOverall === 'DESTINATION_VERIFIED' ? 'PASS' : rawOverall;
          const authSessionStatus = maskSensitiveText(matchedItem.authSessionStatus || matchedItem.authSessionResult || '—');
          const evidenceRef = maskSensitiveText(
            matchedItem.evidenceReference ||
              (matchedItem.failureScreenshot ? path.basename(matchedItem.failureScreenshot) : '')
          );

          const rowValues = [
            appLinkStatus,
            appLinkError,
            appLinkDuration,
            deepLinkStatus,
            deepLinkError,
            deepLinkDuration,
            overallStatus,
            authSessionStatus,
            evidenceRef,
          ];

          rowValues.forEach((val, idx) => {
            const cellRef = xlsx.utils.encode_cell({ r, c: startAppendCol + idx });
            sheet[cellRef] = { t: 's', v: String(val ?? '') };
          });
        }
      }

      if (matchedAnyCase || ledger.length > 0) {
        range.e.c = Math.max(range.e.c, startAppendCol + deepLinkHeaders.length - 1);
        sheet['!ref'] = xlsx.utils.encode_range(range);
      }
    } else {
      // Standard Scenario Workbook (Columns I-M)
      const appendHeaders = [
        'Test Sonucu',
        'Hata Açıklaması',
        'Çalışma Süresi',
        'Kanıt / Ekran Görüntüsü',
        'Video Zamanı',
      ];
      const startAppendCol = 8;

      appendHeaders.forEach((hdr, idx) => {
        const cellRef = xlsx.utils.encode_cell({ r: headerRowIdx, c: startAppendCol + idx });
        sheet[cellRef] = { t: 's', v: hdr };
      });

      let matchedAnyCase = false;
      let virtualCaseCounter = 1;

      for (let r = headerRowIdx + 1; r <= range.e.r; r++) {
        const noCell = noColIdx !== -1 ? sheet[xlsx.utils.encode_cell({ r, c: noColIdx })] : null;
        const actionCell = actionColIdx !== -1 ? sheet[xlsx.utils.encode_cell({ r, c: actionColIdx })] : null;
        const expectedCell = expectedColIdx !== -1 ? sheet[xlsx.utils.encode_cell({ r, c: expectedColIdx })] : null;

        const rawNo = noCell ? String(noCell.v).trim() : '';
        const rawAction = actionCell ? String(actionCell.v).trim() : '';
        const rawExpected = expectedCell ? String(expectedCell.v).trim() : '';

        if (!rawNo && !rawAction && !rawExpected) continue;

        let matchedItem = null;
        const currentRowNum = r + 1;

        const itemByRow =
          ledgerMap.get(`${normCurrentSheet}_row_${currentRowNum}`) || ledgerMap.get(`row_${currentRowNum}`);
        if (itemByRow) {
          matchedItem = itemByRow;
        }

        if (!matchedItem && rawNo) {
          if (ledgerMap.has(`${normCurrentSheet}_case_${rawNo}`)) {
            matchedItem = ledgerMap.get(`${normCurrentSheet}_case_${rawNo}`);
          } else if (ledgerMap.has(`case_${rawNo}`)) {
            matchedItem = ledgerMap.get(`case_${rawNo}`);
          } else {
            const clean = rawNo.replace(/^TC-0*/i, '').trim();
            if (clean && ledgerMap.has(`case_${clean}`)) {
              matchedItem = ledgerMap.get(`case_${clean}`);
            }
          }
        }

        if (!matchedItem && rawNo) {
          if (ledgerMap.has(`${normCurrentSheet}_origcase_${rawNo}`)) {
            matchedItem = ledgerMap.get(`${normCurrentSheet}_origcase_${rawNo}`);
          } else if (ledgerMap.has(`origcase_${rawNo}`)) {
            matchedItem = ledgerMap.get(`origcase_${rawNo}`);
          }
        }

        if (!matchedItem && rawAction) {
          for (const item of ledger) {
            if (
              item.originalActionText &&
              (item.originalActionText.includes(rawAction) || rawAction.includes(item.originalActionText))
            ) {
              matchedItem = item;
              break;
            }
          }
        }

        if (!matchedItem) {
          const fallbackId = `case_TC-${String(virtualCaseCounter).padStart(3, '0')}`;
          if (ledgerMap.has(fallbackId)) {
            matchedItem = ledgerMap.get(fallbackId);
          } else if (ledgerMap.has(`case_${virtualCaseCounter}`)) {
            matchedItem = ledgerMap.get(`case_${virtualCaseCounter}`);
          }
        }

        if (matchedItem) {
          matchedAnyCase = true;
          virtualCaseCounter++;

          const statusVal = matchedItem.status || 'PENDING';
          let errorVal = '';
          if (statusVal === 'FAIL' || statusVal === 'BLOCKED' || statusVal === 'ERROR') {
            errorVal = matchedItem.failureReason
              ? maskSensitiveText(matchedItem.failureReason)
              : 'Test adımı başarısız oldu';
          }

          let durMs = matchedItem.durationMs;
          if (
            (durMs === undefined || durMs === null || durMs === 0) &&
            matchedItem.startedAt &&
            matchedItem.completedAt
          ) {
            const s = new Date(matchedItem.startedAt).getTime();
            const e = new Date(matchedItem.completedAt).getTime();
            if (!isNaN(s) && !isNaN(e) && e >= s) {
              durMs = e - s;
            }
          }
          const durationVal = durMs && durMs > 0 ? `${(durMs / 1000).toFixed(1)} sn` : '';

          let evidenceVal = '';
          if (matchedItem.failureScreenshot) {
            evidenceVal = path.basename(matchedItem.failureScreenshot);
          } else if (matchedItem.screenshotPath) {
            evidenceVal = path.basename(matchedItem.screenshotPath);
          } else if (videoRelativePath) {
            evidenceVal = path.basename(videoRelativePath);
          } else if (statusVal === 'PASS') {
            evidenceVal = 'Erişilebilirlik Snapshot';
          }

          let videoVal = '';
          if (matchedItem.videoTimestamp) {
            videoVal = matchedItem.videoTimestamp;
          } else if (t0 !== null && matchedItem.startedAt && matchedItem.completedAt) {
            const startSec = Math.max(0, Math.floor((new Date(matchedItem.startedAt).getTime() - t0) / 1000));
            const endSec = Math.max(startSec, Math.floor((new Date(matchedItem.completedAt).getTime() - t0) / 1000));
            const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
            videoVal = `${fmt(startSec)} - ${fmt(endSec)}`;
          } else if (t0 !== null && matchedItem.startedAt) {
            const startSec = Math.max(0, Math.floor((new Date(matchedItem.startedAt).getTime() - t0) / 1000));
            const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
            videoVal = fmt(startSec);
          }

          const colValues = [statusVal, errorVal, durationVal, evidenceVal, videoVal];
          colValues.forEach((val, idx) => {
            const cellRef = xlsx.utils.encode_cell({ r, c: startAppendCol + idx });
            sheet[cellRef] = { t: 's', v: val };
          });
        }
      }

      if (matchedAnyCase) {
        range.e.c = Math.max(range.e.c, startAppendCol + appendHeaders.length - 1);
        sheet['!ref'] = xlsx.utils.encode_range(range);
      }
    }
  }

  const outDir = path.dirname(outputWorkbookPath);
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  // Generate & Append "Koşum Özeti" (Execution Summary) Sheet (Part 6)
  try {
    let summaryData = options.runSummary || null;
    const summaryJsonPath = path.join(outDir, 'run_summary.json');
    if (!summaryData && fs.existsSync(summaryJsonPath)) {
      try {
        summaryData = JSON.parse(fs.readFileSync(summaryJsonPath, 'utf8'));
      } catch {}
    }

    const totalCasesCount = ledger.length;
    let passedCount = 0;
    let failedCount = 0;
    let blockedCount = 0;
    let notRunCount = 0;
    let notApplicableCount = 0;

    let appLinkPassCount = 0;
    let appLinkFailCount = 0;
    let appLinkBlockedCount = 0;
    let appLinkNaCount = 0;
    let appLinkNotRunCount = 0;

    let deepLinkPassCount = 0;
    let deepLinkFailCount = 0;
    let deepLinkBlockedCount = 0;
    let deepLinkNaCount = 0;
    let deepLinkNotRunCount = 0;

    let sumCaseDurationMs = 0;
    let earliestStart = null;
    let latestEnd = null;

    for (const item of ledger) {
      const st = item.overallStatus || item.overallResult || item.finalStatus || item.status || 'NOT_RUN';
      if (st === 'PASS' || st === 'DESTINATION_VERIFIED') passedCount++;
      else if (
        st === 'FAIL' ||
        st === 'ERROR' ||
        st === 'LOGIN_FAILED' ||
        st === 'BROWSER_FALLBACK' ||
        st === 'APP_CHOOSER_DISPLAYED' ||
        st === 'LINK_RESOLUTION_FAILED' ||
        st === 'WRONG_PACKAGE' ||
        st === 'WRONG_DESTINATION' ||
        st === 'ASSERTION_FAILED' ||
        st === 'TIMEOUT'
      ) {
        failedCount++;
      } else if (st === 'BLOCKED' || st === 'AUTH_PREREQUISITE_BLOCKED' || st === 'DEVICE_SETUP_BLOCKED') {
        blockedCount++;
      } else if (st === 'NOT_APPLICABLE' || st === 'SKIPPED_UNSUPPORTED') {
        notApplicableCount++;
      } else {
        notRunCount++;
      }

      // App Link sub-totals
      const aSt = item.appLinkStatus || 'NOT_APPLICABLE';
      if (aSt === 'PASS' || aSt === 'DESTINATION_VERIFIED') appLinkPassCount++;
      else if (aSt === 'NOT_APPLICABLE') appLinkNaCount++;
      else if (aSt === 'NOT_RUN' || aSt === 'PENDING') appLinkNotRunCount++;
      else if (aSt === 'BLOCKED') appLinkBlockedCount++;
      else appLinkFailCount++;

      // Deep Link sub-totals
      const dSt = item.deepLinkStatus || 'NOT_APPLICABLE';
      if (dSt === 'PASS' || dSt === 'DESTINATION_VERIFIED') deepLinkPassCount++;
      else if (dSt === 'NOT_APPLICABLE') deepLinkNaCount++;
      else if (dSt === 'NOT_RUN' || dSt === 'PENDING') deepLinkNotRunCount++;
      else if (dSt === 'BLOCKED') deepLinkBlockedCount++;
      else deepLinkFailCount++;

      if (item.durationMs && typeof item.durationMs === 'number') {
        sumCaseDurationMs += item.durationMs;
      }
      if (item.startedAt) {
        const tStart = new Date(item.startedAt).getTime();
        if (!isNaN(tStart) && (earliestStart === null || tStart < earliestStart)) {
          earliestStart = tStart;
        }
      }
      if (item.completedAt) {
        const tEnd = new Date(item.completedAt).getTime();
        if (!isNaN(tEnd) && (latestEnd === null || tEnd > latestEnd)) {
          latestEnd = tEnd;
        }
      }
    }

    let authoritativeDurationMs = summaryData?.durationMs || null;
    if (!authoritativeDurationMs) {
      if (earliestStart !== null && latestEnd !== null && latestEnd >= earliestStart) {
        authoritativeDurationMs = latestEnd - earliestStart;
      } else if (sumCaseDurationMs > 0) {
        authoritativeDurationMs = sumCaseDurationMs;
      } else {
        authoritativeDurationMs = 0;
      }
    }

    const fmtHms = (ms) => {
      if (!ms || ms <= 0) return '00:00:00';
      const totSec = Math.floor(ms / 1000);
      const h = Math.floor(totSec / 3600);
      const m = Math.floor((totSec % 3600) / 60);
      const s = totSec % 60;
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    };

    const fmtHumanDur = (ms) => {
      if (!ms || ms <= 0) return '0 sn';
      const totSec = Math.floor(ms / 1000);
      const m = Math.floor(totSec / 60);
      const s = totSec % 60;
      if (m === 0) return `${s} sn`;
      const h = Math.floor(m / 60);
      const remM = m % 60;
      if (h === 0) return `${m} dk ${s} sn`;
      return `${h} sa ${remM} dk ${s} sn`;
    };

    const executedCount = passedCount + failedCount + blockedCount;
    const passRate = executedCount > 0 ? ((passedCount / executedCount) * 100).toFixed(1) : '0.0';

    const fmtDateStr = (ts) => {
      if (!ts) return '—';
      try {
        const d = new Date(ts);
        return isNaN(d.getTime()) ? String(ts) : d.toLocaleString('tr-TR');
      } catch {
        return String(ts);
      }
    };

    const runIdStr = summaryData?.runId || path.basename(outDir) || 'RUN-UNKNOWN';
    const deviceModelStr =
      summaryData?.deviceModel ||
      options.deviceModel ||
      'Android Cihaz (ADB)';
    const androidVersionStr =
      summaryData?.androidVersion ||
      options.androidVersion ||
      'Android';
    const targetPackageStr =
      summaryData?.targetPackage ||
      options.targetPackage ||
      'com.example.demoshop';

    const overallStatus =
      summaryData?.status ||
      (failedCount > 0 ? 'FAILED' : blockedCount > 0 && passedCount === 0 ? 'BLOCKED' : 'COMPLETED');

    const summaryRows = [
      ['AI-Mobile-E2E — Test Koşum Özeti (Execution Summary)', '', ''],
      ['Rapor Oluşturma Zamanı', new Date().toLocaleString('tr-TR'), ''],
      ['', '', ''],
      ['Metrik / Parametre', 'Değer', 'Açıklama'],
      ['Koşum ID', runIdStr, 'Benzersiz test çalıştırma kimliği'],
      ['Cihaz Modeli ve Android Sürümü', `${deviceModelStr} (${androidVersionStr})`, 'Testin yürütüldüğü fiziksel Android cihaz'],
      ['Hedef Uygulama Paketi (Target Package)', targetPackageStr, 'Test edilen hedef Android uygulama paketi'],
      ['Genel Koşum Durumu', overallStatus, 'Yürütme sonucu (COMPLETED, FAILED, STOPPED, BLOCKED)'],
      ['Başlangıç Zamanı', fmtDateStr(summaryData?.startedAt || earliestStart), 'Test koşumunun fiili başlama anı'],
      ['Bitiş Zamanı', fmtDateStr(summaryData?.completedAt || latestEnd), 'Test koşumunun tamamlanma/durdurulma anı'],
      ['Toplam Koşum Süresi (HH:MM:SS)', fmtHms(authoritativeDurationMs), 'Saat, dakika, saniye cinsinden toplam süre'],
      ['Toplam Koşum Süresi (Metin)', fmtHumanDur(authoritativeDurationMs), 'Doğal dilde toplam geçen süre'],
      ['Toplam Süre (Milisaniye)', authoritativeDurationMs, 'Milisaniye cinsinden kesin süre'],
      ['Toplam Senaryo Sayısı', totalCasesCount, 'Plana dahil edilen tüm test senaryoları'],
      ['Başarılı (PASS)', passedCount, 'Beklenen sonucu başarıyla doğrulanan senaryolar'],
      ['Başarısız (FAIL)', failedCount, 'Hata alan veya doğrulaması geçmeyen senaryolar'],
      ['Engellenen (BLOCKED)', blockedCount, 'Oturum veya cihaz engeli nedeniyle çalıştırılamayanlar'],
      ['Koşulmayan (NOT_RUN)', notRunCount, 'Yürütülmeden bırakılan senaryolar'],
      ['Uygulanamaz (NOT_APPLICABLE)', notApplicableCount, 'Her iki bağlantısı da N/A olan satırlar'],
      ['App Link Başarılı (PASS)', appLinkPassCount, 'Doğrulanan kısa link (App Link) sayısı'],
      ['App Link Başarısız (FAIL)', appLinkFailCount, 'Başarısız olan kısa link (App Link) sayısı'],
      ['App Link Engellenen / Koşulmayan / N/A', `${appLinkBlockedCount} / ${appLinkNotRunCount} / ${appLinkNaCount}`, 'App Link diğer durum dağılımı'],
      ['Deep Link Başarılı (PASS)', deepLinkPassCount, 'Doğrulanan doğrudan URI (Deep Link) sayısı'],
      ['Deep Link Başarısız (FAIL)', deepLinkFailCount, 'Başarısız olan doğrudan URI (Deep Link) sayısı'],
      ['Deep Link Engellenen / Koşulmayan / N/A', `${deepLinkBlockedCount} / ${deepLinkNotRunCount} / ${deepLinkNaCount}`, 'Deep Link diğer durum dağılımı'],
      ['Başarı Oranı (% PASS Rate)', `%${passRate}`, 'Yürütülen senaryolar arasındaki başarı yüzdesi'],
      ['Orijinal Şablon Dosyası', path.basename(originalWorkbookPath), 'Kaynak Excel test planı'],
      ['Video Kaydı', videoRelativePath ? path.basename(videoRelativePath) : 'Yok', 'MP4 tam ekran oturum video kaydı'],
    ];

    const summarySheet = xlsx.utils.aoa_to_sheet(summaryRows);
    summarySheet['!cols'] = [
      { wch: 38 },
      { wch: 44 },
      { wch: 52 },
    ];

    const summarySheetName = 'Koşum Özeti';
    if (workbook.Sheets[summarySheetName]) {
      delete workbook.Sheets[summarySheetName];
      const existIdx = workbook.SheetNames.indexOf(summarySheetName);
      if (existIdx !== -1) workbook.SheetNames.splice(existIdx, 1);
    }
    workbook.SheetNames.unshift(summarySheetName);
    workbook.Sheets[summarySheetName] = summarySheet;

    const runSummaryObj = {
      runId: runIdStr,
      deviceModel: deviceModelStr,
      androidVersion: androidVersionStr,
      targetPackage: targetPackageStr,
      status: overallStatus,
      startedAt: summaryData?.startedAt || (earliestStart ? new Date(earliestStart).toISOString() : new Date().toISOString()),
      completedAt: summaryData?.completedAt || (latestEnd ? new Date(latestEnd).toISOString() : new Date().toISOString()),
      durationMs: authoritativeDurationMs,
      durationFormatted: fmtHumanDur(authoritativeDurationMs),
      durationHms: fmtHms(authoritativeDurationMs),
      totalCases: totalCasesCount,
      passedCases: passedCount,
      failedCases: failedCount,
      blockedCases: blockedCount,
      notRunCases: notRunCount,
      notApplicableCases: notApplicableCount,
      skippedCases: notRunCount + notApplicableCount,
      appLinkStats: {
        passed: appLinkPassCount,
        failed: appLinkFailCount,
        blocked: appLinkBlockedCount,
        notRun: appLinkNotRunCount,
        notApplicable: appLinkNaCount,
      },
      deepLinkStats: {
        passed: deepLinkPassCount,
        failed: deepLinkFailCount,
        blocked: deepLinkBlockedCount,
        notRun: deepLinkNotRunCount,
        notApplicable: deepLinkNaCount,
      },
      passRate,
      workbookName: path.basename(originalWorkbookPath),
      videoFile: videoRelativePath ? path.basename(videoRelativePath) : null,
    };
    fs.writeFileSync(summaryJsonPath, JSON.stringify(runSummaryObj, null, 2), 'utf8');
  } catch (summaryErr) {
    console.warn('[EXPORT_EXCEL_WARN] Koşum Özeti sayfası eklenirken hata oluştu:', summaryErr?.message || summaryErr);
  }

  fs.writeFileSync(outputWorkbookPath, xlsx.write(workbook));
  return outputWorkbookPath;
}

/**
 * Masks MSISDNs, passwords, and sensitive OTP tokens from test results output.
 */
function maskSensitiveText(text) {
  if (!text) return '';
  return String(text)
    .replace(/\b(?:90|0)?(5\d{2})[\s-]?(\d{3})[\s-]?(\d{2})[\s-]?(\d{2})\b/g, '$1****$4')
    .replace(/(password|target\s*data\s*password|sifre|şifre|pin|otp|onay\s*kodu)\s*[:=]\s*[^\s,;)]+/gi, '$1=******');
}

// CLI usage support:
// node export_excel_results.mjs --original <path> --output <path> --ledger <jsonPath> --video <videoPath>
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const args = process.argv.slice(2);
  let orig = '';
  let out = '';
  let ledgerPath = '';
  let videoPath = '';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--original') orig = args[++i];
    else if (args[i] === '--output') out = args[++i];
    else if (args[i] === '--ledger') ledgerPath = args[++i];
    else if (args[i] === '--video') videoPath = args[++i];
  }

  if (!orig && !out && args.length >= 2 && !args[0].startsWith('-')) {
    orig = args[0];
    out = args[1];
    ledgerPath = args[2] || '';
    videoPath = args[3] || '';
  }

  if (orig && out) {
    let ledger = [];
    if (ledgerPath && fs.existsSync(ledgerPath)) {
      try {
        ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
      } catch {}
    }
    const res = exportResultsExcel({
      originalWorkbookPath: orig,
      outputWorkbookPath: out,
      ledger,
      videoRelativePath: videoPath,
    });
    console.log(JSON.stringify({ success: true, file: res }));
  }
}

export { exportResultsExcel as exportExcelResults };
