## Context

Fiction Writer already separates model configuration, session model selection, thinking
capabilities, attachments, and request dispatch. The renderer currently exposes those concerns
as separate controls: the settings profile summary repeats model IDs, the model directory picker
renders capability details in every row, and the Harness composer places attachment, model,
thinking, and send controls below the textarea.

The existing model preference store is book-scoped browser storage. It persists a recent model and
per-session model picks, while the currently selected thinking option is held only in Harness
component state. The backend already receives the selected thinking option through `StartRun`, so
this change can persist the renderer preference without changing the worker, provider adapters, or
wire protocol.

The design must preserve the current minimum window of 760 × 540, independent Harness scrolling,
IME-safe Enter handling, attachment recovery, stale model rejection, and the existing rule that
unknown thinking capabilities fall back to the model default.

## Goals / Non-Goals

**Goals:**

- Make saved profile rows and model directory rows easier to scan by showing only the information
  needed for the immediate choice.
- Open model settings on the active vendor, then the first saved vendor, then DeepSeek when no
  saved profile exists, while preserving a user's explicit vendor choice during the current view.
- Place attachment, model/thinking, and send/stop controls inside one bordered composer field.
- Replace the two composer selects with one accessible model-and-thinking Popover using the exact
  configured model ID as its visible model label.
- Hide the visible Enter/Shift+Enter hint while retaining an accessible description for the
  textarea.
- Store one model-and-thinking selection per book, shared by every existing and new Session and
  restored on reentry or restart.
- Keep invalid, stale, or model-incompatible persisted thinking values from affecting dispatch.

**Non-Goals:**

- No changes to provider protocols, request payload mapping, worker validation, model capability
  discovery, or session persistence in the Electron backend.
- No model display-name registry; the composer uses the configured request model ID verbatim.
- No new thinking modes, opt-out switch, approval gate, validation gate, or safety policy.
- No change to attachment storage, attachment readback, message rendering, or session history
  semantics.
- No redesign of the rest of the settings page, top bar, chat transcript, or Codex reference
  source.

## Decisions

### 1. Store one Composer choice per book

Use the existing book-scoped local-storage key in `src/session-model-preferences.ts`. Its Composer
choice contains the exact `ModelReference` (configuration ID and model-entry ID) and optional
`thinkingOption`. There are no Session or per-model maps. Both existing and new sessions resolve
from that same choice. Selecting another model saves its identity and starts at its default;
selecting a thinking level saves the pair immediately.

Resolve against the currently enabled connection. A missing or nonmatching model uses its first
row, if any, with that row's default effort. Only an exact matching row with a stored value in
`thinking.options` can reuse that value. Defaulting for display does not write the record; if the
author returns to the old connection without choosing or sending in the other, the old choice
can apply again. Do not match a namesake on a different connection.

Keep the existing notion of a confirmed model for inline completion and Dreams as a single
book-level reference, without a Session ID or thinking option. Viewing fallback, opening history,
or editing a new draft alone does not confirm that model. Confirmation comes from explicit model
selection in an existing Session or a successfully started Run whose model has not been
superseded. Existing inline-completion visit pinning is unchanged.

Alternative considered: persist individual Session or model histories. Rejected because the author
wants the latest pair shared across the book, not independent choices or fallbacks per Session.

### 2. Use a native Popover for the combined model/thinking control

Implement the combined picker with the same native `popover="auto"` pattern already used by the
settings thinking editor. The trigger is a button with an accessible label and exact visible model
ID. The Popover contains two labelled choice groups: model entries and the current model's valid
thinking options. Model selection starts at the new row's default effort; thinking selection
updates the shared book preference immediately.

The Popover stays open while the user changes model and thinking level, so both choices can be made
without reopening it. Escape and outside interaction close it through native Popover behavior. The
control uses button/radio semantics rather than nested native `select` elements, giving Playwright
tests and keyboard users one stable surface.

Alternative considered: keep two native selects inside a toolbar. Rejected because it preserves the
current visual density problem and cannot present the requested combined summary button.

Alternative considered: use a modal dialog. Rejected because model and thinking selection are
transient, low-cost controls that should not interrupt the composer or require a full overlay.

### 3. Keep configuration data available, but remove it from the directory row presentation

`ModelDirectoryPicker` will render the model ID and selection state only. Directory limits,
thinking hints, and their source metadata remain in the directory result and continue flowing into
the existing form capability/limit calculations. The picker no longer presents those values as
row descriptions, so it is a selection surface rather than a capability report.

The saved profile list similarly renders the profile name, active status, and row actions only.
The editor remains the place for model IDs, limits, and thinking configuration.

Alternative considered: keep details behind a disclosure on every directory row. Rejected because
the requested interaction is specifically to remove the context-window and related copy from this
picker; the editor already provides the relevant configuration context.

### 4. Make the composer field the visual ownership boundary

Wrap the textarea, pending attachment chips, and bottom toolbar in one `.composer-field` element.
Errors, diagnostic IDs, missing-workspace notices, and the no-model warning remain outside that
border so they can grow vertically without making the input controls ambiguous.

The toolbar uses three zones:

```text
left: attachment                      right: model · thinking | send or stop
```

The model/thinking trigger may shrink and ellipsize its model ID at narrow widths, but its full
value remains in the accessible name/title. The send/stop control remains reachable at the
minimum window and uses an icon with an accessible text label. The visible keyboard hint is
removed; the same text is retained only as an accessible description via `aria-describedby`.

The existing attachment chips remain removable and continue to live only in the unsent draft until
submission. Moving them inside the field changes placement, not their state or persistence.

### 5. Preserve session request semantics

`send` captures the resolved model, thinking option, and attachments before creating a Session or
starting the Run. Confirming a successful start must not overwrite a book choice made while the
submission was pending. A running session can show the next message's new default model and
effort after a profile change without changing the parameters of its already accepted Run. The
no-model path remains editable and warns only after a send attempt; its combined control is
disabled instead of rendering two separate disabled controls.

## Risks / Trade-offs

- **Risk:** Persisted thinking data may refer to a model entry that was replaced or whose supported
  options changed. → **Mitigation:** pair every saved option with the exact model reference and
  validate against the current row before using it; fall back to `defaultOption`.
- **Risk:** The Popover can become too wide or clip at the minimum sidebar width. → **Mitigation:**
  use bounded width, inline overflow handling, native position fallback, and Playwright coverage at
  760 × 540 plus the allowed Harness width range.
- **Risk:** Moving the attachment list into the bordered field can reduce space for the textarea
  when many files are attached. → **Mitigation:** keep the attachment strip wrapping with a bounded
  max height/scroll behavior and retain the existing composer detail scroll budget.
- **Risk:** Replacing native selects may break existing tests or keyboard expectations. →
  **Mitigation:** use explicit labelled radio groups, stable accessible names, Escape/outside close,
  and update the existing E2E tests to exercise keyboard and pointer selection.
- **Risk:** Hiding the keyboard hint could reduce discoverability. → **Mitigation:** keep the hint
  in the accessible description and retain the documented Enter behavior; this change is an
  intentional visual-density trade-off requested for the Composer.
- **Risk:** Profile summaries with no visible model IDs make empty configurations less obvious. →
  **Mitigation:** keep the disabled connection-check title and the existing send-time warning, and
  make the empty state visible in the editor rather than the summary row.

## Migration Plan

No backend or Session-file migration is required. For old renderer preferences, recover the last
confirmed model, or the most recently added readable entry in the legacy recent-model record
when there is no confirmed model. Old per-session picks are not applied on open. Old records
contain no thinking value and use the active model's default. Rewrite the preferences lazily on
the next actual update. A renderer rollback may lose remembered selections rewritten in the new
format, but leaves configs, session history, and manuscripts intact.

## Open Questions

- None for the requested scope. The visible composer model label is explicitly the real configured
  model ID, and the visible keyboard hint is explicitly hidden.
