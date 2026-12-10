import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from 'react';
import { api, revealAttachment } from './bridge';
import { EditReviewPanel } from './EditReviewPanel';
import { HarnessMarkdown } from './HarnessMarkdown';
import { useLanguage } from './i18n';
import { formatMessages } from './i18n/format';
import type { HarnessMessages } from './i18n/harness';
import {
  forgetSessionModelProfile,
  readModelPreferences,
  rememberSessionModel,
  subscribeModelPreferences,
} from './session-model-preferences';
import { ErrorText, Icon, errorDetails, norm, type DisplayFeedback } from './ui';
import type { EditReviewPanelController } from './use-edit-review';
import { isThinkingOption, modelDefaultThinking } from '../shared/thinking-capabilities';
import { sameModel } from '../shared/model-reference';
import type { ActiveChapter } from './Workspace';
import type { EditReviewScope } from '../shared/edit-review';
import type {
  ChatLine,
  ModelCatalogConnection,
  ModelReference,
  ThinkingOptionId,
  RunInfo,
  RuntimeView,
  Session,
  StartRun,
} from '../shared/contracts';
const basename = (path: string) => path.split(/[\\/]/).at(-1) || path;

function sessionTitle(session: Session, messages: ChatLine[] | undefined, newSessionTitle: string) {
  // Book session creation stores this default until the first author message supplies a title.
  return session.bookId &&
    session.label === '新会话' &&
    !messages?.some((line) => line.role === 'user' && line.text.trim())
    ? newSessionTitle
    : session.label;
}

function runStatusLabel(run: RunInfo, messages: HarnessMessages) {
  if (run.status === 'completed' && run.taskOutcome) return messages.taskOutcomes[run.taskOutcome];
  return messages.runStatuses[run.status];
}

function runStatusText(run: RunInfo, { harness, code, feedback }: ReturnType<typeof useLanguage>) {
  let text = runStatusLabel(run, harness);
  const applied = run.thinkingOption;
  if (applied === 'default' || (!applied && run.effort === 'default'))
    text += ` · ${harness.defaultEffort}`;
  else if (applied) text += ` · ${harness.thinkingOptions[applied]}`;
  const error = feedback(run.errorFeedback, run.error);
  if (error) text = harness.runError(text, error);
  const progress = run.progress;
  if (progress?.step === 'storyConsistency')
    text += ` · ${harness.consistencyProgress(progress.done, progress.total)}`;
  if (progress?.step === 'chapterHumanization')
    text += ` · ${harness.humanizationProgress(progress.done, progress.total)}`;
  if (run.status === 'running') return text;

  const { whole, local } = run.progress ?? {};
  const wholeMessage = feedback(whole?.messageFeedback, whole?.message);
  const remaining = local?.remaining?.map(({ operation, id, part }) =>
    [operation, id, part].filter(Boolean).join('/'),
  );
  if (local?.omitted) remaining?.push(harness.omittedItems(local.omitted, formatMessages(code)));

  return [
    text,
    run.status === 'failed' &&
      run.taskOutcome &&
      harness.delivery(harness.taskOutcomes[run.taskOutcome]),
    whole?.complete && harness.entireBookComplete,
    wholeMessage &&
      !whole?.complete &&
      !error?.includes(wholeMessage) &&
      !(whole?.message && run.error?.includes(whole.message)) &&
      wholeMessage,
    whole && local?.remaining?.length === 0 && local.omitted === 0 && harness.localWorkComplete,
    remaining?.length && harness.checkOrSubmit(remaining),
  ]
    .filter(Boolean)
    .join(' · ');
}

function ChatMessage({
  line,
  toolText,
  sessionId,
}: {
  line: ChatLine;
  toolText?: string;
  sessionId?: string;
}) {
  const { actions, harness } = useLanguage();
  const [attachmentError, setAttachmentError] = useState<DisplayFeedback>();
  const reveal = async (attachmentId: string) => {
    if (!sessionId) return;
    setAttachmentError(undefined);
    try {
      await revealAttachment({ sessionId, attachmentId });
    } catch (error) {
      setAttachmentError(errorDetails(error));
    }
  };
  return (
    <article className={`chat-line ${line.role}`}>
      <strong>{harness.roles[line.role]}</strong>
      {line.role === 'user' && !!line.attachments?.length && (
        <div className="attachment-list chat-attachments">
          {line.attachments.map(({ id, name }) => (
            <button
              key={id}
              type="button"
              className="attachment chat-attachment"
              aria-label={actions.revealAttachment(name)}
              title={actions.revealAttachment(name)}
              onClick={() => void reveal(id)}
            >
              <Icon name="attach" size={13} />
              {name}
            </button>
          ))}
        </div>
      )}
      {attachmentError && <ErrorText text={attachmentError} />}
      {line.role === 'assistant' ? (
        <HarnessMarkdown text={line.text} />
      ) : (
        <p className="chat-body">{toolText ?? line.text}</p>
      )}
    </article>
  );
}

function readToolEvent(text: string) {
  const start = /^运行 ([A-Za-z0-9_-]{1,128})$/u.exec(text);
  if (start?.[0] === text) return { kind: 'start' as const, name: start[1] };
  const end = /^([A-Za-z0-9_-]{1,128}) · (已完成|未完成)$/u.exec(text);
  if (end?.[0] === text) return { kind: 'end' as const, name: end[1], successful: end[2] === '已完成' };
}

function ToolActivity({ lines }: { lines: ChatLine[] }) {
  const { actions, code, harness } = useLanguage();
  const format = formatMessages(code);
  const activity = lines.map((line) => ({ line, event: readToolEvent(line.text) }));
  const pending = new Map<string, number>();
  let calls = 0;
  let unsuccessful = 0;
  let other = 0;
  for (const { event } of activity) {
    if (!event) {
      other++;
      continue;
    }
    const { name } = event;
    const count = pending.get(name) ?? 0;
    if (event.kind === 'start') {
      pending.set(name, count + 1);
      calls++;
      continue;
    }
    if (count) pending.set(name, count - 1);
    else calls++;
    if (!event.successful) unsuccessful++;
  }
  const unresolved = [...pending.values()].reduce((sum, count) => sum + count, 0);

  return (
    <details className="tool-activity">
      <summary>
        <strong>{actions.toolActivity}</strong>
        {calls > 0 && ` · ${harness.toolCalls(calls, format)}`}
        {other > 0 && ` · ${harness.otherToolRows(other, format)}`}
        {unsuccessful > 0 && (
          <span className="tool-activity-warning">
            {' '}
            · {harness.unsuccessfulTools(unsuccessful, format)}
          </span>
        )}
        {unresolved > 0 && ` · ${harness.unresolvedTools(unresolved, format)}`}
      </summary>
      <div className="tool-activity-details">
        {activity.map(({ line, event }, i) => {
          const toolText =
            event?.kind === 'start'
              ? harness.toolStarted(event.name)
              : event && harness.toolFinished(event.name, event.successful);
          return <ChatMessage key={i} line={line} toolText={toolText} />;
        })}
      </div>
    </details>
  );
}

function ChatTranscript({ messages, sessionId }: { messages: ChatLine[]; sessionId: string }) {
  const entries: ReactNode[] = [];
  let i = 0;
  while (i < messages.length) {
    const start = i;
    const line = messages[i++];
    if (line.role === 'tool') {
      while (messages[i]?.role === 'tool') i++;
      entries.push(<ToolActivity key={start} lines={messages.slice(start, i)} />);
    } else {
      entries.push(<ChatMessage key={start} line={line} sessionId={sessionId} />);
    }
  }
  return entries;
}

function DiagnosticId({ id }: { id?: string }) {
  const { actions, harness } = useLanguage();
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [id]);
  if (!id) return null;
  return (
    <p className="muted diagnostic-id">
      <code aria-label={harness.diagnosticsId}>{id}</code>
      <button
        type="button"
        className="text-button"
        onClick={() => {
          void navigator.clipboard.writeText(id).then(
            () => setCopied(true),
            () => setCopied(false),
          );
        }}
      >
        {copied ? actions.copied : actions.copyDiagnosticId}
      </button>
    </p>
  );
}
type Conversation = 'new' | { id: string; pending?: Session };

export function Harness({
  open,
  width,
  close,
  view,
  ready,
  bookId,
  chapter,
  activeConnection,
  catalogReady,
  catalogError,
  settings,
  backendError,
  editReview,
  onReviewSession,
  onCompletionSession,
}: {
  open: boolean;
  width: number;
  close: () => void;
  view: RuntimeView;
  ready: boolean;
  bookId: string;
  chapter?: ActiveChapter;
  activeConnection?: ModelCatalogConnection;
  catalogReady: boolean;
  catalogError?: DisplayFeedback;
  settings: () => void;
  backendError?: DisplayFeedback;
  editReview?: EditReviewPanelController;
  onReviewSession?: (scope: EditReviewScope | undefined) => void;
  onCompletionSession?: (
    bookId: string,
    sessionId: string,
    model: ModelReference,
    explicit: boolean,
  ) => void;
}) {
  const language = useLanguage();
  const { actions, harness } = language;
  const [conversation, setConversation] = useState<Conversation>(),
    [historyOpen, setHistoryOpen] = useState(false),
    [query, setQuery] = useState('');
  const [prompt, setPrompt] = useState(''),
    [thinkingChoice, setThinkingChoice] = useState<{
      model: ModelReference;
      option: ThinkingOptionId;
    }>();
  const [attachments, setAttachments] = useState<string[]>([]),
    [error, setError] = useState<DisplayFeedback>(),
    [busy, setBusy] = useState(false);
  const [warnNoModel, setWarnNoModel] = useState(false);
  const failure = error ?? backendError;
  const feed = useRef<HTMLDivElement>(null),
    sticky = useRef(true);
  const submitting = useRef(false);
  const creatingSession = useRef<{ model: ModelReference; explicit: boolean } | null>(null);
  const composing = useRef(false);
  const composerHint = useId();
  const sessions = view.sessions.filter((s) => s.session.bookId === bookId);
  const selection = typeof conversation === 'object' ? conversation : undefined;
  const current = sessions.find((s) => s.session.id === selection?.id);
  const session = current?.session ?? selection?.pending;
  const title = session
    ? sessionTitle(session, current?.messages, harness.newSessionTitle)
    : harness.newSessionTitle;
  const showList = historyOpen || (!session && conversation !== 'new' && sessions.length > 0);
  const search = norm(query);
  const rows = sessions
    .sort((a, b) => b.session.updated.localeCompare(a.session.updated))
    .map(({ session, run, messages }) => ({
      session,
      run,
      title: sessionTitle(session, messages, harness.newSessionTitle),
    }))
    .filter((row) => norm(row.title).includes(search));
  const preferences = useSyncExternalStore(subscribeModelPreferences, () =>
    readModelPreferences(bookId),
  );
  const profileId = activeConnection?.id;
  const modelRows = activeConnection?.models ?? [];
  const pick = session && profileId ? preferences.sessions[session.id]?.[profileId] : undefined;
  const recent = profileId ? preferences.recent[profileId] : undefined;
  const modelRow =
    modelRows.find(({ id }) => id === pick?.model?.modelEntryId) ??
    modelRows.find(({ id }) => id === recent?.modelEntryId) ??
    modelRows[0];
  const model = profileId && modelRow ? { profileId, modelEntryId: modelRow.id } : undefined;
  const thinking = modelRow?.thinking ?? modelDefaultThinking;
  const selectedThinkingOption =
    thinkingChoice &&
    sameModel(thinkingChoice.model, model) &&
    thinking.options.includes(thinkingChoice.option)
      ? thinkingChoice.option
      : thinking.defaultOption;
  useEffect(() => {
    if (
      thinkingChoice &&
      (!sameModel(thinkingChoice.model, model) || selectedThinkingOption !== thinkingChoice.option)
    )
      setThinkingChoice(undefined);
  }, [thinkingChoice, profileId, modelRow?.id, selectedThinkingOption]);
  useEffect(() => {
    if (modelRow || !catalogReady) setWarnNoModel(false);
  }, [modelRow, catalogReady]);
  const completionSessionId = open && ready && !showList && !session?.missing ? session?.id : undefined;
  const confirmedModel = pick?.confirmed && sameModel(pick.model, model) ? pick.model : undefined;
  useLayoutEffect(() => {
    if (completionSessionId && confirmedModel)
      onCompletionSession?.(bookId, completionSessionId, confirmedModel, false);
  }, [bookId, completionSessionId, confirmedModel, onCompletionSession]);
  const run = current?.run,
    running = run?.status === 'running';
  const reviewSession =
    open && ready && !showList && !session?.missing ? current?.session.id : undefined;
  useLayoutEffect(() => {
    if (!reviewSession) return;
    onReviewSession?.({ bookId, sessionId: reviewSession });
    return () => onReviewSession?.(undefined);
  }, [bookId, reviewSession, onReviewSession]);
  const hasChapter = !!chapter && chapter.bookId === bookId;
  const canAttempt = !!(
    ready &&
    !showList &&
    catalogReady &&
    !catalogError &&
    !session?.missing &&
    !busy &&
    !running &&
    prompt.trim()
  );
  useEffect(() => {
    if (current && selection?.pending) setConversation({ id: current.session.id });
  }, [current, selection]);
  useEffect(() => {
    if (!open && ready && !session && !sessions.length) setHistoryOpen(false);
  }, [open, ready, session, sessions.length]);
  useEffect(() => {
    if (open && ready && !showList && sticky.current && feed.current)
      feed.current.scrollTop = feed.current.scrollHeight;
  }, [open, ready, showList, current]);
  useLayoutEffect(() => {
    if (open && !showList && sticky.current && feed.current)
      feed.current.scrollTop = feed.current.scrollHeight;
  }, [open, showList, width]);
  async function perform(work: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (e) {
      setError(errorDetails(e));
    } finally {
      setBusy(false);
    }
  }
  function openConversation(next: Conversation) {
    setConversation(next);
    setHistoryOpen(false);
    setError(undefined);
    setWarnNoModel(false);
    setAttachments([]);
    sticky.current = true;
  }
  function selectModel(modelEntryId: string) {
    if (!profileId || !modelRows.some(({ id }) => id === modelEntryId)) return;
    const next = { profileId, modelEntryId };
    if (creatingSession.current?.model.profileId === profileId)
      creatingSession.current = { model: next, explicit: true };
    setThinkingChoice(undefined);
    rememberSessionModel(bookId, next, { sessionId: session?.id, explicit: true });
    if (session) onCompletionSession?.(bookId, session.id, next, true);
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    if (!canAttempt || submitting.current) return;
    if (!model) {
      setWarnNoModel(true);
      return;
    }
    const options: Omit<StartRun, 'id'> = {
      model,
      prompt: prompt.trim(),
      thinkingOption: selectedThinkingOption,
      attachments: [...attachments],
      chapterId: hasChapter ? chapter.chapterId : undefined,
    };
    submitting.current = true;
    try {
      await perform(async () => {
        let target = session;
        let pickAtDispatch = pick;
        let newerDraftChoice = false;
        if (!target) {
          const draft = { model, explicit: sameModel(recent, model) };
          creatingSession.current = draft;
          setConversation('new');
          target = await api.request<Session>('session.create', { bookId });
          const next = creatingSession.current ?? draft;
          creatingSession.current = null;
          rememberSessionModel(bookId, next.model, { sessionId: target.id, confirmed: next.explicit });
          pickAtDispatch = readModelPreferences(bookId).sessions[target.id]?.[model.profileId];
          newerDraftChoice = next.explicit && !sameModel(next.model, model);
          if (next.explicit) onCompletionSession?.(bookId, target.id, next.model, true);
          setConversation({ id: target.id, pending: target });
        }
        await api.request('session.start', { ...options, id: target.id });
        const currentPick = readModelPreferences(bookId).sessions[target.id]?.[model.profileId];
        if (
          !newerDraftChoice &&
          (currentPick === pickAtDispatch || sameModel(currentPick?.model, model))
        ) {
          rememberSessionModel(bookId, model, { sessionId: target.id, confirmed: true });
          onCompletionSession?.(bookId, target.id, model, true);
        }
        setPrompt('');
        setAttachments([]);
        sticky.current = true;
      });
    } finally {
      creatingSession.current = null;
      submitting.current = false;
    }
  }
  const remove = (id: string) =>
    perform(async () => {
      await api.request('session.delete', { id });
      forgetSessionModelProfile(bookId, id);
      if (selection?.id === id) {
        setConversation(undefined);
        setHistoryOpen(true);
        setAttachments([]);
      }
    });
  return (
    <aside className="harness" id="harness-sidebar" aria-label={harness.panel} hidden={!open}>
      <header className="harness-header">
        <div className="actions">
          <button
            className="icon-button"
            title={actions.sessionHistory}
            aria-label={actions.sessionHistory}
            aria-pressed={ready && showList}
            disabled={!ready || busy}
            onClick={() => setHistoryOpen(!showList)}
          >
            <Icon name="outline" />
          </button>
          <button
            className="icon-button"
            title={actions.newSession}
            aria-label={actions.newSession}
            onClick={() => {
              setPrompt('');
              openConversation('new');
            }}
            disabled={!ready || busy}
          >
            <Icon name="plus" />
          </button>
          <button
            className="icon-button"
            title={actions.closeAiSidebar}
            aria-label={actions.closeAiSidebar}
            onClick={close}
          >
            <Icon name="close" />
          </button>
        </div>
      </header>
      {!ready ? (
        <div className="session-list">
          {backendError ? (
            <>
              <ErrorText text={backendError} />
              <DiagnosticId id={backendError.requestId} />
            </>
          ) : (
            <p className="muted" role="status">
              {harness.loadingSessions}
            </p>
          )}
        </div>
      ) : showList ? (
        <section className="session-list scroll-region" aria-label={harness.sessionList} tabIndex={0}>
          <h3>{actions.sessionHistory}</h3>
          <label className="search-box">
            <Icon name="search" />
            <input
              aria-label={harness.searchSessions}
              placeholder={harness.searchPlaceholder}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {rows.map(({ session, run, title }) => (
            <div className="session-row" key={session.id}>
              <button
                className="session-link text-button"
                onClick={() => openConversation({ id: session.id })}
              >
                <strong>{title}</strong>
                <small title={session.cwd}>
                  {session.missing
                    ? harness.unavailableWorkspace
                    : run
                      ? runStatusLabel(run, harness)
                      : basename(session.cwd)}
                </small>
              </button>
              <button
                className="icon-button destructive"
                aria-label={actions.deleteSession(title)}
                title={actions.deleteSession(title)}
                onClick={() => void remove(session.id)}
                disabled={busy}
              >
                <Icon name="trash" size={15} />
              </button>
            </div>
          ))}
          {!rows.length && (
            <div className="empty-mini">
              {sessions.length ? harness.noSessionMatches : harness.noSessions}
            </div>
          )}
          <ErrorText text={failure} />
          <DiagnosticId id={failure?.requestId} />
        </section>
      ) : (
        <>
          <div className="session-context">
            <div>
              <strong>{title}</strong>
              {session && (
                <small title={session.cwd}>
                  <Icon name="folder" size={13} />
                  {session.cwd}
                </small>
              )}
            </div>
            {session && (
              <button
                className="icon-button destructive"
                aria-label={actions.deleteSession(title)}
                title={actions.deleteSession(title)}
                onClick={() => void remove(session.id)}
                disabled={busy}
              >
                <Icon name="trash" size={15} />
              </button>
            )}
          </div>
          <div
            className="chat-feed scroll-region"
            ref={feed}
            onScroll={(e) => {
              const node = e.currentTarget;
              sticky.current = node.scrollHeight - node.scrollTop - node.clientHeight < 90;
            }}
            aria-label={harness.transcript}
            role="region"
            tabIndex={0}
          >
            {current && (
              <ChatTranscript
                key={current.session.id}
                messages={current.messages}
                sessionId={current.session.id}
              />
            )}
            {current?.streaming && <ChatMessage line={{ role: 'assistant', text: current.streaming }} />}
            {!current?.messages.length && (
              <div className="chat-empty">
                <span className="book-mark">
                  <Icon name="spark" size={21} />
                </span>
                <h3>{harness.welcome}</h3>
                <p>{harness.welcomeHint}</p>
              </div>
            )}
            {run && (
              <p className={`run-status ${running ? 'running' : ''}`} role="status">
                {runStatusText(run, language)}
              </p>
            )}
          </div>
          {reviewSession && editReview?.sessionId === reviewSession && (
            <EditReviewPanel review={editReview} />
          )}
          <form className="composer" onSubmit={(e) => void send(e)}>
            <div className="composer-details scroll-region">
              <ErrorText text={failure} />
              <DiagnosticId
                id={
                  failure?.requestId ??
                  (run?.status === 'failed' || run?.status === 'interrupted' ? run.id : undefined)
                }
              />
              <ErrorText text={catalogError} />
              {session?.missing && <p className="notice">{harness.unavailableWorkspaceHistory}</p>}
              {!!attachments.length && (
                <div className="attachment-list">
                  {attachments.map((path) => (
                    <button
                      type="button"
                      aria-label={actions.removeAttachment(basename(path))}
                      title={actions.removeAttachment(path)}
                      className="attachment"
                      key={path}
                      onClick={() => setAttachments((a) => a.filter((f) => f !== path))}
                    >
                      {basename(path)} <Icon name="close" size={13} />
                    </button>
                  ))}
                </div>
              )}
            </div>
            {warnNoModel && !model && catalogReady && !catalogError && (
              <p className="notice composer-model-warning" role="alert">
                {activeConnection ? harness.addModelBeforeSending : harness.enableProfileBeforeSending}{' '}
                <button type="button" className="text-button" onClick={settings}>
                  {actions.goToSettings}
                </button>
              </p>
            )}
            <textarea
              aria-label={harness.composer}
              aria-describedby={composerHint}
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onCompositionStart={() => {
                composing.current = true;
              }}
              onCompositionEnd={() => {
                composing.current = false;
              }}
              onBlur={() => {
                composing.current = false;
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
                if (composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229)
                  return;
                e.preventDefault();
                if (!e.repeat && canAttempt && !submitting.current)
                  e.currentTarget.form?.requestSubmit();
              }}
              placeholder={harness.composerPlaceholder}
            />
            <small id={composerHint} className="muted">
              {harness.composerHint}
            </small>
            <div className="composer-options">
              <button
                type="button"
                className="icon-button"
                aria-label={actions.addReferenceFile}
                title={actions.addReferenceFile}
                disabled={busy}
                onClick={() =>
                  void perform(async () => {
                    const paths = await api.request<string[]>('picker.files');
                    setAttachments((a) => [...new Set([...a, ...paths])]);
                  })
                }
              >
                <Icon name="attach" />
              </button>
              {model ? (
                <>
                  <select
                    aria-label={harness.model}
                    value={model.modelEntryId}
                    onChange={(e) => selectModel(e.target.value)}
                  >
                    {modelRows.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.model}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={harness.thinkingLevel}
                    value={selectedThinkingOption}
                    onChange={(e) => {
                      if (isThinkingOption(e.target.value))
                        setThinkingChoice({ model, option: e.target.value });
                    }}
                  >
                    {thinking.options.map((value) => (
                      <option key={value} value={value}>
                        {harness.thinkingOptions[value]}
                      </option>
                    ))}
                  </select>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="icon-button"
                    disabled
                    aria-label={harness.model}
                    title={harness.model}
                  >
                    <Icon name="unavailable" />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    disabled
                    aria-label={harness.thinkingLevel}
                    title={harness.thinkingLevel}
                  >
                    <Icon name="unavailable" />
                  </button>
                </>
              )}
              {running && session ? (
                <button
                  type="button"
                  onClick={() =>
                    void perform(async () => {
                      await api.request('session.stop', { id: session.id });
                    })
                  }
                  disabled={busy}
                >
                  {actions.stop}
                </button>
              ) : (
                <button
                  className="primary send"
                  type="submit"
                  aria-label={actions.send}
                  title={actions.send}
                  disabled={!canAttempt}
                >
                  <Icon name="send" size={16} />
                  {actions.send}
                </button>
              )}
            </div>
          </form>
        </>
      )}
    </aside>
  );
}
