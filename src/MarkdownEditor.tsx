import { useContext, useLayoutEffect, useRef, type RefObject } from 'react';
import { basicSetup, EditorView } from 'codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { Annotation, Compartment, EditorState, Transaction } from '@codemirror/state';
import { tags } from '@lezer/highlight';
import { useLanguage } from './i18n';
import { ThemeContext } from './interface-preferences';

const external = Annotation.define<boolean>();
const appearance = new Compartment();
const language = new Compartment();
const darkTheme = [
  EditorView.theme(
    {
      '&': { color: 'var(--ink)', backgroundColor: 'var(--editor-bg)' },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--ink)' },
      '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground':
        { backgroundColor: 'var(--editor-selection)' },
      '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--soft)' },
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

export function MarkdownEditor({
  value,
  onChange,
  readOnly = false,
  onApplied,
  hidden = false,
  viewRef,
}: {
  value: string;
  onChange: (s: string) => void;
  readOnly?: boolean;
  onApplied?: () => void;
  hidden?: boolean;
  viewRef?: RefObject<EditorView | null>;
}) {
  const theme = useContext(ThemeContext);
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
        markdown(),
        EditorView.lineWrapping,
        appearance.of([]),
        mode.current.of([]),
        language.of([]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !update.transactions.some((t) => t.annotation(external)))
            callbacks.current.onChange(update.state.doc.toString());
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
    if (previous !== value) {
      const changes = value.startsWith(previous)
        ? { from: previous.length, insert: value.slice(previous.length) }
        : { from: 0, to: previous.length, insert: value };
      editor.dispatch({ changes, annotations: [external.of(true), Transaction.addToHistory.of(false)] });
    }
    if (!hidden) onApplied?.();
  }, [value, hidden, onApplied, view]);
  useLayoutEffect(() => {
    view.current?.dispatch({
      effects: mode.current.reconfigure([
        EditorView.editable.of(!readOnly),
        EditorState.readOnly.of(readOnly),
      ]),
    });
  }, [readOnly, view]);
  return <div className="markdown-editor" hidden={hidden} ref={container} />;
}
