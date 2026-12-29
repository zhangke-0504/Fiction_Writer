import type { Log } from './diagnostic-files.js';

// The benchmark supplies one Run. Keep child observations independent of material attribution.
export function planningEvidenceObservations(rows: readonly Log[]) {
  const starts = rows.filter((r) => r.event === 'task.accepted' && r.fields.planningResearch);
  return starts.map((start) => {
    const sameRun = rows.filter(
      (r) =>
        r.bootId === start.bootId && r.fields.runId === start.fields.runId && r.logSeq >= start.logSeq,
    );
    const job = sameRun
      .filter((r) => r.fields.taskId === start.fields.taskId)
      .sort((a, b) => a.logSeq - b.logSeq);
    const by = (event: string) => job.filter((r) => r.event === event);
    const at = (r: Log) => Date.parse((r as Log & { time: string }).time);
    const since = (r?: Log) => (r && Number.isFinite(at(r) - at(start)) ? at(r) - at(start) : null);
    const end = by('task.finished')[0];
    const reports = by('task.research_report');
    const attempted = by('tool.requested').find((r) => r.fields.tool === 'task_report');
    const ready = by('task.finding_ready');
    const dispatched = by('task.finding_dispatch');
    const first = ready[0];
    const carried =
      first &&
      dispatched.find(
        (r) =>
          r.fields.findingId === first.fields.findingId && r.logSeq > first.logSeq && r.fields.spanId,
      );
    const before = job.filter((r) => r.logSeq < (first?.logSeq ?? end?.logSeq ?? Infinity));
    const web = by('web.source_dispatched');
    const work = (before: Log[], prior = new Set<unknown>()) => {
      const pages = new Map(
        before
          .filter((r) => r.event === 'web.source_dispatched' && r.fields.callId && r.fields.fingerprint)
          .map((r) => [r.fields.callId, r.fields.fingerprint]),
      );
      const unique = new Set(pages.values());
      const count = (event: string, tool?: string) =>
        before.filter((r) => r.event === event && (!tool || r.fields.tool === tool)).length;
      return {
        rounds: count('loop.round.started'),
        searches: count('tool.started', 'web_search'),
        fetches: count('tool.started', 'web_fetch'),
        failedNetwork: before.filter(
          (r) =>
            r.event === 'tool.finished' &&
            ['web_fetch', 'web_search'].includes(r.fields.tool) &&
            r.fields.outcome === 'failed',
        ).length,
        distinctSources: unique.size,
        repeatSourceReads: pages.size - [...unique].filter((key) => !prior.has(key)).length,
        localCalls: count('tool.started', 'read_task_source'),
        localText: new Set(
          before
            .filter((r) => r.event === 'task.source_recall' && r.fields.delivery === 'text')
            .map((r) => r.fields.callId),
        ).size,
      };
    };
    const total = (key: string) => reports.reduce((n, r) => n + (r.fields[key] ?? 0), 0);
    const confirmed = new Set(ready.map((r) => r.fields.findingId));
    const observedEnd = sameRun.some((r) => r.event === 'run.finished');
    const complete =
      observedEnd &&
      end &&
      end.fields.findingCount === confirmed.size &&
      total('newFindingCount') === confirmed.size &&
      (!first || (attempted && web.length && attempted.logSeq < first.logSeq)) &&
      (!reports.length || attempted) &&
      dispatched.every((r) => r.fields.spanId && confirmed.has(r.fields.findingId));
    const qualified = ready.filter((r) => r.fields.qualified === true);
    const firstQualified = qualified[0];
    const firstSent =
      firstQualified &&
      dispatched.find(
        (r) =>
          r.logSeq > firstQualified.logSeq &&
          r.fields.spanId &&
          r.fields.findingId === firstQualified.fields.findingId,
      );
    const classified =
      !!complete &&
      ready.every((r) => typeof r.fields.qualified === 'boolean') &&
      (!ready.length || reports.at(-1)?.fields.qualifiedCount === qualified.length);
    const offers = by('task.finding_offer').filter(
      (r) =>
        firstQualified &&
        r.fields.findingId === firstQualified.fields.findingId &&
        r.logSeq > firstQualified.logSeq &&
        r.logSeq < (firstSent?.logSeq ?? Infinity),
    );
    const assemblies = offers.filter((r) => r.fields.stage === 'assembled');
    const sent = offers.filter(
      (r) =>
        r.fields.stage === 'dispatched' &&
        assemblies.some((a) => a.fields.assemblyId === r.fields.assemblyId && a.logSeq < r.logSeq),
    );
    const assembly = assemblies[0];
    const duration = (left?: Log, right?: Log) =>
      left && right && Number.isFinite(at(right) - at(left)) && at(right) >= at(left)
        ? at(right) - at(left)
        : null;
    const untilAssembly = duration(firstQualified, assembly);
    const inFlight = () => {
      if (untilAssembly === null || !classified) return null;
      let total = 0,
        cursor = at(firstQualified);
      const requests = sameRun.filter(
        (r) =>
          r.event === 'model.budget_dispatched' &&
          r.fields.lane === 'agent' &&
          r.logSeq < assembly.logSeq,
      );
      for (const request of requests) {
        const finish = sameRun.find(
          (f) =>
            f.event === 'model.finished' &&
            f.fields.spanId === request.fields.spanId &&
            f.logSeq > request.logSeq,
        );
        if (!finish) return null;
        if (finish.logSeq < firstQualified.logSeq) continue;
        const to = Math.min(at(assembly), at(finish));
        total += Math.max(0, to - Math.max(cursor, at(request)));
        cursor = Math.max(cursor, to);
      }
      return Number.isFinite(total) ? total : null;
    };
    const busy = inFlight();
    const lastReport = reports.at(-1)?.fields;
    const cutoff = firstQualified?.logSeq ?? end?.logSeq ?? Infinity;
    const after = job.filter((r) => r.logSeq > cutoff);
    const readKinds = by('task.research_read');
    const cancelled = by('model.finished').filter(
      (r) => r.fields.lane === 'task' && r.fields.outcome === 'cancelled',
    );
    const followingParent =
      firstQualified &&
      sameRun.some(
        (r) =>
          r.event === 'model.budget_dispatched' &&
          r.fields.lane === 'agent' &&
          r.logSeq > firstQualified.logSeq,
      );
    return {
      qualifiedSaved: classified ? qualified.length : null,
      qualifiedDispatched: classified
        ? qualified.filter((q) =>
            dispatched.some((d) => d.fields.findingId === q.fields.findingId && d.logSeq > q.logSeq),
          ).length
        : null,
      firstQualifiedReadyMs: since(firstQualified),
      firstQualifiedSentMs: since(firstSent),
      firstQualifiedOutcome: !classified
        ? 'unknown'
        : !firstQualified
          ? 'no_qualified_evidence'
          : firstSent
            ? 'dispatched'
            : !assembly
              ? followingParent
                ? 'unknown'
                : 'no_next_request'
              : sent.length
                ? 'deferred'
                : 'not_dispatched',
      firstOpportunityMs: since(assembly),
      inFlightMs: busy,
      otherUntilAssemblyMs: busy === null || untilAssembly === null ? null : untilAssembly - busy,
      afterAssemblyMs: duration(assembly, firstSent),
      unsentAssemblies: assemblies.filter(
        (a) => !sent.some((s) => s.fields.assemblyId === a.fields.assemblyId),
      ).length,
      budgetDeferrals: sent.filter((r) => r.fields.delivery === 'budget').length,
      indexDeferrals: sent.filter((r) => r.fields.delivery === 'index').length,
      beforeFirstQualified: classified ? work(job.filter((r) => r.logSeq < cutoff)) : null,
      afterFirstQualified:
        classified && firstQualified
          ? work(after, new Set(web.filter((r) => r.logSeq < cutoff).map((r) => r.fields.fingerprint)))
          : null,
      lastPoints: lastReport
        ? {
            pending: lastReport.pendingCount,
            answered: lastReport.answeredCount,
            unverified: lastReport.unverifiedCount,
            gaps: lastReport.gapCount ?? null,
          }
        : null,
      readKinds: Object.fromEntries(
        [...new Set(readKinds.map((r) => r.fields.kind))].map((k) => [
          k,
          new Set(readKinds.filter((r) => r.fields.kind === k).map((r) => r.fields.callId)).size,
        ]),
      ),
      cancelledRequestMs: cancelled.at(-1)?.fields.elapsedMs ?? null,
      taskId: start.fields.taskId,
      firstSourceMs: since(web[0]),
      firstAttemptMs: since(attempted),
      firstReadyMs: since(first),
      firstItemDispatchedMs: since(carried),
      firstAnyItemDispatchedMs: since(dispatched[0]),
      finishedMs: since(end),
      terminal: end?.fields.taskStatus ?? null,
      reason: end?.fields.reason ?? null,
      outcome: !complete
        ? 'unknown'
        : !attempted
          ? 'no_report_attempt'
          : !first
            ? 'no_valid_finding'
            : !carried
              ? 'first_item_not_dispatched'
              : 'dispatched',
      firstDispatchedWhileRunning: carried && end ? carried.logSeq < end.logSeq : null,
      beforeFirstFinding: work(before),
      unmatched: total('unmatchedCount'),
      duplicates: total('duplicateCount'),
      indexOnly: by('task.finding_index').length,
      saved: confirmed.size,
      dispatched: new Set(dispatched.map((r) => r.fields.findingId)).size,
    };
  });
}
