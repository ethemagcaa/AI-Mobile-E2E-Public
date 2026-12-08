import {
  CompiledCase,
  CompiledCaseSchema,
  CompiledPlan,
  CompiledPlanSchema,
  Expect,
  Step,
} from '../dsl/types';
import { PlanLinter } from './planLinter';
import {
  createGeminiClient,
  getGeminiModel,
  getGeminiFallbackModels,
  withTimeout,
} from '../../config/aiConfig';

const PROMPT_VERSION = '1.1';

/**
 * Turkish and unicode normalization helper for exact & substring grounding checks.
 */
export function trNormalize(text: string): string {
  if (!text) return '';
  return text
    .toLowerCase()
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * System prompt that defines the DSL translation rules, enum constraints, and anti-hallucination policies.
 * STRICT RULE: No scenario or vendor-specific names hardcoded in engine logic.
 * Uses strictly generic mock domains (E-Commerce, Settings, Music, Chat).
 */
const SYSTEM_PROMPT = `Sen profesyonel bir mobil test otomasyonu derleyicisisin (DSL Compiler v${PROMPT_VERSION}).
Görevin: Doğal dilde yazılmış mobil test adımlarını ve beklenen sonuçlarını, deterministik test motorunun çalıştırabileceği kesin ve yapılandırılmış JSON DSL (CompiledCase) formatına çevirmektir.

=== TEMEL KURALLAR ===
1. EKRAN BAĞLAMI VE DİYALOG (SCREEN CONTEXT & DIALOG):
   - "X ekranında", "Ana sayfada", "Profil sayfasında" gibi ifadeler tıklanacak hedef değildir. Bunlar 'target.screenContext' alanına yazılır (örn. screenContext: "Sepetim").
   - screenContext sadece arama için bir ipucudur, asla assert edilmez ve precondition olarak uydurulmaz.
   - Eğer adım bir popup/dialog/açılır pencere içinde gerçekleşiyorsa (örn. "Pop up'ında", "onay diyaloğunda", "modal pencerede"): 'target.inDialog: true' yap.

2. ADIMLAR VE EYLEMLER (OPERATIONS):
   - 'op': 'LAUNCH_APP' | 'TAP' | 'TYPE' | 'SWIPE' | 'BACK' | 'WAIT_FOR' | 'HIDE_KEYBOARD' | 'SELECT_ANY'
   - "Klavye kapatılır", "klavyeyi kapat", "klavyeden çık" ifadeleri için { "op": "HIDE_KEYBOARD" } üret (ASLA BACK olarak üretme).
   - "listelenen herhangi bir X'e tıklanır/dokunulur", "ilgili kart/paket/seçenek seçilir", "listeden birini seç", "herhangi bir seçenek seçilir" ifadeleri için { "op": "SELECT_ANY" } üret.
   - 'op' TYPE ise 'value' alanına yazılacak metni (örn: value: "{{ORNEK_KEY}}" veya metindeki açık literal) MUTLAKA ekle. Asla uydurma numara yazma.
   - 'explore' alanı varsayılan olarak { "mode": "NONE" } olmalıdır.
   - Sadece cümle açıkça aramayı veya kaydırmayı belirtiyorsa (örn. "görünmüyorsa sağa kaydır", "aşağı kaydırarak bul") veya hedef bir yatay/dikey bölümün içindeyse { "mode": "SCROLL_CONTAINER", "direction": "HORIZONTAL"|"VERTICAL"|"AUTO", "maxSwipes": 6 } veya { "mode": "SCROLL_SCREEN", "direction": "DOWN"|"UP", "maxSwipes": 5 } üret.

3. İKON, ROL VE BÖLGE KURALLARI (ICONS, ROLES & REGION):
   - 'kind' YALNIZCA şunlar olabilir: 'TEXT' | 'BUTTON' | 'ICON' | 'INPUT' | 'CARD' | 'LIST_ITEM' | 'TAB' | 'DIALOG_ACTION' | 'TOGGLE' | 'NAVIGATION'.
   - 'role' YALNIZCA şunlar olabilir: 'CLOSE' | 'BACK' | 'SEARCH' | 'SUBMIT' | 'CANCEL' | 'CONFIRM' | 'MENU' | 'SHARE' | 'MORE' | 'ADD' | 'DELETE' | 'EDIT' | 'SETTINGS' | 'NEXT' | 'NONE'.
   - 'region': SADECE metinde açıkça bir yön/konum kelimesi geçiyorsa ('sağ üst', 'sol üst', 'sağ alt', 'sol alt', 'üst', 'alt', 'sağ', 'sol', 'ortada', 'top right', 'top left', 'bottom') 'TOP_RIGHT' | 'TOP_LEFT' | 'BOTTOM_RIGHT' | 'BOTTOM_LEFT' | 'TOP' | 'BOTTOM' | 'CENTER' üret. Metinde açık bir yön yoksa MUTLAKA 'ANY' üret.
   - 'kind' ICON ise ve ekranda görünen bir metin tarif edilmiyorsa 'label' BOŞ (undefined veya "") olmalıdır. "çarpı", "artı", "çöp kutusu" gibi ifadeler label DEĞİL, 'synonyms' listesidir.
   - 'synonyms' sadece insanın ekranda veya erişilebilirlik açıklamasında görebileceği kelimeler olmalıdır (örn. ["Kapat", "Close", "X", "Çarpı"], ["Sil", "Delete"], ["Artı", "Ekle", "+"]). Asla resource-id parçaları (btn_close, icon_trash vb.) YAZMA.

4. UYDURMA YASAĞI VE BEKLENEN SONUÇLARIN BÖLÜNMESİ (EXPECT SPLITTING & ANTI-HALLUCINATION):
   - Expect içindeki her 'text' veya 'titleContains' değeri, verilen test adımında veya beklenen sonucunda BİREBİR GEÇMEK ZORUNDADIR. Cümlede açıkça yazmayan bir metni ASLA UYDURMA.
   - Eğer beklenen sonuç hem somut metinler (bölüm, buton, başlık adları) hem de genel ifadeler ("ana ekranın açıldığı") içeriyorsa BÖL:
     * Somut metinler için { "type": "TEXT_VISIBLE", "text": "<Somut Ad>" } veya { "type": "SCREEN_TITLE", "text": "<Başlık>" } üret.
     * Genel kalan kısım için { "type": "VISUAL_CHECK", "question": "<Beklenen Sonuç Metni>" } üret.
   - Eğer beklenen sonuç YALNIZCA genel bir ifadeyse ve HİÇBİR somut başlık/metin içermiyorsa: { "type": "VISUAL_CHECK", "question": "<Beklenen Sonuç Metni>" } üret ve notes alanına "NEEDS_CONCRETE_EXPECT" ekle.
   - Somut bir expect maddesi (TEXT_VISIBLE, SCREEN_TITLE, DIALOG_VISIBLE, ELEMENT_VISIBLE) varsa notes alanına "NEEDS_CONCRETE_EXPECT" ASLA YAZMA.

5. GÜVEN (CONFIDENCE):
   - Başlangıç güveni en fazla 0.90 olabilir. Eğer somut expect varsa 0.90, hiç somut expect yoksa 0.65-0.70 ver.

=== GENEL ÖRNEKLER (E-TİCARET & AYARLAR) ===

Örnek 1 (E-Ticaret - Yatay Kategori Kaydırma & Tıklama):
Girdi:
- stepText: "Ana ekranda Çok Satanlar bölümünü bul. Bu bölümdeki seçenekler arasından Kulaklıklar seçeneğini bul ve tıkla. Seçenek ekranda görünmüyorsa Çok Satanlar seçenekleri üzerinde sağa veya sola kaydırarak ara."
- expectedText: "Kulaklıklar ürün listesi ekranının açıldığı doğrulanır."
Çıktı JSON:
{
  "steps": [
    {
      "op": "TAP",
      "target": {
        "kind": "CARD",
        "role": "NONE",
        "label": "Kulaklıklar",
        "container": "Çok Satanlar",
        "screenContext": "Ana ekran",
        "region": "ANY"
      },
      "explore": {
        "mode": "SCROLL_CONTAINER",
        "direction": "HORIZONTAL",
        "maxSwipes": 6
      }
    }
  ],
  "expect": [
    { "type": "SCREEN_TITLE", "text": "Kulaklıklar" }
  ],
  "confidence": 0.9,
  "notes": "Yatay kategori container keşfi ve ekran başlığı doğrulaması"
}

Örnek 2 (Ayarlar - Modal Kapatma İkonu):
Girdi:
- stepText: "Bildirim İzinleri ekranında sağ üstteki çarpı butonuna basılır."
- expectedText: "Emin misiniz? onay diyaloğu açılır."
Çıktı JSON:
{
  "steps": [
    {
      "op": "TAP",
      "target": {
        "kind": "ICON",
        "role": "CLOSE",
        "synonyms": ["Kapat", "Close", "X", "Çarpı"],
        "screenContext": "Bildirim İzinleri",
        "region": "TOP_RIGHT"
      },
      "explore": { "mode": "NONE" }
    }
  ],
  "expect": [
    { "type": "DIALOG_VISIBLE", "titleContains": "Emin misiniz" },
    { "type": "TEXT_VISIBLE", "text": "Emin misiniz" }
  ],
  "confidence": 0.9,
  "notes": "Sağ üst kapat ikonu ve onay diyaloğu"
}

Örnek 3 (Genel İfade + Somut Bölüm İçeren Durum):
Girdi:
- stepText: "Uygulamayı aç."
- expectedText: "Uygulamanın ana ekranının başarıyla açıldığı ve Kampanyalar alanının görüntülendiği doğrulanır."
Çıktı JSON:
{
  "steps": [
    {
      "op": "LAUNCH_APP",
      "fresh": false
    }
  ],
  "expect": [
    { "type": "TEXT_VISIBLE", "text": "Kampanyalar" },
    { "type": "VISUAL_CHECK", "question": "Uygulamanın ana ekranının başarıyla açıldığı ve Kampanyalar alanının görüntülendiği doğrulanır." }
  ],
  "confidence": 0.9,
  "notes": "Uygulama açılışı ve Kampanyalar bölümü doğrulaması"
}
`;

/**
 * Calculates a standard SHA-256 hex hash from string or object content.
 */
export async function computeHash(content: string | object): Promise<string> {
  const text = typeof content === 'string' ? content : JSON.stringify(content);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoder = new TextEncoder();
    const data = encoder.encode(text);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return `hash_${Math.abs(hash).toString(16)}`;
}

export class ScenarioCompiler {
  private static CACHE_KEY_PREFIX = 'ai_mobile_compiled_plan_';

  /**
   * Loads a cached CompiledPlan if the content hash matches.
   */
  public static loadCachedPlan(hash: string): CompiledPlan | null {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const item = window.localStorage.getItem(`${this.CACHE_KEY_PREFIX}${hash}`);
        if (item) {
          const parsed = JSON.parse(item);
          const validated = CompiledPlanSchema.safeParse(parsed);
          if (validated.success) {
            console.log(`[COMPILER] Plan loaded from cache for hash: ${hash}`);
            return validated.data;
          }
        }
      }
    } catch (e) {
      console.warn('[COMPILER] Failed to read cached plan from storage:', e);
    }
    return null;
  }

  /**
   * Clears all compiler caches from storage.
   */
  public static clearCache(): void {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const keysToRemove: string[] = [];
        for (let i = 0; i < window.localStorage.length; i++) {
          const k = window.localStorage.key(i);
          if (k && k.startsWith(this.CACHE_KEY_PREFIX)) {
            keysToRemove.push(k);
          }
        }
        keysToRemove.forEach((k) => window.localStorage.removeItem(k));
        window.localStorage.removeItem('ai_mobile_compiled_plan_latest');
        console.log('[COMPILER] Cache cleared successfully.');
      }
    } catch (e) {
      console.warn('[COMPILER] Failed to clear cache:', e);
    }
  }

  /**
   * Saves a CompiledPlan to storage cache.
   */
  public static saveCachedPlan(plan: CompiledPlan): void {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(
          `${this.CACHE_KEY_PREFIX}${plan.hash}`,
          JSON.stringify(plan)
        );
        window.localStorage.setItem('ai_mobile_compiled_plan_latest', JSON.stringify(plan));
        console.log(`[COMPILER] Plan saved to cache for hash: ${plan.hash}`);
      }
    } catch (e) {
      console.warn('[COMPILER] Failed to save plan to storage:', e);
    }
  }

  /**
   * Compiles a single test case into a CompiledCase using Gemini with retry on schema violation,
   * deterministic post-validation grounding checks, and calibrated confidence calculation.
   */
  public static async compileCase(
    id: string,
    title: string,
    stepText: string,
    expectedText: string,
    options?: {
      precondition?: Expect[];
      dependsOn?: string[];
      dataKeys?: string[];
      targetDataText?: string;
    }
  ): Promise<CompiledCase> {
    const aiClient = createGeminiClient();
    const primaryModel = getGeminiModel();
    const fallbackModels = getGeminiFallbackModels();
    const modelsToTry = [primaryModel, ...fallbackModels.filter((m) => m !== primaryModel)];

    if (!aiClient) {
      throw new Error(`Gemini API Key yapılandırılmamış (.env veya Settings ekranından ekleyiniz). Case ${id} derlenemedi.`);
    }

    const promptUser = `Test Adımı: "${stepText}"
Beklenen Sonuç: "${expectedText}"

Lütfen bu test adımını belirtilen kurallara ve JSON şemasına tam uyacak şekilde tek bir JSON objesi olarak üret. Sadece JSON döndür.`;

    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    let lastError: any = null;
    let didRetry = false;
    const MAX_ATTEMPTS_PER_MODEL = 3;
    const BACKOFF_DELAYS = [2000, 5000, 10000];

    for (const model of modelsToTry) {
      for (let attempt = 0; attempt < MAX_ATTEMPTS_PER_MODEL; attempt++) {
        try {
          const response1 = await withTimeout(
            aiClient.models.generateContent({
              model,
              contents: promptUser,
              config: {
                systemInstruction: SYSTEM_PROMPT,
                responseMimeType: 'application/json',
              },
            }),
            25000,
            `Scenario compilation for ${id} on ${model}`
          );

          let parsedJson = this.extractAndCleanJson(response1.text?.trim() || '{}');
          let rawCandidate = {
            id,
            title,
            source: { stepText, expectedText },
            precondition: options?.precondition || [],
            dependsOn: options?.dependsOn,
            dataKeys: options?.dataKeys,
            targetDataText: options?.targetDataText,
            compiledWith: { model, promptVersion: PROMPT_VERSION },
            ...parsedJson,
          };

          let validation = CompiledCaseSchema.safeParse(rawCandidate);

          if (!validation.success) {
            didRetry = true;
            console.warn(`[COMPILER] Zod validation failed for ${id} on attempt ${attempt + 1}. Retrying with schema feedback...`);

            const retryPrompt = `İlk ürettiğin JSON şema doğrulamadan geçmedi. Hatalar:
${JSON.stringify(validation.error.format(), null, 2)}

Hatalı JSON:
${JSON.stringify(parsedJson, null, 2)}

Önemli Kısıtlar:
- 'op': 'LAUNCH_APP' | 'TAP' | 'TYPE' | 'SWIPE' | 'BACK' | 'WAIT_FOR' | 'HIDE_KEYBOARD' | 'SELECT_ANY'
- 'kind': 'TEXT' | 'BUTTON' | 'ICON' | 'INPUT' | 'CARD' | 'LIST_ITEM' | 'TAB' | 'DIALOG_ACTION' | 'TOGGLE' | 'NAVIGATION'
- 'role': 'CLOSE' | 'BACK' | 'SEARCH' | 'SUBMIT' | 'CANCEL' | 'CONFIRM' | 'MENU' | 'SHARE' | 'MORE' | 'ADD' | 'DELETE' | 'EDIT' | 'SETTINGS' | 'NEXT' | 'NONE'
- 'region': 'TOP_LEFT' | 'TOP' | 'TOP_RIGHT' | 'CENTER' | 'BOTTOM_LEFT' | 'BOTTOM' | 'BOTTOM_RIGHT' | 'ANY'
- 'op' 'SWIPE' ise direction YALNIZCA 'LEFT' | 'RIGHT' | 'UP' | 'DOWN' olabilir.
- 'explore': { "mode": "NONE" } veya { "mode": "SCROLL_CONTAINER", "direction": "HORIZONTAL"|"VERTICAL"|"AUTO", "maxSwipes": 6 } veya { "mode": "SCROLL_SCREEN", "direction": "DOWN"|"UP", "maxSwipes": 5 }

Lütfen hataları düzelterek geçerli şemaya uygun tek bir JSON objesi üret.`;

            const response2 = await withTimeout(
              aiClient.models.generateContent({
                model,
                contents: `${promptUser}\n\n${retryPrompt}`,
                config: {
                  systemInstruction: SYSTEM_PROMPT,
                  responseMimeType: 'application/json',
                },
              }),
              25000,
              `Scenario compilation retry for ${id} on ${model}`
            );

            parsedJson = this.extractAndCleanJson(response2.text?.trim() || '{}');
            rawCandidate = {
              id,
              title,
              source: { stepText, expectedText },
              precondition: options?.precondition || [],
              dependsOn: options?.dependsOn,
              dataKeys: options?.dataKeys,
              targetDataText: options?.targetDataText,
              compiledWith: { model, promptVersion: PROMPT_VERSION },
              ...parsedJson,
            };

            validation = CompiledCaseSchema.safeParse(rawCandidate);
            if (!validation.success) {
              throw new Error(`Schema validation failed on retry: ${validation.error.message}`);
            }
          }

          // Apply deterministic post-validation rules & confidence calibration
          const calibrated = this.applyDeterministicPostRules(
            { ...validation.data, dataKeys: options?.dataKeys || validation.data.dataKeys, targetDataText: options?.targetDataText || validation.data.targetDataText },
            stepText,
            expectedText,
            didRetry,
            options?.precondition,
            options?.dependsOn
          );

          return calibrated;
        } catch (err: any) {
          lastError = err;
          const errMsg = err?.message || String(err);
          const is503 = err?.status === 503 || errMsg.includes('503') || errMsg.includes('UNAVAILABLE') || errMsg.includes('high demand') || errMsg.includes('overloaded');
          const is429 = err?.status === 429 || errMsg.includes('429') || errMsg.includes('Quota exceeded') || errMsg.includes('RESOURCE_EXHAUSTED');
          const isTimeoutOrNetwork = err?.name === 'TimeoutError' || errMsg.includes('timed out') || errMsg.includes('Timeout') || errMsg.includes('fetch failed') || errMsg.includes('NetworkError') || errMsg.includes('ECONNRESET') || errMsg.includes('ETIMEDOUT');

          const isRetryable = is503 || is429 || isTimeoutOrNetwork;

          if (isRetryable && attempt < MAX_ATTEMPTS_PER_MODEL - 1) {
            let waitMs = BACKOFF_DELAYS[attempt] || 5000;
            if (is429) {
              const match = errMsg.match(/retry in ([0-9.]+)s/i);
              if (match && match[1]) {
                waitMs = Math.max(waitMs, Math.ceil(parseFloat(match[1]) * 1000) + 1500);
              }
            }
            console.log(
              `[COMPILER:RETRY] Case "${id}" | Model "${model}" | Deneme ${attempt + 1}/${MAX_ATTEMPTS_PER_MODEL} başarısız (${is503 ? '503 UNAVAILABLE' : is429 ? '429 RATE_LIMIT' : 'TIMEOUT/NETWORK'}). ${Math.round(waitMs / 1000)}s sonra yeniden deneniyor...`
            );
            await sleep(waitMs);
            continue;
          }

          console.warn(`[COMPILER] Model "${model}" denemesi (${attempt + 1}/${MAX_ATTEMPTS_PER_MODEL}) başarısız oldu for ${id}:`, errMsg);

          if (attempt === MAX_ATTEMPTS_PER_MODEL - 1) {
            console.log(`[COMPILER:MODEL_FALLBACK] Case "${id}" için "${model}" modeli tükendi, sonraki modele geçiliyor...`);
          }
        }
      }
    }

    throw new Error(`COMPILE_ERROR (${id}): ${lastError?.message || 'Tüm AI modelleri ve denemeleri tükendi'}`);
  }

  /**
   * Deterministic Post-Compilation Pipeline:
   * 1. Grounding checks: Removes ungrounded expects not in source text.
   * 2. Icon hygiene: Clears label if kind === 'ICON' and label matches generic icon names.
   * 3. Precondition enforcement: Uses previous case's valid expect list (TEXT_VISIBLE, DIALOG_VISIBLE, SCREEN_TITLE, ELEMENT_VISIBLE).
   * 4. Confidence calibration: Starts at <= 0.90, penalties for ungrounded (-0.3), concrete-missing (-0.2), retry (-0.1), roleless-icon (-0.2).
   */
  public static applyDeterministicPostRules(
    rawCase: CompiledCase,
    stepText: string,
    expectedText: string,
    didRetry: boolean,
    preconditionOverride?: Expect[],
    dependsOnOverride?: string[],
    isWeakPrecondition = false
  ): CompiledCase {
    const combinedNorm = trNormalize(`${stepText} ${expectedText}`);
    let notesList: string[] = rawCase.notes ? [rawCase.notes] : [];

    let hasUngrounded = false;
    let hasConcreteMissing = false;
    let hasRolelessIcon = false;

    // 1. Enforce Preconditions and Dependencies from caller
    const allowedPreTypes = ['TEXT_VISIBLE', 'DIALOG_VISIBLE', 'SCREEN_TITLE', 'ELEMENT_VISIBLE'];
    let finalPreconditions = preconditionOverride !== undefined ? preconditionOverride : (rawCase.precondition || []);
    finalPreconditions = finalPreconditions.filter((exp) => allowedPreTypes.includes(exp.type));

    if (isWeakPrecondition && !notesList.some((n) => n.includes('WEAK_PRECONDITION'))) {
      notesList.push('WEAK_PRECONDITION');
    }

    const finalDependsOn = dependsOnOverride !== undefined ? dependsOnOverride : rawCase.dependsOn;

    // 2. Validate and Ground each Expect Item against source text
    const groundedExpects: Expect[] = [];

    for (const exp of rawCase.expect) {
      if (exp.type === 'TEXT_VISIBLE' || exp.type === 'TEXT_GONE' || exp.type === 'SCREEN_TITLE') {
        const normExpText = trNormalize(exp.text);
        if (normExpText.length > 0 && combinedNorm.includes(normExpText)) {
          groundedExpects.push(exp);
        } else {
          hasUngrounded = true;
          notesList.push(`UNGROUNDED_EXPECT_REMOVED: "${exp.text}"`);
        }
      } else if (exp.type === 'DIALOG_VISIBLE') {
        if (exp.titleContains) {
          const normTitle = trNormalize(exp.titleContains);
          if (normTitle.length > 0 && combinedNorm.includes(normTitle)) {
            groundedExpects.push(exp);
          } else {
            hasUngrounded = true;
            notesList.push(`UNGROUNDED_EXPECT_REMOVED: "${exp.titleContains}"`);
            groundedExpects.push({ type: 'DIALOG_VISIBLE' });
          }
        } else {
          groundedExpects.push(exp);
        }
      } else if (exp.type === 'ELEMENT_VISIBLE') {
        if (exp.target.label) {
          const normLabel = trNormalize(exp.target.label);
          if (normLabel.length > 0 && combinedNorm.includes(normLabel)) {
            groundedExpects.push(exp);
          } else {
            hasUngrounded = true;
            notesList.push(`UNGROUNDED_EXPECT_REMOVED: "${exp.target.label}"`);
          }
        } else {
          groundedExpects.push(exp);
        }
      } else {
        groundedExpects.push(exp);
      }
    }

    // If all expects were removed or empty, fallback to VISUAL_CHECK
    if (groundedExpects.length === 0) {
      groundedExpects.push({
        type: 'VISUAL_CHECK',
        question: expectedText,
      });
      hasConcreteMissing = true;
      if (!notesList.some((n) => n.includes('NEEDS_CONCRETE_EXPECT'))) {
        notesList.push('NEEDS_CONCRETE_EXPECT');
      }
    }

    // Rule 5: Container / Section names cannot be SCREEN_TITLE (must be TEXT_VISIBLE)
    const CONTAINER_SECTION_WORDS = [
      'misafir islemler', 'baska hat icin islem yap', 'paket tl yukle fatura ode',
      'islemler', 'kategoriler', 'secenekler', 'cok satanlar', 'kategori alani'
    ];
    for (let i = 0; i < groundedExpects.length; i++) {
      const exp = groundedExpects[i];
      if (exp.type === 'SCREEN_TITLE') {
        const normT = trNormalize(exp.text);
        const isContainer =
          CONTAINER_SECTION_WORDS.some((cw) => normT === cw || normT.includes(cw)) ||
          rawCase.steps.some((s) => 'target' in s && s.target?.container && trNormalize(s.target.container) === normT);
        if (isContainer) {
          groundedExpects[i] = {
            type: 'TEXT_VISIBLE',
            text: exp.text,
          };
          notesList.push(`CONTAINER_EXPECT_CONVERTED_TO_TEXT_VISIBLE: "${exp.text}"`);
        }
      }
    }

    // 3. Icon, Target, Region and inDialog Clean-up
    const DIRECTIONAL_WORDS = [
      'sag ust', 'sagust', 'sag alt', 'sagalt', 'sol ust', 'solust', 'sol alt', 'solalt',
      'sagda', 'solda', 'ustte', 'altta', 'ortada', 'ust', 'alt', 'sol', 'sag', 'orta',
      'top right', 'top left', 'bottom right', 'bottom left', 'top', 'bottom', 'left', 'right', 'center'
    ];
    const normStep = trNormalize(stepText);
    const hasDirectionalWord = DIRECTIONAL_WORDS.some((w) => normStep.includes(w));

    const DIALOG_WORDS = ['pop up', 'popup', 'dialog', 'diyalog', 'modal', 'onay penceresi', 'acilir pencere'];

    const cleanedSteps: Step[] = rawCase.steps.map((step, idx) => {
      // Rule 3e: LAUNCH_APP is NEVER converted to TAP
      if (idx === 0 && (normStep.includes('uygulamasini ac') || normStep.includes('uygulamayi ac') || normStep.includes('uygulamayi baslat'))) {
        return {
          op: 'LAUNCH_APP' as const,
          fresh: false,
        };
      }

      if (step.op === 'TAP' || step.op === 'TYPE') {
        const t = { ...step.target };
        
        // Target Label Grounding: Every target label must appear in stepText (Turkish normalized)
        if (t.label) {
          const normLabel = trNormalize(t.label);
          if (normLabel.length > 0 && !normStep.includes(normLabel)) {
            // Label is ungrounded / hallucinated
            notesList.push(`UNGROUNDED_TARGET_LABEL: "${t.label}"`);
            t.label = undefined;
            hasUngrounded = true;
          }
        }

        // Target Container Grounding: Every container must appear in stepText
        if (t.container) {
          const normCont = trNormalize(t.container);
          if (normCont.length > 0 && !normStep.includes(normCont)) {
            t.container = undefined;
            notesList.push(`UNGROUNDED_CONTAINER_REMOVED: "${t.container}"`);
            hasUngrounded = true;
          }
        }

        // Region enforcement: if stepText does NOT specify direction, force ANY
        if (!hasDirectionalWord && t.region !== 'ANY') {
          t.region = 'ANY';
        }

        // inDialog enforcement: if step or context indicates dialog/popup, set inDialog: true
        const normContext = trNormalize(`${stepText} ${t.screenContext || ''}`);
        if (DIALOG_WORDS.some((k) => normContext.includes(k))) {
          t.inDialog = true;
        }

        if (t.kind === 'ICON') {
          // If label matches icon names or is identical to role, clear label (keep in synonyms)
          const normLabel = trNormalize(t.label || '');
          const iconWords = ['carpi', 'kapat', 'arti', 'ekle', 'sil', 'cop kutusu', 'geri', 'ok', 'menu', 'ayarlar'];
          if (iconWords.includes(normLabel) || normLabel === trNormalize(t.role)) {
            t.label = undefined;
          }
          if (t.role === 'NONE') {
            hasRolelessIcon = true;
          }
        }
        return { ...step, target: t };
      }
      return step;
    });

    // 4. Check if concrete expect items exist
    const hasConcreteExpect = groundedExpects.some(
      (e) => e.type === 'TEXT_VISIBLE' || e.type === 'SCREEN_TITLE' || e.type === 'DIALOG_VISIBLE' || e.type === 'ELEMENT_VISIBLE'
    );

    if (hasConcreteExpect) {
      // Clean up spurious NEEDS_CONCRETE_EXPECT if AI wrote it
      notesList = notesList.filter((n) => !n.includes('NEEDS_CONCRETE_EXPECT'));
    } else {
      hasConcreteMissing = true;
      if (!notesList.some((n) => n.includes('NEEDS_CONCRETE_EXPECT'))) {
        notesList.push('NEEDS_CONCRETE_EXPECT');
      }
    }

    // 5. Calibrated Confidence Calculation
    let confidence = Math.min(0.90, rawCase.confidence || 0.90);
    if (hasUngrounded) confidence -= 0.30;
    if (hasConcreteMissing) confidence -= 0.20;
    if (didRetry) confidence -= 0.10;
    if (hasRolelessIcon) confidence -= 0.20;

    confidence = Math.max(0.10, Math.min(0.90, Math.round(confidence * 100) / 100));

    const compiledResult: CompiledCase = {
      ...rawCase,
      precondition: finalPreconditions,
      steps: cleanedSteps,
      expect: groundedExpects,
      dependsOn: finalDependsOn,
      confidence,
      notes: notesList.join('; '),
      compiledWith: {
        model: rawCase.compiledWith?.model || getGeminiModel(),
        promptVersion: PROMPT_VERSION,
      },
    };

    const lintRes = PlanLinter.lintCase(compiledResult, {
      stepText,
      expectedText,
      dataKeys: rawCase.dataKeys,
    });

    return lintRes.caseData;
  }

  /**
   * Compiles an entire array of raw test cases with caching, chaining preconditions, and progress reporting.
   * Continues compiling remaining cases if an individual case encounters an error.
   */
  public static async compileSuite(
    rawCases: Array<{ id: string; title: string; stepText: string; expectedText: string }>,
    optionsOrProgress?:
      | {
          fileHash?: string;
          bypassCache?: boolean;
          onProgress?: (completed: number, total: number) => void;
        }
      | ((completed: number, total: number) => void)
  ): Promise<CompiledPlan> {
    const opts =
      typeof optionsOrProgress === 'function'
        ? { onProgress: optionsOrProgress }
        : optionsOrProgress;

    const hash = opts?.fileHash || (await computeHash(rawCases));

    if (!opts?.bypassCache) {
      const cached = this.loadCachedPlan(hash);
      if (cached) {
        if (opts?.onProgress) opts.onProgress(rawCases.length, rawCases.length);
        return cached;
      }
    }

    const compiledCases: CompiledCase[] = [];
    let previousExpect: Expect[] = [];
    let previousId: string | undefined = undefined;
    let succeededCount = 0;
    let failedCount = 0;

    const allowedPreTypes = ['TEXT_VISIBLE', 'DIALOG_VISIBLE', 'SCREEN_TITLE', 'ELEMENT_VISIBLE'];

    for (let i = 0; i < rawCases.length; i++) {
      const c = rawCases[i];
      const isFirst = i === 0;

      const validPreconditions = isFirst
        ? []
        : previousExpect.filter((exp) => allowedPreTypes.includes(exp.type));

      const isWeak = !isFirst && validPreconditions.length === 0;

      try {
        const compiled = await this.compileCase(
          c.id,
          c.title,
          c.stepText,
          c.expectedText,
          {
            precondition: validPreconditions,
            dependsOn: isFirst ? undefined : (previousId ? [previousId] : undefined),
            dataKeys: (c as any).dataKeys,
            targetDataText: (c as any).targetDataText,
          }
        );

        succeededCount++;

        // Add a slight throttle delay to respect free tier rate limit
        if (i < rawCases.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }

        // Ensure weak precondition note is appended if applicable
        const finalCase = isWeak && !compiled.notes?.includes('WEAK_PRECONDITION')
          ? { ...compiled, notes: compiled.notes ? `${compiled.notes}; WEAK_PRECONDITION` : 'WEAK_PRECONDITION' }
          : compiled;

        compiledCases.push(finalCase);
        previousExpect = finalCase.expect || [];
        previousId = finalCase.id;
      } catch (err: any) {
        failedCount++;
        const errMsg = err?.message || String(err);
        console.error(`[COMPILER:ERROR] Case ${c.id} derlenemedi:`, errMsg);

        const fallbackCase: CompiledCase = {
          id: c.id,
          title: c.title,
          source: { stepText: c.stepText, expectedText: c.expectedText },
          precondition: validPreconditions,
          dependsOn: isFirst ? undefined : (previousId ? [previousId] : undefined),
          dataKeys: (c as any).dataKeys,
          targetDataText: (c as any).targetDataText,
          status: 'COMPILE_ERROR' as any,
          steps: [
            {
              op: 'WAIT_FOR',
              expect: [{ type: 'TEXT_VISIBLE', text: 'COMPILE_ERROR' }],
              timeoutMs: 1000,
            },
          ],
          expect: [
            {
              type: 'VISUAL_CHECK',
              question: c.expectedText || 'Hata nedeniyle derlenemedi',
            },
          ],
          confidence: 0,
          notes: `COMPILE_ERROR: ${errMsg}`,
          compiledWith: {
            model: 'failed',
            promptVersion: PROMPT_VERSION,
          },
        };

        compiledCases.push(fallbackCase);
        previousExpect = [];
        previousId = fallbackCase.id;
      }

      if (opts?.onProgress) {
        opts.onProgress(i + 1, rawCases.length);
      }
    }

    console.log(`[COMPILER:SUMMARY] ${succeededCount}/${rawCases.length} derlendi, ${failedCount} hata.`);

    // Run suite-level linter and disambiguation
    const lintSuiteResults = PlanLinter.lintSuite(
      compiledCases,
      rawCases.map((r) => ({
        stepText: r.stepText,
        expectedText: r.expectedText,
        dataKeys: (r as any).dataKeys,
        targetDataText: (r as any).targetDataText,
      }))
    );
    const finalCases = lintSuiteResults.map((r) => r.caseData);

    const plan: CompiledPlan = {
      version: '1.0',
      hash,
      compiledAt: new Date().toISOString(),
      model: getGeminiModel(),
      cases: finalCases,
    };

    this.saveCachedPlan(plan);
    return plan;
  }

  /**
   * Safely extracts JSON object from raw response string (removes markdown backticks).
   */
  private static extractAndCleanJson(raw: string): any {
    try {
      let clean = raw.trim();
      if (clean.startsWith('```json')) {
        clean = clean.replace(/^```json\s*/, '').replace(/```\s*$/, '');
      } else if (clean.startsWith('```')) {
        clean = clean.replace(/^```\s*/, '').replace(/```\s*$/, '');
      }
      const obj = JSON.parse(clean.trim());

      // Sanitize steps
      if (obj && Array.isArray(obj.steps)) {
        obj.steps = obj.steps.map((st: any) => {
          if (st && st.op === 'SWIPE') {
            let dir = String(st.direction || '').toUpperCase();
            if (dir === 'HORIZONTAL' || dir === 'RIGHT_TO_LEFT') dir = 'LEFT';
            else if (dir === 'LEFT_TO_RIGHT') dir = 'RIGHT';
            else if (dir === 'VERTICAL' || dir === 'TOP_TO_BOTTOM') dir = 'DOWN';
            else if (dir === 'BOTTOM_TO_TOP') dir = 'UP';
            else if (!['LEFT', 'RIGHT', 'UP', 'DOWN'].includes(dir)) dir = 'RIGHT';
            return { ...st, direction: dir };
          }
          return st;
        });
      }

      return obj;
    } catch {
      return {};
    }
  }
}
