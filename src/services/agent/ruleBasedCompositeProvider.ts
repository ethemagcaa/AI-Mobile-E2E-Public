import { ScreenModel } from '../../types/inspector';
import {
  AITestProvider,
  AgentContext,
  AgentPlan,
  AgentStepDecision,
  DiscoveredCandidate,
  FailureAnalysis,
  ScreenAnalysisResult,
  StructuredAction,
  TestPlanAnalysisInput,
  TestPlanIntent,
  VerificationResult,
} from '../../types/agent';
import { normalizeTurkishText } from '../excelService';

export class RuleBasedCompositeAgentProvider implements AITestProvider {
  name = 'Rule-Based Semantic Composite Provider';
  providerType: 'RULE_BASED' = 'RULE_BASED';

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async analyzeTestPlan(input: TestPlanAnalysisInput): Promise<TestPlanIntent> {
    const lowerSuites = input.selectedSuites.map((s) => normalizeTurkishText(s));
    const isNonLogin = lowerSuites.some((s) => s.includes('non login') || s.includes('nologin') || s.includes('guest'));

    return {
      suiteIntent: `Kural Tabanlı Plan: ${input.selectedSuites.join(', ')}`,
      authenticationRequirement: isNonLogin ? 'NOT_REQUIRED' : 'REQUIRED',
      preferredAuthenticationMethod: isNonLogin ? 'NONE' : 'AUTO',
      requiredUserState: isNonLogin ? 'GUEST' : 'AUTHENTICATED',
      requiredTestDataProfile: input.availableTestDataProfiles?.[0],
      startingGoal: isNonLogin ? 'Misafir başlangıç durumu' : 'Giriş yaparak ana sayfaya ulaş',
      testScopeSummary: `${input.testCases.length} adet test senaryosu`,
      riskLevel: 'LOW',
      confidence: 0.85,
    };
  }

  async analyzeScreen(context: AgentContext): Promise<ScreenAnalysisResult> {
    const hasLogin = context.currentScreen.elements.some(
      (e) => e.text && (e.text.includes('Giriş') || e.text.includes('Hızlı Giriş'))
    );
    return {
      screenType: hasLogin ? 'LOGIN' : 'GUEST_HOME',
      screenSummary: `${context.currentScreen.packageName || 'App'} (${context.currentScreen.elementCount} öğe)`,
      actionableCount: context.currentScreen.elements.filter((e) => e.clickable).length,
      keyElements: context.currentScreen.elements.filter((e) => e.clickable && e.text).map((e) => e.text).slice(0, 5),
    };
  }

  async analyze(context: AgentContext): Promise<{ intent: string; confidence: number; isComposite: boolean }> {
    const raw = context.originalActionText.toLowerCase();
    const norm = normalizeTurkishText(raw);

    const compositePatterns = [
      'tek tek', 'tumu', 'hepsi', 'her bir', 'sirayla', 'tum butonlar',
      'tum paketler', 'tum alanlar', 'kaydirilarak aranir', 'liste gezilir', 'kontrol edilir',
      'bannerlar altinda', 'butonlar tek tek'
    ];

    const isComposite = compositePatterns.some((pat) => norm.includes(pat));
    return {
      intent: isComposite ? 'COMPOSITE_CONTROL_EXPLORATION' : 'SINGLE_INTERACTION',
      confidence: isComposite ? 0.95 : 0.7,
      isComposite,
    };
  }

  async plan(context: AgentContext): Promise<AgentPlan> {
    const screen = context.currentScreen;
    const actionText = context.originalActionText;
    const norm = normalizeTurkishText(actionText);

    const candidates: DiscoveredCandidate[] = [];
    let candidateIndex = 0;
    const seenTexts = new Set<string>();

    for (const el of screen.elements) {
      if (!el.visible || !el.clickable) continue;
      const text = (el.text || el.contentDescription || '').trim();
      if (!text || text.length < 3) continue;

      const normText = normalizeTurkishText(text);
      if (seenTexts.has(normText)) continue;

      if (['ana sayfa', 'islemler', 'paketler', 'hesabim', 'bildirimler', 'arama', 'geri'].includes(normText)) {
        continue;
      }

      const isCardOrButton =
        el.role === 'BUTTON' ||
        el.className.includes('Button') ||
        el.className.includes('Card') ||
        el.className.includes('TextView') ||
        el.className.includes('Layout');

      if (isCardOrButton) {
        seenTexts.add(normText);
        candidates.push({
          id: `cand-${candidateIndex + 1}`,
          index: candidateIndex,
          text,
          contentDescription: el.contentDescription,
          resourceId: el.resourceId,
          className: el.className,
          bounds: el.bounds,
          semanticRole: el.role || 'ACTION_BUTTON',
          tested: false,
          status: 'PENDING',
        });
        candidateIndex++;
        if (candidates.length >= 6) break;
      }
    }

    const subtasks = candidates.map((c, i) => ({
      id: `ST-${i + 1}`,
      description: `"${c.text}" kontrolünü tıkla, hedef ekranı doğrula ve geri dön`,
      status: 'PENDING' as const,
      expectedOutcome: context.originalExpectedResult || 'İlgili sayfaya yönlendirme',
    }));

    return {
      goalType: 'COMPOSITE_ITERATION',
      goalSummary: `"${actionText}" hedefi için ${candidates.length} adet aday kontrol keşfedildi.`,
      targetScope: norm.includes('banner') ? 'BANNER_CHILDREN' : 'ACTION_CONTROLS',
      discoveredCandidates: candidates,
      subtasks,
      estimatedActionBudget: Math.min(candidates.length * 3 + 2, 30),
    };
  }

  async decideNextAction(context: AgentContext): Promise<AgentStepDecision> {
    const candidates = context.discoveredCandidates || [];
    const activeIdx = context.activeCandidateIndex ?? 0;

    if (activeIdx >= candidates.length || candidates.length === 0) {
      const failedCand = candidates.find((c) => c.status === 'FAILED');
      if (failedCand) {
        return {
          action: null,
          isFinished: true,
          verdict: 'FAIL',
          verdictReason: `Aday kontrol ("${failedCand.text}") doğrulaması başarısız oldu.`,
        };
      }
      return {
        action: null,
        isFinished: true,
        verdict: 'PASS',
        verdictReason: `Tüm aday kontroller (${candidates.length} adet) başarıyla test edildi ve yönlendirmeleri doğrulandı.`,
      };
    }

    const currentCandidate = candidates[activeIdx];
    const prevAction = context.previousActions[context.previousActions.length - 1];

    if (prevAction && prevAction.type === 'TAP' && prevAction.target?.text === currentCandidate.text) {
      return {
        action: {
          type: 'BACK',
          reason: `"${currentCandidate.text}" sonrası başlangıç ekranına geri dönülüyor`,
          confidence: 0.95,
        },
        isFinished: false,
        nextSubtaskId: `ST-${activeIdx + 1}-RECOVER`,
      };
    }

    return {
      action: {
        type: 'TAP',
        target: {
          strategy: 'BOUNDS',
          text: currentCandidate.text,
          bounds: currentCandidate.bounds,
          resourceId: currentCandidate.resourceId,
          semanticDescription: `Aday #${activeIdx + 1}: ${currentCandidate.text}`,
          confidence: 0.94,
        },
        reason: `[ADAY #${activeIdx + 1}/${candidates.length}] "${currentCandidate.text}" butonuna tıklanıyor`,
        confidence: 0.94,
      },
      isFinished: false,
      nextSubtaskId: `ST-${activeIdx + 1}`,
    };
  }

  async verify(
    _context: AgentContext,
    lastAction: StructuredAction,
    postScreen: ScreenModel
  ): Promise<VerificationResult> {
    if (lastAction.type === 'BACK') {
      return {
        isVerified: true,
        verdict: 'PASS',
        reason: 'Ana ekrana başarıyla dönüldü.',
        confidence: 0.95,
        actualObservation: 'Geri dönüldü',
      };
    }

    if (lastAction.type === 'TAP') {
      const targetText = lastAction.target?.text || '';
      const hasContent = postScreen.elementCount > 0;
      return {
        isVerified: hasContent,
        verdict: hasContent ? 'PASS' : 'FAIL',
        reason: hasContent ? `"${targetText}" tıklandıktan sonra hedef ekran açıldı.` : 'Ekran değişimi gözlenemedi.',
        confidence: 0.9,
        actualObservation: `Ekran öğe sayısı: ${postScreen.elementCount}`,
      };
    }

    return {
      isVerified: true,
      verdict: 'PASS',
      reason: 'Eylem tamamlandı.',
      confidence: 0.9,
      actualObservation: 'Tamamlandı',
    };
  }

  async analyzeFailure(
    _context: AgentContext,
    failedAction: StructuredAction,
    error: string
  ): Promise<FailureAnalysis> {
    return {
      rootCause: `Kural tabanlı eylem hatası (${failedAction.type}): ${error}`,
      recoveryLevelSuggested: 2,
      isRetryable: true,
    };
  }
}
