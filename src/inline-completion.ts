import { isolateHistory } from '@codemirror/commands';
import { EditorSelection, Prec, StateEffect, type Text } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type ViewUpdate } from '@codemirror/view';
import {
  inlineCompletionLimits,
  inlineCompletionMethods,
  type InlineCompletionRequest,
} from '../shared/inline-completion';
import { api } from './bridge';

const idleMs = 500;
const accepted = 'input.complete.inline-writing';
type Suggestion = { position: number; text: string };
const showCompletion = StateEffect.define<Suggestion | null>();
const clippedSurrogate = /^[\udc00-\udfff]|[\ud800-\udbff]$/gu;

class GhostText extends WidgetType {
  constructor(private readonly text: string) {
    super();
  }

  get lineBreaks() {
    return this.text.split('\n').length - 1;
  }

  toDOM(view: EditorView) {
    const span = view.dom.ownerDocument.createElement('span');
    span.className = 'cm-inline-writing-suggestion';
    span.setAttribute('aria-hidden', 'true');
    span.textContent = this.text;
    return span;
  }
}

export function inlineCompletion(model: InlineCompletionRequest['model']) {
  return Prec.high(
    ViewPlugin.fromClass(
      class {
        decorations = Decoration.none;
        private suggestion?: Suggestion;
        private timer?: ReturnType<typeof setTimeout>;
        private requestId?: string;
        private compositionBase?: Text;

        constructor(private readonly view: EditorView) {}

        update(update: ViewUpdate) {
          if (
            update.docChanged ||
            update.focusChanged ||
            !update.startState.selection.eq(update.state.selection)
          )
            this.clear();
          if (
            update.docChanged &&
            update.transactions.some((transaction) => {
              return transaction.isUserEvent('input') && !transaction.isUserEvent(accepted);
            })
          )
            this.schedule();
          for (const transaction of update.transactions) {
            for (const effect of transaction.effects) {
              if (!effect.is(showCompletion)) continue;
              this.clear();
              const suggestion = effect.value;
              if (suggestion) {
                this.suggestion = suggestion;
                this.decorations = Decoration.set([
                  Decoration.widget({ widget: new GhostText(suggestion.text), side: 1 }).range(
                    suggestion.position,
                  ),
                ]);
              }
            }
          }
        }

        private caret(allowCompositionToSettle = false) {
          const { state } = this.view;
          const { main, ranges } = state.selection;
          if (
            this.view.hasFocus &&
            !state.readOnly &&
            !this.compositionBase &&
            (allowCompositionToSettle || !this.view.compositionStarted) &&
            ranges.length === 1 &&
            main.empty
          )
            return main.head;
        }

        private schedule() {
          // CodeMirror can still report composing during the native compositionend callback.
          if (this.caret(true) === undefined) return;
          clearTimeout(this.timer);
          this.timer = setTimeout(() => {
            this.timer = undefined;
            void this.suggest();
          }, idleMs);
        }

        private async suggest() {
          const position = this.caret();
          if (position === undefined) return;
          const { state } = this.view;
          const before = state
            .sliceDoc(Math.max(0, position - inlineCompletionLimits.before), position)
            .replace(clippedSurrogate, '');
          const after = state
            .sliceDoc(position, Math.min(state.doc.length, position + inlineCompletionLimits.after))
            .replace(clippedSurrogate, '');
          if (!before.trim() && !after.trim()) return;
          const id = crypto.randomUUID();
          const request: InlineCompletionRequest = { id, model, before, after };
          this.requestId = id;
          try {
            const text = await api.request<string | null>(inlineCompletionMethods.suggest, request);
            if (this.requestId !== id) return;
            this.requestId = undefined;
            if (text && this.caret() === position && this.view.state.doc === state.doc)
              this.view.dispatch({ effects: showCompletion.of({ position, text }) });
          } catch {
            if (this.requestId === id) this.requestId = undefined;
          }
        }

        private clear() {
          clearTimeout(this.timer);
          this.timer = undefined;
          if (this.requestId) {
            const id = this.requestId;
            this.requestId = undefined;
            void api.request(inlineCompletionMethods.cancel, { id }).catch(() => {});
          }
          this.suggestion = undefined;
          this.decorations = Decoration.none;
        }

        dismiss() {
          if (!this.suggestion && this.requestId === undefined && this.timer === undefined) return false;
          this.view.dispatch({ effects: showCompletion.of(null) });
          return true;
        }

        accept() {
          const suggestion = this.suggestion;
          if (!suggestion || this.caret() !== suggestion.position) return false;
          const { position, text } = suggestion;
          this.view.dispatch({
            changes: { from: position, insert: text },
            selection: EditorSelection.cursor(position + text.length),
            annotations: isolateHistory.of('full'),
            userEvent: accepted,
            scrollIntoView: true,
          });
          return true;
        }

        startComposition() {
          this.compositionBase = this.view.state.doc;
          this.dismiss();
        }

        finishComposition() {
          const base = this.compositionBase;
          this.compositionBase = undefined;
          if (base && !base.eq(this.view.state.doc)) this.schedule();
        }

        blur() {
          this.compositionBase = undefined;
          this.dismiss();
        }

        destroy() {
          this.clear();
        }
      },
      {
        decorations: (plugin) => plugin.decorations,
        eventObservers: {
          compositionstart() {
            this.startComposition();
          },
          compositionend() {
            this.finishComposition();
          },
          blur() {
            this.blur();
          },
        },
        eventHandlers: {
          keydown(event) {
            if (
              event.isComposing ||
              event.keyCode === 229 ||
              event.shiftKey ||
              event.ctrlKey ||
              event.metaKey ||
              event.altKey
            )
              return false;
            if (event.key === 'Tab' && !event.repeat) return this.accept();
            return event.key === 'Escape' && this.dismiss();
          },
        },
      },
    ),
  );
}
