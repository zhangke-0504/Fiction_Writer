import { randomUUID } from 'node:crypto';
import type { DocRef } from '../../shared/contracts.js';
import { diagnosticScope, noDiagnostic, type ReportDiagnostic } from '../../shared/diagnostics.js';
import { docKey } from '../documents.js';
import { safeReporter } from '../diagnostics/trace.js';
import { object, str } from './local-tool.js';
import type { PlanningFinding } from './task-planning.js';
import type { TaskReport } from './task-result.js';
import { webSourceFingerprint } from './web-research.js';

const itemLimit = 8;
const quoteLimit = 160;
const citations =
  /\[(?:\\.|[^\]\\\r\n])*\]\(\s*(?:<(https?:\/\/[^<>\r\n]+)>|(https?:\/\/[^\s)]+))\s*\)/giu;

export const taskFindingsSchema = {
  type: 'array',
  description:
    '可选：仅当确实采用了本轮已收取的子任务网页发现时随同保存，用于记录实际贡献，不影响保存。',
  maxItems: itemLimit,
  items: object(
    {
      findingId: str('规划取材发现的 findingId；有该 ID 则无需再传 taskId 和 url', 36),
      taskId: str('兼容方式：子任务通知中返回的 taskId', 36),
      url: str('兼容方式：该发现交回的已读网页最终 URL', 2048),
      quote: str(
        '本次写入中采纳该发现的成稿短句，非来源原文。须与来源的 Markdown 链接处于同一段。',
        quoteLimit,
      ),
    },
    ['quote'],
  ),
};

type Finding = { taskId: string; source: string; quote: string; findingId?: string };

function citedParagraphs(body: string) {
  return body.split(/\r?\n[\t ]*\r?\n/u).flatMap((paragraph) => {
    const sources = [...paragraph.matchAll(citations)].flatMap((match) => {
      const source = webSourceFingerprint(match[1] ?? match[2]);
      return source ? [source] : [];
    });
    return sources.length ? [{ text: paragraph.replace(citations, ''), sources }] : [];
  });
}

const contains = (paragraphs: ReturnType<typeof citedParagraphs>, finding: Finding) =>
  paragraphs.some(
    ({ text, sources }) => sources.includes(finding.source) && text.includes(finding.quote),
  );

/** Observes voluntary attribution after commit; this never authorizes, verifies claims, or blocks a write. */
export class TaskFindings {
  private readonly delivered = new Map<string, Set<string>>();
  private readonly retained = new Map<string, Finding[]>();
  private readonly evidence = new Map<string, { taskId: string; source: string }>();

  observeFinding(taskId: string, finding: PlanningFinding) {
    const source = webSourceFingerprint(finding.url);
    if (!source) return;
    this.evidence.set(finding.findingId, { taskId, source });
    this.observeSource(taskId, source);
  }

  private observeSource(taskId: string, source: string) {
    const known = this.delivered.get(taskId) ?? new Set<string>();
    known.add(source);
    this.delivered.set(taskId, known);
  }

  observeSummary(taskId: string, report: TaskReport) {
    for (const entry of report.webSources ?? []) {
      if (entry.kind !== 'read') continue;
      const source = webSourceFingerprint(entry.url);
      if (!source) continue;
      this.observeSource(taskId, source);
    }
  }

  observeCommit(
    ref: DocRef,
    revision: string,
    previousBody: string,
    body: string,
    declared: unknown,
    report: ReportDiagnostic = noDiagnostic,
  ) {
    if (ref.type !== 'outline' && ref.type !== 'subject' && ref.type !== 'clue') return;
    const key = docKey(ref);
    const carried = this.retained.get(key);
    if (!carried && !Array.isArray(declared)) return;
    const paragraphs = citedParagraphs(body);
    const next = (carried ?? []).filter((finding) => contains(paragraphs, finding));
    if (Array.isArray(declared)) {
      const previous = citedParagraphs(previousBody);
      for (const value of declared.slice(0, itemLimit)) {
        if (!value || typeof value !== 'object') continue;
        const { findingId, taskId, url, quote } = value as Record<string, unknown>;
        if (typeof quote !== 'string') continue;
        const text = quote.trim();
        if (text.length < 4 || text.length > quoteLimit) continue;
        let finding: Finding;
        if (typeof findingId === 'string') {
          const evidence = this.evidence.get(findingId);
          if (!evidence) continue;
          finding = { ...evidence, findingId, quote: text };
        } else {
          const source = typeof url === 'string' && webSourceFingerprint(url);
          if (typeof taskId !== 'string' || !source || !this.delivered.get(taskId)?.has(source))
            continue;
          finding = { taskId, source, quote: text };
        }
        if (
          contains(paragraphs, finding) &&
          !contains(previous, finding) &&
          !next.some((item) => item.source === finding.source && item.quote === text)
        )
          next.push(finding);
      }
    }
    if (!next.length) this.retained.delete(key);
    else this.retained.set(key, next);
    const trace = safeReporter(report);
    const counted = new Set<string>();
    for (const { taskId, findingId } of next) {
      const id = findingId ?? taskId;
      if (counted.has(id)) continue;
      counted.add(id);
      trace('task.finding_committed', {
        taskId,
        ...(findingId && { findingId, creditId: randomUUID() }),
        documentRef: key,
        docType: ref.type,
        revision,
      });
    }
  }

  clear() {
    this.delivered.clear();
    this.evidence.clear();
    this.retained.clear();
  }
}
