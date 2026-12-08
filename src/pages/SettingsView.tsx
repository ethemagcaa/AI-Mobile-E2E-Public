import React, { useState, useEffect, useCallback } from 'react';
import {
  Settings,
  Zap,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  RefreshCw,
  Cpu,
  ShieldCheck,
  KeyRound,
  Trash2,
  Sparkles,
} from 'lucide-react';
import {
  BackendGeminiStatus,
  DEFAULT_GEMINI_MODEL,
  GeminiHealthResult,
  GeminiModelInfo,
  configureSessionGeminiKey,
  fetchAvailableGeminiModels,
  getBackendGeminiStatus,
  getCachedAvailableGeminiModels,
  getGeminiModel,
  setGeminiModelAsync,
  testGeminiConnection,
} from '../config/aiConfig';

interface SettingsViewProps {
  onBackToStudio?: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ onBackToStudio }) => {
  const [selectedModel, setSelectedModel] = useState<string>(getGeminiModel());
  const [availableModels, setAvailableModels] = useState<GeminiModelInfo[]>(
    getCachedAvailableGeminiModels()
  );
  const [recommendedModel, setRecommendedModel] = useState<string | null>(null);
  const [modelListMeta, setModelListMeta] = useState<{
    fetchedFromGoogleApi: boolean;
    httpStatus?: number;
    latencyMs?: number;
    rawModelCount?: number;
  } | null>(null);
  const [isLoadingModels, setIsLoadingModels] = useState<boolean>(false);
  const [modelLoadError, setModelLoadError] = useState<string | null>(null);

  const [backendStatus, setBackendStatus] = useState<BackendGeminiStatus | null>(null);
  const [healthStatus, setHealthStatus] = useState<GeminiHealthResult | null>(null);
  const [isTesting, setIsTesting] = useState<boolean>(false);
  const [sessionKeyInput, setSessionKeyInput] = useState<string>('');
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);
  const [keyErrorMsg, setKeyErrorMsg] = useState<string | null>(null);

  const refreshBackendStatus = useCallback(async (): Promise<BackendGeminiStatus> => {
    const status = await getBackendGeminiStatus();
    setBackendStatus(status);
    if (status.model) {
      setSelectedModel(status.model);
    }
    return status;
  }, []);

  /**
   * Loads models accessible to the active API key strictly through Rust backend.
   * When autoSelectIfUnavailable is true and the currently selected model is not
   * in the accessible list, automatically switches to the recommended Flash model.
   */
  const loadAccessibleModels = useCallback(
    async (
      force = false,
      autoSelectIfUnavailable = false
    ): Promise<{ recommended: string | null; activeModel: string; models: GeminiModelInfo[] }> => {
      setIsLoadingModels(true);
      setModelLoadError(null);
      try {
        const list = await fetchAvailableGeminiModels(force);
        setAvailableModels(list.models);
        setModelListMeta(
          list.fetchedFromGoogleApi
            ? {
                fetchedFromGoogleApi: true,
                httpStatus: list.httpStatus,
                latencyMs: list.latencyMs,
                rawModelCount: list.rawModelCount,
              }
            : null
        );
        const rec = list.recommendedModel || list.models[0]?.id || null;
        setRecommendedModel(rec);

        let effectiveModel = list.activeModel || getGeminiModel();
        const shouldAutoSelect =
          autoSelectIfUnavailable &&
          Boolean(rec) &&
          (!list.activeModelAvailable || effectiveModel === DEFAULT_GEMINI_MODEL);
        if (shouldAutoSelect && rec && rec !== effectiveModel) {
          const updated = await setGeminiModelAsync(rec);
          setBackendStatus(updated);
          setSelectedModel(updated.model);
          effectiveModel = updated.model;
          setSaveSuccessMsg(
            `Selected recommended accessible Flash model from Google API: ${updated.model}`
          );
          setTimeout(() => setSaveSuccessMsg(null), 5000);
        }
        return { recommended: rec, activeModel: effectiveModel, models: list.models };
      } catch (err: any) {
        const msg = String(err?.message || err);
        if (!msg.includes('API_KEY_MISSING') && !msg.includes('Not in Tauri')) {
          setModelLoadError(`Could not list accessible models: ${msg.slice(0, 180)}`);
        }
        return { recommended: null, activeModel: getGeminiModel(), models: [] };
      } finally {
        setIsLoadingModels(false);
      }
    },
    []
  );

  const handleTestConnection = useCallback(
    async (autoDiscoverOnMissing = false) => {
      setIsTesting(true);
      setKeyErrorMsg(null);
      try {
        const status = await refreshBackendStatus();
        if (status.configured) {
          await loadAccessibleModels(autoDiscoverOnMissing, autoDiscoverOnMissing);
        }
        const result = await testGeminiConnection(true);
        setHealthStatus(result);
        setSelectedModel(result.activeModel || getGeminiModel());
      } catch {
        setHealthStatus({
          success: false,
          state: 'UNAVAILABLE',
          category: 'SDK',
          reason: 'SDK_ERROR',
          message: 'Unexpected error while testing backend Gemini connectivity.',
          checkedAt: Date.now(),
          activeModel: selectedModel,
        });
      } finally {
        setIsTesting(false);
      }
    },
    [loadAccessibleModels, refreshBackendStatus, selectedModel]
  );

  useEffect(() => {
    void handleTestConnection(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSaveModel = async (newModel: string, runTestAfter = false) => {
    setSelectedModel(newModel);
    setKeyErrorMsg(null);
    try {
      const updated = await setGeminiModelAsync(newModel);
      setBackendStatus(updated);
      setSaveSuccessMsg(`Active model updated to ${updated.model} in Rust backend.`);
      setTimeout(() => setSaveSuccessMsg(null), 4000);
      if (runTestAfter && updated.configured) {
        setIsTesting(true);
        try {
          const result = await testGeminiConnection(true);
          setHealthStatus(result);
        } finally {
          setIsTesting(false);
        }
      }
    } catch (err: any) {
      setKeyErrorMsg(err?.message || String(err));
    }
  };

  const handleSetSessionKey = async () => {
    setKeyErrorMsg(null);
    setSaveSuccessMsg(null);
    if (!sessionKeyInput.trim()) return;
    try {
      const updated = await configureSessionGeminiKey(sessionKeyInput);
      // Immediately clear plaintext input from React DOM/memory
      setSessionKeyInput('');
      setBackendStatus(updated);
      setSaveSuccessMsg(
        'Session API key stored securely in volatile Rust backend memory. Discovering accessible models...'
      );
      await handleTestConnection(true);
    } catch (err: any) {
      setKeyErrorMsg(err?.message || String(err));
    }
  };

  const handleClearSessionKey = async () => {
    setKeyErrorMsg(null);
    setSaveSuccessMsg(null);
    setModelLoadError(null);
    try {
      const updated = await configureSessionGeminiKey('');
      setSessionKeyInput('');
      setAvailableModels([]);
      setRecommendedModel(null);
      setModelListMeta(null);
      setBackendStatus(updated);
      setSaveSuccessMsg('Session API key cleared from backend memory.');
      await handleTestConnection(false);
    } catch (err: any) {
      setKeyErrorMsg(err?.message || String(err));
    }
  };

  const suggestedReplacement =
    healthStatus?.reason === 'MODEL_NOT_FOUND'
      ? healthStatus.suggestedModel ||
        (recommendedModel && recommendedModel !== selectedModel ? recommendedModel : null) ||
        availableModels.find((m) => m.id !== selectedModel)?.id ||
        null
      : null;

  return (
    <div className="p-8 max-w-4xl mx-auto animate-fade-in select-none space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[#303c4a] pb-4">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-[#66fcf1]/10 text-[#66fcf1] border border-[#66fcf1]/30">
            <Settings size={22} />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white tracking-tight">Platform &amp; AI Settings</h1>
            <p className="text-xs text-[#8a95a5]">
              Backend-proxied Gemini AI configuration, dynamic model discovery, and connectivity status
            </p>
          </div>
        </div>

        {onBackToStudio && (
          <button
            onClick={onBackToStudio}
            className="px-4 py-2 rounded-lg bg-[#1f2833] hover:bg-[#303c4a] text-white text-xs font-medium border border-[#303c4a] transition-all"
          >
            Back to Studio
          </button>
        )}
      </div>

      {/* Main Settings Body */}
      <div className="space-y-6">
        {/* Connection Status Card */}
        <div className="p-5 rounded-xl bg-[#161a22] border border-[#303c4a] space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Zap size={16} className="text-[#66fcf1]" />
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                Gemini Backend Proxy Status
              </h3>
            </div>

            <button
              onClick={() => void handleTestConnection(false)}
              disabled={isTesting}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#66fcf1] hover:bg-[#45a29e] disabled:opacity-50 text-black text-xs font-bold transition-all cursor-pointer shadow-sm"
            >
              {isTesting ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              <span>{isTesting ? 'Testing...' : 'Test Connection'}</span>
            </button>
          </div>

          {/* Health Result Banner */}
          <div
            className={`p-4 rounded-lg border flex items-start gap-3 ${
              healthStatus?.success
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
            }`}
          >
            {healthStatus?.success ? (
              <CheckCircle2 size={18} className="text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle size={18} className="text-amber-400 shrink-0 mt-0.5" />
            )}
            <div className="space-y-2 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-xs">
                  {healthStatus?.success
                    ? 'GEMINI BACKEND PROXY CONNECTED'
                    : `STATUS: ${healthStatus?.reason || 'CHECKING'}`}
                </span>
                {healthStatus?.category && healthStatus.category !== 'NONE' && (
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-black/40 border border-current">
                    Category: {healthStatus.category}
                  </span>
                )}
              </div>
              <p className="text-xs opacity-90 leading-relaxed">
                {healthStatus?.message || 'Checking backend proxy status...'}
              </p>

              {/* Actionable 1-click switch suggestion on MODEL_NOT_FOUND */}
              {healthStatus?.reason === 'MODEL_NOT_FOUND' && (
                <div className="pt-1 flex flex-wrap items-center gap-2">
                  {suggestedReplacement ? (
                    <button
                      onClick={() => void handleSaveModel(suggestedReplacement, true)}
                      disabled={isTesting}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#66fcf1] hover:bg-[#45a29e] disabled:opacity-50 text-black text-xs font-bold transition-all cursor-pointer"
                    >
                      <Sparkles size={12} />
                      <span>Switch to {suggestedReplacement} &amp; Retest</span>
                    </button>
                  ) : (
                    <button
                      onClick={() => void loadAccessibleModels(true, true)}
                      disabled={isLoadingModels || !backendStatus?.configured}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1f2833] hover:bg-[#303c4a] text-[#66fcf1] border border-[#66fcf1]/40 text-xs font-bold transition-all cursor-pointer"
                    >
                      <RefreshCw size={12} className={isLoadingModels ? 'animate-spin' : ''} />
                      <span>Load Available Models</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Status Details */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono">
            <div className="p-3 rounded-lg bg-[#0b0c10] border border-[#303c4a]">
              <span className="text-[10px] text-[#8a95a5] block">ACTIVE MODEL</span>
              <span className="text-[#66fcf1] font-bold text-[11px] mt-0.5 block truncate">
                {selectedModel}
              </span>
            </div>

            <div className="p-3 rounded-lg bg-[#0b0c10] border border-[#303c4a]">
              <span className="text-[10px] text-[#8a95a5] block">API KEY (MASKED)</span>
              <span className="text-gray-200 font-bold text-[11px] mt-0.5 block truncate">
                {backendStatus?.configured ? backendStatus.maskedKey : 'NOT_CONFIGURED'}
              </span>
            </div>

            <div className="p-3 rounded-lg bg-[#0b0c10] border border-[#303c4a]">
              <span className="text-[10px] text-[#8a95a5] block">CREDENTIAL SOURCE</span>
              <span className="text-emerald-400 font-bold text-[11px] mt-0.5 block truncate">
                {backendStatus?.source || 'NONE'}
              </span>
            </div>
          </div>
        </div>

        {/* Volatile Session API Key Card */}
        <div className="p-5 rounded-xl bg-[#161a22] border border-[#303c4a] space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <KeyRound size={16} className="text-[#66fcf1]" />
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                Session API Key (Rust Memory Only)
              </h3>
            </div>
            {backendStatus?.configured && (
              <button
                onClick={() => void handleClearSessionKey()}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-300 border border-red-500/30 text-xs font-semibold cursor-pointer"
              >
                <Trash2 size={12} />
                <span>Clear Key</span>
              </button>
            )}
          </div>

          <p className="text-xs text-[#8a95a5] leading-relaxed">
            Configure your personal Gemini API key either via backend <code>.env</code> (<code>GEMINI_API_KEY</code>) or
            below for the active desktop session only. Keys are held strictly in volatile Rust backend memory and are{' '}
            <strong>never</strong> written to <code>localStorage</code> or embedded into frontend bundles.
          </p>

          <div className="flex gap-2">
            <input
              type="password"
              autoComplete="off"
              value={sessionKeyInput}
              onChange={(e) => setSessionKeyInput(e.target.value)}
              placeholder="Paste personal Gemini API key for current session..."
              className="flex-1 bg-[#0b0c10] border border-[#303c4a] text-white rounded-lg px-3 py-2 text-xs font-mono focus:outline-none focus:border-[#66fcf1]"
            />
            <button
              onClick={() => void handleSetSessionKey()}
              disabled={!sessionKeyInput.trim()}
              className="px-4 py-2 rounded-lg bg-[#1f2833] hover:bg-[#303c4a] disabled:opacity-40 text-[#66fcf1] border border-[#66fcf1]/40 text-xs font-bold transition-all cursor-pointer"
            >
              Apply to Session
            </button>
          </div>

          {keyErrorMsg && (
            <div className="p-2 rounded bg-red-500/10 border border-red-500/30 text-red-300 text-xs">
              {keyErrorMsg}
            </div>
          )}
        </div>

        {/* Model Configuration Card */}
        <div className="p-5 rounded-xl bg-[#161a22] border border-[#303c4a] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cpu size={16} className="text-[#66fcf1]" />
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                Model Configuration
              </h3>
              {availableModels.length > 0 && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#0b0c10] border border-[#303c4a] text-[#66fcf1]">
                  {modelListMeta?.fetchedFromGoogleApi
                    ? `Google API HTTP ${modelListMeta.httpStatus || 200} · ${availableModels.length} models (${modelListMeta.latencyMs ?? 0} ms)`
                    : `${availableModels.length} generateContent models`}
                </span>
              )}
            </div>

            <button
              onClick={() => void loadAccessibleModels(true, false)}
              disabled={isLoadingModels || !backendStatus?.configured}
              className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#1f2833] hover:bg-[#303c4a] disabled:opacity-40 text-[#66fcf1] border border-[#303c4a] text-xs font-semibold transition-all cursor-pointer"
            >
              {isLoadingModels ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <RefreshCw size={12} />
              )}
              <span>{isLoadingModels ? 'Loading Models...' : 'Refresh Models'}</span>
            </button>
          </div>

          <div className="space-y-2">
            <label className="text-xs text-[#8a95a5] block">
              {availableModels.length > 0
                ? 'Live generateContent models accessible to your API key (queried via Rust backend):'
                : 'Gemini model used for natural language test compilation and optional visual fallback:'}
            </label>
            <select
              value={selectedModel}
              onChange={(e) => void handleSaveModel(e.target.value, false)}
              disabled={isLoadingModels}
              className="w-full bg-[#0b0c10] border border-[#303c4a] text-white rounded-lg p-2.5 text-xs font-mono focus:outline-none focus:border-[#66fcf1]"
            >
              {availableModels.length > 0 ? (
                <>
                  {availableModels.map((m) => {
                    const tag = m.recommendationTag ? ` — ${m.recommendationTag}` : '';
                    const label =
                      m.displayName && m.displayName.toLowerCase() !== m.id.toLowerCase()
                        ? `${m.id} (${m.displayName})${tag}`
                        : `${m.id}${tag}`;
                    return (
                      <option key={m.id} value={m.id}>
                        {label}
                      </option>
                    );
                  })}
                  {selectedModel && !availableModels.some((m) => m.id === selectedModel) && (
                    <option value={selectedModel}>
                      {selectedModel} (Currently selected — unavailable for this key)
                    </option>
                  )}
                </>
              ) : (
                <>
                  <option value={DEFAULT_GEMINI_MODEL}>
                    {DEFAULT_GEMINI_MODEL} (Default Flash Alias — configure key to load live models)
                  </option>
                  {selectedModel && selectedModel !== DEFAULT_GEMINI_MODEL && (
                    <option value={selectedModel}>{selectedModel} (Current Selection)</option>
                  )}
                </>
              )}
            </select>

            {recommendedModel && (
              <p className="text-[11px] text-[#8a95a5]">
                Recommended economical Flash model for this key:{' '}
                <span className="text-[#66fcf1] font-mono font-semibold">{recommendedModel}</span>
              </p>
            )}
          </div>

          {modelLoadError && (
            <div className="p-2 rounded bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs">
              {modelLoadError}
            </div>
          )}

          {saveSuccessMsg && (
            <div className="p-2 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2">
              <CheckCircle2 size={13} />
              <span>{saveSuccessMsg}</span>
            </div>
          )}
        </div>

        {/* Architecture & Privacy Notice */}
        <div className="p-4 rounded-xl bg-[#0b0c10] border border-[#303c4a] text-xs text-[#8a95a5] flex items-start gap-3">
          <ShieldCheck size={18} className="text-emerald-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <span className="font-bold text-white block">Data Privacy Boundary</span>
            <p className="leading-relaxed">
              Model discovery and AI generation requests are sent exclusively from the Rust backend using your configured
              key. Only the step description text and/or active screen snapshot needed for element resolution are sent when
              AI features are invoked. Deterministic DSL runs and Deep Link suites operate locally over ADB without calling
              external AI APIs.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
