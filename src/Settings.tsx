import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { CheckResult, ModelProfile, Protocol, ProviderId } from '../shared/contracts';
import wechatPayQr from './assets/about/wechat-pay.png';
import { languageRegistry, useLanguage } from './i18n';
import { api } from './bridge';
import type { InterfacePreferences } from './interface-preferences';
import { ErrorText, Icon, errorDetails, type DisplayFeedback } from './ui';
import './settings-navigation.css';

const categories = [
  { id: 'models', icon: 'sliders', label: 'modelConfiguration' },
  { id: 'language', icon: 'language', label: 'language' },
  { id: 'theme', icon: 'moon', label: 'theme' },
  { id: 'about', icon: 'info', label: 'about' },
] as const;

export type SettingsCategory = (typeof categories)[number]['id'];

export function Settings({
  category,
  setCategory,
  profiles,
  refresh,
  display,
  setDisplay,
}: {
  category: SettingsCategory;
  setCategory: (category: SettingsCategory) => void;
  profiles: ModelProfile[];
  refresh: () => void;
  display: InterfacePreferences;
  setDisplay: (preferences: InterfacePreferences) => void;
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
          <ModelSettings profiles={profiles} refresh={refresh} />
        </div>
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
            <img className="settings-about-qr" src={wechatPayQr} alt={shell.aboutPaymentQrAlt} />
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
const presets: { id: ProviderId; name: string; baseUrl: string; protocol: Protocol }[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/anthropic',
    protocol: 'messages',
  },
];
function ModelSettings({ profiles, refresh }: { profiles: ModelProfile[]; refresh: () => void }) {
  const { actions, shell, feedback } = useLanguage();
  const [active, setActive] = useState<string | null>(profiles[0]?.id ?? null),
    [status, setStatus] = useState(false);
  const [error, setError] = useState<string | DisplayFeedback>(),
    [result, setResult] = useState<CheckResult>(),
    [checking, setChecking] = useState(false),
    [saving, setSaving] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [adding, setAdding] = useState<'pick' | ProviderId>();
  const [justSaved, setJustSaved] = useState<ModelProfile>();
  const [formRevision, setFormRevision] = useState(0);
  const selected = justSaved ?? profiles.find((p) => p.id === active) ?? profiles[0];
  const current = adding ?? (selected ? undefined : 'pick');
  const edited = current ? undefined : selected;
  const preset = presets.find((entry) => entry.id === current);
  const capabilities = edited?.capabilities;
  const disabled = checking || saving;
  const issue = feedback(result?.issueFeedback, result?.issue);
  function select(id: string | null, next?: 'pick' | ProviderId) {
    setActive(id);
    setAdding(next);
    setJustSaved(undefined);
    setStatus(false);
    setError(undefined);
    setResult(undefined);
    setReveal(false);
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (disabled) return;
    const invalid = Array.from(e.currentTarget.elements).find(
      (field): field is HTMLInputElement => field instanceof HTMLInputElement && !field.validity.valid,
    );
    if (invalid) {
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
    const values = new FormData(e.currentTarget);
    setSaving(true);
    setError(undefined);
    setStatus(false);
    setResult(undefined);
    try {
      const saved = await api.request<ModelProfile>('profiles.save', {
        ...Object.fromEntries(values),
        id: edited?.id,
        providerId: edited?.providerId ?? preset?.id ?? 'custom',
      });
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
  async function check() {
    if (!edited || disabled) return;
    setChecking(true);
    setError(undefined);
    setResult(undefined);
    try {
      setResult(await api.request<CheckResult>('profiles.check', { id: edited.id }));
    } catch (e) {
      setError(errorDetails(e));
    } finally {
      setChecking(false);
    }
  }
  return (
    <div className="settings-page page-container">
      <div className="page-heading">
        <div>
          <p className="eyebrow">FICTION WRITER / {actions.settings}</p>
          <h1>{actions.modelConfiguration}</h1>
          <p className="muted">{shell.modelsDescription}</p>
        </div>
        <button className="primary" disabled={disabled} onClick={() => select(null, 'pick')}>
          <Icon name="plus" />
          {actions.newProfile}
        </button>
      </div>
      <div className="settings-layout surface">
        <aside aria-label={shell.providerProfiles} className="settings-nav">
          <p className="eyebrow">{shell.savedProfiles}</p>
          {profiles.map((p) => (
            <button
              key={p.id}
              disabled={checking || saving}
              className={`nav-item ${edited?.id === p.id ? 'selected' : ''}`}
              onClick={() => select(p.id)}
            >
              <span className="profile-icon">{Array.from(p.name)[0]?.toUpperCase()}</span>
              <span>
                <strong>{p.name}</strong>
                <small>{p.model}</small>
              </span>
            </button>
          ))}
          {!profiles.length && <p className="empty-mini">{shell.noProfiles}</p>}
        </aside>
        <div className="settings-body">
          {current === 'pick' ? (
            <section aria-labelledby="provider-picker-heading">
              <h2 id="provider-picker-heading">{shell.chooseProvider}</h2>
              <button type="button" className="provider-choice" onClick={() => select(null, 'custom')}>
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
              {presets.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className="provider-choice"
                  onClick={() => select(null, entry.id)}
                >
                  <span className="profile-icon" aria-hidden="true">
                    {entry.name[0]}
                  </span>
                  <span>
                    <strong>{entry.name}</strong>
                    <small>{new URL(entry.baseUrl).hostname}</small>
                  </span>
                  <Icon name="right" />
                </button>
              ))}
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
                  (preset ? shell.newProviderProfile(preset.name) : shell.newModelProfile)}
              </h2>
              {capabilities && (
                <div className="profile-capabilities" aria-label={shell.modelLimits}>
                  <span>
                    {shell.contextWindow} <strong>{shell.number(capabilities.contextWindow)}</strong>
                  </span>
                  <span>
                    {shell.maxOutput} <strong>{shell.number(capabilities.maxOutputTokens)}</strong>
                  </span>
                  <small>{shell.limitSources[capabilities.source]}</small>
                </div>
              )}
              <form
                className="form-grid"
                key={`${edited?.id ?? current}:${formRevision}`}
                onSubmit={submit}
                noValidate
              >
                <label>
                  {shell.profileName} <span className="required">*</span>
                  <input
                    name="name"
                    required
                    maxLength={100}
                    defaultValue={edited?.name ?? preset?.name}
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
                    {shell.apiKey} {edited ? null : <span className="required">*</span>}
                    <div className="key-field">
                      <input
                        aria-label={shell.apiKey}
                        name="apiKey"
                        type={reveal ? 'text' : 'password'}
                        required={!edited}
                        autoComplete="off"
                        maxLength={8192}
                        placeholder={edited ? shell.apiKeyKeep : shell.apiKeyPlaceholder}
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
                      {Object.entries(protocols).map(([id, name]) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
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
                  <button type="button" disabled={!edited || disabled} onClick={() => void check()}>
                    {checking ? actions.testingConnection : actions.testConnectionAndTools}
                  </button>
                  <button className="primary" disabled={disabled}>
                    <Icon name="check" size={15} />
                    {saving ? actions.savingProfile : actions.saveProfile}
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
