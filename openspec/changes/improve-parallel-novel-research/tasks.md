## 1. Guidance and Discovery

- [x] 1.1 Expand the bound-novel main Agent guidance in `electron/worker.ts` with optional parallel research examples, direct-edit boundaries, asynchronous continuation, and report-use guidance while preserving explicit parent-controlled delegation.
- [x] 1.2 Update `start_task` and `wait_tasks` discovery metadata in `electron/agent/task-tools.ts` with natural-language terms for novel research, range-based checks, batch inventories, and report waiting.
- [x] 1.3 Add regression coverage for novel guidance and discovery terms, including checks that delegation remains optional and child tasks remain read-only.

## 2. Controlled Effectiveness Evaluation

- [x] 2.1 Prepare isolated baseline and treatment runs for both specified tasks using the same DeepSeek model, protocol, and maximum supported thinking option. Keep each book, Session, and data root separate from the originals.
- [x] 2.2 Record actual model dispatch, task acceptance and completion, full report delivery, parent requests, tool receipts, committed revisions, and elapsed time without logging manuscript or attachment text. Record equal-time progress checkpoints for the long-novel case.
- [x] 2.3 Review local manuscript copies against the requested plot outcomes and report delegation usefulness, correct delivery, completion status, latency, and resource use separately. The long-novel treatment observation was manually stopped at the 10-minute checkpoint after progress remained at 0/100 chapters at 5 minutes and 2/100 at 10 minutes; its terminal Run status was not observed. Both chapter-edit outputs were reviewed and failed at least one requested plot condition, so neither produced a correct target commit.
- [x] 2.4 Assess whether a reversed-order repeat was warranted. Do not repeat the live calls because the chapter-edit outputs failed plot-continuity acceptance and neither condition dispatched a child task, so the first pair did not provide an actionable latency comparison.

## 3. Completion Review

- [x] 3.1 Run the targeted delegation and discovery regression checks and validate the OpenSpec artifacts.
- [x] 3.2 Review the live results and document the decision. The prompt/discovery change did not trigger child tasks in the four trials and did not establish an end-to-end speedup. The two chapter-edit runs both left a continuity conflict, while the treatment also failed the chapter 66 glove requirement. Keep child attachment access and longer report delivery as separate follow-up designs if later evidence identifies either as a bottleneck.

## 4. First-turn Delegation Availability

- [x] 4.1 Bootstrap novel parent delegation and child focused-search/report tools, guide bounded searches and early reports, and retrieve delegated evidence without increasing quotas.
- [x] 4.2 Add regression coverage proving first-turn novel delegation and focused reading, ordinary-directory discovery, optional tool visibility, and the child read-only boundary.
- [x] 4.3 Run targeted type, test, formatting, and OpenSpec validation checks for first-turn availability and quota-aware report finalization.
- [x] 4.4 Run an isolated whole-book audit with the actual model and record the outcome. Four tasks were accepted and 13 child requests were dispatched, but all four children exhausted their budgets, no full report reached the parent, the Run was cancelled at the 3-minute observation limit, and the isolated book had zero commits. This failed probe does not establish successful report delivery or a speedup.
- [x] 4.5 Reserve the final permitted child request for `task_report`, add a regression proving read tools are removed for that turn, and keep all existing task quotas unchanged.
