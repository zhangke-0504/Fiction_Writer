## Why

Real-case evidence shows that removing child-specific resource quotas is useful, while the added main-Agent initiative to start children in more scenarios did not establish a speedup and contributed requests without child-owned writes. This revision narrows the change to delegated-task constraint removal and restores parent-side invocation behavior to the reference behavior at `beaacf47daf7516e3ddfadc7598f3ba117aab291`.

## What Changes

- Keep removal of task-manager-specific per-task and per-Run request, read, elapsed-time, concurrency, accepted-task-count, and cumulative report-size ceilings. Shared per-request model context/output limits and parent-Run lifecycle still apply.
- Keep Run-scoped paged reports as the mechanism for delivering detailed reports beyond the former cumulative report limit, and keep the child Agent's shared model-loop window behavior.
- Restore main-Agent delegation guidance, discovery metadata, and first-turn tool exposure to the behavior represented by `beaacf47daf7516e3ddfadc7598f3ba117aab291`; make a selective restoration, not a branch reset.
- Remove the child-only application-level Provider stream retry loop and its retry-specific diagnostics/tests; retain bound-novel children using the main Agent existing same-round recovery.
- Remove the live-test-runner cancellation-policy changes from this change. The completed 7.6/7.7 observations remain evidence, but do not establish a natural treatment completion or speedup.
- Keep explicit parent-controlled task creation, child read-only boundaries, and parent ownership of formal writes. Direct child authoring is outside this change.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `background-agent-harness`: remove task-manager-specific child resource ceilings and cumulative report-size ceilings while retaining Run-scoped paged delivery and existing parent-controlled delegation behavior.

## Impact

- Retained behavior: `electron/agent/run-tasks.ts`, `electron/agent/task-result.ts`, `electron/agent/task-report-store.ts`, `electron/agent/task-tools.ts`, and related child-loop/report-context logic, limited to constraint removal and report paging.
- Selective restoration: main-Agent guidance and discovery/first-turn catalog changes in `electron/worker.ts`, `electron/agent/task-tools.ts`, and `electron/agent/tool-discovery.ts`.
- Revert from this change: child-turn retry behavior and retry-only diagnostics/tests, plus live E2E runner changes unrelated to child resource constraints.
- Validation will retain regression coverage for removed task/report ceilings and report paging, then update or remove coverage for reverted proactive activation and retry behavior.
