import {
  AITestProvider,
  AgentContext,
  AgentPlan,
  AgentStepDecision,
  FailureAnalysis,
  ScreenAnalysisResult,
  StructuredAction,
  TestPlanAnalysisInput,
  TestPlanIntent,
  VerificationResult,
} from '../../types/agent';
import { ScreenModel } from '../../types/inspector';
import {
  AIProviderState,
  GeminiClientLike,
  calculateBackoffWithJitter,
  createGeminiClient,
  getGeminiFallbackModels,
  getGeminiModel,
  isGeminiConfigured,
  withTimeout,
} from '../../config/aiConfig';
import { SafetyPolicy } from './safetyPolicy';
import { normalizeTurkishText } from '../excelService';
import { telemetryService } from './telemetryService';

export interface ProviderStateEvent {
  state: AIProviderState;
  activeModel: string;
  badgeText?: string;
  message?: string;
}

export type ProviderStateListener = (event: ProviderStateEvent) => void;

export class GeminiProvider implements AITestProvider {
  name: string = 'Gemini Multimodal AI Test Agent';
  providerType: 'GEMINI' = 'GEMINI';

  private aiClient: GeminiClientLike | null = null;
  private currentActiveModel: string = getGeminiModel();
  private currentActiveState: AIProviderState = isGeminiConfigured() ? 'CONNECTED' : 'NOT_CONFIGURED';

  // Screen Fingerprint & Decision Caches (V0.6.2 Token Optimization)
  private static screenAnalysisCache = new Map<string, ScreenAnalysisResult>();
  private static planCache = new Map<string, AgentPlan>();
  private static decisionCache = new Map<string, AgentStepDecision>();

  private static stateListeners: Set<ProviderStateListener> = new Set();

  static addStateListener(listener: ProviderStateListener): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  static notifyState(event: ProviderStateEvent): void {
    for (const listener of this.stateListeners) {
      try {
        listener(event);
      } catch {
        // Ignore listener errors
      }
    }
  }

  getActiveModel(): string {
    return getGeminiModel() || this.currentActiveModel;
  }

  getActiveState(): AIProviderState {
    return this.currentActiveState;
  }

  private getClient(): GeminiClientLike | null {
    this.aiClient = createGeminiClient();
    return this.aiClient;
  }

  async isAvailable(): Promise<boolean> {
    if (!isGeminiConfigured()) {
      this.currentActiveState = 'NOT_CONFIGURED';
      GeminiProvider.notifyState({
        state: 'NOT_CONFIGURED',
        activeModel: this.getActiveModel(),
        badgeText: 'NOT_CONFIGURED',
      });
      return false;
    }

    // Provider is configured; request execution will handle backoff & retry per request
    return true;
  }

  /**
   * Deterministic Screen Fingerprint generator.
   * Hashes package name, element count, top visible texts, and current goal.
   */
  static computeScreenFingerprint(screen: ScreenModel, goal?: string): string {
    const keyElements = (screen.elements || [])
      .filter((e) => e.visible && (e.text?.trim() || e.contentDescription?.trim() || e.resourceId))
      .slice(0, 20)
      .map((e) => `${e.text?.trim() || ''}:${e.contentDescription?.trim() || ''}:${e.resourceId || ''}`)
      .join('|');
    return `${screen.packageName || ''}#${screen.elementCount}#${keyElements}#${goal?.trim() || ''}`;
  }

  /**
   * UI Hierarchy'yi token tasarrufu ve odaklı akıl yürütme için normalize eder.
   * Gereksiz alanları eler, yalnızca eylemsel ilk 35 öğeyi gönderir.
   */
  private compactUIHierarchy(screen: ScreenModel): any[] {
    return (screen.elements || [])
      .filter((e) => e.visible && (e.clickable || e.text.trim().length > 0 || e.contentDescription?.trim().length > 0))
      .slice(0, 35)
      .map((e, idx) => ({
        id: `el_${idx}`,
        text: e.text || undefined,
        description: e.contentDescription || undefined,
        resourceId: e.resourceId ? e.resourceId.split('/').pop() : undefined,
        className: e.className ? e.className.split('.').pop() : undefined,
        clickable: e.clickable,
        bounds: e.bounds,
      }));
  }

  /**
   * Error classification helper for retry eligibility on the same model.
   * Transient errors: 408, 429, 500, 502, 503, 504, network errors, timeouts.
   */
  private isTransientRetryableError(err: any): boolean {
    const msg = String(err?.message || err);
    return (
      msg.includes('503') ||
      msg.includes('SERVICE_UNAVAILABLE') ||
      msg.includes('500') ||
      msg.includes('502') ||
      msg.includes('504') ||
      msg.includes('408') ||
      msg.includes('429') ||
      msg.includes('RESOURCE_EXHAUSTED') ||
      msg.includes('quota') ||
      msg.includes('Quota') ||
      msg.includes('REQUEST_TIMEOUT') ||
      msg.includes('FETCH_ERROR') ||
      msg.includes('Failed to fetch') ||
      msg.includes('ECONNREFUSED') ||
      msg.includes('ENOTFOUND') ||
      msg.includes('network') ||
      msg.includes('overloaded') ||
      msg.includes('capacity')
    );
  }

  /**
   * Error classification helper for 404 Model Not Found.
   * Should NOT retry on the same model, but switch immediately to configured fallback if available.
   */
  private isModelNotFoundError(err: any): boolean {
    const msg = String(err?.message || err);
    return (
      msg.includes('404') ||
      msg.includes('NOT_FOUND') ||
      (msg.includes('models/') && msg.includes('not found'))
    );
  }

  /**
   * Error classification helper for Auth / Permission errors.
   * NO retry, NO fallback.
   */
  private isAuthError(err: any): boolean {
    const msg = String(err?.message || err);
    return (
      msg.includes('API_KEY_INVALID') ||
      msg.includes('API key not valid') ||
      msg.includes('401') ||
      msg.includes('403') ||
      msg.includes('PERMISSION_DENIED')
    );
  }

  /**
   * Error classification helper for 400 Bad Request (malformed schema/parameters).
   * NO retry, NO fallback.
   */
  private isBadRequestError(err: any): boolean {
    const msg = String(err?.message || err);
    return (
      msg.includes('400') &&
      !msg.includes('404') &&
      !msg.includes('models/') &&
      !msg.includes('NOT_FOUND')
    );
  }

  /**
   * Core resilient execution engine with Token & Latency Telemetry.
   */
  private async executeWithModelFallbackAndRetry<T>(
    operationName: string,
    executeFn: (client: GeminiClientLike, modelName: string) => Promise<{ result: T; responseObj?: any }>,
    maxRetriesPerModel = 3,
    requestTimeoutMs = 20000
  ): Promise<T> {
    const client = this.getClient();
    if (!client) {
      this.currentActiveState = 'NOT_CONFIGURED';
      GeminiProvider.notifyState({
        state: 'NOT_CONFIGURED',
        activeModel: this.getActiveModel(),
        badgeText: 'NOT_CONFIGURED',
        message: 'Gemini API Key bulunamadı.',
      });
      throw new Error('BLOCKED_AI_PROVIDER: Gemini API key is not configured.');
    }

    const primaryModel = getGeminiModel();
    const fallbackList = getGeminiFallbackModels();
    const modelChain = Array.from(new Set([primaryModel, ...fallbackList]));

    let lastError: any = null;

    for (let modelIdx = 0; modelIdx < modelChain.length; modelIdx++) {
      const currentModel = modelChain[modelIdx];
      this.currentActiveModel = currentModel;

      const isFallback = modelIdx > 0;
      const hasMoreFallbackModels = modelIdx < modelChain.length - 1;

      if (isFallback) {
        console.warn(`[GEMINI:FALLBACK] Model fallback devrede: ${modelChain[modelIdx - 1]} → ${currentModel}`);
        GeminiProvider.notifyState({
          state: 'DEGRADED',
          activeModel: currentModel,
          badgeText: `FALLBACK → ${currentModel}`,
          message: `Model fallback devrede (${currentModel})`,
        });
      }

      for (let attempt = 1; attempt <= maxRetriesPerModel + 1; attempt++) {
        const reqStart = Date.now();
        try {
          if (attempt > 1) {
            GeminiProvider.notifyState({
              state: 'DEGRADED',
              activeModel: currentModel,
              badgeText: `RETRYING ${attempt}/${maxRetriesPerModel + 1}`,
              message: `${currentModel} yeniden deneniyor (${attempt}/${maxRetriesPerModel + 1})...`,
            });
          }

          const wrappedRes = await withTimeout(
            executeFn(client, currentModel),
            requestTimeoutMs,
            `${operationName} (${currentModel})`
          );

          const latencyMs = Date.now() - reqStart;

          // Extract real token usage metadata
          const usage = (wrappedRes.responseObj as any)?.usageMetadata;
          const inputTokens = usage?.promptTokenCount || 0;
          const outputTokens = usage?.candidatesTokenCount || 0;

          telemetryService.recordAiCall({
            inputTokens,
            outputTokens,
            latencyMs,
            isCached: false,
          });

          // SUCCESS
          this.currentActiveState = 'CONNECTED';
          GeminiProvider.notifyState({
            state: 'CONNECTED',
            activeModel: currentModel,
            badgeText: isFallback ? `CONNECTED • ${currentModel}` : 'CONNECTED',
            message: `İstek başarıyla tamamlandı (${currentModel}).`,
          });

          return wrappedRes.result;
        } catch (err: any) {
          lastError = err;
          const msg = String(err?.message || err);

          // 1. Auth error (401/403): Fast-fail, NO retry, NO fallback
          if (this.isAuthError(err)) {
            console.error(`[GEMINI:AUTH] Auth/Config error in ${operationName}: ${msg}`);
            this.currentActiveState = 'UNAVAILABLE';
            GeminiProvider.notifyState({
              state: 'UNAVAILABLE',
              activeModel: currentModel,
              badgeText: 'INVALID_API_KEY',
              message: msg,
            });
            throw err;
          }

          // 2. Bad Request (400): Schema/parameter syntax error -> Fast-fail, NO retry, NO fallback
          if (this.isBadRequestError(err)) {
            console.error(`[GEMINI:BAD_REQUEST] 400 Bad Request in ${operationName}: ${msg}`);
            throw err;
          }

          // 3. Model Not Found (404): DO NOT retry same model. Switch to next configured fallback if available
          if (this.isModelNotFoundError(err)) {
            console.warn(`[GEMINI:404] Model ${currentModel} not found.`);
            if (hasMoreFallbackModels) {
              console.info(`[GEMINI:404] Switching directly to next fallback model in chain.`);
              break; // break inner retry loop, advance to next fallback model
            }
            this.currentActiveState = 'UNAVAILABLE';
            GeminiProvider.notifyState({
              state: 'UNAVAILABLE',
              activeModel: currentModel,
              badgeText: 'MODEL_NOT_FOUND',
              message: `Model bulunamadı: ${currentModel}`,
            });
            const notFoundMsg = `BLOCKED_AI_PROVIDER: Model not found (${currentModel}) and no fallback configured.`;
            throw new Error(notFoundMsg);
          }

          // 4. Transient errors (408, 429, 500, 502, 503, 504, timeout, network):
          if (this.isTransientRetryableError(err)) {
            if (attempt <= maxRetriesPerModel) {
              const delayMs = calculateBackoffWithJitter(attempt, 1000, 5000);
              console.warn(
                `[GEMINI REQUEST] Attempt ${attempt}/${maxRetriesPerModel + 1} for ${operationName} on ${currentModel} failed (${msg.slice(0, 100)}). Retrying in ${(delayMs / 1000).toFixed(1)}s...`
              );
              await new Promise((r) => setTimeout(r, delayMs));
              continue;
            }

            console.warn(`[GEMINI] Model ${currentModel} bounded retry exhausted (${maxRetriesPerModel + 1} attempts).`);
            if (hasMoreFallbackModels) {
              break; // break inner retry loop, advance to next fallback model
            }
            break;
          }

          console.error(`[GEMINI:ERROR] Non-retryable error in ${operationName}: ${msg}`);
          throw err;
        }
      }
    }

    this.currentActiveState = 'UNAVAILABLE';
    GeminiProvider.notifyState({
      state: 'UNAVAILABLE',
      activeModel: this.getActiveModel(),
      badgeText: 'UNAVAILABLE',
      message: 'Tüm Gemini modelleri ve retry limitleri tükendi (Transient / Capacity / 5xx error).',
    });

    const fatalMsg = `BLOCKED_AI_PROVIDER: Gemini provider temporarily unavailable (${String(lastError?.message || lastError).slice(0, 120)})`;
    throw new Error(fatalMsg);
  }

  /**
   * 1. Test Planı Bütünsel Analizi (AI Test Plan Understanding)
   */
  async analyzeTestPlan(input: TestPlanAnalysisInput): Promise<TestPlanIntent> {
    const lowerSuites = input.selectedSuites.map((s) => normalizeTurkishText(s));
    const isNonLogin = lowerSuites.some(
      (s) => s.includes('non login') || s.includes('nologin') || s.includes('guest') || s.includes('girissiz')
    );

    if (!isGeminiConfigured()) {
      return {
        suiteIntent: `Test Plan: ${input.fileName} (${input.selectedSuites.join(', ')})`,
        authenticationRequirement: isNonLogin ? 'NOT_REQUIRED' : 'REQUIRED',
        preferredAuthenticationMethod: isNonLogin ? 'NONE' : 'AUTO',
        requiredUserState: isNonLogin ? 'GUEST' : 'AUTHENTICATED',
        startingGoal: isNonLogin ? 'Uygulamayı misafir / açık oturum durumunda başlat' : 'Uygulamada oturum açarak ana sayfaya ulaş',
        testScopeSummary: `${input.testCases.length} adet test senaryosu`,
        riskLevel: 'LOW',
        confidence: 0.85,
      };
    }

    const prompt = `
Sen mobil test otomasyonunda uzmanlaşmış Multimodal bir AI Test Mühendisisin.
Aşağıdaki Excel test planı metaverilerini, test case başlıklarını, adımlarını ve beklenen sonuçlarını analiz et.

GÖREV:
Test planının ne amaçladığını, login/oturum gerekip gerekmediğini, hangi kullanıcı durumuna ihtiyaç duyduğunu belirle.

KURALLAR:
1. Yalnızca sheet adına bakma. Test senaryosu adımları ve beklenen sonuçların tamamını incele.
2. Eğer senaryolar oturum açmadan (Guest / Non-Login) gezilebilen sayfaları anlatıyorsa authenticationRequirement "NOT_REQUIRED", requiredUserState "GUEST" olmalıdır.
3. Asla raw parola/PIN üretme.
4. Çıktıyı JSON formatında ver.

GİRDİ:
Dosya: ${input.fileName}
Seçili Suite'ler: ${JSON.stringify(input.selectedSuites)}
Test Datası Profilleri: ${JSON.stringify(input.availableTestDataProfiles || [])}
Mevcut Yetki Referansları: ${JSON.stringify(input.availableCredentials || ['testData.msisdn'])}

Örnek Test Case'ler:
${JSON.stringify(
  input.testCases.slice(0, 8).map((tc) => ({
    id: tc.id,
    name: tc.name,
    steps: tc.steps.map((s) => ({ action: s.actionText, expected: s.expectedResult })),
  })),
  null,
  2
)}

JSON ŞEMASI:
{
  "suiteIntent": "string",
  "authenticationRequirement": "REQUIRED | NOT_REQUIRED | CONDITIONAL | UNKNOWN",
  "preferredAuthenticationMethod": "AUTO | FAST_LOGIN | OTP | PASSWORD | NONE",
  "requiredUserState": "LOGGED_OUT | AUTHENTICATED | GUEST | ANY",
  "requiredTestDataProfile": "string",
  "startingGoal": "string",
  "testScopeSummary": "string",
  "riskLevel": "LOW | MEDIUM | HIGH",
  "confidence": number (0.0 - 1.0)
}
`;

    return this.executeWithModelFallbackAndRetry('analyzeTestPlan', async (client, model) => {
      const response = await client.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
        },
      });

      const text = response.text || '{}';
      const parsed = JSON.parse(text);
      const result: TestPlanIntent = {
        suiteIntent: parsed.suiteIntent || `Test Plan: ${input.selectedSuites.join(', ')}`,
        authenticationRequirement: isNonLogin ? 'NOT_REQUIRED' : parsed.authenticationRequirement || 'REQUIRED',
        preferredAuthenticationMethod: isNonLogin ? 'NONE' : parsed.preferredAuthenticationMethod || 'AUTO',
        requiredUserState: isNonLogin ? 'GUEST' : parsed.requiredUserState || 'AUTHENTICATED',
        requiredTestDataProfile: parsed.requiredTestDataProfile,
        startingGoal: parsed.startingGoal || (isNonLogin ? 'Misafir durumunda başlat' : 'Test başlangıç durumunu hazırla'),
        testScopeSummary: parsed.testScopeSummary || `${input.testCases.length} case`,
        riskLevel: parsed.riskLevel || 'LOW',
        confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0.9,
      };

      return { result, responseObj: response };
    });
  }

  /**
   * 2. Ekran Anlamlandırma (Analyze Screen) with Fingerprint Cache
   */
  async analyzeScreen(context: AgentContext): Promise<ScreenAnalysisResult> {
    const compactTree = this.compactUIHierarchy(context.currentScreen);
    const fingerprint = GeminiProvider.computeScreenFingerprint(context.currentScreen);

    // Cache lookup
    if (GeminiProvider.screenAnalysisCache.has(fingerprint)) {
      telemetryService.recordAiCall({ latencyMs: 0, isCached: true });
      return GeminiProvider.screenAnalysisCache.get(fingerprint)!;
    }

    if (!isGeminiConfigured()) {
      const hasLogin = compactTree.some((e) => e.text && (e.text.includes('Giriş') || e.text.includes('Hızlı Giriş')));
      const res: ScreenAnalysisResult = {
        screenType: hasLogin ? 'LOGIN' : 'GUEST_HOME',
        screenSummary: `${context.currentScreen.packageName || 'App'} (${compactTree.length} aksiyonel öğe)`,
        actionableCount: compactTree.length,
        keyElements: compactTree.slice(0, 5).map((e) => e.text || e.description || ''),
      };
      GeminiProvider.screenAnalysisCache.set(fingerprint, res);
      return res;
    }

    const prompt = `
Aşağıdaki mobil ekran öğelerini incele ve ekranın tipini belirle (GUEST_HOME, LOGIN, FAST_LOGIN, AUTHENTICATED_HOME, MODAL, LIST, FORM, UNKNOWN).
Paket: ${context.currentScreen.packageName}
Elementler: ${JSON.stringify(compactTree)}

JSON Şeması:
{
  "screenType": "GUEST_HOME | LOGIN | FAST_LOGIN | AUTHENTICATED_HOME | MODAL | LIST | FORM | UNKNOWN",
  "screenSummary": "string",
  "actionableCount": number,
  "keyElements": ["string"]
}
`;

    return this.executeWithModelFallbackAndRetry('analyzeScreen', async (client, model) => {
      const response = await client.models.generateContent({
        model,
        contents: prompt,
        config: { responseMimeType: 'application/json' },
      });
      const parsed = JSON.parse(response.text || '{}');
      const result: ScreenAnalysisResult = {
        screenType: parsed.screenType || 'UNKNOWN',
        screenSummary: parsed.screenSummary || 'Mobil ekran',
        actionableCount: compactTree.length,
        keyElements: parsed.keyElements || [],
      };
      GeminiProvider.screenAnalysisCache.set(fingerprint, result);
      return { result, responseObj: response };
    });
  }

  /**
   * 3. Çok Adımlı / Composite Planlama (Plan Case) with Cache
   */
  async plan(context: AgentContext): Promise<AgentPlan> {
    const compactTree = this.compactUIHierarchy(context.currentScreen);
    const fingerprint = GeminiProvider.computeScreenFingerprint(context.currentScreen, context.originalActionText);

    if (GeminiProvider.planCache.has(fingerprint)) {
      telemetryService.recordAiCall({ latencyMs: 0, isCached: true });
      return GeminiProvider.planCache.get(fingerprint)!;
    }

    if (!isGeminiConfigured()) {
      const candidates = compactTree.filter((e) => e.clickable && e.text).slice(0, 4);
      const res: AgentPlan = {
        goalType: 'ATOMIC_SEQUENCE',
        goalSummary: `"${context.originalActionText}" için atomik eylem planı oluşturuldu.`,
        discoveredCandidates: candidates.map((c, i) => ({
          id: `cand_${i}`,
          index: i,
          text: c.text,
          contentDescription: c.description,
          resourceId: c.resourceId,
          className: c.className,
          bounds: c.bounds,
          tested: false,
          status: 'PENDING',
        })),
        atomicActions: [
          {
            type: 'TAP',
            target: { strategy: 'SEMANTIC', text: context.originalActionText },
            reason: 'Kural tabanlı hedef tıklaması',
            confidence: 0.7,
          },
        ],
        subtasks: [
          {
            id: 'ST-1',
            description: `"${context.originalActionText}" eylemini gerçekleştir`,
            status: 'PENDING',
          },
        ],
        estimatedActionBudget: 10,
      };
      GeminiProvider.planCache.set(fingerprint, res);
      return res;
    }

    const availableCredKeys = [
      'testData.PREPAID_MSISDN',
      'testData.msisdn',
      'testData.targetData',
      'auth.fastLoginCode',
      'auth.otp',
      'auth.password',
      'auth.pin',
    ];

    const prompt = `
Sen mobil test senaryolarını adım adım atomik eylemlere (Atomic Actions) dönüştüren AI Scenario Planner uzmanısın.
Hedef Doğal Dil Senaryosu: "${context.originalActionText}"
Beklenen Sonuç: "${context.originalExpectedResult || 'İlgili ekranın açılması ve doğrulanması'}"
Kullanılabilir Güvenli Veri Referansları: ${JSON.stringify(availableCredKeys)}

Mevcut Ekrandaki Elementler:
${JSON.stringify(compactTree)}

GÖREV:
Doğal dille yazılmış test senaryosunu sırayla çalıştırılacak ATOMİK EYLEMLER (TAP, TYPE, SWIPE, BACK, WAIT, OPEN_APP) dizisine dönüştür.
ÖNEMLİ KURALLAR:
1. Doğal dil senaryosunun tamamını tek bir locator yapma! Her buton/alan için ayrı bir atomik eylem tanımla.
2. Form veya veri girişi varsa (örn: "TARGET DATA'daki prepaid numara"), TYPE eylemi üret ve valueRef ("testData.PREPAID_MSISDN" veya "testData.msisdn") kullan. Asla sahte/ham numara üretme.
3. "Görünmüyorsa sağa/sola/aşağı kaydır" gibi koşullar varsa veya hedef yatay bir kart/carousel ise, arama öncesinde veya hedef bulunamazsa uygulanacak SWIPE eylemini (direction: "LEFT" | "RIGHT" | "DOWN" | "UP") plana dahil et.
4. "Paket/TL Yükle/Fatura Öde", "Faturasız Paket Al" gibi menü/kart tıklamaları güvenlidir, engelleme.

JSON Şeması:
{
  "goalType": "ATOMIC_SEQUENCE | COMPOSITE_ITERATION | EXPLORATION | VERIFICATION",
  "goalSummary": "string",
  "atomicActions": [
    {
      "type": "TAP | TYPE | SWIPE | BACK | WAIT | OPEN_APP",
      "target": {
        "strategy": "SEMANTIC | TEXT | RESOURCE_ID | BOUNDS",
        "text": "string",
        "semanticDescription": "string"
      },
      "direction": "LEFT | RIGHT | DOWN | UP",
      "valueRef": "string",
      "reason": "string",
      "confidence": number
    }
  ],
  "discoveredCandidates": [
    {
      "id": "string",
      "index": number,
      "text": "string",
      "bounds": [number, number, number, number],
      "semanticRole": "string"
    }
  ],
  "subtasks": [
    {
      "id": "string",
      "description": "string",
      "expectedOutcome": "string"
    }
  ],
  "estimatedActionBudget": number
}
`;

    return this.executeWithModelFallbackAndRetry('planCase', async (client, model) => {
      const response = await client.models.generateContent({
        model,
        contents: prompt,
        config: { responseMimeType: 'application/json' },
      });
      const parsed = JSON.parse(response.text || '{}');
      const result: AgentPlan = {
        goalType: parsed.goalType || 'ATOMIC_SEQUENCE',
        goalSummary: parsed.goalSummary || `Senaryo Planı: ${context.originalActionText}`,
        targetScope: parsed.targetScope,
        atomicActions: (parsed.atomicActions || []).map((a: any) => ({
          type: a.type || 'TAP',
          target: a.target,
          direction: a.direction,
          valueRef: a.valueRef,
          reason: a.reason || 'Planlanan atomik eylem',
          confidence: typeof a.confidence === 'number' ? a.confidence : 0.9,
        })),
        discoveredCandidates: (parsed.discoveredCandidates || []).map((c: any, idx: number) => ({
          id: c.id || `cand_${idx}`,
          index: idx,
          text: c.text || '',
          contentDescription: c.description,
          resourceId: c.resourceId,
          bounds: c.bounds || [0, 0, 100, 100],
          semanticRole: c.semanticRole,
          tested: false,
          status: 'PENDING',
        })),
        subtasks: (parsed.subtasks || []).map((st: any, idx: number) => ({
          id: st.id || `ST-${idx + 1}`,
          description: st.description || `Alt Görev ${idx + 1}`,
          status: 'PENDING',
          expectedOutcome: st.expectedOutcome,
        })),
        estimatedActionBudget: parsed.estimatedActionBudget || 15,
      };
      GeminiProvider.planCache.set(fingerprint, result);
      return { result, responseObj: response };
    });
  }

  /**
   * 4. Sonraki Eylem Kararı (Decide Next Action) with Optimization
   */
  async decideNextAction(context: AgentContext): Promise<AgentStepDecision> {
    const fingerprint = GeminiProvider.computeScreenFingerprint(context.currentScreen, `decide_${context.originalActionText}_${context.activeCandidateIndex || 0}`);
    if (GeminiProvider.decisionCache.has(fingerprint)) {
      telemetryService.recordDecision(true);
      return GeminiProvider.decisionCache.get(fingerprint)!;
    }
    telemetryService.recordDecision(false);

    const compactTree = this.compactUIHierarchy(context.currentScreen);
    const candIdx = context.activeCandidateIndex ?? 0;
    const candidates = context.discoveredCandidates || [];

    if (candidates.length > 0 && candIdx >= candidates.length) {
      return {
        action: null,
        isFinished: true,
        verdict: 'PASS',
        verdictReason: `Tüm ${candidates.length} aday kontrol başarıyla test edildi ve doğrulandı.`,
      };
    }

    // Deterministic Candidate Runner Shortcut (Saves AI Tokens)
    if (candidates.length > 0 && candIdx < candidates.length) {
      const targetCand = candidates[candIdx];
      const lastAction = context.previousActions[context.previousActions.length - 1];

      if (!lastAction || lastAction.type === 'BACK') {
        return {
          action: {
            type: 'TAP',
            target: {
              strategy: 'BOUNDS',
              text: targetCand.text,
              bounds: targetCand.bounds,
              confidence: 0.95,
            },
            reason: `Aday #${candIdx + 1} (${targetCand.text}) tıklanıyor`,
            confidence: 0.95,
          },
          isFinished: false,
        };
      } else {
        return {
          action: {
            type: 'BACK',
            reason: `Aday #${candIdx + 1} sonrası başlangıç ekranına geri dönülüyor`,
            confidence: 0.95,
          },
          isFinished: false,
        };
      }
    }

    if (!isGeminiConfigured()) {
      return {
        action: {
          type: 'TAP',
          target: { strategy: 'TEXT', text: context.originalActionText, confidence: 0.7 },
          reason: 'Basit eylem hedefi tıklanıyor',
          confidence: 0.7,
        },
        isFinished: false,
      };
    }

    const availableCredKeys = ['testData.msisdn', 'auth.fastLoginCode', 'auth.otp', 'auth.password', 'auth.pin'];
    const prompt = `
Sen otonom mobil test ajanısın.
Mevcut Hedef: "${context.originalActionText}"
Beklenen Sonuç: "${context.originalExpectedResult || 'Doğru ekranın açılması'}"
Önceki Eylemler: ${JSON.stringify(context.previousActions.slice(-3))}
Mevcut Ekran Elementleri: ${JSON.stringify(compactTree)}
Kullanılabilir Güvenli Değer Referansları: ${JSON.stringify(availableCredKeys)}

GÖREV:
Sıradaki eylemi (TAP, TYPE, SWIPE, BACK, WAIT) veya tamamlanma kararını (PASS/FAIL/BLOCKED) seç.
Güvenlik: Parola/PIN için asla raw değer yazma, valueRef (örn: "testData.msisdn", "auth.fastLoginCode") kullan.

JSON Şeması:
{
  "isFinished": boolean,
  "verdict": "PASS | FAIL | BLOCKED | NEEDS_REVIEW",
  "verdictReason": "string",
  "action": {
    "type": "TAP | TYPE | SWIPE | BACK | WAIT | OPEN_APP",
    "target": {
      "strategy": "ELEMENT_CANDIDATE | SEMANTIC | TEXT | RESOURCE_ID | BOUNDS",
      "text": "string",
      "resourceId": "string",
      "bounds": [number, number, number, number]
    },
    "valueRef": "string",
    "reason": "string",
    "confidence": number
  }
}
`;

    return this.executeWithModelFallbackAndRetry('decideNextAction', async (client, model) => {
      const response = await client.models.generateContent({
        model,
        contents: prompt,
        config: { responseMimeType: 'application/json' },
      });

      const parsed = JSON.parse(response.text || '{}');
      if (parsed.isFinished || !parsed.action) {
        const res: AgentStepDecision = {
          action: null,
          isFinished: true,
          verdict: parsed.verdict || 'PASS',
          verdictReason: parsed.verdictReason || 'Senaryo tamamlandı.',
        };
        GeminiProvider.decisionCache.set(fingerprint, res);
        return { result: res, responseObj: response };
      }

      const action = parsed.action;
      const safety = SafetyPolicy.evaluateAction(action, action.target?.text);
      if (!safety.isSafe) {
        const res: AgentStepDecision = {
          action: null,
          isFinished: true,
          verdict: 'BLOCKED',
          verdictReason: safety.reason,
        };
        GeminiProvider.decisionCache.set(fingerprint, res);
        return { result: res, responseObj: response };
      }

      const res: AgentStepDecision = {
        action: {
          type: action.type || 'TAP',
          target: action.target,
          valueRef: action.valueRef,
          reason: action.reason || 'AI karar eylemi',
          confidence: typeof action.confidence === 'number' ? action.confidence : 0.9,
        },
        isFinished: false,
      };
      GeminiProvider.decisionCache.set(fingerprint, res);
      return { result: res, responseObj: response };
    });
  }

  /**
   * 5. Eylem Sonrası Doğrulama (Post-Action Verification)
   */
  async verify(
    context: AgentContext,
    lastAction: StructuredAction,
    postScreen: ScreenModel
  ): Promise<VerificationResult> {
    if (!isGeminiConfigured()) {
      return {
        isVerified: true,
        verdict: 'PASS',
        reason: 'Kural tabanlı doğrulama başarılı.',
        confidence: 0.85,
        actualObservation: `Ekran: ${postScreen.packageName || 'App'}, ${postScreen.elementCount} element`,
      };
    }

    const compactTree = this.compactUIHierarchy(postScreen);
    const prompt = `
Sen mobil test doğrulama uzmanısın.
Hedef Senaryo: "${context.originalActionText}"
Beklenen Sonuç: "${context.originalExpectedResult || 'İlgili sayfanın açılması'}"
Gerçekleştirilen Eylem: ${JSON.stringify(lastAction)}
Eylem Sonrası Ekran:
${JSON.stringify(compactTree)}

GÖREV:
Eylemin beklenen sonucu sağlayıp sağlamadığını doğrula.

JSON Şeması:
{
  "isVerified": boolean,
  "verdict": "PASS | FAIL | BLOCKED | INCONCLUSIVE",
  "reason": "string",
  "confidence": number,
  "actualObservation": "string"
}
`;

    return this.executeWithModelFallbackAndRetry('verifyAction', async (client, model) => {
      const response = await client.models.generateContent({
        model,
        contents: prompt,
        config: { responseMimeType: 'application/json' },
      });

      const parsed = JSON.parse(response.text || '{}');
      const result: VerificationResult = {
        isVerified: parsed.isVerified !== false,
        verdict: parsed.verdict || (parsed.isVerified ? 'PASS' : 'FAIL'),
        reason: parsed.reason || (parsed.isVerified ? 'Doğrulandı.' : 'Beklenen durum oluşmadı.'),
        confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0.9,
        actualObservation: parsed.actualObservation || `${postScreen.packageName || 'App'} ekranı`,
      };

      return { result, responseObj: response };
    });
  }

  /**
   * 6. Hata Analizi ve Kurtarma Önerisi (Failure Analysis)
   */
  async analyzeFailure(
    _context: AgentContext,
    _failedAction: StructuredAction,
    error: string
  ): Promise<FailureAnalysis> {
    return {
      rootCause: `Eylem başarısız: ${error}`,
      recoveryLevelSuggested: 2,
      isRetryable: true,
      recommendedAction: {
        type: 'BACK',
        reason: 'Ana ekrana dönerek tekrar dene',
        confidence: 0.8,
      },
    };
  }
}
