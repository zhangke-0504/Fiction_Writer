import { useState, useLayoutEffect, useRef } from 'react';
import { useLanguage } from './i18n';
import type { MarkdownMode } from './workspace-layout';

const modes = ['source', 'split', 'preview'] as const;
const splitWidth = 600;

export function useMarkdownMode(preferred: MarkdownMode, visible: boolean) {
  const writingArea = useRef<HTMLDivElement>(null);
  const [wideEditor, setWideEditor] = useState(true);
  const narrowSplit = preferred === 'split' && !wideEditor;
  const mode = narrowSplit ? 'source' : preferred;
  useLayoutEffect(() => {
    const area = writingArea.current;
    if (!area) return;
    const measure = () => setWideEditor(area.clientWidth >= splitWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, [visible]);
  return { writingArea, mode, narrowSplit };
}

export function MarkdownModes({
  mode,
  setMode,
}: {
  mode: MarkdownMode;
  setMode: (mode: MarkdownMode) => void;
}) {
  const { workspace, actions } = useLanguage();
  return (
    <div className="markdown-modes" role="group" aria-label={workspace.markdownModes}>
      {modes.map((item) => (
        <button key={item} type="button" aria-pressed={mode === item} onClick={() => setMode(item)}>
          {actions.markdownModes[item]}
        </button>
      ))}
    </div>
  );
}
