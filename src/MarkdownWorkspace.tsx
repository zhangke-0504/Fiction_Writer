import {
  createElement,
  memo,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';
import type { ComponentPropsWithoutRef, CSSProperties } from 'react';
import type { EditorView } from 'codemirror';
import type { ReviewRange } from '../shared/edit-review';
import Markdown, { type Components, type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useLanguage } from './i18n';
import { MarkdownEditor } from './MarkdownEditor';
import { MarkdownReviewOverlay, type MarkdownReview } from './MarkdownReviewOverlay';
import { connectMarkdownScroll } from './markdown-scroll';
import { outlinePreviewText } from './outline-preview';
import { textLang } from './script-language';
import type { MarkdownMode, WorkspaceLayout } from './workspace-layout';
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
  scale,
  setScale,
  value,
  onChange,
  onComposition,
  isOutline = false,
  readOnly,
  onApplied,
  completionDisabled,
  review,
  initialLine,
  onLineChange,
  onLineRestored,
}: {
  mode: MarkdownMode;
  scale: number;
  setScale: WorkspaceLayout['setScale'];
  value: string;
  onComposition?: (active: boolean) => void;
  onChange: (value: string, ranges?: ReviewRange[]) => void;
  isOutline?: boolean;
  readOnly?: boolean;
  onApplied?: () => void;
  completionDisabled?: boolean;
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
  const lineCount = useMemo(() => previewValue.split(/\r\n?|\n/).length, [previewValue]);
  const pendingRestore = useRef(initialLine);
  const lineChangeCallback = useRef(onLineChange);
  const lineRestoredCallback = useRef(onLineRestored);
  lineChangeCallback.current = onLineChange;
  lineRestoredCallback.current = onLineRestored;

  useEffect(() => {
    const panes = [editor.current!.scrollDOM, preview.current!];
    let delta = 0;
    let last = 0;
    const zoom = (event: WheelEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || !event.deltaY) {
        delta = 0;
        return;
      }
      event.preventDefault();
      // Treat a wheel notch as a single step, accumulating fine trackpad motion within a gesture.
      if (event.timeStamp - last > 180 || delta * event.deltaY < 0) delta = 0;
      last = event.timeStamp;
      delta += event.deltaY;
      if (event.deltaMode === WheelEvent.DOM_DELTA_PIXEL && Math.abs(delta) < 40) return;
      setScale(delta < 0 ? 'increase' : 'decrease');
      delta = 0;
    };
    for (const pane of panes) pane.addEventListener('wheel', zoom, { passive: false, capture: true });
    return () => {
      for (const pane of panes) pane.removeEventListener('wheel', zoom, true);
    };
  }, [setScale]);

  useLayoutEffect(() => {
    const connection = connectMarkdownScroll(editor.current!, preview.current!, (line) => {
      pendingRestore.current = undefined;
      lineChangeCallback.current?.(line);
    });
    scroll.current = connection;
    return connection.dispose;
  }, []);

  useLayoutEffect(() => {
    scroll.current?.update(mode, previewCurrent, lineCount, scale);
    if (pendingRestore.current !== undefined && (mode === 'source' || previewCurrent)) {
      const target = pendingRestore.current;
      pendingRestore.current = undefined;
      scroll.current?.restoreLine(target);
      lineRestoredCallback.current?.();
    }
  }, [mode, previewCurrent, previewValue, lineCount, scale]);

  useEffect(() => {
    if (mode === 'preview' && previewCurrent) onApplied?.();
  }, [mode, onApplied, previewCurrent, previewValue]);

  return (
    <div
      className={`markdown-workspace markdown-workspace-${mode}`}
      style={{ '--manuscript-scale': scale / 100 } as CSSProperties}
    >
      <MarkdownEditor
        value={value}
        onChange={onChange}
        onComposition={onComposition}
        readOnly={readOnly}
        onApplied={onApplied}
        hidden={mode === 'preview'}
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
          {mode !== 'source' && <MarkdownContent value={previewValue} isOutline={isOutline} />}
        </div>
      </div>
      {review && mode !== 'preview' && (
        <MarkdownReviewOverlay editor={editor} review={review} value={value} />
      )}
    </div>
  );
}
