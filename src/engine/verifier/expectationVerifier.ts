import { Expect } from '../dsl/types';
import { ScreenSnapshot, UiElement } from '../resolver/types';
import { normalizeTurkishText } from '../resolver/semanticDictionary';
import { TargetResolver } from '../resolver/resolver';

export interface VerifyExpectOptions {
  beforeSnapshot?: ScreenSnapshot;
  tappedBounds?: [number, number, number, number];
  tappedText?: string;
  onEnsureScreenshot?: (snapshot: ScreenSnapshot) => Promise<void>;
  visualVerifierFn?: (expectItem: Expect, snapshot: ScreenSnapshot) => Promise<{ pass: boolean; reason: string }>;
}

/**
 * Checks if candidate element text matches expected text using Turkish normalization,
 * exact match, and bidirectional contains matching.
 */
export function matchesExpectText(elementText: string | undefined, expectedText: string, synonyms: string[] = []): boolean {
  if (!elementText) return false;
  const normEl = normalizeTurkishText(elementText).trim();
  const normExp = normalizeTurkishText(expectedText).trim();
  if (!normEl || !normExp) return false;

  // 1. Exact match
  if (normEl === normExp) return true;

  // 2. Contains match: element contains expected (e.g. "New Express Plan" contains "Express Plan")
  if (normEl.includes(normExp)) return true;

  // 3. Expected contains element if element text has at least 3 characters
  if (normEl.length >= 3 && normExp.includes(normEl)) return true;

  // 4. Synonym matches
  for (const syn of synonyms) {
    const normSyn = normalizeTurkishText(syn).trim();
    if (!normSyn) continue;
    if (normEl === normSyn || normEl.includes(normSyn) || (normEl.length >= 3 && normSyn.includes(normEl))) {
      return true;
    }
  }

  return false;
}

/**
 * Determines whether a matched UI element counts as "new evidence" after an action,
 * rather than a pre-existing element from the pre-action screen or the tapped element itself.
 */
export function isNewEvidence(
  element: UiElement,
  currentSnapshot: ScreenSnapshot,
  beforeSnapshot?: ScreenSnapshot,
  tappedBounds?: [number, number, number, number],
  _tappedText?: string
): { isNew: boolean; reason?: string } {
  if (!beforeSnapshot) {
    return { isNew: true };
  }

  // Check 1: Screen change check
  // If the whole screen fingerprint (xmlHash) is completely identical, no action took effect
  if (currentSnapshot.xmlHash && beforeSnapshot.xmlHash && currentSnapshot.xmlHash === beforeSnapshot.xmlHash) {
    return {
      isNew: false,
      reason: 'Ekran içeriği eylem öncesiyle tamamen aynı (ekranda herhangi bir değişim gerçekleşmedi).',
    };
  }

  // Check 2: Pre-existing element at approximately the same location
  const normElText = normalizeTurkishText(element.text || element.contentDescription).trim();
  const preExisting = beforeSnapshot.elements.find((b) => {
    if (!b.visible) return false;
    const normBText = normalizeTurkishText(b.text || b.contentDescription).trim();
    if (!normBText) return false;
    const textMatches = normElText === normBText || normElText.includes(normBText) || normBText.includes(normElText);
    if (!textMatches) return false;

    // Spatial overlap or approximate bounds match (within 35px threshold)
    const dx1 = Math.abs(b.bounds[0] - element.bounds[0]);
    const dy1 = Math.abs(b.bounds[1] - element.bounds[1]);
    const dx2 = Math.abs(b.bounds[2] - element.bounds[2]);
    const dy2 = Math.abs(b.bounds[3] - element.bounds[3]);
    return dx1 < 35 && dy1 < 35 && dx2 < 35 && dy2 < 35;
  });

  if (preExisting) {
    return {
      isNew: false,
      reason: `"${element.text || element.contentDescription}" metni eylem öncesi ekranda zaten yaklaşık aynı konumda [${preExisting.bounds.join(',')}] mevcuttu (yeni kanıt değil).`,
    };
  }

  // Check 3: Is this element the tapped element or located inside tapped bounds on an unchanged screen?
  if (tappedBounds) {
    const isInsideTapped =
      element.bounds[0] >= tappedBounds[0] - 10 &&
      element.bounds[1] >= tappedBounds[1] - 10 &&
      element.bounds[2] <= tappedBounds[2] + 10 &&
      element.bounds[3] <= tappedBounds[3] + 10;
    if (isInsideTapped) {
      if (beforeSnapshot.packageName === currentSnapshot.packageName && beforeSnapshot.elements.length === currentSnapshot.elements.length) {
        return {
          isNew: false,
          reason: `Dokunulan elemanın kendisi veya çocuğu ("${element.text || element.contentDescription}") yeni ekran kanıtı sayılamaz.`,
        };
      }
    }
  }

  return { isNew: true };
}

/**
 * Pure evaluation function for Expect items against ScreenSnapshot and before-action context.
 */
export async function verifyExpectItemPure(
  expectItem: Expect,
  snapshot: ScreenSnapshot,
  options?: VerifyExpectOptions
): Promise<{ pass: boolean; reason: string }> {
  switch (expectItem.type) {
    case 'TEXT_VISIBLE': {
      const candidates: UiElement[] = [];
      for (const el of snapshot.elements) {
        if (!el.visible) continue;
        if (
          matchesExpectText(el.text, expectItem.text, expectItem.synonyms) ||
          matchesExpectText(el.contentDescription, expectItem.text, expectItem.synonyms)
        ) {
          candidates.push(el);
        }
      }

      if (candidates.length > 0) {
        const validNewCandidates: UiElement[] = [];
        let lastRejectReason = '';

        for (const cand of candidates) {
          const check = isNewEvidence(cand, snapshot, options?.beforeSnapshot, options?.tappedBounds, options?.tappedText);
          if (check.isNew) {
            validNewCandidates.push(cand);
          } else {
            lastRejectReason = check.reason || 'Eylem öncesi mevcut öğe';
          }
        }

        if (validNewCandidates.length > 0) {
          const winner = validNewCandidates[0];
          return {
            pass: true,
            reason: `Metin ekranda görüldü: "${winner.text || winner.contentDescription}" [${winner.id}]`,
          };
        }

        return {
          pass: false,
          reason: `Ekranda eşleşen öğe bulundu fakat kanıt sayılamadı: ${lastRejectReason}`,
        };
      }

      // Visual fallback if opaque webRegion present
      const hasOpaqueWeb = snapshot.webRegions?.some((w) => w.isOpaque);
      if (hasOpaqueWeb && options?.visualVerifierFn) {
        if (options.onEnsureScreenshot) {
          await options.onEnsureScreenshot(snapshot);
        }
        return await options.visualVerifierFn(expectItem, snapshot);
      }

      return {
        pass: false,
        reason: `"${expectItem.text}" metni ekrandaki görünür hiçbir elemanda bulunamadı.`,
      };
    }

    case 'TEXT_GONE': {
      const found = snapshot.elements.some((e) => {
        if (!e.visible) return false;
        return matchesExpectText(e.text, expectItem.text) || matchesExpectText(e.contentDescription, expectItem.text);
      });

      return {
        pass: !found,
        reason: found ? `"${expectItem.text}" metni ekrandan kaybolmadı (hâlâ görünür).` : `Metin ekranda yok (başarılı).`,
      };
    }

    case 'DIALOG_VISIBLE': {
      const isDialogPresent = snapshot.dialog != null || snapshot.foregroundLayers?.some((f) => f.type === 'DIALOG');
      if (!isDialogPresent) {
        const hasOpaqueWeb = snapshot.webRegions?.some((w) => w.isOpaque);
        if (hasOpaqueWeb && options?.visualVerifierFn) {
          if (options.onEnsureScreenshot) {
            await options.onEnsureScreenshot(snapshot);
          }
          return await options.visualVerifierFn(expectItem, snapshot);
        }
        return {
          pass: false,
          reason: 'Ekranda herhangi bir modal diyalog veya popup tespit edilemedi.',
        };
      }

      if (expectItem.titleContains && snapshot.dialog?.title) {
        if (!matchesExpectText(snapshot.dialog.title, expectItem.titleContains)) {
          return {
            pass: false,
            reason: `Diyalog başlığı uyuşmuyor: beklenen "${expectItem.titleContains}", bulunan "${snapshot.dialog.title}"`,
          };
        }
      }

      return {
        pass: true,
        reason: `Modal diyalog başarıyla doğrulandı (${snapshot.dialog?.title || 'Başlıksız Dialog'}).`,
      };
    }

    case 'SCREEN_TITLE': {
      const candidates: UiElement[] = [];
      const titleSynonyms = (expectItem as any).synonyms || [];
      for (const el of snapshot.elements) {
        if (!el.visible) continue;
        if (
          matchesExpectText(el.text, expectItem.text, titleSynonyms) ||
          matchesExpectText(el.contentDescription, expectItem.text, titleSynonyms)
        ) {
          candidates.push(el);
        }
      }

      if (candidates.length > 0) {
        const validNewCandidates: UiElement[] = [];
        let lastRejectReason = '';

        for (const cand of candidates) {
          const check = isNewEvidence(cand, snapshot, options?.beforeSnapshot, options?.tappedBounds, options?.tappedText);
          if (check.isNew) {
            validNewCandidates.push(cand);
          } else {
            lastRejectReason = check.reason || 'Eylem öncesi mevcut öğe';
          }
        }

        if (validNewCandidates.length > 0) {
          // Sort ascending by centerY (prefer the uppermost title element)
          validNewCandidates.sort((a, b) => a.centerY - b.centerY);
          const winner = validNewCandidates[0];
          return {
            pass: true,
            reason: `Ekran başlığı doğrulandı: "${winner.text || winner.contentDescription}" (centerY: ${winner.centerY}, bounds: [${winner.bounds.join(',')}])`,
          };
        }

        return {
          pass: false,
          reason: `Başlık metniyle eşleşen öğe bulundu fakat yeni kanıt sayılamadı: ${lastRejectReason}`,
        };
      }

      const hasOpaqueWeb = snapshot.webRegions?.some((w) => w.isOpaque);
      if (hasOpaqueWeb && options?.visualVerifierFn) {
        if (options.onEnsureScreenshot) {
          await options.onEnsureScreenshot(snapshot);
        }
        return await options.visualVerifierFn(expectItem, snapshot);
      }

      return {
        pass: false,
        reason: `"${expectItem.text}" başlığı ekrandaki hiçbir yeni öğede bulunamadı.`,
      };
    }

    case 'ELEMENT_VISIBLE': {
      const res = await TargetResolver.resolve(expectItem.target, snapshot);
      return {
        pass: res.found,
        reason: res.found ? `Hedef eleman ekranda doğrulandı (${res.resolutionType}).` : `Hedef eleman bulunamadı: ${res.decision.reason}`,
      };
    }

    case 'APP_IN_FOREGROUND': {
      return {
        pass: snapshot.packageName.length > 0,
        reason: `Ön plandaki paket: ${snapshot.packageName}`,
      };
    }

    case 'VISUAL_CHECK': {
      if (options?.visualVerifierFn) {
        if (options.onEnsureScreenshot) {
          await options.onEnsureScreenshot(snapshot);
        }
        return await options.visualVerifierFn(expectItem, snapshot);
      }
      return {
        pass: false,
        reason: 'Görsel doğrulayıcı fonksiyonu yapılandırılmamış.',
      };
    }
  }
}
