import { invoke } from '@tauri-apps/api/core';
import { ScreenModel } from '../../types/inspector';
import {
  AgentContext,
  AgentPlan,
  AgentStepDecision,
  AITestProvider,
  DiscoveredCandidate,
  ExecutionEvidence,
  StructuredAction,
  StructuredActionType,
  resolveValueRef,
} from '../../types/agent';
import { LiveExecutionTraceItem, TracePhase } from '../../types/runner';
import { AgentProviderManager } from './agentProviderManager';
import { SafetyPolicy } from './safetyPolicy';
import { RecoveryEngine } from './recoveryEngine';
import { normalizeTurkishText } from '../excelService';
import { telemetryService } from './telemetryService';
import { UIStabilityDetector } from './uiStabilityDetector';
import { ExecutionMemoryCache } from './executionMemoryCache';

export interface AITestAgentCallbacks {
  onLog: (message: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void;
  onTrace: (item: LiveExecutionTraceItem) => void;
  onEvidence?: (evidence: ExecutionEvidence) => void;
}

export interface AgentExecutionResult {
  status: 'PASS' | 'FAIL' | 'BLOCKED' | 'NEEDS_REVIEW';
  message: string;
  evidence: ExecutionEvidence[];
  actionsExecuted: number;
  durationMs: number;
}

export class AITestAgent {
  public static readonly MAX_ACTION_BUDGET = 30;
  private static readonly ACTION_WHITELIST: Set<StructuredActionType> = new Set([
    'TAP',
    'TYPE',
    'SWIPE',
    'BACK',
    'WAIT',
    'OPEN_APP',
  ]);

  /**
   * Action whitelist ve safety policy kontrolü
   */
  static validateAction(action: StructuredAction): { valid: boolean; reason?: string } {
    if (!this.ACTION_WHITELIST.has(action.type)) {
      return {
        valid: false,
        reason: `Desteklenmeyen/Güvensiz eylem türü: "${action.type}". Yalnızca whitelist [TAP, TYPE, SWIPE, BACK, WAIT, OPEN_APP] desteklenir.`,
      };
    }

    if (action.confidence < 0.2) {
      return {
        valid: false,
        reason: `Düşük güven skorlu eylem reddedildi (Güven: ${(action.confidence * 100).toFixed(0)}%).`,
      };
    }

    const safety = SafetyPolicy.evaluateAction(action, action.target?.text);
    if (!safety.isSafe) {
      return {
        valid: false,
        reason: safety.reason || 'Güvenlik kuralı ihlali (Safe Boundary).',
      };
    }

    return { valid: true };
  }

  /**
   * Döngü tespiti (Loop Detection): Aynı eylemin 3 defa tekrarlanmasını tespit eder.
   */
  static detectLoop(history: StructuredAction[]): boolean {
    if (history.length < 3) return false;
    const last3 = history.slice(-3);
    const firstType = last3[0].type;
    const firstTarget = last3[0].target?.text || last3[0].target?.resourceId;

    const allSame = last3.every(
      (a) => a.type === firstType && (a.target?.text || a.target?.resourceId) === firstTarget
    );

    return allSame;
  }

  /**
   * Direct Native UI Matcher: Ekrandaki görünür/tıklanabilir öğeler arasında hedef metni arar.
   * Eğer doğrudan eşleşme varsa Gemini token harcamadan deterministic eylem üretir.
   */
  static findDirectTargetMatch(screen: ScreenModel, targetText: string): { element: any; confidence: number } | null {
    const raw = targetText.trim();
    // Complex natural language scenarios with multiple words, sentences or verbs must go through AI Planner
    const words = raw.split(/\s+/);
    if (words.length > 4 || raw.includes('.') || raw.includes(';') || raw.includes('\n')) {
      return null;
    }
    const complexVerbs = ['bul', 'gir', 'yaz', 'kaydir', 'tasi', 'ilerle', 'dogrula', 'kontrol', 'sec', 'tikla', 'target', 'gsm', 'msisdn'];
    const lowerRaw = raw.toLowerCase();
    const verbMatches = complexVerbs.filter((v) => lowerRaw.includes(v));
    if (verbMatches.length > 1) {
      return null;
    }

    const normTarget = normalizeTurkishText(targetText);
    const cleanKeywords = normTarget
      .replace(/karti|butonuna|butonu|sekmesine|tabi|alani|tiklanir|tikla|secilir|basilir/g, '')
      .trim()
      .split(/[-/,\s]+/)
      .filter((k) => k.length > 2);

    if (cleanKeywords.length === 0) return null;

    // 1. Exact text match
    for (const el of screen.elements) {
      if (!el.visible || !el.clickable) continue;
      const elText = normalizeTurkishText(el.text || '');
      const elDesc = normalizeTurkishText(el.contentDescription || '');

      if (elText === normTarget || elDesc === normTarget) {
        return { element: el, confidence: 0.98 };
      }
    }

    // 2. Multi-keyword match (e.g. "Paket" & "TL Yukle" & "Fatura")
    for (const el of screen.elements) {
      if (!el.visible || !el.clickable) continue;
      const combined = normalizeTurkishText(`${el.text || ''} ${el.contentDescription || ''}`);
      const matches = cleanKeywords.filter((k) => combined.includes(k));
      if (matches.length >= 2 || (cleanKeywords.length === 1 && matches.length === 1)) {
        return { element: el, confidence: 0.92 };
      }
    }

    return null;
  }

  /**
   * Icon, Close (X), and Semantic Location-based Target Resolver (V0.8 Non-Text & Icon Understanding)
   */
  static findSemanticOrIconTarget(
    screen: ScreenModel,
    targetQuery: string,
    screenWidth = 1080,
    screenHeight = 2400
  ): { element: any; confidence: number; strategy: string } | null {
    const norm = normalizeTurkishText(targetQuery);

    // 1. Check ExecutionMemoryCache first
    const cached = ExecutionMemoryCache.getLearnedTarget(screen.packageName || '', targetQuery);
    if (cached) {
      const match = screen.elements.find((e) => e.visible && e.clickable && (e.resourceId === cached.resourceId || e.className === cached.className));
      if (match) {
        return { element: match, confidence: 0.99, strategy: 'LEARNED_MEMORY_CACHE' };
      }
    }

    // 2. Close / X Icon in Top Right or Top Bar
    const isCloseQuery = norm.includes('carpi') || norm.includes('kapat') || norm.includes('close') || norm.includes(' x') || norm === 'x' || norm.includes('sag ust');
    if (isCloseQuery) {
      for (const el of screen.elements) {
        if (!el.visible || !el.clickable) continue;
        const res = (el.resourceId || '').toLowerCase();
        const desc = (el.contentDescription || '').toLowerCase();
        const txt = (el.text || '').toLowerCase();
        const isTop = el.bounds[1] < screenHeight * 0.28;
        const isRight = el.bounds[0] > screenWidth * 0.45;

        if ((res.includes('close') || res.includes('kapat') || res.includes('dismiss') || res.includes('cancel') || desc.includes('kapat') || desc.includes('close') || txt === 'x' || txt === '×') && isTop) {
          return { element: el, confidence: 0.98, strategy: 'CLOSE_ICON_ACCESSIBILITY' };
        }
        if (isTop && isRight && (el.className.includes('ImageButton') || el.className.includes('ImageView') || el.className.includes('Button'))) {
          return { element: el, confidence: 0.94, strategy: 'CLOSE_ICON_TOP_RIGHT_SPATIAL' };
        }
      }
    }

    // 3. Dialog specific buttons ("Çıkış", "Vazgeç", "İptal", "Evet")
    if (UIStabilityDetector.isDialogOpen(screen)) {
      for (const el of screen.elements) {
        if (!el.visible || !el.clickable) continue;
        const txt = normalizeTurkishText(`${el.text} ${el.contentDescription}`);
        if (norm.includes('cikis') && txt.includes('cikis')) {
          return { element: el, confidence: 0.99, strategy: 'DIALOG_EXIT_ACTION' };
        }
        if (norm.includes('vazgec') && txt.includes('vazgec')) {
          return { element: el, confidence: 0.99, strategy: 'DIALOG_CANCEL_ACTION' };
        }
      }
    }

    // 4. Direct Target Match
    const direct = this.findDirectTargetMatch(screen, targetQuery);
    if (direct) {
      return { element: direct.element, confidence: direct.confidence, strategy: 'NATIVE_SEMANTIC_MATCH' };
    }

    return null;
  }

  /**
   * AI Agent kontrollü execution loop'unu çalıştırır.
   */
  static async executeGoal(
    deviceId: string,
    initialContext: AgentContext,
    callbacks: AITestAgentCallbacks,
    customProvider?: AITestProvider
  ): Promise<AgentExecutionResult> {
    const { onLog, onTrace, onEvidence } = callbacks;
    const startTime = Date.now();
    const provider = customProvider || AgentProviderManager.getActiveProvider();

    const pushTrace = (
      phase: TracePhase,
      title: string,
      detail?: string,
      status: 'SUCCESS' | 'RUNNING' | 'FAILED' | 'WARNING' | 'INFO' = 'INFO',
      conf?: number
    ) => {
      onTrace({
        id: `agent-trace-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        phase,
        title,
        detail,
        status,
        confidence: conf,
        timestamp: Date.now(),
      });
    };

    // 0. Provider kullanılabilirlik kontrolü
    const isAvailable = await provider.isAvailable();
    if (!isAvailable) {
      const msg = `AI Provider ("${provider.name}") şu anda kullanılamıyor (AI_PROVIDER_UNAVAILABLE).`;
      pushTrace('RESULT', 'AI Provider Kullanılamıyor (BLOCKED_AI_PROVIDER)', msg, 'WARNING');
      onLog(`[AI AGENT:BLOCKED] ${msg}`, 'warning', 'AI_AGENT');
      return {
        status: 'BLOCKED',
        message: msg,
        evidence: [],
        actionsExecuted: 0,
        durationMs: Date.now() - startTime,
      };
    }

    onLog(`[AI AGENT:START] Provider: ${provider.name} | Hedef: "${initialContext.originalActionText}"`, 'info', 'AI_AGENT');

    let plan: AgentPlan;

    // DIRECT NATIVE / ICON UI RESOLUTION CHECK (Priority Optimization)
    const directMatch = this.findSemanticOrIconTarget(initialContext.currentScreen, initialContext.originalActionText);
    if (directMatch) {
      const matchLabel = directMatch.element.text || directMatch.element.contentDescription || directMatch.strategy;
      onLog(`[AI AGENT:NATIVE_MATCH] Hedef arayüzde doğrudan bulundu: "${matchLabel}" (${directMatch.strategy}, Güven: ${(directMatch.confidence * 100).toFixed(0)}%)`, 'success', 'PLAN');
      pushTrace('RESOLVE', `Arayüzde Eşleşme Bulundu (${directMatch.strategy})`, `Hedef: "${matchLabel}"`, 'SUCCESS', directMatch.confidence);
      plan = {
        goalType: 'EXPLORATION',
        goalSummary: `"${initialContext.originalActionText}" için doğrudan eşleşme sağlandı.`,
        discoveredCandidates: [
          {
            id: 'cand_direct_0',
            index: 0,
            text: matchLabel,
            bounds: directMatch.element.bounds,
            tested: false,
            status: 'PENDING',
          },
        ],
        subtasks: [
          {
            id: 'ST-1',
            description: `"${matchLabel}" kartına/butonuna tıkla`,
            status: 'PENDING',
          },
        ],
        estimatedActionBudget: 4,
      };
    } else {
      try {
        // 1. UNDERSTAND & PLAN
        pushTrace('UNDERSTAND', 'AI TEST AGENT: Ekran ve Hedef Analiz Ediliyor', `"${initialContext.originalActionText}"`, 'RUNNING');
        const screenAnalysis = await provider.analyzeScreen(initialContext);
        pushTrace('UNDERSTAND', `Ekran Tipi: ${screenAnalysis.screenType}`, `${screenAnalysis.actionableCount} eylemsel öğe algılandı`, 'SUCCESS', 0.95);

        pushTrace('PLAN', 'AI AGENT: Keşif ve Alt Görev Planlaması Yapılıyor...', 'UI ağacı inceleniyor', 'RUNNING');
        plan = await provider.plan(initialContext);
      } catch (err: any) {
        const errMsg = String(err?.message || err);
        const isProviderBlocked = errMsg.includes('BLOCKED_AI_PROVIDER') || errMsg.includes('UNAVAILABLE') || errMsg.includes('503') || errMsg.includes('429');
        const formattedMsg = isProviderBlocked
          ? `Gemini provider temporarily unavailable (${errMsg.slice(0, 100)})`
          : `AI Planlama Hatası: ${errMsg}`;

        pushTrace('RESULT', 'AI Provider Hatası (BLOCKED_AI_PROVIDER)', formattedMsg, 'WARNING');
        onLog(`[AI AGENT:BLOCKED] ${formattedMsg}`, 'warning', 'AI_AGENT');

        return {
          status: 'BLOCKED',
          message: formattedMsg,
          evidence: [],
          actionsExecuted: 0,
          durationMs: Date.now() - startTime,
        };
      }
    }

    pushTrace(
      'PLAN',
      `Plan Oluşturuldu: ${plan.discoveredCandidates.length} Aday Kontrol`,
      plan.discoveredCandidates.map((c: DiscoveredCandidate) => c.text).join(', ') || plan.goalSummary,
      plan.discoveredCandidates.length > 0 ? 'SUCCESS' : 'INFO',
      0.93
    );
    onLog(`[AI AGENT:PLAN] ${plan.goalSummary} (${plan.discoveredCandidates.length} aday)`, 'info', 'PLAN');

    // Context Hazırlığı - Action Budget Case Başlangıcında Fresh 30'a ayarlanır
    const context: AgentContext = {
      ...initialContext,
      discoveredCandidates: plan.discoveredCandidates,
      activeCandidateIndex: 0,
      actionBudgetRemaining: AITestAgent.MAX_ACTION_BUDGET,
      homeScreenModel: initialContext.currentScreen,
    };

    const evidenceList: ExecutionEvidence[] = [];
    let caseActionsExecutedCount = 0;

    // 2. ATOMIC ACTIONS EXECUTION PATH (AI-First Scenario Plan)
    if (plan.atomicActions && plan.atomicActions.length > 0) {
      onLog(`[AI AGENT:ATOMIC_PLAN] ${plan.atomicActions.length} atomik eylem sırayla yürütülüyor...`, 'info', 'PLAN');

      for (let idx = 0; idx < plan.atomicActions.length; idx++) {
        if (context.actionBudgetRemaining <= 0) {
          const budgetMsg = `Maksimum test senaryosu aksiyon bütçesi (${AITestAgent.MAX_ACTION_BUDGET} eylem) aşıldı.`;
          pushTrace('RESULT', 'AI AGENT: Aksiyon Bütçesi Doldu (BLOCKED)', budgetMsg, 'WARNING');
          return {
            status: 'BLOCKED',
            message: budgetMsg,
            evidence: evidenceList,
            actionsExecuted: caseActionsExecutedCount,
            durationMs: Date.now() - startTime,
          };
        }

        const action = plan.atomicActions[idx];

        // Safe Boundary & Whitelist Validation
        const val = this.validateAction(action);
        if (!val.valid) {
          const rejMsg = `Güvenlik denetimi: ${val.reason}`;
          pushTrace('RESULT', 'Eylem Güvenlik Sınırına Takıldı (SAFE_BOUNDARY / BLOCKED)', rejMsg, 'WARNING');
          onLog(`[AI AGENT:SAFE_BOUNDARY] ${rejMsg}`, 'warning', 'SAFETY');
          return {
            status: 'BLOCKED',
            message: rejMsg,
            evidence: evidenceList,
            actionsExecuted: caseActionsExecutedCount,
            durationMs: Date.now() - startTime,
          };
        }

        // Secret / ValueRef Çözümleme
        if (action.valueRef && !action.text) {
          action.text = resolveValueRef(action.valueRef, {
            testData: context.testDataBinding,
            authConfig: context.authConfig,
          });
        }

        const targetLabel = action.target?.text || action.text || action.type;
        const stepTitle = `AI AGENT [${idx + 1}/${plan.atomicActions.length}]: ${action.type} ${targetLabel}`;
        pushTrace('ACT', stepTitle, action.reason, 'RUNNING', action.confidence);
        onLog(`[AI AGENT:ACT] ${stepTitle} - ${action.reason || ''}`, 'info', 'ACT');

        const beforeScreenSummary = `Ekran (${context.currentScreen.packageName || 'App'}), ${context.currentScreen.elementCount} UI elementi`;

        try {
          telemetryService.recordCaseAction();
          if (action.type === 'BACK') {
            await invoke('execute_action', { deviceId, action: { type: 'BACK' } });
          } else if (action.type === 'SWIPE') {
            const dir = action.swipe?.direction;
            if (dir === 'LEFT') {
              await invoke('execute_action', { deviceId, action: { type: 'SWIPE_LEFT' } });
            } else if (dir === 'RIGHT') {
              await invoke('execute_action', { deviceId, action: { type: 'SWIPE_RIGHT' } });
            } else if (dir === 'DOWN') {
              await invoke('execute_action', { deviceId, action: { type: 'SWIPE_DOWN' } });
            } else {
              await invoke('execute_action', { deviceId, action: { type: 'SWIPE_UP' } });
            }
          } else if (action.type === 'WAIT') {
            await new Promise((r) => setTimeout(r, action.waitMs || 1000));
          } else if (action.type === 'TYPE') {
            if (action.target?.bounds && (action.target.strategy === 'BOUNDS' || !action.target.text)) {
              const [x1, y1, x2, y2] = action.target.bounds;
              await invoke('device_tap', {
                deviceId,
                x: Math.floor((x1 + x2) / 2),
                y: Math.floor((y1 + y2) / 2),
              });
              await new Promise((r) => setTimeout(r, 250));
            } else if (action.target?.text) {
              await invoke('execute_action', {
                deviceId,
                action: { type: 'TAP', target: action.target.text },
              });
              await new Promise((r) => setTimeout(r, 250));
            }
            if (action.text) {
              await invoke('execute_action', {
                deviceId,
                action: { type: 'TYPE', text: action.text },
              });
            }
          } else if (action.type === 'TAP') {
            if (action.target?.bounds && (action.target.strategy === 'BOUNDS' || !action.target.text)) {
              const [x1, y1, x2, y2] = action.target.bounds;
              await invoke('device_tap', {
                deviceId,
                x: Math.floor((x1 + x2) / 2),
                y: Math.floor((y1 + y2) / 2),
              });
            } else {
              const targetStr = action.target?.text || '';
              const tapRes: any = await invoke('execute_action', {
                deviceId,
                action: { type: 'TAP', target: targetStr },
              });
              if (tapRes.status !== 'PASS') {
                // Try horizontal carousel search (swipe left) and retry tap
                onLog(`[AI AGENT:SEARCH] "${targetStr}" doğrudan bulunamadı, yatay kaydırma ile aranıyor...`, 'info', 'ACT');
                await invoke('execute_action', { deviceId, action: { type: 'SWIPE_LEFT' } });
                await new Promise((r) => setTimeout(r, 1000));
                const retryTap: any = await invoke('execute_action', {
                  deviceId,
                  action: { type: 'TAP', target: targetStr },
                });
                if (retryTap.status !== 'PASS') {
                  throw new Error(tapRes.message || `Hedef bulunamadı: ${targetStr}`);
                }
              }
            }
          }
        } catch (err: any) {
          const errStr = `Atomik eylem hatası: ${err.message || err}`;
          pushTrace('RECOVERY', 'Eylem Hatası (Kurtarma Başlatılıyor...)', errStr, 'FAILED');
          onLog(`[AI AGENT:ACT_ERROR] ${errStr}`, 'error', 'ACT');

          telemetryService.recordRecoveryAction();
          const rec = await RecoveryEngine.attemptRecovery(deviceId, 1);
          if (rec.success && rec.postRecoveryScreen) {
            context.currentScreen = rec.postRecoveryScreen;
          }

          return {
            status: 'FAIL',
            message: errStr,
            evidence: evidenceList,
            actionsExecuted: caseActionsExecutedCount,
            durationMs: Date.now() - startTime,
          };
        }

        caseActionsExecutedCount++;
        context.actionBudgetRemaining--;
        context.previousActions.push(action);

        // SMART WAIT & OBSERVE POST-ACTION SCREEN
        pushTrace('WAIT', 'WAIT_FOR_UI_SETTLE: UI Kararlı Durum Bekleniyor...', '', 'RUNNING');
        const settleResult = await UIStabilityDetector.waitForSettle(deviceId, { type: 'WAIT_FOR_UI_STABLE', timeoutMs: 8000 });
        const postScreen = settleResult.finalScreen;
        pushTrace(
          'WAIT',
          `WAIT_FOR_UI_SETTLE (${(settleResult.durationMs / 1000).toFixed(1)}s)`,
          settleResult.reason,
          settleResult.settled ? 'SUCCESS' : 'WARNING'
        );
        onLog(`[AI AGENT:WAIT] ${(settleResult.durationMs / 1000).toFixed(1)}s - ${settleResult.reason}`, 'info', 'WAIT');
        context.currentScreen = postScreen;

        const evidenceItem: ExecutionEvidence = {
          id: `ev-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          timestamp: Date.now(),
          actionText: initialContext.originalActionText,
          action: {
            ...action,
            text: action.valueRef ? `[RESOLVED ${action.valueRef}]` : action.text,
          },
          beforeScreenSummary,
          afterScreenSummary: `Ekran (${postScreen.packageName || 'App'}), ${postScreen.elementCount} UI elementi`,
          resolvedTarget: action.target?.text,
          confidence: action.confidence,
          expectedResult: initialContext.originalExpectedResult,
          verificationResult: {
            passed: true,
            reason: `${action.type} işlemi başarıyla tamamlandı.`,
          },
          evidenceType: 'COMPOSITE_CANDIDATE',
        };
        evidenceList.push(evidenceItem);
        if (onEvidence) onEvidence(evidenceItem);
      }

      // Perform final verification for atomic plan
      pushTrace('VERIFY', 'AI AGENT: Beklenen Sonuç Doğrulanıyor...', initialContext.originalExpectedResult || 'Ekran Durumu', 'RUNNING');
      const lastAction = plan.atomicActions[plan.atomicActions.length - 1];
      const finalVerification = await provider.verify(context, lastAction, context.currentScreen);

      const finalPassed = finalVerification.isVerified;
      const finalMsg = finalVerification.reason || (finalPassed ? 'Tüm atomik adımlar ve beklenen sonuç doğrulandı.' : 'Beklenen sonuç doğrulanamadı.');

      pushTrace(
        'RESULT',
        `AI AGENT: ${finalPassed ? 'Tüm Adımlar Doğrulandı (PASS)' : 'Doğrulama Başarısız (FAIL)'}`,
        finalMsg,
        finalPassed ? 'SUCCESS' : 'FAILED',
        finalVerification.confidence
      );
      onLog(`[AI AGENT:RESULT] ${finalPassed ? 'PASS' : 'FAIL'}: ${finalMsg}`, finalPassed ? 'success' : 'error', 'AI_AGENT');

      return {
        status: finalPassed ? 'PASS' : 'FAIL',
        message: finalMsg,
        evidence: evidenceList,
        actionsExecuted: caseActionsExecutedCount,
        durationMs: Date.now() - startTime,
      };
    }

    // 3. STEP-BY-STEP EXPLORATION LOOP (Fallback)
    while (context.actionBudgetRemaining > 0) {
      // Loop Detection & Recovery
      if (this.detectLoop(context.previousActions)) {
        const loopMsg = 'Döngü tespiti (Loop Detection): Aynı eylem peş peşe 3 kez tekrar etti. Otomatik kurtarma deneniyor...';
        pushTrace('RECOVERY', 'AI AGENT: Döngü Tespiti - Kurtarma Başlatılıyor', loopMsg, 'WARNING');
        onLog(`[AI AGENT:LOOP_DETECTED] ${loopMsg}`, 'warning', 'RECOVERY');

        telemetryService.recordRecoveryAction();
        const rec = await RecoveryEngine.attemptRecovery(deviceId, 2);
        if (rec.success && rec.postRecoveryScreen) {
          context.currentScreen = rec.postRecoveryScreen;
          context.previousActions = []; // Reset loop trigger
          pushTrace('RECOVERY', 'Kurtarma Başarılı: Başlangıç ekranına dönüldü.', '', 'INFO');
          continue;
        }

        return {
          status: 'BLOCKED',
          message: loopMsg,
          evidence: evidenceList,
          actionsExecuted: caseActionsExecutedCount,
          durationMs: Date.now() - startTime,
        };
      }

      // DECIDE NEXT ACTION
      let decision: AgentStepDecision;
      try {
        decision = await provider.decideNextAction(context);
      } catch (err: any) {
        const errMsg = String(err?.message || err);
        const isProviderBlocked = errMsg.includes('BLOCKED_AI_PROVIDER') || errMsg.includes('UNAVAILABLE') || errMsg.includes('503') || errMsg.includes('429');
        const formattedMsg = isProviderBlocked
          ? `Gemini provider temporarily unavailable (${errMsg.slice(0, 100)})`
          : `AI Karar Hatası: ${errMsg}`;

        pushTrace('RESULT', 'AI Provider Hatası (BLOCKED_AI_PROVIDER)', formattedMsg, 'WARNING');
        onLog(`[AI AGENT:BLOCKED] ${formattedMsg}`, 'warning', 'AI_AGENT');

        return {
          status: 'BLOCKED',
          message: formattedMsg,
          evidence: evidenceList,
          actionsExecuted: caseActionsExecutedCount,
          durationMs: Date.now() - startTime,
        };
      }

      if (decision.isFinished || !decision.action) {
        const finalStatus = decision.verdict || 'PASS';
        const finalMsg = decision.verdictReason || 'Tüm hedefler tamamlandı.';
        pushTrace('RESULT', `AI AGENT: ${finalStatus === 'PASS' ? 'Tüm Adımlar Doğrulandı (PASS)' : finalStatus}`, finalMsg, finalStatus === 'PASS' ? 'SUCCESS' : 'FAILED');
        onLog(`[AI AGENT:RESULT] ${finalStatus}: ${finalMsg}`, finalStatus === 'PASS' ? 'success' : 'error', 'AI_AGENT');

        return {
          status: finalStatus,
          message: finalMsg,
          evidence: evidenceList,
          actionsExecuted: caseActionsExecutedCount,
          durationMs: Date.now() - startTime,
        };
      }

      const action = decision.action;

      // Safe Boundary & Whitelist Validation
      const val = this.validateAction(action);
      if (!val.valid) {
        const rejMsg = `Güvenlik denetimi: ${val.reason}`;
        pushTrace('RESULT', 'Eylem Güvenlik Sınırına Takıldı (SAFE_BOUNDARY / BLOCKED)', rejMsg, 'WARNING');
        onLog(`[AI AGENT:SAFE_BOUNDARY] ${rejMsg}`, 'warning', 'SAFETY');
        return {
          status: 'BLOCKED',
          message: rejMsg,
          evidence: evidenceList,
          actionsExecuted: caseActionsExecutedCount,
          durationMs: Date.now() - startTime,
        };
      }

      // Secret / ValueRef Çözümleme
      if (action.valueRef && !action.text) {
        action.text = resolveValueRef(action.valueRef, {
          testData: context.testDataBinding,
          authConfig: context.authConfig,
        });
      }

      // ACT PHASE (CASE EXECUTION)
      const candIdx = context.activeCandidateIndex ?? 0;
      const candidate = context.discoveredCandidates?.[candIdx];
      const targetLabel = action.target?.text || candidate?.text || action.text || '';
      const stepTitle = `AI AGENT [${candIdx + 1}/${context.discoveredCandidates?.length || 1}]: ${action.type} ${targetLabel}`;

      pushTrace('ACT', stepTitle, action.reason, 'RUNNING', action.confidence);
      onLog(`[AI AGENT:ACT] ${stepTitle} - ${action.reason}`, 'info', 'ACT');

      const beforeScreenSummary = `Ekran (${context.currentScreen.packageName || 'App'}), ${context.currentScreen.elementCount} UI elementi`;

      try {
        telemetryService.recordCaseAction();
        if (action.type === 'BACK') {
          await invoke('execute_action', { deviceId, action: { type: 'BACK' } });
        } else if (action.type === 'TAP') {
          if (action.target?.bounds && (action.target.strategy === 'BOUNDS' || !action.target.text)) {
            const [x1, y1, x2, y2] = action.target.bounds;
            await invoke('device_tap', {
              deviceId,
              x: Math.floor((x1 + x2) / 2),
              y: Math.floor((y1 + y2) / 2),
            });
          } else {
            await invoke('execute_action', {
              deviceId,
              action: { type: 'TAP', target: action.target?.text || '' },
            });
          }
        } else if (action.type === 'TYPE') {
          if (action.target?.bounds && (action.target.strategy === 'BOUNDS' || !action.target.text)) {
            const [x1, y1, x2, y2] = action.target.bounds;
            await invoke('device_tap', {
              deviceId,
              x: Math.floor((x1 + x2) / 2),
              y: Math.floor((y1 + y2) / 2),
            });
            await new Promise((r) => setTimeout(r, 250));
          } else if (action.target?.text) {
            await invoke('execute_action', {
              deviceId,
              action: { type: 'TAP', target: action.target.text },
            });
            await new Promise((r) => setTimeout(r, 250));
          }
          if (action.text) {
            await invoke('execute_action', {
              deviceId,
              action: { type: 'TYPE', text: action.text },
            });
          }
        } else if (action.type === 'SWIPE') {
          const dir = action.swipe?.direction;
          if (dir === 'LEFT') {
            await invoke('execute_action', { deviceId, action: { type: 'SWIPE_LEFT' } });
          } else if (dir === 'RIGHT') {
            await invoke('execute_action', { deviceId, action: { type: 'SWIPE_RIGHT' } });
          } else if (dir === 'DOWN') {
            await invoke('execute_action', { deviceId, action: { type: 'SWIPE_DOWN' } });
          } else {
            await invoke('execute_action', { deviceId, action: { type: 'SWIPE_UP' } });
          }
        } else if (action.type === 'WAIT') {
          await new Promise((r) => setTimeout(r, action.waitMs || 1000));
        } else {
          await invoke('execute_action', {
            deviceId,
            action: { type: 'TAP', target: action.target?.text || '' },
          });
        }
      } catch (err: any) {
        const errStr = `Eylem yürütme hatası: ${err.message || err}`;
        pushTrace('RECOVERY', 'Eylem Hatası (Kurtarma Başlatılıyor...)', errStr, 'FAILED');
        onLog(`[AI AGENT:ACT_ERROR] ${errStr}`, 'error', 'ACT');

        telemetryService.recordRecoveryAction();
        const rec = await RecoveryEngine.attemptRecovery(deviceId, 1);
        if (rec.success && rec.postRecoveryScreen) {
          context.currentScreen = rec.postRecoveryScreen;
        }

        return {
          status: 'FAIL',
          message: errStr,
          evidence: evidenceList,
          actionsExecuted: caseActionsExecutedCount,
          durationMs: Date.now() - startTime,
        };
      }

      caseActionsExecutedCount++;
      context.actionBudgetRemaining--;
      context.previousActions.push(action);

      // SMART WAIT & OBSERVE POST-ACTION SCREEN
      pushTrace('WAIT', 'WAIT_FOR_UI_SETTLE: UI Kararlı Durum Bekleniyor...', '', 'RUNNING');
      const settleResult = await UIStabilityDetector.waitForSettle(deviceId, { type: 'WAIT_FOR_UI_STABLE', timeoutMs: 8000 });
      const postScreen = settleResult.finalScreen;
      pushTrace(
        'WAIT',
        `WAIT_FOR_UI_SETTLE (${(settleResult.durationMs / 1000).toFixed(1)}s)`,
        settleResult.reason,
        settleResult.settled ? 'SUCCESS' : 'WARNING'
      );
      onLog(`[AI AGENT:WAIT] ${(settleResult.durationMs / 1000).toFixed(1)}s - ${settleResult.reason}`, 'info', 'WAIT');
      context.currentScreen = postScreen;

      // VERIFY PHASE
      const verification = await provider.verify(context, action, postScreen);
      pushTrace(
        'VERIFY',
        `AI AGENT: Doğrulama ${verification.isVerified ? 'Başarılı' : 'Başarısız'}`,
        verification.reason,
        verification.isVerified ? 'SUCCESS' : 'FAILED',
        verification.confidence
      );
      onLog(`[AI AGENT:VERIFY] ${verification.reason}`, verification.isVerified ? 'success' : 'warning', 'VERIFY');

      // EVIDENCE RECORDING
      const evidenceItem: ExecutionEvidence = {
        id: `ev-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        timestamp: Date.now(),
        actionText: initialContext.originalActionText,
        action: {
          ...action,
          text: action.valueRef ? `[RESOLVED ${action.valueRef}]` : action.text,
        },
        beforeScreenSummary,
        afterScreenSummary: `Ekran (${postScreen.packageName || 'App'}), ${postScreen.elementCount} UI elementi`,
        resolvedTarget: action.target?.text,
        confidence: action.confidence,
        expectedResult: initialContext.originalExpectedResult,
        verificationResult: {
          passed: verification.isVerified,
          reason: verification.reason,
        },
        evidenceType: action.type === 'BACK' ? 'RECOVERY' : 'COMPOSITE_CANDIDATE',
      };

      evidenceList.push(evidenceItem);
      if (onEvidence) onEvidence(evidenceItem);

      // Composite loop advancement
      if (action.type === 'BACK') {
        if (candidate) {
          candidate.tested = true;
          candidate.status = verification.isVerified ? 'SUCCESS' : 'FAILED';
        }
        context.activeCandidateIndex = candIdx + 1;
        pushTrace('RESULT', `Aday #${candIdx + 1} Tamamlandı -> Sonraki Adaya Geçiliyor`, '', 'INFO');
      }

      context.currentScreen = postScreen;
    }

    // Budget exceeded during test case execution
    const budgetMsg = `Maksimum test senaryosu aksiyon bütçesi (${AITestAgent.MAX_ACTION_BUDGET} eylem) aşıldı.`;
    pushTrace('RESULT', 'AI AGENT: Aksiyon Bütçesi Doldu (BLOCKED)', budgetMsg, 'WARNING');
    return {
      status: 'BLOCKED',
      message: budgetMsg,
      evidence: evidenceList,
      actionsExecuted: caseActionsExecutedCount,
      durationMs: Date.now() - startTime,
    };
  }
}
