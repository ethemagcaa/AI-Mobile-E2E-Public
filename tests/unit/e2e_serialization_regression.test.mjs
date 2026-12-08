import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { E2EAdapter } from '../../src/services/e2e/e2eAdapter.ts';

function makeSession(testCases, runId = 'public_quote_test') {
  return {
    runId,
    fileName: 'DemoShop.xlsx',
    targetApp: {
      appName: 'DemoShop',
      packageName: 'com.example.demoshop',
      platform: 'ANDROID',
    },
    selectedDevice: null,
    status: 'READY',
    testCases,
    currentCaseIndex: 0,
    startedAt: new Date().toISOString(),
    authConfig: { mode: 'NON_LOGIN', credentials: {} },
  };
}

describe('Generic E2E Serialization & Suite Validation Regression', () => {
  it('1. Safely serializes strings containing quotes, backticks, and template expressions', () => {
    const mockCases = [
      {
        id: 'TC_QUOTE_1',
        testCaseId: 'TC_QUOTE_1',
        name: `DemoShop 'Catalog' "Search" \`Filter\` \${1+1}`,
        suiteName: 'DemoShop',
        precondition: `App is open on 'Home' screen`,
        status: 'PENDING',
        priority: 'High',
        steps: [
          {
            order: 1,
            originalActionText: `Tap "Express Order" card's button`,
            originalExpectedResult: `'Order Summary' screen with "Confirm" button opens`,
          },
        ],
      },
    ];

    const suiteCode = E2EAdapter.generateE2ETestSuite(makeSession(mockCases));
    assert.ok(suiteCode.includes('com.example.demoshop'));
    assert.ok(suiteCode.includes('TC_QUOTE_1'));
    const validation = E2EAdapter.validateTestSuite(suiteCode);
    assert.equal(validation.valid, true, `Validation failed: ${validation.error}`);
  });

  it('2. Generates valid TypeScript suite for 100 synthetic DemoShop scenarios', () => {
    const cases = Array.from({ length: 100 }, (_, i) => ({
      id: `DS_${i + 1}`,
      testCaseId: `DS_${i + 1}`,
      name: `DemoShop Scenario #${i + 1} - Item 'SKU-${i + 1}'`,
      suiteName: 'DemoShop Regression',
      precondition: 'DemoShop Home',
      status: 'PENDING',
      priority: 'Medium',
      steps: [
        {
          order: 1,
          originalActionText: `Select product "Widget #${i + 1}" and tap Add to Cart`,
          originalExpectedResult: `Cart displays item Widget #${i + 1}`,
        },
      ],
    }));

    const suiteCode = E2EAdapter.generateE2ETestSuite(makeSession(cases, 'demoshop_100'));
    const validation = E2EAdapter.validateTestSuite(suiteCode);
    assert.equal(validation.valid, true, `Validation failed: ${validation.error}`);
    assert.ok(suiteCode.includes('DS_100'));
  });

  it('3. validateTestSuite detects unclosed braces or syntax defects', () => {
    const broken = `import { test } from '@e2e-dev/mobile'; test('broken', async () => { const s = "unclosed; `;
    const validation = E2EAdapter.validateTestSuite(broken);
    assert.equal(validation.valid, false);
    assert.ok(validation.error && validation.error.length > 0);
  });
});
