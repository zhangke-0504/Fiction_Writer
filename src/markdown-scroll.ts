import type { EditorView } from 'codemirror';
import type { MarkdownMode } from './workspace-layout';

type Pane = 'source' | 'preview';
type Anchor = { line: number; top: number };
type RenderedPreview = { lines: number };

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
  let rendered: RenderedPreview | null = null;
  let anchors: Anchor[] | undefined;
  let line = 0;
  let frame = 0;
  let sourceCorrection = 0;
  let pendingOrigin: Pane | undefined;
  let followPreview = false;
  let restorePreview = false;
  let restoreSource = false;
  let size = viewportSize();

  const isVisible = (pane: Pane) => mode === 'split' || mode === pane;
  const canMovePreview = () => rendered !== null && (mode === 'preview' || previewCurrent);
  const currentAnchors = () => (anchors ??= previewAnchors(preview, rendered!.lines));

  function readMove(pane: Pane, top: number) {
    const viewport = panes[pane];
    const target = Math.max(0, Math.min(top, viewport.scrollHeight - viewport.clientHeight));
    if (Math.abs(target - viewport.scrollTop) <= 0.5) return;
    return () => {
      expected[pane] = target;
      viewport.scrollTop = target;
    };
  }

  function measureMove(pane: Pane, forceMeasure = false) {
    const target = line;
    if (pane === 'preview')
      return readMove(
        'preview',
        target === Infinity || target === 0
          ? target
          : interpolate(currentAnchors(), target, 'line', 'top'),
      );
    const move = readMove('source', target === Infinity ? Infinity : sourceTop(editor, target));
    const doc = editor.state.doc;
    const position = target >= 1 ? doc.line(Math.min(doc.lines, Math.floor(target))).from : undefined;
    if (
      target !== Infinity &&
      (position === undefined ||
        (!forceMeasure && position >= editor.viewport.from && position <= editor.viewport.to))
    )
      return move;

    return () => {
      move?.();
      // Estimate a far-away line once, then correct it after CodeMirror measures the new viewport.
      editor.requestMeasure();
      if (sourceCorrection) cancelAnimationFrame(sourceCorrection);
      sourceCorrection = requestAnimationFrame(() => {
        sourceCorrection = 0;
        if (isVisible('source') && line === target && editor.state.doc === doc)
          readMove('source', target === Infinity ? Infinity : sourceTop(editor, target))?.();
      });
    };
  }

  function synchronize() {
    frame = 0;
    const origin = pendingOrigin;
    pendingOrigin = undefined;
    if (!restoreSource && origin && isVisible(origin)) {
      const viewport = panes[origin];
      // Remember which pane the author used. The positions of old preview blocks
      // cannot locate text in the newer source.
      followPreview = origin === 'preview' && mode === 'split' && !previewCurrent;
      if (followPreview) {
        restorePreview = false;
        return;
      }
      if (viewport.scrollTop <= 0) line = 0;
      else if (atBottom(viewport)) line = Infinity;
      else if (origin === 'source') line = sourceLine(editor);
      else line = interpolate(currentAnchors(), preview.scrollTop, 'top', 'line');
      if (mode === 'split' && previewCurrent)
        measureMove(origin === 'source' ? 'preview' : 'source')?.();
      onLineChange?.(line);
    } else if (restoreSource || restorePreview) {
      const moveSource = restoreSource && isVisible('source') ? measureMove('source', true) : undefined;
      const movePreview = canMovePreview() ? measureMove('preview') : undefined;
      moveSource?.();
      movePreview?.();
    }
    restoreSource = false;
    restorePreview = false;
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

  function layoutChanged() {
    anchors = undefined;
    restorePreview = true;
    restoreSource = true;
    if (isVisible('source')) editor.requestMeasure();
    schedule();
  }

  const resize = new ResizeObserver(() => {
    const nextSize = viewportSize();
    if (nextSize === size) return;
    size = nextSize;
    layoutChanged();
  });
  resize.observe(panes.source);
  resize.observe(preview);
  const fonts = preview.ownerDocument.fonts;
  fonts.addEventListener('loadingdone', layoutChanged);
  fonts.addEventListener('loadingerror', layoutChanged);

  return {
    update(
      nextMode: MarkdownMode,
      current: boolean,
      nextRendered: RenderedPreview | null,
      nextScale: number,
    ) {
      const reflow = nextMode !== mode || nextScale !== scale;
      const changed = nextRendered !== rendered;
      if (nextMode !== mode) followPreview = false;
      if (reflow) {
        scale = nextScale;
        restoreSource ||= mode !== undefined;
        mode = nextMode;
        size = viewportSize();
        if (isVisible('source')) editor.requestMeasure();
      }
      rendered = nextRendered;
      if (changed || reflow) anchors = undefined;
      if (current && !previewCurrent && followPreview && !pendingOrigin && !restoreSource) {
        // Read the author's position against the new committed view once it catches up.
        pendingOrigin = 'preview';
        followPreview = false;
      }
      const caughtUp = current && !previewCurrent;
      previewCurrent = current;
      restorePreview ||= canMovePreview() && (changed || reflow || caughtUp);
      if (restorePreview || restoreSource || pendingOrigin) schedule();
    },
    restoreLine(target: number) {
      if (!Number.isFinite(target) || target >= editor.state.doc.lines + 1) {
        line = Infinity;
      } else {
        line = Math.max(0, target);
      }
      pendingOrigin = undefined;
      followPreview = false;
      restoreSource = true;
      restorePreview = true;
      // Restore once before the first paint. A throttled frame must not supersede
      // a newer user scroll after the parent has consumed its saved position.
      if (frame) cancelAnimationFrame(frame);
      synchronize();
    },
    dispose() {
      if (frame) cancelAnimationFrame(frame);
      if (sourceCorrection) cancelAnimationFrame(sourceCorrection);
      resize.disconnect();
      fonts.removeEventListener('loadingdone', layoutChanged);
      fonts.removeEventListener('loadingerror', layoutChanged);
      panes.source.removeEventListener('scroll', sourceScrolled);
      preview.removeEventListener('scroll', previewScrolled);
    },
  };
}
