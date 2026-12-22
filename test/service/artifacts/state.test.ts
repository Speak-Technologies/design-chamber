// The service-owned state of a new type (documentation/specs/phase-4-library-and-canvas-technical.md §A.4):
// P1 an item the agent made is picked up with a provisional state and its artifact.json untouched; P2 the agent
// may switch the type while nothing is claimed or written; rule 4 fixes the type once the item has content; and
// a rename keeps every key the agent wrote, in its order, changing only `title` and `updated`. Also the create:
// every scaffold path goes through the containment checks, and a failed create removes the folder it made.

import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { ARTIFACT_STATE_FILE, parseArtifactState, type ArtifactState } from '../../../src/shared/artifact-types.ts';
import { createArtifact } from '../../../src/service/artifacts/create.ts';
import { createArtifactStore, type ArtifactStore } from '../../../src/service/artifacts/store.ts';
import { ApiError } from '../../../src/service/http.ts';
import { createFakeContext, type FakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { beforeDataRegistry, fakeRegistry, type FakeAdapterOptions, type FakeTypeId } from './fake-types.ts';

const NOW = new Date('2026-12-20T10:00:00.000Z');

const rig = async (t: TestContext, adapters: Partial<Record<FakeTypeId, FakeAdapterOptions>> = {}): Promise<{ tmp: TmpRoot; ctx: FakeContext; store: ArtifactStore }> => {
  const tmp = await useTmpRoot(t, 'dc-artifact-state-');
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  // No hub: the test calls reconcile itself, so nothing runs behind its back.
  const store = createArtifactStore({ settings: ctx.settings, log: ctx.log, registry: fakeRegistry(adapters), now: () => NOW });
  t.after(() => store.dispose());
  return { tmp, ctx, store };
};

const stateOf = async (tmp: TmpRoot, slug: string): Promise<ArtifactState | null> => {
  const text = await readFile(tmp.at(`${slug}/${ARTIFACT_STATE_FILE}`), 'utf8').catch(() => null);
  return text === null ? null : parseArtifactState(JSON.parse(text));
};

const contract = (type: string, title: string, extra: Record<string, unknown> = {}): string =>
  `${JSON.stringify({ schema: 'design-chamber/artifact@1', type, title, ...extra }, null, 2)}\n`;

test('P1: an item the agent made is picked up with a provisional state; artifact.json is not touched', async (t) => {
  const { tmp, store } = await rig(t);
  await tmp.writeDesign('roadmap', { 'artifact.json': contract('whiteboard', 'Roadmap') });
  const before = await tmp.read('roadmap/artifact.json');
  await store.reconcile('roadmap');
  const state = await stateOf(tmp, 'roadmap');
  assert.ok(state !== null);
  assert.equal(state.type, 'whiteboard');
  assert.equal(state.provisional, true);
  assert.equal(state.sessionId, null);
  assert.deepEqual(state.comments, []);
  assert.equal(await tmp.read('roadmap/artifact.json'), before);
  const summary = await store.summary('roadmap');
  assert.equal(summary.type, 'whiteboard');
  // A second reconcile has nothing to adopt: the state file stays as written.
  const written = await tmp.read(`roadmap/${ARTIFACT_STATE_FILE}`);
  await store.reconcile('roadmap');
  assert.equal(await tmp.read(`roadmap/${ARTIFACT_STATE_FILE}`), written);
});

test('P2: before anything is claimed or written, the agent may switch the type', async (t) => {
  const { tmp, store } = await rig(t);
  await tmp.writeDesign('numbers', { 'artifact.json': contract('whiteboard', 'Numbers') });
  await store.reconcile('numbers');
  assert.equal((await stateOf(tmp, 'numbers'))?.type, 'whiteboard');
  await tmp.write('numbers/artifact.json', contract('data', 'Numbers'));
  await store.reconcile('numbers');
  const state = await stateOf(tmp, 'numbers');
  assert.equal(state?.type, 'data');
  assert.equal(state?.provisional, true);
  const summary = await store.summary('numbers');
  if (summary.type === 'unknown') return assert.fail('the item reads as unknown');
  assert.equal(summary.type, 'data');
  assert.ok(!summary.warnings.some((warning) => warning.code === 'type-changed'));
});

test('rule 4: once an item has content and is claimed, its type stays; the switch is a warning, nothing written', async (t) => {
  const { tmp, store } = await rig(t);
  await tmp.writeDesign('offsite', { 'artifact.json': contract('whiteboard', 'Offsite'), 'board.json': '{"items":[1]}' });
  await store.reconcile('offsite');
  // The user claims it (P4): the provisional flag goes.
  await store.patch('offsite', { sessionId: 'ses_abc' });
  assert.equal((await stateOf(tmp, 'offsite'))?.provisional, undefined);
  const stateText = await tmp.read(`offsite/${ARTIFACT_STATE_FILE}`);

  await tmp.write('offsite/artifact.json', contract('data', 'Offsite'));
  const artifactText = await tmp.read('offsite/artifact.json');
  await store.reconcile('offsite');
  assert.equal(await tmp.read(`offsite/${ARTIFACT_STATE_FILE}`), stateText);
  assert.equal(await tmp.read('offsite/artifact.json'), artifactText);
  const summary = await store.summary('offsite');
  if (summary.type === 'unknown') return assert.fail('the item reads as unknown');
  assert.equal(summary.type, 'whiteboard');
  const warning = summary.warnings.find((one) => one.code === 'type-changed');
  assert.ok(warning !== undefined);
  assert.match(warning.message, /stays one/);
  // Every route that dispatches by type sees the item as what it is.
  const known = await store.assertKnownType('offsite');
  assert.equal(known.as === 'artifact' ? known.type : null, 'whiteboard');
});

test('rule 4 also holds for an item nobody claimed yet: content fixes its type', async (t) => {
  const { tmp, store } = await rig(t);
  await tmp.writeDesign('sketch', { 'artifact.json': contract('whiteboard', 'Sketch') });
  await store.reconcile('sketch');
  await tmp.write('sketch/board.json', '{"items":[1]}');
  await tmp.write('sketch/artifact.json', contract('data', 'Sketch'));
  await store.reconcile('sketch');
  assert.equal((await stateOf(tmp, 'sketch'))?.type, 'whiteboard');
  assert.equal((await store.summary('sketch')).type, 'whiteboard');
});

test('a rename keeps every key the agent wrote, in its order; only title and updated change', async (t) => {
  const { tmp, store } = await rig(t);
  const original = `{\n  "zeta": [1, 2],\n  "schema": "design-chamber/artifact@1",\n  "type": "whiteboard",\n  "title": "Old name",\n  "agentNote": { "keep": true, "nested": ["a"] },\n  "updated": "2026-01-01T00:00:00.000Z",\n  "x-later-field": null\n}\n`;
  await tmp.writeDesign('plans', { 'artifact.json': original, 'board.json': '{"items":[1]}' });
  await store.reconcile('plans');
  const summary = await store.patch('plans', { title: 'New name' });
  assert.equal(summary.title, 'New name');
  const written: Record<string, unknown> = JSON.parse(await tmp.read('plans/artifact.json'));
  assert.deepEqual(Object.keys(written), ['zeta', 'schema', 'type', 'title', 'agentNote', 'updated', 'x-later-field']);
  assert.deepEqual(written.zeta, [1, 2]);
  assert.deepEqual(written.agentNote, { keep: true, nested: ['a'] });
  assert.equal(written['x-later-field'], null);
  assert.equal(written.title, 'New name');
  assert.equal(written.updated, NOW.toISOString());
});

test('a rename keeps what the agent writes into artifact.json while it is being saved', async (t) => {
  // The item is summarized after artifact.json was read and before it is written: the agent's rewrite lands there.
  let rewrite: (() => Promise<void>) | null = null;
  const { tmp, store } = await rig(t, {
    whiteboard: {
      summarize: async () => {
        const run = rewrite;
        rewrite = null;
        await run?.();
        return { pending: false, counts: [], warnings: [] };
      },
    },
  });
  await tmp.writeDesign('plans', { 'artifact.json': contract('whiteboard', 'Old name'), 'board.json': '{"items":[1]}' });
  await store.reconcile('plans');
  rewrite = async () => void (await tmp.write('plans/artifact.json', contract('whiteboard', 'Old name', { agentNote: 'written during the rename' })));
  const summary = await store.patch('plans', { title: 'New name' });
  assert.equal(rewrite, null, 'the agent wrote during the rename');
  assert.equal(summary.title, 'New name');
  const written: Record<string, unknown> = JSON.parse(await tmp.read('plans/artifact.json'));
  assert.equal(written.agentNote, 'written during the rename');
  assert.equal(written.title, 'New name');
});

test('a rename never writes over an artifact.json that no longer parses', async (t) => {
  const { tmp, store } = await rig(t);
  await tmp.writeDesign('broken', { 'artifact.json': contract('whiteboard', 'Broken'), 'board.json': '{"items":[1]}' });
  await store.reconcile('broken');
  await writeFile(tmp.at('broken/artifact.json'), '{ "type": "whiteboard", ');
  await assert.rejects(store.patch('broken', { title: 'Mended' }), (error: unknown) => error instanceof ApiError && error.code === 'conflict');
  assert.equal(await tmp.read('broken/artifact.json'), '{ "type": "whiteboard", ');
});

test('create writes the state, then artifact.json, then the scaffold inside the new folder', async (t) => {
  const { tmp, ctx, store } = await rig(t);
  const slug = await createArtifact(
    { settings: ctx.settings, store, log: ctx.log, hub: ctx.hub, now: () => NOW },
    { type: 'whiteboard', title: 'Launch plan', brief: 'Sticky notes', projectDirectory: null, sessionId: 'ses_1', from: 'library' },
  );
  assert.equal(slug, 'launch-plan');
  assert.deepEqual((await readdir(tmp.at(slug))).sort(), ['.chamber', 'artifact.json', 'board.json']);
  const state = await stateOf(tmp, slug);
  assert.equal(state?.type, 'whiteboard');
  assert.equal(state?.provisional, undefined);
  assert.equal(state?.sessionId, 'ses_1');
  assert.equal(JSON.parse(await tmp.read(`${slug}/artifact.json`)).title, 'Launch plan');
  assert.ok(ctx.events.some((event) => event.slug === slug && event.kind === 'added' && event.origin === 'user'));
});

test('a scaffold path that steps out, or names a reserved file, is refused before any folder is made', async (t) => {
  for (const rel of ['../escape.txt', '/abs.txt', 'a/../../out.txt', 'design.json', 'Screens/x.html', '.chamber/state.json', 'artifact.json', 'a\\..\\b.txt']) {
    const { tmp, ctx, store } = await rig(t, { whiteboard: { scaffold: () => [{ rel, bytes: new Uint8Array([1]) }] } });
    await assert.rejects(
      createArtifact({ settings: ctx.settings, store, log: ctx.log }, { type: 'whiteboard', title: 'Bad scaffold', brief: '', projectDirectory: null, sessionId: null, from: 'library' }),
      (error: unknown) => error instanceof ApiError && error.code === 'internal',
      rel,
    );
    assert.deepEqual(await readdir(tmp.root), [], rel);
    assert.deepEqual(await readdir(path.dirname(tmp.root)).then((names) => names.filter((name) => name === 'escape.txt' || name === 'out.txt')), [], rel);
  }
});

test('a scaffold write that fails removes the folder the create made', async (t) => {
  // A link inside the new folder can't exist yet, so the failure is a scaffold path whose parent is a file.
  const { tmp, ctx, store } = await rig(t, {
    whiteboard: {
      scaffold: () => [
        { rel: 'notes', bytes: new Uint8Array([1]) },
        { rel: 'notes/inner.txt', bytes: new Uint8Array([2]) },
      ],
    },
  });
  await assert.rejects(createArtifact({ settings: ctx.settings, store, log: ctx.log, hub: ctx.hub }, { type: 'whiteboard', title: 'Half made', brief: '', projectDirectory: null, sessionId: null, from: 'library' }));
  assert.deepEqual(await readdir(tmp.root), []);
  assert.ok(!ctx.events.some((event) => event.kind === 'added'));
});

test('a type this build does not ship is refused before anything is written', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-artifact-state-');
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  // A build from before data pages shipped (Phase 4 PR 4): data is named, not shipped.
  const store = createArtifactStore({ settings: ctx.settings, log: ctx.log, registry: beforeDataRegistry() });
  t.after(() => store.dispose());
  const input = { title: 'Numbers', brief: '', projectDirectory: null, sessionId: null, from: 'library' as const };
  await assert.rejects(createArtifact({ settings: ctx.settings, store, log: ctx.log }, { ...input, type: 'data' }), (error: unknown) => error instanceof ApiError && error.code === 'conflict' && error.message === "Data pages aren't available in this version of Design Chamber yet.");
  await assert.rejects(createArtifact({ settings: ctx.settings, store, log: ctx.log }, { ...input, type: 'mindmap' }), (error: unknown) => error instanceof ApiError && error.code === 'bad-request');
  await assert.rejects(createArtifact({ settings: ctx.settings, store, log: ctx.log }, { ...input, type: 'canvas' }), (error: unknown) => error instanceof ApiError && error.code === 'bad-request');
  assert.deepEqual(await readdir(tmp.root), []);
});

test('a state naming a type this build cannot open shows the unknown card with a cleaned title', async (t) => {
  const { tmp, store } = await rig(t);
  await tmp.writeDesign('offsite', { 'artifact.json': contract('whiteboard', 'Off‮site\u0007 plan') });
  await store.reconcile('offsite');
  const statePath = `offsite/${ARTIFACT_STATE_FILE}`;
  const state = JSON.parse(await tmp.read(statePath)) as Record<string, unknown>;
  await tmp.write(statePath, JSON.stringify({ ...state, type: 'mindmap' }));
  const summary = await store.summary('offsite');
  if (summary.type !== 'unknown') return assert.fail('the item should read as unknown');
  assert.equal(summary.declared, 'mindmap');
  assert.equal(summary.title, 'Offsite plan');
});
