import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

// Import canonical engine modules
import { XmlHierarchyParser } from '../src/engine/resolver/xmlParser.ts';
import { ScreenSnapshotObserver } from '../src/engine/resolver/screenSnapshot.ts';
import { TargetResolver } from '../src/engine/resolver/resolver.ts';
import { verifyExpectItemPure } from '../src/engine/verifier/expectationVerifier.ts';

const args = process.argv.slice(2);
const isRecordMode = args.includes('--record');
const filterArg = args.find((a) => !a.startsWith('--'));

function cleanHash(h) {
  if (!h) return '';
  return String(h).replace(/^#/, '').trim().toLowerCase();
}

function findFixtureFolders(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const xmlPath = path.join(fullPath, 'snapshot.xml');
      const metaPath = path.join(fullPath, 'meta.json');
      if (fs.existsSync(xmlPath) && fs.existsSync(metaPath)) {
        results.push(fullPath);
      } else {
        results.push(...findFixtureFolders(fullPath));
      }
    }
  }
  return results;
}

async function runHarness() {
  console.log('================================================================================');
  console.log('           AI MOBILE TEST STUDIO - REPLAY HARNESS VERIFICATION');
  console.log('================================================================================');
  if (isRecordMode) {
    console.log('Mode: --record (Recording AI multimodal calls to ai-recording.json)\n');
  } else {
    console.log('Mode: REPLAY / DETERMINISTIC (No live AI calls without --record)\n');
  }

  const realFixturesDir = path.join(rootDir, 'tests/fixtures/real');
  const fixtureFolders = findFixtureFolders(realFixturesDir);

  if (fixtureFolders.length === 0) {
    console.log('tests/fixtures/real/ klasöründe test edilecek fixture bulunamadı.');
    return;
  }

  const results = [];
  let totalFixtures = 0;
  let totalTargets = 0;
  let passedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let unlabeledCount = 0;

  for (const folder of fixtureFolders) {
    const relFolder = path.relative(rootDir, folder).replace(/\\/g, '/');
    if (filterArg && !relFolder.toLowerCase().includes(filterArg.toLowerCase())) {
      continue;
    }

    totalFixtures++;

    const xmlPath = path.join(folder, 'snapshot.xml');
    const metaPath = path.join(folder, 'meta.json');
    const expectedPath = path.join(folder, 'expected.json');
    const aiRecordingPath = path.join(folder, 'ai-recording.json');

    const rawXml = fs.readFileSync(xmlPath, 'utf8');
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));

    let expected = { targets: [] };
    if (fs.existsSync(expectedPath)) {
      try {
        expected = JSON.parse(fs.readFileSync(expectedPath, 'utf8'));
      } catch (err) {
        console.warn(`[WARN] ${relFolder}: expected.json geçersiz JSON.`);
      }
    }

    // 1. Hash Validation
    const actualHash = cleanHash(XmlHierarchyParser.computeHash(rawXml));
    const metaHash = cleanHash(meta.xmlHash);

    if (actualHash !== metaHash) {
      results.push({
        fixture: relFolder,
        targetName: '-',
        type: 'ERROR',
        score: '-',
        expected: '-',
        status: 'HASH_MISMATCH',
        details: `snapshot.xml hash (${actualHash}) != meta.json xmlHash (${metaHash})`,
      });
      failedCount++;
      continue;
    }

    const targets = Array.isArray(expected.targets) ? expected.targets : [];

    if (targets.length === 0) {
      results.push({
        fixture: relFolder,
        targetName: '-',
        type: '-',
        score: '-',
        expected: 'Empty (0 targets)',
        status: 'UNLABELED',
        details: 'Fixture kaydedilmiş fakat henüz etiketlenmemiş (expected.json boş)',
      });
      unlabeledCount++;
      continue;
    }

    // 2. Observe ScreenSnapshot (BİREBİR CANLI YOL)
    const snapshot = ScreenSnapshotObserver.observeFromXml(
      rawXml,
      meta.screenWidth || 1080,
      meta.screenHeight || 2400
    );

    // Load AI Recordings if available
    let recordings = [];
    if (fs.existsSync(aiRecordingPath)) {
      try {
        const doc = JSON.parse(fs.readFileSync(aiRecordingPath, 'utf8'));
        recordings = doc.recordings || [];
      } catch (err) {
        console.warn(`[WARN] ${relFolder}: ai-recording.json okunamadı.`);
      }
    }

    const resolveOptions = {
      skipAi: !isRecordMode && recordings.length === 0,
    };

    // 3. Test Each Target
    for (const item of targets) {
      totalTargets++;
      const targetName = item.name || 'unnamed_target';
      const targetDsl = item.target;
      const expectedOutcome = item.expected || { found: true };

      try {
        const res = await TargetResolver.resolve(targetDsl, snapshot, resolveOptions);

        if (expectedOutcome.found === true) {
          if (!res.found) {
            if (res.decision.usedAi && !recordings.length && !isRecordMode) {
              results.push({
                fixture: relFolder,
                targetName,
                type: res.resolutionType || 'AI',
                score: '0 pts',
                expected: `Found inside [${expectedOutcome.bounds?.join(',')}]`,
                status: 'SKIPPED_NEEDS_AI',
                details: 'AI çağrısı gerekiyor fakat kayıt yok (--record ile kaydedilebilir).',
              });
              skippedCount++;
            } else {
              results.push({
                fixture: relFolder,
                targetName,
                type: res.resolutionType || 'NONE',
                score: '0 pts',
                expected: `Found inside [${expectedOutcome.bounds?.join(',')}]`,
                status: 'FAIL',
                details: `Hedef bulunamadı (NOT_FOUND): ${res.decision.reason}`,
              });
              failedCount++;
            }
          } else {
            // Target was found: check if center falls within expected bounds
            const cx = res.tapCoordinates?.[0] ?? res.element?.centerX ?? (res.visualBox ? Math.round((res.visualBox[0] + res.visualBox[2]) / 2) : 0);
            const cy = res.tapCoordinates?.[1] ?? res.element?.centerY ?? (res.visualBox ? Math.round((res.visualBox[1] + res.visualBox[3]) / 2) : 0);

            const [ex1, ey1, ex2, ey2] = expectedOutcome.bounds || [0, 0, 9999, 9999];
            const isInside = cx >= ex1 && cx <= ex2 && cy >= ey1 && cy <= ey2;

            const scoreStr = res.decision.winnerScore ? `${res.decision.winnerScore} pts` : `${Math.round(res.confidence * 100)}%`;

            if (isInside) {
              results.push({
                fixture: relFolder,
                targetName,
                type: res.resolutionType || 'NATIVE',
                score: scoreStr,
                expected: `(${cx},${cy}) in [${ex1},${ey1},${ex2},${ey2}]`,
                status: 'PASS',
                details: res.decision.reason,
              });
              passedCount++;
            } else {
              results.push({
                fixture: relFolder,
                targetName,
                type: res.resolutionType || 'NATIVE',
                score: scoreStr,
                expected: `[${ex1},${ey1},${ex2},${ey2}]`,
                status: 'FAIL',
                details: `Koordinat uyuşmazlığı: bulunan (${cx},${cy}) beklenen kutu dışında`,
              });
              failedCount++;
            }
          }
        } else {
          // Expected found: false
          if (!res.found) {
            results.push({
              fixture: relFolder,
              targetName,
              type: res.resolutionType || 'NONE',
              score: '0 pts',
              expected: 'NOT_FOUND',
              status: 'PASS',
              details: 'Beklendiği gibi bulunamadı.',
            });
            passedCount++;
          } else {
            results.push({
              fixture: relFolder,
              targetName,
              type: res.resolutionType || 'NATIVE',
              score: `${res.decision.winnerScore || 0} pts`,
              expected: 'NOT_FOUND',
              status: 'FAIL',
              details: `Bulunmaması gerekirken '${res.element?.id}' elemanı seçildi`,
            });
            failedCount++;
          }
        }
      } catch (err) {
        results.push({
          fixture: relFolder,
          targetName,
          type: 'ERROR',
          score: '-',
          expected: '-',
          status: 'FAIL',
          details: `Çözümleme hatası: ${err.message || err}`,
        });
        failedCount++;
      }
    }

    // 4. Test Verification Items (if present)
    const verifications = Array.isArray(expected.verifications) ? expected.verifications : [];
    for (const vItem of verifications) {
      totalTargets++;
      const vName = vItem.name || vItem.expect?.type || 'verify_item';
      const expectDsl = vItem.expect;
      const expectedPass = vItem.expectedResult !== 'FAIL' && vItem.expectedResult !== false;

      let beforeSnap = undefined;
      if (vItem.beforeFixture) {
        const beforeDir = path.resolve(folder, vItem.beforeFixture);
        if (fs.existsSync(beforeDir)) {
          const bXml = fs.readFileSync(path.join(beforeDir, 'snapshot.xml'), 'utf8');
          const bMeta = fs.existsSync(path.join(beforeDir, 'meta.json'))
            ? JSON.parse(fs.readFileSync(path.join(beforeDir, 'meta.json'), 'utf8'))
            : meta;
          beforeSnap = ScreenSnapshotObserver.observeFromXml(bXml, bMeta.screenWidth || 1080, bMeta.screenHeight || 2400);
        }
      } else if (vItem.sameScreenBefore) {
        beforeSnap = snapshot;
      }

      try {
        const vRes = await verifyExpectItemPure(expectDsl, snapshot, {
          beforeSnapshot: beforeSnap,
          tappedBounds: vItem.tappedBounds,
          tappedText: vItem.tappedText,
        });

        if (vRes.pass === expectedPass) {
          results.push({
            fixture: relFolder,
            targetName: `[VERIFY] ${vName}`,
            type: expectDsl.type,
            score: '-',
            expected: expectedPass ? 'PASS' : 'FAIL',
            status: 'PASS',
            details: vRes.reason,
          });
          passedCount++;
        } else {
          results.push({
            fixture: relFolder,
            targetName: `[VERIFY] ${vName}`,
            type: expectDsl.type,
            score: '-',
            expected: expectedPass ? 'PASS' : 'FAIL',
            status: 'FAIL',
            details: `Beklenen (${expectedPass ? 'PASS' : 'FAIL'}) ile fiili (${vRes.pass ? 'PASS' : 'FAIL'}) uyuşmadı: ${vRes.reason}`,
          });
          failedCount++;
        }
      } catch (err) {
        results.push({
          fixture: relFolder,
          targetName: `[VERIFY] ${vName}`,
          type: expectDsl.type,
          score: '-',
          expected: expectedPass ? 'PASS' : 'FAIL',
          status: 'FAIL',
          details: `Doğrulama hatası: ${err.message || err}`,
        });
        failedCount++;
      }
    }
  }

  // Print Formatted ASCII Table
  console.log('+----------------------------------------------------+----------------------+-----------+----------+-----------------------+-------------------+');
  console.log('| Fixture                                            | Target Name          | Type      | Score    | Expected              | Status            |');
  console.log('+----------------------------------------------------+----------------------+-----------+----------+-----------------------+-------------------+');

  for (const r of results) {
    const fix = r.fixture.length > 50 ? '...' + r.fixture.substring(r.fixture.length - 47) : r.fixture.padEnd(50);
    const tgt = r.targetName.length > 20 ? r.targetName.substring(0, 17) + '...' : r.targetName.padEnd(20);
    const typ = (r.type || '-').padEnd(9);
    const scr = (r.score || '-').padEnd(8);
    const exp = (r.expected || '-').length > 21 ? (r.expected || '-').substring(0, 18) + '...' : (r.expected || '-').padEnd(21);
    
    let stColor = r.status;
    if (r.status === 'PASS') stColor = '\x1b[32mPASS\x1b[0m               ';
    else if (r.status === 'FAIL') stColor = '\x1b[31mFAIL\x1b[0m               ';
    else if (r.status === 'UNLABELED') stColor = '\x1b[33mUNLABELED\x1b[0m          ';
    else if (r.status === 'SKIPPED_NEEDS_AI') stColor = '\x1b[36mSKIPPED_NEEDS_AI\x1b[0m   ';
    else stColor = r.status.padEnd(17);

    console.log(`| ${fix} | ${tgt} | ${typ} | ${scr} | ${exp} | ${stColor} |`);
    if (r.status === 'FAIL') {
      console.log(`|   -> HATA: ${r.details}`);
    }
  }
  console.log('+----------------------------------------------------+----------------------+-----------+----------+-----------------------+-------------------+');

  console.log('\nHARNESS ÖZETİ:');
  console.log(`- Toplam Fixture      : ${totalFixtures}`);
  console.log(`- Toplam Hedef Testi  : ${totalTargets}`);
  console.log(`- Başarılı (PASS)     : \x1b[32m${passedCount}\x1b[0m`);
  console.log(`- Başarısız (FAIL)    : ${failedCount > 0 ? '\x1b[31m' + failedCount + '\x1b[0m' : '0'}`);
  console.log(`- Atlanan (Needs AI)  : ${skippedCount}`);
  console.log(`- Etiketsiz Fixture   : ${unlabeledCount}`);
  console.log('================================================================================\n');

  if (failedCount > 0) {
    console.error(`✗ HARNESS BAŞARISIZ: ${failedCount} test başarısız oldu.`);
    process.exit(1);
  } else {
    console.log('✓ HARNESS BAŞARILI: Tüm hedefler doğrulandı.');
    process.exit(0);
  }
}

runHarness().catch((err) => {
  console.error('Harness çalıştırılırken beklenmeyen hata:', err);
  process.exit(1);
});
