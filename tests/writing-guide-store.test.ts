import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { WritingGuideStore } from '../electron/writing-guide-store.js';
import { guideIds, outlineTemplateId, proseGuideIds, type GuideId } from '../shared/writing-guides.js';

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(join(tmpdir(), 'fw-writing-guides-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const state = join(root, 'state');
  const settings = join(state, 'writing-guides', 'settings.json');
  const overrides = join(state, 'writing-guides', 'overrides');
  const skills = join(root, 'app', 'skills');
  const references = join(skills, 'write-chapter', 'references');
  const preface = join(skills, 'write-chapter', 'PROSE.md');
  await fs.mkdir(references, { recursive: true });
  await fs.writeFile(preface, '前言\n');
  for (const id of proseGuideIds) await fs.writeFile(join(references, id + '.md'), '正文 ' + id);
  await fs.writeFile(join(references, 'outline-template.md'), '随包大纲模板');
  return {
    root,
    state,
    settings,
    overrides,
    skills,
    preface,
    references,
    store: new WritingGuideStore(skills, state),
  };
}

test('guide choices, custom Markdown and intentionally cleared files survive restart and upgrade', async (t) => {
  const { store, state, skills, root, overrides, references } = await fixture(t);
  const original = await store.list();
  assert.equal(original.settings.enabled, true);
  assert.deepEqual(
    guideIds.map((id) => original.settings.selected[id]),
    guideIds.map(() => true),
  );
  assert.deepEqual(
    original.documents.map(({ id }) => id),
    guideIds,
  );
  assert.ok(original.documents.every((row) => !row.custom && row.text && !row.error));
  await assert.rejects(fs.stat(state), { code: 'ENOENT' });
  const text = '# 角色\r\n\r\n\u{1f4d6} 想做的事\n';
  await Promise.all([
    store.toggle(false, 'character-building'),
    store.toggle(false),
    store.save('character-building', text),
    store.save(outlineTemplateId, ''),
  ]);
  assert.deepEqual((await fs.readdir(overrides)).sort(), [
    'character-building.md',
    'outline-template.md',
  ]);
  assert.equal(await fs.readFile(join(overrides, 'character-building.md'), 'utf8'), text);
  await fs.writeFile(join(references, 'chapter-guide.md'), '新版章节指南');
  await fs.writeFile(join(references, 'character-building.md'), '新版人物指南');
  const reopened = new WritingGuideStore(skills, state);
  const updated = await reopened.list();
  assert.equal(updated.settings.enabled, false);
  assert.equal(updated.settings.selected['character-building'], false);
  const find = (id: GuideId) => updated.documents.find((row) => row.id === id);
  assert.deepEqual(find('character-building'), { id: 'character-building', custom: true, text });
  assert.deepEqual(find(outlineTemplateId), { id: outlineTemplateId, custom: true, text: '' });
  assert.deepEqual(find('chapter-guide'), { id: 'chapter-guide', custom: false, text: '新版章节指南' });
  const otherRoot = new WritingGuideStore(skills, join(root, 'other'));
  assert.deepEqual(await otherRoot.settings(), original.settings);
  assert.deepEqual((await otherRoot.readGuides(['character-building'])).items, [
    { id: 'character-building', source: 'default', text: '新版人物指南' },
  ]);
  await reopened.toggle(true);
  assert.deepEqual((await reopened.readGuides(['character-building', outlineTemplateId])).items, [
    { id: 'character-building', skip: 'disabled' },
    { id: outlineTemplateId, source: 'custom', text: '' },
  ]);
});

test('the six-guide catalog leaves earlier material files and choices untouched', async (t) => {
  const { store, settings, overrides } = await fixture(t);
  const retired = ['novel', 'subject', 'clue', 'outline', 'catalog'];
  const previous = Object.fromEntries(retired.map((id) => [id, false]));
  const selected = Object.fromEntries(proseGuideIds.map((id, index) => [id, index % 2 === 1]));
  await fs.mkdir(overrides, { recursive: true });
  await fs.writeFile(
    settings,
    JSON.stringify({ enabled: false, selected: { ...selected, ...previous } }),
  );
  const legacy = retired.map((id) => join(overrides, id + '.md'));
  for (const path of legacy) await fs.writeFile(path, '旧版\r\n' + path);
  await fs.writeFile(join(overrides, 'chapter-guide.md'), '保留');
  await fs.writeFile(join(overrides, 'dialogue-writing.md'), '');

  const reads = t.mock.method(fs, 'readFile');
  const upgraded = await store.list();
  assert.deepEqual(upgraded.settings, {
    enabled: false,
    selected: { ...selected, [outlineTemplateId]: true },
  });
  assert.deepEqual(
    upgraded.documents.map((row) => row.id),
    [...proseGuideIds, outlineTemplateId],
  );
  assert.deepEqual(upgraded.documents[0], { id: 'chapter-guide', text: '保留', custom: true });
  assert.deepEqual(upgraded.documents[1], { id: 'dialogue-writing', text: '', custom: true });
  assert.deepEqual(upgraded.documents[5], {
    id: outlineTemplateId,
    text: '随包大纲模板',
    custom: false,
  });
  assert.deepEqual((await store.readGuides([outlineTemplateId])).items, [
    { id: outlineTemplateId, skip: 'global_disabled' },
  ]);
  await store.toggle(true);
  assert.deepEqual(await store.readGuides([outlineTemplateId]), {
    preface: '',
    items: [{ id: outlineTemplateId, source: 'default', text: '随包大纲模板' }],
  });
  await store.save(outlineTemplateId, '定制');
  assert.equal(await fs.readFile(join(overrides, 'outline-template.md'), 'utf8'), '定制');
  assert.deepEqual(await store.restore([outlineTemplateId]), [upgraded.documents[5]]);
  await store.save(outlineTemplateId, '再次定制');
  await store.restore([...guideIds]);
  assert.deepEqual((await fs.readdir(overrides)).sort(), retired.map((id) => id + '.md').sort());
  const paths = reads.mock.calls.map((call) => call.arguments[0]);
  assert.ok(legacy.every((path) => !paths.includes(path)));
  for (const path of legacy) assert.equal(await fs.readFile(path, 'utf8'), '旧版\r\n' + path);
  const saved = JSON.parse(await fs.readFile(settings, 'utf8'));
  assert.deepEqual(saved.selected, { ...previous, ...selected, [outlineTemplateId]: true });
});

test('a disabled guide, its override and unused prose preface are not read during generation', async (t) => {
  const { store, settings, overrides } = await fixture(t);
  await store.save('chapter-guide', '不发送');
  await store.toggle(false, 'chapter-guide');
  await store.toggle(false);
  const reads = t.mock.method(fs, 'readFile');
  const paths = () => reads.mock.calls.map((call) => call.arguments[0]);
  assert.deepEqual(
    (await store.readGuides(guideIds)).items,
    guideIds.map((id) => ({ id, skip: 'global_disabled' })),
  );
  assert.deepEqual(paths(), [settings]);
  await store.toggle(true);
  await store.save(outlineTemplateId, '  仅模板\n');
  reads.mock.resetCalls();
  assert.deepEqual(await store.readGuides([outlineTemplateId, 'chapter-guide', outlineTemplateId]), {
    preface: '',
    items: [
      { id: 'chapter-guide', skip: 'disabled' },
      { id: outlineTemplateId, source: 'custom', text: '仅模板' },
    ],
  });
  assert.deepEqual(paths(), [settings, join(overrides, 'outline-template.md')]);
  await store.toggle(false, outlineTemplateId);
  reads.mock.resetCalls();
  assert.deepEqual(await store.readGuides([outlineTemplateId]), {
    preface: '',
    items: [{ id: outlineTemplateId, skip: 'disabled' }],
  });
  assert.deepEqual(paths(), [settings]);
  await store.toggle(true, 'chapter-guide');
  assert.deepEqual(await store.readGuides(['chapter-guide']), {
    preface: '前言',
    items: [{ id: 'chapter-guide', source: 'custom', text: '不发送' }],
  });
});

test('a failed replace preserves prior text and choices without exposing contents or leaving temp files', async (t) => {
  const { store, overrides, root } = await fixture(t);
  await store.save(outlineTemplateId, '旧内容');
  const previous = await store.toggle(false, 'hook-techniques');
  const rename = t.mock.method(fs, 'rename', async () => {
    throw new Error(root + ' 私有文本');
  });
  await assert.rejects(store.save(outlineTemplateId, '未发布'), { message: '无法访问写作指南' });
  await assert.rejects(store.toggle(false), { message: '无法访问写作指南' });
  rename.mock.restore();
  assert.deepEqual(await store.settings(), previous);
  assert.deepEqual((await store.readGuides([outlineTemplateId])).items, [
    { id: outlineTemplateId, source: 'custom', text: '旧内容' },
  ]);
  assert.deepEqual(await fs.readdir(overrides), ['outline-template.md']);
  await store.save(outlineTemplateId, '再次保存');
  assert.equal(await fs.readFile(join(overrides, 'outline-template.md'), 'utf8'), '再次保存');
});

test('restore resolves each ID separately and keeps switches and failed overrides', async (t) => {
  const { store, overrides, references } = await fixture(t);
  await store.save(outlineTemplateId, '  旧版模板\r\n');
  await store.save('character-building', '人物');
  await store.save('hook-techniques', '悬念');
  await store.toggle(false, outlineTemplateId);
  const settings = await store.toggle(false);
  await fs.writeFile(join(references, 'outline-template.md'), '新版模板');
  await fs.unlink(join(references, 'character-building.md'));
  const result = await store.restore([
    outlineTemplateId,
    'character-building',
    'hook-techniques',
    'chapter-guide',
    outlineTemplateId,
  ]);
  assert.deepEqual(result, [
    { id: outlineTemplateId, custom: false, text: '新版模板' },
    { id: 'character-building', custom: true, text: '', error: true },
    { id: 'hook-techniques', custom: false, text: '正文 hook-techniques' },
    { id: 'chapter-guide', custom: false, text: '正文 chapter-guide' },
  ]);
  assert.deepEqual(await fs.readdir(overrides), ['character-building.md']);
  assert.equal(await fs.readFile(join(overrides, 'character-building.md'), 'utf8'), '人物');
  assert.deepEqual(await store.settings(), settings);
});

test('unreadable settings or file contents fail closed without modifying private data', async (t) => {
  const { store, settings, overrides, preface } = await fixture(t);
  await store.toggle(false);
  const malformed = '私有内容';
  await fs.writeFile(settings, malformed);
  await assert.rejects(store.settings(), { message: '无法访问写作指南' });
  await assert.rejects(store.toggle(true), { message: '无法访问写作指南' });
  assert.equal(await fs.readFile(settings, 'utf8'), malformed);
  const listed = await store.list();
  assert.equal(listed.settingsError, true);
  assert.equal(listed.settings.enabled, false);
  assert.deepEqual((await store.readGuides([outlineTemplateId])).items, [
    { id: outlineTemplateId, skip: 'unavailable' },
  ]);
  await fs.writeFile(
    settings,
    JSON.stringify({ enabled: true, selected: { [outlineTemplateId]: 'false' } }),
  );
  assert.equal((await store.list()).settingsError, true);
  await fs.unlink(settings);
  await store.save('character-building', '人物');
  await fs.writeFile(join(overrides, 'character-building.md'), Buffer.from([0x80]));
  const docs = await store.list();
  assert.equal(docs.documents.find((row) => row.id === 'character-building')?.error, true);
  await assert.rejects(store.save('character-building', '意外替代'));
  assert.equal((await store.restore(['character-building']))[0].error, true);
  assert.deepEqual(await fs.readFile(join(overrides, 'character-building.md')), Buffer.from([0x80]));
  assert.deepEqual(await store.readGuides(['character-building', 'chapter-guide']), {
    items: [
      { id: 'chapter-guide', source: 'default', text: '正文 chapter-guide' },
      { id: 'character-building', skip: 'unavailable' },
    ],
    preface: '前言',
  });
  await fs.unlink(preface);
  assert.deepEqual(await store.readGuides(['chapter-guide']), {
    items: [{ id: 'chapter-guide', skip: 'unavailable' }],
    preface: '',
  });
  assert.deepEqual(await store.readGuides([outlineTemplateId]), {
    items: [{ id: outlineTemplateId, source: 'default', text: '随包大纲模板' }],
    preface: '',
  });
});

test('only registered guide IDs are writable and built-ins can also be opened read-only', async (t) => {
  const { store, skills, references } = await fixture(t);
  const builtIns = new WritingGuideStore(skills);
  assert.deepEqual(await builtIns.list(), await store.list());
  await assert.rejects(builtIns.save(outlineTemplateId, '更改'));
  await assert.rejects(builtIns.restore([outlineTemplateId]));
  await assert.rejects(builtIns.toggle(false));
  const unknown = '../outline-template' as GuideId;
  await assert.rejects(store.save(unknown, '更改'));
  await assert.rejects(store.toggle(false, unknown));
  await assert.rejects(store.restore([outlineTemplateId, unknown]));
  await assert.rejects(store.save('outline' as GuideId, '旧模板'));
  assert.equal(await fs.readFile(join(references, 'outline-template.md'), 'utf8'), '随包大纲模板');
});

test('concurrent reads observe complete serialized choices, saves and resets', async (t) => {
  const { store } = await fixture(t);
  const first = store.save(outlineTemplateId, '初稿');
  const readFirst = store.readGuides([outlineTemplateId]);
  const second = store.save(outlineTemplateId, '终稿');
  const readSecond = store.readGuides([outlineTemplateId]);
  const reset = store.restore([outlineTemplateId]);
  const readReset = store.readGuides([outlineTemplateId]);
  await store.settle();
  await Promise.all([first, second, reset]);
  assert.deepEqual((await readFirst).items, [{ id: outlineTemplateId, source: 'custom', text: '初稿' }]);
  assert.deepEqual((await readSecond).items, [
    { id: outlineTemplateId, source: 'custom', text: '终稿' },
  ]);
  assert.deepEqual((await readReset).items, [
    { id: outlineTemplateId, source: 'default', text: '随包大纲模板' },
  ]);
});
