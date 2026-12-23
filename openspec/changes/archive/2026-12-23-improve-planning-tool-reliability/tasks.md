## 1. Make optional write attribution resilient

- [x] 1.1 Add `runAgent` tests for valid writes with missing, empty, overlong and more-than-eight attribution entries, plus mixed valid and invalid entries.
- [x] 1.2 Adjust only the `book_apply_changes` taskFindings input schema and post-commit item handling so unusable attribution is ignored while valid writes and valid sibling attribution remain effective.
- [x] 1.3 Verify stale revision and malformed material operations still follow existing write failure behavior when attribution is also present.

## 2. Correct planning finding identity and answer state

- [x] 2.1 Add task-report regression tests for a previously qualified finding followed by wrong-version, background, secondary and unknown answers, plus explicit same-point findingId confirmation.
- [x] 2.2 Update planning answer qualification to use the current answer fields or the exact referenced finding without borrowing qualification from a deduplicated older item.
- [x] 2.3 Separate normalized claim identity from source-fragment identity so independent claims from one fragment remain addressable and the same claim with another supported locator reuses its findingId.
- [x] 2.4 Return per-finding source kind, applicability and qualification in mixed report receipts and test that IDs map to their own classifications.

## 3. Make accepted findings readable through the tool

- [x] 3.1 Raise the `read_task_report` planning-finding limit to 8,192 and document retrying an indexed finding with a larger limit when no complete entry fit.
- [x] 3.2 Add a regression using the 4,132-unit finding and verify it reaches the parent within the existing context budget without re-running the child or acknowledging an index as a delivered finding.
- [x] 3.3 Cover a request where the finding cannot fit the current parent context and verify the ID remains available for a later read.

## 4. Match attribution within Markdown blocks

- [x] 4.1 Use the existing GFM Markdown parser to associate a saved quote and citation within the same semantic block after a real document commit.
- [x] 4.2 Test same-paragraph soft wraps, adjacent list items, adjacent table rows, headings, block quotes, code fences, and later edits that retain or remove the attributed passage.

## 5. Update Skill guidance and verify the change

- [x] 5.1 Revise `generate-novel` guidance to offer early useful findings, nearby-source review when useful, and batching when evidence is ready without prescribing mandatory delegation, waiting or write sizes.
- [x] 5.2 Fix the four test-only strict TypeScript errors identified by the handoff package and confirm changed test files pass the same strict check.
- [x] 5.3 Run relevant Node and Electron tests, application typecheck, build, Prettier on touched files, and `openspec validate --all --strict`.
