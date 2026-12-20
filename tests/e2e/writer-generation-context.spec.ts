import { _electron as electron, expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { readReceipt } from '../../electron/agent/tool-receipts.js';
import type {
  BookView,
  Manuscript,
  ModelProfile,
  RuntimeView,
  Session,
} from '../../shared/contracts.js';
import { modelFixtureRpc as rpc } from './model-fixtures.js';
import { guideMethods } from '../../shared/guide-rpc.js';
import {
  guideIds,
  outlineTemplateId,
  proseGuideIds,
  type GuideId,
} from '../../shared/writing-guides.js';

const marker = (id: GuideId) => 'GUIDE_FIXTURE_' + id + '_END';

const outline = 'Neri follows the tide map from the harbor to the east gate.';
const expansion = 'Expand only the existing outline with a second route.';
const secondRoute = 'The fog closes the route home.';
const plan: Step = {
  name: 'book_get_context',
  args: { type: 'outline', documentId: 'outline', includeOutlineTemplate: true },
};
const subject = 'Neri navigates using a copper compass.';
const clue = 'A broken notch points toward the east gate.';
const clueBody = `## 可见线索\n\n${clue}`;
const chapterIds = ['harbor', 'east-gate'];
const chapterTitles = ['Harbor', 'East Gate'];
const chapterBodies = [
  'Neri turned her copper compass toward the harbor and traced the broken notch on the tide map.',
  'Neri followed the notch through the east gate and slipped her copper compass into her pocket.',
];
const stages = [
  'Save only the outline for Neri and the tide map.',
  'Keep that outline and save only Neri as a subject.',
  'Save only the broken notch as a clue.',
  'Save the two chapter titles in the catalog. Leave both chapters empty.',
  'Continue the prepared novel and write the two chapters, using the saved setting and clue.',
];
const direct = 'Write a complete two-chapter novel about Neri and the tide map in this blank book.';

type Step = { name: string; args: object };
type Wire = {
  tools?: { function: { name: string } }[];
  messages: { role: string; content: string }[];
};

function delivery(outlineRevision: string) {
  const apply = (...operations: object[]): Step => ({
    name: 'book_apply_changes',
    args: { operations },
  });
  return [
    [
      apply({
        type: 'outline',
        id: 'outline',
        action: 'update',
        revision: outlineRevision,
        body: outline,
      }),
    ],
    [
      apply({
        type: 'subject',
        id: 'neri',
        action: 'create',
        fields: { name: 'Neri', kind: 'character' },
        body: subject,
      }),
    ],
    [
      apply({
        type: 'clue',
        id: 'notch',
        action: 'create',
        fields: { title: 'Broken notch' },
        body: clueBody,
      }),
    ],
    [
      apply(
        ...chapterIds.map((id, index) => ({
          type: 'chapter',
          id,
          action: 'create',
          fields: { title: chapterTitles[index], order: index + 1, subjectIds: ['neri'] },
        })),
      ),
    ],
    chapterIds.map((chapterId, index) => ({
      name: 'book_generate_chapter',
      args: { chapterId, mode: 'draft', direction: `${chapterTitles[index]}-scene`, clueIds: ['notch'] },
    })),
  ];
}

for (const mode of ['staged', 'direct'] as const) {
  test(`a blank novel can complete ${mode} generation through Writer`, async ({}, info) => {
    const root = info.outputPath('app');
    const issues: unknown[] = [];
    const proseRequests: string[] = [];
    const positions = new Map<string, number>();
    let outlineRevision = '';
    let callId = 0;
    const server = createServer(async (request, response) => {
      const send = (delta: object, reason: string) => {
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        const data = { choices: [{ index: 0, delta, finish_reason: reason }] };
        response.end(`data: ${JSON.stringify(data)}\n\ndata: [DONE]\n\n`);
      };
      try {
        let raw = '';
        for await (const chunk of request) raw += chunk;
        const wire = JSON.parse(raw) as Wire;
        const expectGuides = (ids: readonly GuideId[]) => {
          for (const id of guideIds) {
            expect(raw.split(marker(id)).length - 1, id).toBe(Number(ids.includes(id)));
          }
        };
        const authorIndex = wire.messages.findLastIndex(({ role }) => role === 'user');
        const author = wire.messages[authorIndex]?.content ?? '';
        if (!wire.tools?.length) {
          if (author.startsWith('已有梦记：')) {
            expectGuides([]);
            return send({ content: '[]' }, 'stop');
          }
          expectGuides(mode === 'direct' ? proseGuideIds : []);
          const index = chapterTitles.findIndex((title) => author.includes(`${title}-scene`));
          expect(index).toBeGreaterThanOrEqual(0);
          expect(author).toContain(outline);
          expect(author).toContain(subject);
          expect(author).toContain(clue);
          if (index === 1) expect(author).toContain(chapterBodies[0]);
          proseRequests.push(chapterIds[index]);
          return send({ content: chapterBodies[index] }, 'stop');
        }
        const phase = stages.indexOf(author);
        expect(phase >= 0 || author === direct || author === expansion).toBe(true);
        if (phase > 0) {
          expect(wire.messages.slice(0, authorIndex)).toContainEqual({
            role: 'user',
            content: stages[phase - 1],
          });
        }
        const steps = delivery(outlineRevision);
        const position = positions.get(author) ?? 0;
        const load: Step = { name: 'skill_load', args: { name: 'generate-novel' } };
        const extend: Step = {
          name: 'book_apply_changes',
          args: {
            operations: [
              {
                type: 'outline',
                id: 'outline',
                action: 'update',
                revision: outlineRevision,
                append: secondRoute,
              },
            ],
          },
        };
        const sequence =
          author === direct
            ? [load, ...steps.flat()]
            : author === expansion
              ? [plan, extend]
              : phase === 0
                ? [plan, ...steps[0]]
                : steps[phase];
        const step = sequence[position];
        const planning = position === 1 && (author === direct || author === expansion || phase === 0);
        expectGuides(planning ? [outlineTemplateId] : []);
        if (planning) {
          expect(wire.messages.find((row) => row.role === 'system')?.content).toContain(
            marker(outlineTemplateId),
          );
          expect(JSON.stringify(wire.messages.filter((row) => row.role !== 'system'))).not.toContain(
            'GUIDE_FIXTURE_',
          );
        }
        const result = wire.messages.slice(authorIndex + 1).findLast(({ role }) => role === 'tool');
        if (result) expect(JSON.parse(result.content)).toMatchObject({ ok: true });
        if (planning && author !== direct) {
          expect(JSON.parse(result!.content)).toMatchObject({
            value: {
              document: {
                type: 'outline',
                id: 'outline',
                revision: outlineRevision,
                body: author === expansion ? outline : '',
              },
            },
          });
        }
        if (!step) return send({ content: 'The requested material has been saved.' }, 'stop');
        expect(wire.tools.map(({ function: tool }) => tool.name)).toContain(step.name);
        positions.set(author, (positions.get(author) ?? 0) + 1);
        return send(
          {
            tool_calls: [
              {
                index: 0,
                id: `generation-${++callId}`,
                function: { name: step.name, arguments: JSON.stringify(step.args) },
              },
            ],
          },
          'tool_calls',
        );
      } catch (error) {
        issues.push(error);
        if (!response.headersSent) response.writeHead(500);
        response.end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
    try {
      app = await electron.launch({
        args: ['.'],
        env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
      });
      const page = await app.firstWindow();
      for (const id of guideIds) await rpc(page, guideMethods.save, { id, text: marker(id) });
      const profile = await rpc<ModelProfile>(page, 'profiles.save', {
        name: 'Local generation fixture',
        model: 'fixture',
        apiKey: 'fixture',
        protocol: 'chat',
        baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
      });
      const { id: bookId } = await rpc<{ id: string }>(page, 'book.create', {
        title: 'Tide Map',
        summary: 'A harbor story.',
      });
      const { id: sessionId } = await rpc<Session>(page, 'session.create', { bookId });
      const documents = async () => {
        const { documents } = await rpc<BookView>(page, 'book.read', { bookId });
        return Promise.all(
          documents.map(({ type, id }) =>
            rpc<Manuscript>(page, 'book.doc.read', { bookId, doc: { type, id } }),
          ),
        );
      };
      const initial = await documents();
      const content = (doc: Manuscript) => doc.type !== 'book' && !!doc.body.trim();
      expect(initial.filter(content)).toEqual([]);
      outlineRevision = initial.find(({ type }) => type === 'outline')!.revision;
      const runIds = new Set<string>();
      const run = async (prompt: string) => {
        const { runId } = await rpc<{ runId: string }>(page, 'session.start', {
          id: sessionId,
          profileId: profile.id,
          prompt,
        });
        runIds.add(runId);
        const status = () =>
          rpc<RuntimeView>(page, 'runtime.snapshot', { bookId }).then(
            ({ sessions }) => sessions.find(({ session }) => session.id === sessionId)?.run,
          );
        await expect.poll(async () => (await status())?.status, { timeout: 15_000 }).not.toBe('running');
        expect(issues).toEqual([]);
        expect(await status()).toMatchObject({ id: runId, status: 'completed' });
      };
      const chapters = (docs: Manuscript[]) =>
        docs
          .filter(({ type }) => type === 'chapter')
          .sort((a, b) => (a.fields.order ?? 0) - (b.fields.order ?? 0));
      if (mode === 'staged') {
        for (const [index, prompt] of stages.slice(0, -1).entries()) {
          await run(prompt);
          const saved = await documents();
          expect(
            saved
              .filter(content)
              .map(({ type }) => type)
              .sort(),
          ).toEqual(['outline', 'subject', 'clue'].slice(0, index + 1).sort());
          expect(chapters(saved).map(({ id, body }) => [id, body])).toEqual(
            index === 3 ? chapterIds.map((id) => [id, '']) : [],
          );
          expect(proseRequests).toEqual([]);
          if (index === 0) {
            outlineRevision = saved.find((doc) => doc.type === 'outline')!.revision;
            await run(expansion);
            const updated = await documents();
            expect(updated.filter(content).map((doc) => doc.type)).toEqual(['outline']);
            expect(updated.find((doc) => doc.type === 'outline')!.body).toContain(secondRoute);
            expect(chapters(updated)).toEqual([]);
          }
        }
        await rpc(page, guideMethods.toggle, { enabled: false });
        await run(stages[4]);
      } else {
        await run(direct);
      }
      const saved = await documents();
      const savedOutline = saved.find(({ type }) => type === 'outline')!.body;
      expect(savedOutline).toContain(outline);
      if (mode === 'staged') expect(savedOutline).toContain(secondRoute);
      else expect(savedOutline).toBe(outline);
      expect(saved.find(({ type }) => type === 'subject')?.body).toBe(subject);
      expect(saved.find(({ type }) => type === 'clue')?.body).toBe(clueBody);
      expect(chapters(saved).map(({ id, body, fields }) => [id, body, fields.subjectIds])).toEqual(
        chapterIds.map((id, index) => [id, chapterBodies[index], ['neri']]),
      );
      expect(proseRequests).toEqual(chapterIds);
      const history = await readFile(join(root, 'state', 'sessions', `${sessionId}.jsonl`), 'utf8');
      expect(history).not.toContain('GUIDE_FIXTURE_');
      const receipts = history
        .split('\n')
        .filter((line) => line.trim())
        .map((line) => readReceipt(JSON.parse(line).toolReceipt));
      const commits = receipts.flatMap((receipt) =>
        receipt && runIds.has(receipt.runId) ? receipt.commits : [],
      );
      for (const { type, id, revision } of saved.filter(content)) {
        expect(commits).toContainEqual({ type, id, operation: 'write', revision });
      }
      expect(commits).toHaveLength(mode === 'staged' ? 8 : 7);
    } finally {
      await app?.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
}
