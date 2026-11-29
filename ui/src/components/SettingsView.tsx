import React, { useState, useEffect, useRef } from 'react';
import type { CodefyUIPluginAPI } from '../types/codefyui';
import type { Settings } from '../state/settings';
import { readinessReason, reconcileModelCatalogSettings, withReasoningEffort } from '../state/settings';
import type { Provider } from '../llm/client';
import { fetchModelCatalog, codexLogin, codexStatus, codexLogout } from '../llm/client';
import type { ModelCatalogCapabilities, ModelCatalogEntry, ReasoningEffort } from '../llm/models';
import {
  catalogEntryForModel,
  clearModelCatalogCache,
  mergeModelCatalog,
  modelCatalogCacheKey,
  readCachedModelCatalog,
  writeCachedModelCatalog,
} from '../llm/models';
import {
  beginCodexLogout,
  codexStatusGeneration,
  coordinatedCodexStatus,
  finishCodexLogout,
  invalidateCodexStatusGeneration,
  isCurrentCodexStatusGeneration,
} from '../llm/codexStatusEpoch';
import { useT } from '../i18n';

const PROVIDER_LABELS: Record<Provider, string> = {
  openai: 'OpenAI API',
  'openai-codex': 'OpenAI Codex (ChatGPT)',
  openrouter: 'OpenRouter',
  anthropic: 'Claude API',
  custom: 'Custom (OpenAI-compatible)',
};
const KEY_LABEL = {
  openai: 'settings.key.openai', anthropic: 'settings.key.anthropic', openrouter: 'settings.key.openrouter', custom: 'settings.key.custom',
} as const;
const KEY_PROVIDERS: Array<'openai' | 'openrouter' | 'anthropic' | 'custom'> = [
  'openai', 'openrouter', 'anthropic', 'custom',
];
const CODEX_POLL_INTERVAL_MS = 2000;
const CODEX_POLL_MAX_MS = 5 * 60 * 1000;
const NO_MODEL_CAPABILITIES: ModelCatalogCapabilities = {
  reasoningEffort: false,
  richModelCatalog: false,
};

export interface SettingsViewProps {
  api: CodefyUIPluginAPI;
  settings: Settings;
  codexLoggedIn: boolean;
  codexEmail: string | null;
  onCodexStatusChange: (loggedIn: boolean, email: string | null) => void;
  onChange: (s: Settings) => void;
}

function PasswordInput({ id, value, onBlur, onEdit, placeholder, 'aria-label': ariaLabel, 'aria-describedby': describedBy }: {
  id: string;
  value: string;
  onBlur: (v: string) => void;
  onEdit: (v: string) => void;
  placeholder?: string;
  'aria-label': string;
  'aria-describedby'?: string;
}) {
  const t = useT();
  const [show, setShow] = useState(false);
  const [local, setLocal] = useState(value);
  useEffect(() => { setLocal(value); }, [value]);
  return (
    <div className="gcp-key-row">
      <input
        id={id} type={show ? 'text' : 'password'} className="gcp-input" value={local}
        onChange={(e) => { setLocal(e.target.value); onEdit(e.target.value); }}
        onBlur={() => onBlur(local)} placeholder={placeholder ?? t('settings.key.placeholder')}
        onKeyDown={(event) => {
          // The shell may close on Escape without blurring the focused input.
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) onBlur(local);
        }}
        aria-label={ariaLabel} aria-describedby={describedBy} autoComplete="off" spellCheck={false}
      />
      <button type="button" className="gcp-show-btn" onClick={() => setShow((s) => !s)}
        aria-label={show ? t('settings.key.hideAria') : t('settings.key.showAria')} title={show ? t('settings.key.hide') : t('settings.key.show')}>
        {show ? t('settings.key.hide') : t('settings.key.show')}
      </button>
    </div>
  );
}

export function SettingsView({
  api, settings, codexLoggedIn, codexEmail, onCodexStatusChange, onChange,
}: SettingsViewProps) {
  const t = useT();
  const provider = settings.provider;
  const savedKey = provider === 'openai-codex' ? undefined : settings.apiKeys[provider];
  const activeApiKey = typeof savedKey === 'string' ? savedKey : undefined;
  const activeBaseUrl = provider === 'custom' && typeof settings.customBaseUrl === 'string'
    ? settings.customBaseUrl : undefined;
  const activeCatalogIdentity = modelCatalogCacheKey(
    provider,
    provider === 'openai-codex'
      ? codexEmail ?? (codexLoggedIn ? 'active-codex-session' : '')
      : activeApiKey,
    activeBaseUrl,
  );
  const [discoveredCatalog, setDiscoveredCatalog] = useState<{
    provider: Provider; identity: string; models: ModelCatalogEntry[];
  }>({ provider, identity: activeCatalogIdentity, models: [] });
  const [modelLoading, setModelLoading] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const modelRequestRef = useRef<number | null>(null);
  const modelGenerationRef = useRef(0);
  const modelAbortRef = useRef<AbortController | null>(null);
  const draftKeyRef = useRef(activeApiKey);
  const settingsRef = useRef(settings);
  const onChangeRef = useRef(onChange);
  const statusCallbackRef = useRef(onCodexStatusChange);
  const codexLoggedInRef = useRef(codexLoggedIn);
  const codexEmailRef = useRef(codexEmail);
  const previousCodexLoggedInRef = useRef(codexLoggedIn);
  // Render-time identity rejects old replies even before passive cleanup runs.
  const contextRef = useRef({ api, provider, activeApiKey, activeBaseUrl, codexLoggedIn, codexEmail });
  contextRef.current = { api, provider, activeApiKey, activeBaseUrl, codexLoggedIn, codexEmail };
  settingsRef.current = settings;
  onChangeRef.current = onChange;
  statusCallbackRef.current = onCodexStatusChange;
  codexLoggedInRef.current = codexLoggedIn;
  codexEmailRef.current = codexEmail;

  const [codexError, setCodexError] = useState<string | null>(null);
  const [codexPending, setCodexPending] = useState(false);
  const [codexSigningOut, setCodexSigningOut] = useState(false);
  const codexGenerationRef = useRef(0);
  const codexActionRef = useRef<'idle' | 'login' | 'polling' | 'logout'>('idle');
  const codexActionEpochRef = useRef<number | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const expiryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(false);

  const rawModel = settings.models[provider];
  const selectedModel = typeof rawModel === 'string' ? rawModel : '';
  const modelList = mergeModelCatalog(
    provider,
    discoveredCatalog.provider === provider && discoveredCatalog.identity === activeCatalogIdentity
      ? discoveredCatalog.models : [],
    selectedModel,
  );
  const selectedCatalogEntry = catalogEntryForModel(provider, selectedModel, modelList);
  const reasoningCapability = settings.providerCapabilities?.[provider]?.reasoningEffort === true;
  const reasoningOptions = reasoningCapability ? selectedCatalogEntry?.reasoningEfforts ?? [] : [];

  function clearCodexTimers() {
    if (pollTimerRef.current !== null) clearTimeout(pollTimerRef.current);
    if (expiryTimerRef.current !== null) clearTimeout(expiryTimerRef.current);
    pollTimerRef.current = null;
    expiryTimerRef.current = null;
  }

  function invalidateModelRequest() {
    modelGenerationRef.current++;
    modelRequestRef.current = null;
    modelAbortRef.current?.abort();
    modelAbortRef.current = null;
  }

  function resetModels() {
    invalidateModelRequest();
    const context = contextRef.current;
    setDiscoveredCatalog({ provider: context.provider, identity: activeCatalogIdentity, models: [] });
    setModelLoading(false);
    setModelError(null);
  }

  function currentCodexRequest(generation: number, epoch?: number): boolean {
    return mountedRef.current && generation === codexGenerationRef.current
      && contextRef.current.api === api && contextRef.current.provider === 'openai-codex'
      && (epoch === undefined || isCurrentCodexStatusGeneration(epoch));
  }

  function invalidateInteractiveSignIn() {
    if ((codexActionRef.current === 'login' || codexActionRef.current === 'polling')
      && codexActionEpochRef.current !== null
      && isCurrentCodexStatusGeneration(codexActionEpochRef.current)) {
      invalidateCodexStatusGeneration();
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      invalidateModelRequest();
      invalidateInteractiveSignIn();
      codexGenerationRef.current++;
      clearCodexTimers();
    };
  }, []);

  // Share status reads with the application while keeping local navigation guards.
  useEffect(() => {
    const generation = ++codexGenerationRef.current;
    clearCodexTimers();
    codexActionRef.current = 'idle';
    codexActionEpochRef.current = null;
    setCodexPending(false);
    setCodexSigningOut(false);
    setCodexError(null);
    if (provider === 'openai-codex') {
      const authContext = contextRef.current;
      void coordinatedCodexStatus(() => codexStatus(api)).then((s) => {
        if (!currentCodexRequest(generation) || s === null
          || contextRef.current.codexLoggedIn !== authContext.codexLoggedIn
          || contextRef.current.codexEmail !== authContext.codexEmail
          || (s.status !== 'logged_in' && s.status !== 'logged_out')) return;
        const loggedIn = s.status === 'logged_in';
        const email = loggedIn ? s.email ?? null : null;
        if (loggedIn !== codexLoggedInRef.current || email !== codexEmailRef.current) {
          clearModelCatalogCache('openai-codex');
          resetModels();
          publishCatalogMetadata('openai-codex', [], NO_MODEL_CAPABILITIES);
        }
        statusCallbackRef.current(loggedIn, email);
      }).catch(() => { /* A manual sign-in remains available. */ });
    }
    return () => {
      invalidateInteractiveSignIn();
      codexGenerationRef.current++;
      clearCodexTimers();
      codexActionRef.current = 'idle';
    };
  }, [api, provider]);

  useEffect(() => {
    if (previousCodexLoggedInRef.current && !codexLoggedIn) clearModelCatalogCache('openai-codex');
    previousCodexLoggedInRef.current = codexLoggedIn;
  }, [codexLoggedIn]);

  function updateSettings(patch: Partial<Settings>) {
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    onChangeRef.current(next);
  }

  function updateModel(value: string) {
    const current = settingsRef.current;
    const reasoningEfforts = { ...current.reasoningEfforts };
    const selectedEffort = reasoningEfforts[provider];
    const nextEntry = catalogEntryForModel(provider, value, modelList);
    const effortSupported = Boolean(nextEntry?.reasoningEfforts?.some((option) => option.effort === selectedEffort));
    if (selectedEffort && nextEntry?.reasoningEfforts && !effortSupported) delete reasoningEfforts[provider];
    const currentCapability = current.providerCapabilities?.[provider];
    const nextCapability = currentCapability ? {
      reasoningEffort: currentCapability.reasoningEffort,
      richModelCatalog: currentCapability.richModelCatalog,
      ...(selectedEffort && effortSupported ? { reasoningModel: value } : {}),
    } : undefined;
    updateSettings({
      models: { ...current.models, [provider]: value },
      reasoningEfforts,
      ...(nextCapability ? { providerCapabilities: { ...current.providerCapabilities, [provider]: nextCapability } } : {}),
    });
  }

  function updateReasoningEffort(value: string) {
    const next = withReasoningEffort(settingsRef.current, provider, value as ReasoningEffort | '');
    settingsRef.current = next;
    onChangeRef.current(next);
  }

  function updateKey(provKey: 'openai' | 'openrouter' | 'anthropic' | 'custom', value: string) {
    const current = settingsRef.current;
    if ((current.apiKeys[provKey] ?? '') === value) return;
    const providerCapabilities = { ...current.providerCapabilities };
    // Capability negotiation is credential-scoped, not a persistent guarantee.
    delete providerCapabilities[provKey];
    updateSettings({ apiKeys: { ...current.apiKeys, [provKey]: value }, providerCapabilities });
  }

  function publishCatalogMetadata(
    targetProvider: Provider,
    models: readonly ModelCatalogEntry[],
    capabilities: ModelCatalogCapabilities,
    source?: 'live' | 'cache' | 'stale' | 'fallback',
  ) {
    const current = settingsRef.current;
    const next = reconcileModelCatalogSettings(current, targetProvider, models, capabilities, source);
    if (next === current) return;
    settingsRef.current = next;
    onChangeRef.current(next);
  }

  async function loadModelCatalog(forceRefresh: boolean, targetProvider = provider) {
    // A ref latch prevents a double dispatch before disabled state is rendered.
    if (modelRequestRef.current !== null) return;
    const context = contextRef.current;
    const key = draftKeyRef.current;
    const baseUrl = context.activeBaseUrl;
    const authEpoch = targetProvider === 'openai-codex' ? codexStatusGeneration() : undefined;
    const identity = modelCatalogCacheKey(
      targetProvider,
      targetProvider === 'openai-codex'
        ? context.codexEmail ?? (context.codexLoggedIn ? 'active-codex-session' : '') : key,
      baseUrl,
    );
    const generation = ++modelGenerationRef.current;
    const isCurrent = () => mountedRef.current && modelGenerationRef.current === generation
      && contextRef.current.api === context.api && contextRef.current.provider === targetProvider
      && contextRef.current.activeApiKey === context.activeApiKey
      && contextRef.current.activeBaseUrl === context.activeBaseUrl
      && draftKeyRef.current === key
      && (targetProvider !== 'openai-codex' || (
        contextRef.current.codexLoggedIn === context.codexLoggedIn
        && contextRef.current.codexEmail === context.codexEmail
        && authEpoch !== undefined && isCurrentCodexStatusGeneration(authEpoch)
      ));
    const canQuery = targetProvider === 'openai-codex'
      ? context.codexLoggedIn && codexActionRef.current !== 'logout'
      : targetProvider === 'custom' ? Boolean(baseUrl?.trim()) : Boolean(key?.trim());
    if (!canQuery) {
      setModelLoading(false);
      setModelError(null);
      setDiscoveredCatalog({ provider: targetProvider, identity, models: [] });
      publishCatalogMetadata(targetProvider, [], NO_MODEL_CAPABILITIES);
      return;
    }
    if (!forceRefresh) {
      const cached = readCachedModelCatalog(identity);
      if (cached) {
        if (!isCurrent()) return;
        setDiscoveredCatalog({ provider: targetProvider, identity, models: cached.models });
        publishCatalogMetadata(targetProvider, cached.models, cached.capabilities, cached.source);
        setModelError(null);
        setModelLoading(false);
        return;
      }
    }

    const controller = new AbortController();
    modelAbortRef.current = controller;
    modelRequestRef.current = generation;
    setModelLoading(true);
    setModelError(null);
    try {
      const result = await fetchModelCatalog(api, targetProvider, key?.trim(), baseUrl?.trim(), controller.signal);
      if (!isCurrent()) return;
      writeCachedModelCatalog(identity, result);
      setDiscoveredCatalog({ provider: targetProvider, identity, models: result.models });
      publishCatalogMetadata(targetProvider, result.models, result.capabilities, result.source);
    } catch (err) {
      if (isCurrent() && !controller.signal.aborted) setModelError(String(err));
    } finally {
      // A shared auth epoch may change without a Settings render. Release only
      // this request's own latch; stale requests must not clear a newer load.
      if (mountedRef.current && modelRequestRef.current === generation) {
        modelRequestRef.current = null;
        modelAbortRef.current = null;
        setModelLoading(false);
      }
    }
  }

  useEffect(() => {
    draftKeyRef.current = activeApiKey;
    resetModels();
    if (provider === 'custom') publishCatalogMetadata(provider, [], NO_MODEL_CAPABILITIES);
    else void loadModelCatalog(false, provider);
    return () => { invalidateModelRequest(); };
    // Credential and account changes intentionally renegotiate the active provider.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, provider, activeApiKey, activeBaseUrl, codexLoggedIn, codexEmail]);

  function handleLoadModels() { void loadModelCatalog(true); }

  async function handleCodexSignIn() {
    if (codexActionRef.current !== 'idle') return;
    const generation = ++codexGenerationRef.current;
    const epoch = invalidateCodexStatusGeneration();
    codexActionEpochRef.current = epoch;
    codexActionRef.current = 'login';
    resetModels();
    setCodexPending(true);
    setCodexError(null);
    clearCodexTimers();
    // Independent deadline also fires if login/status transport never settles.
    expiryTimerRef.current = setTimeout(() => {
      if (!currentCodexRequest(generation, epoch)) return;
      invalidateCodexStatusGeneration();
      codexGenerationRef.current++;
      codexActionRef.current = 'idle';
      clearCodexTimers();
      setCodexPending(false);
      setCodexError(t('settings.codex.timeout'));
    }, CODEX_POLL_MAX_MS);

    async function poll() {
      pollTimerRef.current = null;
      if (!currentCodexRequest(generation, epoch)) return;
      try {
        const s = await coordinatedCodexStatus(() => codexStatus(api));
        if (!currentCodexRequest(generation, epoch)) return;
        if (s !== null && s.status === 'logged_in') {
          invalidateCodexStatusGeneration();
          clearCodexTimers();
          codexActionRef.current = 'idle';
          clearModelCatalogCache('openai-codex');
          resetModels();
          publishCatalogMetadata('openai-codex', [], NO_MODEL_CAPABILITIES);
          setCodexPending(false);
          statusCallbackRef.current(true, s.email ?? null);
          return;
        }
      } catch { /* Retry sequentially until the independent deadline. */ }
      if (currentCodexRequest(generation, epoch)) pollTimerRef.current = setTimeout(poll, CODEX_POLL_INTERVAL_MS);
    }

    try {
      const authUrl = await codexLogin(api);
      if (!currentCodexRequest(generation, epoch)) return;
      window.open(authUrl, '_blank');
      codexActionRef.current = 'polling';
      pollTimerRef.current = setTimeout(poll, CODEX_POLL_INTERVAL_MS);
    } catch (err) {
      if (!currentCodexRequest(generation, epoch)) return;
      invalidateCodexStatusGeneration();
      clearCodexTimers();
      codexActionRef.current = 'idle';
      setCodexPending(false);
      setCodexError(String(err));
    }
  }

  async function handleCodexSignOut() {
    if (codexActionRef.current === 'logout') return;
    const generation = ++codexGenerationRef.current;
    const epoch = beginCodexLogout();
    codexActionEpochRef.current = epoch;
    codexActionRef.current = 'logout';
    clearCodexTimers();
    resetModels();
    clearModelCatalogCache('openai-codex');
    publishCatalogMetadata('openai-codex', [], NO_MODEL_CAPABILITIES);
    setCodexPending(false);
    setCodexSigningOut(true);
    setCodexError(null);
    try {
      // Revoke readiness before navigation can unmount this view during logout.
      statusCallbackRef.current(false, null);
      await codexLogout(api);
    } catch (err) {
      if (currentCodexRequest(generation, epoch)) setCodexError(String(err));
    } finally {
      const current = currentCodexRequest(generation, epoch);
      // Complete shared logout ownership even after navigation, without
      // superseding a newer explicit login/logout action.
      finishCodexLogout(epoch);
      if (current) {
        codexActionRef.current = 'idle';
        setCodexSigningOut(false);
      }
    }
  }

  const datalistId = 'gcp-model-datalist';
  const setupReason = readinessReason(settings, codexLoggedIn);
  const modelMissing = !selectedModel.trim();
  const refreshPrerequisite = provider === 'openai-codex'
    ? codexSigningOut ? t('settings.refresh.waitSignOut')
      : codexLoggedIn ? null : t('settings.refresh.signIn')
    : provider === 'custom'
      ? activeBaseUrl?.trim() ? null : t('settings.refresh.baseUrl')
      : draftKeyRef.current?.trim() ? null : t('settings.refresh.key');
  const modelCatalogHint = refreshPrerequisite ?? (provider === 'custom'
    ? t('settings.refresh.customHint')
    : t('settings.refresh.hint'));

  return (
    <div className="gcp-settings">
      <div className="gcp-view-heading">
        <h2>{t('settings.title')}</h2>
        <p>{t('settings.intro')}</p>
      </div>

      <section className="gcp-settings-section" aria-labelledby="gcp-settings-connection">
        <h3 id="gcp-settings-connection">{t('settings.provider')}</h3>
        <div className="gcp-settings-section-body">
          <div className="gcp-field">
            <label className="gcp-label" htmlFor="gcp-provider-select">{t('settings.provider')}</label>
            <select id="gcp-provider-select" className="gcp-select" value={provider}
              onChange={(e) => { resetModels(); updateSettings({ provider: e.target.value as Provider }); }}
              aria-label={t('settings.provider.aria')}>
              {(Object.keys(PROVIDER_LABELS) as Provider[]).map((p) => <option key={p} value={p}>{p === 'custom' ? t('settings.provider.custom') : PROVIDER_LABELS[p]}</option>)}
            </select>
          </div>
          {provider === 'custom' && (
            <div className="gcp-field">
              <label className="gcp-label" htmlFor="gcp-base-url">{t('settings.baseUrl')}</label>
              <input id="gcp-base-url" className="gcp-input" type="url" value={activeBaseUrl ?? ''}
                onChange={(e) => { resetModels(); updateSettings({ customBaseUrl: e.target.value }); }}
                placeholder="http://127.0.0.1:11434/v1" aria-label={t('settings.baseUrl.aria')} spellCheck={false} />
            </div>
          )}
          {provider !== 'openai-codex' && KEY_PROVIDERS.filter((p) => p === provider).map((p) => (
            <div className="gcp-field" key={p}>
              <label className="gcp-label" htmlFor={`gcp-${p}-api-key`}>{t(KEY_LABEL[p])}</label>
              <PasswordInput id={`gcp-${p}-api-key`} value={typeof settings.apiKeys[p] === 'string' ? settings.apiKeys[p]! : ''}
                onEdit={(value) => { draftKeyRef.current = value; resetModels(); }}
                onBlur={(v) => updateKey(p, v)} placeholder={p === 'custom' ? t('settings.key.optional') : 'sk-...'}
                aria-label={t(KEY_LABEL[p])}
                aria-describedby="gcp-key-save-hint gcp-key-privacy"
              />
              <span id="gcp-key-save-hint" className="gcp-field-hint">{t('settings.key.saveHint')}</span>
            </div>
          ))}
          {provider === 'openai-codex' ? (
            <div className="gcp-field" role="group" aria-labelledby="gcp-codex-auth-label">
              <span id="gcp-codex-auth-label" className="gcp-label">{t('settings.codex.label')}</span>
              <div className="gcp-codex-section">
                <div className={`gcp-codex-status${codexLoggedIn ? ' signed-in' : codexPending ? ' pending' : ''}`}
                  role="status" aria-live="polite">
                  {codexLoggedIn ? codexEmail ? t('settings.codex.signedInAs', { email: codexEmail }) : t('settings.codex.signedIn') : codexPending
                    ? t('settings.codex.pending') : t('settings.codex.signedOut')}
                </div>
                <div className="gcp-codex-btns">
                  {!codexLoggedIn && (
                    <button type="button" className="gcp-codex-btn" onClick={handleCodexSignIn}
                      disabled={codexPending || codexSigningOut} aria-label={t('settings.codex.signInAria')}>
                      {codexPending ? t('settings.codex.waiting') : t('settings.codex.signIn')}
                    </button>
                  )}
                  {codexLoggedIn && (
                    <button type="button" className="gcp-codex-btn danger" onClick={handleCodexSignOut}
                      disabled={codexSigningOut} aria-label={t('settings.codex.signOutAria')}>
                      {codexSigningOut ? t('settings.codex.signingOut') : t('settings.codex.signOut')}
                    </button>
                  )}
                </div>
                {codexError && <span className="gcp-field-hint error" role="alert">{codexError}</span>}
              </div>
            </div>
          ) : (
            <p id="gcp-key-privacy" className="gcp-field-hint">
              {t('settings.key.privacy')}
            </p>
          )}
        </div>
      </section>

      <section className="gcp-settings-section" aria-labelledby="gcp-settings-model">
        <h3 id="gcp-settings-model">{t('settings.model')}</h3>
        <div className="gcp-settings-section-body">
          <div className="gcp-field">
            <label className="gcp-label" htmlFor="gcp-model-input">{t('settings.modelId')}</label>
            <div className="gcp-model-row">
              <input id="gcp-model-input" className="gcp-input" list={datalistId}
                value={selectedModel} onChange={(e) => updateModel(e.target.value)}
                placeholder={t('settings.modelId.placeholder')} aria-label={t('settings.modelId')}
                aria-invalid={modelMissing ? 'true' : undefined}
                aria-describedby={modelMissing ? 'gcp-settings-readiness' : undefined}
                autoComplete="off" spellCheck={false}
              />
              <datalist id={datalistId}>
                {modelList.map((m) => <option key={m.id} value={m.id} label={m.label} />)}
              </datalist>
              <button type="button" className="gcp-load-btn" onClick={handleLoadModels}
                disabled={modelLoading || refreshPrerequisite !== null}
                aria-label={t('settings.refresh.aria')} aria-describedby="gcp-model-refresh-hint" title={t('settings.refresh.title')}>
                {modelLoading ? t('settings.refresh.loading') : t('settings.refresh')}
              </button>
            </div>
            <span id="gcp-model-refresh-hint" className="gcp-field-hint">{modelCatalogHint}</span>
            {modelError && <span className="gcp-field-hint error" role="alert">{modelError}</span>}
          </div>
          {reasoningOptions.length > 0 && (
            <div className="gcp-field">
              <label className="gcp-label" htmlFor="gcp-reasoning-effort">{t('settings.effort')}</label>
              <select id="gcp-reasoning-effort" className="gcp-select"
                value={settings.reasoningEfforts?.[provider] ?? ''}
                onChange={(event) => updateReasoningEffort(event.target.value)} aria-label={t('settings.effort')}>
                <option value="">{selectedCatalogEntry?.defaultReasoningEffort
                  ? t('settings.effort.defaultIs', { effort: selectedCatalogEntry.defaultReasoningEffort }) : t('settings.effort.default')}</option>
                {reasoningOptions.map((option) => (
                  <option key={option.effort} value={option.effort} title={option.description}>{option.effort}</option>
                ))}
              </select>
            </div>
          )}
          {setupReason && <p id="gcp-settings-readiness" className="gcp-field-hint">{setupReason}</p>}
        </div>
      </section>

      <section className="gcp-settings-section" aria-labelledby="gcp-settings-behavior">
        <h3 id="gcp-settings-behavior">{t('settings.behavior')}</h3>
        <div className="gcp-settings-section-body">
          <div className="gcp-field">
            <label htmlFor="gcp-run-notifications">
              <input id="gcp-run-notifications" type="checkbox" checked={settings.notifyOnRunCompletion !== false}
                onChange={(e) => updateSettings({ notifyOnRunCompletion: e.target.checked })}
                aria-label={t('settings.notify')} />
              {t('settings.notify')}
            </label>
          </div>
          <div className="gcp-field">
            <label htmlFor="gcp-learning-mode">
              <input id="gcp-learning-mode" type="checkbox" checked={settings.learningMode === true}
                onChange={(e) => updateSettings({ learningMode: e.target.checked })}
                aria-describedby="gcp-learning-mode-hint" />
              {t('settings.learning')}
            </label>
            <p id="gcp-learning-mode-hint" className="gcp-field-hint">{t('settings.learning.hint')}</p>
          </div>
        </div>
      </section>
    </div>
  );
}
