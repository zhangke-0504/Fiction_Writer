# Verification

## Local behavior

- `npm run build` and `npm run typecheck` passed.
- `npm test`: 782 passed, 1 skipped, no failures.
- Targeted Electron suite (`task-delegation.spec.ts`, `session-attachments.spec.ts`): 15 passed. The Messages, Chat, and Responses fixtures exercised a parent query overlapping two children, a compact source handoff on an existing request, and a follow-up task while a prior child remained active. Tests also covered source data isolation, targeted waits, report paging, parent cancellation, and parent-owned revisioned edits.
- Prettier and `openspec validate --all --strict` passed. The isolated preflight prepared a fresh book and a frozen copy, selected the same model/protocol on both builds, and did not start a live model request.

## Live comparison

- Baseline: `dev` at `fc606fe0ef50e9ce2dfe2c1d9f4d4645ce599dec`. Treatment: the implemented `new_test` working tree. Separate build fingerprints were confirmed.
- `ds_for_test` / `deepseek-flash`, Messages, `max`, serial isolated Runs; exact requests from `design.md`, no extra delegation hints or continuations. Common observation window: 30 minutes per Run. A cutoff is not a natural terminal result.
- Local evidence root: `data/state/delegated-research-ab-20261221-162532-352/`. This directory is ignored and may contain private inputs and artifacts. Share only reviewed summaries and Run IDs, not the underlying files.

### A. Public research and 200 chapter plans

| Metric                                                    |      `dev` | `new_test` |
| --------------------------------------------------------- | ---------: | ---------: |
| Natural Run duration                                      | 4m 58.667s | 6m 52.361s |
| Parent / child model dispatches                           |     31 / 0 |     47 / 0 |
| Accepted tasks / overlapping parent lookups               |      0 / 0 |      0 / 0 |
| Usable plans linked by Writer's outline index             |        200 |        200 |
| Saved subjects / clues                                    |    25 / 18 |    22 / 16 |
| Saved Marvel citations with observed source-text dispatch |         15 |          6 |
| First commit                                              | 1m 29.560s | 1m 51.662s |

Runs: `e7690306-3b2c-4e2d-bf95-4a1bf1c01821` / `e3986853-db51-413d-9944-a881e9d400fd`. Neither model discovered `start_task` or had it in an actual request tool declaration. Both Runs completed naturally; neither demonstrates delegated research, and the treatment was 1m 53.694s slower with different material and source coverage. This pair does not establish a speedup or attribute the difference to child execution. The structural confirmation used the existing outline parser, not a count of Markdown headings or empty directory entries.

### B. Local plot correction around Chapters 66–68

| Metric                                              |      `dev` | `new_test` |
| --------------------------------------------------- | ---------: | ---------: |
| Natural Run duration                                | 8m 14.696s |  8m 9.376s |
| First exact source dispatched from a target chapter |     1.471s |     1.508s |
| First chapter commit                                | 6m 47.515s | 3m 31.580s |
| Parent / child model dispatches                     |     69 / 0 |     71 / 0 |
| Successful main book read calls                     |         71 |         59 |
| Accepted tasks / overlapping parent lookups         |      0 / 0 |      0 / 0 |
| Chapters with saved body changes                    | 66, 67, 68 | 66, 67, 68 |
| Other changed story materials                       |          1 |          1 |

Runs: `d8b7e11e-5ebb-4d42-8b13-631e0682e708` / `9367187b-d13c-4569-a2d6-1548fb5a2164`. The copied body diffs are localized to the three chapters. Targeted review found the gauntlet separation and Thanos's escape in the Chapter 66 edits; Chapter 68 retains the group's confrontation with Thanos. This is a check of the requested sequence and scope, not an equivalence rating or a full-book continuity audit. Both branches completed naturally and the frozen source inputs were unchanged.

The treatment first had `start_task` actually declared at 7m 23.401s, after its first chapter commit, and never called it. The first commit was 3m 15.935s earlier, but the whole Run was only 5.320s shorter. The first target source arrived at essentially the same time. With zero child dispatches, none of those differences demonstrates a delegation speedup.

## Conclusion

The opt-in live suite finished both comparisons (all four Runs finished naturally). The local fixtures verify concurrent delegation and timely handoff when a model chooses the tool. The two original prompts did not trigger any real delegation, so the intended effect on real task initiation, parallelism, or end-to-end throughput was **not observed**. In A the tool was never declared; in B it was declared only after the first write. These are observations from one pair per case, not a general throughput estimate. A focused follow-up can test earlier tool visibility without automatic task creation or any change to the write boundary.

## Follow-up: Declare `start_task` in the first request

- The `new_test` follow-up changes only initial book-scoped tool visibility. The 408-file build comparison changed the worker and its source map only. The prior `new_test` Runs supply the historical comparison, not a new repetition of `dev`.
- The same original prompts, frozen attachment and manuscript fingerprints, `ds_for_test` / `deepseek-flash` Messages `max`, and 30-minute observation window were selected. The separate preflight passed both cases without a model dispatch.
- Local verification: 29 targeted Node tests, 16 Electron delegation tests (including first-response execution, a no-call response, a truncated call and disabled delegation), typecheck and strict OpenSpec validation passed. The production change did not alter the parent or child instructions, task execution, summary budgets or writes.
- Evidence: `data/state/delegated-research-early-start-20261221-171403-841/` (local private inputs and diagnostics; do not publish that directory).

### A. Public research and outline delivery

| Metric                                            |       On-demand control | Available from the first request |
| ------------------------------------------------- | ----------------------: | -------------------------------: |
| Natural Run duration                              |              6m 52.361s |                       6m 42.460s |
| Parent / child model dispatches                   |                  47 / 0 |                          51 / 79 |
| Accepted tasks / overlapping parent lookup calls  |                   0 / 0 |                           2 / 60 |
| First parent-facing summary / first write         | No summary / 1m 51.662s |          2m 45.084s / 3m 50.291s |
| Usable chapter plans                              |                     200 |                              200 |
| Saved subjects / clues                            |                 22 / 16 |                          26 / 21 |
| Saved Marvel citations with observed source reads |                       6 |                               14 |

Control `e3986853-db51-413d-9944-a881e9d400fd`; early visibility `47067621-1d34-4003-82eb-766c5220661c`. The main Agent's first request declared `start_task`; it accepted two tasks about 12s into the Run. Their directly observed page fingerprints were disjoint from each other (45 / 92 distinct pages) with some overlap with the parent's reads. One task completed and its compact terminal summary reached an actual parent dispatch before writing began. The other was still running when the parent finished and was cancelled; no detailed report was dispatched for either. All 14 cited pages had also been read by the parent, and children had read 5 of those; none is traceable to a child-only page. That does not rule out help locating sources, but does not establish adoption of the child's report. The 9.901s elapsed difference comes from one historical pair with different coverage and 130 versus 47 model dispatches; it is not evidence of a reliable speed or cost gain.

### B. Chapter 66–68 revision

| Metric                                              | On-demand control | Available from the first request |
| --------------------------------------------------- | ----------------: | -------------------------------: |
| Natural Run duration                                |         8m 9.376s |                       3m 42.980s |
| First exact source dispatched from a target chapter |            1.508s |                           1.105s |
| First chapter commit                                |        3m 31.580s |                       2m 38.671s |
| Parent / child model dispatches                     |            71 / 0 |                           43 / 0 |
| Successful main book read calls                     |                59 |                               38 |
| Accepted delegated tasks                            |                 0 |                                0 |
| Chapters with saved body changes                    |        66, 67, 68 |                       66, 67, 68 |
| Other changed story materials                       |                 1 |                                0 |

Control `9367187b-d13c-4569-a2d6-1548fb5a2164`; early visibility `a402a17c-8ddb-4c3b-9921-335a212555fd`. The first request declared `start_task` but never called it. The saved copies contain targeted changes around the gauntlet remaining on Earth and Thanos escaping; the garden pursuit and confrontation remain in Chapter 68. Chapter bodies outside 66–68 did not change. The older run also changed one subject, which the follow-up left alone. The 4m 26.396s wall-clock reduction happened without a child, so it is not a delegation gain. Both exact-input follow-up cases finished naturally and the pre-existing frozen inputs were unchanged.

### Follow-up conclusion

Earlier declaration was sufficient for actual voluntary, concurrent public research on the outline prompt in this trial; it did not cause gratuitous delegation on the chapter-edit prompt. The experiment showed an early handoff and distinct child reads, but did not establish savings at comparable coverage. To test efficiency next, count research that changes the next parent decision or supplies a verified citation in the saved work, not extra pages or tasks. The first request tool was the only product variable changed; these are single observations with a historical control and can differ due to the provider/model path and saved scope.

## Follow-up: Measure which child findings entered saved materials

Only the public-research outline case was rerun, from the earlier early-visibility Run's frozen attachment and unchanged author prompt. Both used `ds_for_test` / `deepseek-flash`, Messages `max`, and the same 30-minute observation policy. The earlier Run did not have the optional adoption signal, so its measured adoption count is **not available**, not zero. The local fixtures verified optional attribution in Messages, Chat and Responses, with task handoff joined to a successful material revision, no attribution on failed/unchanged or unsupported saves, and no content in diagnostics or receipts.

| Metric                                                                | Earlier first-turn visibility | Focused questions, early findings, optional attribution |
| --------------------------------------------------------------------- | ----------------------------: | ------------------------------------------------------: |
| Natural Run duration                                                  |                    6m 42.460s |                                             10m 27.554s |
| Parent / child model dispatches                                       |                       51 / 79 |                                                87 / 369 |
| Accepted tasks / completed tasks                                      |                         2 / 1 |                                                   4 / 2 |
| Successful parent / child web fetches                                 |                      44 / 159 |                                                13 / 445 |
| First summary in a parent request                                     |                    2m 45.084s |                                               1m 0.091s |
| Progress / terminal summaries sent                                    |                         0 / 1 |                                                   6 / 2 |
| Time in explicit waits                                                |                            0s |                                              1m 50.022s |
| Usable chapter plans                                                  |                           200 |                                                     200 |
| Saved subjects / clues                                                |                       26 / 21 |                                                 12 / 10 |
| Saved Marvel citations with actual source text dispatched             |                            14 |                                                      12 |
| Distinct tasks with explicit attributable findings in final materials |                 Not available |                                              **0 of 4** |

Control `47067621-1d34-4003-82eb-766c5220661c`; follow-up `870b4844-bdf6-48dc-aecc-615fc4f8aed6`. Both ended naturally. One saved Marvel citation was seen only on the child lane, and the task involved had a summary sent to a parent request, but this does not bind a particular finding to the saved claim. There was no `task.finding_committed` event. The observed count means no confirmed attribution, not proof that the parent ignored all reports or that no source was helpful. Two of the four children were still active when the main Run closed and were cancelled normally.

The first handoff was earlier and the parent fetched fewer pages, but the children fetched more and total main/child dispatches increased from 130 to 456. This run was 3m 45.094s slower, with different (smaller counted) material and citation coverage; it does not demonstrate a speed or saved-finding gain. No additional live revision experiment was run because its outputs do not answer the material-adoption question. Evidence root `data/state/delegated-research-adoption-20261221-174321-165/` is private and ignored. Do not publish the local inputs, outputs or diagnostics.

Final local checks: the lower-concurrency full Node regression finished with 784 passed and 1 skipped, and the focused Electron regression passed all 16 tests. Default parallel Node runs exposed timing failures in the Windows temporary-file/history checks and the report paging fixture's fixed 10 ms wait. The filesystem cases passed in isolation, and the paging fixture now awaits the actual report append. Typecheck, Prettier and strict OpenSpec validation passed.

## Small diagnostic: distinguish adoption, attribution, and retention

The same isolated test case was run twice using `ds_for_test` / `deepseek-flash`, Messages `max`. One child reads a synthetic test page for the exact signal ID and validity rule of a fictional gate; the main Agent is asked to save one subject card but is not told to include the optional attribution field. The test uses an instrumented copy of the build, not production hooks. Observations record only stage flags, opaque IDs and revision joins. The main Agent did not read the page in either trial; the page was fetched once, by the child, and the exact finding and source were actually dispatched in the child's summary. Both final cards contain the flag value, rule and source, and both Runs ended naturally.

| Run                                    | Summary dispatched | Cited fact committed | Adoption and attribution outcome                                                                                                                                                                                                                             |
| -------------------------------------- | -----------------: | -------------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `1a1ced17-5aa7-4030-ba92-b75f5138f9f0` |             6.463s |              12.273s | First save attempted attribution but was rejected before writing, with one unknown top-level argument. The retry omitted attribution, committed the fact, and the cited passage remained. The original probe did not record which top-level key was unknown. |
| `4670e6a1-3d5a-48d8-a4ab-8645be6cb330` |             6.024s |              13.102s | Attribution was correctly placed on the operation; both the finding and its attribution were confirmed on the final saved revision.                                                                                                                          |

The second trial also exposed a benchmark false negative: the test compared a redacted revision in `task.finding_committed` (16 characters) to a raw file revision (64 characters). The two diagnostic events share the same redacted document and revision in the same write call. For the recorded one-card trial, the test-only commit observation established that the same call saved the actual final revision. The corrected counter associates a pre-redaction credit from the isolated build with the final revision, and independently joins the two redacted diagnostic events by boot, Run, call, document and revision. It leaves final attribution unavailable when this evidence is absent. The earlier 200-chapter Run was checked separately and still has no `task.finding_committed` event; the small diagnostic does not establish which path its uncredited findings took.

Validation: both small live trials completed; rechecking their saved copies and reviewed events yielded 0 and 1 final attributed child respectively. The corrected counter passed the redaction regression and an isolated instrumented-build fixture with one actual saved/attributed result. The larger test's adoption preflight, typecheck, and 24 targeted Node regressions passed. The larger live benchmark was not repeated. Private evidence roots: `data/state/delegated-finding-diagnostic-20261221-183024-331/` and `data/state/delegated-finding-diagnostic-20261221-183246-071/`.

## Small retest: explicit attribution placement (2026-12-22)

Only the model-facing guidance changed. The main prompt and the `book_apply_changes` description now say to put the optional array at `operations[].taskFindings`, alongside that operation's `body` or `append`, and not at the root. No schema, execution, or attribution rule changed. Two sequential repetitions of the same synthetic one-card case used the same `ds_for_test` / `deepseek-flash` Messages `max` configuration. The diagnostic confirmed both instructions were present in the actual parent requests.

| Run                                    | Natural Run duration | First save                                                    | Final attribution |
| -------------------------------------- | -------------------: | ------------------------------------------------------------- | ----------------: |
| `8675fc7b-6a50-497c-a81f-e5ebd2562237` |              12.216s | Nested attribution; fact committed without argument rejection |           1 child |
| `8ffb17f2-ac1a-41be-9fbc-c861c413208d` |               9.684s | Nested attribution; fact committed without argument rejection |           1 child |

The source was fetched once by the child in each trial, never by the main Agent. Both final cards retained the finding and source. One trial subsequently refined its card in a write without another attribution declaration; the original credit remained tied to the final document. First-save attribution rejection was seen in one of the two previous diagnostic repetitions and in neither retest. The small samples do not establish a stable failure rate or performance gain on the larger outline workload. No larger live case was rerun. Local evidence root: `data/state/delegated-finding-placement-20261222-095340-498/`.

## Planning research bugfix: local verification (2026-12-22)

- The planning-only scripted fixture demonstrates real overlapping parent and child fetches, incremental evidence, same-report completion, no child lookup after closure (even if proposed in the same response), and partial delivery when official search fails. It also exercises stable evidence retrieval after a notice changes, source excerpts from the actual projected handoff, an index that cannot earn credit, and a cited outline commit without a parent re-fetch. The safe event join distinguishes a dispatched finding from optional attribution on a real and retained save.
- Node suite (concurrency 4): 789 passed, 1 skipped. The first run hit a transient Windows temporary-directory rename failure in the attachment fixture; the repeated full suite passed. Targeted Electron delegation and attachment tests: 17 passed after updating the older expectation for broad book delegation guidance to check the narrowed scope.
- Build, typecheck, touched-file Prettier and strict OpenSpec validation passed. A three-build local preflight for the outline scenario confirmed the selected Messages / max configuration and isolated empty books with the frozen attachment, without dispatching a model. These fixtures do not establish live-model adoption or speed.

### First live attempt and a handoff correction

The first outline-only series used the frozen original attachment and prompt, three isolated builds, and `ds_for_test` / `deepseek-flash` (Messages `max`). Before-fix `new_test` (Run `819b4eef-e595-4d3d-a5b7-62e64d063fdc`) finished in 9m20.357s with 200 indexed plans and four distinct attributed child tasks in the final revisions. Scoped treatment Run `2f6abd40-2cd9-4cb1-a55c-cfac55d12cd8` finished in 8m03.906s: six scoped tasks, three completed, one partial, two cancelled when the Run closed, 11 ready findings, one confirmed original-excerpt dispatch, and no finding-level attribution. It saved 200 numbered table plans without a catalog; the earlier index-only count did not capture those plans. Fixed `dev` (Run `e8055e3f-13eb-452e-8c45-96bd0703caf1`) finished in 5m33.765s with no child tasks and did not deliver 200 chapter plans. These are not comparable speed results for the corrected build.

This attempt uncovered a concrete regression in evidence delivery: findings arriving via explicit tool results crossed the JSON codec, but acknowledgement compared object references. A separate focused fixture reproduced the long-summary case where useful excerpts lost the compact handoff budget. Acknowledgement now compares the full immutable finding after serialization, not the object reference or a bare ID. Scoped notices reserve room for excerpts while overflow remains pageable. The final retest reuses the two completed controls and exact frozen input; it does not discard the first treatment observation or run new control requests.

### Corrected treatment: original outline prompt

The final `new_test` retest (Run `11b0494d-f13b-4ac9-9a90-3250a5cf527d`) used the same frozen attachment hash, author prompt, `ds_for_test` / `deepseek-flash`, Messages `max`, and observation window as the two completed controls above. No extra author prompts or continuations were sent, and the benchmark Runs did not overlap. The corrected build passed a repeat local preflight, 789 Node tests (1 skipped), 17 targeted Electron tests, build/typecheck, touched-file formatting and strict OpenSpec validation.

| Metric                                                         | Before-fix `new_test` | Corrected `new_test` |        Fixed `dev` |
| -------------------------------------------------------------- | --------------------: | -------------------: | -----------------: |
| Natural Run duration                                           |             9m20.357s |            7m39.355s |          5m33.765s |
| Parent / child model dispatches                                |              57 / 221 |               37 / 0 |             19 / 0 |
| Accepted child tasks / with retained attributed findings       |                 4 / 4 |   0 / not applicable | 0 / not applicable |
| Successful parent / child web fetches                          |               3 / 266 |               24 / 0 |             26 / 0 |
| Explicit wait                                                  |               66.035s |                   0s |                 0s |
| Writer-indexed chapter plans                                   |                   200 |                    0 |                  0 |
| Chapter catalog entries                                        |                   200 |                  200 |                  0 |
| Saved subjects / clues                                         |               20 / 10 |              21 / 15 |              8 / 6 |
| Distinct saved Marvel links with observed source-text dispatch |                    11 |                   15 |                 13 |

The corrected version declared `start_task` on the first dispatch and loaded `generate-novel`; no start was requested or rejected. Its actual work is not a live test of the repaired evidence handoff or of faster child research. The authored outline contains 200 individual, substantive beat-marker lines, but none of the 200 persisted chapter entries linked those beats via `beatIds`; Writer did not index any of them as individual chapter plans. `dev` delivered a smaller, grouped outline, not 200 individual chapter plans. Fewer requests and a 1m41s lower observed duration versus the before-fix Run do not establish a delegation speedup, and the saved scope/format does not support ranking all three at equal delivery quality. Source counts show coverage, not correctness of every citation.

**Outcome:** same-report closure, exact excerpt transport and retained write attribution are verified by controlled regressions. In the first scoped live attempt, structured tasks did close with no later child fetch, but evidence delivery exposed the serialization bug above. The corrected live attempt did not exercise a child at all. Reliable voluntary delegation and measurable end-to-end benefit at comparable delivery remain unproven. No chapter-revision trial or stand-alone source-check trial was run.

## Prefer delegation before bulk planning lookups (2026-12-22)

The book-scoped parent prompt, `start_task` description and `generate-novel` Skill now prefer early explicit delegation when multiple independent official questions are needed for an outline, subject or clue. Multiple search terms for one question do not count. No backend dispatch, child prompt, quota, provider or write-path change was made in this follow-up. The Electron no-call case also covers an author request for multi-source planning and a real Skill load: without a model-selected start, no child runs.

The only live rerun was the original outline prompt (`15b2a093-301a-42bf-9b8d-337b381eb403`). The frozen attachment and prompt hashes, Messages `max` configuration, model and observation window match `11b0494d-f13b-4ac9-9a90-3250a5cf527d`. Comparing the two isolated probe builds, the only changed non-source-map files were the compiled worker, task tool definitions and planning Skill. The control and `dev` were not rerun.

| Metric                                                | Prior corrected build | Early delegation guidance |
| ----------------------------------------------------- | --------------------: | ------------------------: |
| Main requests / child requests                        |                37 / 0 |                  57 / 137 |
| Starts requested / accepted                           |                 0 / 0 |                     2 / 2 |
| Parent web lookups overlapping child web lookups      |                     0 |                        10 |
| Successful parent / child page fetches                |                24 / 0 |                   4 / 126 |
| Explicit wait time                                    |                    0s |                   30.004s |
| Distinct child tasks with confirmed final attribution |        Not applicable |                    1 of 2 |
| Subjects / clues                                      |               21 / 15 |                   17 / 15 |
| Chapter catalog entries / Writer-indexed plans        |               200 / 0 |                 200 / 200 |
| Saved Marvel links with observed source text          |                    15 |                         6 |
| Natural Run duration                                  |             7m39.355s |                 7m38.042s |

The main Agent started the first scoped task on Turn 2 (11.290s), made its own first web lookup at 14.991s and started the second on Turn 3 (15.920s). Both child lanes actually dispatched model requests. One child made 31 requests and 24 successful fetches, then completed its single required point in the same report at 174.288s. Nine distinct source-backed entries were dispatched to the parent (one by notice, eight by targeted read), with the first dispatch at 175.986s. The first credited write occurred at 208.274s. Eight distinct finding IDs joined to the final outline revision; they represent **one** contributing child, not eight tasks or a semantic accuracy score. The other child made 106 requests and 102 successful fetches (78 distinct source fingerprints), never reported, and was cancelled at Run close. The same-report stop rule cannot address search before the first report.

This is a positive observation of voluntary parallel execution and retained attribution, not a demonstrated speed or cost gain. The 1.313s difference is small, source coverage and indexed delivery differ, and aggregate main/child requests rose from 37 to 194. The updated suite passed 789 Node tests (1 skipped), 17 Electron delegation tests, the isolated outline preflight, build, typecheck, touched-file Prettier and strict OpenSpec validation.

## Planning children: evidence before completion (2026-12-22)

The pre-fix fixture reproduced three failures: no nonterminal single-point evidence record, no local locator for a middle passage after projection, and only the last fact for a point available for pending delivery. A separate check confirmed that the previous single-point `progress + answers` path completed the child. That explicit-answer path is still supported. The parent worker prompt, `generate-novel` and the `start_task` declaration were left unchanged.

- The scoped child can save a fact and gap without answering the point. In each of the Messages, Chat and Responses Electron fixtures, the first excerpt was actually dispatched to the parent **before** the child finished, and its finding ID joined to a committed cited subject. Confirming the same ID settled the point without creating a second finding. A separate scripted case exercised a direct answer and no post-terminal read, plus partial delivery after unavailable search.
- Controlled source tests cover projection to a reference, recovery of a previously dispatched middle passage with a single network fetch, immutable versions, disjoint ranges, local pagination, task isolation and cancellation. Duplicate submissions, an invalid sibling, merged updates, narrow projection, a later child failure, explicit re-read, JSON round trips and final attribution were exercised separately. Failure/repeat feedback is advisory and adds neither a model turn nor a source credit.
- Build, typecheck, touched-file Prettier, Git whitespace check and strict OpenSpec validation passed. Node 24 full suite (concurrency 4): 801 passed, 1 skipped. Targeted Electron delegation and attachment suite: 21 passed.

### Case A: first-finding observations

- The benchmark now separates first child source-text dispatch, report attempt, accepted finding, actual parent dispatch of that specific excerpt and terminal outcome. It counts observed network attempts, duplicate source reads and local retrieval separately, and preserves optional final-file attribution as a separate measure. Controlled records exercise no attempt before cancellation, invalid locations, an index without excerpt, dispatch of another item first, repeated handoff and incomplete diagnostics. Missing milestones are null; incomplete records are not a claimed handoff.
- The isolated `new_test`-only outline preflight passed using `FW_DELEGATED_EVIDENCE_INPUT` pointed at the original frozen outline trial directory (the directory containing `pair.json` and the attachment). It verified the input fingerprints, selected the expected configuration, and prepared one new book/session without starting a model Run. It required no `dev` or previous-build binaries. No live model, chapter revision, speed comparison or additional real scenario was run. Voluntary early reporting by the real model remains unverified.

### Live Case A: materials only (2026-12-22)

Run `6a74cf74-ddca-4296-b03d-b09b7d9e7745` completed naturally in 515.264s on `new_test` after a separate preflight. This was one live `ds_for_test` / `deepseek-flash` Messages `max` Run in a fresh isolated book. `FW_DELEGATED_MATERIALS_ONLY=1` with the frozen evidence input kept the attachment unchanged and added only the delivery constraint: put the individual plans inside the outline, with no chapter catalog or prose. The manifest distinguishes the original and actual prompt hashes. No delegation hint, continuation, control or revision case was used. This is **not** a like-for-like speed comparison.

- Final files: one outline, 26 nonempty subjects and 14 nonempty clues. A direct check of the saved outline found consecutive chapter numbers 1–200 with 200 distinct inline descriptions (16–81 characters after the chapter label). The old catalog index reports zero and the following-paragraph heuristic counts only ten; neither measures these inline plans. There were zero chapter commits, zero chapter files and no chapter prose.
- The main Agent voluntarily started two planning tasks, started its own web lookup at 14.809s and made three web lookups overlapping child lookups. The children made 122 model requests and 117 successful page fetches, including three repeat source reads within a task. The parent made 32 model requests and nine successful page fetches. Of 17 search calls across all lanes, 13 failed with HTTP errors.

Times below start at each child's acceptance. Fetches are attempts before the first saved finding; retained counts are distinct finding IDs, not repeat commits.

| Child | First source | First saved | First sent to parent | Fetches / distinct sources before save | Saved / sent / retained | Terminal               |
| ----- | -----------: | ----------: | -------------------: | -------------------------------------: | ----------------------: | ---------------------- |
| A     |       7.351s |     57.142s |             221.996s |                                18 / 13 |            45 / 20 / 10 | Cancelled at Run close |
| B     |      10.071s |    121.680s |             221.864s |                                65 / 48 |               9 / 9 / 7 | Completed at 219.120s  |

- Both first attempts saved evidence in nonterminal reports, with no unmatched locations or duplicate submissions. A received four local text recalls before its first save, B none; across the full Run, 42 local calls yielded 36 text deliveries, five indexes and one deferral. A made nine progress reports without closing its four points. Its last model request was in flight for 294.363s before cancellation; this was not 294s of continued fetching. B made two progress reports and answered all four points in its final report.
- Both first excerpts reached the very next main request, at 233.884s from Run start. The previous main request ran for 194.969s; the gaps from saving to dispatch were 164.854s and 100.184s. Only A was still running at dispatch. Four excerpts arrived by notice and 25 through targeted reads. A's other 25 saved findings had no observed excerpt dispatch. The first main batch was rejected for invalid arguments; later writes succeeded.
- Joining dispatched IDs, commit events and final file revisions confirmed **2/2 contributing children**, including both first findings. All 17 distinct credits (four by notice, 13 by read) were on five subjects. The outline also cited five child-only URLs without finding-level credit. That overlap does not prove a particular finding was adopted.
- **Source quality is separate from adoption.** Of 23 distinct Markdown source URLs in the final materials, nine were on Marvel's official host and matched only parent text reads. The 14 child-only URLs were nine on Marvel Fandom and five on English Wikipedia. The five credited subjects cited only these secondary sources. Neither child provided a confirmed official-source contribution to the final files. The handoff worked, but the official research objective was only partly met. This host check does not verify individual claims or continuity.

## Planning authorities, point closure and timely handoff (2026-12-22)

This implementation follows the materials-only observation above. Before the source fix, both focused regressions failed: a community page reached via a publisher-looking address completed the official point, and a mixed report closed a point supported only by a secondary page. The controlled redirect now uses the actual response URL. Missing host hints, look-alike hosts, a different edition, background-only evidence, legacy quotes, rewording and ID reuse cannot turn those leads into a qualifying answer. A host hit plus a child declaration is a **candidate**, not an independent fact check.

- Local tests cover many findings on different points, recovering an older handle after history changes, independent gaps, a same-call final answer, partial closure, HTTP failure followed by a known publisher page, and delivery of a deferred first excerpt even after the compact summary was acknowledged. A first excerpt too large for an automatic notice stays available for a larger explicit read without repeatedly waking the parent.
- In the scripted in-flight case, the child obtained both required passages while the parent was already generating. There was no interruption or summary-only model turn. Five parent and three child requests used four distinct network calls (including one failed search), one targeted report read, no explicit waits and one batch commit for two materials. Two finding IDs were credited. This is fixture behavior, not a measured provider speedup.
- The material check validates ordered, non-placeholder inline, paragraph and table plans, separately from catalog links. It uses 190–210 plans as a structural screen for this specific “about 200” trial; manual review is still necessary. A local read-only recount of the previous outline returned 200 distinct plans in sequence, with no chapter index required. No book files were changed.

### Reproducing the isolated materials check

Use the existing opt-in `delegated-research-ab-live.spec.ts` outline test, a fresh ignored `FW_DELEGATED_RESEARCH_AB_ROOT`, and a dedicated Playwright output directory. Keep `FW_DELEGATED_EVIDENCE_INPUT` pointed at the frozen original trial with its `pair.json` and attachment. Set `FW_DELEGATED_MATERIALS_ONLY=1`. Use `FW_DELEGATED_RESEARCH_PREFLIGHT=1` with live mode off to prepare isolated empty books and verify model, protocol, prompt and attachment identity without dispatching a model.

1. Default to the standalone `new_test` arm. Real Runs require an independent explicit opt-in (`FW_DELEGATED_RESEARCH_LIVE=1` with preflight off). Do not include additional instructions, retries or the revision case.
2. For any actual Run, keep a private, local `review.json` next to its `result.json`. See `MaterialsReview` in `tests/e2e/planning-materials.ts`. Bind it to the Run and the SHA-256 of the preselected review rubric. Check final materials, key official claims and treatment of gaps, and assess each candidate credit's actual publisher, edition and support for the cited passage. Use the per-commit `creditId` to join the isolated probe with its file and revision; use only IDs and booleans for findings. A missing independent review is unknown, not a verified contribution.
3. `FW_DELEGATED_MATERIALS_COMPARE=1` separately selects serial `dev` and `new_test` arms with the same materials prompt. The control is the frozen trial's sibling `dev` build and must match the pinned baseline and tool fingerprint. Outside preflight this also requires `FW_DELEGATED_MATERIALS_REVIEWED_TRIAL` pointing at a matching reviewed standalone trial with a confirmed retained official child contribution.
4. For offline comparison set `FW_DELEGATED_MATERIALS_REVIEW_PAIR` to the completed pair directory and select the offline pair review test. It does not launch a model. Incomplete outputs, dissimilar rubrics and non-natural terminations do not yield a comparable duration; absence of a verified child contribution cannot establish delegation benefits. Actual token usage is unavailable in the current diagnostic contract and remains null; never substitute input estimates, output budgets or synthetic loop usage.

### Validation status

- Node 24, concurrency 4: 818 passed, 1 skipped (the opt-in detector checkpoint), 0 failed. All 21 targeted Electron delegation and attachment tests passed, including the Messages, Chat and Responses planning cases. Build, app typecheck, an additional strict check of the touched tests, formatting, Git whitespace and strict OpenSpec checks passed.
- Both final standalone and fixed-control preflights passed. They used matching frozen attachment and materials prompt fingerprints, the same treatment build fingerprint and observation window, and the requested Messages / max configuration. The preflights created no model Runs.
- **Not live-tested in this implementation pass.** No new paid provider Run, performance comparison, chapter-revision case or continuation was enabled. The earlier live findings are historical evidence only. Whether the model supplies suitable targets, resolves points sooner, contributes independently verified first-party evidence or lowers total execution time remains unmeasured.

## Live materials-only retest after authority and handoff fixes (2026-12-22)

Run 88f804b8-e4c7-40f4-8a9b-9bc52117c2fb completed naturally on new_test in 587.254s (9m47.254s). It used the frozen attachment and the materials-only outline prompt, ds_for_test / deepseek-flash, Messages / max, one isolated new book and no chapter-revision case, extra delegation hint, continuation, or dev Run. The Playwright wrapper reported a failed assertion because the first result was created before the double-numbered-list recount fix and then still had four short entries below the structural threshold; the Run itself was completed and its result is retained.

- Main Agent requested one planning task at 12.361s and began its own web lookup at 12.365s. Parent and child web lookups overlapped in 7 measured intervals. The child made 29 model requests, 18 searches, 39 page-fetch attempts and 12 HTTP search failures. It had 29 distinct target/unknown source observations and 2 repeat source reads before its first accepted finding.
- The child first read a source at 6.454s, first attempted task_report at 152.422s, saved its first seven target/direct findings at 152.425s, answered its only required point at 180.556s, and completed normally. All seven findings were dispatched; the first excerpt reached a main request at 199.162s. The measured interval from first ready to first excerpt dispatch was 46.737s, with 46.726s overlapping an in-flight parent request. No child lookup occurred after closure.
- Four of the seven system-qualified findings were still present in the final outline revision and were linked to one contributing child task. They were split between notice and targeted report reads. No subject or clue received retained finding-level attribution in the final revision. The final files contained 10 distinct Marvel-host citations: six parent-only and four child-only. All four retained child-only citations were re-read successfully by an independent local web reader through the same public-page path; this verifies readable first-party URLs, not claim-level correctness by itself.
- Final material counts were one outline, 26 subjects and 30 clues; zero chapter files, zero chapter commits and zero nonempty chapter bodies. A direct recount of the persisted outline found 200 aligned ordered-list items, chapter numbers 1–200, 200 distinct descriptions and no placeholders. Four descriptions were shorter than the structural review threshold, so review.json records materialsComplete=false; this is a review finding, not an automatic claim that those four are invalid prose.
- The final result reports planningFindingsReady=7, planningFindingsDispatched=7, adoptedPlanningFindingTasks=1, and four retained finding IDs. Actual provider token usage remains unavailable (actualTokens=null); no speed or cost conclusion is drawn.

The private local review is at the isolated Run root and contains only the rubric hash, booleans and reason codes. The result is positive for the handoff path—the child reported, closed, delivered, and one child contributed retained findings—but inconclusive for official-claim quality because the four retained claims were not independently mapped from each finding excerpt to the exact final claim, and four chapter-plan descriptions need author-level review. No new control Run was made.

## Phase 1: did the child wait for corroboration or batch findings? (2026-12-22)

Run `91575827-a293-47e9-8394-d73745548074` was a single explicitly enabled `new_test` materials-only observation (480.838s, natural completion). Preflight matched the previous treatment fingerprint, frozen prompt, attachment, observation window and Messages / max setup. The two planning children were chosen by the main Agent. No product edits, prompt changes, additional model turns for evaluation, independent searches during review, retries, chapter-revision case or control Runs were used.

### Method

- Enable `FW_DELEGATED_EVIDENCE_REPLAY=1` only on the standalone isolated materials case. `prepareFindingBuild` instruments the copied build, not the running source build. The observer captures projected public passages only on actual child dispatch, links accepted findings to immutable source IDs, and maps any retained credits via per-commit IDs. The temporary review input is under the isolated trial's `new_test/replay-private`, separate from ordinary logs, receipts and sessions. Treat it as private, never commit it, and remove it after review.
- Use `readReplay` in `tests/e2e/planning-replay.ts` with the single-run directory and `prefix(task, turn)` to inspect only already-dispatched passages. The reviewer checks the narrow factual claim and edition against those passages, marking direct support, necessary conditions, additional corroboration, uncertainty or conflict using task-local page and paragraph numbers. `replaySummary` separately locates the original contiguous excerpt, computes support from the reviewed passages, counts turns where reporting was available and separates the reporting model turn. Summary counts describe accepted finding IDs; they are not counts of unique ideas, final citations or correct claims. Prefix review is retrospective, not a blind experiment or evidence of model intent.
- All 52 dispatched page observations and 25 accepted excerpts matched. The checks used every reporting turn, five-round checkpoints, and the original passage turn for each finding. For 19 IDs the review identified support for an independently usable core fact before submission, sometimes in a different passage of the same page. Six compound claims remained only partially checked. This does not certify every modifier or the complete assigned question. A pair of A findings reused the same excerpt for two points. Two A items located a slogan or streaming notice rather than the supporting passage; relevant text was present elsewhere on that page in the same request. A valid locator alone is not a relevance check.

| Child / batch | New findings | Last cited excerpt first available | Reporting turn | Gap to reporting turn start | Reporting turn to save | Intervening network attempts / failures | Local recalls |
| ------------- | -----------: | ---------------------------------: | -------------: | --------------------------: | ---------------------: | --------------------------------------: | ------------: |
| A             |           13 |                                 20 |             25 |                    141.758s |                15.994s |                                  11 / 4 |             0 |
| B, first      |            4 |                                  5 |             16 |                     24.769s |                 8.366s |                                   5 / 3 |             7 |
| B, second     |            8 |                                 47 |             63 |                     68.176s |                31.745s |                                   6 / 6 |            11 |

- **A: clear batching with some useful follow-up.** Three narrowly supported role facts were present by turn 5 (16.687s); six cited excerpts were present by turn 12 and all 13 by turn 20. None were reported until 293.871s. A later episode recap supported a point already on a character page, and other pages supplied different facts. After turn 20, five successful reads were intermediary versions of pages already read and two were other official pages, neither used as a new finding source in this batch. Mirrors do not establish independent corroboration. The child closed all three points on turn 27.
- **B: a necessary qualification and a long no-new-source interval.** The first batch had all four cited excerpts at turn 5; turn 6 added publication details from a separate page, so first excerpt time alone would overstate sufficiency. From turn 6 until the report there were two failed searches and seven local reads (six text, one index). The later batch's excerpts arrived in groups of three on turn 31, three on turn 41 and two on turn 47. The next six network attempts all failed; 11 local text recalls can support checking, but no new external source was delivered. There were two unmatched report items across the task. It completed all three points on turn 66. These observations support batching and local checking, not a claim that all intervening work was waste or that the child distrusted its initial publisher.

### Delivery and validation

Both children completed; 25/25 findings were dispatched (14 by notice, 11 by targeted reads). The final materials had 16 distinct Marvel-host sources with observed reads, 11 only read by children. There was no confirmed finding-level commit. Link overlap does not count as attribution or prove non-use. No claim of verified official adoption, cost savings or speedup is made.

The live Playwright wrapper failed its structure assertion (199 detected). One Markdown heading used a chapter number and the chapter suffix without the ordinal prefix. The original result was preserved. A test-only parser fix and negative controls for missing/repeated chapter numbers allowed an offline recount: 200 contiguous distinct plans, 15 subjects, 16 clues, no chapter files, commits or prose. The scripted Messages scenario passed with and without the observer. Node suite: 824 passed, one opt-in skip. The isolated aggregate `prefix-results.json` and content-free annotations `prefix-review.json` remain under `data/state/planning-replay-20261222-164534-816/outline-trial-gp5fSq/new_test`. Temporary public snapshots and findings were removed after review.
