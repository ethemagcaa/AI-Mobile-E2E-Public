import { ScreenModel } from '../../types/inspector';
import { ScreenSnapshot, UiElement, ScrollContainer, DialogInfo, WebRegion, ForegroundLayer, Rect } from './types';
import { ScrollContainerAnalyzer } from '../../services/agent/scrollContainerAnalyzer';
import { UIStabilityDetector } from '../../services/agent/uiStabilityDetector';
import { XmlHierarchyParser } from './xmlParser';

export class ScreenSnapshotObserver {
  /**
   * Builds a complete ScreenSnapshot from an existing ScreenModel.
   * This is the SINGLE canonical observation function shared by ScreenInspectorPanel and TestRunnerEngine.
   */
  public static observe(
    screen: ScreenModel,
    options?: {
      rawXml?: string;
      screenshotPath?: string;
      screenshotBase64?: string;
    }
  ): ScreenSnapshot {
    const screenW = screen.screenWidth || 1080;
    const screenH = screen.screenHeight || 2400;
    const rawElements = screen.elements || [];

    // 1. Assign numbered IDs and wrap into UiElement structure
    const elements: UiElement[] = rawElements.map((raw, idx) => {
      const id = `e${idx + 1}`;
      const [x1, y1, x2, y2] = raw.bounds;
      const centerX = raw.centerX || Math.round((x1 + x2) / 2);
      const centerY = raw.centerY || Math.round((y1 + y2) / 2);

      return {
        id,
        rawId: raw.resourceId,
        text: raw.text || '',
        contentDescription: raw.contentDescription || '',
        resourceId: raw.resourceId || '',
        className: raw.className || '',
        packageName: raw.packageName || screen.packageName || '',
        clickable: raw.clickable,
        enabled: raw.enabled,
        focusable: raw.focusable,
        focused: raw.focused,
        scrollable: raw.scrollable,
        selected: raw.selected,
        checked: raw.checked,
        bounds: [x1, y1, x2, y2] as Rect,
        centerX,
        centerY,
        visible: raw.visible,
        role: raw.role,
        raw,
      };
    });

    // 2. Resolve Actionable Ancestors for non-clickable elements
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      if (!el.clickable && (el.text || el.contentDescription || el.className.includes('ImageView'))) {
        // Find smallest enclosing clickable ancestor
        let bestAncestor: UiElement | null = null;
        let smallestArea = Infinity;

        const [x1, y1, x2, y2] = el.bounds;

        for (let j = 0; j < elements.length; j++) {
          if (i === j) continue;
          const candidate = elements[j];
          if (!candidate.clickable && candidate.role !== 'BUTTON' && candidate.role !== 'CARD') continue;

          const [cx1, cy1, cx2, cy2] = candidate.bounds;
          const contains = cx1 <= x1 + 10 && cy1 <= y1 + 10 && cx2 >= x2 - 10 && cy2 >= y2 - 10;
          if (contains) {
            const area = (cx2 - cx1) * (cy2 - cy1);
            if (area < smallestArea) {
              smallestArea = area;
              bestAncestor = candidate;
            }
          }
        }

        if (bestAncestor) {
          el.actionableAncestorId = bestAncestor.id;
        }
      }
    }

    // 3. Extract and Title Scroll Containers via ScrollContainerAnalyzer
    const rawContainers = ScrollContainerAnalyzer.analyzeScreen(screen);
    const containers: ScrollContainer[] = rawContainers.map((sc, scIdx) => {
      // Find all elements enclosed by this container
      const [x1, y1, x2, y2] = sc.bounds;
      const enclosedElementIds = elements
        .filter((el) => {
          const [ex1, ey1, ex2, ey2] = el.bounds;
          return ex1 >= x1 - 30 && ey1 >= y1 - 30 && ex2 <= x2 + 30 && ey2 <= y2 + 30;
        })
        .map((el) => el.id);

      // Title determination: headingText > semanticContext > fallback
      const title = sc.headingText || sc.semanticContext || `Scrollable Container #${scIdx + 1}`;

      const dirMap: Record<string, 'HORIZONTAL' | 'VERTICAL' | 'AUTO'> = {
        HORIZONTAL: 'HORIZONTAL',
        VERTICAL: 'VERTICAL',
        BOTH: 'AUTO',
        UNKNOWN: 'AUTO',
      };

      return {
        id: `sc_${scIdx + 1}`,
        stableKey: sc.stableKey,
        title,
        direction: dirMap[sc.inferredDirection] || 'AUTO',
        bounds: sc.bounds as Rect,
        centerX: sc.centerX,
        centerY: sc.centerY,
        elementIds: enclosedElementIds,
      };
    });

    // 4. Dialog / Modal Window Detection
    const dialog = this.detectModalDialog(elements, screenW, screenH);

    // 5. Foreground Layer Detection (Dialogs, Modal Cards, Bottom Sheets)
    const foregroundLayers = this.detectForegroundLayers(elements, screenW, screenH, dialog, containers);

    // 6. WebView / Opaque Web Region Detection
    const webRegions = this.detectWebRegions(elements, screenW, screenH);

    // 7. Compute Deterministic Fingerprint
    const fingerprint = UIStabilityDetector.computeFingerprint(screen);

    const snapshotId = `snap_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    const rawXml = options?.rawXml || screen.rawXml;
    const xmlSizeBytes = screen.xmlSizeBytes || (rawXml ? rawXml.length : undefined);
    const xmlHash = screen.xmlHash || (rawXml ? XmlHierarchyParser.computeHash(rawXml) : undefined);

    return {
      id: snapshotId,
      packageName: screen.packageName || '',
      screen: { w: screenW, h: screenH },
      elements,
      containers,
      dialog,
      webRegions,
      foregroundLayers,
      fingerprint,
      screenshotPath: options?.screenshotPath,
      screenshotBase64: options?.screenshotBase64,
      rawXml,
      xmlSizeBytes,
      xmlHash,
      timestamp: Date.now(),
    };
  }

  /**
   * Convenience method to observe directly from XML string.
   */
  public static observeFromXml(
    xmlString: string,
    screenWidth = 1080,
    screenHeight = 2400,
    options?: {
      screenshotPath?: string;
      screenshotBase64?: string;
    }
  ): ScreenSnapshot {
    const screenModel = XmlHierarchyParser.parseXmlToScreenModel(xmlString, screenWidth, screenHeight);
    return this.observe(screenModel, {
      rawXml: xmlString,
      screenshotPath: options?.screenshotPath,
      screenshotBase64: options?.screenshotBase64,
    });
  }

  /**
   * Purely structural and class-based Android modal dialog / popup detector.
   * NEVER inspects specific Turkish/English text strings.
   */
  private static detectModalDialog(elements: UiElement[], screenW: number, screenH: number): DialogInfo | undefined {
    // 1. Look for explicit dialog containers or structural modal cards
    for (const el of elements) {
      const cls = el.className.toLowerCase();
      const res = el.resourceId.toLowerCase();
      const [x1, y1, x2, y2] = el.bounds;
      const width = x2 - x1;
      const height = y2 - y1;

      const isExplicitDialogClass =
        cls.includes('alertdialog') ||
        cls.includes('dialog') ||
        cls.includes('popupwindow') ||
        cls.includes('bottomsheet') ||
        res.includes('parentpanel') ||
        res.includes('contentpanel') ||
        res.includes('dialog_root') ||
        res.includes('alerttitle');

      const isModalGeometry =
        isExplicitDialogClass ||
        (width >= screenW * 0.60 &&
          width <= screenW * 0.96 &&
          height >= 200 &&
          height <= screenH * 0.80 &&
          y1 >= 120 &&
          y2 <= screenH - 120);

      if (isModalGeometry) {
        // Collect enclosed child elements
        const enclosed = elements.filter((child) => {
          if (child.id === el.id) return false;
          const [cx1, cy1, cx2, cy2] = child.bounds;
          return cx1 >= x1 - 25 && cy1 >= y1 - 25 && cx2 <= x2 + 25 && cy2 <= y2 + 25;
        });

        // A valid modal must contain at least one action (clickable/button) and at least 2 children
        const hasActions = enclosed.some((c) => c.clickable || c.role === 'BUTTON');
        if (enclosed.length >= 2 && hasActions) {
          // Identify title element if any
          const titleEl = enclosed.find(
            (c) =>
              c.resourceId.toLowerCase().includes('title') ||
              c.resourceId.toLowerCase().includes('heading') ||
              (c.text.trim().length > 0 && c.text.trim().length <= 60 && !c.clickable)
          );

          return {
            bounds: [x1, y1, x2, y2],
            elementIds: enclosed.map((c) => c.id),
            title: titleEl?.text,
          };
        }
      }
    }

    return undefined;
  }

  /**
   * Detects WebView elements in hierarchy and assesses whether the region is opaque (lacking native child nodes).
   */
  public static detectWebRegions(elements: UiElement[], _screenW: number, _screenH: number): WebRegion[] {
    const regions: WebRegion[] = [];
    let webIdx = 0;

    for (const el of elements) {
      const cls = el.className.toLowerCase();
      if (
        cls.includes('webview') ||
        cls.includes('webkit') ||
        cls.includes('customtabs') ||
        cls.includes('chromeframerlayout')
      ) {
        const [x1, y1, x2, y2] = el.bounds;
        const width = x2 - x1;
        const height = y2 - y1;
        if (width >= 50 && height >= 50) {
          webIdx++;
          // Count enclosed native elements inside this webview
          const enclosed = elements.filter(
            (other) =>
              other.id !== el.id &&
              other.bounds[0] >= x1 - 10 &&
              other.bounds[1] >= y1 - 10 &&
              other.bounds[2] <= x2 + 10 &&
              other.bounds[3] <= y2 + 10
          );

          // If native child count is <= 2, accessibility tree is not populated by the webview -> Opaque
          const isOpaque = enclosed.length <= 2;

          regions.push({
            id: `web_${webIdx}`,
            bounds: [x1, y1, x2, y2] as Rect,
            nativeChildCount: enclosed.length,
            isOpaque,
          });
        }
      }
    }

    return regions;
  }

  /**
   * Purely structural detection of foreground layers (dialogs, modal cards, bottom sheets, overlay containers).
   * In-page list cards, compose cards, and carousel items inside scrollable containers are strictly NOT foreground layers.
   */
  public static detectForegroundLayers(
    elements: UiElement[],
    screenW: number,
    screenH: number,
    dialog?: DialogInfo,
    containers: ScrollContainer[] = []
  ): ForegroundLayer[] {
    const layers: ForegroundLayer[] = [];

    // 1. Explicit Dialog Layer (Top priority / Depth 2)
    if (dialog) {
      layers.push({
        id: 'layer_dialog',
        type: 'DIALOG',
        bounds: dialog.bounds,
        elementIds: dialog.elementIds,
        depth: 2,
      });
    }

    // 2. Foreground Card / Modal / Sheet Container (Depth 1)
    let cardIdx = 0;
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      const cls = el.className.toLowerCase();
      const res = el.resourceId.toLowerCase();
      const [x1, y1, x2, y2] = el.bounds;
      const width = x2 - x1;
      const height = y2 - y1;

      // Skip full screen background / root frame
      if (width >= screenW && height >= screenH) continue;
      // Skip very tiny elements or thin dividers
      if (width < screenW * 0.40 || height < 160) continue;

      // EXCLUSION: If element is inside any in-page scroll container (RecyclerView, ScrollView, HorizontalScrollView), it is IN-PAGE, NOT a foreground layer!
      const isInsideScrollContainer = containers.some((sc) => {
        const [sx1, sy1, sx2, sy2] = sc.bounds;
        return x1 >= sx1 - 15 && y1 >= sy1 - 15 && x2 <= sx2 + 15 && y2 <= sy2 + 15;
      });
      if (isInsideScrollContainer) continue;

      // Check explicit overlay class or structural modal card
      const isExplicitOverlayClass =
        cls.includes('bottomsheet') ||
        cls.includes('popupwindow') ||
        cls.includes('dialog') ||
        cls.includes('modal') ||
        res.includes('bottomsheet') ||
        res.includes('popup') ||
        res.includes('dialog_root');

      const isFloatingModalGeometry =
        width >= screenW * 0.60 &&
        width <= screenW * 0.96 &&
        height >= 200 &&
        height <= screenH * 0.85 &&
        y1 >= 100 &&
        y2 <= screenH - 80;

      if (isExplicitOverlayClass || isFloatingModalGeometry) {
        // Collect enclosed child elements
        const enclosed = elements.filter((child) => {
          if (child.id === el.id) return false;
          const [cx1, cy1, cx2, cy2] = child.bounds;
          return cx1 >= x1 - 15 && cy1 >= y1 - 15 && cx2 <= x2 + 15 && cy2 <= y2 + 15;
        });

        // A valid foreground card must contain at least 2 children and at least 1 actionable element
        const hasActions = enclosed.some((c) => c.clickable || c.role === 'BUTTON' || c.role === 'INPUT');
        if (enclosed.length >= 2 && hasActions) {
          // Check if this layer is not redundant with existing dialog
          const isRedundant = layers.some(
            (l) => Math.abs(l.bounds[0] - x1) < 20 && Math.abs(l.bounds[1] - y1) < 20
          );
          if (!isRedundant) {
            cardIdx++;
            layers.push({
              id: `layer_card_${cardIdx}`,
              type: y2 >= screenH - 60 ? 'BOTTOM_SHEET' : 'MODAL_CARD',
              bounds: [x1, y1, x2, y2],
              elementIds: enclosed.map((c) => c.id),
              depth: 1,
            });
          }
        }
      }
    }

    return layers;
  }
}

import { normalizeTurkishText } from '../../services/excelService';

/**
 * Single canonical container lookup function shared across Resolver and Test Runner Engine.
 */
export function findMatchingContainer(
  containerName: string | undefined,
  snapshot: ScreenSnapshot
): ScrollContainer | undefined {
  if (!containerName) return undefined;
  const normTarget = normalizeTurkishText(containerName).trim().toLowerCase();
  if (!normTarget) return undefined;

  // 1. Direct match on container title / stable key
  const directMatch = snapshot.containers.find((sc) => {
    const normTitle = normalizeTurkishText(sc.title).trim().toLowerCase();
    const normKey = normalizeTurkishText(sc.stableKey).trim().toLowerCase();
    return (
      normTitle.includes(normTarget) ||
      normTarget.includes(normTitle) ||
      normKey.includes(normTarget)
    );
  });
  if (directMatch) return directMatch;

  // 2. Heading text match: look for a heading text element matching containerName, then take the container immediately below it
  const headingEl = snapshot.elements.find((el) => {
    if (!el.visible) return false;
    const txt = normalizeTurkishText(`${el.text} ${el.contentDescription}`).trim().toLowerCase();
    return txt.includes(normTarget);
  });

  if (headingEl) {
    const hy2 = headingEl.bounds[3];
    const belowContainer = snapshot.containers.find((sc) => {
      const [, sy1] = sc.bounds;
      return sy1 >= hy2 - 40 && sy1 <= hy2 + 500;
    });
    if (belowContainer) return belowContainer;
  }

  return undefined;
}

/**
 * Computes deterministic fingerprint restricted solely to the elements inside a container.
 * Auto-rotating banners or outside items cannot corrupt this fingerprint.
 */
export function computeContainerTextFingerprint(
  container: ScrollContainer | undefined,
  snapshot: ScreenSnapshot
): string {
  if (!container) {
    return snapshot.fingerprint;
  }
  const [x1, y1, x2, y2] = container.bounds;
  const enclosed = snapshot.elements.filter((el) => {
    if (!el.visible) return false;
    const [ex1, ey1, ex2, ey2] = el.bounds;
    return ex1 >= x1 - 15 && ey1 >= y1 - 15 && ex2 <= x2 + 15 && ey2 <= y2 + 15;
  });
  const items = enclosed
    .map((e) => `${e.text || ''}:${e.contentDescription || ''}:${e.id}`)
    .filter((t) => t.length > 2)
    .sort()
    .join('|');
  return `${container.id}:${enclosed.length}:${items}`;
}

/**
 * Returns summary list of visible texts inside a container for diagnostic logging.
 */
export function getContainerVisibleTexts(
  container: ScrollContainer | undefined,
  snapshot: ScreenSnapshot
): string[] {
  if (!container) return [];
  const [x1, y1, x2, y2] = container.bounds;
  return snapshot.elements
    .filter((el) => {
      if (!el.visible) return false;
      const [ex1, ey1, ex2, ey2] = el.bounds;
      return ex1 >= x1 - 15 && ey1 >= y1 - 15 && ex2 <= x2 + 15 && ey2 <= y2 + 15;
    })
    .map((e) => (e.text || e.contentDescription || '').trim())
    .filter((t) => t.length > 0);
}

