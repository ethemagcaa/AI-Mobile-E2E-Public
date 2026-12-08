/**
 * AI Mobile Test Studio - Telemetry & Metrics Service (V0.6.2)
 * Accurately tracks AI requests, input/output tokens from Gemini usageMetadata,
 * estimated AI costs, cache hit rates, latency, and action budget separation per phase.
 */

export interface CaseMetrics {
  aiRequests: number;
  actions: number;
  preconditionActions: number;
  caseActions: number;
  recoveryActions: number;
  screensObserved: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  cacheHitRate: number;
  averageLatencyMs: number;
}

export interface SessionMetrics {
  totalAiRequests: number;
  totalActions: number;
  totalPreconditionActions: number;
  totalCaseActions: number;
  totalRecoveryActions: number;
  totalScreensObserved: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalEstimatedCostUsd: number;
  averageAiLatencyMs: number;
  cacheHitRate: number;
}

class TelemetryManager {
  // Global Session Metrics
  private sessionAiRequests = 0;
  private sessionPreconditionActions = 0;
  private sessionCaseActions = 0;
  private sessionRecoveryActions = 0;
  private sessionScreensObserved = 0;
  private sessionInputTokens = 0;
  private sessionOutputTokens = 0;
  private sessionLatencies: number[] = [];
  private sessionCacheHits = 0;
  private sessionDecisions = 0;

  // Active Case Metrics
  private currentCaseAiRequests = 0;
  private currentCasePreconditionActions = 0;
  private currentCaseActions = 0;
  private currentCaseRecoveryActions = 0;
  private currentCaseScreensObserved = 0;
  private currentCaseInputTokens = 0;
  private currentCaseOutputTokens = 0;
  private currentCaseLatencies: number[] = [];
  private currentCaseCacheHits = 0;
  private currentCaseDecisions = 0;

  // Flash model pricing per 1M tokens ($0.075 input, $0.30 output)
  private readonly PRICE_PER_INPUT_TOKEN = 0.075 / 1_000_000;
  private readonly PRICE_PER_OUTPUT_TOKEN = 0.30 / 1_000_000;

  resetSession(): void {
    this.sessionAiRequests = 0;
    this.sessionPreconditionActions = 0;
    this.sessionCaseActions = 0;
    this.sessionRecoveryActions = 0;
    this.sessionScreensObserved = 0;
    this.sessionInputTokens = 0;
    this.sessionOutputTokens = 0;
    this.sessionLatencies = [];
    this.sessionCacheHits = 0;
    this.sessionDecisions = 0;
    this.resetCase();
  }

  resetCase(): void {
    this.currentCaseAiRequests = 0;
    this.currentCasePreconditionActions = 0;
    this.currentCaseActions = 0;
    this.currentCaseRecoveryActions = 0;
    this.currentCaseScreensObserved = 0;
    this.currentCaseInputTokens = 0;
    this.currentCaseOutputTokens = 0;
    this.currentCaseLatencies = [];
    this.currentCaseCacheHits = 0;
    this.currentCaseDecisions = 0;
  }

  recordAiCall(params: {
    inputTokens?: number;
    outputTokens?: number;
    latencyMs: number;
    isCached?: boolean;
  }): void {
    const { inputTokens = 0, outputTokens = 0, latencyMs, isCached = false } = params;

    this.sessionDecisions++;
    this.currentCaseDecisions++;

    if (isCached) {
      this.sessionCacheHits++;
      this.currentCaseCacheHits++;
      return;
    }

    this.sessionAiRequests++;
    this.currentCaseAiRequests++;

    if (inputTokens > 0) {
      this.sessionInputTokens += inputTokens;
      this.currentCaseInputTokens += inputTokens;
    }
    if (outputTokens > 0) {
      this.sessionOutputTokens += outputTokens;
      this.currentCaseOutputTokens += outputTokens;
    }

    this.sessionLatencies.push(latencyMs);
    this.currentCaseLatencies.push(latencyMs);
  }

  recordPreconditionAction(): void {
    this.sessionPreconditionActions++;
    this.currentCasePreconditionActions++;
  }

  recordCaseAction(): void {
    this.sessionCaseActions++;
    this.currentCaseActions++;
  }

  recordRecoveryAction(): void {
    this.sessionRecoveryActions++;
    this.currentCaseRecoveryActions++;
  }

  recordScreenObserved(): void {
    this.sessionScreensObserved++;
    this.currentCaseScreensObserved++;
  }

  recordDecision(isCacheHit: boolean): void {
    this.sessionDecisions++;
    this.currentCaseDecisions++;
    if (isCacheHit) {
      this.sessionCacheHits++;
      this.currentCaseCacheHits++;
    }
  }

  getCaseMetrics(): CaseMetrics {
    const totalDecisions = this.currentCaseDecisions || 1;
    const cacheHitRate = Math.round((this.currentCaseCacheHits / totalDecisions) * 100);
    const avgLatency = this.currentCaseLatencies.length > 0
      ? Math.round(this.currentCaseLatencies.reduce((a, b) => a + b, 0) / this.currentCaseLatencies.length)
      : 0;

    const estimatedCost =
      this.currentCaseInputTokens * this.PRICE_PER_INPUT_TOKEN +
      this.currentCaseOutputTokens * this.PRICE_PER_OUTPUT_TOKEN;

    return {
      aiRequests: this.currentCaseAiRequests,
      actions: this.currentCaseActions + this.currentCasePreconditionActions + this.currentCaseRecoveryActions,
      preconditionActions: this.currentCasePreconditionActions,
      caseActions: this.currentCaseActions,
      recoveryActions: this.currentCaseRecoveryActions,
      screensObserved: this.currentCaseScreensObserved,
      inputTokens: this.currentCaseInputTokens,
      outputTokens: this.currentCaseOutputTokens,
      estimatedCostUsd: Number(estimatedCost.toFixed(6)),
      cacheHitRate,
      averageLatencyMs: avgLatency,
    };
  }

  getSessionMetrics(): SessionMetrics {
    const totalDecisions = this.sessionDecisions || 1;
    const cacheHitRate = Math.round((this.sessionCacheHits / totalDecisions) * 100);
    const avgLatency = this.sessionLatencies.length > 0
      ? Math.round(this.sessionLatencies.reduce((a, b) => a + b, 0) / this.sessionLatencies.length)
      : 0;

    const estimatedCost =
      this.sessionInputTokens * this.PRICE_PER_INPUT_TOKEN +
      this.sessionOutputTokens * this.PRICE_PER_OUTPUT_TOKEN;

    return {
      totalAiRequests: this.sessionAiRequests,
      totalActions: this.sessionCaseActions + this.sessionPreconditionActions + this.sessionRecoveryActions,
      totalPreconditionActions: this.sessionPreconditionActions,
      totalCaseActions: this.sessionCaseActions,
      totalRecoveryActions: this.sessionRecoveryActions,
      totalScreensObserved: this.sessionScreensObserved,
      totalInputTokens: this.sessionInputTokens,
      totalOutputTokens: this.sessionOutputTokens,
      totalEstimatedCostUsd: Number(estimatedCost.toFixed(6)),
      averageAiLatencyMs: avgLatency,
      cacheHitRate,
    };
  }
}

export const telemetryService = new TelemetryManager();
