import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type {
  CheckResult,
  SavedProfileCheckResult,
  ModelCatalog,
  ModelCatalogConnection,
  ModelEntrySettings,
  ModelCapabilities,
  ModelDirectoryRequest,
  ModelDirectoryResult,
  Protocol,
  ThinkingOptionId,
} from '../shared/contracts';
import {
  canDeclareThinking,
  effortOnly,
  harnessThinkingOptions,
  isThinkingOption,
  manualThinkingFields,
} from '../shared/thinking-capabilities';
import { fallbackCapabilities, mergeDirectoryLimits } from '../shared/model-limits';
import {
  providerForRoute,
  parseProfileBase,
  profileProtocol,
  requestModelId,
  requiresProviderKey,
} from '../shared/model-providers';
import { isVendorId, modelVendor, modelVendors, type VendorId } from '../shared/model-vendors';
import { VendorLogo } from './VendorLogo';
import { ModelDirectoryPicker } from './ModelDirectoryPicker';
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

export type SettingsCategory = (typeof categories)[number]['id'];
export const defaultSettingsCategory = categories[0].id;

export function Settings({
  category,
  setCategory,
  profiles,
  activeProfileId,
  onCatalogChanged,
  display,
  setDisplay,
  completion,
  setCompletion,
}: {
  category: SettingsCategory;
  setCategory: (category: SettingsCategory) => void;
  profiles: ModelCatalogConnection[];
  activeProfileId: string | null;
  onCatalogChanged: (catalog: ModelCatalog) => void;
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
            activeProfileId={activeProfileId}
            onCatalogChanged={onCatalogChanged}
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

const firstGroup = modelVendors[0].id;

function groupOf(profile: ModelCatalogConnection): VendorId {
  return profile.vendorId ?? 'custom';
}

type ProfileEditor = { kind: 'new'; group: VendorId } | { kind: 'edit'; group: VendorId; id: string };

function ModelSettings({
  profiles,
  activeProfileId,
  onCatalogChanged,
}: {
  profiles: ModelCatalogConnection[];
  activeProfileId: string | null;
  onCatalogChanged: (catalog: ModelCatalog) => void;
}) {
  const { actions, shell, code } = useLanguage();
  const [selectedGroup, setSelectedGroup] = useState<VendorId>();
  const [editor, setEditor] = useState<ProfileEditor>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [changing, setChanging] = useState(false);
  const [listError, setListError] = useState<DisplayFeedback>();
  const list = useRef<HTMLElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const editButtons = useRef(new Map<string, HTMLButtonElement>());
  const listPositions = useRef(new Map<VendorId, number>());
  const returnFocus = useRef<{ id?: string; reveal?: boolean } | undefined>(undefined);
  const group = selectedGroup ?? (profiles[0] ? groupOf(profiles[0]) : firstGroup);
  const groupName = (id: VendorId) => {
    const { label, labelEn } = modelVendor(id);
    return code === 'en' ? (labelEn ?? label) : label;
  };
  const listed = profiles.filter((profile) => groupOf(profile) === group);
  const edited = editor?.kind === 'edit' ? listed.find(({ id }) => id === editor.id) : undefined;
  const editing = editor?.group === group && (editor.kind === 'new' || !!edited);
  const busy = saving || changing;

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

  function chooseGroup(next: VendorId) {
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

  function showSaved(catalog: ModelCatalog) {
    onCatalogChanged(catalog);
    const profile = edited
      ? catalog.profiles.find(({ id }) => id === edited.id)
      : catalog.profiles.at(-1);
    if (profile) setSelectedGroup(groupOf(profile));
    returnFocus.current = { id: profile?.id, reveal: true };
    setSaved(true);
    setEditor(undefined);
  }

  async function changeProfile(method: 'profiles.delete' | 'profiles.activate', id: string) {
    if (busy) return;
    setSelectedGroup(group);
    setChanging(true);
    setListError(undefined);
    setSaved(false);
    try {
      const catalog = await api.request<ModelCatalog>(method, { id });
      onCatalogChanged(catalog);
    } catch (error) {
      setListError(errorDetails(error));
    } finally {
      setChanging(false);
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
        {modelVendors.map(({ id }) => (
          <button
            key={id}
            type="button"
            className="nav-item"
            aria-current={group === id || undefined}
            disabled={busy}
            onClick={() => chooseGroup(id)}
          >
            <VendorLogo id={id} />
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
            if (isVendorId(value)) chooseGroup(value);
          }}
        >
          {modelVendors.map(({ id }) => (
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
                <VendorLogo id={group} />
                {groupName(group)}
              </h1>
              <button
                ref={newButton}
                type="button"
                className="primary settings-new-profile"
                disabled={busy}
                onClick={() => openEditor({ kind: 'new', group })}
              >
                <Icon name="plus" /> {shell.newProfile}
              </button>
            </>
          )}
        </header>
        {editing ? (
          <ModelProfileForm
            key={edited?.id ?? group}
            group={group}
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
                      <VendorLogo id={group} />
                      <span>
                        <strong>{profile.name}</strong>
                        <small title={profile.models.map(({ model }) => model).join(', ')}>
                          {profile.models.map(({ model }) => model).join(', ') || shell.emptyModelList}
                        </small>
                      </span>
                    </div>
                    {profile.id === activeProfileId ? (
                      <span className="saved profile-active">
                        <Icon name="check" size={15} /> {shell.profileInUse}
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void changeProfile('profiles.activate', profile.id)}
                      >
                        {shell.activateProfile}
                      </button>
                    )}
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
                      onClick={() => void changeProfile('profiles.delete', profile.id)}
                    >
                      <Icon name="trash" size={15} />
                    </button>
                    <SavedProfileCheck profile={profile} disabled={busy} />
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

function SavedProfileCheck({
  profile,
  disabled,
}: {
  profile: ModelCatalogConnection;
  disabled: boolean;
}) {
  const { shell, feedback } = useLanguage();
  const hint = useId();
  const firstModel = profile.models[0]?.model;
  type Probe = { profile: ModelCatalogConnection } & (
    { checking: true } | { result: SavedProfileCheckResult } | { error: DisplayFeedback }
  );
  const [probe, setProbe] = useState<Probe>();
  // Refreshes replace the public snapshot, including after a credential-only edit. Evidence
  // from that previous snapshot must not be presented as a check of the new connection.
  const state = probe?.profile === profile ? probe : undefined;
  const checking = state && 'checking' in state;
  const result = state && 'result' in state ? state.result : undefined;
  const failure = state && 'error' in state ? state.error : undefined;
  const passed = result?.connection && result.tools;
  const issue = feedback(result?.issueFeedback, result?.issue);
  const needsModel = feedback({ id: 'profileCheckNeedsModel' });
  const label = shell.checkSavedProfile(profile.name);

  async function check() {
    if (!firstModel || checking || disabled) return;
    const pending = { profile, checking: true } as const;
    setProbe(pending);
    try {
      const result = await api.request<SavedProfileCheckResult>('profiles.check', {
        profileId: profile.id,
      });
      setProbe((current) => (current === pending ? { profile, result } : current));
    } catch (error) {
      setProbe((current) => (current === pending ? { profile, error: errorDetails(error) } : current));
    }
  }

  return (
    <>
      <button
        type="button"
        className="icon-button"
        disabled={disabled || checking || !firstModel}
        aria-label={label}
        title={firstModel ? label : needsModel}
        aria-describedby={!firstModel ? hint : undefined}
        onClick={() => void check()}
      >
        <Icon name="check" size={15} />
      </button>
      {!firstModel && (
        <small id={hint} className="profile-check-result muted">
          {needsModel}
        </small>
      )}
      {checking && firstModel && (
        <p className="profile-check-result muted" role="status">
          {shell.checkingFirstModel(firstModel)}
        </p>
      )}
      {result && (
        <p className={`profile-check-result ${passed ? 'saved' : 'notice'}`} role="status">
          {shell.firstModelCheck(result.model)} ·{' '}
          {passed ? shell.profileCheckPassed : shell.profileCheckFailed} ·{' '}
          {result.connection ? shell.connected : shell.connectionFailed} ·{' '}
          {result.tools ? shell.toolsPassed : shell.toolsFailed}
          {issue ? ` · ${issue}` : ''}
        </p>
      )}
      {failure && (
        <div className="profile-check-result">
          <ErrorText text={failure} />
        </div>
      )}
    </>
  );
}

type ModelDraft = {
  key: string;
  id?: string;
  model: string;
  contextWindow: string;
  maxOutputTokens: string;
  thinkingOptions?: ThinkingOptionId[];
  defaultThinkingOption?: ThinkingOptionId;
  manualThinking?: boolean;
  confirmManualThinking?: boolean;
};
const modelLimitNames = ['contextWindow', 'maxOutputTokens'] as const;
const newModel = (model = '', key: string = crypto.randomUUID()): ModelDraft => ({
  key,
  model,
  contextWindow: '',
  maxOutputTokens: '',
});
function ModelProfileForm({
  group,
  edited,
  saving,
  setSaving,
  onSaved,
}: {
  group: VendorId;
  edited?: ModelCatalogConnection;
  saving: boolean;
  setSaving: (value: boolean) => void;
  onSaved: (catalog: ModelCatalog) => void;
}) {
  const { actions, shell, harness, feedback } = useLanguage();
  const catalogId = useId();
  const [draftId] = useState(() => crypto.randomUUID());
  const defaults = modelVendor(group);
  const [address, setAddress] = useState(edited ? edited.baseUrl : (defaults.baseUrl ?? ''));
  const [replacingKey, setReplacingKey] = useState(false);
  const [protocol, setProtocol] = useState<Protocol>(edited?.protocol ?? defaults.protocol);
  const [models, setModels] = useState<ModelDraft[]>(() =>
    (edited?.models ?? []).map((model) => ({
      key: model.id,
      id: model.id,
      model: model.model,
      contextWindow: String(model.manualLimits?.contextWindow ?? ''),
      maxOutputTokens: String(model.manualLimits?.maxOutputTokens ?? ''),
      thinkingOptions: model.thinkingOptions,
      defaultThinkingOption: model.defaultThinkingOption,
      manualThinking: model.manualThinking,
    })),
  );
  const [error, setError] = useState<string | DisplayFeedback>();
  const [result, setResult] = useState<{ key: string; checked: CheckResult }>();
  const [checking, setChecking] = useState<string>();
  const [reveal, setReveal] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const [directory, setDirectory] = useState<ModelDirectoryResult>();
  const [directoryError, setDirectoryError] = useState<DisplayFeedback>();
  const [discovering, setDiscovering] = useState(false);
  const [picker, setPicker] = useState<{ row?: string }>();
  const directoryRevision = useRef(0);
  useEffect(
    () => () => {
      directoryRevision.current++;
    },
    [],
  );
  const editRevision = useRef(0);
  const details = parseProfileBase(address);
  const baseUrl = 'baseUrl' in details ? details.baseUrl : '';
  const actualProtocol = profileProtocol(baseUrl, protocol);
  const providerId = edited?.providerId ?? providerForRoute(baseUrl, actualProtocol);
  const providerGroupId = edited?.providerGroupId;
  const keyRequired = !edited && requiresProviderKey(providerId);
  const busy = saving || !!checking;
  const limitLabels = { contextWindow: shell.contextWindow, maxOutputTokens: shell.maxOutput };
  const issue = feedback(result?.checked.issueFeedback, result?.checked.issue);
  const requestId = (model: string) => requestModelId(model, actualProtocol);

  function savedModel(row: ModelDraft) {
    return !replacingKey && edited?.baseUrl === baseUrl && edited.protocol === actualProtocol
      ? edited.models.find(
          (model) => model.id === row.id && requestId(model.model) === requestId(row.model),
        )
      : undefined;
  }
  function availableOptions(row: ModelDraft) {
    const saved = savedModel(row);
    return saved && !!saved.manualThinking === !!row.manualThinking
      ? saved.availableThinking
      : harnessThinkingOptions(target(row));
  }

  function baseLimits(model: string, saved?: ModelCapabilities) {
    const base = saved ?? fallbackCapabilities(target({ model }));
    return mergeDirectoryLimits(
      base,
      directory?.models.find((entry) => entry.model === requestId(model)),
    );
  }

  function target(row: Pick<ModelDraft, 'model' | 'manualThinking'>) {
    return {
      id: edited?.id ?? '',
      name: edited?.name ?? '',
      model: row.model.trim(),
      baseUrl,
      protocol: actualProtocol,
      providerId,
      providerGroupId,
      manualThinking: row.manualThinking,
    };
  }

  function invalidateDirectory(route = false) {
    directoryRevision.current++;
    setDiscovering(false);
    setDirectory(undefined);
    setDirectoryError(undefined);
    if (route)
      setModels((rows) =>
        rows.map((row) => ({
          ...row,
          ...(row.manualThinking && {
            manualThinking: false,
            confirmManualThinking: false,
            thinkingOptions: undefined,
            defaultThinkingOption: undefined,
          }),
        })),
      );
  }

  async function discover() {
    const form = formRef.current;
    if (!form) return;
    const revision = ++directoryRevision.current;
    setDiscovering(true);
    setDirectoryError(undefined);
    const draft: ModelDirectoryRequest = {
      id: edited?.id,
      baseUrl: address,
      vendorId: group,
      protocol,
      draftId,
      apiKey: String(new FormData(form).get('apiKey') ?? ''),
    };
    try {
      const result = await api.request<ModelDirectoryResult>('profiles.discover', draft);
      if (revision !== directoryRevision.current) return;
      if (!result.issue) setDirectory(result);
      else setDirectory((old) => ({ ...result, ...(old && { models: old.models, token: old.token }) }));
    } catch (error) {
      if (revision === directoryRevision.current) setDirectoryError(errorDetails(error));
    } finally {
      if (revision === directoryRevision.current) setDiscovering(false);
    }
  }

  function openDirectory(row?: string) {
    setPicker({ row });
    if (!directory?.models.length && !discovering) void discover();
  }

  function changeRequest(key: string, value: string) {
    setModels((rows) =>
      rows.map((row) =>
        row.key !== key
          ? row
          : requestId(row.model) === requestId(value)
            ? { ...row, model: value }
            : newModel(value, row.key),
      ),
    );
    formChanged();
  }

  function chooseDirectory(ids: string[]) {
    if (picker?.row) changeRequest(picker.row, ids[0]);
    else {
      setModels((rows) => [
        ...rows,
        ...ids
          .filter((id) => !rows.some(({ model }) => requestId(model) === id))
          .map((id) => newModel(id)),
      ]);
      formChanged();
    }
    setPicker(undefined);
  }

  function formValues(form: HTMLFormElement, row?: ModelDraft) {
    const invalid = Array.from(form.elements).find(
      (field): field is HTMLInputElement =>
        field instanceof HTMLInputElement &&
        (!row || !field.dataset.row || (field.dataset.row === row.key && field.name === 'model')) &&
        (!field.validity.valid || (field.required && !field.value.trim())),
    );
    if (invalid) {
      const fields: Record<string, string> = {
        name: shell.profileName,
        model: shell.modelId,
        apiKey: shell.apiKey,
        baseUrl: shell.apiUrl,
      };
      setError(
        invalid.name === 'contextWindow'
          ? feedback({ id: 'profileContextWindowInvalid' })
          : invalid.name === 'maxOutputTokens'
            ? feedback({ id: 'profileMaxOutputInvalid' })
            : invalid.validity.typeMismatch
              ? shell.invalidApiUrl
              : shell.requiredField(fields[invalid.name]),
      );
      invalid.focus();
      return;
    }
    const data = new FormData(form);
    return {
      name: data.get('name'),
      apiKey: data.get('apiKey'),
      baseUrl: address,
      protocol,
      id: edited?.id,
      vendorId: group,
    };
  }

  function formChanged() {
    editRevision.current++;
    setError(undefined);
    setResult(undefined);
  }

  function update(key: string, patch: Partial<ModelDraft>) {
    setModels((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
    formChanged();
  }

  function focusField(form: HTMLFormElement, key: string, field: string) {
    Array.from(form.elements)
      .find(
        (input): input is HTMLInputElement =>
          input instanceof HTMLInputElement && input.dataset.row === key && input.name === field,
      )
      ?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const values = formValues(form);
    if (!values) return;
    const names = new Set<string>();
    const entries: ModelEntrySettings[] = [];
    for (const row of models) {
      const model = row.model.trim();
      const id = requestId(model);
      if (!id) {
        setError(shell.requiredField(shell.modelId));
        focusField(form, row.key, 'model');
        return;
      }
      if (names.has(id)) {
        setError(feedback({ id: 'profileDuplicateModel' }));
        focusField(form, row.key, 'model');
        return;
      }
      names.add(id);
      const manualLimits = {
        contextWindow: row.contextWindow ? Number(row.contextWindow) : undefined,
        maxOutputTokens: row.maxOutputTokens ? Number(row.maxOutputTokens) : undefined,
      };
      const { contextWindow: context, maxOutputTokens: output } = manualLimits;
      if (context !== undefined && output !== undefined && output > context) {
        setError(feedback({ id: 'profileOutputExceedsContext' }));
        focusField(form, row.key, row.maxOutputTokens ? 'maxOutputTokens' : 'contextWindow');
        return;
      }
      entries.push({
        id: row.id,
        model,
        manualLimits,
        thinkingOptions:
          row.thinkingOptions === undefined
            ? undefined
            : availableOptions(row).options.filter(
                (option) => effortOnly(option) && row.thinkingOptions!.includes(option),
              ),
        defaultThinkingOption: row.defaultThinkingOption,
        manualThinking: row.manualThinking,
        confirmManualThinking: row.confirmManualThinking,
      });
    }
    setSaving(true);
    setError(undefined);
    setResult(undefined);
    try {
      onSaved(
        await api.request<ModelCatalog>('profiles.save', {
          ...values,
          draftId,
          models: entries,
          directoryToken: directory?.token,
        }),
      );
    } catch (error) {
      setError(errorDetails(error));
    } finally {
      setSaving(false);
    }
  }

  async function check(form: HTMLFormElement | null, row: ModelDraft) {
    if (!form || busy) return;
    const draft = formValues(form, row);
    if (!draft) return;
    const revision = editRevision.current;
    setChecking(row.key);
    setError(undefined);
    setResult(undefined);
    try {
      const checked = await api.request<CheckResult>('profiles.check', {
        draft: { ...draft, model: row.model },
      });
      if (editRevision.current === revision) setResult({ key: row.key, checked });
    } catch (error) {
      if (editRevision.current === revision) setError(errorDetails(error));
    } finally {
      setChecking(undefined);
    }
  }

  return (
    <form
      ref={formRef}
      className="settings-profile-form"
      onChange={formChanged}
      onSubmit={submit}
      noValidate
    >
      <section
        className="settings-profile-fields scroll-region"
        aria-label={shell.profileForm}
        tabIndex={0}
      >
        <div className="form-grid">
          <label className="wide">
            {shell.profileName} <span className="required">*</span>
            <input
              name="name"
              required
              maxLength={100}
              defaultValue={edited?.name ?? ''}
              placeholder={shell.profileNamePlaceholder}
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
                  onChange={(event) => {
                    setReplacingKey(!!event.currentTarget.value.trim());
                    invalidateDirectory();
                  }}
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
              onChange={(event) => {
                setAddress(event.currentTarget.value);
                invalidateDirectory(true);
              }}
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
                onChange={(event) => {
                  setProtocol(event.currentTarget.value as Protocol);
                  invalidateDirectory(true);
                }}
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
          </details>
        </div>
        <section className="model-catalog" aria-label={shell.modelList}>
          <header>
            <h2>{shell.modelList}</h2>
            <div className="model-catalog-actions">
              <button type="button" disabled={busy} onClick={() => openDirectory()}>
                <Icon name="search" size={15} /> {shell.chooseModels}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setModels((rows) => [...rows, newModel()]);
                  formChanged();
                }}
              >
                <Icon name="plus" size={15} /> {shell.addModel}
              </button>
            </div>
          </header>
          {!models.length && <p className="muted">{shell.emptyModelList}</p>}
          {models.map((row, index) => {
            const saved = savedModel(row);
            const limits = baseLimits(row.model.trim(), saved?.baseLimits);
            const available = availableOptions(row);
            const options = available.options.filter(effortOnly);
            const selected = options.filter((option) => row.thinkingOptions?.includes(option) ?? true);
            const preferred = row.defaultThinkingOption;
            const canDeclare = row.model.trim() && canDeclareThinking(target(row));
            const thinkingId = `${catalogId}-${row.key}`;
            return (
              <div
                className="model-catalog-row"
                key={row.key}
                role="group"
                aria-label={row.model || shell.modelRow(index + 1)}
              >
                <div className="model-row-grid">
                  <div className="model-row-request">
                    <label htmlFor={`${thinkingId}-request`}>{shell.modelId}</label>
                    <div>
                      <input
                        id={`${thinkingId}-request`}
                        name="model"
                        data-row={row.key}
                        required
                        maxLength={200}
                        value={row.model}
                        onChange={(event) => changeRequest(row.key, event.currentTarget.value)}
                        placeholder={shell.modelIdPlaceholder}
                      />
                      <button
                        type="button"
                        className="icon-button"
                        title={shell.replaceModel}
                        aria-label={shell.replaceModel}
                        disabled={busy}
                        onClick={() => openDirectory(row.key)}
                      >
                        <Icon name="down" size={15} />
                      </button>
                    </div>
                  </div>
                  {modelLimitNames.map((name) => (
                    <label key={name}>
                      <span>{limitLabels[name]}</span>
                      <input
                        type="number"
                        aria-label={shell.tokenLimitLabel(limitLabels[name])}
                        name={name}
                        data-row={row.key}
                        min={1}
                        max={Number.MAX_SAFE_INTEGER}
                        step={1}
                        value={row[name]}
                        onChange={(event) => update(row.key, { [name]: event.currentTarget.value })}
                        placeholder={shell.number(limits[name])}
                        title={shell.limitDefaultPlaceholder(shell.number(limits[name]))}
                      />
                      <small
                        title={
                          shell.limitSources[
                            row[name] ? 'manual' : (limits.limitSources?.[name] ?? limits.source)
                          ]
                        }
                      >
                        {
                          shell.limitSources[
                            row[name] ? 'manual' : (limits.limitSources?.[name] ?? limits.source)
                          ]
                        }
                      </small>
                    </label>
                  ))}
                  <div>
                    <span>{harness.thinkingLevel}</span>
                    <button
                      type="button"
                      className="model-thinking-trigger"
                      popoverTarget={thinkingId}
                      aria-label={harness.thinkingLevel}
                      disabled={busy || (!options.length && !canDeclare)}
                    >
                      <span title={selected.map((option) => harness.thinkingOptions[option]).join(', ')}>
                        {selected.length
                          ? selected.map((option) => harness.thinkingOptions[option]).join(', ')
                          : shell.automaticThinking}
                      </span>
                      <Icon name="down" size={15} />
                    </button>
                    <div
                      id={thinkingId}
                      popover="auto"
                      className="model-thinking-select"
                      role="group"
                      aria-label={harness.thinkingLevel}
                    >
                      {canDeclare && (
                        <label className="model-thinking-choice">
                          <input
                            type="checkbox"
                            checked={!!row.manualThinking}
                            onChange={(event) =>
                              update(row.key, {
                                manualThinking: event.currentTarget.checked,
                                confirmManualThinking: event.currentTarget.checked,
                                thinkingOptions: undefined,
                                defaultThinkingOption: undefined,
                              })
                            }
                          />
                          {shell.manualThinking(manualThinkingFields[actualProtocol])}
                        </label>
                      )}
                      {options.length > 0 && (
                        <>
                          <small>
                            {available.source === 'manual'
                              ? shell.manualThinkingSource
                              : shell.knownThinkingSource}
                          </small>
                          {options.map((option) => (
                            <label className="model-thinking-choice" key={option}>
                              <input
                                type="checkbox"
                                checked={selected.includes(option)}
                                onChange={(event) =>
                                  update(row.key, {
                                    thinkingOptions: event.currentTarget.checked
                                      ? [...selected, option]
                                      : selected.filter((id) => id !== option),
                                    defaultThinkingOption:
                                      !event.currentTarget.checked && preferred === option
                                        ? undefined
                                        : preferred,
                                  })
                                }
                              />
                              {harness.thinkingOptions[option]}
                            </label>
                          ))}
                          <label>
                            {shell.preferredThinking}
                            <select
                              value={preferred ?? ''}
                              disabled={!selected.length}
                              onChange={(event) => {
                                const value = event.currentTarget.value;
                                update(row.key, {
                                  defaultThinkingOption: isThinkingOption(value) ? value : undefined,
                                });
                              }}
                            >
                              <option value="">{shell.automaticThinking}</option>
                              {selected.map((option) => (
                                <option key={option} value={option}>
                                  {harness.thinkingOptions[option]}
                                </option>
                              ))}
                            </select>
                          </label>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="model-row-actions">
                    <button
                      type="button"
                      className="icon-button"
                      disabled={busy}
                      title={checking === row.key ? actions.testingConnection : actions.testConnection}
                      aria-label={
                        checking === row.key ? actions.testingConnection : actions.testConnection
                      }
                      onClick={(event) => void check(event.currentTarget.form, row)}
                    >
                      <Icon name="check" size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      disabled={busy}
                      title={shell.removeModel}
                      aria-label={shell.removeModel}
                      onClick={() => {
                        setModels((rows) => rows.filter(({ key }) => key !== row.key));
                        formChanged();
                      }}
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  </div>
                </div>
                {result?.key === row.key && (
                  <p className={result.checked.tools ? 'saved' : 'notice'} role="status">
                    {result.checked.connection ? shell.connected : shell.connectionFailed} ·{' '}
                    {result.checked.tools ? shell.toolsPassed : shell.toolsFailed}
                    {issue ? ` · ${issue}` : ''}
                  </p>
                )}
              </div>
            );
          })}
        </section>
      </section>
      <footer className="settings-profile-footer">
        <ErrorText text={error} />
        <div className="dialog-actions">
          <button className="primary" disabled={busy}>
            <Icon name="check" size={15} /> {saving ? actions.savingProfile : actions.save}
          </button>
        </div>
      </footer>
      {picker && (
        <ModelDirectoryPicker
          result={directory}
          error={directoryError}
          busy={discovering}
          single={!!picker.row}
          configured={
            new Set(models.filter(({ key }) => key !== picker.row).map(({ model }) => requestId(model)))
          }
          thinking={(entry) =>
            availableOptions(
              models.find((row) => requestId(row.model) === entry.model) ??
                newModel(entry.model, entry.model),
            )
          }
          baseLimits={(entry) => {
            const row = models.find(({ model }) => requestId(model) === entry.model);
            return baseLimits(entry.model, row && savedModel(row)?.baseLimits);
          }}
          refresh={() => void discover()}
          close={() => setPicker(undefined)}
          apply={chooseDirectory}
        />
      )}
    </form>
  );
}
