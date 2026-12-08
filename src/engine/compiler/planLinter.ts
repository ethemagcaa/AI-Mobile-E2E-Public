import { CompiledCase, Step, Expect, Target } from '../dsl/types';
import { AutomationNarrator } from './automationNarrator';

export function trNormalize(text: string): string {
  if (!text) return '';
  return text
    .toLowerCase()
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Checks if a search phrase appears inside text with whole-word boundaries.
 */
export function containsWordBoundary(text: string, phrase: string): boolean {
  const normText = ` ${trNormalize(text)} `;
  const normPhrase = trNormalize(phrase);
  if (!normPhrase) return false;
  return normText.includes(` ${normPhrase} `);
}

export interface LintViolation {
  rule: 'L1' | 'L2' | 'L3' | 'L4' | 'L5' | 'L6' | 'L7';
  message: string;
}

export interface LintResult {
  valid: boolean;
  violations: LintViolation[];
  lintTag: string; // 'OK' or 'GEÇERSİZ(L1)', 'GEÇERSİZ(L1, L2)'
  appliedFixes: string[];
  caseData: CompiledCase;
}

export interface DataMatchingSummary {
  matchedKeys: Set<string>;
  unmatchedKeys: Set<string>;
}

export class PlanLinter {
  /**
   * Runs the full deterministic Plan Lint on a single CompiledCase.
   * Auto-fixes non-destructive issues when possible, and records violations.
   */
  public static lintCase(
    compiledCase: CompiledCase,
    rawInfo: {
      stepText: string;
      expectedText: string;
      targetDataText?: string;
      dataKeys?: string[];
      isFirstCase?: boolean;
    },
    dataSummary?: DataMatchingSummary
  ): LintResult {
    const violations: LintViolation[] = [];
    const appliedFixes: string[] = [];
    const notesList: string[] = compiledCase.notes ? compiledCase.notes.split('; ').map((s) => s.trim()).filter(Boolean) : [];

    const rawStepText = rawInfo.stepText || compiledCase.source.stepText || '';
    const rawExpText = rawInfo.expectedText || compiledCase.source.expectedText || '';
    const normStep = trNormalize(rawStepText);
    const normExp = trNormalize(rawExpText);
    const combinedNorm = `${normStep} ${normExp}`;

    const availableDataKeys = rawInfo.dataKeys && rawInfo.dataKeys.length > 0
      ? rawInfo.dataKeys
      : (compiledCase.dataKeys || []);

    const updatedSteps: Step[] = [];

    // -------------------------------------------------------------------------
    // L1 & L2 & L3: Steps & Target Checks (Evaluated on ALL cases)
    // -------------------------------------------------------------------------
    const rawTargetData = (rawInfo.targetDataText || compiledCase.targetDataText || '').trim();
    const cleanTargetData = (rawTargetData === '—' || rawTargetData === '-') ? '' : rawTargetData;
    let targetDataBareValue = '';
    let targetDataKey = '';

    if (cleanTargetData) {
      if (cleanTargetData.includes('=')) {
        const parts = cleanTargetData.split('=');
        targetDataKey = parts[0].trim();
        targetDataBareValue = parts.slice(1).join('=').trim();
      } else if (/^[A-Z_][A-Z0-9_]*$/.test(cleanTargetData) && isNaN(Number(cleanTargetData))) {
        targetDataKey = cleanTargetData;
      } else {
        targetDataBareValue = cleanTargetData;
      }
    }

    const demandsTargetData =
      normStep.includes('target data') ||
      normStep.includes('target_data') ||
      normStep.includes('test verisi') ||
      normStep.includes('test verileri') ||
      normStep.includes('test datasi') ||
      normStep.includes('kolonundaki');

    for (let sIdx = 0; sIdx < compiledCase.steps.length; sIdx++) {
      let step = { ...compiledCase.steps[sIdx] };

      if (step.op === 'TYPE') {
        const val = step.value;
        const normVal = trNormalize(val);

        const isKeyFormat = /^\{\{[A-Za-z0-9_]+\}\}$/.test(val.trim());
        const extractedKey = isKeyFormat ? val.trim().slice(2, -2) : '';

        const keyIsInRowData = isKeyFormat && (availableDataKeys.includes(extractedKey) || extractedKey === targetDataKey);

        // Check if value is bound to the same row's Target Data cell
        const isBoundToRowTargetData = Boolean(
          targetDataBareValue && (val === targetDataBareValue || normVal === trNormalize(targetDataBareValue))
        );

        // Check if value is a verbatim literal in source stepText
        const isVerbatimLiteral =
          normVal.length > 0 &&
          containsWordBoundary(rawStepText, val) &&
          !normVal.includes('test verileri') &&
          !normVal.includes('test verisi') &&
          !normVal.includes('target data') &&
          !normVal.includes('gsm numarasi') &&
          !normVal.includes('tckn');

        let l1Valid = keyIsInRowData || isBoundToRowTargetData || isVerbatimLiteral;

        // Auto-fix / deterministic direct binding:
        // When row's Target Data cell is populated with bare value, bind it directly (never allow invented placeholder keys)
        if (targetDataBareValue) {
          if (step.value !== targetDataBareValue) {
            const oldVal = step.value;
            step.value = targetDataBareValue;
            appliedFixes.push(`L1_TARGET_DATA_BOUND: "${oldVal}" -> "${targetDataBareValue}"`);
            notesList.push(`L1_TARGET_DATA_BOUND: "${targetDataBareValue}"`);
          }
          l1Valid = true;
        } else if (!l1Valid || demandsTargetData) {
          if (targetDataKey) {
            const oldVal = step.value;
            step.value = `{{${targetDataKey}}}`;
            appliedFixes.push(`L1_TARGET_DATA_BOUND: "${oldVal}" -> "{{${targetDataKey}}}"`);
            notesList.push(`L1_TARGET_DATA_BOUND: "{{${targetDataKey}}}"`);
            l1Valid = true;
          } else if (availableDataKeys.length === 1) {
            const singleKey = availableDataKeys[0];
            const oldVal = step.value;
            step.value = `{{${singleKey}}}`;
            appliedFixes.push(`L1_AUTO_CORRECT: "${oldVal}" -> "{{${singleKey}}}"`);
            notesList.push(`L1_AUTO_CORRECT: "${oldVal}" -> "{{${singleKey}}}"`);
            l1Valid = true;
          } else if (availableDataKeys.length > 1) {
            // Contextual matching by target label / kind / context
            const targetLabelNorm = trNormalize(step.target.label || '');
            let matchedKey = '';

            if (targetLabelNorm.includes('tckn') || targetLabelNorm.includes('tc kimlik') || normVal.includes('tckn')) {
              matchedKey = availableDataKeys.find((k) => k.toUpperCase().includes('TCKN')) || '';
            } else if (targetLabelNorm.includes('gsm') || targetLabelNorm.includes('telefon') || targetLabelNorm.includes('numara') || targetLabelNorm.includes('msisdn') || normVal.includes('gsm') || normVal.includes('msisdn')) {
              matchedKey = availableDataKeys.find((k) => k.toUpperCase().includes('MSISDN') || k.toUpperCase().includes('GSM')) || '';
            } else if (targetLabelNorm.includes('ad') || targetLabelNorm.includes('isim') || targetLabelNorm.includes('name') || normVal.includes('ad') || normVal.includes('name')) {
              matchedKey = availableDataKeys.find((k) => k.toUpperCase().includes('NAME') || k.toUpperCase().includes('AD')) || '';
            } else if (targetLabelNorm.includes('soyad') || targetLabelNorm.includes('surname') || normVal.includes('soyad') || normVal.includes('surname')) {
              matchedKey = availableDataKeys.find((k) => k.toUpperCase().includes('SURNAME') || k.toUpperCase().includes('SOYAD')) || '';
            }

            if (!matchedKey && availableDataKeys.length > 0) {
              // Context fallback by step text
              if (normVal.includes('kapali') || normStep.includes('kapali')) {
                matchedKey = availableDataKeys.find((k) => k.toUpperCase().includes('CLOSED')) || availableDataKeys[0];
              } else if (normVal.includes('acik') || normStep.includes('acik')) {
                matchedKey = availableDataKeys.find((k) => k.toUpperCase().includes('OPEN')) || availableDataKeys[0];
              } else {
                matchedKey = availableDataKeys[0];
              }
            }

            if (matchedKey) {
              const oldVal = step.value;
              step.value = `{{${matchedKey}}}`;
              appliedFixes.push(`L1_AUTO_CORRECT: "${oldVal}" -> "{{${matchedKey}}}"`);
              notesList.push(`L1_AUTO_CORRECT: "${oldVal}" -> "{{${matchedKey}}}"`);
              l1Valid = true;
            }
          }
        }

        if (!l1Valid) {
          violations.push({
            rule: 'L1',
            message: `TYPE değeri "${val}" kaynak metinde literal olarak yok ve satırın test verisiyle ([${availableDataKeys.join(', ')}], TargetData: "${cleanTargetData}") eşleşmiyor.`,
          });
        }
      }

      // -----------------------------------------------------------------------
      // L2: Etiket ve Container Denetimi (Word boundary, longer phrase & slash prohibition)
      // -----------------------------------------------------------------------
      if (step.op === 'TAP' || step.op === 'TYPE') {
        const target: Target = { ...step.target };

        // 1. Container Slash Prohibition & Auto-Fix
        if (target.container) {
          if (target.container.includes('/')) {
            const parts = target.container.split('/').map((p) => p.trim());
            const validPart = parts.find((p) => trNormalize(rawStepText).includes(trNormalize(p))) || parts[0];
            appliedFixes.push(`L2_AUTO_FIX_CONTAINER: "${target.container}" -> "${validPart}"`);
            notesList.push(`L2_AUTO_FIX_CONTAINER: "${target.container}" -> "${validPart}"`);
            target.container = validPart;
          }

          const normCont = trNormalize(target.container);
          if (normCont && !containsWordBoundary(rawStepText, target.container)) {
            violations.push({
              rule: 'L2',
              message: `target.container "${target.container}" kaynak metin içinde tam kelime sınırlarıyla bulunamadı.`,
            });
          }
        }

        // Auto-fix if target label is identical to container
        if (target.label && target.container && trNormalize(target.label) === trNormalize(target.container)) {
          const actionMatch = rawStepText.match(/(?:seçeneklerinden|arasından|üzerinden)\s+([^,.\n]+?)\s+(?:seçeneğini|butonunu|kartını|öğesini|linkini|alanını)/i);
          if (actionMatch && actionMatch[1]) {
            const candidateLabel = actionMatch[1].trim();
            appliedFixes.push(`L2_AUTO_FIX_LABEL: "${target.label}" -> "${candidateLabel}"`);
            notesList.push(`L2_AUTO_FIX_LABEL: "${target.label}" -> "${candidateLabel}"`);
            target.label = candidateLabel;
          }
        }

        // Auto-fix generic label like "ilgili" or "herhangi bir"
        if (target.label && (trNormalize(target.label) === 'ilgili' || trNormalize(target.label) === 'herhangi bir')) {
          const optMatch = rawStepText.match(/(?:seçeneklerinden|arasından)\s+([^,.\n]+?)\s+(?:seçeneğini|seç)/i);
          const relatedMatch = rawStepText.match(/ilgili\s+([A-ZÇĞİÖŞÜa-zçğıöşü]+(?:\s+[A-ZÇĞİÖŞÜa-zçğıöşü]+)?)/i);
          if (optMatch && optMatch[1]) {
            target.label = optMatch[1].trim();
          } else if (relatedMatch && relatedMatch[1]) {
            target.label = relatedMatch[1].trim();
          } else {
            const wordMatch = rawStepText.match(/([A-ZÇĞİÖŞÜa-zçğıöşü]+\s+seçenekleri(?:nden)?)/i);
            if (wordMatch && wordMatch[1]) {
              target.label = wordMatch[1].replace(/nden$/i, '').trim();
            }
          }
        }

        // 2. Target Label Word Boundary & Truncation Check
        if (target.label && target.kind !== 'ICON') {
          const normLabel = trNormalize(target.label);
          if (normLabel && !containsWordBoundary(rawStepText, target.label)) {
            // Check if it's a substring match without word boundaries
            if (normStep.includes(normLabel)) {
              // It's inside a larger word or phrase
            } else {
              violations.push({
                rule: 'L2',
                message: `target.label "${target.label}" kaynak metin içinde kelime sınırlarıyla bulunamadı.`,
              });
            }
          }

          // Check if a longer explicit target phrase exists in source (e.g. "GSM No ile sorgulama" vs "GSM No")
          const targetPhrases = [
            'ile sorgulama', 'ile sorgula', 'paket al', 'basvuru yap', 'basvurusu', 'basvuru takip', 'siparis sorgulama'
          ];
          for (const phrase of targetPhrases) {
            if (normStep.includes(`${normLabel} ${phrase}`)) {
              const fullCandidate = rawStepText.match(new RegExp(`${target.label}\\s+${phrase}`, 'i'))?.[0];
              if (fullCandidate && fullCandidate.length > target.label.length) {
                // Auto-expand to full target phrase
                const oldLabel = target.label;
                target.label = fullCandidate;
                appliedFixes.push(`L2_AUTO_EXPAND_LABEL: "${oldLabel}" -> "${fullCandidate}"`);
                notesList.push(`L2_AUTO_EXPAND_LABEL: "${oldLabel}" -> "${fullCandidate}"`);
                break;
              }
            }
          }
        }

        // ---------------------------------------------------------------------
        // L3: Keşif (Explore Mode) Denetimi
        // ---------------------------------------------------------------------
        if (step.explore && step.explore.mode !== 'NONE') {
          const SCROLL_WORDS = ['kaydir', 'kaydirarak', 'kaydirma', 'saga kaydir', 'sola kaydir', 'asagi kaydir', 'yukari kaydir', 'swipe'];
          const hasScrollMention = SCROLL_WORDS.some((w) => normStep.includes(w));
          const hasScrollableContainer = Boolean(
            target.container &&
            ['misafir', 'serit', 'liste', 'kategori', 'secenek', 'carousel', 'horizontal'].some((k) =>
              trNormalize(target.container!).includes(k)
            )
          );

          if (!hasScrollMention && !hasScrollableContainer) {
            // Not permitted -> Reset to NONE
            appliedFixes.push(`L3_AUTO_RESET_EXPLORE: Explore mode "${step.explore.mode}" reset to NONE`);
            notesList.push(`L3_AUTO_RESET_EXPLORE: mode reset to NONE`);
            step.explore = { mode: 'NONE' };
          } else if (hasScrollableContainer && !hasScrollMention) {
            // Container is scrollable -> ensure mode is SCROLL_CONTAINER
            if (step.explore.mode !== 'SCROLL_CONTAINER') {
              step.explore = {
                mode: 'SCROLL_CONTAINER',
                direction: 'HORIZONTAL',
                maxSwipes: 6,
              };
              appliedFixes.push(`L3_AUTO_SET_SCROLL_CONTAINER: Set to SCROLL_CONTAINER`);
            }
          }
        }

        step.target = target;
      }

      updatedSteps.push(step);
    }

    // -------------------------------------------------------------------------
    // L4: Koşullu Dallanma (Conditional) Denetimi
    // -------------------------------------------------------------------------
    const CONDITIONAL_WORDS = ['istenirse', 'goruntuleniyorsa', 'varsa', 'degilse'];
    const hasConditionalBranch = CONDITIONAL_WORDS.some((w) => {
      // Exclude UI explore phrases like "görünmüyorsa sağa kaydır"
      if (normStep.includes('gorunmuyorsa') && (normStep.includes('kaydir') || normStep.includes('ara'))) {
        return false;
      }
      return normStep.includes(w);
    });

    let finalStatus = compiledCase.status || AutomationNarrator.evaluateCaseStatus({ ...compiledCase, steps: updatedSteps }).status || 'HAZIR';

    if (hasConditionalBranch && finalStatus === 'HAZIR') {
      finalStatus = 'DESTEKLENMİYOR(CONDITIONAL)';
      notesList.push('L4_CONDITIONAL_BRANCH: Senaryo koşullu dallanma içeriyor.');
    }

    // -------------------------------------------------------------------------
    // L5: Doğrulama (Expect) Denetimi
    // -------------------------------------------------------------------------
    const updatedExpects: Expect[] = [];
    const CONTAINER_SECTION_WORDS = [
      'misafir islemler', 'baska hat icin islem yap', 'paket tl yukle fatura ode',
      'islemler', 'kategoriler', 'secenekler', 'cok satanlar', 'kategori alani'
    ];

    for (const exp of compiledCase.expect) {
      if (exp.type === 'SCREEN_TITLE') {
        const normT = trNormalize(exp.text);
        const isContainer =
          CONTAINER_SECTION_WORDS.some((cw) => normT === cw || normT.includes(cw)) ||
          updatedSteps.some((s) => 'target' in s && s.target?.container && trNormalize(s.target.container) === normT);

        if (isContainer) {
          // Rule L5: Section / container name cannot be SCREEN_TITLE
          updatedExpects.push({
            type: 'TEXT_VISIBLE',
            text: exp.text,
          });
          appliedFixes.push(`L5_CONVERTED_CONTAINER_TO_TEXT_VISIBLE: "${exp.text}"`);
          notesList.push(`L5_CONVERTED_CONTAINER_TO_TEXT_VISIBLE: "${exp.text}"`);
        } else {
          // Check if expect text exists in source
          if (!combinedNorm.includes(normT)) {
            violations.push({
              rule: 'L5',
              message: `SCREEN_TITLE "${exp.text}" kaynak metinde (stepText/expectedText) bulunamadı.`,
            });
          }
          updatedExpects.push(exp);
        }
      } else if (exp.type === 'TEXT_VISIBLE' || exp.type === 'TEXT_GONE') {
        const normT = trNormalize(exp.text);
        if (normT && !combinedNorm.includes(normT)) {
          violations.push({
            rule: 'L5',
            message: `Expect "${exp.text}" kaynak metinde (stepText/expectedText) bulunamadı.`,
          });
        }
        updatedExpects.push(exp);
      } else {
        updatedExpects.push(exp);
      }
    }

    // -------------------------------------------------------------------------
    // L6: Hariç Tutma Gerekçesindeki Alıntı Denetimi
    // -------------------------------------------------------------------------
    if (finalStatus.startsWith('ÇIKARILDI') && compiledCase.exclusionReason) {
      const match = compiledCase.exclusionReason.match(/"([^"]+)"/);
      if (match && match[1]) {
        const quotedText = match[1].replace(/\.\.\.$/, '').trim();
        const normQuote = trNormalize(quotedText);
        if (normQuote && !combinedNorm.includes(normQuote)) {
          violations.push({
            rule: 'L6',
            message: `Hariç tutma gerekçesindeki alıntı ("${quotedText}") kaynak cümlede birebir bulunamadı.`,
          });
        }
      }
    }

    // -------------------------------------------------------------------------
    // L7: Test Verisi Durumu (VERİ GEREKLİ)
    // -------------------------------------------------------------------------
    const hasTypeStepWithKey = updatedSteps.some(
      (s) => s.op === 'TYPE' && /^\{\{[A-Za-z0-9_]+\}\}$/.test(s.value.trim())
    );

    if (finalStatus === 'HAZIR') {
      if (demandsTargetData && !cleanTargetData && availableDataKeys.length === 0) {
        finalStatus = 'VERİ GEREKLİ';
        notesList.push('L7_DATA_REQUIRED: Senaryo test verisi istiyor fakat Target Data hücresi boş.');
      } else if (hasTypeStepWithKey) {
        for (const s of updatedSteps) {
          if (s.op === 'TYPE' && /^\{\{[A-Za-z0-9_]+\}\}$/.test(s.value.trim())) {
            const keyName = s.value.trim().slice(2, -2);
            if (dataSummary && dataSummary.unmatchedKeys.has(keyName)) {
              finalStatus = 'VERİ GEREKLİ';
              notesList.push(`L7_DATA_MISSING: "${keyName}" anahtarına ait eşleşen test verisi bulunamadı.`);
              break;
            } else if (!availableDataKeys.includes(keyName) && keyName !== targetDataKey) {
              finalStatus = 'VERİ GEREKLİ';
              notesList.push(`L7_DATA_MISSING: "${keyName}" anahtarı test verisi sütununda yok.`);
              break;
            }
          }
        }
      }
    }

    // -------------------------------------------------------------------------
    // Final Lint Evaluation & Status Assignment
    // -------------------------------------------------------------------------
    const isValid = violations.length === 0;
    let lintTag = 'OK';

    if (!isValid) {
      const violatedRules = Array.from(new Set(violations.map((v) => v.rule))).join(', ');
      lintTag = `GEÇERSİZ(${violatedRules})`;
      if (finalStatus === 'HAZIR') {
        finalStatus = lintTag;
      }
      for (const v of violations) {
        notesList.push(`${v.rule}_VIOLATION: ${v.message}`);
      }
    }

    const updatedCase: CompiledCase = {
      ...compiledCase,
      steps: updatedSteps,
      expect: updatedExpects,
      status: finalStatus,
      notes: notesList.join('; '),
    };

    return {
      valid: isValid,
      violations,
      lintTag,
      appliedFixes,
      caseData: updatedCase,
    };
  }

  /**
   * Runs suite-level disambiguation and checks across all cases.
   */
  public static lintSuite(
    compiledCases: CompiledCase[],
    rawCases: Array<{ stepText: string; expectedText: string; dataKeys?: string[]; targetDataText?: string }>,
    dataSummary?: DataMatchingSummary
  ): LintResult[] {
    const results: LintResult[] = [];

    // 1. Lint each case individually
    for (let i = 0; i < compiledCases.length; i++) {
      const c = compiledCases[i];
      const raw = rawCases[i] || { stepText: c.source.stepText, expectedText: c.source.expectedText, dataKeys: [] };
      const res = this.lintCase(c, { ...raw, isFirstCase: i === 0 }, dataSummary);
      results.push(res);
    }

    // 2. Suite-level L5 check: Disambiguate duplicate Expect lists across different targets
    const expectMap = new Map<string, number[]>();
    for (let idx = 0; idx < results.length; idx++) {
      const c = results[idx].caseData;
      const key = c.expect.map((e) => `${e.type}:${('text' in e ? e.text : '')}`).join('|');
      if (key) {
        const list = expectMap.get(key) || [];
        list.push(idx);
        expectMap.set(key, list);
      }
    }

    for (const [_expKey, indices] of expectMap.entries()) {
      if (indices.length > 1) {
        // Multiple cases share the exact same expect list
        for (const cIdx of indices) {
          const res = results[cIdx];
          const raw = rawCases[cIdx];
          // Try to make the expect more distinctive from raw.expectedText
          const c = res.caseData;
          const targetName = (c.steps[0] && 'target' in c.steps[0] && c.steps[0].target?.label) ? c.steps[0].target.label : '';
          if (targetName && trNormalize(raw.expectedText).includes(trNormalize(targetName))) {
            c.expect = c.expect.map((e) => (e.type === 'SCREEN_TITLE' ? { ...e, text: targetName } : e));
            res.appliedFixes.push(`L5_DISAMBIGUATE_EXPECT: Title updated to "${targetName}"`);
          }
        }
      }
    }

    return results;
  }
}

export interface CaseReadinessResult {
  status: string; // 'HAZIR' | 'ÇIKARILDI(...)' | 'DESTEKLENMİYOR(...)' | 'VERİ GEREKLİ' | 'MANUEL' | 'GEÇERSİZ(...)'
  isReady: boolean;
  isLintOk: boolean;
  lintTag: string;
  reason?: string;
  note?: string;
  exclusionCategory?: string;
  exclusionReason?: string;
  caseData: CompiledCase;
}

/**
 * Single source of truth for calculating case readiness and status across all paths:
 * Raw Excel + Preview compilation, Automation Excel import, and Runner pre-flight check.
 */
export function computeCaseReadiness(
  compiledCase: CompiledCase,
  rawInfo?: {
    stepText?: string;
    expectedText?: string;
    targetDataText?: string;
    dataKeys?: string[];
  },
  exclusionCategories?: string[]
): CaseReadinessResult {
  const stepText = rawInfo?.stepText || compiledCase.source?.stepText || '';
  const expectedText = rawInfo?.expectedText || compiledCase.source?.expectedText || '';

  const lintRes = PlanLinter.lintCase(compiledCase, {
    stepText,
    expectedText,
    targetDataText: rawInfo?.targetDataText || compiledCase.targetDataText,
    dataKeys: rawInfo?.dataKeys || compiledCase.dataKeys,
  });

  const evalStatus = AutomationNarrator.evaluateCaseStatus(lintRes.caseData, exclusionCategories);

  // Business status calculation
  let businessStatus = evalStatus.status;
  if (
    compiledCase.status &&
    compiledCase.status !== 'PENDING' &&
    compiledCase.status !== 'READY' &&
    compiledCase.status !== ''
  ) {
    businessStatus = compiledCase.status;
  }

  let finalStatus = businessStatus || 'HAZIR';
  if (!lintRes.valid && (finalStatus === 'HAZIR' || !finalStatus)) {
    finalStatus = lintRes.lintTag;
  }

  const isLintOk = lintRes.valid && lintRes.lintTag === 'OK';
  const isReady = finalStatus === 'HAZIR' && isLintOk;

  let reason = evalStatus.exclusionReason || evalStatus.note;
  if (!isLintOk) {
    reason = `Lint İhlali: ${lintRes.violations.map((v) => `${v.rule} (${v.message})`).join(', ')}`;
  } else if (finalStatus.startsWith('DESTEKLENMİYOR')) {
    reason = evalStatus.note || finalStatus;
  } else if (finalStatus.startsWith('ÇIKARILDI')) {
    reason = evalStatus.exclusionReason || `Hariç tutuldu (${evalStatus.exclusionCategory || ''})`;
  } else if (finalStatus === 'VERİ GEREKLİ') {
    reason = 'Senaryo için test verisi eksik veya atanmamış.';
  } else if (finalStatus === 'MANUEL') {
    reason = 'Manuel doğrulama / SMS onayı gerekiyor.';
  } else {
    reason = 'Otomasyona hazır.';
  }

  const updatedCase: CompiledCase = {
    ...lintRes.caseData,
    status: finalStatus,
    notes: [lintRes.caseData.notes, reason].filter(Boolean).join('; '),
  };

  return {
    status: finalStatus,
    isReady,
    isLintOk,
    lintTag: lintRes.lintTag,
    reason,
    note: updatedCase.notes,
    exclusionCategory: evalStatus.exclusionCategory,
    exclusionReason: evalStatus.exclusionReason,
    caseData: updatedCase,
  };
}
