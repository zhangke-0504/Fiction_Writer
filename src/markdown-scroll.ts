import type { EditorView } from 'codemirror';
import type { MarkdownMode } from './workspace-layout';

type Pane = 'source' | 'preview';
type Anchor = { line: number; top: number };

function fraction(value: number) {
  return Math.max(0, Math.min(1, value));
}

function atBottom(element: HTMLElement) {
  const max = element.scrollHeight - element.clientHeight;
  return max > 1 && element.scrollTop >= max - 1;
}

function sourceLine(editor: EditorView) {
  const height = editor.scrollDOM.getBoundingClientRect().top - editor.documentTop;
  if (height < 0) return fraction(1 + height / Math.max(1, editor.documentPadding.top));
  const block = editor.lineBlockAtHeight(height);
  const doc = editor.state.doc;
  const first = doc.lineAt(block.from).number;
  const last = doc.lineAt(block.to).number;
  return first + fraction((height - block.top) / Math.max(1, block.height)) * (last - first + 1);
}

function sourceTop(editor: EditorView, line: number) {
  if (line < 1) return line * editor.documentPadding.top;
  const doc = editor.state.doc;
  const position = doc.line(Math.min(doc.lines, Math.floor(line))).from;
  const block = editor.lineBlockAt(position);
  const first = doc.lineAt(block.from).number;
  const last = doc.lineAt(block.to).number;
  return (
    editor.documentPadding.top + block.top + block.height * fraction((line - first) / (last - first + 1))
  );
}

function previewAnchors(preview: HTMLElement, lineCount: number) {
  const contentTop = preview.getBoundingClientRect().top + preview.clientTop - preview.scrollTop;
  const blocks = Array.from(preview.querySelectorAll<HTMLElement>('[data-source-start]'), (element) => {
    const { top, bottom } = element.getBoundingClientRect();
    return {
      start: Number(element.dataset.sourceStart),
      end: Number(element.dataset.sourceEnd),
      top: top - contentTop,
      bottom: bottom - contentTop,
    };
  });
  const anchors: Anchor[] = [{ line: 0, top: 0 }];
  for (const [index, block] of blocks.entries()) {
    const previous = anchors[anchors.length - 1];
    if (block.start <= previous.line) continue;
    anchors.push({ line: block.start, top: Math.max(previous.top, block.top) });
    // The gap after a block can represent blank lines or a long hidden HTML comment.
    const next = blocks[index + 1];
    if (block.end + 1 < (next?.start ?? lineCount + 1)) {
      anchors.push({ line: block.end + 1, top: Math.max(block.top, block.bottom) });
    }
  }
  anchors.push({ line: lineCount + 1, top: preview.scrollHeight });
  return anchors;
}

function interpolate(anchors: Anchor[], value: number, from: keyof Anchor, to: keyof Anchor) {
  let low = 0;
  let high = anchors.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >>> 1;
    if (anchors[middle][from] <= value) low = middle;
    else high = middle;
  }
  const start = anchors[low];
  const end = anchors[high];
  const span = end[from] - start[from];
  return start[to] + (end[to] - start[to]) * (span ? fraction((value - start[from]) / span) : 0);
}

export function connectMarkdownScroll(
  editor: EditorView,
  preview: HTMLElement,
  onLineChange?: (line: number) => void,
) {
  const panes = { source: editor.scrollDOM, preview };
  const viewportSize = () =>
    `${panes.source.clientWidth}:${panes.source.clientHeight}:${preview.clientWidth}:${preview.clientHeight}`;
  const expected: Partial<Record<Pane, number>> = {};
  let mode: MarkdownMode | undefined;
  let scale: number | undefined;
  let previewCurrent = false;
  let previewLineCount = 1;
  let anchors: Anchor[] | undefined;
  let line = 0;
  let frame = 0;
  let sourceCorrection = 0;
  let pendingOrigin: Pane | undefined;
  let restoreSource = false;
  let size = viewportSize();

  const isVisible = (pane: Pane) => mode === 'split' || mode === pane;
  const currentAnchors = () => (anchors ??= previewAnchors(preview, previewLineCount));

  function setTop(pane: Pane, top: number) {
    const viewport = panes[pane];
    const previous = viewport.scrollTop;
    viewport.scrollTop = top;
    if (Math.abs(viewport.scrollTop - previous) > 0.5) expected[pane] = viewport.scrollTop;
  }

  function moveBottomSource() {
    setTop('source', panes.source.scrollHeight);
    editor.requestMeasure();
    if (sourceCorrection) cancelAnimationFrame(sourceCorrection);
    sourceCorrection = requestAnimationFrame(() => {
      const top = isVisible('source') && line === Infinity ? panes.source.scrollHeight : undefined;
      sourceCorrection = 0;
      if (top !== undefined) setTop('source', top);
    });
  }

  function move(pane: Pane, forceMeasure = false) {
    if (line === Infinity) {
      if (pane === 'source') moveBottomSource();
      else setTop('preview', panes.preview.scrollHeight);
    } else if (pane === 'source') moveSource(line, forceMeasure);
    else setTop(pane, interpolate(currentAnchors(), line, 'line', 'top'));
  }

  function moveSource(target: number, forceMeasure = false) {
    setTop('source', sourceTop(editor, target));
    if (target < 1) return;
    const doc = editor.state.doc;
    const position = doc.line(Math.min(doc.lines, Math.floor(target))).from;
    if (!forceMeasure && position >= editor.viewport.from && position <= editor.viewport.to) return;

    // A large seek starts with estimated wrapped heights. Reapply the same source
    // position after CodeMirror has measured the new viewport before following it back.
    editor.requestMeasure();
    if (sourceCorrection) cancelAnimationFrame(sourceCorrection);
    sourceCorrection = requestAnimationFrame(() => {
      // Read the layout while this frame still suppresses the intermediate scroll.
      const top = isVisible('source') && line === target ? sourceTop(editor, target) : undefined;
      sourceCorrection = 0;
      if (top !== undefined) setTop('source', top);
    });
  }

  function synchronize() {
    frame = 0;
    const origin = pendingOrigin;
    pendingOrigin = undefined;
    if (!restoreSource && origin && isVisible(origin)) {
      const viewport = panes[origin];
      if (viewport.scrollTop <= 0) line = 0;
      else if (atBottom(viewport)) line = Infinity;
      else if (origin === 'source') line = sourceLine(editor);
      else line = interpolate(currentAnchors(), preview.scrollTop, 'top', 'line');
      if (mode === 'split' && previewCurrent) move(origin === 'source' ? 'preview' : 'source');
      onLineChange?.(line);
    } else {
      if (restoreSource && isVisible('source')) move('source', true);
      if (isVisible('preview') && (mode === 'preview' || previewCurrent)) move('preview');
    }
    restoreSource = false;
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(synchronize);
  }

  function scrolled(pane: Pane) {
    const target = expected[pane];
    delete expected[pane];
    // Only ignore the event at the exact position set by synchronization.
    if (target !== undefined && Math.abs(panes[pane].scrollTop - target) < 1) return;
    if (pane === 'source' && sourceCorrection) return;
    if (!isVisible(pane)) return;
    pendingOrigin = pane;
    schedule();
  }

  const sourceScrolled = () => scrolled('source');
  const previewScrolled = () => scrolled('preview');
  panes.source.addEventListener('scroll', sourceScrolled, { passive: true });
  preview.addEventListener('scroll', previewScrolled, { passive: true });

  const resize = new ResizeObserver(() => {
    const nextSize = viewportSize();
    if (nextSize === size) return;
    size = nextSize;
    anchors = undefined;
    restoreSource = true;
    if (isVisible('source')) editor.requestMeasure();
    schedule();
  });
  resize.observe(panes.source);
  resize.observe(preview);

  return {
    update(nextMode: MarkdownMode, current: boolean, lineCount: number, nextScale: number) {
      // Changing font metrics rewraps both panes even when their outer sizes are unchanged.
      if (nextMode !== mode || nextScale !== scale) {
        scale = nextScale;
        restoreSource ||= mode !== undefined;
        mode = nextMode;
        size = viewportSize();
        if (isVisible('source')) editor.requestMeasure();
      }
      previewLineCount = lineCount;
      previewCurrent = current;
      anchors = undefined;
      schedule();
    },
    restoreLine(target: number) {
      if (!Number.isFinite(target) || target >= editor.state.doc.lines + 1) {
        line = Infinity;
      } else {
        line = Math.max(0, target);
      }
      anchors = undefined;
      pendingOrigin = undefined;
      restoreSource = false;
      if (isVisible('source')) move('source', true);
      if (isVisible('preview') && (mode === 'preview' || previewCurrent)) move('preview');
    },
    dispose() {
      if (frame) cancelAnimationFrame(frame);
      if (sourceCorrection) cancelAnimationFrame(sourceCorrection);
      resize.disconnect();
      panes.source.removeEventListener('scroll', sourceScrolled);
      preview.removeEventListener('scroll', previewScrolled);
    },
  };
}
