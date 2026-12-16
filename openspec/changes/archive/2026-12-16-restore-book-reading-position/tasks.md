## 1. Per-Book Reading Position Persistence

- [x] 1.1 Create `src/book-reading-position.ts` to read, validate, cache, save, and forget per-book reading positions (`{ doc: DocRef, viewportLine?: number }`) under `localStorage` key `fiction-writer.reading-position.<bookId>`, encoding bottom-of-document `Infinity` safely and ignoring invalid or corrupted records
- [x] 1.2 Wire `forgetBookReadingPosition` into `src/Library.tsx` alongside `forgetBookModelPreferences` when `book.purge` succeeds or `completedBookDeletions` is processed, while preserving records on move-to-trash or failed purge

## 2. Markdown Scroll Line Observation and Restoration

- [x] 2.1 Extend `connectMarkdownScroll` in `src/markdown-scroll.ts` to report logical viewport line changes via an optional callback and expose a one-shot `restoreLine(line)` method that clamps out-of-range lines, supports `source`, `split`, and `preview` modes (including deferred preview rendering and CodeMirror viewport measurement correction), suppresses scroll feedback loops, and does not focus the editor or alter selection
- [x] 2.2 Update `src/MarkdownWorkspace.tsx` to accept optional `initialLine` and `onLineChange` props, triggering one-shot viewport restoration once the document content is ready and forwarding scroll line updates for the active document

## 3. Workspace Initialization, Lifecycle Flush, and Fallback

- [x] 3.1 Update `src/Workspace.tsx` to lazily initialize `selection` from `readBookReadingPosition(bookId)` (defaulting to `{ type: 'book', id: bookId }` when no valid record exists) and track a one-shot pending restore target `{ doc, line }` in a ref so reopening a book lands directly on the saved page without flashing Basic Information
- [x] 3.2 Persist navigation and viewport line changes in `src/Workspace.tsx` using debounced writes (~300ms) while scrolling, omitting `viewportLine` on asset list views, and flushing synchronously on document selection changes, returning to library, component unmount, and window `pagehide`/`beforeunload` events
- [x] 3.3 Update the saved reading position when `Workspace.tsx` falls back from a deleted or missing document to Basic Information or the corresponding asset list, without overwriting the saved record during initial loading

## 4. Tests and Verification

- [x] 4.1 Add unit tests in `tests/book-reading-position.test.ts` covering round-trip persistence, per-book isolation, invalid or corrupted record recovery, bottom-of-document encoding, and forgetting records
- [x] 4.2 Add E2E tests in `tests/e2e/reading-position.spec.ts` covering restoring chapters, asset details/lists, and outline across returning to the library and app restarts, restoring viewport line across Markdown modes and window/sidebar widths without autofocusing the editor, clamping shortened documents, falling back when saved documents are deleted, keeping library rows free of extra progress labels, and clearing saved positions on permanent trash purge
- [x] 4.3 Run `openspec validate --all --strict`, `npm run typecheck`, `npm test`, `npm run test:e2e`, and `npx prettier --check` on touched files to verify all checks pass without regressions
