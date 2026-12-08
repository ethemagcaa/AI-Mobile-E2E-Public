import {
  AITestProvider,
  EnrichedSemanticTarget,
  EnrichedSuitePlan,
  EnrichedTestCase,
  StructuredAction,
  WaitStrategyConfig,
  VerificationStrategyConfig,
} from '../../types/agent';
import { TestRunSession } from '../../types/runner';
import { normalizeTurkishText } from '../excelService';
import { ContainerExplorer } from './containerExplorer';

export class CaseEnrichmentAgent {
  /**
   * Deterministic & AI-augmented Case Enrichment.
   * Parses the suite sequence into a state graph and produces EnrichedTestCase models
   * without altering the tester's original Excel wording.
   */
  static async enrichSession(
    session: TestRunSession,
    _provider?: AITestProvider,
    onLog?: (msg: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void
  ): Promise<EnrichedSuitePlan> {
    const log = (m: string, t: 'info' | 'success' | 'warning' | 'error' = 'info') => {
      if (onLog) onLog(m, t, 'ENRICH');
      console.log(`[CASE_ENRICHMENT] ${m}`);
    };

    log(`[ENRICH:START] ${session.testCases.length} test senaryosu için durum çizgesi ve semantik planlama başlatılıyor...`, 'info');

    const enrichedCases: EnrichedTestCase[] = [];
    const stateGraph: { fromState: string; action: string; toState: string }[] = [];

    let currentState = 'GUEST_HOME';

    for (let i = 0; i < session.testCases.length; i++) {
      const tc = session.testCases[i];
      const step = tc.steps[0] || {
        order: 1,
        originalActionText: tc.name,
        originalExpectedResult: tc.description,
      };

      const rawAction = step.originalActionText.trim();
      const rawExpected = step.originalExpectedResult?.trim() || '';
      const normAction = normalizeTurkishText(rawAction);
      const normExpected = normalizeTurkishText(rawExpected);

      const requiredState = currentState;
      let expectedState = currentState;
      let goal = rawAction;
      let searchStrategy: import('../../types/agent').SearchStrategyConfig | import('../../types/agent').SearchStrategyType = {
        type: 'DIRECT',
      };
      const semanticTargets: EnrichedSemanticTarget[] = [];
      const actionIntent: StructuredAction[] = [];
      let waitStrategy: WaitStrategyConfig = { type: 'WAIT_FOR_UI_STABLE', timeoutMs: 8000 };
      let verificationStrategy: VerificationStrategyConfig = {
        type: 'SEMANTIC_TEXT',
        expectedKeywords: [],
      };
      const testDataRefs: string[] = [];

      // 1. EXPLICIT MANDATORY SWIPE ACTION (PHYSICAL GESTURE TEST - CANNOT BE SKIPPED)
      // A step is a pure mandatory gesture test ONLY if it does not contain a specific target action verb
      // and is not a conditional search strategy (e.g. "kaydırarak ara").
      const hasActionVerb =
        normAction.includes('tikla') ||
        normAction.includes('tiklanir') ||
        normAction.includes('bas') ||
        normAction.includes('basilir') ||
        normAction.includes('sec') ||
        normAction.includes('secilir') ||
        normAction.includes('bul ve') ||
        normAction.includes('gir') ||
        normAction.includes('yaz');

      const isSearchStrategySwipe =
        normAction.includes('kaydirarak ara') ||
        normAction.includes('gorunmuyorsa') ||
        normAction.includes('görünmüyorsa') ||
        normAction.includes('bulunamiyorsa') ||
        normAction.includes('yoksa') ||
        normAction.includes('arayarak');

      const isMandatoryDualSwipe =
        !isSearchStrategySwipe &&
        !hasActionVerb &&
        ((normAction.includes('saga') && normAction.includes('sola')) ||
          (normAction.includes('sola') && normAction.includes('saga')) ||
          normAction.includes('her iki yonde'));

      const isMandatorySingleSwipe =
        !isSearchStrategySwipe &&
        !hasActionVerb &&
        (normAction.includes('kaydirma yap') ||
          normAction.includes('kaydirilir') ||
          normAction.includes('swipe yap') ||
          normAction.includes('saga kaydir') ||
          normAction.includes('sola kaydir') ||
          normAction.includes('carousel kontrol'));

      if (isMandatoryDualSwipe) {
        goal = 'Konteyner seçenekleri üzerinde sola ve sağa kaydırma yap (Mandatory Dual Swipe Test)';
        searchStrategy = { type: 'DIRECT' };
        semanticTargets.push({
          role: 'CARD',
          containerHint: 'Misafir İşlemler',
          visualDescription: 'Kaydırılabilir Misafir İşlemler alanı',
        });
        actionIntent.push(
          {
            type: 'SWIPE',
            direction: 'LEFT',
            target: { strategy: 'SEMANTIC', semanticDescription: 'Misafir İşlemler' },
            reason: 'Konteyner içerisinde sola kaydır (SWIPE_LEFT)',
            confidence: 0.98,
          },
          {
            type: 'SWIPE',
            direction: 'RIGHT',
            target: { strategy: 'SEMANTIC', semanticDescription: 'Misafir İşlemler' },
            reason: 'Konteyner içerisinde sağa kaydır (SWIPE_RIGHT)',
            confidence: 0.98,
          }
        );
        expectedState = currentState;
        waitStrategy = { type: 'WAIT_FOR_UI_STABLE', timeoutMs: 5000 };
        verificationStrategy = {
          type: 'SEMANTIC_TEXT',
          expectedKeywords: ['kaydir', 'hareket', 'islem'],
        };
      } else if (isMandatorySingleSwipe) {
        const isLeft = normAction.includes('sola') || normAction.includes('left');
        goal = `Konteyner üzerinde ${isLeft ? 'sola' : 'sağa'} kaydırma yap (Mandatory Swipe Test)`;
        searchStrategy = { type: 'DIRECT' };
        actionIntent.push({
          type: 'SWIPE',
          direction: isLeft ? 'LEFT' : 'RIGHT',
          target: { strategy: 'SEMANTIC', semanticDescription: 'Misafir İşlemler' },
          reason: `Konteyner içerisinde ${isLeft ? 'sola' : 'sağa'} kaydır`,
          confidence: 0.98,
        });
        expectedState = currentState;
        waitStrategy = { type: 'WAIT_FOR_UI_STABLE', timeoutMs: 5000 };
      }
      // 2. NON-TEXT CLOSE / X ICON DETECTION
      else if (
        normAction.includes('carpi') ||
        normAction.includes('kapat') ||
        normAction.includes('close') ||
        normAction.includes(' x ') ||
        normAction.endsWith(' x') ||
        normAction.includes('sag ust')
      ) {
        goal = 'Pencereyi veya süreci kapat (Close action)';
        searchStrategy = { type: 'DIRECT' };
        semanticTargets.push({
          role: 'CLOSE',
          locationHint: 'TOP_RIGHT',
          visualDescription: 'Sağ üst köşedeki çarpı / kapatma ikonu (X)',
        });
        actionIntent.push({
          type: 'TAP',
          target: {
            strategy: 'SEMANTIC',
            semanticDescription: 'Sağ üst kapat butonu',
          },
          reason: 'Kapat / Çarpı butonuna tıkla',
          confidence: 0.95,
        });

        if (normExpected.includes('dialog') || normExpected.includes('emin misiniz') || normExpected.includes('uyari') || normExpected.includes('onay')) {
          expectedState = 'EXIT_CONFIRMATION_DIALOG';
          waitStrategy = { type: 'WAIT_FOR_DIALOG', timeoutMs: 5000, description: 'Onay dialogu bekleniyor' };
          verificationStrategy = {
            type: 'DIALOG_OPEN',
            expectedKeywords: ['emin misiniz', 'cikis', 'vazgec', 'iptal'],
          };
        } else if (normExpected.includes('login') || normExpected.includes('giris')) {
          expectedState = 'LOGIN_SCREEN';
          waitStrategy = { type: 'WAIT_FOR_TEXT', targetText: 'Giriş Yap', timeoutMs: 6000 };
          verificationStrategy = {
            type: 'SEMANTIC_TEXT',
            expectedKeywords: ['giris', 'hizli giris'],
          };
        }
      }
      // 3. DIALOG SUBMIT / EXIT ACTION (e.g. "Çıkış butonuna basılır")
      else if (currentState === 'EXIT_CONFIRMATION_DIALOG' && (normAction.includes('cikis') || normAction.includes('evet') || normAction.includes('onayla'))) {
        goal = 'Onay dialogunda çıkış yap';
        searchStrategy = { type: 'DIRECT' };
        semanticTargets.push({
          text: 'Çıkış',
          role: 'BUTTON',
          containerHint: 'Dialog / Modal',
        });
        actionIntent.push({
          type: 'TAP',
          target: { strategy: 'TEXT', text: 'Çıkış' },
          reason: 'Dialogdaki Çıkış butonuna tıkla',
          confidence: 0.98,
        });
        expectedState = 'TARGET_HOME';
        waitStrategy = { type: 'WAIT_FOR_UI_STABLE', timeoutMs: 6000 };
        verificationStrategy = {
          type: 'SEMANTIC_TEXT',
          expectedKeywords: ['basla'],
        };
      }
      // 4. "BAŞLA" / "İLERLE" / "DEVAM ET" PROCEED ACTIONS (Checked before general section matching to avoid misrouting)
      else if (
        (normAction.includes('basla') || normAction.includes('ilerle') || normAction.includes('devam')) &&
        !normAction.includes('katalog') &&
        !normAction.includes('paket')
      ) {
        const extracted = ContainerExplorer.extractSectionAndTarget(rawAction);
        const targetWord = extracted.target && extracted.target.length < 20
          ? extracted.target
          : normAction.includes('basla') ? 'Başla' : normAction.includes('ilerle') ? 'İlerle' : 'Devam Et';

        goal = `${targetWord} butonuna tıkla (${extracted.screenContext ? `${extracted.screenContext} ekranında` : 'Süreç adımı'})`;
        searchStrategy = { type: 'DIRECT' };
        semanticTargets.push({
          text: targetWord,
          role: 'BUTTON',
          containerHint: extracted.screenContext,
        });
        actionIntent.push({
          type: 'TAP',
          target: { strategy: 'TEXT', text: targetWord },
          reason: `${targetWord} butonuna tıkla`,
          confidence: 0.98,
        });

        if (normExpected.includes('numaranizi paylasin') || normExpected.includes('telefon') || normExpected.includes('numaranizi')) {
          expectedState = 'PHONE_NUMBER_SHARE';
          waitStrategy = { type: 'WAIT_FOR_TEXT', targetText: 'Telefon Numaranızı Paylaşın', timeoutMs: 6000 };
          verificationStrategy = {
            type: 'SEMANTIC_TEXT',
            expectedKeywords: ['telefon', 'numaranizi', 'paylasin'],
          };
        } else {
          expectedState = 'NEXT_FORM_STEP';
          waitStrategy = { type: 'WAIT_FOR_UI_STABLE', timeoutMs: 6000 };
        }
      }
      // 5. CAROUSEL / SECTION TARGET DISCOVERY ACTION (EXPLORATION + TAP)
      else if (
        normAction.includes('misafir') ||
        normAction.includes('bolumunde') ||
        normAction.includes('alaninda') ||
        normAction.includes('kaydirma yaparak') ||
        normAction.includes('kaydirarak ara')
      ) {
        const extracted = ContainerExplorer.extractSectionAndTarget(rawAction);
        const targetText = extracted.target || 'Featured Item';
        const sectionContext = extracted.sectionContext;

        goal = `${targetText} seçeneğini ${sectionContext ? `${sectionContext} alanında ` : ''}bul ve tıkla`;
        searchStrategy = extracted.explorationAllowed || sectionContext
          ? {
              type: 'HORIZONTAL_CONTAINER_EXPLORATION',
              containerSemantic: sectionContext || 'Quick Actions',
              maxAttempts: 3,
            }
          : { type: 'DIRECT' };

        semanticTargets.push({
          text: targetText,
          role: 'CARD',
          containerHint: sectionContext,
        });
        actionIntent.push({
          type: 'TAP',
          target: {
            strategy: 'TEXT',
            text: targetText,
          },
          reason: `${sectionContext ? `${sectionContext} alanındaki ` : ''}${targetText} seçeneğine tıkla`,
          confidence: 0.95,
        });

        expectedState = 'TARGET_SCREEN_OPEN';
        waitStrategy = { type: 'WAIT_FOR_UI_STABLE', timeoutMs: 6000 };
        verificationStrategy = {
          type: 'SEMANTIC_TEXT',
          expectedKeywords: targetText
            .toLowerCase()
            .split(/\s+/)
            .filter((w) => w.length >= 3),
        };
      }
      // 6. INPUT / GSM ENTRY ACTION
      else if (normAction.includes('gsm') || normAction.includes('numara') || normAction.includes('target data') || normAction.includes('gir')) {
        goal = 'Telefon numarası veya test verisi gir';
        testDataRefs.push('testData.PREPAID_MSISDN');
        semanticTargets.push({
          role: 'INPUT',
          text: 'GSM Numarası',
        });
        actionIntent.push({
          type: 'TYPE',
          valueRef: 'testData.PREPAID_MSISDN',
          reason: 'Test verisinden GSM numarasını gir',
          confidence: 0.95,
        });
        expectedState = 'INPUT_FILLED';
        waitStrategy = { type: 'WAIT_FOR_UI_STABLE', timeoutMs: 4000 };
      }
      // 7. DEFAULT GENERAL ACTION
      else {
        const extracted = ContainerExplorer.extractSectionAndTarget(rawAction);
        const targetText = extracted.target || rawAction;

        goal = `${targetText} üzerinde işlem yap`;
        searchStrategy = { type: 'DIRECT' };
        semanticTargets.push({
          text: targetText,
          role: 'BUTTON',
          containerHint: extracted.sectionContext || extracted.screenContext,
        });
        actionIntent.push({
          type: 'TAP',
          target: { strategy: 'TEXT', text: targetText },
          reason: targetText,
          confidence: 0.85,
        });
        waitStrategy = { type: 'WAIT_FOR_UI_STABLE', timeoutMs: 6000 };
      }

      // Stopwords extraction for verification strategy
      const stopWords = ['ekrani', 'ekranina', 'goruntulenir', 'yonlendirilir', 'dogrulanir', 'oldugu', 'icin', 'acilir', 'gelen', 'beklenir', 'sayfasi', 've', 'ile', 'bir', 'bu'];
      const keywords = normExpected
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !stopWords.includes(w));
      if (keywords.length > 0) {
        verificationStrategy.expectedKeywords = keywords;
      }

      const enriched: EnrichedTestCase = {
        caseId: tc.id,
        caseName: tc.name,
        stepOrder: step.order || 1,
        originalStep: rawAction,
        originalExpected: rawExpected,
        goal,
        requiredState,
        expectedState,
        semanticTargets,
        actionIntent,
        searchStrategy,
        waitStrategy,
        verificationStrategy,
        testDataRefs,
        confidence: 0.95,
      };

      enrichedCases.push(enriched);
      stateGraph.push({
        fromState: requiredState,
        action: goal,
        toState: expectedState,
      });

      // Bind enriched plan directly to the session test case
      tc.enrichedPlan = enriched;
      if (tc.steps[0]) {
        tc.steps[0].enrichedPlan = enriched;
      }

      log(`[ENRICH] ${tc.id}: "${rawAction}" -> Req: ${requiredState} | Target: ${semanticTargets.map((s) => s.text || s.role).join(', ')} | Exp: ${expectedState} (Güven: 95%)`, 'info');

      currentState = expectedState;
    }

    log(`[ENRICH:COMPLETE] ${enrichedCases.length} senaryo başarıyla zenginleştirildi ve durum grafiği oluşturuldu.`, 'success');

    return {
      suiteName: session.suites[0]?.name || 'TestSuite',
      stateGraph,
      enrichedCases,
    };
  }
}
