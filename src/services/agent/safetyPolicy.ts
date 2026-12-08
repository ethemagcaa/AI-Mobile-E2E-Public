import { normalizeTurkishText } from '../excelService';
import { StructuredAction } from '../../types/agent';

export interface SafetyCheckResult {
  isSafe: boolean;
  policyTriggered?: string;
  reason?: string;
  suggestedAction?: 'HALT_BEFORE_PAYMENT' | 'BLOCK' | 'ALLOW';
}

export class SafetyPolicy {
  private static readonly RISKY_FINANCIAL_PATTERNS = [
    'odemeyi onayla',
    'satin almayi onayla',
    'islemi onayla',
    'onayla ve ode',
    '3d secure onayla',
    'karttan tahsil et',
    'hesabi kalici olarak sil',
    'hesap silmeyi onayla',
  ];

  /**
   * Kontrolsüz gerçek satın alma / ödeme onayı ve geri dönüşü olmayan işlemleri engeller (Safe Boundary).
   * Menü ve kart navigasyonları (örn: "Paket/TL Yükle/Fatura Öde", "Faturasız Paket Al") serbesttir.
   */
  static evaluateAction(action: StructuredAction, targetText?: string): SafetyCheckResult {
    const rawText = (action.text || '') + ' ' + (targetText || '') + ' ' + (action.target?.text || '');
    const normalized = normalizeTurkishText(rawText);

    for (const pattern of this.RISKY_FINANCIAL_PATTERNS) {
      if (normalized.includes(pattern)) {
        return {
          isSafe: false,
          policyTriggered: 'SAFE_BOUNDARY_FINANCIAL_TRANSACTION',
          reason: `Gerçek finansal işlem onay adımı tespit edildi ("${pattern}"). Test güvenliği gereği otomatik tetiklenmedi.`,
          suggestedAction: 'HALT_BEFORE_PAYMENT',
        };
      }
    }

    return { isSafe: true, suggestedAction: 'ALLOW' };
  }

  static isSafeBoundaryIntent(intentText: string): boolean {
    const normalized = normalizeTurkishText(intentText);
    return this.RISKY_FINANCIAL_PATTERNS.some((pat) => normalized.includes(pat));
  }
}
