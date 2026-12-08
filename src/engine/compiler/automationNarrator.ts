import { CompiledCase, Step, Expect, TargetKind } from '../dsl/types';
import { normalizeTurkishText } from '../resolver/semanticDictionary';

function kindAction(kind?: TargetKind): string {
  switch (kind) {
    case 'BUTTON':
      return 'butonuna dokun';
    case 'CARD':
      return 'kartına dokun';
    case 'ICON':
      return 'ikonuna dokun';
    case 'INPUT':
      return 'alanına dokun';
    case 'TAB':
      return 'sekmesine dokun';
    case 'TOGGLE':
      return 'anahtarına dokun';
    case 'LIST_ITEM':
      return 'öğesine dokun';
    case 'NAVIGATION':
      return 'menüsüne dokun';
    case 'TEXT':
      return 'metnine dokun';
    default:
      return 'öğesine dokun';
  }
}

function directionLabel(dir?: string): string {
  switch (dir) {
    case 'HORIZONTAL':
      return 'yatay';
    case 'VERTICAL':
      return 'dikey';
    case 'LEFT':
      return 'sola';
    case 'RIGHT':
      return 'sağa';
    case 'UP':
      return 'yukarı';
    case 'DOWN':
      return 'aşağı';
    default:
      return 'sağa/sola';
  }
}

export class AutomationNarrator {
  /**
   * Translates structured DSL steps into clear, numbered, deterministic Turkish instructions.
   */
  public static narrateSteps(compiledCase: CompiledCase): string {
    if (!compiledCase.steps || compiledCase.steps.length === 0) {
      return '1. Adım tanımlanmadı.';
    }

    const sentences: string[] = [];
    let stepNumber = 1;

    for (const step of compiledCase.steps) {
      const sentence = this.narrateSingleStep(step);
      if (sentence) {
        sentences.push(`${stepNumber}. ${sentence}`);
        stepNumber++;
      }
    }

    return sentences.join('\n');
  }

  private static narrateSingleStep(step: Step): string {
    switch (step.op) {
      case 'LAUNCH_APP':
        return 'Uygulamayı aç; ana ekran yüklenene kadar bekle.';

      case 'TAP': {
        const target = step.target;
        const targetName = target.label || target.synonyms?.[0] || 'ilgili';
        const action = kindAction(target.kind);
        const container = target.container;
        const inDialog = target.inDialog;

        if (step.explore?.mode === 'SCROLL_CONTAINER') {
          const dir = directionLabel(step.explore.direction);
          if (container) {
            return `"${container}" şeridinde "${targetName}" ${action}; görünmüyorsa şeridi ${dir} kaydırarak ara.`;
          }
          return `"${targetName}" ${action}; görünmüyorsa şeridi ${dir} kaydırarak ara.`;
        }

        if (step.explore?.mode === 'SCROLL_SCREEN') {
          const dir = step.explore.direction === 'UP' ? 'yukarı' : 'aşağı';
          return `"${targetName}" ${action}; görünmüyorsa ekranı ${dir} kaydırarak ara.`;
        }

        if (inDialog) {
          return `Açılan diyalog penceresinde "${targetName}" ${action}.`;
        }

        if (container) {
          return `"${container}" alanında "${targetName}" ${action}.`;
        }

        if (target.region && target.region !== 'ANY') {
          const regMap: Record<string, string> = {
            TOP_RIGHT: 'sağ üstteki',
            TOP_LEFT: 'sol üstteki',
            BOTTOM_RIGHT: 'sağ alttaki',
            BOTTOM_LEFT: 'sol alttaki',
            TOP: 'üst kısımdaki',
            BOTTOM: 'alt kısımdaki',
            CENTER: 'ortadaki',
          };
          const reg = regMap[target.region] || '';
          return `${reg ? reg + ' ' : ''}"${targetName}" ${action}.`;
        }

        return `"${targetName}" ${action}.`;
      }

      case 'TYPE': {
        const target = step.target;
        const targetName = target.label || 'giriş';
        return `"${targetName}" alanına "${step.value}" değerini gir.`;
      }

      case 'SWIPE': {
        const dir = directionLabel(step.direction);
        const cont = step.container ? `"${step.container}" alanını` : 'Ekranı';
        return `${cont} ${dir} kaydır.`;
      }

      case 'BACK':
        return 'Geri (Back) butonuna bas.';

      case 'WAIT_FOR':
        return `Ekranın yüklenmesini bekle (${Math.round((step.timeoutMs || 5000) / 1000)} sn).`;

      case 'HIDE_KEYBOARD':
        return 'Klavyeyi kapat.';

      case 'SELECT_ANY': {
        const cont = step.container ? `"${step.container}" alanında ` : '';
        const targetName = step.target?.label ? `"${step.target.label}" ` : '';
        return `${cont}${targetName}listelenen seçeneklerden birini seç.`;
      }
    }
  }

  /**
   * Translates Expect items into clean human-readable verification statements.
   */
  public static narrateExpectations(compiledCase: CompiledCase): string {
    if (!compiledCase.expect || compiledCase.expect.length === 0) {
      return '1. (görsel kontrol)';
    }

    const sentences: string[] = [];
    let itemNumber = 1;

    for (const exp of compiledCase.expect) {
      const sentence = this.narrateSingleExpect(exp);
      if (sentence) {
        sentences.push(`${itemNumber}. ${sentence}`);
        itemNumber++;
      }
    }

    return sentences.join('\n');
  }

  private static narrateSingleExpect(exp: Expect): string {
    switch (exp.type) {
      case 'SCREEN_TITLE':
        return `Ekran başlığı: "${exp.text}"`;
      case 'TEXT_VISIBLE':
        return `Metin ekranda doğrulanır: "${exp.text}"`;
      case 'TEXT_GONE':
        return `Metin ekrandan kaybolmalıdır: "${exp.text}"`;
      case 'DIALOG_VISIBLE':
        return `Diyalog penceresi açılır: "${exp.titleContains || 'Onay/Bilgi'}"`;
      case 'ELEMENT_VISIBLE':
        return `"${exp.target.label || 'Hedef'}" öğesi görüntülenir`;
      case 'APP_IN_FOREGROUND':
        return 'Uygulama ön planda olmalıdır';
      case 'VISUAL_CHECK':
        return `(görsel kontrol) ${exp.question}`;
    }
  }

  /**
   * Deterministically assigns status: HAZIR, VERİ GEREKLİ, MANUEL, DESTEKLENMİYOR(neden), ÇIKARILDI(kategori)
   */
  public static evaluateCaseStatus(
    compiledCase: CompiledCase,
    exclusionCategories: string[] = ['Ödeme', 'Kredi kartı', '3D Secure', 'OTP']
  ): { status: string; exclusionCategory?: string; exclusionReason?: string; note?: string } {
    const rawStepText = compiledCase.source.stepText || '';
    const normStep = normalizeTurkishText(rawStepText);
    const normExp = normalizeTurkishText(compiledCase.source.expectedText || '');

    // Helper: Extract snippet quote
    const getSnippet = (text: string, maxLen = 60) => {
      const trimmed = text.trim();
      return trimmed.length > maxLen ? trimmed.slice(0, maxLen - 3) + '...' : trimmed;
    };

    // 1. Exclusion Categories Evaluation (ONLY if case's OWN step involves payment info, payment confirmation, or 3D Secure/OTP)
    const has3DSecure = normStep.includes('3d secure') || normStep.includes('3d') || normExp.includes('3d secure');
    const hasPaymentExecution = normStep.includes('gercek odeme') || normStep.includes('odeme akisina devam') || normStep.includes('odemeyi tamamla') || normStep.includes('kredi kart');
    const hasCardDetails = normStep.includes('kart no') || normStep.includes('cvv') || normStep.includes('son kullanma');
    const hasOtpAuth = normStep.includes('sms dogrulama') || normStep.includes('otp') || normStep.includes('dogrulama kodu');

    for (const cat of exclusionCategories) {
      const normCat = normalizeTurkishText(cat);
      if (!normCat) continue;

      if ((normCat.includes('3d') || normCat.includes('secure')) && has3DSecure) {
        return {
          status: `ÇIKARILDI(${cat})`,
          exclusionCategory: cat,
          exclusionReason: `3D Secure aşaması içeriyor: "${getSnippet(rawStepText)}"`,
          note: `Hariç tutma politikası gereği (${cat}) koşuma dahil edilmedi.`,
        };
      }

      if ((normCat.includes('odeme') || normCat.includes('payment')) && (hasPaymentExecution || hasCardDetails)) {
        return {
          status: `ÇIKARILDI(${cat})`,
          exclusionCategory: cat,
          exclusionReason: `Ödeme / kredi kartı işlem adımı içeriyor: "${getSnippet(rawStepText)}"`,
          note: `Hariç tutma politikası gereği (${cat}) koşuma dahil edilmedi.`,
        };
      }

      if ((normCat.includes('kredi kart') || normCat.includes('kart')) && hasCardDetails) {
        return {
          status: `ÇIKARILDI(${cat})`,
          exclusionCategory: cat,
          exclusionReason: `Kredi kartı bilgi girişi içeriyor: "${getSnippet(rawStepText)}"`,
          note: `Hariç tutma politikası gereği (${cat}) koşuma dahil edilmedi.`,
        };
      }

      if ((normCat.includes('otp') || normCat.includes('sms')) && hasOtpAuth) {
        return {
          status: `ÇIKARILDI(${cat})`,
          exclusionCategory: cat,
          exclusionReason: `OTP / SMS doğrulama adımı içeriyor: "${getSnippet(rawStepText)}"`,
          note: `Hariç tutma politikası gereği (${cat}) koşuma dahil edilmedi.`,
        };
      }
    }

    // 2. Unsupported Step Patterns Check (DESTEKLENMİYOR)
    // a) SWIPE_ACTION: Kaynak cümle swipe'ın kendisini eylem olarak istiyorsa
    if (normStep.includes('swipe yap') || normStep.includes('saga ve sola swipe') || normStep.includes('saga sola kaydirma yap')) {
      return {
        status: 'DESTEKLENMİYOR(SWIPE_ACTION)',
        note: `Adım doğrudan swipe eylemi talep ediyor: "${getSnippet(rawStepText)}"`,
      };
    }

    // b) INSPECT: Görsel inceleme / düzen kontrolü talep ediyorsa
    if (normStep.includes('alanini incele') || normStep.includes('ust uste binmis olmadan') || normStep.includes('ekranda eksik bozuk')) {
      return {
        status: 'DESTEKLENMİYOR(INSPECT)',
        note: `Adım görsel/düzen incelemesi talep ediyor: "${getSnippet(rawStepText)}"`,
      };
    }

    // c) CONDITIONAL: "... görüntüleniyorsa"
    if (normStep.includes('goruntuleniyorsa') || normStep.includes('varsa')) {
      return {
        status: 'DESTEKLENMİYOR(CONDITIONAL)',
        note: `Adım koşullu dallanma içeriyor: "${getSnippet(rawStepText)}"`,
      };
    }

    // e) NAVIGATE_TO: "... alanına dön"
    if (normStep.includes('alanina don') || normStep.includes('ekranina don ve')) {
      return {
        status: 'DESTEKLENMİYOR(NAVIGATE_TO)',
        note: `Adım önceki ekrana geri dönme/navigasyon talep ediyor: "${getSnippet(rawStepText)}"`,
      };
    }

    // f) GOAL: "akışı ... ile gerçekleştir / ... ulaşana kadar devam et"
    if (normStep.includes('akisini') && (normStep.includes('gerceklestir') || normStep.includes('devam et') || normStep.includes('ulasana kadar'))) {
      return {
        status: 'DESTEKLENMİYOR(GOAL)',
        note: `Adım çok adımlı hedef akış tamamlama talep ediyor: "${getSnippet(rawStepText)}"`,
      };
    }

    // 3. Manual Auth / Captcha Check
    if (normStep.includes('manual_auth_required') || normStep.includes('guvenlik kodu') || normStep.includes('captcha') || normStep.includes('tahmin etme')) {
      return {
        status: 'MANUEL',
        note: 'Güvenlik kodu / Captcha / Manuel kullanıcı doğrulaması gerektiriyor.',
      };
    }

    // 4. Test Data Check (VERİ GEREKLİ)
    const hasUnboundDataKey = compiledCase.steps.some(
      (s) => s.op === 'TYPE' && s.value.startsWith('{{') && s.value.endsWith('}}') && (!compiledCase.dataBindings || !compiledCase.dataBindings[s.value.slice(2, -2)])
    );
    if (hasUnboundDataKey) {
      return {
        status: 'VERİ GEREKLİ',
        note: 'Senaryo için test verisi atanması bekleniyor.',
      };
    }

    // 5. Default Ready
    return {
      status: 'HAZIR',
      note: 'Otomasyona hazır.',
    };
  }
}
