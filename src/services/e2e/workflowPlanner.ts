/**
 * AI-Mobile-E2E — Autonomous Workflow Planner
 *
 * Analyzes the entire Excel test suite before execution and builds an end-to-end
 * journey plan that identifies:
 * 1. Business journey & flow for every case (Checkout, Catalog, Orders, Help, Guest Services).
 * 2. Dependency chaining & context inheritance across consecutive cases (e.g. generic steps
 *    like "Herhangi bir paket tıklanır" inherit surrounding journey).
 * 3. Required starting screen state for every scenario.
 * 4. Action classification (NAVIGATE_ONLY, INPUT_GSM_AND_PROCEED, EXPANDED_FLOW, SWIPE_CAROUSEL,
 *    OBSERVE_SCREEN, SELECT_ITEM, PAYMENT_BOUNDARY).
 * 5. Scenario-specific Target Data binding without cross-case leakage.
 * 6. Prerequisite recovery paths when prior scenarios fail.
 */

export interface ScenarioWorkflowPlan {
  caseId: string;
  caseName: string;
  journeyName: 'CHECKOUT' | 'CATALOG' | 'ORDERS' | 'HELP' | 'GUEST_SERVICES' | 'LOGIN_FLOW' | 'GENERIC';
  businessFlow: string;
  actionType: 'NAVIGATE_ONLY' | 'INPUT_GSM_AND_PROCEED' | 'EXPANDED_FLOW' | 'SWIPE_CAROUSEL' | 'OBSERVE_SCREEN' | 'SELECT_ITEM' | 'PAYMENT_BOUNDARY' | 'LOGIN_NAVIGATE' | 'LOGIN_SUBMIT' | 'INPUT_PHONE' | 'OTP_VERIFY_AND_INPUT';
  requiredStartingState: {
    screenType: 'GUEST_HOME' | 'CATEGORY_MENU' | 'PHONE_ENTRY' | 'PACKAGE_LIST' | 'PAYMENT_SUMMARY' | 'WEB_VIEW' | 'HIZLI_GIRIS' | 'OTP_ENTRY' | 'ANY';
    businessFlow: string;
  };
  targetState: {
    screenType: 'GUEST_HOME' | 'CATEGORY_MENU' | 'PHONE_ENTRY' | 'PACKAGE_LIST' | 'PAYMENT_SUMMARY' | 'WEB_VIEW' | 'HIZLI_GIRIS' | 'OTP_ENTRY';
    businessFlow: string;
  };
  targetData?: string;
  prerequisiteCaseId?: string;
  prerequisiteGoal?: string;
}

export class WorkflowPlanner {
  /**
   * Builds an end-to-end execution workflow plan across all test cases.
   */
  public static buildSuitePlan(testCases: Array<{
    id: string;
    name?: string;
    targetData?: string;
    steps: Array<{
      originalActionText?: string;
      originalExpectedResult?: string;
      targetData?: string;
    }>;
  }>): Map<string, ScenarioWorkflowPlan> {
    const planMap = new Map<string, ScenarioWorkflowPlan>();
    let activeJourney: ScenarioWorkflowPlan['journeyName'] = 'GENERIC';
    let activeFlow = 'UNKNOWN';

    for (let i = 0; i < testCases.length; i++) {
      const tc = testCases[i];
      const firstStep = tc.steps[0] || {};
      const actionText = (firstStep.originalActionText || tc.name || '').trim();
      const expectedText = (firstStep.originalExpectedResult || '').trim();
      const normAction = this.normalizeTurkish(actionText);
      const normExpected = this.normalizeTurkish(expectedText);
      const rawTd = (firstStep.targetData || tc.targetData || '').trim();
      const targetData = (rawTd && rawTd !== '—' && rawTd !== '-') ? rawTd : undefined;

      // 1. Journey Detection
      let detectedJourney: ScenarioWorkflowPlan['journeyName'] | null = null;
      let detectedFlow = 'UNKNOWN';

      if (
        normAction.includes('giris yap') ||
        normAction.includes('hizli giris') ||
        normAction.includes('oturum ac') ||
        normAction.includes('login') ||
        normAction.includes('uygulama da giris yap')
      ) {
        detectedJourney = 'LOGIN_FLOW';
        detectedFlow = 'LOGIN';
      } else if (normAction.includes('checkout') || normAction.includes('sepet') || normAction.includes('odeme')) {
        detectedJourney = 'CHECKOUT';
        detectedFlow = 'CHECKOUT';
      } else if (normAction.includes('katalog') || normAction.includes('catalog') || normAction.includes('urun')) {
        detectedJourney = 'CATALOG';
        detectedFlow = 'CATALOG';
      } else if (normAction.includes('siparis') || normAction.includes('order')) {
        detectedJourney = 'ORDERS';
        detectedFlow = 'ORDERS';
      } else if (normAction.includes('yardim') || normAction.includes('help') || normAction.includes('support')) {
        detectedJourney = 'HELP';
        detectedFlow = 'HELP';
      } else if (normAction.includes('misafir') || normAction.includes('guest')) {
        detectedJourney = 'GUEST_SERVICES';
        detectedFlow = 'GUEST_SERVICES';
      }

      // If generic action (e.g. "Herhangi bir paket tıklanır", "3D Adımına kadar ödeme test edilir"), inherit surrounding journey
      if (!detectedJourney) {
        if (activeJourney !== 'GENERIC') {
          detectedJourney = activeJourney;
          detectedFlow = activeFlow;
        } else {
          detectedJourney = 'GENERIC';
          detectedFlow = 'CATEGORY_MENU';
        }
      } else {
        activeJourney = detectedJourney;
        activeFlow = detectedFlow;
      }

      // 2. Action Type Classification
      let actionType: ScenarioWorkflowPlan['actionType'] = 'NAVIGATE_ONLY';
      let reqStartScreen: ScenarioWorkflowPlan['requiredStartingState']['screenType'] = 'CATEGORY_MENU';
      let targetScreen: ScenarioWorkflowPlan['targetState']['screenType'] = 'PHONE_ENTRY';

      const hasGsmInput = /girilir|yazilir|doldurulur/i.test(normAction) || Boolean(targetData && /^\+?[\d\s-]{7,}$/.test(targetData));
      const isSwipe = /swipe|saga\s*ve\s*sola|kaydir/i.test(normAction) && !/tiklanir/i.test(normAction);
      const isObserve = /goruntule|tasarima\s*uygun\s*eksiksiz/i.test(normAction) && !/tiklanir|secilir/i.test(normAction);
      const isSelect = /secilir|herhangi\s*bir\s*paket|tl\s*karti\s*sec/i.test(normAction);
      const isPayment = /3d\s*adimina|odeme\s*akis/i.test(normAction);

      if (detectedJourney === 'LOGIN_FLOW') {
        if (normAction.includes('uygulama da giris yap') || (normAction.includes('giris yap') && i === 0 && !hasGsmInput)) {
          actionType = 'LOGIN_NAVIGATE';
          reqStartScreen = 'GUEST_HOME';
          targetScreen = 'HIZLI_GIRIS';
        } else if (normAction.includes('cep telefon') || normAction.includes('telefon numarasi') || (hasGsmInput && !normAction.includes('otp'))) {
          actionType = 'INPUT_PHONE';
          reqStartScreen = 'HIZLI_GIRIS';
          targetScreen = 'HIZLI_GIRIS';
        } else if (normAction.includes('giris yap') || normAction.includes('giris')) {
          actionType = 'LOGIN_SUBMIT';
          reqStartScreen = 'HIZLI_GIRIS';
          targetScreen = 'OTP_ENTRY';
        } else if (normAction.includes('otp') || normExpected.includes('otp')) {
          actionType = 'OTP_VERIFY_AND_INPUT';
          reqStartScreen = 'OTP_ENTRY';
          targetScreen = 'OTP_ENTRY';
        } else {
          actionType = 'LOGIN_NAVIGATE';
          reqStartScreen = 'GUEST_HOME';
          targetScreen = 'HIZLI_GIRIS';
        }
      } else if (i === 0 || normAction.includes('misafir islemler') || normAction.includes('fatura ode karti')) {
        actionType = 'NAVIGATE_ONLY';
        reqStartScreen = 'GUEST_HOME';
        targetScreen = 'CATEGORY_MENU';
      } else if (isPayment) {
        actionType = 'PAYMENT_BOUNDARY';
        reqStartScreen = 'PAYMENT_SUMMARY';
        targetScreen = 'PAYMENT_SUMMARY';
      } else if (isSelect) {
        actionType = 'SELECT_ITEM';
        reqStartScreen = 'PACKAGE_LIST';
        targetScreen = 'PAYMENT_SUMMARY';
      } else if (isSwipe) {
        actionType = 'SWIPE_CAROUSEL';
        reqStartScreen = 'PACKAGE_LIST';
        targetScreen = 'PACKAGE_LIST';
      } else if (isObserve) {
        actionType = 'OBSERVE_SCREEN';
        reqStartScreen = 'PACKAGE_LIST';
        targetScreen = 'PACKAGE_LIST';
      } else if (hasGsmInput && (normAction.includes('ek paket') || normAction.includes('katalog'))) {
        // Combined menu tap + input + progression rows
        actionType = 'EXPANDED_FLOW';
        reqStartScreen = 'CATEGORY_MENU';
        targetScreen = 'PACKAGE_LIST';
      } else if (hasGsmInput) {
        actionType = 'INPUT_GSM_AND_PROCEED';
        reqStartScreen = 'PHONE_ENTRY';
        targetScreen = 'PACKAGE_LIST';
      } else if (detectedJourney === 'GUEST_SERVICES') {
        actionType = 'NAVIGATE_ONLY';
        reqStartScreen = 'GUEST_HOME';
        targetScreen = 'WEB_VIEW';
      } else {
        // Pure navigation (e.g. tapping a category or catalog card)
        actionType = 'NAVIGATE_ONLY';
        reqStartScreen = 'CATEGORY_MENU';
        targetScreen = 'PHONE_ENTRY';
      }

      const prevCase = i > 0 ? testCases[i - 1] : null;

      const plan: ScenarioWorkflowPlan = {
        caseId: tc.id,
        caseName: tc.name || tc.id,
        journeyName: detectedJourney,
        businessFlow: detectedFlow,
        actionType,
        requiredStartingState: {
          screenType: reqStartScreen,
          businessFlow: detectedFlow,
        },
        targetState: {
          screenType: targetScreen,
          businessFlow: detectedFlow,
        },
        targetData,
        prerequisiteCaseId: prevCase?.id,
        prerequisiteGoal: reqStartScreen === 'PACKAGE_LIST' ? `PACKAGE_LIST [${detectedFlow}]` : undefined,
      };

      planMap.set(tc.id, plan);
    }

    return planMap;
  }

  private static normalizeTurkish(text: string): string {
    if (!text) return '';
    return text
      .toLocaleLowerCase('tr-TR')
      .replace(/İ/g, 'i')
      .replace(/I/g, 'ı')
      .replace(/ı/g, 'i')
      .replace(/ş/g, 's')
      .replace(/ğ/g, 'g')
      .replace(/ü/g, 'u')
      .replace(/ö/g, 'o')
      .replace(/ç/g, 'c')
      .replace(/wi[\s\-]*fi/g, 'wifi')
      .replace(/[^a-z0-9]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
}
