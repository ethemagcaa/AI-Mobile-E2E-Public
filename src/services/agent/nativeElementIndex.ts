import { ScreenModel, UIElement } from '../../types/inspector';
import { normalizeTurkishText } from '../excelService';
import { ScrollContainerAnalyzer, ScrollContainerInfo } from './scrollContainerAnalyzer';

export type ClippingStatus = 'ACTIONABLE_NOW' | 'OFFSCREEN_OR_CLIPPED' | 'NOT_ACTIONABLE';

export interface IndexedElement {
  raw: UIElement;
  index: number;
  text: string;
  normalizedText: string;
  contentDescription: string;
  normalizedContentDesc: string;
  resourceId: string;
  normalizedResourceId: string;
  className: string;
  clickable: boolean;
  focusable: boolean;
  scrollable: boolean;
  enabled: boolean;
  visible: boolean;
  bounds: [number, number, number, number]; // [x1, y1, x2, y2]
  centerX: number;
  centerY: number;
  parentIndex?: number;
  childrenIndices: number[];
  depth: number;
  isActionable: boolean;
  clippingStatus: ClippingStatus;
}

export class NativeElementIndex {
  public screen: ScreenModel;
  public elements: IndexedElement[] = [];
  public byNormalizedText = new Map<string, number[]>();
  public byResourceId = new Map<string, number[]>();
  public byContentDescription = new Map<string, number[]>();
  public clickableElements: number[] = [];
  public inputElements: number[] = [];
  public scrollableElements: number[] = [];
  public scrollContainers: ScrollContainerInfo[] = [];

  constructor(screen: ScreenModel) {
    this.screen = screen;
    this.buildIndex();
  }

  static build(screen: ScreenModel): NativeElementIndex {
    return new NativeElementIndex(screen);
  }

  private buildIndex(): void {
    const rawElements = this.screen.elements || [];
    const screenW = this.screen.screenWidth || 1080;
    const screenH = this.screen.screenHeight || 2400;

    // First pass: Construct IndexedElement
    this.elements = rawElements.map((el, idx) => {
      const normText = normalizeTurkishText(el.text || '');
      const normDesc = normalizeTurkishText(el.contentDescription || '');
      const normRes = normalizeTurkishText(el.resourceId ? el.resourceId.split('/').pop() || '' : '');
      const isActionable = el.clickable || el.focusable || el.role === 'BUTTON' || el.role === 'INPUT' || el.role === 'IMAGEBUTTON';

      const [x1, y1, x2, y2] = el.bounds;
      const isOutOfBounds = x2 <= 0 || y2 <= 0 || x1 >= screenW || y1 >= screenH;
      const isPartiallyClipped = x1 < 0 || y1 < 0 || x2 > screenW || y2 > screenH;
      const clippingStatus: ClippingStatus = isOutOfBounds || isPartiallyClipped
        ? 'OFFSCREEN_OR_CLIPPED'
        : isActionable ? 'ACTIONABLE_NOW' : 'NOT_ACTIONABLE';

      return {
        raw: el,
        index: idx,
        text: el.text || '',
        normalizedText: normText,
        contentDescription: el.contentDescription || '',
        normalizedContentDesc: normDesc,
        resourceId: el.resourceId || '',
        normalizedResourceId: normRes,
        className: el.className || '',
        clickable: el.clickable,
        focusable: el.focusable,
        scrollable: el.scrollable,
        enabled: el.enabled,
        visible: el.visible,
        bounds: el.bounds,
        centerX: el.centerX || Math.round((x1 + x2) / 2),
        centerY: el.centerY || Math.round((y1 + y2) / 2),
        childrenIndices: [],
        depth: 0,
        isActionable,
        clippingStatus,
      };
    });

    // Second pass: Infer spatial parent-child hierarchy
    for (let i = 0; i < this.elements.length; i++) {
      const child = this.elements[i];
      let bestParentIdx: number | undefined;
      let smallestArea = Infinity;

      for (let j = 0; j < this.elements.length; j++) {
        if (i === j) continue;
        const potentialParent = this.elements[j];

        // A parent completely encloses or contains child bounds
        const contains =
          potentialParent.bounds[0] <= child.bounds[0] &&
          potentialParent.bounds[1] <= child.bounds[1] &&
          potentialParent.bounds[2] >= child.bounds[2] &&
          potentialParent.bounds[3] >= child.bounds[3];

        if (contains) {
          const area = (potentialParent.bounds[2] - potentialParent.bounds[0]) * (potentialParent.bounds[3] - potentialParent.bounds[1]);
          if (area < smallestArea) {
            smallestArea = area;
            bestParentIdx = j;
          }
        }
      }

      if (bestParentIdx !== undefined) {
        child.parentIndex = bestParentIdx;
        this.elements[bestParentIdx].childrenIndices.push(i);
      }
    }

    // Third pass: Populate inverted lookup maps
    for (let i = 0; i < this.elements.length; i++) {
      const el = this.elements[i];

      if (el.normalizedText) {
        const existing = this.byNormalizedText.get(el.normalizedText) || [];
        existing.push(i);
        this.byNormalizedText.set(el.normalizedText, existing);
      }

      if (el.normalizedResourceId) {
        const existing = this.byResourceId.get(el.normalizedResourceId) || [];
        existing.push(i);
        this.byResourceId.set(el.normalizedResourceId, existing);
      }

      if (el.normalizedContentDesc) {
        const existing = this.byContentDescription.get(el.normalizedContentDesc) || [];
        existing.push(i);
        this.byContentDescription.set(el.normalizedContentDesc, existing);
      }

      if (el.clickable) {
        this.clickableElements.push(i);
      }
      if (el.raw.role === 'INPUT' || (el.className || '').toLowerCase().includes('edittext')) {
        this.inputElements.push(i);
      }
      if (el.scrollable || (el.className || '').toLowerCase().includes('scroll') || (el.className || '').toLowerCase().includes('recycler')) {
        this.scrollableElements.push(i);
      }
    }

    // Fourth pass: Analyze scrollable containers
    this.scrollContainers = ScrollContainerAnalyzer.analyzeScreen(this.screen);
  }

  /**
   * Walks upward through the parent chain until an actionable/clickable element is found.
   */
  findActionableAncestor(elementIndex: number, maxSteps = 4): IndexedElement | null {
    let current = this.elements[elementIndex];
    let steps = 0;

    while (current && current.parentIndex !== undefined && steps < maxSteps) {
      const parent = this.elements[current.parentIndex];
      if (parent && (parent.clickable || parent.isActionable)) {
        return parent;
      }
      current = parent;
      steps++;
    }

    return null;
  }

  /**
   * Walks downward through children to find an actionable/clickable element.
   */
  findActionableDescendant(elementIndex: number): IndexedElement | null {
    const el = this.elements[elementIndex];
    if (!el) return null;

    for (const childIdx of el.childrenIndices) {
      const child = this.elements[childIdx];
      if (child.clickable || child.isActionable) {
        return child;
      }
      const deep = this.findActionableDescendant(childIdx);
      if (deep) return deep;
    }

    return null;
  }

  /**
   * Finds the nearest scrollable parent container enclosing this element.
   */
  getScrollableParent(elementIndex: number): IndexedElement | null {
    let current = this.elements[elementIndex];
    while (current && current.parentIndex !== undefined) {
      const parent = this.elements[current.parentIndex];
      if (parent && (parent.scrollable || (parent.className || '').toLowerCase().includes('scroll') || (parent.className || '').toLowerCase().includes('recycler'))) {
        return parent;
      }
      current = parent;
    }
    return null;
  }
}
