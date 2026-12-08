import { UIElement } from '../../types/inspector';

export interface LearnedTargetMapping {
  semanticQuery: string;
  resourceId?: string;
  className?: string;
  relativeLocationHint?: string;
  boundsRatio?: [number, number, number, number]; // normalized [x1/w, y1/h, x2/w, y2/h]
  successCount: number;
  lastUsedTimestamp: number;
}

export class ExecutionMemoryCache {
  private static memory: Map<string, LearnedTargetMapping> = new Map();

  /**
   * Generates a stable key based on screen state context and query
   */
  private static generateKey(screenContext: string, query: string): string {
    return `${screenContext.trim().toLowerCase()}::${query.trim().toLowerCase()}`;
  }

  /**
   * Records a successfully resolved semantic target for future fast-path deterministic lookup.
   */
  static recordSuccess(screenContext: string, query: string, element: UIElement, screenWidth = 1080, screenHeight = 2400): void {
    const key = this.generateKey(screenContext, query);
    const existing = this.memory.get(key);

    const boundsRatio: [number, number, number, number] = [
      element.bounds[0] / screenWidth,
      element.bounds[1] / screenHeight,
      element.bounds[2] / screenWidth,
      element.bounds[3] / screenHeight,
    ];

    const mapping: LearnedTargetMapping = {
      semanticQuery: query,
      resourceId: element.resourceId || undefined,
      className: element.className || undefined,
      boundsRatio,
      successCount: (existing?.successCount || 0) + 1,
      lastUsedTimestamp: Date.now(),
    };

    this.memory.set(key, mapping);
  }

  /**
   * Retrieves a learned mapping if available and verified.
   */
  static getLearnedTarget(screenContext: string, query: string): LearnedTargetMapping | undefined {
    const key = this.generateKey(screenContext, query);
    return this.memory.get(key);
  }

  /**
   * Clears memory cache (e.g. on new test suite load or device reset).
   */
  static clear(): void {
    this.memory.clear();
  }
}
