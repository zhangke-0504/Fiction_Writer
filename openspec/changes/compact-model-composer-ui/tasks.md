## 1. Preference Model

- [x] 1.1 Store one shared model-and-thinking choice per book in `src/session-model-preferences.ts`; read old confirmed/recent models without reviving per-session choices.
- [x] 1.2 Resolve the saved pair only against the exact model in the active connection; use the active first row/default effort when the selection is unavailable.
- [x] 1.3 Use the shared choice in Harness, preserve the submitted Run snapshot and newer choices across first send, and retain the confirmed book model for inline completion and Dreams separately from display-only defaults.
- [x] 1.4 Add Node regression coverage for legacy reads, persistence, book isolation, and stale model/effort fallbacks, including a same-named model on a different connection.

## 2. Settings Surface

- [x] 2.1 Change `src/Settings.tsx` so the initial vendor group resolves in the order active profile, first saved profile, then DeepSeek, while preserving an explicit vendor choice across category changes.
- [x] 2.2 Remove configured model IDs from saved profile summary rows while retaining active state, edit/delete/check actions, empty-profile behavior, and accessible labels.
- [x] 2.3 Update `src/settings-navigation.css` to keep profile rows compact and usable at the minimum window size after removing the summary subtitle.
- [x] 2.4 Update settings E2E coverage for active-vendor defaulting, first-saved-vendor fallback, DeepSeek empty-state fallback, explicit vendor retention, and model IDs remaining visible in the editor but not the list summary.

## 3. Model Directory Surface

- [x] 3.1 Simplify `src/ModelDirectoryPicker.tsx` rows to show model IDs and selection state only, removing capability-detail rendering while preserving search, refresh, multi-select, replacement, deduplication, and disabled-added behavior.
- [x] 3.2 Remove picker-only styling and prop plumbing that exists solely for directory capability descriptions, without changing the form's existing limit and thinking capability calculations.
- [x] 3.3 Update model-directory and settings E2E assertions to verify compact rows, retained form placeholders, thinking controls, stale discovery handling, and model replacement behavior.

## 4. Compact Composer

- [x] 4.1 Add a reusable model/thinking picker surface in the Harness renderer using a native Popover, labelled model and thinking choice groups, keyboard navigation, outside/Escape close, exact model IDs, and current-option summaries.
- [x] 4.2 Refactor the Composer markup in `src/Harness.tsx` so attachments, the combined model/thinking trigger, and send/stop control live inside one bordered input field, while errors and warnings remain outside it.
- [x] 4.3 Keep the existing send, stop, attachment removal, IME, Enter, Shift+Enter, retry, and Run snapshot semantics connected to the new controls; use one disabled combined control when no model is available.
- [x] 4.4 Hide the visible keyboard hint and add a visually hidden accessible description for the textarea; add or reuse an icon for the in-field stop state without removing accessible action names.
- [x] 4.5 Update `src/styles.css`, `src/ui.tsx`, and localized Harness/action messages for the compact field, bounded Popover, attachment wrapping, narrow widths, and Chinese/English accessible labels.

## 5. Composer Verification

- [x] 5.1 Update Composer, session-profile, provider-thinking, attachment, workspace-layout, viewport-scrolling, and markdown-workspace E2E tests to use the combined control and Popover semantics.
- [x] 5.2 Cover sharing the model and thinking pair across sessions and reentry/restart, stale options, and switching the enabled profile via Settings while a Run is still active.
- [x] 5.3 Add narrow-window and multi-attachment assertions that the input, Popover, attachment removal, and send/stop actions remain reachable without page-level scrolling.
- [x] 5.4 Capture dark/light screenshots or bounding-box assertions for the settings summary, model directory, and compact Composer at desktop and minimum supported sizes.

## 6. Validation

- [x] 6.1 Run focused Node regression tests for model preferences, thinking capabilities, profiles, and model directory behavior.
- [x] 6.2 Run the affected Playwright desktop specs and confirm no existing accessibility or viewport-scrolling assertions regress.
- [x] 6.3 Run `npm run typecheck`, `npx prettier --check` on touched TypeScript/CSS/spec files, and `openspec validate --all --strict`.
