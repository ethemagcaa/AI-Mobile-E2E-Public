import { ScreenModel } from '../../types/inspector';
import { StructuredAction, ScreenHistoryItem } from '../../types/agent';
import { normalizeTurkishText } from '../excelService';

export interface ScreenFingerprint {
  id: string;
  packageName: string;
  activity: string;
  elementCount: number;
  topTextDigest: string;
  semanticLabel?: string;
  firstSeenAt: number;
  visitCount: number;
}

export class AgentMemory {
  private knownScreens: Map<string, ScreenFingerprint> = new Map();
  private screenHistory: ScreenHistoryItem[] = [];
  private actionHistory: StructuredAction[] = [];

  /**
   * Ekran modeli üzerinden deterministik fingerprint üretir.
   */
  static generateFingerprint(screen: ScreenModel): string {
    const pkg = screen.packageName || 'unknown_pkg';
    const count = screen.elementCount || screen.elements.length;

    // Ekrandaki en belirgin ilk 5 metin öğesini sırala ve özetle
    const significantTexts = screen.elements
      .filter((e) => e.visible && e.text.trim().length >= 2)
      .map((e) => normalizeTurkishText(e.text))
      .slice(0, 5)
      .sort()
      .join('|');

    return `${pkg}_c${count}_${significantTexts}`;
  }

  /**
   * Ekranı gözlemle ve ziyaret hafızasına kaydet.
   */
  recordScreen(screen: ScreenModel, semanticLabel?: string): ScreenFingerprint {
    const fpId = AgentMemory.generateFingerprint(screen);
    const existing = this.knownScreens.get(fpId);

    if (existing) {
      existing.visitCount += 1;
      if (semanticLabel && !existing.semanticLabel) {
        existing.semanticLabel = semanticLabel;
      }
      return existing;
    }

    const newFp: ScreenFingerprint = {
      id: fpId,
      packageName: screen.packageName || 'app',
      activity: 'MainActivity',
      elementCount: screen.elements.length,
      topTextDigest: screen.elements.slice(0, 3).map((e) => e.text).join(', '),
      semanticLabel,
      firstSeenAt: Date.now(),
      visitCount: 1,
    };

    this.knownScreens.set(fpId, newFp);
    this.screenHistory.push({
      timestamp: Date.now(),
      packageName: newFp.packageName,
      elementCount: newFp.elementCount,
      summary: newFp.topTextDigest,
      fingerprint: fpId,
      keyElements: screen.elements.filter((e) => e.clickable && e.text).map((e) => e.text).slice(0, 10),
    });

    return newFp;
  }

  /**
   * Eylemi kaydet ve döngü (Loop) kontrolü yap.
   */
  recordAction(action: StructuredAction): boolean {
    this.actionHistory.push(action);
    return this.detectLoop();
  }

  /**
   * 3 kez art arda aynı aksiyon + hedef + ekran fingerprint tekrarı olup olmadığını kontrol eder.
   */
  detectLoop(): boolean {
    if (this.actionHistory.length < 3) return false;
    const last3 = this.actionHistory.slice(-3);
    const first = last3[0];

    const isSameType = last3.every((a) => a.type === first.type);
    const isSameTarget = last3.every(
      (a) => (a.target?.text || a.target?.resourceId || a.target?.elementId) ===
        (first.target?.text || first.target?.resourceId || first.target?.elementId)
    );

    return isSameType && isSameTarget;
  }

  getKnownScreens(): ScreenFingerprint[] {
    return Array.from(this.knownScreens.values());
  }

  getScreenHistory(): ScreenHistoryItem[] {
    return this.screenHistory;
  }

  clear(): void {
    this.knownScreens.clear();
    this.screenHistory = [];
    this.actionHistory = [];
  }
}
