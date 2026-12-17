import assert from 'node:assert/strict';
import test from 'node:test';
import { Text } from '@codemirror/state';
import type { EditorView } from 'codemirror';
import { connectMarkdownScroll } from '../src/markdown-scroll';

function setup() {
  let frame = 0;
  let resize: ResizeObserverCallback;
  const frames = new Map<number, FrameRequestCallback>();
  const fonts = new EventTarget();
  class Pane extends EventTarget {
    scrollTop = 0;
    scrollHeight = 1000;
    clientHeight = 100;
    clientWidth = 400;
    clientTop = 0;
    ownerDocument = { fonts };
    measurements = 0;
    getBoundingClientRect() {
      return { top: 0 };
    }
    querySelectorAll() {
      this.measurements++;
      return [1, 10, 20, 30, 40].map((line) => ({
        dataset: { sourceStart: String(line), sourceEnd: String(line) },
        getBoundingClientRect: () => ({
          top: 20 * (line - 1) - this.scrollTop,
          bottom: 20 * line - this.scrollTop,
        }),
      }));
    }
    scrollTo(top: number) {
      this.scrollTop = top;
      this.dispatchEvent(new Event('scroll'));
    }
  }
  const source = new Pane();
  const preview = new Pane();
  const doc = Text.of(Array.from({ length: 50 }, () => 'Line'));
  const state = { doc };
  const editor = {
    scrollDOM: source,
    state,
    viewport: { from: 0, to: doc.length },
    documentPadding: { top: 0 },
    get documentTop() {
      return -source.scrollTop;
    },
    lineBlockAt(position: number) {
      const item = state.doc.lineAt(position);
      return { from: item.from, to: item.to, top: (item.number - 1) * 20, height: 20 };
    },
    lineBlockAtHeight(height: number) {
      return this.lineBlockAt(state.doc.line(1 + Math.floor(height / 20)).from);
    },
    requestMeasure() {},
  };
  const stubs = {
    ResizeObserver: class {
      constructor(callback: ResizeObserverCallback) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    },
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      frames.set(++frame, callback);
      return frame;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
  };
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries(stubs))
    Object.defineProperty(globalThis, key, { value, configurable: true });
  const lines: number[] = [];
  const connection = connectMarkdownScroll(
    editor as unknown as EditorView,
    preview as unknown as HTMLElement,
    (line) => lines.push(line),
  );
  function flush() {
    while (frames.size) {
      const batch = new Map(frames);
      for (const [id, fn] of batch) {
        if (frames.delete(id)) fn(0);
      }
    }
  }
  function dispose() {
    connection.dispose();
    for (const key of Object.keys(stubs)) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
  return {
    source,
    preview,
    connection,
    lines,
    fonts,
    flush,
    dispose,
    resize: () => resize([], {} as ResizeObserver),
  };
}

test('split scroll only uses anchors from committed compatible views', () => {
  const { connection, source, preview, lines, fonts, flush, dispose, resize } = setup();
  try {
    const original = { lines: 50 };
    connection.update('split', true, original, 100);
    flush();
    assert.equal(preview.measurements, 0, 'top alignment does not require a scan');
    source.scrollTo(180);
    flush();
    assert.equal(preview.scrollTop, 180);
    const initialMeasurements = preview.measurements;
    assert.equal(initialMeasurements, 1);
    connection.update('split', false, original, 100);
    connection.update('split', true, original, 100);
    flush();
    assert.equal(
      preview.measurements,
      initialMeasurements,
      'freshness alone does not invalidate layout',
    );

    connection.update('split', false, original, 100);
    preview.scrollTo(380);
    flush();
    assert.equal(source.scrollTop, 180);
    assert.deepEqual(lines, [10], 'stale preview lines do not replace the persisted source line');
    assert.equal(preview.measurements, initialMeasurements);
    connection.update('split', true, { lines: 51 }, 100);
    flush();
    assert.equal(source.scrollTop, 380, 'latest preview follows the author’s active pane');
    assert.equal(preview.measurements, initialMeasurements + 1);

    preview.clientWidth += 10;
    resize();
    flush();
    assert.equal(preview.measurements, initialMeasurements + 2);
    fonts.dispatchEvent(new Event('loadingdone'));
    flush();
    assert.equal(preview.measurements, initialMeasurements + 3);

    connection.update('source', false, null, 100);
    flush();
    source.scrollTo(900);
    flush();
    assert.equal(lines.at(-1), Infinity);
    assert.equal(preview.measurements, initialMeasurements + 3, 'the hidden preview is never measured');
  } finally {
    dispose();
  }
});
