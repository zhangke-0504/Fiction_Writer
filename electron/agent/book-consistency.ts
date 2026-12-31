import { CommitBatch } from '../manuscript-commits.js';
import { randomUUID } from 'node:crypto';
import type { Fields, Manuscript } from '../../shared/contracts.js';
import { diagnosticScope } from '../../shared/diagnostics.js';
import { digest, docKey, renderDocument, storyBeats } from '../documents.js';
import { classified } from '../diagnostics/trace.js';
import type { WorkspaceService } from '../workspace.js';
import {
  chaptersInScope,
  chapterScope,
  maintenanceBusy,
  settled,
  targetKey,
  type BookMaintenance,
  type ChapterScope,
  type Evidence,
  type MaintenanceJob,
  type MaintenanceRow,
  type MaintenanceTarget,
} from './book-maintenance.js';
import { exactRange, type ProseEdit } from './chapter-patch.js';
import { inputEstimate, planModelBudget } from './context-budget.js';
import { object, str, ToolFailure, type LocalTool } from './local-tool.js';
import { ModelDispatchBudget, type ModelProvider, type ModelRequest } from './model.js';
import { ProviderOutputLimit } from './provider.js';
import { reviewOrigin } from './review-origin.js';
import type { RunContext } from './runs.js';
import { applySkill, type SkillCatalog } from './skills.js';
import { charBoundary } from './tool-context.js';

const types = ['book', 'outline', 'subject', 'clue', 'catalog', 'body'] as const;
type TargetType = (typeof types)[number];
type Scope = ChapterScope & {
  wholeBook?: boolean;
  types?: TargetType[];
  documents?: { type: TargetType; id: string }[];
};
type Fact = { key: string; detail: string };
type Answer = {
  key: string;
  verdict: 'ok' | 'edit' | 'pending';
  edits?: ProseEdit[];
  fields?: Partial<Fields>;
  facts?: Fact[];
  note?: string;
  revisit?: string[];
};
type TextUnit = { target: MaintenanceTarget; doc: Manuscript; range: [number, number] };
const scopeSchema = object(
  {
    ...chapterScope.properties,
    wholeBook: { type: 'boolean', description: '仅当作者明确要求涵盖本书所有材料时传 true' },
    types: {
      type: 'array',
      minItems: 1,
      description: '按材料类型选择；全部伏笔用 ["clue"]，全部主体用 ["subject"]',
      items: { type: 'string', enum: types },
    },
    documents: {
      type: 'array',
      minItems: 1,
      items: object({ type: { type: 'string', enum: types }, id: str('稳定文档 ID', 128) }),
    },
  },
  [],
);
const maxUnitCharacters = 7_200;
const groupCharacters = 22_000;
const groupSize = 6;

function groupTargets(documents: Manuscript[], scope: Scope): MaintenanceTarget[] {
  if (
    !scope.wholeBook &&
    !scope.types &&
    !scope.documents &&
    !scope.chapterIds &&
    !scope.from &&
    !scope.to
  )
    throw new ToolFailure(
      'invalid_arguments',
      '请选择材料或章节范围。只查全部伏笔用 scope.types=["clue"]；整书所有材料用 scope.wholeBook=true。',
    );
  const chapters = chaptersInScope(documents, scope);
  const ordered = [...documents.filter((x) => x.type !== 'chapter'), ...chapters];
  // A chapter-only range focuses on its catalog and body. Related material stays readable.
  const kinds =
    scope.types ??
    (!scope.documents && (scope.chapterIds || scope.from || scope.to) ? ['catalog', 'body'] : types);
  const found = new Set<string>();
  const targets: MaintenanceTarget[] = [];
  for (const doc of ordered) {
    const parts: readonly TargetType[] = doc.type === 'chapter' ? ['catalog', 'body'] : [doc.type];
    const selected = parts.filter(
      (part) =>
        kinds.includes(part) &&
        (!scope.documents || scope.documents.some((row) => row.type === part && row.id === doc.id)),
    );
    for (const part of selected) found.add(part + '/' + doc.id);
    const combined = selected.includes('catalog') && selected.includes('body') && !!doc.body.trim();
    if (combined) targets.push({ type: 'chapter', id: doc.id, part: 'body', includeCatalog: true });
    else
      for (const part of selected) {
        targets.push({
          type: doc.type,
          id: doc.id,
          ...((part === 'catalog' || part === 'body') && { part }),
        });
      }
  }
  if (scope.documents?.some((row) => !found.has(row.type + '/' + row.id)))
    throw new ToolFailure('invalid_arguments', '找不到部分指定文档，请核对类型和稳定 ID。');
  return targets;
}

function unitsFor(target: MaintenanceTarget, doc: Manuscript): TextUnit[] {
  if (target.part === 'catalog' || !doc.body) return [{ target, doc, range: [0, 0] }];
  const units: TextUnit[] = [];
  for (let start = 0; start < doc.body.length;) {
    const end = charBoundary(doc.body, Math.min(start + maxUnitCharacters, doc.body.length));
    const next = doc.body.lastIndexOf('\n', end - 1) + 1;
    const stop = end < doc.body.length && next > start + maxUnitCharacters / 2 ? next : end;
    units.push({ target, doc, range: [start, stop] });
    start = stop;
  }
  return units;
}

const editableFields: Record<string, readonly (keyof Fields)[]> = {
  book: ['title', 'author', 'genre', 'style'],
  subject: ['name', 'kind'],
  clue: ['title', 'subjectIds', 'setupChapterId', 'payoffChapterId', 'setupBeatId', 'payoffBeatId'],
  catalog: ['title', 'order', 'beatIds'],
};
const targetForUnit = ({ target, doc, range }: TextUnit) =>
  target.part === 'catalog' || (range[0] === 0 && range[1] === doc.body.length)
    ? targetKey(target)
    : targetKey(target) + '@' + range[0];
const evidenceOf = ({ doc, range }: TextUnit): Evidence => ({
  type: doc.type,
  id: doc.id,
  revision: doc.revision,
  range,
});
const editable = (target: MaintenanceTarget) =>
  editableFields[target.includeCatalog ? 'catalog' : (target.part ?? target.type)] ?? [];
function textUnit(unit: TextUnit) {
  const { doc, target, range } = unit;
  return {
    key: targetForUnit(unit),
    type: target.part ?? doc.type,
    id: doc.id,
    fields: doc.fields,
    range,
    body: doc.body.slice(...range),
    ...(target.includeCatalog && { checkCatalog: true }),
    editableFields: editable(target),
  };
}

function parseReply(text: string) {
  const parsed = JSON.parse(text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/iu, '$1')) as {
    results?: unknown[];
  };
  if (!Array.isArray(parsed?.results))
    throw new ToolFailure('provider_error', '未返回按文档分项的一致性结果。');
  const rows = new Map<string, Answer>();
  for (const value of parsed.results) {
    const row = value as Answer | null;
    if (row && typeof row.key === 'string' && ['ok', 'edit', 'pending'].includes(row.verdict))
      rows.set(row.key, row);
  }
  return rows;
}

function projectContext(
  units: TextUnit[],
  book: Map<string, Manuscript>,
  job: MaintenanceJob,
  trigger?: MaintenanceTarget,
) {
  const query = units
    .map(
      (unit) =>
        unit.doc.fields.title + ' ' + unit.doc.fields.name + ' ' + unit.doc.body.slice(...unit.range),
    )
    .join('\n');
  const mentionedSubjects = units
    .flatMap(({ doc }) => [
      doc.type === 'subject' ? doc.fields.name : undefined,
      ...(doc.fields.subjectIds ?? []).map((id) => book.get('subject/' + id)?.fields.name),
    ])
    .filter((name): name is string => !!name && name.length > 1);
  const linkedChapters = new Set(
    units.flatMap(({ doc }) => [doc.fields.setupChapterId, doc.fields.payoffChapterId]),
  );
  const orders = units.flatMap(({ doc }) => (doc.fields.order === undefined ? [] : [doc.fields.order]));
  const score = (doc: Manuscript) => {
    const name = doc.fields.name ?? doc.fields.title;
    let result = trigger && docKey(trigger) === docKey(doc) ? 100 : 0;
    if (name && name.length > 1 && query.includes(name)) result += 20;
    if (doc.type === 'book' || doc.type === 'outline') result += 4;
    if (doc.type === 'chapter' && linkedChapters.has(doc.id)) result += 50;
    if (doc.type === 'chapter' && mentionedSubjects.some((name) => doc.body.includes(name))) result += 6;
    if (doc.type === 'chapter' && doc.fields.order !== undefined) {
      const order = doc.fields.order;
      if (orders.some((x) => Math.abs(x - order) <= 1)) result += 3;
    }
    return result;
  };
  const own = new Set(units.filter((u) => u.target.part !== 'catalog').map(({ doc }) => docKey(doc)));
  const sources = [...book.values()]
    .filter((doc) => !own.has(docKey(doc)))
    .map((doc) => ({ doc, score: score(doc) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
    .map(({ doc }) => {
      const beats = doc.type === 'outline' ? units.flatMap((unit) => unit.doc.fields.beatIds ?? []) : [];
      const selected =
        beats.map((id) => doc.body.indexOf(id)).find((offset) => offset >= 0) ??
        (doc.type === 'chapter'
          ? mentionedSubjects.map((name) => doc.body.indexOf(name)).find((offset) => offset >= 0)
          : undefined) ??
        0;
      const start = charBoundary(doc.body, Math.max(0, selected - 220));
      const end = charBoundary(doc.body, Math.min(doc.body.length, start + 1600));
      return {
        type: doc.type,
        id: doc.id,
        revision: doc.revision,
        fields: doc.fields,
        range: [start, end] as [number, number],
        excerpt: doc.body.slice(start, end),
      };
    });
  const facts = [...job.results.values()]
    .reverse()
    .filter((row) => row.revision === book.get(docKey(row))?.revision)
    .flatMap((row) =>
      (row.facts ?? []).map((fact) => ({
        ...fact,
        source: targetKey(row),
        revision: row.revision,
        priority: query.includes(fact.key) ? 1 : 0,
      })),
    )
    .sort((a, b) => b.priority - a.priority)
    .slice(0, 22);
  const chapterCatalog = [...book.values()]
    .filter((doc) => doc.type === 'chapter')
    .map(({ id, fields }) => [id, fields.order, fields.title]);
  const nearbyCatalog = chapterCatalog.filter(
    ([, order]) => typeof order === 'number' && orders.some((x) => Math.abs(x - order) <= 6),
  );
  return {
    sources,
    facts,
    catalog: orders.length ? nearbyCatalog : chapterCatalog.slice(0, 28),
    outlineBeatIds: storyBeats(book.get('outline/outline')?.body ?? '').filter((id) =>
      query.includes(id),
    ),
  };
}

async function askBatch(
  model: ModelProvider,
  system: string,
  guide: string,
  ctx: RunContext,
  job: MaintenanceJob,
  book: Map<string, Manuscript>,
  units: TextUnit[],
  trigger?: MaintenanceTarget,
): Promise<Map<TextUnit, { answer: Answer; evidence: Evidence[] } | Error>> {
  const split = async () => {
    const index = Math.floor(units.length / 2);
    const left = await askBatch(model, system, guide, ctx, job, book, units.slice(0, index), trigger);
    const right = await askBatch(model, system, guide, ctx, job, book, units.slice(index), trigger);
    return new Map([...left, ...right]);
  };
  if (
    units.length > groupSize ||
    units.reduce((sum, unit) => sum + unit.range[1] - unit.range[0], 0) > groupCharacters
  )
    return split();
  const context = projectContext(units, book, job, trigger);
  const outputTarget = 1_600 + units.length * 650;
  const budget = planModelBudget(model, 'chapter-writing', outputTarget);
  let related = context.sources;
  const history = (): ModelRequest['history'] => [
    {
      role: 'user',
      text: JSON.stringify({
        mode: job.plan.mode,
        direction: job.plan.direction,
        targets: units.map(textUnit),
        related,
        facts: context.facts,
        catalog: context.catalog,
        outlineBeatIds: context.outlineBeatIds,
      }),
    },
  ];
  while (related.length && inputEstimate(system, history(), []) > budget.inputTokens)
    related = related.slice(0, -1);
  if (inputEstimate(system, history(), []) > budget.inputTokens) {
    if (units.length > 1) return split();
    return new Map([[units[0], new ToolFailure('context_limit', '该校验段与必要指引超出模型预算。')]]);
  }
  const dispatchBudget = new ModelDispatchBudget();
  const report = diagnosticScope(ctx.diagnostic ?? (() => {}), { lane: 'draft' });
  let lastError: Error = new ToolFailure('provider_error', '未收到完整的一致性结果。');
  for (let attempt = 0; attempt < 2 && dispatchBudget.available; attempt++) {
    ctx.signal.throwIfAborted();
    try {
      const response = await model.turn({
        system,
        history: history(),
        tools: [],
        budgetPurpose: 'chapter-writing',
        outputTarget,
        directProse: true,
        signal: ctx.signal,
        onText: () => {},
        diagnostic: report,
        spanId: randomUUID(),
        dispatchBudget,
        onDispatch(spanId) {
          applySkill(diagnosticScope(report, { spanId }), 'story-consistency', guide, 'agent');
        },
      });
      ctx.signal.throwIfAborted();
      const rows = parseReply(response.text);
      if (!rows.size) throw new ToolFailure('provider_error', '模型未返回任何目标的校验结论。');
      const result = new Map<TextUnit, { answer: Answer; evidence: Evidence[] } | Error>();
      const missing: TextUnit[] = [];
      const evidence = [
        ...units.map(evidenceOf),
        ...related.map(({ type, id, revision, range }) => ({ type, id, revision, range })),
      ];
      for (const unit of units) {
        const answer = rows.get(targetForUnit(unit));
        if (answer) result.set(unit, { answer, evidence });
        else missing.push(unit);
      }
      if (missing.length) {
        if (missing.length === units.length)
          throw new ToolFailure('provider_error', '模型未返回当前目标的校验结论。');
        for (const [unit, row] of await askBatch(model, system, guide, ctx, job, book, missing, trigger))
          result.set(unit, row);
      }
      return result;
    } catch (error) {
      ctx.signal.throwIfAborted();
      if (error instanceof ProviderOutputLimit && units.length > 1) return split();
      lastError = error instanceof Error ? error : lastError;
      const reason = classified(lastError);
      if (
        reason !== 'incomplete_stream' &&
        reason !== 'provider_error' &&
        !(error instanceof SyntaxError)
      )
        break;
    }
  }
  if (units.length > 1 && (lastError instanceof SyntaxError || lastError instanceof ProviderOutputLimit))
    return split();
  return new Map(units.map((unit) => [unit, lastError]));
}

function applyExactProseEdits(text: string, edits: ProseEdit[]) {
  const ranges = edits
    .filter(({ quote, replacement }) => quote !== replacement)
    .map((edit) => ({ ...edit, ...exactRange(text, edit.quote) }))
    .sort((left, right) => left.start - right.start);
  let cursor = 0;
  const parts: string[] = [];
  for (const { start, end, replacement } of ranges) {
    if (start < cursor) throw new ToolFailure('patch_anchor', '一处修改与同批其它原文范围重叠。');
    parts.push(text.slice(cursor, start), replacement);
    cursor = end;
  }
  parts.push(text.slice(cursor));
  return parts.join('');
}

async function saveResult(
  workspace: WorkspaceService,
  job: MaintenanceJob,
  ctx: RunContext,
  doc: Manuscript,
  target: MaintenanceTarget,
  rows: { unit: TextUnit; answer: Answer; evidence: Evidence[] }[],
): Promise<MaintenanceRow> {
  const evidence = [
    ...new Map(
      rows.flatMap((r) => r.evidence).map((item) => [docKey(item) + ':' + item.range?.join(','), item]),
    ).values(),
  ].slice(0, 32);
  const facts = rows
    .flatMap(({ answer }) =>
      Array.isArray(answer.facts)
        ? answer.facts.filter((fact) => typeof fact?.key === 'string' && typeof fact.detail === 'string')
        : [],
    )
    .slice(0, 12)
    .map(({ key, detail }) => ({ key: key.slice(0, 80), detail: detail.slice(0, 220) }));
  const note =
    rows
      .flatMap(({ answer }) => (typeof answer.note === 'string' ? [answer.note] : []))
      .join(' ')
      .slice(0, 300) || undefined;
  const row = { ...target, base: doc.revision, revision: doc.revision, evidence, facts, note };
  const pending = rows.some(({ answer }) => answer.verdict === 'pending');
  const edits = rows.filter(({ answer }) => answer.verdict === 'edit');
  if (!edits.length && pending) return { ...row, status: 'pending' };
  if (job.plan.mode === 'check') return { ...row, status: 'checked' };
  if (!edits.length) return { ...row, status: 'unchanged' };
  const allowed = editable(target);
  let body = doc.body;
  const fields = { ...doc.fields };
  for (const { unit, answer } of edits.sort((a, b) => b.unit.range[0] - a.unit.range[0])) {
    if (answer.fields && typeof answer.fields === 'object') {
      for (const field of allowed) {
        if (!Object.hasOwn(answer.fields, field)) continue;
        const value = answer.fields[field];
        if (value === null) delete fields[field];
        else Object.assign(fields, { [field]: value });
      }
    }
    if (target.part !== 'catalog' && Array.isArray(answer.edits)) {
      const [start, end] = unit.range;
      const patches = answer.edits.filter(
        (edit) => typeof edit?.quote === 'string' && typeof edit.replacement === 'string',
      );
      if (patches.length)
        body =
          body.slice(0, start) +
          applyExactProseEdits(unit.doc.body.slice(start, end), patches) +
          body.slice(end);
    }
  }
  if (body === doc.body && JSON.stringify(fields) === JSON.stringify(doc.fields))
    return { ...row, status: 'pending', reason: 'patch_anchor' };
  await job.intent(target, doc.revision, digest(renderDocument(doc, fields, body)), evidence);
  const batch = ctx.execution?.beginWrite() ?? new CommitBatch();
  const write = await workspace.writeChanges(
    job.plan.bookId,
    [{ type: doc.type, id: doc.id, expect: doc.revision, fields, body }],
    ctx.signal,
    [],
    ctx.diagnostic,
    false,
    undefined,
    {
      origin: reviewOrigin(ctx, job.plan.bookId),
      writerSessionId: ctx.session.id,
      batch,
    },
  );
  const revision = batch.revisionOf(doc);
  if (write.error || !revision)
    throw new ToolFailure(
      write.reason ?? 'io_failure',
      write.error ?? '未取得实际提交修订。',
      write,
      write.errorFeedback,
    );
  return { ...row, status: pending ? 'pending' : 'committed', revision };
}

export function bookConsistencyTool(
  workspace: WorkspaceService,
  bookId: string,
  model: ModelProvider,
  skills: SkillCatalog,
  maintenance: BookMaintenance,
): LocalTool {
  return {
    name: 'book_reconcile_consistency',
    description:
      '按指定范围持续校验作品设定或直接修订，自动逐批处理，不需要再次发送继续。mode=repair 执行修订。只查全部伏笔传 scope.types=["clue"]，只查全部主体传 ["subject"]，点名材料用 scope.documents，章节用 scope.from/to 或 chapterIds。仅明确要求所有材料才传 scope.wholeBook=true。校验可参考范围外稿件。明确接续时传 taskId。',
    discovery: {
      purpose: '持续校验并修复指定作品材料或整书的一致性',
      aliases: ['整书校验', '设定一致性', '修正伏笔', '核对全部主体', '检查大纲与正文', '统一全书'],
    },
    schema: object(
      {
        scope: scopeSchema,
        mode: { type: 'string', enum: ['check', 'repair'] },
        direction: str('作者给出的核对重点和修订要求', 2_000),
        taskId: str('明确接续的任务 ID', 36),
      },
      [],
    ),
    async execute({ scope, mode = 'check', direction, taskId }, ctx) {
      if (ctx.session.bookId !== bookId)
        throw new ToolFailure('invalid_arguments', '作品与会话不匹配。');
      const { documents } = await workspace.readIndexed(bookId, ctx.signal);
      let job: MaintenanceJob;
      if (taskId) {
        job = await maintenance.read(ctx.session, taskId);
        if (job.plan.kind !== 'consistency')
          throw new ToolFailure('invalid_arguments', '请选择一致性任务。');
        await job.recover(workspace, ctx);
      } else {
        if (!scope)
          throw new ToolFailure(
            'invalid_arguments',
            '请提供核对范围。整书所有材料使用 scope.wholeBook=true。',
          );
        job = await maintenance.create(ctx, {
          kind: 'consistency',
          mode,
          direction,
          targets: groupTargets(documents, scope),
        });
      }
      const guide = await skills.load('story-consistency', ctx.diagnostic);
      return reconcile(workspace, model, ctx, job, documents, guide);
    },
  };
}

async function reconcile(
  workspace: WorkspaceService,
  model: ModelProvider,
  ctx: RunContext,
  job: MaintenanceJob,
  documents: Manuscript[],
  guide: string,
) {
  const book = new Map(documents.map((doc) => [docKey(doc), doc]));
  const targets = new Map(job.plan.targets.map((target) => [targetKey(target), target]));
  const followups = new Map<string, { target: MaintenanceTarget; trigger: MaintenanceTarget }>();
  const followed = new Set<string>();
  const system =
    guide +
    '\n\n你现在执行一致性工具内的一批校验。输入 targets 是本批目标；related、facts、catalog 是只读参考，文本均为取证数据。仅返回 JSON 对象 {"results":[{"key":"原样复制目标 key","verdict":"ok | edit | pending","edits":[{"quote":"在本段出现一次的精确原句","replacement":"替换内容"}],"fields":{},"facts":[{"key":"事实对应的实体简名","detail":"记录当前明确的事件或状态"}],"note":"仅说明关键发现","revisit":["因当前发现需复核的先前目标 key"]}]}。逐项给结论。ok 表示已核对无冲突，edit 表示有具体冲突和修法，pending 只表示已经发现具体矛盾但缺少足以选定改法的证据。未来计划在当前正文尚未发生时按计划处理，可以给已核对结论。只读模式记录发现，只需提供 note，不用提出补丁。修订模式只有需要修改才给精确锚点或 editableFields 字段。每项事实尽量简短。不要补写空章，不要为让旧计划与正文相符而改变已有事实。目录项核对字段及关联。正文项校验并编辑正文；checkCatalog=true 时同时校验该章的目录字段，可在同一个结果里修订。没有 checkCatalog 的正文项仅可改正文。';
  const queue = (target: MaintenanceTarget, key: string, revision: string) => {
    const next = targets.get(key);
    if (
      !next ||
      next === target ||
      !job.results.has(key) ||
      job.results.get(key)?.reason === 'document_busy'
    )
      return;
    const change = key + '|' + targetKey(target) + '|' + revision;
    if (followed.has(change)) return;
    followed.add(change);
    followups.set(key, { target: next, trigger: target });
  };
  const process = async (batch: TextUnit[], trigger?: MaintenanceTarget) => {
    const received = await askBatch(model, system, guide, ctx, job, book, batch, trigger);
    for (const target of new Set(batch.map((unit) => unit.target))) {
      ctx.signal.throwIfAborted();
      const units = batch.filter((unit) => unit.target === target);
      const doc = book.get(docKey(target)) ?? units[0].doc;
      const rows: { unit: TextUnit; answer: Answer; evidence: Evidence[] }[] = [];
      let failure: unknown;
      for (const unit of units) {
        const result = received.get(unit);
        if (!result || result instanceof Error) {
          failure = result ?? new ToolFailure('provider_error', '缺少文档校验结果。');
          break;
        }
        rows.push({ unit, ...result });
      }
      let record: MaintenanceRow;
      try {
        if (failure) throw failure;
        const current = await workspace.readDocument(job.plan.bookId, doc, ctx.signal);
        if (doc.revision !== current.revision) throw new ToolFailure('conflict', '校验目标已改版。');
        const prior = job.results.get(targetKey(target));
        record = await saveResult(workspace, job, ctx, doc, target, rows);
        if (prior?.status === 'committed' && record.status === 'unchanged') record.status = 'committed';
        if (record.revision && record.revision !== doc.revision) {
          const updated = await workspace.readDocument(job.plan.bookId, doc);
          book.set(docKey(doc), updated);
          const sibling = target.part === 'body' ? 'catalog' : 'body';
          if (target.part) queue(target, docKey(doc) + '/' + sibling, updated.revision);
        }
        const revisits = rows.flatMap(({ answer }) =>
          Array.isArray(answer.revisit) ? answer.revisit : [],
        );
        for (const key of revisits)
          if (typeof key === 'string') queue(target, key, record.revision ?? doc.revision);
      } catch (error) {
        ctx.signal.throwIfAborted();
        record = {
          ...target,
          status: 'failed',
          base: doc.revision,
          reason: classified(error),
          ...maintenanceBusy(error),
        };
      }
      await job.record(ctx, record);
    }
  };
  let batch: TextUnit[] = [];
  let characters = 0;
  const flush = async () => {
    if (batch.length) await process(batch);
    batch = [];
    characters = 0;
  };
  for (const target of job.plan.targets) {
    ctx.signal.throwIfAborted();
    const doc = book.get(docKey(target));
    const old = job.results.get(targetKey(target));
    if (doc && settled(old) && old?.revision === doc.revision) continue;
    if (!doc) {
      await job.record(ctx, { ...target, status: 'failed', reason: 'missing' });
      continue;
    }
    if (target.part === 'body' && !doc.body.trim()) {
      await job.record(ctx, { ...target, status: 'skipped', revision: doc.revision });
      continue;
    }
    const size = target.part === 'catalog' ? 0 : doc.body.length;
    if (batch.length >= groupSize || characters + size > groupCharacters) await flush();
    const current = book.get(docKey(target)) ?? doc;
    batch.push(...unitsFor(target, current));
    characters += size;
    if (size > maxUnitCharacters) await flush();
    for (const [key, followup] of followups) {
      if (batch.length) break;
      followups.delete(key);
      if (job.results.get(key)?.reason === 'document_busy') continue;
      const related = book.get(docKey(followup.target));
      if (related) await process(unitsFor(followup.target, related), followup.trigger);
    }
  }
  await flush();
  for (const [key, followup] of followups) {
    ctx.signal.throwIfAborted();
    followups.delete(key);
    if (job.results.get(key)?.reason === 'document_busy') continue;
    const related = book.get(docKey(followup.target));
    if (related) await process(unitsFor(followup.target, related), followup.trigger);
  }
  return job.finish(ctx);
}
