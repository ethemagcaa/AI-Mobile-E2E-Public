import { Target } from '../dsl/types';
import {
  ScreenSnapshot,
  UiElement,
  ResolveResult,
  ResolveOptions,
  DecisionRecord,
  CandidateScore,
  WebRegion,
} from './types';
import { SEMANTIC_ROLE_KEYWORDS, TARGET_KIND_CLASS_HINTS } from './semanticDictionary';
import { SetOfMarksDrawer } from './somDrawer';
import { normalizeTurkishText } from '../../services/excelService';
import { createGeminiClient, getGeminiModel } from '../../config/aiConfig';
import { findMatchingContainer } from './screenSnapshot';

/**
 * Splits string into distinct alphanumeric tokens separated by non-alphanumeric chars / delimiters.
 */
export function tokenizeText(str: string): string[] {
  if (!str) return [];
  return normalizeTurkishText(str)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

export class TargetResolver {
  private static visualCache = new Map<string, ResolveResult>();

  /**
   * Resolves a Target specification against a fresh ScreenSnapshot.
   * Performs strictly:
   * 1. Scope narrowing (with strict inDialog enforcement)
   * 2. Locator memory check
   * 3. Native deterministic token scoring with mandatory primary evidence gate
   * 4. AI Set-of-Marks fallback on ambiguity or label-less icon
   * 5. Validation and decision logging
   *
   * NEVER scrolls or executes actions.
   */
  public static async resolve(
    target: Target,
    snapshot: ScreenSnapshot,
    options?: ResolveOptions
  ): Promise<ResolveResult> {
    // 1. Strict inDialog Enforcement (with Opaque WebView Awareness)
    const hasOpaqueWeb = snapshot.webRegions && snapshot.webRegions.some((w) => w.isOpaque);
    if (target.inDialog) {
      if (!snapshot.dialog && !hasOpaqueWeb) {
        const decision: DecisionRecord = {
          target,
          scope: 'DIALOG',
          candidateCount: 0,
          candidates: [],
          winner: null,
          resolutionType: 'NONE',
          usedAi: false,
          reason:
            'DIALOG_NOT_DETECTED: Hedef inDialog: true olarak belirtilmiş, ancak ekranda herhangi bir modal diyalog penceresi veya webview tespit edilemedi.',
          timestamp: Date.now(),
        };
        return {
          found: false,
          element: null,
          resolutionType: 'NONE',
          decision,
          confidence: 0,
        };
      }
    }

    // 1b. Scope Narrowing
    let scopeElements: UiElement[] = snapshot.elements.filter((el) => el.visible);
    let scopeType: 'ALL' | 'DIALOG' | 'CONTAINER' = 'ALL';
    let scopeContainerTitle: string | undefined;

    if (target.inDialog && snapshot.dialog) {
      scopeType = 'DIALOG';
      const dialogIds = new Set(snapshot.dialog.elementIds);
      scopeElements = scopeElements.filter((el) => dialogIds.has(el.id));
    } else if (target.container) {
      const matchedContainer = findMatchingContainer(target.container, snapshot);
      if (matchedContainer) {
        scopeType = 'CONTAINER';
        scopeContainerTitle = matchedContainer.title;
        const containerElemIds = new Set(matchedContainer.elementIds);
        scopeElements = scopeElements.filter((el) => containerElemIds.has(el.id));
      } else {
        const decision: DecisionRecord = {
          target,
          scope: 'CONTAINER',
          candidateCount: 0,
          candidates: [],
          winner: null,
          resolutionType: 'NONE',
          usedAi: false,
          reason: `CONTAINER_NOT_FOUND: Belirtilen kapsayıcı ("${target.container}") ekranda bulunamadı.`,
          timestamp: Date.now(),
        };
        return {
          found: false,
          element: null,
          resolutionType: 'NONE',
          decision,
          confidence: 0,
        };
      }
    } else if (snapshot.dialog && !target.inDialog) {
      console.warn(
        `[RESOLVER:SCOPE_WARN] A modal dialog is currently active ("${snapshot.dialog.title || 'Dialog'}"), but target does not specify inDialog: true.`
      );
    }

    // 2. Locator Memory Lookup
    const memoryKey = `${snapshot.packageName}:${snapshot.fingerprint}:${JSON.stringify(target)}`;
    if (options?.locatorMemory && options.locatorMemory.has(memoryKey)) {
      const cachedId = options.locatorMemory.get(memoryKey)!;
      const cachedEl = snapshot.elements.find((el) => el.id === cachedId);
      if (cachedEl && cachedEl.visible) {
        const decision: DecisionRecord = {
          target,
          scope: scopeType,
          scopeContainerTitle,
          candidateCount: 1,
          candidates: [],
          winner: cachedEl,
          winnerScore: 100,
          resolutionType: 'CACHE',
          usedAi: false,
          reason: 'LOCATOR_MEMORY_HIT: Cached deterministic match from previous successful execution.',
          timestamp: Date.now(),
        };

        return {
          found: true,
          element: cachedEl,
          tapCoordinates: [cachedEl.centerX, cachedEl.centerY],
          resolutionType: 'CACHE',
          decision,
          confidence: 0.95,
        };
      }
    }

    // 3. Native Scoring with Mandatory Evidence Acceptance Gate
    const scoredCandidates: CandidateScore[] = scopeElements.map((el) =>
      this.scoreCandidate(el, target, snapshot)
    );

    // Filter positive candidates (must have totalScore > 0 and passed mandatory evidence gate)
    const positiveCandidates = scoredCandidates.filter((c) => c.totalScore > 0);

    // Multi-Candidate Priority Sorting:
    // 1) Foreground layer (FOREGROUND_LAYER_PREFERRED) when target.region === 'ANY' (or omitted) and >= 2 candidates
    // 2) Target region match when target.region !== 'ANY'
    // 3) Score (lexical / role / class match)
    positiveCandidates.sort((a, b) => {
      if (!target.region || target.region === 'ANY') {
        const depthA = a.layerDepth || 0;
        const depthB = b.layerDepth || 0;
        if (depthA !== depthB) {
          return depthB - depthA; // Foreground layer (modal card/sheet/dialog) wins!
        }
      } else {
        const regA = a.breakdown.regionMatch;
        const regB = b.breakdown.regionMatch;
        if (regA !== regB) {
          return regB - regA; // Element matching explicit region wins!
        }
      }
      return b.totalScore - a.totalScore;
    });

    const topCandidate = positiveCandidates[0];
    const secondCandidate = positiveCandidates[1];

    // Determine decisive winner status
    // Note: Foreground layer preference is ONLY applicable when there are >= 2 positive candidates!
    const isForegroundDecisive =
      (!target.region || target.region === 'ANY') &&
      Boolean(topCandidate) &&
      Boolean(secondCandidate) &&
      positiveCandidates.length >= 2 &&
      (topCandidate.layerDepth || 0) > (secondCandidate?.layerDepth || 0) &&
      (topCandidate.layerDepth || 0) > 0;

    const isRegionDecisive =
      target.region &&
      target.region !== 'ANY' &&
      topCandidate &&
      topCandidate.breakdown.regionMatch > (secondCandidate?.breakdown.regionMatch || 0);

    const isScoreDecisive =
      topCandidate &&
      (!secondCandidate || topCandidate.totalScore - secondCandidate.totalScore >= 18);

    const hasDecisiveWinner =
      topCandidate &&
      topCandidate.totalScore >= 65 &&
      (isForegroundDecisive || isRegionDecisive || isScoreDecisive);

    if (hasDecisiveWinner && !options?.forceAi) {
      const winner = this.resolveActionableTarget(topCandidate.element, snapshot);

      let winnerReason = `NATIVE_DECISIVE_MATCH: ${topCandidate.reasons.join(', ')}`;
      if (isForegroundDecisive) {
        winnerReason = `FOREGROUND_LAYER_PREFERRED: Ön plandaki modal/kart katmanı içindeki hedef tercih edildi. (${topCandidate.reasons.join(', ')})`;
      } else if (isRegionDecisive) {
        winnerReason = `NATIVE_DECISIVE_MATCH (REGION_PREFERRED): ${target.region} konumuyla eşleşen hedef tercih edildi. (${topCandidate.reasons.join(', ')})`;
      }

      const decision: DecisionRecord = {
        target,
        scope: scopeType,
        scopeContainerTitle,
        candidateCount: positiveCandidates.length,
        candidates: positiveCandidates.slice(0, 5),
        winner,
        winnerScore: topCandidate.totalScore,
        resolutionType: 'NATIVE',
        usedAi: false,
        reason: winnerReason,
        timestamp: Date.now(),
      };

      if (options?.locatorMemory) {
        options.locatorMemory.set(memoryKey, winner.id);
      }

      return {
        found: true,
        element: winner,
        tapCoordinates: [winner.centerX, winner.centerY],
        resolutionType: 'NATIVE',
        decision,
        confidence: Math.min(0.95, topCandidate.totalScore / 100),
      };
    }

    // 4. Visual Resolution for Opaque WebRegions (Last-resort fallback)
    const opaqueWebRegion = snapshot.webRegions?.find((w) => w.isOpaque);
    const shouldTryVisual =
      !options?.skipAi &&
      (opaqueWebRegion !== undefined || snapshot.elements.length === 0) &&
      (!hasDecisiveWinner || options?.forceAi);

    if (shouldTryVisual) {
      const visualRes = await this.resolveVisual(target, snapshot, options, opaqueWebRegion);
      if (visualRes.found && visualRes.element) {
        if (options?.locatorMemory) {
          options.locatorMemory.set(memoryKey, visualRes.element.id);
        }
        return visualRes;
      }
    }

    // 5. AI Set-of-Marks Fallback (Sub-threshold, Ambiguity or Label-less Icon in Native tree)
    const shouldTryAi =
      !options?.skipAi &&
      (options?.forceAi ||
        !hasDecisiveWinner ||
        target.kind === 'ICON' ||
        (positiveCandidates.length > 1 && topCandidate.totalScore - secondCandidate.totalScore < 18));

    if (shouldTryAi && options?.aiClient && snapshot.screenshotBase64) {
      try {
        // Collect clickable elements in scope for SoM
        const clickableInScope = scopeElements.filter((el) => el.clickable || el.role === 'BUTTON' || el.role === 'IMAGE');
        const topNForAi = (clickableInScope.length > 0 ? clickableInScope : scopeElements).slice(0, 10);

        if (topNForAi.length > 0) {
          const somResult = await SetOfMarksDrawer.drawMarks(
            snapshot.screenshotBase64,
            topNForAi,
            snapshot.screen.w,
            snapshot.screen.h
          );

          const aiResponse = await this.queryAiSetOfMarks(
            options.aiClient,
            options.model || getGeminiModel(),
            target,
            somResult.items.map((i) => i.element),
            somResult.annotatedBase64
          );

          if (aiResponse && aiResponse.elementId) {
            // Strictly validate that the returned ID is in our candidate list
            const selectedItem = somResult.items.find((item) => item.element.id === aiResponse.elementId);
            if (selectedItem && selectedItem.element.visible) {
              const winner = this.resolveActionableTarget(selectedItem.element, snapshot);
              const decision: DecisionRecord = {
                target,
                scope: scopeType,
                scopeContainerTitle,
                candidateCount: positiveCandidates.length,
                candidates: positiveCandidates.slice(0, 5),
                winner,
                winnerScore: 90,
                resolutionType: 'AI_SOM',
                usedAi: true,
                aiPrompt: `Set-of-Marks query for target ${JSON.stringify(target)}`,
                aiResponse,
                reason: `AI_SOM_MATCH: ${aiResponse.reason}`,
                timestamp: Date.now(),
              };

              if (options.locatorMemory) {
                options.locatorMemory.set(memoryKey, winner.id);
              }

              return {
                found: true,
                element: winner,
                tapCoordinates: [winner.centerX, winner.centerY],
                resolutionType: 'AI_SOM',
                decision,
                confidence: Math.max(0.6, Math.min(0.95, aiResponse.confidence)),
              };
            }
          }
        }
      } catch (err) {
        console.warn('[RESOLVER:AI_SOM_ERROR] Set-of-Marks failed:', err);
      }
    }

    // 6. If no decisive native match and AI did not find/resolve -> STRICT NOT_FOUND
    // Never give TARGET_FOUND to a sub-threshold candidate!
    const decision: DecisionRecord = {
      target,
      scope: scopeType,
      scopeContainerTitle,
      candidateCount: positiveCandidates.length,
      candidates: positiveCandidates.slice(0, 5),
      winner: null,
      resolutionType: 'NONE',
      usedAi: false,
      reason:
        positiveCandidates.length === 0
          ? 'TARGET_NOT_FOUND: No candidate element met mandatory primary lexical/role evidence criteria.'
          : `TARGET_NOT_FOUND: Candidate scores below decisive threshold (${topCandidate.totalScore} < 65) and AI SoM did not confirm.`,
      timestamp: Date.now(),
    };

    return {
      found: false,
      element: null,
      resolutionType: 'NONE',
      decision,
      confidence: 0,
    };
  }

  /**
   * Evaluates and scores an individual element against the Target specification.
   * Enforces strict token-matching and mandatory primary evidence rules.
   */
  private static scoreCandidate(el: UiElement, target: Target, snapshot: ScreenSnapshot): CandidateScore {
    let textScore = 0;
    let descScore = 0;
    let resRoleScore = 0;
    let classKindScore = 0;
    let regionScore = 0;
    let actionableBonus = 0;
    let penalties = 0;
    const reasons: string[] = [];

    const normElText = normalizeTurkishText(el.text || '').trim();
    const normElDesc = normalizeTurkishText(el.contentDescription || '').trim();
    const normElRes = normalizeTurkishText(el.resourceId || '').trim();
    const normElClass = (el.className || '').toLowerCase();

    // Tokenize text, content-desc, and resource-id
    const resTokens = new Set(tokenizeText(el.resourceId));
    const descTokens = new Set(tokenizeText(el.contentDescription));
    const textTokens = new Set(tokenizeText(el.text));
    const allTokens = new Set([...resTokens, ...descTokens, ...textTokens]);

    let hasPrimaryEvidence = false;

    // 1. Text & Synonym Matching (Mandatory when label / synonyms provided)
    const searchTerms: string[] = [];
    if (target.label && target.label.trim().length > 0) {
      searchTerms.push(target.label.trim());
    }
    if (target.synonyms && target.synonyms.length > 0) {
      searchTerms.push(...target.synonyms);
    }

    for (const term of searchTerms) {
      const normTerm = normalizeTurkishText(term).trim();
      if (!normTerm) continue;

      const isShortTerm = normTerm.length < 3; // e.g. "x", "+", "<", ">", "✓"

      if (isShortTerm) {
        // STRICT RULE: Short synonyms ONLY match exact full text/desc or standalone token
        if (normElText === normTerm) {
          textScore = Math.max(textScore, 100);
          hasPrimaryEvidence = true;
          reasons.push(`Exact short text match "${normTerm}"`);
        } else if (normElDesc === normTerm) {
          descScore = Math.max(descScore, 95);
          hasPrimaryEvidence = true;
          reasons.push(`Exact short desc match "${normTerm}"`);
        } else if (allTokens.has(normTerm)) {
          resRoleScore = Math.max(resRoleScore, 85);
          hasPrimaryEvidence = true;
          reasons.push(`Standalone short token match "${normTerm}"`);
        }
        // Substring search is STRICTLY FORBIDDEN for short terms!
      } else {
        // Standard terms (length >= 3)
        if (normElText.length > 0) {
          if (normElText === normTerm) {
            textScore = Math.max(textScore, 100);
            hasPrimaryEvidence = true;
            reasons.push(`Exact text match "${normTerm}"`);
          } else if (allTokens.has(normTerm)) {
            textScore = Math.max(textScore, 85);
            hasPrimaryEvidence = true;
            reasons.push(`Exact token match "${normTerm}"`);
          } else if (normElText.startsWith(normTerm)) {
            textScore = Math.max(textScore, 80);
            hasPrimaryEvidence = true;
            reasons.push(`Prefix text match "${normTerm}"`);
          } else if (normElText.includes(normTerm)) {
            textScore = Math.max(textScore, 60);
            hasPrimaryEvidence = true;
            reasons.push(`Substring text match "${normTerm}"`);
          }
        }

        if (normElDesc.length > 0) {
          if (normElDesc === normTerm) {
            descScore = Math.max(descScore, 95);
            hasPrimaryEvidence = true;
            reasons.push(`Exact desc match "${normTerm}"`);
          } else if (descTokens.has(normTerm)) {
            descScore = Math.max(descScore, 85);
            hasPrimaryEvidence = true;
            reasons.push(`Desc token match "${normTerm}"`);
          } else if (normElDesc.includes(normTerm)) {
            descScore = Math.max(descScore, 50);
            hasPrimaryEvidence = true;
            reasons.push(`Substring desc match "${normTerm}"`);
          }
        }

        if (resTokens.has(normTerm)) {
          resRoleScore = Math.max(resRoleScore, 70);
          hasPrimaryEvidence = true;
          reasons.push(`Resource-ID token match "${normTerm}"`);
        }
      }
    }

    // 2. Semantic Role Matching
    if (target.role && target.role !== 'NONE') {
      const roleKeywords = SEMANTIC_ROLE_KEYWORDS[target.role] || [];
      for (const kw of roleKeywords) {
        const normKw = normalizeTurkishText(kw).trim();
        if (!normKw) continue;

        const isShortKw = normKw.length < 3;

        if (isShortKw) {
          if (normElText === normKw || normElDesc === normKw || allTokens.has(normKw)) {
            resRoleScore = Math.max(resRoleScore, 60);
            hasPrimaryEvidence = true;
            reasons.push(`Role ${target.role} exact short token "${normKw}"`);
          }
        } else {
          if (allTokens.has(normKw)) {
            resRoleScore = Math.max(resRoleScore, 55);
            hasPrimaryEvidence = true;
            reasons.push(`Role ${target.role} token match "${normKw}"`);
          } else if (normElRes.includes(normKw) || normElDesc.includes(normKw)) {
            resRoleScore = Math.max(resRoleScore, 40);
            hasPrimaryEvidence = true;
            reasons.push(`Role ${target.role} substring match "${normKw}"`);
          }
        }
      }
    }

    // 3. MANDATORY EVIDENCE ACCEPTANCE GATE (Kabul Kuralı)
    // If target has label or synonyms, lexical evidence is STRICTLY MANDATORY.
    // Class / size / region alone CANNOT create a candidate out of thin air.
    const hasLabelOrSynonyms = searchTerms.length > 0;
    if (hasLabelOrSynonyms && !hasPrimaryEvidence) {
      return {
        elementId: el.id,
        element: el,
        totalScore: 0,
        breakdown: {
          textMatch: 0,
          descMatch: 0,
          resourceIdRoleMatch: 0,
          classKindMatch: 0,
          regionMatch: 0,
          actionableBonus: 0,
          penalties: 0,
        },
        reasons: [],
      };
    }

    // For label-less icon with role: must have role match or clickable icon in specified region
    if (target.kind === 'ICON' && !hasLabelOrSynonyms) {
      const isIconCandidate =
        hasPrimaryEvidence ||
        el.className.toLowerCase().includes('image') ||
        (el.clickable && el.bounds[2] - el.bounds[0] <= 200 && el.bounds[3] - el.bounds[1] <= 200);

      if (!isIconCandidate) {
        return {
          elementId: el.id,
          element: el,
          totalScore: 0,
          breakdown: {
            textMatch: 0,
            descMatch: 0,
            resourceIdRoleMatch: 0,
            classKindMatch: 0,
            regionMatch: 0,
            actionableBonus: 0,
            penalties: 0,
          },
          reasons: [],
        };
      }
    }

    // 4. Class & Kind Matching (Ranking factor only)
    const expectedClasses = TARGET_KIND_CLASS_HINTS[target.kind] || [];
    const matchesClass = expectedClasses.some((cls) => normElClass.includes(cls));

    if (matchesClass) {
      classKindScore += 25;
      reasons.push(`Class matches kind ${target.kind}`);
    }

    if (target.kind === 'ICON') {
      const [x1, y1, x2, y2] = el.bounds;
      const w = x2 - x1;
      const h = y2 - y1;
      const isSquareish = Math.abs(w - h) < 40 && w <= 220 && h <= 220 && w >= 24;
      if (isSquareish || normElClass.includes('imageview') || normElClass.includes('imagebutton')) {
        classKindScore += 20;
        reasons.push('Icon-sized widget bounds');
      }
    }

    // 5. Region Matching (Ranking factor only)
    if (target.region && target.region !== 'ANY') {
      const screenW = snapshot.screen.w || 1080;
      const screenH = snapshot.screen.h || 2400;
      const cx = el.centerX;
      const cy = el.centerY;

      const isTop = cy <= screenH * 0.38;
      const isBottom = cy >= screenH * 0.62;
      const isLeft = cx <= screenW * 0.45;
      const isRight = cx >= screenW * 0.55;
      const isCenter = !isTop && !isBottom && cx >= screenW * 0.15 && cx <= screenW * 0.85;

      let matchesRegion = false;
      let violatesRegion = false;

      switch (target.region) {
        case 'TOP_LEFT':
          matchesRegion = isTop && isLeft;
          violatesRegion = isBottom || isRight;
          break;
        case 'TOP_RIGHT':
          matchesRegion = isTop && isRight;
          violatesRegion = isBottom || isLeft;
          break;
        case 'TOP':
          matchesRegion = isTop;
          violatesRegion = isBottom;
          break;
        case 'BOTTOM':
          matchesRegion = isBottom;
          violatesRegion = isTop;
          break;
        case 'BOTTOM_LEFT':
          matchesRegion = isBottom && isLeft;
          violatesRegion = isTop || isRight;
          break;
        case 'BOTTOM_RIGHT':
          matchesRegion = isBottom && isRight;
          violatesRegion = isTop || isLeft;
          break;
        case 'CENTER':
          matchesRegion = isCenter;
          violatesRegion = isTop || isBottom;
          break;
      }

      if (matchesRegion) {
        regionScore += 25;
        // Corner proximity bonus for exact header/footer corner placement
        if (target.region === 'TOP_RIGHT' && cy <= screenH * 0.18 && cx >= screenW * 0.75) {
          regionScore += 20;
          reasons.push('Extreme TOP_RIGHT corner alignment bonus');
        } else if (target.region === 'TOP_LEFT' && cy <= screenH * 0.18 && cx <= screenW * 0.25) {
          regionScore += 20;
          reasons.push('Extreme TOP_LEFT corner alignment bonus');
        } else if (target.region === 'BOTTOM_RIGHT' && cy >= screenH * 0.82 && cx >= screenW * 0.75) {
          regionScore += 20;
          reasons.push('Extreme BOTTOM_RIGHT corner alignment bonus');
        } else if (target.region === 'BOTTOM_LEFT' && cy >= screenH * 0.82 && cx <= screenW * 0.25) {
          regionScore += 20;
          reasons.push('Extreme BOTTOM_LEFT corner alignment bonus');
        }
        reasons.push(`Element matches region ${target.region}`);
      } else if (violatesRegion) {
        penalties += 45;
        reasons.push(`Element violates region ${target.region}`);
      }
    }

    // 6. Actionable Bonus
    if (el.clickable) {
      actionableBonus += 20;
    } else if (el.actionableAncestorId) {
      actionableBonus += 15;
      reasons.push('Linked actionable ancestor');
    }

    const totalScore = Math.max(
      0,
      textScore + descScore + resRoleScore + classKindScore + regionScore + actionableBonus - penalties
    );

    // 7. Foreground Layer Depth Evaluation
    let inForegroundLayer = false;
    let layerDepth = 0;
    if (snapshot.foregroundLayers && snapshot.foregroundLayers.length > 0) {
      for (const layer of snapshot.foregroundLayers) {
        if (layer.elementIds.includes(el.id)) {
          inForegroundLayer = true;
          layerDepth = Math.max(layerDepth, layer.depth);
        } else {
          const [lx1, ly1, lx2, ly2] = layer.bounds;
          const [ex1, ey1, ex2, ey2] = el.bounds;
          if (ex1 >= lx1 - 15 && ey1 >= ly1 - 15 && ex2 <= lx2 + 15 && ey2 <= ly2 + 15) {
            inForegroundLayer = true;
            layerDepth = Math.max(layerDepth, layer.depth);
          }
        }
      }
    }

    return {
      elementId: el.id,
      element: el,
      totalScore,
      inForegroundLayer,
      layerDepth,
      breakdown: {
        textMatch: textScore,
        descMatch: descScore,
        resourceIdRoleMatch: resRoleScore,
        classKindMatch: classKindScore,
        regionMatch: regionScore,
        actionableBonus,
        penalties,
      },
      reasons,
    };
  }

  /**
   * Resolves the clickable target element (using actionable ancestor if original is not clickable).
   */
  private static resolveActionableTarget(element: UiElement, snapshot: ScreenSnapshot): UiElement {
    if (element.clickable) {
      return element;
    }
    if (element.actionableAncestorId) {
      const ancestor = snapshot.elements.find((el) => el.id === element.actionableAncestorId);
      if (ancestor) return ancestor;
    }
    return element;
  }

  /**
   * Queries Gemini with Set-of-Marks annotated image and candidate metadata.
   */
  private static async queryAiSetOfMarks(
    aiClient: any,
    model: string,
    target: Target,
    candidates: UiElement[],
    annotatedBase64Image: string
  ): Promise<{ elementId: string | null; confidence: number; reason: string } | null> {
    const candidateList = candidates.map((c, idx) => ({
      markNumber: idx + 1,
      elementId: c.id,
      className: c.className,
      text: c.text,
      contentDescription: c.contentDescription,
      resourceId: c.resourceId,
      bounds: c.bounds,
    }));

    const prompt = `Görseldeki numaralı işaretli kutular (Set-of-Marks) ve aşağıdaki aday elemanlar arasından, hedeflenen bileşeni seç.

HEDEF TANIMI:
- Kind: ${target.kind}
- Role: ${target.role}
- Label: "${target.label || ''}"
- Synonyms: ${JSON.stringify(target.synonyms || [])}
- Region: ${target.region}
- ScreenContext: "${target.screenContext || ''}"
- InDialog: ${target.inDialog ? 'true' : 'false'}

ADAY ELEMANLAR:
${JSON.stringify(candidateList, null, 2)}

KURALLAR:
1. Yalnızca yukarıdaki listede yer alan geçerli bir 'elementId' döndür.
2. Eğer hiçbir aday hedefle uyuşmuyorsa 'elementId: null' döndür.
3. 'confidence' değerini 0.0 ile 1.0 arasında ver.
4. 'reason' alanında neden bu elemanı seçtiğini kısaca açıkla.`;

    const response = await aiClient.models.generateContent({
      model,
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType: 'image/png',
                data: annotatedBase64Image,
              },
            },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
      },
    });

    const raw = response.text || '';
    try {
      const json = JSON.parse(raw);
      return {
        elementId: json.elementId || null,
        confidence: typeof json.confidence === 'number' ? json.confidence : 0.7,
        reason: json.reason || 'AI Set-of-Marks selection',
      };
    } catch {
      return null;
    }
  }

  /**
   * Last-resort Visual Resolution using Gemini Multimodal for opaque WebViews or custom canvas views.
   * Prompts Gemini to locate the target coordinates visually from the screenshot.
   */
  public static async resolveVisual(
    target: Target,
    snapshot: ScreenSnapshot,
    options?: ResolveOptions,
    webRegion?: WebRegion
  ): Promise<ResolveResult> {
    const screenshotHash = snapshot.xmlHash || snapshot.fingerprint || (snapshot.screenshotBase64 ? snapshot.screenshotBase64.substring(0, 40) : 'snap');
    const visualCacheKey = `${screenshotHash}_${JSON.stringify(target)}`;

    if (this.visualCache.has(visualCacheKey)) {
      return this.visualCache.get(visualCacheKey)!;
    }

    if (!snapshot.screenshotBase64 && !snapshot.screenshotPath) {
      return {
        found: false,
        element: null,
        resolutionType: 'NONE',
        decision: {
          target,
          scope: 'ALL',
          candidateCount: 0,
          candidates: [],
          winner: null,
          usedAi: false,
          reason: 'VISUAL_RESOLUTION_UNAVAILABLE: No screenshot available in snapshot for visual resolution.',
          timestamp: Date.now(),
        },
        confidence: 0,
      };
    }

    try {
      const aiClient = options?.aiClient || createGeminiClient();
      if (!aiClient) {
        return {
          found: false,
          element: null,
          resolutionType: 'NONE',
          decision: {
            target,
            scope: 'ALL',
            candidateCount: 0,
            candidates: [],
            winner: null,
            usedAi: false,
            reason: 'VISUAL_RESOLUTION_UNAVAILABLE: Gemini AI client not configured.',
            timestamp: Date.now(),
          },
          confidence: 0,
        };
      }

      const modelName = options?.model || getGeminiModel();

      const screenshotBase64 = snapshot.screenshotBase64;
      if (!screenshotBase64) {
        throw new Error('Screenshot base64 is missing');
      }

      // Clean base64 header if present
      const cleanBase64 = screenshotBase64.replace(/^data:image\/[a-zA-Z]+;base64,/, '');

      const prompt = `You are an expert Android UI visual test agent.
A user interface element rendered inside an opaque WebView, custom canvas, or foreground overlay needs to be located visually from the screenshot.

Target specification:
- Kind: ${target.kind}
- Role: ${target.role || 'NONE'}
- Label / Text: "${target.label || ''}"
- Synonyms: ${target.synonyms ? JSON.stringify(target.synonyms) : '[]'}
- Region hint: ${target.region || 'ANY'}
- inDialog: ${target.inDialog ? 'true (TARGET IS INSIDE A MODAL POPUP / CONFIRMATION DIALOG VISIBLE ON SCREEN)' : 'false'}
${webRegion ? `- Web View Bounding Box (Screen coords [x1, y1, x2, y2]): [${webRegion.bounds.join(', ')}]` : ''}

Screen dimensions: ${snapshot.screen.w} x ${snapshot.screen.h} pixels.

INSPECTION INSTRUCTIONS:
1. Determine if there is an active foreground modal, confirmation popup, bottom sheet, or card container on top of the background.
2. If an active foreground modal/card is present, locate the target element INSIDE that foreground container.
3. Locate the target element visually. Return the bounding box coordinates [x1, y1, x2, y2] in exact screen pixels (where 0,0 is top-left and ${snapshot.screen.w},${snapshot.screen.h} is bottom-right).
4. If the element is NOT visible on screen, return found: false.

Return JSON adhering to this schema:
{
  "found": boolean,
  "box": [x1, y1, x2, y2] | null,
  "confidence": number between 0.0 and 1.0,
  "reason": "explanation of what was found visually"
}`;

      const response = await aiClient.models.generateContent({
        model: modelName,
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType: 'image/png',
                  data: cleanBase64,
                },
              },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              found: { type: 'BOOLEAN' },
              box: {
                type: 'ARRAY',
                items: { type: 'INTEGER' },
                description: '[x1, y1, x2, y2] bounding box in device screen pixels',
              },
              confidence: { type: 'NUMBER' },
              reason: { type: 'STRING' },
            },
            required: ['found', 'confidence', 'reason'],
          },
        },
      });

      const parsedText = response.text?.trim() || '{}';
      const parsed: { found: boolean; box: [number, number, number, number] | null; confidence: number; reason: string } =
        JSON.parse(parsedText);

      if (parsed.found && parsed.box && parsed.box.length === 4) {
        let [x1, y1, x2, y2] = parsed.box;

        // Check if box was returned in normalized 0-1000 scale (e.g. ymin, xmin, ymax, xmax or 0-1000 pixels)
        if (x1 <= 1000 && x2 <= 1000 && y1 <= 1000 && y2 <= 1000 && (snapshot.screen.w > 1000 || snapshot.screen.h > 1000)) {
          x1 = Math.round((x1 / 1000) * snapshot.screen.w);
          x2 = Math.round((x2 / 1000) * snapshot.screen.w);
          y1 = Math.round((y1 / 1000) * snapshot.screen.h);
          y2 = Math.round((y2 / 1000) * snapshot.screen.h);
        }

        const minX = Math.min(x1, x2);
        const maxX = Math.max(x1, x2);
        const minY = Math.min(y1, y2);
        const maxY = Math.max(y1, y2);

        const width = maxX - minX;
        const height = maxY - minY;
        const centerX = Math.round((minX + maxX) / 2);
        const centerY = Math.round((minY + maxY) / 2);

        // Validation:
        const insideScreen = minX >= 0 && minY >= 0 && maxX <= snapshot.screen.w && maxY <= snapshot.screen.h;
        const reasonableSize = width >= 15 && height >= 15 && width <= snapshot.screen.w * 0.98 && height <= snapshot.screen.h * 0.98;

        let insideWebRegion = true;
        if (webRegion) {
          const [wx1, wy1, wx2, wy2] = webRegion.bounds;
          insideWebRegion = centerX >= wx1 - 20 && centerY >= wy1 - 20 && centerX <= wx2 + 20 && centerY <= wy2 + 20;
        }

        if (insideScreen && reasonableSize && insideWebRegion && (parsed.confidence || 0) >= 0.5) {
          const visualElement: UiElement = {
            id: `visual_${Date.now()}`,
            text: target.label || '',
            contentDescription: target.label || '',
            resourceId: '',
            className: 'android.webkit.WebView.VisualElement',
            packageName: snapshot.packageName,
            clickable: true,
            enabled: true,
            focusable: true,
            focused: false,
            scrollable: false,
            selected: false,
            checked: false,
            bounds: [minX, minY, maxX, maxY],
            centerX,
            centerY,
            visible: true,
            role: target.kind === 'BUTTON' ? 'BUTTON' : target.kind === 'ICON' ? 'IMAGE' : 'TEXT',
          };

          const decision: DecisionRecord = {
            target,
            scope: target.inDialog ? 'DIALOG' : 'ALL',
            candidateCount: 1,
            candidates: [],
            winner: visualElement,
            winnerScore: Math.round((parsed.confidence || 0.8) * 100),
            resolutionType: 'VISUAL',
            visualBox: [minX, minY, maxX, maxY],
            usedAi: true,
            aiPrompt: prompt,
            aiResponse: {
              box: [minX, minY, maxX, maxY],
              confidence: parsed.confidence || 0.8,
              reason: parsed.reason,
            },
            reason: `VISUAL_MATCH: ${parsed.reason} (Box: [${minX}, ${minY}, ${maxX}, ${maxY}], Güven: ${Math.round((parsed.confidence || 0.8) * 100)}%)`,
            timestamp: Date.now(),
          };

          const res: ResolveResult = {
            found: true,
            element: visualElement,
            tapCoordinates: [centerX, centerY],
            visualBox: [minX, minY, maxX, maxY],
            resolutionType: 'VISUAL',
            decision,
            confidence: parsed.confidence || 0.8,
          };
          this.visualCache.set(visualCacheKey, res);
          return res;
        } else {
          console.warn('[RESOLVER:VISUAL_INVALID_BOX]', { box: [minX, minY, maxX, maxY], insideScreen, reasonableSize, insideWebRegion });
        }
      }

      const failRes: ResolveResult = {
        found: false,
        element: null,
        resolutionType: 'VISUAL',
        decision: {
          target,
          scope: target.inDialog ? 'DIALOG' : 'ALL',
          candidateCount: 0,
          candidates: [],
          winner: null,
          resolutionType: 'VISUAL',
          usedAi: true,
          reason: `VISUAL_NOT_FOUND: ${parsed.reason || 'Element visually not detected inside WebView'}`,
          timestamp: Date.now(),
        },
        confidence: parsed.confidence || 0,
      };
      this.visualCache.set(visualCacheKey, failRes);
      return failRes;
    } catch (err: any) {
      console.warn('[RESOLVER:VISUAL_ERROR]', err);
      return {
        found: false,
        element: null,
        resolutionType: 'VISUAL',
        decision: {
          target,
          scope: 'ALL',
          candidateCount: 0,
          candidates: [],
          winner: null,
          resolutionType: 'VISUAL',
          usedAi: true,
          reason: `VISUAL_ERROR: ${err.message || err}`,
          timestamp: Date.now(),
        },
        confidence: 0,
      };
    }
  }
}
