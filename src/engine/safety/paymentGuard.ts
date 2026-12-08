import { ScreenSnapshot } from '../resolver/types';
import { Target } from '../dsl/types';
import { normalizeTurkishText } from '../resolver/semanticDictionary';

export type PaymentGateType =
  | 'CARD_INPUT'
  | 'CVV_INPUT'
  | 'EXPIRY_INPUT'
  | 'OTP_INPUT'
  | '3D_SECURE_SCREEN'
  | 'FINAL_PAYMENT_BUTTON';

export interface PaymentGuardDecision {
  isBlocked: boolean;
  gateType?: PaymentGateType;
  reason?: string;
  detectedKeywords?: string[];
  elementId?: string;
}

/**
 * Universal, multi-language dictionary for detecting payment gates,
 * credit card entries, 3D secure authentication screens, and final payment buttons.
 * NEVER contains company/app-specific strings.
 */
export const PAYMENT_GATE_DICTIONARY = {
  CARD_NUMBER: [
    'kredi karti', 'kart numarasi', 'kart no', 'card number', 'credit card', 'pan',
    'kart uzerindeki isim', 'cardholder name', 'kart sahibi'
  ],
  CVV: [
    'cvv', 'cvc', 'guvenlik kodu', 'security code', 'cvv2', 'cvc2', 'kart guvenlik kodu'
  ],
  EXPIRY: [
    'son kullanma', 'expiry date', 'exp date', 'son kull', 'skit', 'mm yy', 'aa yy', 'ay yil'
  ],
  OTP_3D_SECURE: [
    '3d secure', '3d guvenlik', '3d dogrulama', '3d onayi', '3d sifre',
    'sms dogrulama', 'dogrulama kodu', 'onay kodu', 'sms onay', 'sms sifresi',
    'tek kullanimlik sifre', 'otp', 'one time password', 'verification code',
    'banka dogrulama', 'banka sayfasi', 'banka onayi'
  ],
  FINAL_PAY_BUTTON: [
    'odemeyi tamamla', 'odeme yap', 'simdi ode', 'satin al', 'onayla ve ode',
    'pay now', 'complete payment', 'confirm payment', 'buy now', 'siparis ver'
  ],
};

export class PaymentGuard {
  /**
   * Evaluates the current screen snapshot and any proposed action to prevent
   * automated execution on real payment or authentication gates.
   */
  public static inspect(
    snapshot: ScreenSnapshot,
    action?: { type?: string; text?: string; x?: number; y?: number },
    target?: Target
  ): PaymentGuardDecision {
    // 1. Check if screen elements indicate a 3D Secure or OTP authentication page
    for (const el of snapshot.elements) {
      if (!el.visible) continue;
      const rawText = `${el.text || ''} ${el.contentDescription || ''} ${el.resourceId || ''}`;
      const norm = normalizeTurkishText(rawText);

      // Check 3D Secure / OTP
      for (const kw of PAYMENT_GATE_DICTIONARY.OTP_3D_SECURE) {
        if (norm.includes(kw)) {
          return {
            isBlocked: true,
            gateType: '3D_SECURE_SCREEN',
            reason: `3D Secure / OTP doğrulama ekranı tespit edildi ("${kw}"). Güvenlik protokolü gereği işlem durduruldu.`,
            detectedKeywords: [kw],
            elementId: el.id,
          };
        }
      }
    }

    // 2. Check if a WebView contains 3D Secure or Banking indicator
    if (snapshot.webRegions && snapshot.webRegions.length > 0) {
      for (const el of snapshot.elements) {
        if (el.className.toLowerCase().includes('webview') || el.role === 'CARD') {
          const norm = normalizeTurkishText(`${el.text || ''} ${el.contentDescription || ''}`);
          if (PAYMENT_GATE_DICTIONARY.OTP_3D_SECURE.some((kw) => norm.includes(kw))) {
            return {
              isBlocked: true,
              gateType: '3D_SECURE_SCREEN',
              reason: 'WebView içinde 3D Secure / Banka onay ekranı tespit edildi. İşlem durduruldu.',
              elementId: el.id,
            };
          }
        }
      }
    }

    // 3. Inspect target / action elements for Card/CVV/Final-Pay inputs
    if (target) {
      const targetText = normalizeTurkishText(
        `${target.label || ''} ${(target.synonyms || []).join(' ')} ${target.screenContext || ''}`
      );

      // Card input target
      for (const kw of PAYMENT_GATE_DICTIONARY.CARD_NUMBER) {
        if (targetText.includes(kw)) {
          return {
            isBlocked: true,
            gateType: 'CARD_INPUT',
            reason: `Kredi kartı bilgi girişi hedefi ("${kw}") tespit edildi. Güvenlik protokolü gereği engellendi.`,
            detectedKeywords: [kw],
          };
        }
      }

      // CVV input target
      for (const kw of PAYMENT_GATE_DICTIONARY.CVV) {
        if (targetText.includes(kw)) {
          return {
            isBlocked: true,
            gateType: 'CVV_INPUT',
            reason: `CVV / Güvenlik kodu alanı ("${kw}") tespit edildi. Güvenlik protokolü gereği engellendi.`,
            detectedKeywords: [kw],
          };
        }
      }

      // Final payment button target
      for (const kw of PAYMENT_GATE_DICTIONARY.FINAL_PAY_BUTTON) {
        if (targetText.includes(kw)) {
          return {
            isBlocked: true,
            gateType: 'FINAL_PAYMENT_BUTTON',
            reason: `Son-adım ödeme/satın alma butonu ("${kw}") tespit edildi. Güvenlik protokolü gereği otomatik tıklama engellendi.`,
            detectedKeywords: [kw],
          };
        }
      }
    }

    // 4. If typing or tapping into a specific element on screen, verify that element
    if (action && (action.type === 'TAP' || action.type === 'TYPE')) {
      for (const el of snapshot.elements) {
        if (!el.visible) continue;
        const norm = normalizeTurkishText(`${el.text || ''} ${el.contentDescription || ''} ${el.resourceId || ''}`);

        // Check if CVV input field
        if (PAYMENT_GATE_DICTIONARY.CVV.some((kw) => norm.includes(kw))) {
          if (action.type === 'TYPE' || (action.x && action.y && this.isPointInside(action.x, action.y, el.bounds))) {
            return {
              isBlocked: true,
              gateType: 'CVV_INPUT',
              reason: `CVV / Güvenlik kodu alanına erişim tespit edildi [${el.id}]. İşlem durduruldu.`,
              elementId: el.id,
            };
          }
        }

        // Check if Final payment button
        if (PAYMENT_GATE_DICTIONARY.FINAL_PAY_BUTTON.some((kw) => norm.includes(kw))) {
          if (action.x && action.y && this.isPointInside(action.x, action.y, el.bounds)) {
            return {
              isBlocked: true,
              gateType: 'FINAL_PAYMENT_BUTTON',
              reason: `Son-adım ödeme onay butonuna dokunma tespit edildi ("${el.text || el.contentDescription}") [${el.id}]. İşlem durduruldu.`,
              elementId: el.id,
            };
          }
        }
      }
    }

    return { isBlocked: false };
  }

  private static isPointInside(x: number, y: number, bounds: [number, number, number, number]): boolean {
    return x >= bounds[0] && x <= bounds[2] && y >= bounds[1] && y <= bounds[3];
  }
}
