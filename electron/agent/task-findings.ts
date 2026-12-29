import { randomUUID } from 'node:crypto';
import { GFM, parser } from '@lezer/markdown';
import type { DocRef } from '../../shared/contracts.js';
import { noDiagnostic, type ReportDiagnostic } from '../../shared/diagnostics.js';
import { docKey } from '../documents.js';
import { safeReporter } from '../diagnostics/trace.js';
import type { PlanningFinding } from './task-planning.js';
import type { TaskReport } from './task-result.js';
import { webSourceFingerprint } from './web-research.js';

const itemLimit = 8;
const quoteLimit = 160;
const markdown = parser.configure(GFM);
const contentBlock = /^(?:Paragraph|Task|TableHeader|TableRow|ATXHeading[1-6]|SetextHeading[12])$/u;

// This optional metadata must not participate in validation of the whole write batch.
export const taskFindingsSchema = {
  description:
    '可选数组：[{findingId, quote}] 或旧式 [{taskId, url, quote}]，只标注本轮实际采用的发现。' +
    'quote 是与来源链接同段的成稿短句（4–160 字），不是网页原文；最多记录 8 条，标注错误不影响保存。',
};

type Finding = { taskId: string; source: string; quote: string; findingId?: string };

function citedBlocks(body: string) {
  const blocks: { text: string[]; sources: Set<string> }[] = [];
  // Match inside leaf paragraphs (including lists and blockquotes), not their containers.
  // A table can put the source in another cell, but not on a different row.
  markdown.parse(body).iterate({
    enter(block) {
      if (!contentBlock.test(block.name)) return;
      const sources = new Set<string>();
      const text: string[] = [];
      let start = block.from;
      block.node.cursor().iterate((node) => {
        if (node.name === 'Link') {
          const url = node.node.getChild('URL');
          if (url) {
            const raw = body.slice(url.from, url.to);
            const href = raw.startsWith('<') && raw.endsWith('>') ? raw.slice(1, -1) : raw;
            const source = webSourceFingerprint(href.replace(/\\([\\<>&()])/gu, '$1'));
            if (source) sources.add(source);
          }
        } else if (!['InlineCode', 'Image', 'Autolink', 'URL', 'Comment'].includes(node.name)) return;
        // Neither a citation's own label nor text inside code is a saved claim.
        text.push(body.slice(start, node.from));
        start = node.to;
        return false;
      });
      if (sources.size) {
        text.push(body.slice(start, block.to));
        blocks.push({ text, sources });
      }
      return false;
    },
  });
  return blocks;
}

const contains = (blocks: ReturnType<typeof citedBlocks>, finding: Finding) =>
  blocks.some(
    ({ text, sources }) =>
      sources.has(finding.source) && text.some((part) => part.includes(finding.quote)),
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
    const blocks = citedBlocks(body);
    const next = (carried ?? []).filter((finding) => contains(blocks, finding));
    if (Array.isArray(declared)) {
      const previous = citedBlocks(previousBody);
      const limit = next.length + itemLimit;
      for (const value of declared) {
        if (next.length >= limit) break;
        if (!value || typeof value !== 'object') continue;
        const { findingId, taskId, url, quote } = value as Record<string, unknown>;
        if (typeof quote !== 'string') continue;
        const text = quote.trim();
        if (text.length < 4 || text.length > quoteLimit) continue;
        let finding: Finding;
        if (findingId !== undefined) {
          if (typeof findingId !== 'string') continue;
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
          contains(blocks, finding) &&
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
