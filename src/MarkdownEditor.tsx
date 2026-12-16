import { useContext, useLayoutEffect, useRef, type RefObject } from 'react';
import { basicSetup, EditorView } from 'codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState, Transaction } from '@codemirror/state';
import { tags } from '@lezer/highlight';
import { diffLines } from 'diff';
import { useLanguage } from './i18n';
import { ThemeContext } from './interface-preferences';
import { CompletionProfileContext } from './completion-preferences';
import { inlineCompletion } from './inline-completion';
import type { ReviewRange } from '../shared/edit-review';
import { external, reviewHistory, trackedRanges } from './review-tracking';
import type { MarkdownMode } from './workspace-layout';

const appearance = new Compartment();
const language = new Compartment();
const completion = new Compartment();
const editorTheme = EditorView.theme({
  // The active line paints over CodeMirror's selection layer, so its background must let it show through.
  '.cm-activeLine': { backgroundColor: 'var(--editor-active-line)' },
});
const darkTheme = [
  EditorView.theme(
    {
      '&': { color: 'var(--ink)', backgroundColor: 'var(--editor-bg)' },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--ink)' },
      '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground':
        { backgroundColor: 'var(--editor-selection)' },
      '.cm-activeLineGutter': { backgroundColor: 'var(--soft)' },
      '.cm-gutters': { backgroundColor: 'var(--paper)', color: 'var(--muted)' },
      '.cm-gutters-before': { borderInlineEnd: '1px solid var(--border-subtle)' },
      '.cm-panels': { backgroundColor: 'var(--paper)', color: 'var(--ink)' },
      '.cm-button, .cm-button:active': { backgroundImage: 'none', borderColor: 'var(--control-border)' },
      '.cm-textfield': { backgroundColor: 'var(--paper)', borderColor: 'var(--control-border)' },
      '.cm-searchMatch, .cm-selectionMatch': { backgroundColor: 'var(--editor-search-match)' },
      '.cm-searchMatch-selected': { backgroundColor: 'var(--editor-search-current)' },
      '.cm-foldPlaceholder': {
        backgroundColor: 'var(--soft)',
        borderColor: 'var(--border)',
        color: 'var(--muted)',
      },
    },
    { dark: true },
  ),
  syntaxHighlighting(
    HighlightStyle.define([
      // Two inks and one accent: marks, code and quotes recede; only links take the accent.
      { tag: [tags.comment, tags.meta, tags.quote], color: 'var(--muted)' },
      { tag: [tags.keyword, tags.processingInstruction], color: 'var(--muted)' },
      { tag: [tags.string, tags.monospace, tags.literal], color: 'var(--muted)' },
      { tag: [tags.atom, tags.labelName, tags.escape, tags.contentSeparator], color: 'var(--muted)' },
      { tag: [tags.link, tags.url], color: 'var(--accent)', textDecoration: 'underline' },
      { tag: tags.heading, color: 'var(--ink)', fontWeight: 'bold' },
      { tag: tags.emphasis, fontStyle: 'italic' },
      { tag: tags.strong, fontWeight: 'bold' },
      { tag: tags.strikethrough, textDecoration: 'line-through' },
      { tag: tags.invalid, color: 'var(--danger)' },
    ]),
  ),
];

function changedRange(before: string, after: string) {
  let from = 0;
  let to = before.length;
  let end = after.length;
  const length = Math.min(to, end);
  while (from < length && before[from] === after[from]) from++;
  while (to > from && end > from && before[to - 1] === after[end - 1]) {
    to--;
    end--;
  }
  return { from, to, insert: after.slice(from, end) };
}

function reviewChanges(before: string, after: string) {
  const replacement = changedRange(before, after);
  const removed = before.slice(replacement.from, replacement.to);
  if (!removed || !replacement.insert || removed.length + replacement.insert.length > 600_000)
    return replacement;

  const diff = diffLines(removed, replacement.insert, { timeout: 30, maxEditLength: 4_096 });
  if (!diff) return replacement;

  // Keep unchanged stretches in the transaction so CodeMirror can map a reading anchor through them.
  const changes: (typeof replacement)[] = [];
  let offset = replacement.from;
  let oldText = '';
  let newText = '';
  const flush = () => {
    if (oldText !== newText) {
      const { from, to, insert } = changedRange(oldText, newText);
      changes.push({ from: offset + from, to: offset + to, insert });
    }
    offset += oldText.length;
    oldText = newText = '';
  };
  for (const part of diff) {
    if (part.removed) oldText += part.value;
    else if (part.added) newText += part.value;
    else {
      flush();
      offset += part.value.length;
    }
  }
  flush();
  return changes;
}

export function MarkdownEditor({
  value,
  onChange,
  readOnly = false,
  onApplied,
  hidden = false,
  viewRef,
  completionMode,
  completionDisabled,
  preserveReadingPosition,
}: {
  value: string;
  onChange: (s: string, ranges?: ReviewRange[]) => void;
  readOnly?: boolean;
  onApplied?: () => void;
  hidden?: boolean;
  viewRef?: RefObject<EditorView | null>;
  completionMode?: MarkdownMode;
  completionDisabled?: boolean;
  preserveReadingPosition?: boolean;
}) {
  const theme = useContext(ThemeContext);
  const completionProfile = useContext(CompletionProfileContext);
  const { workspace } = useLanguage();
  const container = useRef<HTMLDivElement>(null);
  const ownView = useRef<EditorView | null>(null);
  const view = viewRef ?? ownView;
  const callbacks = useRef({ value, onChange });
  callbacks.current = { value, onChange };
  const mode = useRef(new Compartment());
  useLayoutEffect(() => {
    const editor = new EditorView({
      parent: container.current!,
      doc: callbacks.current.value,
      extensions: [
        basicSetup,
        trackedRanges,
        reviewHistory,
        editorTheme,
        markdown(),
        EditorView.lineWrapping,
        appearance.of([]),
        mode.current.of([]),
        language.of([]),
        completion.of([]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !update.transactions.some((t) => t.annotation(external)))
            callbacks.current.onChange(update.state.doc.toString(), update.state.field(trackedRanges));
        }),
      ],
    });
    view.current = editor;
    return () => {
      editor.destroy();
      view.current = null;
    };
  }, [view]);
  useLayoutEffect(() => {
    view.current?.dispatch({ effects: appearance.reconfigure(theme === 'dark' ? darkTheme : []) });
  }, [theme, view]);
  useLayoutEffect(() => {
    view.current?.dispatch({
      effects: language.reconfigure([
        EditorState.phrases.of(workspace.editorPhrases),
        EditorView.contentAttributes.of({ 'aria-label': workspace.markdownEditor, spellcheck: 'false' }),
      ]),
    });
  }, [view, workspace]);
  useLayoutEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const previous = editor.state.doc.toString();
    const next = preserveReadingPosition ? editor.state.toText(value).toString() : value;
    if (previous !== next) {
      const changes = editor.state.changes(
        preserveReadingPosition
          ? reviewChanges(previous, next)
          : next.startsWith(previous)
            ? { from: previous.length, insert: next.slice(previous.length) }
            : { from: 0, to: previous.length, insert: next },
      );
      editor.dispatch({
        changes,
        effects: preserveReadingPosition ? editor.scrollSnapshot().map(changes) : undefined,
        annotations: [external.of(true), Transaction.addToHistory.of(false)],
      });
    }
    if (!hidden) onApplied?.();
  }, [value, hidden, onApplied, view, preserveReadingPosition]);
  useLayoutEffect(() => {
    view.current?.dispatch({
      effects: mode.current.reconfigure([
        EditorView.editable.of(!readOnly),
        EditorState.readOnly.of(readOnly),
      ]),
    });
  }, [readOnly, view]);
  useLayoutEffect(() => {
    const enabled = completionProfile && !hidden && !readOnly && !completionDisabled;
    view.current?.dispatch({
      effects: completion.reconfigure(enabled ? inlineCompletion(completionProfile) : []),
    });
  }, [completionProfile, hidden, readOnly, completionMode, completionDisabled, view]);
  return <div className="markdown-editor" hidden={hidden} ref={container} />;
}
