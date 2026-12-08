import { invoke } from '@tauri-apps/api/core';
import { ScreenModel, UIElement } from '../../types/inspector';
import { normalizeTurkishText } from '../excelService';
import { UIStabilityDetector } from './uiStabilityDetector';
import { telemetryService } from './telemetryService';
import { ScrollContainerAnalyzer, ScrollContainerInfo, ScrollDirection } from './scrollContainerAnalyzer';
import { ScreenMap } from './screenMap';
import { NativeElementIndex } from './nativeElementIndex';
import { SemanticNativeResolver } from './semanticNativeResolver';

export interface ContainerBounds {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface DetectedContainer {
  name: string;
  bounds: [number, number, number, number];
  isScrollable: boolean;
  elementCount: number;
  childElements: UIElement[];
  rawContainer?: ScrollContainerInfo;
  score?: number;
  source?: 'TARGET_OWNER' | 'INSPECTOR_EXACT_MATCH' | 'INSPECTOR_HEADING_MATCH' | 'SEMANTIC_RANKING';
}

export interface ContainerCandidateEvaluation {
  container: ScrollContainerInfo;
  score: number;
  evidence: string[];
  penalties: string[];
  isTargetOwner: boolean;
  hasTargetDescendant: boolean;
  summary: string;
}

export type TargetKind = 'TEXT' | 'BUTTON' | 'ICON' | 'INPUT' | 'CARD' | 'DIALOG_ACTION' | 'NAVIGATION' | 'UNKNOWN';
export type SemanticRole = 'CLOSE' | 'BACK' | 'SEARCH' | 'SUBMIT' | 'CANCEL' | 'INPUT_FIELD' | 'GENERAL';

export interface ExtractedTargetIntent {
  target: string;
  targetKind: TargetKind;
  semanticRole: SemanticRole;
  sectionContext?: string;
  screenContext?: string;
  action: 'FIND_AND_TAP' | 'TAP' | 'TYPE' | 'SWIPE' | 'WAIT' | 'BACK' | 'HOME' | 'CLOSE';
  explorationAllowed: boolean;
  searchStrategy: 'DIRECT' | 'HORIZONTAL_IF_NEEDED' | 'VERTICAL_IF_NEEDED';
  confidence: number;
}

export interface ScrollContainerSwipeResult {
  success: boolean;
  status: 'SWIPE_EFFECT_CONFIRMED' | 'SWIPE_NO_EFFECT';
  adbCommand: string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  durationMs: number;
  beforeScreen: ScreenModel;
  afterScreen: ScreenModel;
  verification: SwipeMovementVerification;
  settleDurationMs: number;
  reason: string;
}

const GENERIC_UI_LABELS = new Set([
  '',
  'view',
  'framelayout',
  'linearlayout',
  'recyclerview',
  'scrollview',
  'relativelayout',
  'viewgroup',
  'imageview',
  'button',
  'textview',
  'cardview',
  'viewpager',
  'viewpager2',
  'horizontallinearlayout',
  'verticallinearlayout',
  'scrollable container',
]);

export interface SwipeMovementVerification {
  moved: boolean;
  differenceCount: number;
  beforeSample: string[];
  afterSample: string[];
  movingChildren?: { label: string; beforeX: number; afterX: number; deltaX: number }[];
  reason: string;
}

export interface CarouselExplorationResult {
  found: boolean;
  element?: UIElement;
  confidence: number;
  totalSwipes: number;
  finalScreen: ScreenModel;
  strategy: string;
  message: string;
  selectedContainer?: ScrollContainerInfo;
}

export class ContainerExplorer {
  /**
   * Intent Sanity Validator: Rejects incomplete tokens, single-letter parser fragments, or stopwords.
   */
  static isValidSemanticToken(token: string | undefined): boolean {
    if (!token) return false;
    const t = token.trim();
    if (t.length < 2) return false;

    // Corrupted fragments / stopwords / parser artifacts
    const invalidFragments = new Set([
      'b', 'u', 'ü', 'nü', 'nin', 'nın', 'un', 'ün', 'e', 'a', 'de', 'da', 'te', 'ta',
      'ü bul', 'u bul', 'nü bul', 'nu bul', 'ni bul', 'nı bul',
      'bul', 'tıkla', 'tikla', 've tıkla', 've bas', 'bas', 'seç', 'sec', 'dokun',
      'butonuna', 'butonu', 'seçeneğini', 'secenegini', 'seçeneği', 'secenegi',
      'alanını', 'alanı', 'ekranında', 'sayfasında', 'bölümünü', 'bölümünde',
      'üzerinde', 'arasından', 'seçenekler', 'seçenekler arasından', 'bu bölümdeki',
      'ü bul ve tıkla', 'u bul ve tıkla', 'bul ve tıkla'
    ]);

    const norm = normalizeTurkishText(t);
    if (invalidFragments.has(norm)) return false;

    // Reject single trailing letter like "Misafir İşlemler b"
    if (/\s+[a-zçğıöşü]$/i.test(t)) return false;

    // Reject if it's purely punctuation or non-alphanumeric
    if (!/[a-zA-Z0-9çğıöşüÇĞİÖŞÜ]/.test(t)) return false;

    return true;
  }

  /**
   * Cleans trailing or leading parser debris and grammatical artifacts from an extracted phrase.
   */
  static cleanSemanticToken(token: string): string {
    let t = token.trim();
    // Strip leading / trailing quotes & punctuation
    t = t.replace(/^["'«“’`]+/, '').replace(/["'»”’`]+$/, '').replace(/^[.,;:\s]+/, '').replace(/[.,;:\s]+$/, '').trim();
    // Strip leading grammatical artifacts like "ü ", "u ", "nü ", "nu ", "ni ", "nı "
    t = t.replace(/^(?:ü|u|nü|nu|ni|nı)\s+/i, '').trim();
    // Strip trailing single hanging letters (e.g. "Misafir İşlemler b" -> "Misafir İşlemler")
    t = t.replace(/\s+[a-zçğıöşü]$/i, '').trim();
    // Clean again
    t = t.replace(/^["'«“’`]+/, '').replace(/["'»”’`]+$/, '').replace(/^[.,;:\s]+/, '').replace(/[.,;:\s]+$/, '').trim();
    return t;
  }

  /**
   * Sentence-Level Semantic Intent Parser.
   * Extracts sectionContext, screenContext, clean target, action, and searchStrategy from natural language test steps.
   * 
   * Example Case 2:
   * "Ana ekranda Misafir İşlemler bölümünü bul. Bu bölümdeki seçenekler arasından Ekspres Sipariş seçeneğini bul ve tıkla.
   *  Seçenek ekranda görünmüyorsa Misafir İşlemler seçenekleri üzerinde sağa veya sola kaydırarak ara."
   * -> { target: "Ekspres Sipariş", sectionContext: "Misafir İşlemler", action: "FIND_AND_TAP", searchStrategy: "HORIZONTAL_IF_NEEDED", explorationAllowed: true, confidence: 0.98 }
   * 
   * Example Case 3:
   * "Ekspres Sipariş ekranında Başla butonuna tıklanır."
   * -> { target: "Başla", screenContext: "Ekspres Sipariş", action: "TAP", searchStrategy: "DIRECT", explorationAllowed: false, confidence: 0.98 }
   */
  static extractSectionAndTarget(text: string): ExtractedTargetIntent {
    const raw = text.trim();
    const norm = normalizeTurkishText(raw);

    let sectionContext: string | undefined;
    let screenContext: string | undefined;
    let target: string | undefined;
    let action: 'FIND_AND_TAP' | 'TAP' | 'TYPE' | 'SWIPE' | 'WAIT' | 'BACK' | 'HOME' = 'FIND_AND_TAP';
    let explorationAllowed = false;
    let searchStrategy: 'DIRECT' | 'HORIZONTAL_IF_NEEDED' | 'VERTICAL_IF_NEEDED' = 'DIRECT';

    // 1. Check for search strategy / exploration intent
    if (
      norm.includes('kaydirarak ara') ||
      norm.includes('kaydırma yaparak') ||
      norm.includes('kaydirma yaparak') ||
      norm.includes('gorunmuyorsa') ||
      norm.includes('görünmüyorsa') ||
      norm.includes('bulunamiyorsa') ||
      norm.includes('bulunamıyorsa') ||
      norm.includes('degilse') ||
      norm.includes('değilse') ||
      norm.includes('yoksa')
    ) {
      explorationAllowed = true;
      searchStrategy = 'HORIZONTAL_IF_NEEDED';
    }

    // 2. Sentence-level analysis (split by sentence boundary . ! ? ; or newline)
    const sentences = raw.split(/(?<=[.?!;])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

    for (const sentence of sentences) {
      // A) Screen Context Extraction from Sentence:
      // e.g. "Ekspres Sipariş ekranında Başla butonuna tıklanır." -> "Ekspres Sipariş"
      if (!screenContext) {
        const screenMatch = sentence.match(
          /(?:mevcut\s+)?([A-ZÇĞİÖŞÜa-zçğıöşü0-9\s]+?)\s+(?:ekranında|ekranındaki|ekranı|sayfasında|sayfasındaki|sayfası)/i
        );
        if (screenMatch && screenMatch[1]) {
          const cand = this.cleanSemanticToken(screenMatch[1].replace(/^(?:ana\s+ekranda|ana\s+sayfa(?:da)?|ekranda|mevcut\s+ekranda)\s*/i, ''));
          if (this.isValidSemanticToken(cand) && cand.toLowerCase() !== 'ana') {
            screenContext = cand;
          }
        }
      }

      // B) Section Context Extraction from Sentence (excluding input field phrases like "giriş alanı"):
      // e.g. "Ana ekranda Misafir İşlemler bölümünü bul." -> "Misafir İşlemler"
      if (!sectionContext) {
        const sectionMatch = sentence.match(
          /(?:ana\s+ekranda|ana\s+sayfa(?:da)?|ekranda|mevcut\s+ekranda)?\s*([A-ZÇĞİÖŞÜa-zçğıöşü0-9\s]+?)\s+(?:bölümünü|bölümünde|bölümündeki|bölümü|alanını|alanında|alanındaki|alanı|sekmesini|sekmesinde|sekmesi|kısmını|kısmında|kısmı|menüsünü|menüsünde|menüsü)\s*(?:bul|aç|gör|seç|$)/i
        );
        if (sectionMatch && sectionMatch[1]) {
          let cand = sectionMatch[1]
            .replace(/^(?:.*?\s+(?:ekranında|ekranındaki|sayfasında|sayfasındaki)\s+)/i, '')
            .replace(/^(?:ana\s+ekranda|ana\s+sayfa(?:da)?|ekranda|mevcut\s+ekranda)\s*/i, '')
            .trim();
          cand = this.cleanSemanticToken(cand);
          const normCand = normalizeTurkishText(cand);
          if (!normCand.endsWith('giris') && !normCand.includes('giris alani') && !normCand.includes('metin alani') && this.isValidSemanticToken(cand)) {
            sectionContext = cand;
          }
        }
      }

      // C) Target & Action Extraction from Sentence:
      // e.g. "Bu bölümdeki seçenekler arasından Ekspres Sipariş seçeneğini bul ve tıkla." -> "Ekspres Sipariş"
      // e.g. "Başla butonuna tıklanır." -> "Başla"
      // e.g. "GSM numarası giriş alanını bul." -> "GSM numarası"
      if (!target) {
        const targetMatch = sentence.match(
          /(?:bu\s+(?:bölümdeki|alandaki|sekmedeki)\s+)?(?:seçenekler\s+arasından|arasından|içinden)?\s*([A-ZÇĞİÖŞÜa-zçğıöşü0-9\s]+?)\s+(?:seçeneğini|secenegini|seçeneğine|secenegine|seçeneği|secenegi|butonunu|butonuna|butonu|kartını|kartini|kartına|kartina|kartı|karti|öğesini|ogesini|öğesine|ogesine|öğesi|ogesi|linkini|linkine|linki|giriş alanını|giris alanini|giriş alanına|alanını|alanına|alanı)\s*(?:bul\s+ve\s+tıkla|bul\s+ve\s+bas|tıklanır|tiklanir|tıkla|tikla|basılır|basilir|bas|seçilir|secilir|seç|dokunulur|dokun|bul|açılır|aç|$)/i
        );
        if (targetMatch && targetMatch[1]) {
          let cand = targetMatch[1].trim();
          cand = cand
            .replace(/^(?:bu\s+bölümdeki|bu\s+alandaki|seçenekler\s+arasından|arasından|içinden)\s+/i, '')
            .replace(/^(?:.*?\s+(?:ekranında|ekranındaki|sayfasında|sayfasındaki)\s+)/i, '')
            .replace(/^(?:ana\s+ekranda|ekranda|mevcut\s+ekranda)\s+/i, '')
            .trim();
          cand = this.cleanSemanticToken(cand);
          if (this.isValidSemanticToken(cand)) {
            target = cand;
          }
        }
      }
    }

    // 3. Whole-phrase fallbacks if sentence parsing did not capture target
    if (!target) {
      const directMatch = raw.match(
        /([A-ZÇĞİÖŞÜa-zçğıöşü0-9\s]+?)(?:'?[a-zçğıöşü]{1,3})?\s+(?:butonuna|seçeneğine|kartına|linkine|alanına)?\s*(?:bul\s+ve\s+tıkla|tıklanır|tiklanir|tıkla|tikla|basılır|basilir|bas|seçilir|secilir|seç|dokunulur|dokun)/i
      );
      if (directMatch && directMatch[1]) {
        let cand = directMatch[1]
          .replace(/^(?:ana\s+ekranda|ekranda|bu\s+bölümdeki|seçenekler\s+arasından|arasından)\s+/i, '')
          .replace(/^(?:.*?\s+(?:ekranında|ekranındaki|sayfasında|sayfasındaki)\s+)/i, '')
          .trim();
        cand = this.cleanSemanticToken(cand);
        if (this.isValidSemanticToken(cand)) {
          target = cand;
        }
      }
    }

    // Fallback cleanup if still no clean target
    if (!target || !this.isValidSemanticToken(target)) {
      target = this.cleanSemanticToken(
        raw
          .replace(/(?:seçenekler arasından|secenekler arasindan|arasından|arasindan)\s+/gi, '')
          .replace(/(?:seçeneğini|secenegini|seçeneği|secenegi|kartını|kartini|kartı|karti|butonunu|butonu|öğesini|ogesini|linkini|linki|giriş alanını|giris alanini|alanını|alanini)\s+(?:bul\s+ve\s+tıkla|bul\s+ve\s+bas|bul|tıkla|tikla|bas|seç|sec|dokun)/gi, '')
          .replace(/(?:tıklanır|tiklanir|basılır|basilir|seçilir|secilir|açılır|acilir|bulunur)/gi, '')
          .replace(/(?:bul\s+ve\s+tıkla|bul\s+ve\s+bas|tıkla|tikla|bas|seç|sec)/gi, '')
          .replace(/(?:butonuna|secenegine|kartina|alanina|linkine)\s*$/gi, '')
      );
    }

    // 4. TargetKind & SemanticRole & Action determination
    let targetKind: TargetKind = 'TEXT';
    let semanticRole: SemanticRole = 'GENERAL';

    const normTarget = normalizeTurkishText(target || raw);

    if (
      norm.includes('carpi') ||
      norm.includes('kapat') ||
      norm.includes('close') ||
      norm.includes(' x ') ||
      norm.endsWith(' x') ||
      normTarget === 'carpi' ||
      normTarget === 'kapat' ||
      normTarget === 'close' ||
      normTarget === 'x'
    ) {
      targetKind = 'ICON';
      semanticRole = 'CLOSE';
      action = 'TAP';
      explorationAllowed = false;
      searchStrategy = 'DIRECT';
    } else if (norm.includes('geri') || norm.includes('back') || normTarget === 'geri' || normTarget === 'back') {
      targetKind = 'NAVIGATION';
      semanticRole = 'BACK';
      action = 'BACK';
      explorationAllowed = false;
      searchStrategy = 'DIRECT';
    } else if (norm.includes('arama') || norm.includes('ara') || normTarget === 'ara' || normTarget === 'arama') {
      targetKind = 'ICON';
      semanticRole = 'SEARCH';
      action = 'TAP';
    } else if (norm.includes('gir') || norm.includes('yaz') || norm.includes('doldur') || norm.includes('alani') || norm.includes('alanina')) {
      targetKind = 'INPUT';
      semanticRole = 'INPUT_FIELD';
      action = 'TYPE';
      explorationAllowed = false;
      searchStrategy = 'DIRECT';
    } else if (norm.includes('vazgec') || norm.includes('iptal') || norm.includes('hayir')) {
      targetKind = 'DIALOG_ACTION';
      semanticRole = 'CANCEL';
      action = 'TAP';
    } else if (norm.includes('evet') || norm.includes('onayla') || norm.includes('tamam') || norm.includes('cikis')) {
      targetKind = 'DIALOG_ACTION';
      semanticRole = 'SUBMIT';
      action = 'TAP';
    } else if (
      norm.includes('buton') ||
      norm.includes('basla') ||
      norm.includes('giris yap') ||
      norm.includes('devam') ||
      norm.includes('gonder') ||
      normTarget.includes('basla') ||
      normTarget.includes('buton')
    ) {
      targetKind = 'BUTTON';
      semanticRole = 'SUBMIT';
      action = 'TAP';
    } else if (explorationAllowed || sectionContext) {
      targetKind = 'CARD';
      semanticRole = 'GENERAL';
      action = 'FIND_AND_TAP';
    } else if (norm.includes('kaydir') && !norm.includes('tikla') && !norm.includes('bas') && !norm.includes('sec')) {
      action = 'SWIPE';
    } else {
      action = 'TAP';
    }

    // 5. Final sanity validation on extracted intent
    const isTargetValid = this.isValidSemanticToken(target);
    const isSectionValid = !sectionContext || this.isValidSemanticToken(sectionContext);

    return {
      target: isTargetValid ? target! : raw,
      targetKind,
      semanticRole,
      sectionContext: isSectionValid ? sectionContext : undefined,
      screenContext: screenContext && this.isValidSemanticToken(screenContext) ? screenContext : undefined,
      action,
      explorationAllowed,
      searchStrategy,
      confidence: isTargetValid && isSectionValid ? 0.98 : 0.5,
    };
  }

  /**
   * Shared Physical Scroll Container Swipe Executor.
   * Single Source of Truth used by both ScreenInspectorPanel and TestRunnerEngine.
   */
  static async executeScrollContainerSwipe(
    deviceId: string,
    container: ScrollContainerInfo,
    direction: 'LEFT' | 'RIGHT',
    options?: {
      currentScreen?: ScreenModel;
      timeoutMs?: number;
      durationMs?: number;
      onLog?: (msg: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void;
    }
  ): Promise<ScrollContainerSwipeResult> {
    const log = (m: string, t: 'info' | 'success' | 'warning' | 'error' = 'info') => {
      if (options?.onLog) options.onLog(m, t, 'SWIPE');
      console.log(`[SHARED_SWIPE_EXECUTOR] ${m}`);
    };

    let beforeScreen = options?.currentScreen;
    if (!beforeScreen) {
      beforeScreen = await invoke<ScreenModel>('inspect_screen', { deviceId });
    }

    const coords = direction === 'LEFT' ? container.swipeLeftCoords : container.swipeRightCoords;
    const startX = coords.start[0];
    const startY = coords.start[1];
    const endX = coords.end[0];
    const endY = coords.end[1];
    const durationMs = options?.durationMs || 450;
    const adbCmd = `input swipe ${startX} ${startY} ${endX} ${endY} ${durationMs}`;

    log(`[SWIPE:REQUEST] container=[${container.bounds.join(', ')}] screen=${beforeScreen.screenWidth}x${beforeScreen.screenHeight} direction=${direction}`, 'info');
    log(`[SWIPE:EXECUTE] start=(${startX}, ${startY}) end=(${endX}, ${endY}) duration=${durationMs}ms`, 'info');
    log(`[SWIPE:ADB] ${adbCmd}`, 'info');

    try {
      await invoke('device_swipe', {
        deviceId,
        x1: startX,
        y1: startY,
        x2: endX,
        y2: endY,
        durationMs,
      });
    } catch (err: any) {
      log(`[SWIPE:ERROR] ${err.message || err}`, 'error');
    }

    // UI Stabilization
    const settle = await UIStabilityDetector.waitForSettle(deviceId, {
      type: 'WAIT_FOR_UI_STABLE',
      timeoutMs: options?.timeoutMs || 3500,
    });

    const freshScreen = settle.finalScreen;
    const verification = ContainerExplorer.verifySwipeMovement(
      beforeScreen,
      freshScreen,
      container.bounds
    );

    const status = verification.moved ? 'SWIPE_EFFECT_CONFIRMED' : 'SWIPE_NO_EFFECT';
    log(`[SWIPE:RESULT] ${status} - ${verification.reason}`, verification.moved ? 'success' : 'warning');

    return {
      success: verification.moved,
      status,
      adbCommand: adbCmd,
      startX,
      startY,
      endX,
      endY,
      durationMs,
      beforeScreen,
      afterScreen: freshScreen,
      verification,
      settleDurationMs: settle.durationMs,
      reason: verification.reason,
    };
  }

  /**
   * Generic Semantic Container Ranking Algorithm.
   * Ranks all candidate scrollable containers using semantic context, heading association,
   * target descendant evidence, spatial relationships, and directional matching.
   */
  static rankScrollContainers(
    screen: ScreenModel,
    targetQuery: string,
    sectionContext?: string,
    preferredDirection: ScrollDirection = 'HORIZONTAL'
  ): ContainerCandidateEvaluation[] {
    const containers = ScrollContainerAnalyzer.analyzeScreen(screen);
    const screenH = screen.screenHeight || 2400;

    const normTarget = normalizeTurkishText(targetQuery).trim();
    const normSection = sectionContext ? normalizeTurkishText(sectionContext).trim() : '';
    const targetTokens = normTarget.split(/[-/,\s]+/).filter((t) => t.length >= 3 && !GENERIC_UI_LABELS.has(t));

    const evaluations: ContainerCandidateEvaluation[] = [];

    for (const c of containers) {
      let score = 0;
      const evidence: string[] = [];
      const penalties: string[] = [];
      let isTargetOwner = false;
      let hasTargetDescendant = false;

      const normCtx = normalizeTurkishText(c.semanticContext).trim();
      const normHeading = c.headingText ? normalizeTurkishText(c.headingText).trim() : '';
      const normRes = normalizeTurkishText(c.resourceId).trim();
      const normDesc = normalizeTurkishText(c.contentDescription).trim();

      // 1. TARGET DESCENDANT EVIDENCE (Strict: Generic UI classes like FrameLayout/View must NEVER count!)
      if (normTarget.length >= 3 && !GENERIC_UI_LABELS.has(normTarget)) {
        const exactChildMatch = c.children.find((child) => {
          const rawKey = child.text || child.contentDescription || (child.resourceId ? child.resourceId.split('/').pop() || '' : '');
          const cText = normalizeTurkishText(rawKey).trim();
          if (cText.length < 3 || GENERIC_UI_LABELS.has(cText)) return false;
          return cText === normTarget || (normTarget.length >= 4 && cText.includes(normTarget)) || (cText.length >= 4 && normTarget.includes(cText));
        });

        if (exactChildMatch) {
          score += 150;
          isTargetOwner = true;
          hasTargetDescendant = true;
          evidence.push(`Target descendant found in container children: "${exactChildMatch.displayText}" (+150)`);
        } else if (targetTokens.length > 0) {
          const tokenMatchCount = c.children.filter((child) => {
            const rawKey = child.text || child.contentDescription || (child.resourceId ? child.resourceId.split('/').pop() || '' : '');
            const cText = normalizeTurkishText(rawKey).trim();
            if (cText.length < 3 || GENERIC_UI_LABELS.has(cText)) return false;
            return targetTokens.some((tok) => cText.includes(tok));
          }).length;

          if (tokenMatchCount > 0) {
            score += 40;
            hasTargetDescendant = true;
            evidence.push(`Target-related tokens found in ${tokenMatchCount} container children (+40)`);
          }
        }
      }

      // 2. SECTION CONTEXT MATCHING
      if (normSection) {
        if (normCtx === normSection || normCtx.includes(normSection) || normSection.includes(normCtx)) {
          score += 100;
          evidence.push(`Exact / Substring semanticContext match: "${c.semanticContext}" (+100)`);
        } else if (normHeading && (normHeading === normSection || normHeading.includes(normSection) || normSection.includes(normHeading))) {
          score += 80;
          evidence.push(`Heading / Section anchor match: "${c.headingText}" (+80)`);
          score += 30;
          evidence.push(`Spatial relationship: container immediately below matching heading (+30)`);
        } else if (normRes.includes(normSection) || normDesc.includes(normSection)) {
          score += 50;
          evidence.push(`Resource-ID or description matches section context (+50)`);
        }

        // PENALTIES FOR UNRELATED CONTEXT
        const isContextUnrelated =
          !normCtx.includes(normSection) &&
          !normSection.includes(normCtx) &&
          !normHeading.includes(normSection) &&
          !normSection.includes(normHeading);

        if (isContextUnrelated) {
          if (normCtx.includes('hero') || normCtx.includes('banner') || c.centerY < screenH * 0.25) {
            score -= 70;
            penalties.push(`Hero Banner / Top Carousel when requested section is "${sectionContext}" (-70)`);
          } else if (c.semanticContext !== 'Scrollable Container') {
            score -= 80;
            penalties.push(`Unrelated semantic context ("${c.semanticContext}") mismatch (-80)`);
          }
        }

        // Penalty if container is above an explicitly matched heading on screen
        if (c.headingBounds && c.bounds[3] <= c.headingBounds[1]) {
          score -= 50;
          penalties.push(`Container is located above matching section heading (-50)`);
        }
      }

      // 3. DIRECTION MATCHING
      if (preferredDirection === 'HORIZONTAL') {
        if (c.inferredDirection === 'HORIZONTAL') {
          score += 20;
          evidence.push(`Direction matches requested HORIZONTAL (+20)`);
        } else if (c.inferredDirection === 'UNKNOWN') {
          score -= 40;
          penalties.push(`UNKNOWN direction when HORIZONTAL is required (-40)`);
        } else if (c.inferredDirection === 'VERTICAL') {
          score -= 60;
          penalties.push(`VERTICAL container when HORIZONTAL carousel is required (-60)`);
        }
      }

      // 4. Direction confidence boost
      if (c.directionConfidence > 0.8) {
        score += Math.round(c.directionConfidence * 10);
      }

      const summary = `#${c.elementIndex} ${c.inferredDirection} | Context: "${c.semanticContext}" | Score: ${score}`;

      evaluations.push({
        container: c,
        score,
        evidence,
        penalties,
        isTargetOwner,
        hasTargetDescendant,
        summary,
      });
    }

    // Sort descending by score
    evaluations.sort((a, b) => b.score - a.score);
    return evaluations;
  }

  /**
   * Identifies the horizontally scrollable container or section carousel using Semantic Container Ranking.
   */
  /**
   * Identifies the horizontally scrollable container or section carousel using Semantic Container Routing.
   * Priority:
   * 1. Target Owning Container
   * 2. Exact Inspector Section Match (ScreenMap / Inspector single source of truth)
   * 3. Heading-Anchored Inspector Match
   * 4. Semantic Ranking Fallback
   */
  static detectCarouselContainer(
    screen: ScreenModel,
    anchorOrQuery?: string,
    options?: {
      targetQuery?: string;
      sectionContext?: string;
      preferredDirection?: ScrollDirection;
      onLog?: (msg: string) => void;
    }
  ): DetectedContainer | null {
    // If structured extraction was not pre-done, extract now
    const extracted = anchorOrQuery ? this.extractSectionAndTarget(anchorOrQuery) : undefined;
    const target = options?.targetQuery || extracted?.target || anchorOrQuery || '';
    const section = options?.sectionContext || extracted?.sectionContext;
    const preferredDirection = options?.preferredDirection || 'HORIZONTAL';

    const log = (msg: string) => {
      console.log(msg);
      if (options?.onLog) options.onLog(msg);
    };

    // 1. PRIORITY 1: TARGET OWNING CONTAINER
    if (target) {
      const targetOwner = ScreenMap.findTargetOwningContainer(screen, target);
      if (targetOwner) {
        log(`[SECTION:TARGET_OWNER_MATCH] Target "${target}" found in SCROLLABLE #${targetOwner.elementIndex} Context: "${targetOwner.semanticContext}" Bounds: [${targetOwner.bounds.join(', ')}]`);
        return {
          name: targetOwner.semanticContext || targetOwner.resourceId || 'Carousel Container',
          bounds: targetOwner.bounds,
          isScrollable: true,
          elementCount: targetOwner.childCount,
          childElements: targetOwner.children.map((c) => c.raw),
          rawContainer: targetOwner,
          score: 150,
          source: 'TARGET_OWNER',
        };
      }
    }

    // 2. PRIORITY 2 & 3: EXACT / HEADING / SUBSTRING INSPECTOR SECTION MATCH (FAST PATH)
    if (section) {
      log(`[SECTION:LOOKUP] Requested: "${section}"`);
      const sectionMatch = ScreenMap.findScrollContainerBySemanticContext(screen, section, preferredDirection);
      if (sectionMatch) {
        const c = sectionMatch.container;
        const tag = sectionMatch.matchType === 'EXACT_SEMANTIC'
          ? '[SECTION:EXACT_MATCH]'
          : sectionMatch.matchType === 'EXACT_HEADING'
          ? '[SECTION:HEADING_MATCH]'
          : '[SECTION:SUBSTRING_MATCH]';

        log(`${tag} Context: "${c.semanticContext}" Direction: ${c.inferredDirection} Bounds: [${c.bounds.join(', ')}] stableKey: "${c.stableKey}" Source: INSPECTOR_SCREEN_MAP`);

        return {
          name: c.semanticContext || c.resourceId || 'Carousel Container',
          bounds: c.bounds,
          isScrollable: true,
          elementCount: c.childCount,
          childElements: c.children.map((child) => child.raw),
          rawContainer: c,
          score: 120,
          source: sectionMatch.matchType === 'EXACT_SEMANTIC' ? 'INSPECTOR_EXACT_MATCH' : 'INSPECTOR_HEADING_MATCH',
        };
      } else {
        // FAIL CLOSED: If an explicit section context was requested by test intent, do NOT blindly fallback to a random "Scrollable Container"
        log(`[SECTION:REJECT_FALLBACK] Explicit section "${section}" could not be resolved in ScreenMap. Refusing to perform blind swipe on unrelated container.`);
        return null;
      }
    }

    // 3. PRIORITY 4: SEMANTIC RANKING FALLBACK (Only when no explicit section was requested)
    const ranked = this.rankScrollContainers(screen, target, section, preferredDirection);
    if (ranked.length === 0) {
      return null;
    }

    const best = ranked[0];
    log(`[EXPLORE:TARGET] Target: "${target}" | Section Context: "${section || 'N/A'}"`);
    log(`[EXPLORE:SELECT] SCROLLABLE #${best.container.elementIndex} Context: "${best.container.semanticContext}" Bounds: [${best.container.bounds.join(', ')}] Score: ${best.score} (Source: SEMANTIC_RANKING)`);

    return {
      name: best.container.semanticContext || best.container.resourceId || 'Carousel Container',
      bounds: best.container.bounds,
      isScrollable: true,
      elementCount: best.container.childCount,
      childElements: best.container.children.map((c) => c.raw),
      rawContainer: best.container,
      score: best.score,
      source: 'SEMANTIC_RANKING',
    };
  }

  /**
   * Calculates precise start and end coordinates within a container's bounds.
   */
  static computeContainerSwipeCoordinates(
    bounds: [number, number, number, number],
    direction: 'LEFT' | 'RIGHT' | 'UP' | 'DOWN',
    marginRatio = 0.18
  ): { startX: number; startY: number; endX: number; endY: number } {
    const width = bounds[2] - bounds[0];
    const height = bounds[3] - bounds[1];
    const centerY = Math.round(bounds[1] + height / 2);
    const centerX = Math.round(bounds[0] + width / 2);

    if (direction === 'LEFT') {
      const startX = Math.round(bounds[2] - width * marginRatio);
      const endX = Math.round(bounds[0] + width * marginRatio);
      return { startX, startY: centerY, endX, endY: centerY };
    } else if (direction === 'RIGHT') {
      const startX = Math.round(bounds[0] + width * marginRatio);
      const endX = Math.round(bounds[2] - width * marginRatio);
      return { startX, startY: centerY, endX, endY: centerY };
    } else if (direction === 'UP') {
      const startY = Math.round(bounds[3] - height * marginRatio);
      const endY = Math.round(bounds[1] + height * marginRatio);
      return { startX: centerX, startY, endX: centerX, endY };
    } else {
      const startY = Math.round(bounds[1] + height * marginRatio);
      const endY = Math.round(bounds[3] - height * marginRatio);
      return { startX: centerX, startY, endX: centerX, endY };
    }
  }

  /**
   * Verifies whether a physical swipe gesture caused visible content movement using strong native displacement evidence.
   */
  static verifySwipeMovement(
    beforeScreen: ScreenModel,
    afterScreen: ScreenModel,
    containerBounds?: [number, number, number, number]
  ): SwipeMovementVerification {
    const screenW = beforeScreen.screenWidth || 1080;
    const minDeltaPx = Math.max(40, Math.round(screenW * 0.04));

    const filterBounds = (elements: UIElement[]) => {
      if (!containerBounds) return elements.filter((e) => e.visible);
      return elements.filter(
        (e) =>
          e.visible &&
          e.bounds[0] >= containerBounds[0] - 50 &&
          e.bounds[1] >= containerBounds[1] - 50 &&
          e.bounds[2] <= containerBounds[2] + 50 &&
          e.bounds[3] <= containerBounds[3] + 50
      );
    };

    const beforeItems = filterBounds(beforeScreen.elements);
    const afterItems = filterBounds(afterScreen.elements);

    // 1. Identify matched moving children and measure deltaX displacement
    const movingChildren: { label: string; beforeX: number; afterX: number; deltaX: number }[] = [];

    for (const b of beforeItems) {
      const bKey = b.text || b.contentDescription || (b.resourceId ? b.resourceId.split('/').pop() : '');
      if (!bKey) continue;

      const match = afterItems.find((a) => {
        const aKey = a.text || a.contentDescription || (a.resourceId ? a.resourceId.split('/').pop() : '');
        return aKey === bKey && Math.abs(a.centerY - b.centerY) < 100;
      });

      if (match) {
        const deltaX = match.centerX - b.centerX;
        if (Math.abs(deltaX) >= minDeltaPx) {
          movingChildren.push({
            label: bKey,
            beforeX: b.centerX,
            afterX: match.centerX,
            deltaX,
          });
        }
      }
    }

    // 2. Visible child set membership change (new items entering or old items leaving)
    const beforeVisibleTexts = beforeItems
      .filter((e) => e.bounds[0] >= 0 && e.bounds[2] <= screenW)
      .map((e) => e.text || e.contentDescription || '')
      .filter(Boolean);

    const afterVisibleTexts = afterItems
      .filter((e) => e.bounds[0] >= 0 && e.bounds[2] <= screenW)
      .map((e) => e.text || e.contentDescription || '')
      .filter(Boolean);

    const newlyEntered = afterVisibleTexts.filter((t) => !beforeVisibleTexts.includes(t));
    const newlyExited = beforeVisibleTexts.filter((t) => !afterVisibleTexts.includes(t));
    const membershipChanged = newlyEntered.length > 0 || newlyExited.length > 0;

    const hasStrongMovement = movingChildren.length > 0 || membershipChanged;

    let reason: string;
    if (movingChildren.length > 0) {
      const topMove = movingChildren[0];
      reason = `Fiziksel kaydırma doğrulandı: "${topMove.label}" (${topMove.beforeX} ➔ ${topMove.afterX}px, Δ${topMove.deltaX > 0 ? '+' : ''}${topMove.deltaX}px >= ${minDeltaPx}px).`;
    } else if (membershipChanged) {
      reason = `Konteyner görünür öğe kümesi değişti (Giren: ${newlyEntered.join(', ') || 'Yok'}, Çıkan: ${newlyExited.join(', ') || 'Yok'}).`;
    } else {
      reason = `Fiziksel hareket algılanamadı (SWIPE_NO_EFFECT / Yerdeğişim < ${minDeltaPx}px).`;
    }

    return {
      moved: hasStrongMovement,
      differenceCount: movingChildren.length + newlyEntered.length + newlyExited.length,
      beforeSample: beforeVisibleTexts.slice(0, 4),
      afterSample: afterVisibleTexts.slice(0, 4),
      movingChildren,
      reason,
    };
  }

  /**
   * Diagnostic Inspector & Target Actionability Evaluator.
   * Examines fresh screen hierarchy after each action to observe whether the target exists,
   * whether it is inside the container, whether it is actionable in viewport, and decides next step.
   */
  static evaluateTargetObservation(
    screen: ScreenModel,
    targetQuery: string,
    sectionContext?: string,
    container?: ScrollContainerInfo,
    onLog?: (msg: string) => void
  ): {
    foundInHierarchy: boolean;
    element?: UIElement;
    actionableElement?: UIElement;
    insideContainer: boolean;
    insideViewport: boolean;
    hasClickableAncestor: boolean;
    status: 'ACTIONABLE_NOW' | 'OFFSCREEN' | 'NOT_FOUND';
    decision: 'TAP' | 'SWIPE_AGAIN' | 'STOP' | 'ESCALATE';
    reason: string;
    confidence: number;
    center: [number, number];
  } {
    const screenW = screen.screenWidth || 1080;
    const screenH = screen.screenHeight || 2400;
    const normTarget = normalizeTurkishText(targetQuery).trim();
    const targetTokens = normTarget.split(/[-/,\s]+/).filter((t) => t.length >= 2 && !GENERIC_UI_LABELS.has(t));

    const index = NativeElementIndex.build(screen);
    const nativeRes = SemanticNativeResolver.resolve(index, targetQuery, {
      containerHint: sectionContext,
    });

    // 1. Search diagnostics
    const exactMatches = screen.elements
      .filter((e) => e.text && normalizeTurkishText(e.text).trim() === normTarget)
      .map((e) => `"${e.text}"@[${e.bounds.join(',')}]`);

    const descMatches = screen.elements
      .filter((e) => e.contentDescription && normalizeTurkishText(e.contentDescription).trim() === normTarget)
      .map((e) => `"${e.contentDescription}"@[${e.bounds.join(',')}]`);

    const resMatches = screen.elements
      .filter((e) => e.resourceId && normalizeTurkishText(e.resourceId).includes(normTarget))
      .map((e) => `"${e.resourceId.split('/').pop()}"@[${e.bounds.join(',')}]`);

    const candidateElements = screen.elements.filter((e) => {
      const txt = normalizeTurkishText(`${e.text || ''} ${e.contentDescription || ''}`);
      return targetTokens.some((tok) => txt.includes(tok));
    });
    const candidateLabels = candidateElements
      .slice(0, 4)
      .map((e) => `"${e.text || e.contentDescription || e.resourceId?.split('/').pop()}"@[${e.bounds.join(',')}]`);

    // 2. Target Visibility & Hierarchy Position
    const cBounds = container?.bounds;
    const matchedRaw = nativeRes.element?.raw;
    const actionableRaw = nativeRes.actionableElement?.raw || matchedRaw;

    const foundInHierarchy = nativeRes.textNodeFound || exactMatches.length > 0 || descMatches.length > 0 || candidateElements.length > 0;
    let insideContainer = false;
    let insideViewport = false;
    let hasClickableAncestor = nativeRes.actionableParentFound || (matchedRaw ? matchedRaw.clickable : false);

    if (actionableRaw || matchedRaw) {
      const targetBounds = (actionableRaw || matchedRaw)!.bounds;
      const [x1, y1, x2, y2] = targetBounds;
      insideViewport = x1 >= 0 && y1 >= 0 && x2 <= screenW && y2 <= screenH && (x2 - x1) > 10 && (y2 - y1) > 10;
      if (cBounds) {
        insideContainer =
          x1 >= cBounds[0] - 80 &&
          y1 >= cBounds[1] - 80 &&
          x2 <= cBounds[2] + 80 &&
          y2 <= cBounds[3] + 80;
      } else {
        insideContainer = true;
      }
    }

    let status: 'ACTIONABLE_NOW' | 'OFFSCREEN' | 'NOT_FOUND' = 'NOT_FOUND';
    let decision: 'TAP' | 'SWIPE_AGAIN' | 'STOP' | 'ESCALATE' = 'SWIPE_AGAIN';
    let reason = '';

    if (nativeRes.resolved && insideViewport && (hasClickableAncestor || nativeRes.element?.clickable)) {
      status = 'ACTIONABLE_NOW';
      decision = 'TAP';
      reason = `Hedef '${targetQuery}' ekranda görünür ve tıklanabilir (${nativeRes.strategy}${nativeRes.actionableParentFound ? ' + ACTIONABLE_ANCESTOR' : ''}, Merkez: [${nativeRes.center.join(', ')}]).`;
    } else if (foundInHierarchy && !insideViewport) {
      status = 'OFFSCREEN';
      decision = 'SWIPE_AGAIN';
      reason = `Hedef '${targetQuery}' hiyerarşide mevcut ancak viewport dışında/kırpılmış.`;
    } else {
      status = 'NOT_FOUND';
      decision = 'SWIPE_AGAIN';
      reason = `Hedef '${targetQuery}' mevcut ekran görünümünde bulunamadı, kaydırma ile aramaya devam ediliyor.`;
    }

    const logFn = onLog || console.log;
    logFn(
      `[INSPECT:AFTER_ACTION]\nSection: ${sectionContext || 'N/A'}\nTarget: ${targetQuery}\nHierarchy refreshed: true\nContainer reacquired: ${container ? 'true' : 'false'}`
    );
    if (container && container.children && container.children.length > 0) {
      const childNames = container.children.map((c) => c.displayText || c.text || c.resourceId.split('/').pop() || '').filter(Boolean);
      logFn(`[CONTAINER:VISIBLE_CHILDREN] Count: ${container.children.length} | Items: [${childNames.join(', ')}]`);
    }
    logFn(
      `[TARGET:SEARCH]\nExact text matches: ${exactMatches.join(', ') || 'None'}\nContentDescription matches: ${descMatches.join(', ') || 'None'}\nResourceId matches: ${resMatches.join(', ') || 'None'}\nCandidate elements: ${candidateLabels.join(', ') || 'None'}`
    );
    logFn(
      `[TARGET:VISIBILITY]\nFound in hierarchy: ${foundInHierarchy ? 'YES' : 'NO'}\nInside container: ${insideContainer ? 'YES' : 'NO'}\nInside screen viewport: ${insideViewport ? 'YES' : 'NO'}\nClickable ancestor: ${hasClickableAncestor ? 'YES' : 'NO'}\nStatus: ${status}`
    );
    logFn(`[DECISION]\n${decision}\nReason: ${reason}`);

    return {
      foundInHierarchy,
      element: matchedRaw,
      actionableElement: actionableRaw,
      insideContainer,
      insideViewport,
      hasClickableAncestor,
      status,
      decision,
      reason,
      confidence: nativeRes.confidence || 0,
      center: nativeRes.center,
    };
  }

  /**
   * Bounded Container-Aware Carousel Exploration with Semantic Container Routing.
   * Locks onto the exact Inspector semantic container and iteratively swipes while reacquiring after each step.
   */
  static async exploreAndFindTarget(
    deviceId: string,
    rawQuery: string,
    options?: {
      containerHint?: string;
      sectionContext?: string;
      maxSwipesPerDirection?: number;
      onLog?: (msg: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void;
      onTrace?: (phase: any, title: string, detail?: string, status?: any, conf?: number) => void;
    }
  ): Promise<CarouselExplorationResult> {
    const log = (m: string, t: 'info' | 'success' | 'warning' | 'error' = 'info') => {
      if (options?.onLog) options.onLog(m, t, 'CAROUSEL');
      console.log(`[CAROUSEL_EXPLORER] ${m}`);
    };
    const pushTrace = (phase: any, title: string, detail?: string, status: any = 'INFO', conf?: number) => {
      if (options?.onTrace) options.onTrace(phase, title, detail, status, conf);
    };

    // Extract structured target and section context
    const extracted = this.extractSectionAndTarget(rawQuery);
    const targetQuery = extracted.target;
    const sectionContext = options?.sectionContext || options?.containerHint || extracted.sectionContext;

    const maxSwipes = options?.maxSwipesPerDirection || 3;
    let totalSwipes = 0;

    let currentScreen: ScreenModel;
    try {
      currentScreen = await invoke<ScreenModel>('inspect_screen', { deviceId });
    } catch {
      return {
        found: false,
        totalSwipes: 0,
        confidence: 0,
        finalScreen: null as any,
        strategy: 'INSPECTION_FAILED',
        message: 'Ekran hiyerarşisi alınamadı.',
      };
    }

    // 1. FAST PATH: Check if target is already visible & actionable now (0 swipes needed!)
    const initialObs = this.evaluateTargetObservation(
      currentScreen,
      targetQuery,
      sectionContext,
      undefined,
      (m) => log(m, 'info')
    );

    if (initialObs.decision === 'TAP' && initialObs.actionableElement) {
      log(`[CAROUSEL:DIRECT] Hedef ('${targetQuery}') doğrudan mevcut ekranda tıklanabilir durumda (0 swipe).`, 'success');
      return {
        found: true,
        element: initialObs.actionableElement || initialObs.element,
        confidence: initialObs.confidence,
        totalSwipes: 0,
        finalScreen: currentScreen,
        strategy: 'DIRECT_VISIBLE',
        message: initialObs.reason,
      };
    }

    // 2. Select the container using Priority Routing (Exact Inspector Match > Ranking)
    const detected = this.detectCarouselContainer(currentScreen, rawQuery, {
      targetQuery,
      sectionContext,
      preferredDirection: 'HORIZONTAL',
      onLog: (m) => log(m, 'info'),
    });

    if (!detected || !detected.rawContainer) {
      log(`[CAROUSEL:WARN] '${targetQuery}' için uygun kaydırılabilir konteyner tespit edilemedi.`, 'warning');
      return {
        found: false,
        totalSwipes: 0,
        confidence: 0,
        finalScreen: currentScreen,
        strategy: 'NO_CONTAINER_FOUND',
        message: 'Kaydırılabilir konteyner bulunamadı.',
      };
    }

    let selectedContainer = detected.rawContainer;
    const lockedSection = selectedContainer.semanticContext || sectionContext || 'Scrollable Container';

    log(`[EXPLORE:LOCK] Container: "${lockedSection}" (SCROLLABLE #${selectedContainer.elementIndex}, Bounds: [${selectedContainer.bounds.join(', ')}])`, 'success');
    pushTrace(
      'RESOLVE',
      `Konteyner Kilitlendi: ${lockedSection}`,
      `Bounds: [${selectedContainer.bounds.join(', ')}] | Kaynak: ${detected.source || 'INSPECTOR_SCREEN_MAP'}`,
      'SUCCESS',
      0.98
    );

    // 3. DIRECTION 1: SWIPE_LEFT (Move forward)
    for (let i = 1; i <= maxSwipes; i++) {
      log(`[SWIPE:EXECUTOR] Source: SHARED_INSPECTOR_SWIPE_EXECUTOR (Direction: LEFT #${i}/${maxSwipes})`, 'info');
      pushTrace('ACT', `Konteyner İçi Kaydırma: SWIPE_LEFT (#${i})`, `Konteyner: ${lockedSection}`, 'RUNNING');

      telemetryService.recordCaseAction();
      totalSwipes++;

      const swipeResult = await ContainerExplorer.executeScrollContainerSwipe(
        deviceId,
        selectedContainer,
        'LEFT',
        {
          currentScreen,
          onLog: (m, t) => log(m, t),
        }
      );

      currentScreen = swipeResult.afterScreen;
      const moveVerif = swipeResult.verification;
      pushTrace(
        'VERIFY',
        swipeResult.status,
        moveVerif.reason,
        swipeResult.success ? 'SUCCESS' : 'WARNING'
      );

      // Reacquire container on fresh screen to update bounds & child list
      const reacquired = ScreenMap.findScrollContainerBySemanticContext(currentScreen, lockedSection, 'HORIZONTAL');
      if (reacquired) {
        selectedContainer = reacquired.container;
        log(`[SECTION:EXACT_MATCH] Reacquired: "${lockedSection}" SCROLLABLE #${selectedContainer.elementIndex} Bounds: [${selectedContainer.bounds.join(', ')}]`, 'info');
      }

      // Diagnostic Observe -> Decide on fresh screen
      const obs = ContainerExplorer.evaluateTargetObservation(
        currentScreen,
        targetQuery,
        lockedSection,
        selectedContainer,
        (m) => log(m, 'info')
      );

      if (obs.decision === 'TAP' && (obs.actionableElement || obs.element)) {
        const actionableEl = obs.actionableElement || obs.element!;
        log(`[RESOLVE] ${targetQuery} -> ACTIONABLE_NOW (Bulundu: "${actionableEl.text || targetQuery}")`, 'success');
        pushTrace('RESOLVE', `Hedef Bulundu (${obs.status})`, `Öğe: ${actionableEl.text || targetQuery}`, 'SUCCESS', 0.98);
        return {
          found: true,
          element: actionableEl,
          confidence: obs.confidence,
          totalSwipes,
          finalScreen: currentScreen,
          strategy: 'CAROUSEL_SWIPE_LEFT',
          message: `Hedef '${targetQuery}' ${i} sola kaydırma ile bulundu.`,
          selectedContainer,
        };
      }

      if (!moveVerif.moved && i > 1) {
        log(`[CAROUSEL:END] Konteyner sonuna ulaşıldı, sola kaydırma durduruluyor.`, 'warning');
        break;
      }
    }

    // 4. DIRECTION 2: SWIPE_RIGHT (Move backward if not found)
    log(`[CAROUSEL:REVERSE] Hedef sola kaydırmada bulunamadı, ters yön (SWIPE_RIGHT) deneniyor...`, 'info');
    for (let i = 1; i <= maxSwipes; i++) {
      log(`[SWIPE:EXECUTOR] Source: SHARED_INSPECTOR_SWIPE_EXECUTOR (Direction: RIGHT #${i}/${maxSwipes})`, 'info');
      pushTrace('ACT', `Konteyner İçi Kaydırma: SWIPE_RIGHT (#${i})`, `Konteyner: ${lockedSection}`, 'RUNNING');

      telemetryService.recordCaseAction();
      totalSwipes++;

      const swipeResult = await ContainerExplorer.executeScrollContainerSwipe(
        deviceId,
        selectedContainer,
        'RIGHT',
        {
          currentScreen,
          onLog: (m, t) => log(m, t),
        }
      );

      currentScreen = swipeResult.afterScreen;
      const moveVerif = swipeResult.verification;
      pushTrace(
        'VERIFY',
        swipeResult.status,
        moveVerif.reason,
        swipeResult.success ? 'SUCCESS' : 'WARNING'
      );

      const reacquired = ScreenMap.findScrollContainerBySemanticContext(currentScreen, lockedSection, 'HORIZONTAL');
      if (reacquired) {
        selectedContainer = reacquired.container;
        log(`[SECTION:EXACT_MATCH] Reacquired: "${lockedSection}" SCROLLABLE #${selectedContainer.elementIndex} Bounds: [${selectedContainer.bounds.join(', ')}]`, 'info');
      }

      const obs = ContainerExplorer.evaluateTargetObservation(
        currentScreen,
        targetQuery,
        lockedSection,
        selectedContainer,
        (m) => log(m, 'info')
      );

      if (obs.decision === 'TAP' && (obs.actionableElement || obs.element)) {
        const actionableEl = obs.actionableElement || obs.element!;
        log(`[RESOLVE] ${targetQuery} -> ACTIONABLE_NOW (Bulundu: "${actionableEl.text || targetQuery}")`, 'success');
        pushTrace('RESOLVE', `Hedef Bulundu (${obs.status})`, `Öğe: ${actionableEl.text || targetQuery}`, 'SUCCESS', 0.98);
        return {
          found: true,
          element: actionableEl,
          confidence: obs.confidence,
          totalSwipes,
          finalScreen: currentScreen,
          strategy: 'CAROUSEL_SWIPE_RIGHT',
          message: `Hedef '${targetQuery}' sağa kaydırma ile bulundu.`,
          selectedContainer,
        };
      }

      if (!moveVerif.moved && i > 1) {
        break;
      }
    }

    return {
      found: false,
      totalSwipes,
      confidence: 0,
      finalScreen: currentScreen,
      strategy: 'EXHAUSTED',
      message: `Hedef '${targetQuery}' ${totalSwipes} konteyner kaydırma sonrasında bulunamadı.`,
      selectedContainer,
    };
  }
}
