import { NativeElementIndex, IndexedElement } from './nativeElementIndex';
import { normalizeTurkishText } from '../excelService';
import { SemanticTargetGuard } from './semanticTargetGuard';

export interface SemanticResolutionResult {
  resolved: boolean;
  element?: IndexedElement;
  actionableElement?: IndexedElement;
  strategy:
    | 'EXACT_TEXT'
    | 'NORMALIZED_TEXT'
    | 'TOKEN_MATCH'
    | 'CONTENT_DESCRIPTION'
    | 'RESOURCE_ID'
    | 'CLOSE_ICON_ACCESSIBILITY'
    | 'CLOSE_ICON_SPATIAL'
    | 'BACK_ICON_ACCESSIBILITY'
    | 'BACK_ICON_SPATIAL'
    | 'DIALOG_ACTION'
    | 'ACTIONABLE_ANCESTOR'
    | 'ACTIONABLE_DESCENDANT'
    | 'NEARBY_SECTION_TEXT'
    | 'NONE';
  confidence: number;
  textNodeFound: boolean;
  actionableParentFound: boolean;
  clippingStatus: 'ACTIONABLE_NOW' | 'OFFSCREEN_OR_CLIPPED';
  bounds: [number, number, number, number];
  center: [number, number];
  reason: string;
}

export class SemanticNativeResolver {
  /**
   * Resolves a target query deterministically against the NativeElementIndex.
   */
  static resolve(
    index: NativeElementIndex,
    query: string,
    options?: {
      targetRole?: string;
      targetKind?: string;
      containerHint?: string;
    }
  ): SemanticResolutionResult {
    const rawQ = query.trim();
    const normQ = normalizeTurkishText(rawQ);

    if (!rawQ || !normQ) {
      return this.emptyResult('Boş hedef sorgusu.');
    }

    const isCloseIntent =
      normQ.includes('carpi') ||
      normQ.includes('kapat') ||
      normQ.includes('close') ||
      normQ === 'x' ||
      normQ === '×' ||
      options?.targetRole === 'CLOSE' ||
      (options?.targetKind === 'ICON' && (normQ.includes('carpi') || normQ.includes('kapat')));

    const isBackIntent =
      normQ === 'geri' ||
      normQ === 'back' ||
      options?.targetRole === 'BACK' ||
      (options?.targetKind === 'NAVIGATION' && (normQ.includes('geri') || normQ.includes('back')));

    const queryTokens = normQ
      .replace(/butonuna|butonu|sekmesine|karti|kartina|alani|secenegi|tiklanir|tikla|secilir|basilir|girilir|yazilir/g, '')
      .trim()
      .split(/[-/,\s]+/)
      .filter((w) => w.length >= 2);

    let matchedNode: IndexedElement | null = null;
    let strategy: SemanticResolutionResult['strategy'] = 'NONE';
    let baseConfidence = 0;

    // Helper to verify candidate with SemanticTargetGuard
    const isAllowedByGuard = (candidateText: string) => {
      if (!candidateText || isCloseIntent || isBackIntent) return true;
      const guard = SemanticTargetGuard.validateProposal(rawQ, candidateText);
      return guard.allowed;
    };

    const screenW = index.screen.screenWidth || 1080;
    const screenH = index.screen.screenHeight || 2400;

    // 1. CLOSE / X ICON RESOLUTION (Native Evidence First)
    if (isCloseIntent) {
      // 1A. Close Icon by Accessibility Metadata
      for (const el of index.elements) {
        if (!el.visible) continue;
        const res = el.normalizedResourceId;
        const desc = el.normalizedContentDesc;
        const txt = el.normalizedText;
        const isTop = el.bounds[1] < screenH * 0.32;

        const hasCloseCue =
          res.includes('close') ||
          res.includes('kapat') ||
          res.includes('dismiss') ||
          res.includes('cancel') ||
          res.includes('cross') ||
          res.includes('times') ||
          desc.includes('close') ||
          desc.includes('kapat') ||
          desc.includes('dismiss') ||
          desc.includes('cancel') ||
          txt === 'x' ||
          txt === '×' ||
          txt === '✕' ||
          txt === '✖';

        if (hasCloseCue && (isTop || el.clickable || el.isActionable)) {
          matchedNode = el;
          strategy = 'CLOSE_ICON_ACCESSIBILITY';
          baseConfidence = 0.98;
          break;
        }
      }

      // 1B. Spatial Close Icon (Top-Right / Header Bar ImageButton/ImageView/Button)
      if (!matchedNode) {
        const topBarCandidates = index.elements.filter(
          (el) =>
            el.visible &&
            el.bounds[1] < screenH * 0.28 &&
            el.bounds[3] > 0 &&
            (el.clickable || el.isActionable || el.className.includes('Image') || el.className.includes('Button'))
        );

        // Prefer top-right actionable element
        const topRight = topBarCandidates.find((el) => el.centerX > screenW * 0.45);
        if (topRight) {
          matchedNode = topRight;
          strategy = 'CLOSE_ICON_SPATIAL';
          baseConfidence = 0.95;
        } else if (topBarCandidates.length > 0) {
          // Fallback to highest positioned actionable icon in top bar
          topBarCandidates.sort((a, b) => a.bounds[1] - b.bounds[1]);
          matchedNode = topBarCandidates[0];
          strategy = 'CLOSE_ICON_SPATIAL';
          baseConfidence = 0.92;
        }
      }
    }

    // 2. BACK ICON RESOLUTION
    if (!matchedNode && isBackIntent) {
      for (const el of index.elements) {
        if (!el.visible) continue;
        const res = el.normalizedResourceId;
        const desc = el.normalizedContentDesc;
        const isTop = el.bounds[1] < screenH * 0.32;
        const isLeft = el.centerX < screenW * 0.45;

        if (
          isTop &&
          (res.includes('back') ||
            res.includes('navigate_up') ||
            res.includes('up') ||
            res.includes('arrow_back') ||
            desc.includes('geri') ||
            desc.includes('back') ||
            (isLeft && (el.className.includes('ImageButton') || el.className.includes('ImageView'))))
        ) {
          matchedNode = el;
          strategy = res.includes('back') || desc.includes('geri') ? 'BACK_ICON_ACCESSIBILITY' : 'BACK_ICON_SPATIAL';
          baseConfidence = 0.98;
          break;
        }
      }
    }

    // 3. EXACT TEXT MATCH
    if (!matchedNode) {
      for (const el of index.elements) {
        if (!el.visible) continue;
        if (el.text === rawQ && isAllowedByGuard(el.text)) {
          matchedNode = el;
          strategy = 'EXACT_TEXT';
          baseConfidence = 1.0;
          break;
        }
      }
    }

    // 4. NORMALIZED TEXT MATCH
    if (!matchedNode) {
      for (const el of index.elements) {
        if (!el.visible) continue;
        if (el.normalizedText === normQ && isAllowedByGuard(el.text || el.normalizedText)) {
          matchedNode = el;
          strategy = 'NORMALIZED_TEXT';
          baseConfidence = 0.98;
          break;
        }
      }
    }

    // 5. EXACT CONTENT DESCRIPTION MATCH
    if (!matchedNode) {
      for (const el of index.elements) {
        if (!el.visible) continue;
        if (el.normalizedContentDesc === normQ && isAllowedByGuard(el.contentDescription || el.normalizedContentDesc)) {
          matchedNode = el;
          strategy = 'CONTENT_DESCRIPTION';
          baseConfidence = 0.96;
          break;
        }
      }
    }

    // 6. RESOURCE ID MATCH
    if (!matchedNode) {
      for (const el of index.elements) {
        if (!el.visible) continue;
        if (el.normalizedResourceId && (el.normalizedResourceId === normQ || normQ.includes(el.normalizedResourceId)) && isAllowedByGuard(el.text || el.contentDescription || '')) {
          matchedNode = el;
          strategy = 'RESOURCE_ID';
          baseConfidence = 0.92;
          break;
        }
      }
    }

    // 7. MULTI-TOKEN OVERLAP MATCH
    if (!matchedNode && queryTokens.length > 0) {
      let bestScore = 0;
      let bestElement: IndexedElement | null = null;
      const containerHintNorm = options?.containerHint ? normalizeTurkishText(options.containerHint) : '';

      for (const el of index.elements) {
        if (!el.visible) continue;
        const candidateRaw = el.text || el.contentDescription || '';
        if (!isAllowedByGuard(candidateRaw)) continue;

        const combined = `${el.normalizedText} ${el.normalizedContentDesc}`;
        const matchCount = queryTokens.filter((tok) => combined.includes(tok)).length;

        if (matchCount > 0) {
          let ratio = matchCount / queryTokens.length;
          // Boost score if container hint matches parent context
          if (containerHintNorm && combined.includes(containerHintNorm)) {
            ratio += 0.1;
          }
          if (ratio > bestScore && (ratio >= 0.5 || (queryTokens.length === 1 && matchCount === 1))) {
            bestScore = ratio;
            bestElement = el;
          }
        }
      }

      if (bestElement && bestScore >= 0.5) {
        matchedNode = bestElement;
        strategy = 'TOKEN_MATCH';
        baseConfidence = Math.min(0.95, 0.7 + bestScore * 0.25);
      }
    }

    if (!matchedNode) {
      return this.emptyResult(`Hedef ('${rawQ}') hiyerarşide bulunamadı veya semantik koruma tarafından reddedildi.`);
    }

    // ACTIONABLE PARENT / DESCENDANT RESOLUTION
    let actionableElement: IndexedElement = matchedNode;
    let actionableParentFound = false;

    if (!matchedNode.clickable && !matchedNode.isActionable) {
      // Walk upward to find clickable parent container / card
      const ancestor = index.findActionableAncestor(matchedNode.index);
      if (ancestor) {
        actionableElement = ancestor;
        actionableParentFound = true;
      } else {
        // Walk downward
        const descendant = index.findActionableDescendant(matchedNode.index);
        if (descendant) {
          actionableElement = descendant;
        }
      }
    }

    const bounds = actionableElement.bounds;
    const center: [number, number] = [actionableElement.centerX, actionableElement.centerY];
    const clippingStatus = actionableElement.clippingStatus === 'OFFSCREEN_OR_CLIPPED'
      ? 'OFFSCREEN_OR_CLIPPED'
      : 'ACTIONABLE_NOW';

    return {
      resolved: true,
      element: matchedNode,
      actionableElement,
      strategy,
      confidence: baseConfidence,
      textNodeFound: true,
      actionableParentFound,
      clippingStatus,
      bounds,
      center,
      reason: `Hedef '${rawQ}' başarıyla çözümlendi (${strategy}${actionableParentFound ? ' + ACTIONABLE_ANCESTOR' : ''}, Güven: %${(baseConfidence * 100).toFixed(0)})`,
    };
  }

  private static emptyResult(reason: string): SemanticResolutionResult {
    return {
      resolved: false,
      strategy: 'NONE',
      confidence: 0,
      textNodeFound: false,
      actionableParentFound: false,
      clippingStatus: 'ACTIONABLE_NOW',
      bounds: [0, 0, 0, 0],
      center: [0, 0],
      reason,
    };
  }
}
