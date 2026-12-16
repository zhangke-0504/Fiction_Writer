import { createElement, memo, useDeferredValue, useEffect, useLayoutEffect, useRef } from 'react';
import type { ComponentPropsWithoutRef } from 'react';
import type { EditorView } from 'codemirror';
import Markdown, { type Components, type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useLanguage } from './i18n';
import { MarkdownEditor } from './MarkdownEditor';
import { MarkdownReviewOverlay, type MarkdownReview } from './MarkdownReviewOverlay';
import { connectMarkdownScroll } from './markdown-scroll';
import { outlinePreviewText } from './outline-preview';
import { textLang } from './script-language';
import type { MarkdownMode } from './workspace-layout';
import './markdown-workspace.css';

const remarkPlugins = [remarkGfm];

function sourceLines(node: ExtraProps['node']) {
  return {
    'data-source-start': node?.position?.start.line,
    'data-source-end': node?.position?.end.line,
  };
}

function block<Tag extends 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'p' | 'li' | 'pre' | 'hr' | 'tr'>(
  tag: Tag,
) {
  return ({ node, ...props }: ComponentPropsWithoutRef<Tag> & ExtraProps) =>
    createElement(tag, { ...props, ...sourceLines(node) });
}

const components: Components = {
  h1: block('h1'),
  h2: block('h2'),
  h3: block('h3'),
  h4: block('h4'),
  h5: block('h5'),
  h6: block('h6'),
  p: block('p'),
  li: block('li'),
  pre: block('pre'),
  hr: block('hr'),
  tr: block('tr'),
  a: ({ children, href }) => <span>{children || href}</span>,
  img: ({ alt }) => alt,
  table: ({ children }) => (
    <div className="markdown-table-scroll">
      <table>{children}</table>
    </div>
  ),
};

const MarkdownContent = memo(function MarkdownContent({
  value,
  isOutline,
}: {
  value: string;
  isOutline: boolean;
}) {
  return (
    <Markdown components={components} remarkPlugins={remarkPlugins} skipHtml>
      {isOutline ? outlinePreviewText(value) : value}
    </Markdown>
  );
});

export function MarkdownWorkspace({
  mode,
  value,
  onChange,
  isOutline = false,
  readOnly,
  onApplied,
  completionDisabled,
  hidden,
  review,
  initialLine,
  onLineChange,
  onLineRestored,
}: {
  mode: MarkdownMode;
  value: string;
  onChange: (value: string) => void;
  isOutline?: boolean;
  readOnly?: boolean;
  onApplied?: () => void;
  completionDisabled?: boolean;
  hidden?: boolean;
  review?: MarkdownReview;
  initialLine?: number;
  onLineChange?: (line: number) => void;
  onLineRestored?: () => void;
}) {
  const { workspace } = useLanguage();
  const editor = useRef<EditorView | null>(null);
  const preview = useRef<HTMLDivElement>(null);
  const scroll = useRef<ReturnType<typeof connectMarkdownScroll> | null>(null);
  const previewValue = useDeferredValue(value);
  const previewCurrent = previewValue === value;
  const pendingRestore = useRef(initialLine);
  const lineChangeCallback = useRef(onLineChange);
  const lineRestoredCallback = useRef(onLineRestored);
  lineChangeCallback.current = onLineChange;
  lineRestoredCallback.current = onLineRestored;

  useLayoutEffect(() => {
    const connection = connectMarkdownScroll(editor.current!, preview.current!, (line) => {
      pendingRestore.current = undefined;
      lineChangeCallback.current?.(line);
    });
    scroll.current = connection;
    return connection.dispose;
  }, []);

  useLayoutEffect(() => {
    scroll.current?.update(mode, previewCurrent, previewValue.split(/\r\n?|\n/).length);
    if (!hidden && pendingRestore.current !== undefined && (mode === 'source' || previewCurrent)) {
      const target = pendingRestore.current;
      pendingRestore.current = undefined;
      scroll.current?.restoreLine(target);
      lineRestoredCallback.current?.();
    }
  }, [hidden, mode, previewCurrent, previewValue]);

  useEffect(() => {
    if (mode === 'preview' && previewCurrent) onApplied?.();
  }, [mode, onApplied, previewCurrent, previewValue]);

  return (
    <div className={`markdown-workspace markdown-workspace-${mode}`} hidden={hidden}>
      <MarkdownEditor
        value={value}
        onChange={onChange}
        readOnly={readOnly}
        onApplied={onApplied}
        hidden={hidden || mode === 'preview'}
        viewRef={editor}
        completionMode={mode}
        completionDisabled={completionDisabled}
        preserveReadingPosition={!!review}
      />
      <div
        className="markdown-preview"
        ref={preview}
        hidden={mode === 'source'}
        role="region"
        aria-label={workspace.markdownPreview}
        tabIndex={0}
      >
        <div className="markdown-preview-body" lang={textLang(previewValue)}>
          {!hidden && mode !== 'source' && (
            <MarkdownContent value={previewValue} isOutline={isOutline} />
          )}
        </div>
      </div>
      {review && !hidden && mode !== 'preview' && (
        <MarkdownReviewOverlay editor={editor} review={review} value={value} />
      )}
    </div>
  );
}
