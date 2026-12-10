import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { CheckResult, ModelProfile, ProviderId } from '../shared/contracts';
import {
  defaultModelLimits,
  providerPresets,
  requiresProviderKey,
  type PresetProviderId,
} from '../shared/model-providers';
import claudeLogo from './assets/providers/claude.svg?no-inline';
import deepseekLogo from './assets/providers/deepseek.svg?no-inline';
import geminiLogo from './assets/providers/gemini.png';
import kimiLogo from './assets/providers/kimi.ico';
import ollamaLogo from './assets/providers/ollama.png?no-inline';
import openaiLogo from './assets/providers/openai.svg?no-inline';
import qwenLogo from './assets/providers/qwen.png';
import volcengineLogo from './assets/providers/volcengine.png?no-inline';
import zhipuLogo from './assets/providers/zhipu.png?no-inline';
import { languageRegistry, useLanguage } from './i18n';
import { api } from './bridge';
import { GeneralSettings } from './GeneralSettings';
import type { InterfacePreferences } from './interface-preferences';
import type { CompletionPreferences } from './completion-preferences';
import { ErrorText, Icon, errorDetails, type DisplayFeedback } from './ui';
import './settings-navigation.css';

const categories = [
  { id: 'general', icon: 'outline', label: 'general' },
  { id: 'models', icon: 'sliders', label: 'modelConfiguration' },
  { id: 'language', icon: 'language', label: 'language' },
  { id: 'theme', icon: 'moon', label: 'theme' },
  { id: 'about', icon: 'info', label: 'about' },
] as const;

const providerLogos: Record<PresetProviderId, string> = {
  deepseek: deepseekLogo,
  openai: openaiLogo,
  claude: claudeLogo,
  zhipu: zhipuLogo,
  kimi: kimiLogo,
  qwen: qwenLogo,
  volcengine: volcengineLogo,
  gemini: geminiLogo,
  ollama: ollamaLogo,
};

export type SettingsCategory = (typeof categories)[number]['id'];
export const defaultSettingsCategory = categories[0].id;

export function Settings({
  category,
  setCategory,
  profiles,
  refresh,
  removeProfile,
  display,
  setDisplay,
  completion,
  setCompletion,
}: {
  category: SettingsCategory;
  setCategory: (category: SettingsCategory) => void;
  profiles: ModelProfile[];
  refresh: () => void;
  removeProfile: (id: string) => Promise<ModelProfile[]>;
  display: InterfacePreferences;
  setDisplay: (preferences: InterfacePreferences) => void;
  completion: CompletionPreferences;
  setCompletion: (preferences: CompletionPreferences) => void;
}) {
  const { actions, shell } = useLanguage();
  const content = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    content.current?.scrollTo(0, 0);
  }, [category]);

  return (
    <div className="settings-shell">
      <nav className="settings-categories" aria-label={shell.settingsCategories}>
        {categories.map(({ id, icon, label }) => (
          <button
            key={id}
            type="button"
            aria-current={category === id ? 'page' : undefined}
            onClick={() => setCategory(id)}
          >
            <Icon name={icon} />
            {actions[label]}
          </button>
        ))}
      </nav>
      <section
        ref={content}
        className="settings-content scroll-region"
        aria-label={shell.settingsDetails}
        tabIndex={0}
      >
        <div hidden={category !== 'models'}>
          <ModelSettings profiles={profiles} refresh={refresh} removeProfile={removeProfile} />
        </div>
        {category === 'general' && (
          <GeneralSettings completion={completion} setCompletion={setCompletion} />
        )}
        {category === 'language' && (
          <div className="settings-page page-container">
            <div className="page-heading">
              <h1>{actions.language}</h1>
            </div>
            <div className="settings-options" role="group" aria-label={shell.interfaceLanguage}>
              {languageRegistry.choices.map(({ code, name }) => (
                <button
                  key={code}
                  type="button"
                  lang={code}
                  aria-pressed={display.language === code}
                  onClick={() => setDisplay({ ...display, language: code })}
                >
                  {name}
                </button>
              ))}
            </div>
          </div>
        )}
        {category === 'theme' && (
          <div className="settings-page page-container">
            <div className="page-heading">
              <h1>{actions.theme}</h1>
            </div>
            <div className="settings-options" role="group" aria-label={shell.interfaceTheme}>
              {(['light', 'dark'] as const).map((theme) => (
                <button
                  key={theme}
                  type="button"
                  aria-pressed={display.theme === theme}
                  onClick={() => setDisplay({ ...display, theme })}
                >
                  {theme === 'light' ? actions.lightTheme : actions.darkTheme}
                </button>
              ))}
            </div>
          </div>
        )}
        {category === 'about' && (
          <div className="settings-page page-container settings-about">
            <div className="page-heading">
              <h1>{actions.about}</h1>
            </div>
            {shell.aboutParagraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export const protocols = {
  chat: 'OpenAI Chat Completions',
  responses: 'OpenAI Responses',
  messages: 'Anthropic Messages',
};

function ProviderMark({ id, name }: { id?: ProviderId; name: string }) {
  const logo = id && id !== 'custom' ? providerLogos[id] : undefined;
  return (
    <span className={logo ? 'profile-icon profile-icon-branded' : 'profile-icon'} aria-hidden="true">
      {logo ? <img src={logo} alt="" /> : Array.from(name)[0]?.toUpperCase()}
    </span>
  );
}

function ModelSettings({
  profiles,
  refresh,
  removeProfile,
}: {
  profiles: ModelProfile[];
  refresh: () => void;
  removeProfile: (id: string) => Promise<ModelProfile[]>;
}) {
  const { actions, shell, feedback } = useLanguage();
  const [active, setActive] = useState<string | null>(profiles[0]?.id ?? null),
    [status, setStatus] = useState(false);
  const [error, setError] = useState<string | DisplayFeedback>(),
    [result, setResult] = useState<CheckResult>(),
    [checking, setChecking] = useState(false),
    [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<DisplayFeedback>();
  const [reveal, setReveal] = useState(false);
  const [adding, setAdding] = useState<'pick' | ProviderId>();
  const [justSaved, setJustSaved] = useState<ModelProfile>();
  const [formRevision, setFormRevision] = useState(0);
  const editRevision = useRef(0);
  const selected = justSaved ?? profiles.find((p) => p.id === active) ?? profiles[0];
  const current = adding ?? (selected ? undefined : 'pick');
  const edited = current ? undefined : selected;
  const preset = providerPresets.find((entry) => entry.id === current);
  const presetName = preset && shell.modelProviderNames[preset.id];
  const providerId = edited?.providerId ?? preset?.id ?? 'custom';
  const custom = providerId === 'custom';
  const keyRequired = !edited && requiresProviderKey(providerId);
  const limitFields = [
    { name: 'contextWindow', label: shell.contextWindow, feedbackId: 'profileContextWindowInvalid' },
    { name: 'maxOutputTokens', label: shell.maxOutput, feedbackId: 'profileMaxOutputInvalid' },
  ] as const;
  const capabilities = edited?.capabilities;
  const disabled = checking || saving || deleting;
  const issue = feedback(result?.issueFeedback, result?.issue);
  function select(id: string | null, next?: 'pick' | ProviderId) {
    setActive(id);
    setDeleteError(undefined);
    setAdding(next);
    setJustSaved(undefined);
    setStatus(false);
    setError(undefined);
    setResult(undefined);
    setReveal(false);
  }
  function formValues(form: HTMLFormElement, purpose: 'save' | 'check') {
    const invalid = Array.from(form.elements).find(
      (field): field is HTMLInputElement =>
        field instanceof HTMLInputElement &&
        !field.validity.valid &&
        (purpose === 'save' || !limitFields.some(({ name }) => name === field.name)),
    );
    if (invalid) {
      const limit = limitFields.find(({ name }) => name === invalid.name);
      if (limit) {
        const advanced = invalid.closest('details');
        if (advanced) advanced.open = true;
        setError(feedback({ id: limit.feedbackId }));
        invalid.focus();
        return;
      }
      const fields: Record<string, string> = {
        name: shell.profileName,
        model: shell.modelId,
        apiKey: shell.apiKey,
        baseUrl: shell.apiUrl,
      };
      setError(
        invalid.validity.typeMismatch ? shell.invalidApiUrl : shell.requiredField(fields[invalid.name]),
      );
      invalid.focus();
      return;
    }
    const { contextWindow, maxOutputTokens, ...values } = Object.fromEntries(new FormData(form));
    return {
      ...values,
      id: edited?.id,
      providerId,
      ...(purpose === 'save' &&
        custom && {
          manualLimits: {
            contextWindow: contextWindow ? Number(contextWindow) : undefined,
            maxOutputTokens: maxOutputTokens ? Number(maxOutputTokens) : undefined,
          },
        }),
    };
  }
  function formChanged() {
    editRevision.current += 1;
    setStatus(false);
    setError(undefined);
    setResult(undefined);
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (disabled) return;
    const values = formValues(e.currentTarget, 'save');
    if (!values) return;
    setSaving(true);
    setError(undefined);
    setStatus(false);
    setResult(undefined);
    try {
      const saved = await api.request<ModelProfile>('profiles.save', values);
      select(saved.id);
      setJustSaved(saved);
      setFormRevision((revision) => revision + 1);
      setStatus(true);
      refresh();
    } catch (e) {
      setError(errorDetails(e));
    } finally {
      setSaving(false);
    }
  }
  async function check(form: HTMLFormElement | null) {
    if (!form || disabled) return;
    const draft = formValues(form, 'check');
    if (!draft) return;
    const revision = editRevision.current;
    setChecking(true);
    setError(undefined);
    setResult(undefined);
    try {
      const checked = await api.request<CheckResult>('profiles.check', { draft });
      if (editRevision.current === revision) setResult(checked);
    } catch (e) {
      if (editRevision.current === revision) setError(errorDetails(e));
    } finally {
      setChecking(false);
    }
  }
  async function remove(id: string) {
    if (disabled) return;
    setDeleting(true);
    setDeleteError(undefined);
    try {
      const remaining = await removeProfile(id);
      if (edited?.id === id) select(remaining[0]?.id ?? null);
    } catch (e) {
      setDeleteError(errorDetails(e));
    } finally {
      setDeleting(false);
    }
  }
  return (
    <div className="settings-page page-container">
      <div className="page-heading">
        <div>
          <h1>{actions.modelConfiguration}</h1>
          <p className="muted">{shell.modelsDescription}</p>
        </div>
        <button className="primary" disabled={disabled} onClick={() => select(null, 'pick')}>
          <Icon name="plus" />
          {actions.newProfile}
        </button>
      </div>
      <ErrorText text={deleteError} />
      <div className="settings-layout surface">
        <aside aria-label={shell.providerProfiles} className="settings-nav">
          <p className="eyebrow">{shell.savedProfiles}</p>
          {profiles.map((p) => {
            const isSelected = edited?.id === p.id;
            const deleteLabel = actions.deleteProfile(p.name);
            return (
              <div className={`settings-profile-row${isSelected ? ' selected' : ''}`} key={p.id}>
                <button
                  type="button"
                  className="nav-item"
                  disabled={disabled}
                  aria-current={isSelected || undefined}
                  onClick={() => select(p.id)}
                >
                  <ProviderMark id={p.providerId} name={p.name} />
                  <span>
                    <strong>{p.name}</strong>
                    <small>{p.model}</small>
                  </span>
                </button>
                <button
                  type="button"
                  className="icon-button destructive"
                  disabled={disabled}
                  aria-label={deleteLabel}
                  title={deleteLabel}
                  onClick={() => void remove(p.id)}
                >
                  <Icon name="trash" size={15} />
                </button>
              </div>
            );
          })}
          {!profiles.length && <p className="empty-mini">{shell.noProfiles}</p>}
        </aside>
        <div className="settings-body">
          {current === 'pick' ? (
            <section aria-labelledby="provider-picker-heading">
              <h2 id="provider-picker-heading">{shell.chooseProvider}</h2>
              <button
                type="button"
                className="provider-choice"
                disabled={disabled}
                onClick={() => select(null, 'custom')}
              >
                <span className="profile-icon">
                  <Icon name="sliders" />
                </span>
                <span>
                  <strong>{actions.customProfile}</strong>
                  <small>{shell.customProfileHelp}</small>
                </span>
                <Icon name="right" />
              </button>
              <h3 className="eyebrow provider-heading">{shell.modelProviders}</h3>
              <div className="provider-list">
                {providerPresets.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    className="provider-choice"
                    disabled={disabled}
                    onClick={() => select(null, entry.id)}
                  >
                    <ProviderMark id={entry.id} name={shell.modelProviderNames[entry.id]} />
                    <span>
                      <strong>{shell.modelProviderNames[entry.id]}</strong>
                      <small>{new URL(entry.baseUrl).hostname}</small>
                    </span>
                    <Icon name="right" />
                  </button>
                ))}
              </div>
            </section>
          ) : (
            <>
              {current && (
                <button
                  type="button"
                  className="text-button provider-back"
                  disabled={disabled}
                  onClick={() => select(null, 'pick')}
                >
                  <Icon name="back" /> {actions.backToProviders}
                </button>
              )}
              <h2>
                {edited?.name ??
                  (presetName ? shell.newProviderProfile(presetName) : shell.newModelProfile)}
              </h2>
              {capabilities && (
                <div className="profile-capabilities" aria-label={shell.modelLimits}>
                  {limitFields.map(({ name, label }) => (
                    <span key={name}>
                      {label} <strong>{shell.number(capabilities[name])}</strong>
                      {custom && shell.limitValueSource(edited?.manualLimits?.[name] !== undefined)}
                    </span>
                  ))}
                  {!custom && <small>{shell.limitSources[capabilities.source]}</small>}
                </div>
              )}
              <form
                className="form-grid"
                key={`${edited?.id ?? current}:${formRevision}`}
                onChange={formChanged}
                onSubmit={submit}
                noValidate
              >
                <label>
                  {shell.profileName} <span className="required">*</span>
                  <input
                    name="name"
                    required
                    maxLength={100}
                    defaultValue={edited?.name ?? presetName}
                    placeholder={shell.profileNamePlaceholder}
                  />
                </label>
                <label>
                  {shell.modelId} <span className="required">*</span>
                  <input
                    name="model"
                    required
                    maxLength={200}
                    defaultValue={edited?.model}
                    placeholder={shell.modelIdPlaceholder}
                  />
                </label>
                <div className="wide">
                  <label>
                    {shell.apiKey} {keyRequired && <span className="required">*</span>}
                    <div className="key-field">
                      <input
                        aria-label={shell.apiKey}
                        name="apiKey"
                        type={reveal ? 'text' : 'password'}
                        required={keyRequired}
                        autoComplete="off"
                        maxLength={8192}
                        placeholder={
                          edited
                            ? shell.apiKeyKeep
                            : keyRequired
                              ? shell.apiKeyPlaceholder
                              : shell.apiKeyOptional
                        }
                      />
                      <button type="button" className="text-button" onClick={() => setReveal(!reveal)}>
                        {reveal ? actions.hide : actions.show}
                      </button>
                    </div>
                  </label>
                </div>
                <label className="wide">
                  {shell.apiUrl} <span className="required">*</span>
                  <input
                    type="url"
                    name="baseUrl"
                    required
                    defaultValue={edited?.baseUrl ?? preset?.baseUrl}
                    placeholder="https://api.example.com/v1"
                  />
                  <small>{shell.apiUrlHelp}</small>
                </label>
                <details className="wide advanced">
                  <summary>{actions.advancedOptions}</summary>
                  <label>
                    {shell.upstreamProtocol}
                    <select
                      name="protocol"
                      defaultValue={edited?.protocol ?? preset?.protocol ?? 'chat'}
                    >
                      {Object.entries({ ...protocols, genai: shell.geminiNativeProtocol }).map(
                        ([id, name]) => (
                          <option key={id} value={id}>
                            {name}
                          </option>
                        ),
                      )}
                    </select>
                  </label>
                  {custom && (
                    <div className="form-grid">
                      {limitFields.map(({ name, label }) => (
                        <label key={name}>
                          {shell.tokenLimitLabel(label)}
                          <input
                            type="number"
                            name={name}
                            min={1}
                            max={Number.MAX_SAFE_INTEGER}
                            step={1}
                            defaultValue={edited?.manualLimits?.[name]}
                            placeholder={shell.limitDefaultPlaceholder(
                              shell.number(defaultModelLimits[name]),
                            )}
                          />
                        </label>
                      ))}
                    </div>
                  )}
                </details>
                <div className="wide">
                  <ErrorText text={error} />
                  {status && (
                    <p className="saved" role="status">
                      <Icon name="check" size={15} />
                      {shell.profileSaved}
                    </p>
                  )}
                  {result && (
                    <p className={result.tools ? 'saved' : 'notice'} role="status">
                      {result.connection ? shell.connected : shell.connectionFailed} ·{' '}
                      {result.tools ? shell.toolsPassed : shell.toolsFailed}
                      {issue ? ` · ${issue}` : ''}
                    </p>
                  )}
                </div>
                <div className="wide dialog-actions">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={(e) => void check(e.currentTarget.form)}
                  >
                    {checking ? actions.testingConnection : actions.testConnection}
                  </button>
                  <button className="primary" disabled={disabled}>
                    <Icon name="check" size={15} />
                    {saving ? actions.savingProfile : actions.save}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
