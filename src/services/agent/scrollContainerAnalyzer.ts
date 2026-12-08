import { ScreenModel, UIElement } from '../../types/inspector';

export type ScrollDirection = 'HORIZONTAL' | 'VERTICAL' | 'BOTH' | 'UNKNOWN';
export type ChildClippingStatus = 'VISIBLE' | 'PARTIALLY_CLIPPED' | 'OFFSCREEN_OR_CLIPPED' | 'ACTIONABLE';

export interface ScrollableChildInfo {
  id: string;
  raw: UIElement;
  text: string;
  contentDescription: string;
  resourceId: string;
  className: string;
  bounds: [number, number, number, number];
  centerX: number;
  centerY: number;
  clickable: boolean;
  clippingStatus: ChildClippingStatus;
  displayText: string;
}

export interface ScrollContainerInfo {
  id: string;
  stableKey: string;
  elementIndex: number;
  className: string;
  resourceId: string;
  contentDescription: string;
  text: string;
  packageName: string;
  bounds: [number, number, number, number]; // [x1, y1, x2, y2]
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  nativeScrollable: boolean;
  inferredDirection: ScrollDirection;
  directionConfidence: number;
  directionEvidence: string[];
  semanticContext: string;
  semanticContextConfidence: number;
  headingText?: string;
  headingBounds?: [number, number, number, number];
  childCount: number;
  children: ScrollableChildInfo[];
  swipeLeftCoords: { start: [number, number]; end: [number, number] };
  swipeRightCoords: { start: [number, number]; end: [number, number] };
}

export class ScrollContainerAnalyzer {
  /**
   * Analyzes the entire screen model to detect and classify all scrollable containers.
   */
  static analyzeScreen(screen: ScreenModel): ScrollContainerInfo[] {
    const screenW = screen.screenWidth || 1080;
    const screenH = screen.screenHeight || 2400;
    const elements = screen.elements || [];

    const candidates: { el: UIElement; index: number }[] = [];

    // 1. Collect all candidate scrollable containers
    elements.forEach((el, idx) => {
      if (!el.visible) return;

      const cls = (el.className || '').toLowerCase();
      const isKnownScrollClass =
        cls.includes('recyclerview') ||
        cls.includes('scrollview') ||
        cls.includes('viewpager') ||
        cls.includes('listview') ||
        cls.includes('gridview') ||
        cls.includes('carousel') ||
        cls.includes('horizontalscrollview') ||
        cls.includes('nestedscrollview');

      if (el.scrollable || isKnownScrollClass) {
        candidates.push({ el, index: idx });
      }
    });

    // 2. Build detailed ScrollContainerInfo for each candidate
    const result: ScrollContainerInfo[] = candidates.map(({ el, index }) => {
      const [x1, y1, x2, y2] = el.bounds;
      const width = Math.max(0, x2 - x1);
      const height = Math.max(0, y2 - y1);
      const centerX = el.centerX || Math.round((x1 + x2) / 2);
      const centerY = el.centerY || Math.round((y1 + y2) / 2);

      // Find children inside container bounds
      const enclosedRawChildren = elements.filter((child) => {
        if (child === el) return false;
        const [cx1, cy1, cx2, cy2] = child.bounds;
        // Check if child center or bounds overlap substantially with container
        const isCenterInside =
          child.centerX >= x1 - 20 &&
          child.centerX <= x2 + 20 &&
          child.centerY >= y1 - 20 &&
          child.centerY <= y2 + 20;

        const isBoundsInside =
          cx1 >= x1 - 40 &&
          cy1 >= y1 - 40 &&
          cx2 <= x2 + 40 &&
          cy2 <= y2 + 40;

        return isCenterInside || isBoundsInside;
      });

      // Map children with clipping status
      const children: ScrollableChildInfo[] = enclosedRawChildren.map((raw) => {
        const [cx1, cy1, cx2, cy2] = raw.bounds;
        const isOffscreen =
          cx2 <= 0 || cy2 <= 0 || cx1 >= screenW || cy1 >= screenH ||
          cx2 <= x1 || cy2 <= y1 || cx1 >= x2 || cy1 >= y2;

        const isPartiallyClipped =
          cx1 < x1 || cy1 < y1 || cx2 > x2 || cy2 > y2 ||
          cx1 < 0 || cy1 < 0 || cx2 > screenW || cy2 > screenH;

        let clippingStatus: ChildClippingStatus;
        if (isOffscreen) {
          clippingStatus = 'OFFSCREEN_OR_CLIPPED';
        } else if (isPartiallyClipped) {
          clippingStatus = 'PARTIALLY_CLIPPED';
        } else if (raw.clickable) {
          clippingStatus = 'ACTIONABLE';
        } else {
          clippingStatus = 'VISIBLE';
        }

        const displayText = raw.text || raw.contentDescription || (raw.resourceId ? raw.resourceId.split('/').pop() || '' : raw.className.split('.').pop() || '');

        return {
          id: raw.id,
          raw,
          text: raw.text || '',
          contentDescription: raw.contentDescription || '',
          resourceId: raw.resourceId || '',
          className: raw.className || '',
          bounds: raw.bounds,
          centerX: raw.centerX,
          centerY: raw.centerY,
          clickable: raw.clickable,
          clippingStatus,
          displayText,
        };
      });

      // Infer Scroll Direction
      const directionInfo = this.inferDirection(el, width, height, children, screenW, screenH);

      // Infer Semantic Context
      const semanticInfo = this.inferSemanticContext(el, elements, screenW, screenH, index);

      // Compute precise swipe coordinates
      const marginX = Math.round(width * 0.18);
      const swipeY = Math.round(y1 + height * 0.5);

      const swipeLeftCoords = {
        start: [Math.min(screenW - 30, x2 - marginX), swipeY] as [number, number],
        end: [Math.max(30, x1 + marginX), swipeY] as [number, number],
      };

      const swipeRightCoords = {
        start: [Math.max(30, x1 + marginX), swipeY] as [number, number],
        end: [Math.min(screenW - 30, x2 - marginX), swipeY] as [number, number],
      };

      const stableKey = `${el.packageName || screen.packageName || 'app'}:${el.resourceId || el.className}@${el.bounds.join(',')}`;

      return {
        id: el.id,
        stableKey,
        elementIndex: index,
        className: el.className || '',
        resourceId: el.resourceId || '',
        contentDescription: el.contentDescription || '',
        text: el.text || '',
        packageName: el.packageName || screen.packageName || '',
        bounds: el.bounds,
        centerX,
        centerY,
        width,
        height,
        nativeScrollable: el.scrollable,
        inferredDirection: directionInfo.direction,
        directionConfidence: directionInfo.confidence,
        directionEvidence: directionInfo.evidence,
        semanticContext: semanticInfo.label,
        semanticContextConfidence: semanticInfo.confidence,
        headingText: semanticInfo.headingText,
        headingBounds: semanticInfo.headingBounds,
        childCount: children.length,
        children,
        swipeLeftCoords,
        swipeRightCoords,
      };
    });

    return result;
  }

  /**
   * Infers scroll direction based on deterministic class types, aspect ratio, and child distribution.
   */
  private static inferDirection(
    container: UIElement,
    width: number,
    height: number,
    children: ScrollableChildInfo[],
    screenW: number,
    screenH: number
  ): { direction: ScrollDirection; confidence: number; evidence: string[] } {
    const cls = (container.className || '').toLowerCase();
    const evidence: string[] = [];

    // 1. Explicit Class Type Evidence
    if (cls.includes('horizontalscrollview') || cls.includes('viewpager') || cls.includes('viewpager2')) {
      evidence.push(`Class type specifies horizontal pagination: ${container.className.split('.').pop()}`);
      return {
        direction: 'HORIZONTAL',
        confidence: 0.98,
        evidence,
      };
    }

    if (cls.includes('nestedscrollview') || cls.includes('listview') || cls.includes('scrollview')) {
      evidence.push(`Class type specifies vertical scroll: ${container.className.split('.').pop()}`);
      return {
        direction: 'VERTICAL',
        confidence: 0.95,
        evidence,
      };
    }

    // 2. Child Distribution Analysis (X variance vs Y variance)
    if (children.length >= 2) {
      const xCoords = children.map((c) => c.centerX);
      const yCoords = children.map((c) => c.centerY);

      const minX = Math.min(...xCoords);
      const maxX = Math.max(...xCoords);
      const minY = Math.min(...yCoords);
      const maxY = Math.max(...yCoords);

      const spanX = maxX - minX;
      const spanY = maxY - minY;

      // Check if children are arranged side by side (horizontal carousel)
      const sameRowChildren = children.filter((c, _, arr) =>
        arr.some((other) => other !== c && Math.abs(c.centerY - other.centerY) < 80 && Math.abs(c.centerX - other.centerX) > 100)
      );

      if (sameRowChildren.length >= 2 && spanX > spanY * 1.5) {
        evidence.push(`Children distributed along X-axis (spanX: ${spanX}px > spanY: ${spanY}px)`);
        evidence.push(`${sameRowChildren.length} items positioned in horizontal row alignment`);
        return {
          direction: 'HORIZONTAL',
          confidence: Math.min(0.95, 0.75 + (spanX / (spanY + 1)) * 0.05),
          evidence,
        };
      }

      if (spanY > spanX * 1.8) {
        evidence.push(`Children vertically stacked (spanY: ${spanY}px > spanX: ${spanX}px)`);
        return {
          direction: 'VERTICAL',
          confidence: 0.90,
          evidence,
        };
      }
    }

    // 3. Aspect Ratio Analysis
    const aspectRatio = width / (height || 1);
    if (aspectRatio >= 2.2 && height < screenH * 0.45) {
      evidence.push(`Wide horizontal aspect ratio (${aspectRatio.toFixed(1)}x) and container height (${height}px) < 45% screen height`);
      return {
        direction: 'HORIZONTAL',
        confidence: 0.88,
        evidence,
      };
    }

    if (height >= screenH * 0.65 && width >= screenW * 0.85) {
      evidence.push(`Full-screen vertical container dimensions (${width}x${height}px)`);
      return {
        direction: 'VERTICAL',
        confidence: 0.85,
        evidence,
      };
    }

    evidence.push('Insufficient directional evidence; classified as generic scroll container');
    return {
      direction: 'UNKNOWN',
      confidence: 0.40,
      evidence,
    };
  }

  /**
   * Generic Semantic Container Context Association.
   * Associates a scrollable container with nearby headings or preceding section titles.
   */
  public static inferSemanticContext(
    container: UIElement,
    allElements: UIElement[],
    screenWidth: number,
    screenHeight: number,
    containerIndex?: number
  ): { label: string; confidence: number; headingText?: string; headingBounds?: [number, number, number, number] } {
    const [cx1, cy1, cx2] = container.bounds;

    // 1. Container's own contentDescription or text if present
    if (container.contentDescription && container.contentDescription.trim().length >= 3) {
      return {
        label: container.contentDescription.trim(),
        confidence: 0.95,
      };
    }

    if (container.text && container.text.trim().length >= 3) {
      return {
        label: container.text.trim(),
        confidence: 0.90,
      };
    }

    // 2. Find text heading directly above container (spatial proximity with generous threshold scaled by screenHeight)
    const maxVerticalDistance = Math.max(550, Math.round(screenHeight * 0.28));
    const candidatesAbove = allElements.filter((el) => {
      if (!el.visible || !el.text) return false;
      const [ex1, , ex2, ey2] = el.bounds;
      const isAbove = ey2 <= cy1 + 60 && ey2 >= cy1 - maxVerticalDistance;
      const isHorizontallyAligned = ex1 < cx2 + 60 && ex2 > cx1 - 60;
      const textLen = el.text.trim().length;
      return isAbove && isHorizontallyAligned && textLen >= 3 && textLen <= 60;
    });

    if (candidatesAbove.length > 0) {
      // Pick the closest heading above container
      candidatesAbove.sort((a, b) => b.bounds[3] - a.bounds[3]);
      const closestHeading = candidatesAbove[0];
      return {
        label: closestHeading.text.trim(),
        headingText: closestHeading.text.trim(),
        headingBounds: closestHeading.bounds,
        confidence: 0.92,
      };
    }

    // 3. Preceding sibling in DOM index order (within 10 elements before container)
    if (typeof containerIndex === 'number' && containerIndex > 0) {
      const startIdx = Math.max(0, containerIndex - 10);
      for (let i = containerIndex - 1; i >= startIdx; i--) {
        const el = allElements[i];
        if (el && el.visible && el.text && el.text.trim().length >= 3 && el.text.trim().length <= 60) {
          const [, , , ey2] = el.bounds;
          if (ey2 <= cy1 + 80 && ey2 >= cy1 - maxVerticalDistance) {
            return {
              label: el.text.trim(),
              headingText: el.text.trim(),
              headingBounds: el.bounds,
              confidence: 0.88,
            };
          }
        }
      }
    }

    // 4. Fallback: Resource ID name
    if (container.resourceId) {
      const idName = container.resourceId.split('/').pop() || '';
      if (idName && idName.length >= 3) {
        const readable = idName
          .replace(/_/g, ' ')
          .replace(/([a-z])([A-Z])/g, '$1 $2')
          .trim();
        return {
          label: readable,
          confidence: 0.70,
        };
      }
    }

    // 5. Hero / Banner Detection
    if (cy1 <= screenHeight * 0.25 && cx2 - cx1 >= screenWidth * 0.8) {
      return {
        label: 'Hero Banner / Top Carousel',
        confidence: 0.75,
      };
    }

    return {
      label: 'Scrollable Container',
      confidence: 0.50,
    };
  }
}
