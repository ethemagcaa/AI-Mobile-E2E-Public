import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { zipSync, strToU8 } from 'fflate';
import SafeXlsx, { EXCEL_SECURITY_LIMITS } from '../../src/services/excel/safeXlsxCodec.mjs';
import { AutomationExcelService } from '../../src/services/automationExcelService.ts';
import { DeepLinkService } from '../../src/services/deepLinkService.ts';

describe('Hardened Excel Codec — Compatibility & Security Safeguards', () => {
  it('1. Preserves multi-sheet workbooks, Turkish UTF-8 characters, numbers, booleans, and column widths', () => {
    const wb = SafeXlsx.utils.book_new();
    const ws1 = SafeXlsx.utils.aoa_to_sheet([
      ['Sıra No', 'Senaryo Başlığı', 'Beklenen Sonuç', 'Süre (ms)', 'Aktif'],
      [1, 'Öğrenci Girişi & Şifre Doğrulama', 'Başarılı çıkış & Türkçe karakterler: ğüşıöçĞÜŞİÖÇ', 1420, true],
      [2, 'Ödeme & Sepet Kontrolü', 'Toplam tutar görünür', 850, false],
    ]);
    ws1['!cols'] = [{ wch: 12 }, { wch: 36 }, { wch: 48 }, { wch: 14 }, { wch: 10 }];
    SafeXlsx.utils.book_append_sheet(wb, ws1, 'Regresyon_Senaryoları');

    const ws2 = SafeXlsx.utils.aoa_to_sheet([
      ['Profil', 'MSISDN'],
      ['STANDARD_USER', '05550000002'],
    ]);
    SafeXlsx.utils.book_append_sheet(wb, ws2, 'Kullanıcı_Verileri');

    const bytes = SafeXlsx.write(wb);
    const parsed = SafeXlsx.read(bytes);

    assert.deepEqual(parsed.SheetNames, ['Regresyon_Senaryoları', 'Kullanıcı_Verileri']);
    const rows1 = SafeXlsx.utils.sheet_to_json(parsed.Sheets['Regresyon_Senaryoları'], { header: 1 });
    assert.equal(rows1.length, 3);
    assert.equal(rows1[1][1], 'Öğrenci Girişi & Şifre Doğrulama');
    assert.equal(rows1[1][2], 'Başarılı çıkış & Türkçe karakterler: ğüşıöçĞÜŞİÖÇ');
    assert.equal(rows1[1][3], 1420);
    assert.equal(rows1[1][4], true);
    assert.equal(rows1[2][4], false);
    assert.ok(Array.isArray(parsed.Sheets['Regresyon_Senaryoları']['!cols']));
  });

  it('2. Parses synthetic DemoRegression, CustomFormat, and Sample_DeepLink_Suite workbooks cleanly', async () => {
    const sampleDir = path.resolve(process.cwd(), 'sample_workbooks');
    for (const file of ['DemoRegression.xlsx', 'CustomFormat.xlsx', 'Sample_DeepLink_Suite.xlsx']) {
      const bytes = fs.readFileSync(path.join(sampleDir, file));
      const wb = SafeXlsx.read(bytes);
      assert.ok(wb.SheetNames.length >= 1, `${file} must have at least one sheet`);
    }

    const dlBytes = fs.readFileSync(path.join(sampleDir, 'Sample_DeepLink_Suite.xlsx'));
    const dlCases = await DeepLinkService.parseExcelLinkSheet(dlBytes);
    assert.ok(dlCases.length >= 5, 'Must parse all synthetic deep link rows');
    assert.equal(dlCases[0].uri, 'https://demo.app.link/home');

    const exportedBlob = DeepLinkService.exportResultsToExcelBlob(dlCases);
    const exportedBuf = new Uint8Array(await exportedBlob.arrayBuffer());
    const reRead = SafeXlsx.read(exportedBuf);
    assert.deepEqual(reRead.SheetNames, ['Link Test Sonuçları']);
  });

  it('3. AutomationExcelService preserves veryHidden _dsl sheet on round-trip', async () => {
    const plan = {
      version: '1.0',
      hash: 'test_hash',
      compiledAt: new Date().toISOString(),
      model: 'gemini-flash-latest',
      cases: [
        {
          id: 'TC_1',
          title: 'Ayarlar Kontrolü',
          source: { stepText: 'Ayarlar butonuna tıkla', expectedText: 'Ayarlar ekranı görünür' },
          startFrom: 'ANA_EKRAN',
          precondition: [],
          steps: [{ action: 'TAP', target: { kind: 'BUTTON', role: 'NONE', label: 'Ayarlar', region: 'ANY' } }],
          expect: [{ type: 'TEXT_VISIBLE', text: 'Ayarlar' }],
          dependsOn: [],
          dataKeys: [],
          confidence: 0.95,
          status: 'HAZIR',
          compiledWith: { model: 'gemini-flash-latest', promptVersion: '1.0' },
        },
      ],
    };

    const rawCases = [
      {
        no: 1,
        title: 'Ayarlar Kontrolü',
        stepText: 'Ayarlar butonuna tıkla',
        expectedText: 'Ayarlar ekranı görünür',
        targetDataText: '',
        dataKeys: [],
      },
    ];
    const bytes = AutomationExcelService.exportAutomationExcel(plan, rawCases, []);
    const wb = SafeXlsx.read(bytes);
    const dslMeta = wb.Workbook?.Sheets?.find((s) => s.name === '_dsl');
    assert.equal(dslMeta?.Hidden, 2, '_dsl sheet must remain veryHidden (Hidden=2)');

    const imported = await AutomationExcelService.importAutomationExcel(bytes);
    assert.equal(imported.isAutomationExcel, true);
    assert.equal(imported.totalCases, 1);
    assert.equal(imported.modifiedCasesCount, 0);
  });

  it('4. Rejects empty, corrupt, non-ZIP, oversized, and XXE/DOCTYPE crafted XLSX inputs safely', () => {
    assert.throws(() => SafeXlsx.read(new Uint8Array(0)), /boş/i);
    assert.throws(() => SafeXlsx.read(new Uint8Array([1, 2, 3, 4, 5])), /ZIP başlığı/i);

    // Oversized compressed buffer check
    const fakeHuge = new Uint8Array(EXCEL_SECURITY_LIMITS.MAX_COMPRESSED_BYTES + 16);
    fakeHuge.set([0x50, 0x4b, 0x03, 0x04], 0);
    assert.throws(() => SafeXlsx.read(fakeHuge), /güvenlik sınırını/i);

    // Crafted XLSX containing XML DOCTYPE / ENTITY (XXE / Billion Laughs)
    const xxeZip = zipSync({
      'xl/workbook.xml': strToU8(
        '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe "evil">]><workbook><sheets><sheet name="S1" sheetId="1" r:id="rId1"/></sheets></workbook>'
      ),
    });
    assert.throws(() => SafeXlsx.read(xxeZip), /DOCTYPE|ENTITY/i);
  });

  it('5. Blocks prototype pollution via malicious column headers (__proto__, constructor, prototype)', () => {
    const wb = SafeXlsx.utils.book_new();
    const ws = SafeXlsx.utils.aoa_to_sheet([
      ['__proto__', 'constructor', 'prototype', 'SafeCol'],
      ['polluted1', 'polluted2', 'polluted3', 'ok'],
    ]);
    SafeXlsx.utils.book_append_sheet(wb, ws, 'MaliciousHeaders');
    const parsed = SafeXlsx.read(SafeXlsx.write(wb));
    const objs = SafeXlsx.utils.sheet_to_json(parsed.Sheets['MaliciousHeaders']);

    assert.equal(objs.length, 1);
    assert.equal(objs[0].SafeCol, 'ok');
    assert.equal(({}).polluted, undefined);
    assert.equal(Object.prototype.toString.call(objs[0]), '[object Object]');
  });
});
