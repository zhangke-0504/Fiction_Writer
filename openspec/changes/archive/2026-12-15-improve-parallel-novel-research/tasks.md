## 1. Guidance and Discovery (Historical)

- [x] 1.1 Expand the bound-novel main Agent guidance with optional parallel research examples, direct-edit boundaries, asynchronous continuation, and report-use guidance while preserving explicit parent-controlled delegation.
- [x] 1.2 Update `start_task` and `wait_tasks` discovery metadata with natural-language terms for novel research, range-based checks, batch inventories, and report waiting.
- [x] 1.3 Add regression coverage for novel guidance and discovery terms, including checks that delegation remains optional and child tasks remain read-only.

## 2. Controlled Effectiveness Evaluation (Historical)

- [x] 2.1 Prepare isolated baseline and treatment runs for both specified tasks using the same DeepSeek model, protocol, and thinking option. Keep each book, Session, and data root separate from the originals.
- [x] 2.2 Record actual model dispatch, task acceptance/completion, full report delivery, parent requests, tool receipts, committed revisions, and elapsed time without logging manuscript text.
- [x] 2.3 Review isolated manuscript copies against requested outcomes and report correctness, completion, latency, and resource use separately. Early observations were test-censored or failed plot acceptance and did not establish speedup.
- [x] 2.4 Assess whether reversed-order repeats were warranted; preserve censored trials as incomplete rather than child failures.

## 3. Completion Review (Historical)

- [x] 3.1 Run the targeted delegation/discovery regression checks and validate the OpenSpec artifacts.
- [x] 3.2 Record that early prompt/discovery changes did not establish end-to-end speedup; later quota and report probes expanded the investigation.

## 4. First-turn Delegation Availability (Historical)

- [x] 4.1 Bootstrap novel parent delegation and child focused-search/report tools, guide bounded searches and early reports, and retrieve delegated evidence.
- [x] 4.2 Add regression coverage for first-turn novel delegation and focused reading, ordinary-directory discovery, optional tool visibility, and the child read-only boundary.
- [x] 4.3 Run targeted type, test, formatting, and OpenSpec validation checks for first-turn availability and quota-aware report finalization.
- [x] 4.4 Run an isolated whole-book audit with the actual model and record budget failures, report delivery, external cancellation, and commits separately.
- [x] 4.5 Reserve the final permitted child request for `task_report` and add a regression proving the former quota behavior; later quota removal superseded this behavior.

## 5. Shared Child-Agent Loop and Run-Scoped Reports (Historical)

- [x] 5.1 Remove per-task and per-Run request, read, elapsed-time, concurrent-task, and accepted-task-count ceilings from `RunTasks`; retain diagnostic counters and remove quota-only report finalization.
- [x] 5.2 Give child Agents the shared 200-round loop window and bound-novel progress continuation; preserve parent-Run cancellation/join behavior.
- [x] 5.3 Extend `task_report` to append optional detailed content across progress calls into a private Run-scoped report store.
- [x] 5.4 Add `read_task_report` paging for parent Agents; preserve actual sent ranges and clean the report store after child join at Run close.
- [x] 5.5 Update parent and child instructions for shared loop behavior and paged reports while retaining explicit parent write ownership.
- [x] 5.6 Add unit coverage for former task limits, shared round termination, bound-novel continuation, and first-turn tool ordering.
- [x] 5.7 Add unit and E2E coverage for report append, paging, projection, delivery accounting, tool availability, and Run cleanup.
- [x] 5.8 Run the Node regression suite, typecheck, targeted E2E, formatting, and strict OpenSpec validation for the then-current implementation.

## 6. Real Model Verification (Historical)

- [x] 6.1 Create isolated data roots and Sessions; use the supplied《一之城》outline and copied《星锋纪元》books without modifying originals.
- [x] 6.2 Record the narrow DeepSeek smoke that completed two children and fully delivered both reports; classify the capped repeat as censored.
- [x] 6.3 Record the historical short《星锋纪元》第66–68章 pair and classify the treatment cancellation as test-censored.
- [x] 6.4 Run the historical DeepSeek whole-book pair and isolated Gemini/GPT checks; record provider failures and incomplete observations without treating external stops as child failures.
- [x] 6.5 Reconcile historical evidence; no early long-novel or chapter-edit pair established speedup.

## 7. Child Stream Recovery and Uncensored Real-Case Reruns (Historical; scope now reverted)

- [x] 7.1 Add the bounded child-turn retry for eligible Provider stream failures. This task is accepted as historical work but is out of the narrowed retained scope and must be reverted.
- [x] 7.2 Add retry-specific regression coverage. This task is accepted as historical work but is out of the narrowed retained scope and must be reverted.
- [x] 7.3 Remove time/no-progress cancellation from the live E2E runner. This task is accepted as historical work but is out of the narrowed retained scope and must be reverted.
- [x] 7.4 Run targeted tests, typecheck, formatting, and strict OpenSpec validation for the then-current retry and observation changes.
- [x] 7.5 Run the matched 50-chapter《一之城》pair. Both runs reached 50 chapters and ended naturally; the treatment was slower and did not establish speedup.
- [x] 7.6 Run the matched《星锋纪元》第66–68章 baseline/treatment investigation using `ds_for_test` / `deepseek-flash`, the same prompt, and frozen book copies. Accepted as passed because the investigation revealed actionable implementation problems; the treatment was author-stopped and did not reach a natural terminal state.
- [x] 7.7 Reconcile the evidence. Accepted as passed for identifying the request/commit imbalance, missing full report delivery, child read-only boundary, and repeated research windows. Do not claim treatment completion or speedup.

## 8. Narrow Scope and Selective Restoration

- [x] 8.1 Restore main-Agent delegation guidance, discovery metadata, and first-turn task-tool exposure to the behavior represented by `beaacf47daf7516e3ddfadc7598f3ba117aab291`, without resetting the worktree to that commit.
- [x] 8.2 Retain removal of child-specific request/read/time/concurrency/task-count/report-size ceilings, Run-scoped paged reports, shared loop behavior, and parent-Run cleanup; retain the child read-only and parent-write boundaries.
- [x] 8.3 Revert the child-only application-level Provider stream retry loop and retry-only diagnostics/tests; retain existing bound-novel main-Agent same-round recovery.
- [x] 8.4 Revert live E2E runner cancellation-policy changes that are outside the retained constraint-removal scope; keep the 7.6/7.7 run evidence in the design artifact.
- [x] 8.5 Update tests to cover only retained constraint removal/report paging and existing explicit delegation behavior; remove assertions for reverted proactive activation and retries.
- [x] 8.6 Run focused Node regression checks, typecheck, delegated-task E2E, formatting, and `openspec validate --all --strict` after the code restoration.
