## 1. Model capability contract and resolver

- [x] 1.1 Define stable thinking option IDs, labels, supported/default states and protocol-native mappings without collapsing native effort choices into `low`/`medium`/`high`.
- [x] 1.2 Resolve built-in capabilities by provider, model, protocol and API route; reuse the matching DeepSeek `/models` declaration and checked-in evidence-backed records for other built-in providers; use model default for unknown combinations.
- [x] 1.3 Keep custom profile behavior, saved profile parsing and existing run history backward compatible.
- [x] 1.4 Add resolver fixtures for catalog declarations, aliases, missing/invalid declarations, route mismatch, declared defaults, explicit off, mandatory thinking and model-default-only routes.

## 2. Provider and protocol mappings

- [x] 2.1 Map each supported DeepSeek `low`, `high` and `max` selection for Chat, Messages and Responses to its correct wire fields; omit optional effort fields as appropriate for model default or explicit off.
- [x] 2.2 Implement evidence-backed option mappings for OpenAI, Claude, Zhipu GLM, Kimi, Qwen, Volcengine Ark, Gemini and Ollama, including mandatory-on and toggle-only models.
- [x] 2.3 Add local request-body fixtures for each exposed option and protocol; prove the selected level reaches the adapter unchanged and unknown routes use the provider default.
- [x] 2.4 Verify custom profiles keep their current serialization and no adapter maps a selected level to a different effort silently.

## 3. Harness selector and Run snapshot

- [x] 3.1 Replace the fixed three-level selector for built-in profiles with the selected model's supported options and declared default, or an explicit model-default choice.
- [x] 3.2 Update displayed options when the author changes profiles and retain the current option only when it is supported by the new profile.
- [x] 3.3 Pin the profile, option ID and capability mapping in each accepted Run; later UI changes affect only the next Run.
- [x] 3.4 Add selector and snapshot regression coverage for DeepSeek `low`/`high`/`max`, model defaults, model switching, unknown routes, attachments and active Run selection.

## 4. Remove internal Run-time effort overrides

- [x] 4.1 Pass the Run's selected option through main turns, long writing, direct prose, direct tool results, readback, scope/control requests, compact recovery, output-limit continuation and connection retries.
- [x] 4.2 Delete purpose-based low-effort selection for readback, scope verification, control recovery and scoped recovery in built-in Harness Runs.
- [x] 4.3 Delete built-in Run logic that sets DeepSeek Messages thinking to disabled for direct prose, direct tool results, compact recovery or subsequent tool history.
- [x] 4.4 Delete output-limit-driven `useLowChapterReasoning`/equivalent effort changes. Keep the existing eligible retry, chapter split, attempt count, output limits, timeout and error semantics; every dispatched attempt keeps the author's option.
- [x] 4.5 Preserve required native thinking/tool history pairing and custom-profile behavior; update provider, writing and recovery fixtures to assert no hidden downgrade or thinking-disable fields.

## 5. Safe dispatch diagnostics

- [x] 5.1 Record bounded option IDs and mapping status with `runId`, `spanId` and request purpose for every actual Run dispatch, distinguishing model default, selected effort and explicit off.
- [x] 5.2 Test that dispatch evidence cannot contain raw provider values, credentials, endpoint URLs, prompts, request/response bodies, attachment or manuscript text, or hidden reasoning.

## 6. DeepSeek 100-chapter live E2E

- [x] 6.1 Add a dedicated E2E that runs only with `FW_LIVE_THINKING_ACCEPTANCE=1`. Use the saved `ds_for_test` profile and the application's credential path. Use local fixtures for all other suppliers.
- [x] 6.2 In a fresh isolated novel, attach `design/20261201/沈衡角色设定.md`, select the model's highest supported option and send `基于此文件生成章节数为100章的一整本书。` once through the normal composer.
- [x] 6.3 Check each Run's actual delivery against committed prose and write receipts. Verify chapters 1–100 when full delivery is requested; honor an explicit author decision to end a live trial early, record the accepted chapter count and undelivered remainder, and do not claim the novel is complete.
- [x] 6.4 Correlate observed direct writing, tool continuation, readback, control and recovery requests with `runId` and `spanId`. Verify the dispatched option and actual outcomes. Mark paths that did not occur as unobserved.

## 7. Diagnose and repair acceptance blockers

- [x] 7.1 At the first blocker, create `design/20261208/align_provider_run_test/summary.md`; for every observed blocker create a separate `design/20261208/align_provider_run_test/blocker-<number>-<short-name>.md`. Record the symptom, reproduction, committed chapter count, safe diagnostic IDs, likely or confirmed cause, proposed fixes, and all repair attempts with affected files, verification results and remaining impact. Keep credentials, manuscript text, attachment contents, model outputs and raw logs out of these notes.
- [x] 7.2 Investigate and attempt a root-cause fix for each blocker. Prefer improving the relevant tool behavior, schema or description, or writing Skill. Fix the provider adapter when the defect is in its field mapping or native history. Correct an existing Harness implementation defect only to restore intended behavior. Preserve the loop, tool availability, job scope, budgets, deadlines, retries and continuations.
- [x] 7.3 Record live verification results on the same DeepSeek profile and highest option: confirm writer-and-receipt evidence, distinguish normal author-requested staged continuation from blocking failures, and verify any required fix on its affected path. Preserve the remaining 100-chapter delivery target.
- [x] 7.4 Record unresolved blockers with the evidence, candidate fixes and remaining impact. Include any proposed fix that would require changing how Harness runs. Keep the selected option in effect regardless of the live result.

## 8. Final verification

- [x] 8.1 Run offline provider, selector, writing, recovery and diagnostic regressions plus OpenSpec strict validation. Check that all built-in Harness Run paths preserve the selected option and that fixes add no approvals, validation gates, forced subdivision, tool restrictions or job limits.
- [x] 8.2 Report the DeepSeek live outcome, actual chapter count, observed request paths and links to the blocker notes. Report offline results separately.

## 9. Staged 50-chapter DeepSeek acceptance

- [x] 9.1 Add a separately opted-in live E2E using `ds_for_test`, the specified attachment and one initial author request to generate outline, subjects, clues, a 50-chapter catalog and prose in that order.
- [x] 9.2 Continue normally ended incomplete Runs in the same Session. Verify full delivery with 50 ordered chapters and matching write receipts. For this live trial, record the author-approved early stop separately: ordered stages verified, 8/50 receipted chapters, and no observed blocking error or effort mismatch. The Run did not naturally end, so the follow-up path was not observed live.
