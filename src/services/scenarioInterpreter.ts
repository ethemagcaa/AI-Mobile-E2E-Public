import { TestCase, TestDataBinding } from '../types/excel';
import {
  ExecutableTestCase,
  InterpretedAction,
  InterpretedAssertion,
  ScenarioInterpreter
} from '../types/runner';
import { normalizeTurkishText } from './excelService';

import { ContainerExplorer } from './agent/containerExplorer';

export class DeterministicScenarioInterpreter implements ScenarioInterpreter {
  /**
   * Doğal dil test senaryosunu deterministik kurallar veya sonraki aşamadaki AI motoru için hazırlar.
   */
  async interpretTestCase(
    testCase: TestCase,
    _dataBinding?: TestDataBinding,
    _screenContext?: any
  ): Promise<ExecutableTestCase> {
    const actions: InterpretedAction[] = [];
    const assertions: InterpretedAssertion[] = [];

    const firstStep = testCase.steps[0];
    const rawAction = firstStep?.originalActionText || testCase.name || '';
    const rawExpected = firstStep?.originalExpectedResult || '';

    const normAction = normalizeTurkishText(rawAction);
    const normExpected = normalizeTurkishText(rawExpected);

    let interpretationStatus: 'DETERMINISTIC_READY' | 'NEEDS_AI' | 'AMBIGUOUS' | 'FAILED' = 'NEEDS_AI';
    let confidence = 0.5;
    let needsAi = true;

    // Basit deterministik komut tespiti (Örn: "Play Store uygulamasını aç" veya "Giriş yap")
    if (normAction.includes('play store') && (normAction.includes('ac') || normAction.includes('baslat'))) {
      actions.push({
        actionType: 'LAUNCH_APP',
        params: { packageName: 'com.android.vending' },
        description: "Google Play Store uygulamasını başlat",
      });
      interpretationStatus = 'DETERMINISTIC_READY';
      confidence = 1.0;
      needsAi = false;
    } else if (normAction.includes('tiklanir') || normAction.includes('tikla') || normAction.includes('dokun') || normAction.includes('sec')) {
      const extracted = ContainerExplorer.extractSectionAndTarget(rawAction);
      actions.push({
        actionType: 'TAP',
        targetElement: { text: extracted.target },
        description: `Ekranda ilgili hedefe tıkla: ${extracted.target}`,
      });
      interpretationStatus = 'NEEDS_AI';
      confidence = extracted.confidence;
      needsAi = true;
    }

    if (rawExpected) {
      assertions.push({
        assertionType: normExpected.includes('gorulur') || normExpected.includes('goruntulenir')
          ? 'ELEMENT_EXISTS'
          : 'SCREEN_CHANGE',
        expectedValue: rawExpected,
        description: `Beklenen sonuç doğrulaması: ${rawExpected}`,
      });
    }

    return {
      caseId: testCase.id,
      name: testCase.name,
      originalActionText: rawAction,
      originalExpectedResult: rawExpected || undefined,
      actions,
      assertions,
      interpretationStatus,
      confidence,
      needsAi,
    };
  }
}

export const scenarioInterpreter = new DeterministicScenarioInterpreter();
