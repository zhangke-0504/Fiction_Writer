import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { CheckResult, ModelProfile, Protocol, ProviderGroupId } from '../shared/contracts';
import {
  defaultModelLimits,
  isProviderGroupId,
  profileProviderGroup,
  providerGroups,
  newProfileProviderId,
  parseProfileBase,
  profileProtocol,
  requiresProviderKey,
} from '../shared/model-providers';
import antigravityLogo from './assets/providers/antigravity.svg?no-inline';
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

const providerLogos: Record<ProviderGroupId, string> = {
  deepseek: deepseekLogo,
  openai: openaiLogo,
  claude: claudeLogo,
  zhipu: zhipuLogo,
  kimi: kimiLogo,
  qwen: qwenLogo,
  volcengine: volcengineLogo,
  gemini: geminiLogo,
  ollama: ollamaLogo,
  codex: openaiLogo,
  antigravity: antigravityLogo,
};

export type SettingsCategory = (typeof categories)[number]['id'];
export const defaultSettingsCategory = categories[0].id;

export function Settings({
  category,
  setCategory,
  profiles,
  onProfileSaved,
  removeProfile,
  display,
  setDisplay,
  completion,
  setCompletion,
}: {
  category: SettingsCategory;
  setCategory: (category: SettingsCategory) => void;
  profiles: ModelProfile[];
  onProfileSaved: (profile: ModelProfile) => void;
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
        className={
          category === 'models'
            ? 'settings-content model-settings-content'
            : 'settings-content scroll-region'
        }
        aria-label={shell.settingsDetails}
        tabIndex={category === 'models' ? undefined : 0}
      >
        <div className="model-settings-host" hidden={category !== 'models'}>
          <ModelSettings
            profiles={profiles}
            onProfileSaved={onProfileSaved}
            removeProfile={removeProfile}
          />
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

function ProviderMark({ id, name }: { id?: ProviderGroupId; name: string }) {
  const logo = id && providerLogos[id];
  return (
    <span className={logo ? 'profile-icon profile-icon-branded' : 'profile-icon'} aria-hidden="true">
      {logo ? <img src={logo} alt="" /> : Array.from(name)[0]?.toUpperCase()}
    </span>
  );
}

type SettingsGroup = ProviderGroupId | 'unassigned';
const firstGroup = providerGroups[0].id;

function groupOf(profile: ModelProfile): SettingsGroup {
  return profileProviderGroup(profile) ?? 'unassigned';
}

type ProfileEditor =
  { kind: 'new'; group: ProviderGroupId } | { kind: 'edit'; group: SettingsGroup; id: string };

function ModelSettings({
  profiles,
  onProfileSaved,
  removeProfile,
}: {
  profiles: ModelProfile[];
  onProfileSaved: (profile: ModelProfile) => void;
  removeProfile: (id: string) => Promise<ModelProfile[]>;
}) {
  const { actions, shell } = useLanguage();
  const [selectedGroup, setSelectedGroup] = useState<SettingsGroup>();
  const [editor, setEditor] = useState<ProfileEditor>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [listError, setListError] = useState<DisplayFeedback>();
  const list = useRef<HTMLElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const editButtons = useRef(new Map<string, HTMLButtonElement>());
  const listPositions = useRef(new Map<SettingsGroup, number>());
  const returnFocus = useRef<{ id?: string; reveal?: boolean } | undefined>(undefined);
  const hasUnassigned = profiles.some((profile) => groupOf(profile) === 'unassigned');
  const group =
    selectedGroup === 'unassigned' && !hasUnassigned
      ? firstGroup
      : (selectedGroup ?? (profiles[0] ? groupOf(profiles[0]) : firstGroup));
  const groupName = (id: SettingsGroup) =>
    id === 'unassigned' ? shell.unassignedProfiles : shell.modelProviderNames[id];
  const groups: SettingsGroup[] = providerGroups.map(({ id }) => id);
  if (hasUnassigned) groups.push('unassigned');
  const listed = profiles.filter((profile) => groupOf(profile) === group);
  const edited = editor?.kind === 'edit' ? listed.find(({ id }) => id === editor.id) : undefined;
  const editing = editor?.group === group && (editor.kind === 'new' || !!edited);
  const busy = saving || deleting;

  useLayoutEffect(() => {
    if (editing) {
      backButton.current?.focus({ preventScroll: true });
      return;
    }
    const pane = list.current;
    if (!pane) return;
    pane.scrollTop = listPositions.current.get(group) ?? 0;
    const focus = returnFocus.current;
    returnFocus.current = undefined;
    if (!focus) return;
    const target = (focus.id && editButtons.current.get(focus.id)) || newButton.current || pane;
    if (focus.reveal) target.scrollIntoView({ block: 'nearest' });
    target.focus({ preventScroll: true });
  }, [editing, group]);

  function rememberListPosition() {
    if (list.current) listPositions.current.set(group, list.current.scrollTop);
  }

  function chooseGroup(next: SettingsGroup) {
    if (busy || next === group) return;
    rememberListPosition();
    setSelectedGroup(next);
    setEditor(undefined);
    setListError(undefined);
    setSaved(false);
  }

  function openEditor(next: ProfileEditor) {
    rememberListPosition();
    setSelectedGroup(group);
    setSaved(false);
    setListError(undefined);
    setEditor(next);
  }

  function returnToList() {
    returnFocus.current = { id: edited?.id };
    setEditor(undefined);
  }

  function showSaved(profile: ModelProfile) {
    onProfileSaved(profile);
    returnFocus.current = { id: profile.id, reveal: true };
    setSaved(true);
    setEditor(undefined);
  }

  async function remove(id: string) {
    if (busy) return;
    setSelectedGroup(group);
    setDeleting(true);
    setListError(undefined);
    setSaved(false);
    try {
      const remaining = await removeProfile(id);
      if (group === 'unassigned' && !remaining.some((p) => groupOf(p) === group))
        setSelectedGroup(firstGroup);
    } catch (error) {
      setListError(errorDetails(error));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="settings-layout">
      <nav
        aria-label={shell.modelProviders}
        className="settings-provider-nav scroll-region"
        tabIndex={0}
      >
        <p className="eyebrow">{shell.modelProviders}</p>
        {groups.map((id) => (
          <button
            key={id}
            type="button"
            className="nav-item"
            aria-current={group === id || undefined}
            disabled={busy}
            onClick={() => chooseGroup(id)}
          >
            <ProviderMark id={id === 'unassigned' ? undefined : id} name={groupName(id)} />
            {groupName(id)}
          </button>
        ))}
      </nav>
      <label className="settings-provider-picker">
        {shell.modelProviders}
        <select
          value={group}
          disabled={busy}
          onChange={({ currentTarget: { value } }) => {
            if (value === 'unassigned' || isProviderGroupId(value)) chooseGroup(value);
          }}
        >
          {groups.map((id) => (
            <option key={id} value={id}>
              {groupName(id)}
            </option>
          ))}
        </select>
      </label>
      <div className="settings-body">
        <header className="settings-group-heading">
          {editing ? (
            <>
              <button ref={backButton} type="button" disabled={saving} onClick={returnToList}>
                <Icon name="back" /> {actions.backToProfiles}
              </button>
              <h1>
                {edited ? actions.editProfile(edited.name) : shell.newProviderProfile(groupName(group))}
              </h1>
            </>
          ) : (
            <>
              <h1>
                <ProviderMark id={group === 'unassigned' ? undefined : group} name={groupName(group)} />
                {groupName(group)}
              </h1>
              {group !== 'unassigned' && (
                <button
                  ref={newButton}
                  type="button"
                  className="primary settings-new-profile"
                  disabled={busy}
                  onClick={() => openEditor({ kind: 'new', group })}
                >
                  <Icon name="plus" /> {actions.newProfile}
                </button>
              )}
            </>
          )}
        </header>
        {editing ? (
          <ModelProfileForm
            key={edited?.id ?? group}
            group={group}
            groupName={groupName(group)}
            edited={edited}
            saving={saving}
            setSaving={setSaving}
            onSaved={showSaved}
          />
        ) : (
          <section
            ref={list}
            className="settings-profile-list scroll-region"
            aria-label={shell.providerProfiles}
            tabIndex={0}
          >
            <ErrorText text={listError} />
            {saved && (
              <p className="saved" role="status">
                <Icon name="check" size={15} />
                {shell.profileSaved}
              </p>
            )}
            {listed.length ? (
              <ul>
                {listed.map((profile) => (
                  <li className="settings-profile-row" key={profile.id}>
                    <div className="settings-profile-summary">
                      <ProviderMark id={profileProviderGroup(profile)} name={profile.name} />
                      <span>
                        <strong>{profile.name}</strong>
                        <small>{profile.model}</small>
                      </span>
                    </div>
                    <button
                      ref={(node) => {
                        if (node) editButtons.current.set(profile.id, node);
                        else editButtons.current.delete(profile.id);
                      }}
                      type="button"
                      className="icon-button"
                      disabled={busy}
                      aria-label={actions.editProfile(profile.name)}
                      title={actions.editProfile(profile.name)}
                      onClick={() => openEditor({ kind: 'edit', group, id: profile.id })}
                    >
                      <Icon name="edit" size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-button destructive"
                      disabled={busy}
                      aria-label={actions.deleteProfile(profile.name)}
                      title={actions.deleteProfile(profile.name)}
                      onClick={() => void remove(profile.id)}
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty-mini">{shell.noProfiles}</p>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

function ModelProfileForm({
  group,
  groupName,
  edited,
  saving,
  setSaving,
  onSaved,
}: {
  group: SettingsGroup;
  groupName: string;
  edited?: ModelProfile;
  saving: boolean;
  setSaving: (value: boolean) => void;
  onSaved: (profile: ModelProfile) => void;
}) {
  const { actions, shell, feedback } = useLanguage();
  const defaults = providerGroups.find(({ id }) => id === group);
  const [address, setAddress] = useState(
    edited?.baseUrl ?? (defaults && 'baseUrl' in defaults ? defaults.baseUrl : ''),
  );
  const [protocol, setProtocol] = useState<Protocol>(edited?.protocol ?? defaults?.protocol ?? 'chat');
  const [error, setError] = useState<string | DisplayFeedback>();
  const [result, setResult] = useState<CheckResult>();
  const [checking, setChecking] = useState(false);
  const [reveal, setReveal] = useState(false);
  const editRevision = useRef(0);
  const details = parseProfileBase(address);
  const providerId = edited
    ? (edited.providerId ?? 'custom')
    : group !== 'unassigned' && 'baseUrl' in details
      ? newProfileProviderId(group, details.baseUrl, profileProtocol(details.baseUrl, protocol))
      : 'custom';
  const custom = providerId === 'custom';
  const keyRequired = !edited && requiresProviderKey(providerId);
  const limitFields = [
    { name: 'contextWindow', label: shell.contextWindow, feedbackId: 'profileContextWindowInvalid' },
    { name: 'maxOutputTokens', label: shell.maxOutput, feedbackId: 'profileMaxOutputInvalid' },
  ] as const;
  const capabilities = edited?.capabilities;
  const busy = saving || checking;
  const issue = feedback(result?.issueFeedback, result?.issue);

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
      } else {
        const fields: Record<string, string> = {
          name: shell.profileName,
          model: shell.modelId,
          apiKey: shell.apiKey,
          baseUrl: shell.apiUrl,
        };
        setError(
          invalid.validity.typeMismatch
            ? shell.invalidApiUrl
            : shell.requiredField(fields[invalid.name]),
        );
      }
      invalid.focus();
      return;
    }
    const { contextWindow, maxOutputTokens, ...values } = Object.fromEntries(new FormData(form));
    return {
      ...values,
      id: edited?.id,
      providerGroupId: !edited && group !== 'unassigned' ? group : undefined,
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
    editRevision.current++;
    setError(undefined);
    setResult(undefined);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = formValues(event.currentTarget, 'save');
    if (!values) return;
    setSaving(true);
    setError(undefined);
    setResult(undefined);
    try {
      onSaved(await api.request<ModelProfile>('profiles.save', values));
    } catch (error) {
      setError(errorDetails(error));
    } finally {
      setSaving(false);
    }
  }

  async function check(form: HTMLFormElement | null) {
    if (!form || busy) return;
    const draft = formValues(form, 'check');
    if (!draft) return;
    const revision = editRevision.current;
    setChecking(true);
    setError(undefined);
    setResult(undefined);
    try {
      const checked = await api.request<CheckResult>('profiles.check', { draft });
      if (editRevision.current === revision) setResult(checked);
    } catch (error) {
      if (editRevision.current === revision) setError(errorDetails(error));
    } finally {
      setChecking(false);
    }
  }

  return (
    <form className="settings-profile-form" onChange={formChanged} onSubmit={submit} noValidate>
      <section
        className="settings-profile-fields scroll-region"
        aria-label={shell.profileForm}
        tabIndex={0}
      >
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
        <div className="form-grid">
          <label>
            {shell.profileName} <span className="required">*</span>
            <input
              name="name"
              required
              maxLength={100}
              defaultValue={edited?.name ?? groupName}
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
              name="baseUrl"
              type="url"
              required
              value={address}
              onChange={(event) => setAddress(event.currentTarget.value)}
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
                value={protocol}
                onChange={(event) => setProtocol(event.currentTarget.value as Protocol)}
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
                      placeholder={shell.limitDefaultPlaceholder(shell.number(defaultModelLimits[name]))}
                    />
                  </label>
                ))}
              </div>
            )}
          </details>
        </div>
      </section>
      <footer className="settings-profile-footer">
        <ErrorText text={error} />
        {result && (
          <p className={result.tools ? 'saved' : 'notice'} role="status">
            {result.connection ? shell.connected : shell.connectionFailed} ·{' '}
            {result.tools ? shell.toolsPassed : shell.toolsFailed}
            {issue ? ` · ${issue}` : ''}
          </p>
        )}
        <div className="dialog-actions">
          <button
            type="button"
            disabled={busy}
            onClick={(event) => void check(event.currentTarget.form)}
          >
            {checking ? actions.testingConnection : actions.testConnection}
          </button>
          <button className="primary" disabled={busy}>
            <Icon name="check" size={15} /> {saving ? actions.savingProfile : actions.save}
          </button>
        </div>
      </footer>
    </form>
  );
}
