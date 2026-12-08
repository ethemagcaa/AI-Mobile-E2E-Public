import { GoogleGenAI } from '@google/genai';

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function safeTauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<T>(cmd, args);
  }
  throw new Error('Not in Tauri environment');
}

/**
 * Central AI Configuration for AI-Mobile-E2E (Public Edition).
 *
 * SECURITY ARCHITECTURE:
 * - In the Tauri desktop app, API keys are NEVER bundled via VITE_* env vars,
 *   NEVER stored in browser localStorage, and NEVER returned raw to the WebView.
 * - All Gemini API requests (model discovery & content generation) in Tauri desktop
 *   mode are proxied strictly through the Rust backend (`list_gemini_models` and
 *   `gemini_generate_content`), which holds the key in volatile memory or reads
 *   GEMINI_API_KEY from the local .env / OS environment.
 * - In Node.js CLI/test scripts, GEMINI_API_KEY is read strictly from process.env.
 */

export const DEFAULT_GEMINI_MODEL = 'gemini-flash-latest';

export type AIProviderState =
  | 'NOT_CONFIGURED'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'DEGRADED'
  | 'UNAVAILABLE';

export type GeminiHealthCategory =
  | 'CONFIG'
  | 'NETWORK'
  | 'AUTH'
  | 'MODEL'
  | 'QUOTA'
  | 'TRANSIENT'
  | 'SDK'
  | 'NONE';

export type GeminiHealthReason =
  | 'CONNECTED'
  | 'NOT_CONFIGURED'
  | 'INVALID_API_KEY'
  | 'FORBIDDEN'
  | 'MODEL_NOT_FOUND'
  | 'QUOTA_EXCEEDED'
  | 'REQUEST_TIMEOUT'
  | 'NETWORK_ERROR'
  | 'TRANSIENT_PROVIDER_ERROR'
  | 'SDK_ERROR';

export interface GeminiHealthResult {
  success: boolean;
  state: AIProviderState;
  category: GeminiHealthCategory;
  reason: GeminiHealthReason;
  message: string;
  checkedAt: number;
  activeModel: string;
  suggestedModel?: string;
  latencyMs?: number;
  attempts?: number;
}

export interface BackendGeminiStatus {
  configured: boolean;
  maskedKey: string;
  model: string;
  source: string;
}

export interface GeminiModelInfo {
  id: string;
  displayName: string;
  description: string;
  recommended: boolean;
  recommendationTag?: string | null;
  inputTokenLimit?: number | null;
  outputTokenLimit?: number | null;
}

export interface GeminiModelListResponse {
  models: GeminiModelInfo[];
  recommendedModel?: string | null;
  activeModel: string;
  activeModelAvailable: boolean;
  fetchedFromGoogleApi?: boolean;
  httpStatus?: number;
  latencyMs?: number;
  attempts?: number;
  rawModelCount?: number;
}

export interface AIConfig {
  provider: 'GEMINI' | 'OPENAI' | 'CLAUDE' | 'LOCAL';
  geminiModel: string;
  fallbackModels: string[];
  maxActionBudgetPerCase: number;
  confidenceThreshold: number;
}

export interface GeminiGenerateContentParams {
  model: string;
  contents: any;
  config?: {
    systemInstruction?: string;
    responseMimeType?: string;
    temperature?: number;
    maxOutputTokens?: number;
    isHealthCheck?: boolean;
    [key: string]: any;
  };
}

export interface GeminiGenerateContentResult {
  text?: string;
  latencyMs?: number;
  attempts?: number;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}

export interface GeminiClientLike {
  models: {
    generateContent(params: GeminiGenerateContentParams): Promise<GeminiGenerateContentResult>;
  };
}

interface RustPartInput {
  text?: string;
  mimeType?: string;
  base64Data?: string;
}

let backendStatusCache: BackendGeminiStatus = {
  configured: false,
  maskedKey: '',
  model: '',
  source: 'NONE',
};

let backendEnvCache: Record<string, string> = {};
let availableModelsCache: GeminiModelInfo[] = [];
let recommendedModelCache: string | null = null;

type ModelChangeListener = (model: string, models: GeminiModelInfo[]) => void;
const modelChangeListeners = new Set<ModelChangeListener>();

function notifyModelChange(): void {
  const current = getGeminiModel();
  for (const listener of modelChangeListeners) {
    try {
      listener(current, availableModelsCache);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function subscribeGeminiModelChange(listener: ModelChangeListener): () => void {
  modelChangeListeners.add(listener);
  return () => {
    modelChangeListeners.delete(listener);
  };
}

export function getCachedAvailableGeminiModels(): GeminiModelInfo[] {
  return [...availableModelsCache];
}

export function getRecommendedGeminiModel(): string | null {
  return recommendedModelCache;
}

// Actively scrub any legacy plaintext localStorage keys from older sessions
if (typeof window !== 'undefined') {
  try {
    window.localStorage?.removeItem('VITE_GEMINI_API_KEY');
    window.localStorage?.removeItem('gemini_api_key');
  } catch {
    // Ignore storage access errors
  }
}

function normalizeContentsToRustParts(contents: any): RustPartInput[] {
  const parts: RustPartInput[] = [];
  if (typeof contents === 'string') {
    parts.push({ text: contents });
    return parts;
  }

  const items = Array.isArray(contents) ? contents : [contents];
  for (const item of items) {
    if (typeof item === 'string') {
      parts.push({ text: item });
    } else if (item && typeof item === 'object') {
      if (typeof item.text === 'string') {
        parts.push({ text: item.text });
      } else if (item.inlineData && item.inlineData.data) {
        parts.push({
          mimeType: item.inlineData.mimeType || 'image/png',
          base64Data: item.inlineData.data,
        });
      } else if (Array.isArray(item.parts)) {
        parts.push(...normalizeContentsToRustParts(item.parts));
      }
    }
  }
  return parts;
}

/**
 * Extracts a replacement model name from a Google 404 error message such as:
 * "This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-2.5-flash-lite."
 */
export function extractSuggestedModelFromError(
  errorMessage: string,
  failedModel?: string
): string | undefined {
  const cleanFailed = (failedModel || '').trim().replace(/^models\//, '');
  const useMatch = errorMessage.match(
    /(?:update your code to use|use|switch to|try)\s+models\/([a-zA-Z0-9._-]+)/i
  );
  if (useMatch && useMatch[1] && useMatch[1] !== cleanFailed) {
    return useMatch[1].replace(/[.,;:'"]+$/, '');
  }

  const allMatches = Array.from(errorMessage.matchAll(/models\/([a-zA-Z0-9._-]+)/g))
    .map((m) => m[1].replace(/[.,;:'"]+$/, ''))
    .filter((m) => m && m !== cleanFailed);
  if (allMatches.length > 0) {
    return allMatches[allMatches.length - 1];
  }

  if (recommendedModelCache && recommendedModelCache !== cleanFailed) {
    return recommendedModelCache;
  }
  const alt = availableModelsCache.find((m) => m.id !== cleanFailed);
  return alt?.id;
}

/**
 * Fetches non-secret status metadata from the Rust backend. Never receives raw API keys.
 */
export async function syncEnvFromBackend(): Promise<Record<string, string>> {
  if (!isTauriRuntime()) return backendEnvCache;
  try {
    const [envMap, status] = await Promise.all([
      safeTauriInvoke<Record<string, string>>('get_env_config').catch(() => ({})),
      safeTauriInvoke<BackendGeminiStatus>('get_gemini_status').catch(() => null),
    ]);
    if (envMap && typeof envMap === 'object') {
      backendEnvCache = { ...envMap };
    }
    if (status) {
      backendStatusCache = status;
      // Sync any user-selected local model preference to backend if backend still holds only default
      try {
        const savedLocal = window.localStorage?.getItem('ai_mobile_gemini_model')?.trim();
        if (
          savedLocal &&
          savedLocal !== status.model &&
          !backendEnvCache['GEMINI_MODEL']
        ) {
          const synced = await safeTauriInvoke<BackendGeminiStatus>('set_gemini_model', {
            model: savedLocal,
          }).catch(() => null);
          if (synced) {
            backendStatusCache = synced;
          }
        }
      } catch {
        // Ignore storage errors
      }
      notifyModelChange();
    }
  } catch {
    // Ignore outside Tauri
  }
  return backendEnvCache;
}

if (typeof window !== 'undefined' && isTauriRuntime()) {
  syncEnvFromBackend().catch(() => {});
}

export async function getBackendGeminiStatus(): Promise<BackendGeminiStatus> {
  if (isTauriRuntime()) {
    try {
      const status = await safeTauriInvoke<BackendGeminiStatus>('get_gemini_status');
      backendStatusCache = status;
      return status;
    } catch {
      return backendStatusCache;
    }
  }

  const nodeKey = getNodeOnlyGeminiApiKey();
  return {
    configured: Boolean(nodeKey),
    maskedKey: nodeKey ? maskApiKey(nodeKey) : '',
    model: getGeminiModel(),
    source: nodeKey ? 'NODE_ENV' : 'NONE',
  };
}

/**
 * Dynamically queries Google Gemini models accessible to the active API key
 * strictly through the Rust backend (`list_gemini_models`).
 */
export async function fetchAvailableGeminiModels(
  force = false
): Promise<GeminiModelListResponse> {
  if (!force && availableModelsCache.length > 0) {
    const current = getGeminiModel();
    return {
      models: [...availableModelsCache],
      recommendedModel: recommendedModelCache,
      activeModel: current,
      activeModelAvailable: availableModelsCache.some((m) => m.id === current),
    };
  }

  if (!isTauriRuntime()) {
    const current = getGeminiModel();
    return {
      models: [...availableModelsCache],
      recommendedModel: recommendedModelCache,
      activeModel: current,
      activeModelAvailable: availableModelsCache.some((m) => m.id === current),
    };
  }

  const response = await safeTauriInvoke<GeminiModelListResponse>('list_gemini_models');
  availableModelsCache = Array.isArray(response.models) ? response.models : [];
  recommendedModelCache = response.recommendedModel || availableModelsCache[0]?.id || null;
  notifyModelChange();
  return {
    ...response,
    models: [...availableModelsCache],
    recommendedModel: recommendedModelCache,
  };
}

/**
 * Stores a user-supplied Gemini API key strictly in volatile Rust backend memory
 * for the current desktop session (never persisted to localStorage or disk).
 */
export async function configureSessionGeminiKey(rawKey: string): Promise<BackendGeminiStatus> {
  if (!isTauriRuntime()) {
    throw new Error('Session API key configuration requires the Tauri desktop runtime.');
  }
  const status = await safeTauriInvoke<BackendGeminiStatus>('set_gemini_api_key', {
    apiKey: rawKey.trim(),
  });
  backendStatusCache = status;
  cachedHealthResult = null;
  availableModelsCache = [];
  recommendedModelCache = null;
  notifyModelChange();
  return status;
}

/**
 * Reads GEMINI_API_KEY ONLY in Node.js CLI/test processes.
 * Returns undefined in browser/WebView contexts so frontend bundles never handle raw keys.
 */
function getNodeOnlyGeminiApiKey(): string | undefined {
  if (typeof window !== 'undefined') {
    return undefined;
  }
  try {
    if (typeof process !== 'undefined' && process?.env?.GEMINI_API_KEY) {
      const clean = process.env.GEMINI_API_KEY.trim();
      if (clean.length > 10 && !clean.toUpperCase().includes('YOUR_GEMINI_API_KEY')) {
        return clean;
      }
    }
  } catch {
    // Ignore
  }
  return undefined;
}

/**
 * Compatibility helper: in Tauri desktop mode, returns undefined because raw keys
 * stay exclusively inside the Rust backend. Use `isGeminiConfigured()` and `createGeminiClient()`.
 */
export function getGeminiApiKey(): string | undefined {
  return getNodeOnlyGeminiApiKey();
}

export function setGeminiApiKey(_key: string): void {
  if (isTauriRuntime()) {
    void configureSessionGeminiKey(_key).catch(() => {});
  }
}

export function getGeminiModel(): string {
  if (backendStatusCache.model && backendStatusCache.model.trim().length > 0) {
    return backendStatusCache.model.trim();
  }
  if (backendEnvCache['GEMINI_MODEL'] && backendEnvCache['GEMINI_MODEL'].trim().length > 0) {
    return backendEnvCache['GEMINI_MODEL'].trim();
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const localModel = window.localStorage.getItem('ai_mobile_gemini_model');
      if (localModel && localModel.trim().length > 0) {
        return localModel.trim();
      }
    }
  } catch {
    // Ignore
  }
  try {
    if (typeof process !== 'undefined' && process?.env?.GEMINI_MODEL) {
      return process.env.GEMINI_MODEL.trim();
    }
  } catch {
    // Ignore
  }
  return recommendedModelCache || DEFAULT_GEMINI_MODEL;
}

export async function setGeminiModelAsync(model: string): Promise<BackendGeminiStatus> {
  const clean = model.trim().replace(/^models\//, '');
  if (!clean) {
    return backendStatusCache;
  }
  backendStatusCache = { ...backendStatusCache, model: clean };
  cachedHealthResult = null;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem('ai_mobile_gemini_model', clean);
    }
  } catch {
    // Ignore
  }
  if (isTauriRuntime()) {
    const st = await safeTauriInvoke<BackendGeminiStatus>('set_gemini_model', { model: clean });
    backendStatusCache = st;
  }
  notifyModelChange();
  return backendStatusCache;
}

export function setGeminiModel(model: string): void {
  void setGeminiModelAsync(model).catch(() => {});
}

export function getGeminiFallbackModels(): string[] {
  const active = getGeminiModel();
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const local = window.localStorage.getItem('ai_mobile_gemini_fallback_models');
      if (local && local.trim().length > 0) {
        return local
          .split(',')
          .map((s) => s.trim())
          .filter((m) => Boolean(m) && m !== active);
      }
    }
  } catch {
    // Ignore
  }

  // Prefer dynamically discovered Flash models accessible to this API key
  if (availableModelsCache.length > 0) {
    const dynamicFlash = availableModelsCache
      .map((m) => m.id)
      .filter((id) => id !== active && id.toLowerCase().includes('flash'));
    if (dynamicFlash.length > 0) {
      return dynamicFlash.slice(0, 3);
    }
    return availableModelsCache
      .map((m) => m.id)
      .filter((id) => id !== active)
      .slice(0, 3);
  }

  return [DEFAULT_GEMINI_MODEL].filter((m) => m !== active);
}

export function setGeminiFallbackModels(models: string[]): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem('ai_mobile_gemini_fallback_models', models.join(','));
    }
  } catch {
    // Ignore
  }
}

export function isGeminiConfigured(): boolean {
  if (isTauriRuntime()) {
    return backendStatusCache.configured;
  }
  return Boolean(getNodeOnlyGeminiApiKey());
}

/**
 * Returns a Gemini client backed by the Rust IPC proxy in Tauri desktop mode,
 * or Node-only @google/genai in CLI/test mode. Returns null if not configured.
 */
export function createGeminiClient(): GeminiClientLike | null {
  if (isTauriRuntime()) {
    if (!backendStatusCache.configured) {
      return null;
    }
    return {
      models: {
        async generateContent(params: GeminiGenerateContentParams): Promise<GeminiGenerateContentResult> {
          const parts = normalizeContentsToRustParts(params.contents);
          const resp = await safeTauriInvoke<{
            text: string;
            model: string;
            latencyMs?: number;
            attempts?: number;
            usageMetadata?: {
              promptTokenCount?: number;
              candidatesTokenCount?: number;
              totalTokenCount?: number;
            };
          }>('gemini_generate_content', {
            request: {
              model: params.model || getGeminiModel(),
              parts,
              systemInstruction: params.config?.systemInstruction,
              responseMimeType: params.config?.responseMimeType,
              temperature: params.config?.temperature,
              maxOutputTokens: params.config?.maxOutputTokens,
              isHealthCheck: params.config?.isHealthCheck,
            },
          });
          return {
            text: resp.text,
            latencyMs: resp.latencyMs,
            attempts: resp.attempts,
            usageMetadata: resp.usageMetadata,
          };
        },
      },
    };
  }

  const nodeKey = getNodeOnlyGeminiApiKey();
  if (!nodeKey) return null;
  const sdk = new GoogleGenAI({ apiKey: nodeKey });
  return sdk as unknown as GeminiClientLike;
}

export function maskApiKey(key?: string): string {
  if (!key || key.trim().length === 0) return 'NOT_CONFIGURED';
  const trimmed = key.trim();
  if (trimmed.length <= 8) return '********';
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

export function calculateBackoffWithJitter(attempt: number, baseMs = 1000, maxMs = 8000): number {
  const expDelay = Math.min(baseMs * Math.pow(2, Math.max(0, attempt - 1)), maxMs);
  const jitter = Math.floor(Math.random() * (expDelay * 0.35));
  return expDelay + jitter;
}

export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  errorMsg = 'Gemini request timed out'
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`REQUEST_TIMEOUT: ${errorMsg} (${timeoutMs}ms)`));
    }, timeoutMs);

    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

export const HEALTH_CHECK_IPC_TIMEOUT_MS = 45000;

/**
 * Unambiguously classifies Gemini backend/HTTP errors without false substring collisions
 * (e.g. "15000ms" never matches HTTP 500).
 */
export function classifyGeminiError(
  rawMessage: string,
  model: string
): {
  reason: GeminiHealthReason;
  category: GeminiHealthCategory;
  state: AIProviderState;
  message: string;
  suggestedModel?: string;
} {
  const msg = String(rawMessage || '');

  // 1. Timeout must be checked BEFORE generic 5xx patterns
  if (
    /\bGEMINI_TIMEOUT\b|\bREQUEST_TIMEOUT\b|timed out|deadline has elapsed/i.test(msg)
  ) {
    return {
      reason: 'REQUEST_TIMEOUT',
      category: 'NETWORK',
      state: 'DEGRADED',
      message: `REQUEST_TIMEOUT: ${msg.slice(0, 260)}`,
    };
  }

  // 2. Explicit HTTP 401 (Invalid / Unauthorized API key)
  if (
    /\bGEMINI_HTTP_401\b|\bUNAUTHENTICATED\b|\bAPI_KEY_INVALID\b|HTTP\s*401\b/i.test(msg)
  ) {
    return {
      reason: 'INVALID_API_KEY',
      category: 'AUTH',
      state: 'UNAVAILABLE',
      message: `INVALID_API_KEY (HTTP 401): The configured Gemini API key was rejected. Verify the key or clear it in Settings.`,
    };
  }

  // 3. Explicit HTTP 403 (Forbidden / Permission denied / API disabled)
  if (/\bGEMINI_HTTP_403\b|\bPERMISSION_DENIED\b|HTTP\s*403\b/i.test(msg)) {
    return {
      reason: 'FORBIDDEN',
      category: 'AUTH',
      state: 'UNAVAILABLE',
      message: `FORBIDDEN (HTTP 403): This API key lacks permission for the Gemini API endpoint or the API is not enabled on its project. (${msg.slice(0, 200)})`,
    };
  }

  // 4. Explicit HTTP 404 (Model not found / retired for this key)
  if (/\bGEMINI_HTTP_404\b|\bNOT_FOUND\b|HTTP\s*404\b/i.test(msg)) {
    const suggestedModel = extractSuggestedModelFromError(msg, model);
    const formatted = suggestedModel
      ? `Model "${model}" is not available for this API key (HTTP 404). Switch to "${suggestedModel}" or pick another available model below.`
      : `Model "${model}" is not available for this API key (HTTP 404). Refresh models below and select an accessible generateContent model.`;
    return {
      reason: 'MODEL_NOT_FOUND',
      category: 'MODEL',
      state: 'UNAVAILABLE',
      message: formatted,
      suggestedModel,
    };
  }

  // 5. Explicit HTTP 429 (Quota / Rate Limit)
  if (/\bGEMINI_HTTP_429\b|\bRESOURCE_EXHAUSTED\b|\bQUOTA\b|HTTP\s*429\b/i.test(msg)) {
    return {
      reason: 'QUOTA_EXCEEDED',
      category: 'QUOTA',
      state: 'DEGRADED',
      message: `QUOTA_EXCEEDED (HTTP 429): Rate limit or quota exceeded for "${model}". Try again later or switch to a Flash-Lite model.`,
    };
  }

  // 6. Explicit DNS / TLS / TCP Connect / Network errors
  if (
    /\bGEMINI_DNS_ERROR\b|\bGEMINI_TLS_ERROR\b|\bGEMINI_CONNECT_ERROR\b|\bGEMINI_NETWORK_ERROR\b|\bNETWORK_ERROR\b/i.test(
      msg
    )
  ) {
    return {
      reason: 'NETWORK_ERROR',
      category: 'NETWORK',
      state: 'UNAVAILABLE',
      message: `NETWORK_ERROR: ${msg.slice(0, 260)}`,
    };
  }

  // 7. Explicit HTTP 408 / 500 / 502 / 503 / 504 transient provider errors
  if (
    /\bGEMINI_HTTP_(408|500|502|503|504)\b|HTTP\s*(408|500|502|503|504)\b|\bSERVICE_UNAVAILABLE\b|\bINTERNAL\b/i.test(
      msg
    )
  ) {
    return {
      reason: 'TRANSIENT_PROVIDER_ERROR',
      category: 'TRANSIENT',
      state: 'DEGRADED',
      message: `TRANSIENT_PROVIDER_ERROR: ${msg.slice(0, 260)}`,
    };
  }

  return {
    reason: 'SDK_ERROR',
    category: 'SDK',
    state: 'UNAVAILABLE',
    message: `SDK_ERROR: ${msg.slice(0, 260)}`,
  };
}

let cachedHealthResult: GeminiHealthResult | null = null;
let lastHealthCheckTimestamp = 0;
const HEALTH_CACHE_TTL_MS = 20000;

export async function testGeminiConnection(force = false): Promise<GeminiHealthResult> {
  const now = Date.now();
  if (!force && cachedHealthResult && now - lastHealthCheckTimestamp < HEALTH_CACHE_TTL_MS) {
    return cachedHealthResult;
  }

  if (isTauriRuntime()) {
    await getBackendGeminiStatus();
  }

  const model = getGeminiModel();
  const client = createGeminiClient();

  if (!client) {
    const res: GeminiHealthResult = {
      success: false,
      state: 'NOT_CONFIGURED',
      category: 'CONFIG',
      reason: 'NOT_CONFIGURED',
      message:
        'Gemini API key is not configured. Set GEMINI_API_KEY in .env (backend-only) or configure a session key in Settings.',
      checkedAt: now,
      activeModel: model,
    };
    cachedHealthResult = res;
    lastHealthCheckTimestamp = now;
    return res;
  }

  const startMs = Date.now();
  try {
    const genResult = await withTimeout(
      client.models.generateContent({
        model,
        contents: 'Reply with OK.',
        config: {
          maxOutputTokens: 32,
          temperature: 0,
          isHealthCheck: true,
        },
      }),
      HEALTH_CHECK_IPC_TIMEOUT_MS,
      'Gemini health check timed out waiting for Rust backend'
    );

    const latencyMs = genResult.latencyMs ?? Date.now() - startMs;
    const attempts = genResult.attempts ?? 1;
    const attemptNote = attempts > 1 ? `, ${attempts} attempts` : '';
    const res: GeminiHealthResult = {
      success: true,
      state: 'CONNECTED',
      category: 'NONE',
      reason: 'CONNECTED',
      message: `Connected via secure Rust backend proxy (${model}, ${latencyMs} ms${attemptNote}).`,
      checkedAt: Date.now(),
      activeModel: model,
      latencyMs,
      attempts,
    };
    cachedHealthResult = res;
    lastHealthCheckTimestamp = Date.now();
    return res;
  } catch (err: any) {
    const rawMsg = String(err?.message || err);
    const classified = classifyGeminiError(rawMsg, model);

    const res: GeminiHealthResult = {
      success: false,
      state: classified.state,
      category: classified.category,
      reason: classified.reason,
      message: classified.message,
      checkedAt: Date.now(),
      activeModel: model,
      suggestedModel: classified.suggestedModel,
      latencyMs: Date.now() - startMs,
    };
    cachedHealthResult = res;
    lastHealthCheckTimestamp = Date.now();
    return res;
  }
}

export function getAIConfig(): AIConfig {
  return {
    provider: 'GEMINI',
    geminiModel: getGeminiModel(),
    fallbackModels: getGeminiFallbackModels(),
    maxActionBudgetPerCase: 10,
    confidenceThreshold: 0.72,
  };
}
