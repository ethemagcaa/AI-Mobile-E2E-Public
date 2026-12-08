import { ScreenModel, UIElement } from '../../types/inspector';
import { NativeElementIndex } from './nativeElementIndex';
import { UIStabilityDetector } from './uiStabilityDetector';
import { ScrollContainerAnalyzer, ScrollContainerInfo, ScrollDirection } from './scrollContainerAnalyzer';
import { normalizeTurkishText } from '../excelService';
import { SemanticTargetGuard } from './semanticTargetGuard';

export interface KnownTargetEntry {
  bounds: [number, number, number, number];
  center: [number, number];
  strategy: string;
  successCount: number;
  lastUsedTimestamp: number;
}

export interface ScreenKnowledge {
  fingerprint: string;
  packageName: string;
  elementCount: number;
  elements: UIElement[];
  scrollContainers: ScrollContainerInfo[];
  knownTargets: Map<string, KnownTargetEntry>;
  scrollableContainerBounds: [number, number, number, number][];
  lastVisitedTimestamp: number;
}

export class ScreenMap {
  private static knowledgeBase: Map<string, ScreenKnowledge> = new Map();

  /**
   * Single analysis pipeline to build the enriched ScreenKnowledge from a ScreenModel.
   * Both ScreenInspectorPanel and TestRunnerEngine consume the output of this exact function.
   */
  static buildScreenMap(screen: ScreenModel, _index?: NativeElementIndex): ScreenKnowledge {
    return this.registerScreen(screen, _index);
  }

  /**
   * Registers a fresh screen snapshot and indexes its scrollable containers via unified ScrollContainerAnalyzer.
   */
  static registerScreen(screen: ScreenModel, _index?: NativeElementIndex): ScreenKnowledge {
    const fingerprint = UIStabilityDetector.computeFingerprint(screen);
    const scrollContainers = ScrollContainerAnalyzer.analyzeScreen(screen);
    const scrollableBounds: [number, number, number, number][] = scrollContainers.map((c) => c.bounds);

    let entry = this.knowledgeBase.get(fingerprint);
    if (!entry) {
      entry = {
        fingerprint,
        packageName: screen.packageName || '',
        elementCount: screen.elementCount,
        elements: screen.elements || [],
        scrollContainers,
        knownTargets: new Map(),
        scrollableContainerBounds: scrollableBounds,
        lastVisitedTimestamp: Date.now(),
      };
      this.knowledgeBase.set(fingerprint, entry);
    } else {
      entry.packageName = screen.packageName || entry.packageName;
      entry.elementCount = screen.elementCount;
      entry.elements = screen.elements || entry.elements;
      entry.scrollContainers = scrollContainers;
      entry.scrollableContainerBounds = scrollableBounds;
      entry.lastVisitedTimestamp = Date.now();
    }

    return entry;
  }

  /**
   * Returns all scrollable containers for the screen via the unified ScrollContainerAnalyzer.
   */
  static getScrollContainers(screen: ScreenModel): ScrollContainerInfo[] {
    return ScrollContainerAnalyzer.analyzeScreen(screen);
  }

  /**
   * Fast-Path: Finds the exact scroll container by sectionContext matching Turkish-normalized semanticContext or headingText.
   * "MİSAFİR İŞLEMLER" == "Misafir İşlemler" => EXACT_NORMALIZED_MATCH
   */
  static findScrollContainerBySemanticContext(
    screen: ScreenModel,
    sectionContext: string,
    preferredDirection?: ScrollDirection
  ): { container: ScrollContainerInfo; matchType: 'EXACT_SEMANTIC' | 'EXACT_HEADING' | 'SUBSTRING' } | null {
    const containers = this.getScrollContainers(screen);
    const normReq = normalizeTurkishText(sectionContext).trim();

    const toUnicodeDebug = (str: string) =>
      Array.from(str)
        .map((ch) => `${ch}(U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')})`)
        .join(' ');

    console.log(
      `[SECTION:DEBUG_LOOKUP] sectionContext raw="${sectionContext}" norm="${normReq}" codePoints=[${toUnicodeDebug(
        sectionContext
      )}]`
    );

    containers.forEach((c, idx) => {
      const cNorm = normalizeTurkishText(c.semanticContext).trim();
      const hNorm = c.headingText ? normalizeTurkishText(c.headingText).trim() : '';
      const isSemanticEqual = cNorm === normReq;
      const isHeadingEqual = hNorm === normReq;
      console.log(
        `[SECTION:DEBUG_CONTAINER] #${idx} bounds=[${c.bounds.join(',')}] dir=${c.inferredDirection} rawSemantic="${
          c.semanticContext
        }" normSemantic="${cNorm}" codePoints=[${toUnicodeDebug(
          c.semanticContext
        )}] | isSemanticEqual=${isSemanticEqual} isHeadingEqual=${isHeadingEqual}`
      );
    });

    if (!normReq || containers.length === 0) {
      return null;
    }

    // 1. EXACT NORMALIZED SEMANTIC CONTEXT MATCH
    const exactSemanticMatches = containers.filter(
      (c) => normalizeTurkishText(c.semanticContext).trim() === normReq
    );

    if (exactSemanticMatches.length === 1) {
      console.log(
        `[SECTION:EXACT_MATCH] Matched: "${exactSemanticMatches[0].semanticContext}" | Source: EXACT_SEMANTIC | Direction: ${exactSemanticMatches[0].inferredDirection} | Bounds: [${exactSemanticMatches[0].bounds.join(', ')}]`
      );
      return { container: exactSemanticMatches[0], matchType: 'EXACT_SEMANTIC' };
    } else if (exactSemanticMatches.length > 1) {
      if (preferredDirection) {
        const dirMatch = exactSemanticMatches.find((c) => c.inferredDirection === preferredDirection);
        if (dirMatch) {
          console.log(
            `[SECTION:EXACT_MATCH] Matched: "${dirMatch.semanticContext}" | Source: EXACT_SEMANTIC_DIR | Direction: ${dirMatch.inferredDirection} | Bounds: [${dirMatch.bounds.join(', ')}]`
          );
          return { container: dirMatch, matchType: 'EXACT_SEMANTIC' };
        }
      }
      console.log(
        `[SECTION:EXACT_MATCH] Matched: "${exactSemanticMatches[0].semanticContext}" | Source: EXACT_SEMANTIC_FIRST | Direction: ${exactSemanticMatches[0].inferredDirection} | Bounds: [${exactSemanticMatches[0].bounds.join(', ')}]`
      );
      return { container: exactSemanticMatches[0], matchType: 'EXACT_SEMANTIC' };
    }

    // 2. EXACT NORMALIZED HEADING MATCH
    const exactHeadingMatches = containers.filter(
      (c) => c.headingText && normalizeTurkishText(c.headingText).trim() === normReq
    );

    if (exactHeadingMatches.length === 1) {
      console.log(
        `[SECTION:EXACT_MATCH] Matched: "${exactHeadingMatches[0].semanticContext}" | Source: EXACT_HEADING | Direction: ${exactHeadingMatches[0].inferredDirection} | Bounds: [${exactHeadingMatches[0].bounds.join(', ')}]`
      );
      return { container: exactHeadingMatches[0], matchType: 'EXACT_HEADING' };
    } else if (exactHeadingMatches.length > 1) {
      if (preferredDirection) {
        const dirMatch = exactHeadingMatches.find((c) => c.inferredDirection === preferredDirection);
        if (dirMatch) {
          console.log(
            `[SECTION:EXACT_MATCH] Matched: "${dirMatch.semanticContext}" | Source: EXACT_HEADING_DIR | Direction: ${dirMatch.inferredDirection} | Bounds: [${dirMatch.bounds.join(', ')}]`
          );
          return { container: dirMatch, matchType: 'EXACT_HEADING' };
        }
      }
      console.log(
        `[SECTION:EXACT_MATCH] Matched: "${exactHeadingMatches[0].semanticContext}" | Source: EXACT_HEADING_FIRST | Direction: ${exactHeadingMatches[0].inferredDirection} | Bounds: [${exactHeadingMatches[0].bounds.join(', ')}]`
      );
      return { container: exactHeadingMatches[0], matchType: 'EXACT_HEADING' };
    }

    // 3. SUBSTRING / INCLUSION MATCH (e.g. "Misafir İşlemler Bölümü" vs "Misafir İşlemler")
    const substringMatches = containers.filter((c) => {
      const cNorm = normalizeTurkishText(c.semanticContext).trim();
      const hNorm = c.headingText ? normalizeTurkishText(c.headingText).trim() : '';
      return (
        (cNorm.length >= 3 && (cNorm.includes(normReq) || normReq.includes(cNorm))) ||
        (hNorm.length >= 3 && (hNorm.includes(normReq) || normReq.includes(hNorm)))
      );
    });

    if (substringMatches.length > 0) {
      if (preferredDirection) {
        const dirMatch = substringMatches.find((c) => c.inferredDirection === preferredDirection);
        if (dirMatch) {
          console.log(
            `[SECTION:EXACT_MATCH] Matched: "${dirMatch.semanticContext}" | Source: SUBSTRING_DIR | Direction: ${dirMatch.inferredDirection} | Bounds: [${dirMatch.bounds.join(', ')}]`
          );
          return { container: dirMatch, matchType: 'SUBSTRING' };
        }
      }
      console.log(
        `[SECTION:EXACT_MATCH] Matched: "${substringMatches[0].semanticContext}" | Source: SUBSTRING_FIRST | Direction: ${substringMatches[0].inferredDirection} | Bounds: [${substringMatches[0].bounds.join(', ')}]`
      );
      return { container: substringMatches[0], matchType: 'SUBSTRING' };
    }

    console.log(`[SECTION:DEBUG_LOOKUP] No matching container found for normReq="${normReq}"`);
    return null;
  }

  /**
   * Fast-Path: Checks if target already exists in screen hierarchy and identifies its owning scroll container.
   */
  static findTargetOwningContainer(screen: ScreenModel, targetQuery: string): ScrollContainerInfo | null {
    const containers = this.getScrollContainers(screen);
    const normTarget = normalizeTurkishText(targetQuery).trim();

    if (!normTarget || containers.length === 0) {
      return null;
    }

    for (const c of containers) {
      const matchingChild = c.children.find((child) => {
        const rawKey = child.text || child.contentDescription || '';
        const cText = normalizeTurkishText(rawKey).trim();
        if (cText.length < 3) return false;
        if (!SemanticTargetGuard.validateProposal(targetQuery, rawKey).allowed) return false;
        return cText === normTarget || cText.includes(normTarget) || normTarget.includes(cText);
      });

      if (matchingChild) {
        return c;
      }
    }

    return null;
  }

  /**
   * Records a successfully resolved action target for fast runtime reuse.
   */
  static recordSuccessfulAction(
    screen: ScreenModel,
    targetQuery: string,
    bounds: [number, number, number, number],
    strategy: string
  ): void {
    const fingerprint = UIStabilityDetector.computeFingerprint(screen);
    const knowledge = this.knowledgeBase.get(fingerprint);
    if (!knowledge) return;

    const normQ = targetQuery.trim().toLowerCase();
    const existing = knowledge.knownTargets.get(normQ);

    const center: [number, number] = [
      Math.round((bounds[0] + bounds[2]) / 2),
      Math.round((bounds[1] + bounds[3]) / 2),
    ];

    knowledge.knownTargets.set(normQ, {
      bounds,
      center,
      strategy,
      successCount: (existing?.successCount || 0) + 1,
      lastUsedTimestamp: Date.now(),
    });
  }

  /**
   * Retrieves a verified target for the current screen fingerprint.
   */
  static getKnownTarget(screen: ScreenModel, targetQuery: string): KnownTargetEntry | undefined {
    const fingerprint = UIStabilityDetector.computeFingerprint(screen);
    const knowledge = this.knowledgeBase.get(fingerprint);
    if (!knowledge) return undefined;

    const normQ = targetQuery.trim().toLowerCase();
    return knowledge.knownTargets.get(normQ);
  }

  /**
   * Clears screen knowledge base on test suite initialization.
   */
  static clear(): void {
    this.knowledgeBase.clear();
  }
}

