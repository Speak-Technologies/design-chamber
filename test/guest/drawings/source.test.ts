// A canvas's drawings as an open board (src/guest/drawings/source.ts), over the guest's fake service: the whiteboard's
// save loop, merge, drafts and undo, reached through the drawings routes and told apart from a whiteboard's.
// Mutations that must turn it red: listen for board.json; share the whiteboard's draft key; drop
// `refuses`; make the wall's page an undo step; let the fake save a sticky.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { drawingsSource, ensureWallPage, openDrawingsDoc } from '../../../src/guest/drawings/source.ts';
import { createFakeService } from '../../../src/guest/fake-services.ts';
import { createServiceClient, type ServiceClient } from '../../../src/guest/service-client.ts';
import type { BoardDoc, BoardDocOptions, DocChanges } from '../../../src/guest/whiteboard/doc.ts';
import { applyOps } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { BoardFile, BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { DRAWING_TYPE_MESSAGE, DRAWING_WALL_MESSAGE, drawingsForWall, emptyDrawings } from '../../../src/shared/drawings.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';
import { createClock, createDraftStore, settle, sha } from '../whiteboard/rig.ts';

const text = (id: string, words: string, page = 'main'): BoardOp => ({ op: 'add', page, item: { id, type: 'text', x: 0, y: 0, w: 200, h: 40, text: words } as never });
const wordsOf = (board: BoardFile | null, wall = 'main'): unknown[] => (board === null ? [] : (drawingsForWall(board, wall)?.items ?? []).map((item) => item.text));

const rigOf = async () => {
  const service = createFakeService();
  const entry = [...service.designs.entries()].find(([, one]) => one.design.kind === 'canvas');
  assert.ok(entry !== undefined);
  const [slug, design] = entry;
  delete design.files['drawings.json'];
  design.design.walls = [{ id: 'main', name: 'Main' }, { id: 'flows', name: 'Flows' }];
  const paths: string[] = [];
  let hold: ((path: string) => boolean) | null = null;
  const client: ServiceClient = createServiceClient({
    serviceRequest: async (request) => {
      paths.push(`${request.method} ${request.path}`);
      if (hold?.(request.path) === true) throw new Error('The request never arrived.');
      return service.handle(request);
    },
  });
  const clock = createClock();
  const draft = createDraftStore();
  const listeners = new Set<Parameters<DocChanges>[0]>();
  const events = async (since: number, epoch: string) =>
    JSON.parse((await service.handle({ method: 'GET', path: '/changes', query: { since: String(since), epoch } })).body) as { epoch: string; seq: number; events: ChangeEvent[] };
  let { epoch, seq } = await events(0, '');
  const deliver = async (): Promise<ChangeEvent[]> => {
    const batch = await events(seq, epoch);
    ({ epoch, seq } = batch);
    for (const listener of [...listeners]) listener({ reset: false, events: batch.events });
    await settle();
    return batch.events;
  };
  const open = async (writer: string, options: Partial<BoardDocOptions> = {}): Promise<BoardDoc> => {
    const doc = openDrawingsDoc(client, slug, () => design.design.walls ?? [], {
      writer,
      timers: clock,
      draft,
      changes: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      ...options,
    });
    await settle();
    return doc;
  };
  const save = async (...docs: BoardDoc[]): Promise<void> => {
    for (let n = 0; n < 40 && docs.some((doc) => doc.state().pending > 0); n += 1) {
      await clock.advance(1_000);
      await deliver();
    }
    await deliver();
  };
  const file = (): BoardFile => {
    const parsed = parseBoard(design.files['drawings.json'] ?? '');
    assert.ok(parsed.ok);
    return parsed.board;
  };
  return { service, slug, design, client, clock, draft, paths, deliver, open, save, file, holdOn: (test: ((path: string) => boolean) | null) => (hold = test) };
};

const did = (outcome: { ok: boolean }): void => assert.equal(outcome.ok, true, JSON.stringify(outcome));

test('a canvas nobody has drawn on opens ready and empty; the first drawing is saved to drawings.json, never through a board route', async () => {
  const rig = await rigOf();
  const doc = await rig.open('w_view00000a');
  assert.equal(doc.state().phase, 'ready');
  assert.deepEqual(doc.state().board, emptyDrawings());
  did(doc.apply([text('d_1', 'Start here')], 'Text'));
  await rig.save(doc);
  assert.deepEqual(doc.state().save, { kind: 'saved' });
  assert.deepEqual(wordsOf(rig.file()), ['Start here']);
  assert.ok(rig.paths.every((path) => path.includes(`/designs/${rig.slug}/drawings`)), rig.paths.join('\n'));
  // Its own echo is not read again.
  const reads = rig.paths.filter((path) => path.startsWith('GET')).length;
  await rig.deliver();
  assert.equal(rig.paths.filter((path) => path.startsWith('GET')).length, reads);
});

test('two views drawing at once lose nothing, and each shows what the other drew', async () => {
  const rig = await rigOf();
  const rail = await rig.open('w_rail00000a');
  const page = await rig.open('w_page00000a');
  did(rail.apply([text('r_1', 'From the rail')], 'Text'));
  did(page.apply([text('p_1', 'From the page')], 'Text'));
  await rig.save(rail, page);
  assert.deepEqual(wordsOf(rig.file()).sort(), ['From the page', 'From the rail']);
  for (const doc of [rail, page]) {
    assert.deepEqual(wordsOf(doc.state().board).sort(), ['From the page', 'From the rail']);
    assert.ok(doc.state().notices.every((notice) => !('clashes' in notice) || notice.clashes.length === 0), 'nothing clashed');
  }
});

test('a wall gets its page before its first drawing, and undo takes the drawing back but not the page', async () => {
  const rig = await rigOf();
  const doc = await rig.open('w_view00000a');
  did(ensureWallPage(doc, { id: 'flows', name: 'Flows' }));
  assert.equal(doc.state().canUndo, false, 'the page is not the user\'s step');
  did(doc.apply([text('f_1', 'On flows', 'flows')], 'Text'));
  assert.deepEqual(ensureWallPage(doc, { id: 'flows', name: 'Flows' }), { ok: true, changed: false });
  await rig.save(doc);
  assert.deepEqual(wordsOf(rig.file(), 'flows'), ['On flows']);
  assert.equal(doc.undo(), true);
  await rig.save(doc);
  assert.deepEqual(drawingsForWall(rig.file(), 'flows'), { id: 'flows', title: 'Flows', items: [] });
  assert.equal(doc.redo(), true);
  await rig.save(doc);
  assert.deepEqual(wordsOf(rig.file(), 'flows'), ['On flows']);
});

test('the same wall started from both sides is one page, whatever each called it', async () => {
  const rig = await rigOf();
  const doc = await rig.open('w_view00000a');
  did(ensureWallPage(doc, { id: 'flows', name: 'Flows' }));
  did(doc.apply([text('mine', 'Mine', 'flows')], 'Text'));
  const agent = applyOps(emptyDrawings(), [{ op: 'page-add', page: { id: 'flows', title: 'The checkout flows', parent: null }, index: 0 }, text('agents', 'The agent’s', 'flows')]).board;
  rig.service.drawings.agentWrite(rig.slug, serializeBoard(agent));
  await rig.save(doc);
  assert.deepEqual(doc.state().save, { kind: 'saved' });
  assert.deepEqual(rig.file().pages.map((page) => page.id), ['flows', 'main'], 'no flows_2, which is no wall and could never be saved');
  assert.deepEqual(wordsOf(rig.file(), 'flows').sort(), ['Mine', 'The agent’s']);
});

test('a change the service would refuse is refused before it is queued, so later drawings are still saved', async () => {
  const rig = await rigOf();
  const doc = await rig.open('w_view00000a');
  const sticky: BoardOp = { op: 'add', page: 'main', item: { id: 's', type: 'sticky', x: 0, y: 0, w: 100, h: 100, text: 'x' } as never };
  assert.deepEqual(doc.apply([sticky], 'Sticky'), { ok: false, message: DRAWING_TYPE_MESSAGE });
  assert.deepEqual(ensureWallPage(doc, { id: 'gone', name: 'Gone' }), { ok: false, message: DRAWING_WALL_MESSAGE });
  assert.equal(doc.state().pending, 0);
  did(doc.apply([text('d_1', 'Fine')], 'Text'));
  await rig.save(doc);
  assert.deepEqual(wordsOf(rig.file()), ['Fine']);
  // The fake says the same as the source, so the harness cannot save what the service would not.
  const base = sha(rig.design.files['drawings.json'] ?? '');
  await assert.rejects(drawingsSource(() => []).send(rig.client, rig.slug, { base, writer: 'w_view00000b', seq: 1, ops: [sticky], uploadId: null }), new RegExp(DRAWING_TYPE_MESSAGE));
});

test('unsaved drawings come back after a reload, under a key no whiteboard of that name reads', async () => {
  const rig = await rigOf();
  rig.holdOn((path) => path.endsWith('/patch'));
  const doc = await rig.open('w_view00000a');
  did(doc.apply([text('d_1', 'Not saved yet')], 'Text'));
  await rig.clock.advance(5_000);
  doc.dispose();
  await settle();
  const keys = [...rig.draft.values.keys()];
  assert.deepEqual(keys, [`drawings-draft:${rig.slug}:w_view00000a`]);
  rig.holdOn(null);
  const again = await rig.open('w_view00000b');
  assert.deepEqual(wordsOf(again.state().board), ['Not saved yet']);
  await rig.save(again);
  assert.deepEqual(wordsOf(rig.file()), ['Not saved yet']);
  assert.deepEqual([...rig.draft.values.keys()], []);
});

test('a file that breaks keeps the last good drawings on show, read only, in a canvas\'s own words', async () => {
  const rig = await rigOf();
  const doc = await rig.open('w_view00000a');
  did(doc.apply([text('d_1', 'Good')], 'Text'));
  await rig.save(doc);
  rig.service.drawings.agentWrite(rig.slug, '{ "schema": ');
  await rig.deliver();
  await rig.clock.advance(10_000);
  assert.deepEqual(wordsOf(doc.state().board), ['Good']);
  assert.equal(doc.state().readOnlyReason, 'The drawings are read only until their file is fixed. Your unsaved changes are kept.');
  assert.equal(doc.apply([text('d_2', 'x')], 'Text').ok, false);
});

test('an older service has no such route: the doc says it failed and does not keep asking', async () => {
  const rig = await rigOf();
  const client = createServiceClient({ serviceRequest: async () => ({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'not-found', message: 'Design Chamber’s service has no such route.' }) }) as never });
  const clock = createClock();
  const doc = openDrawingsDoc(client, rig.slug, () => [], { timers: clock });
  await settle();
  assert.equal(doc.state().phase, 'failed');
  assert.equal(doc.state().board, null);
  assert.equal(clock.pending(), 0);
  doc.dispose();
});

test('a page design is refused by the fake as by the service', async () => {
  const rig = await rigOf();
  const entry = [...rig.service.designs.entries()].find(([, one]) => one.design.kind === 'page');
  assert.ok(entry !== undefined);
  await assert.rejects(rig.client.call('GET /designs/:slug/drawings', { params: { slug: entry[0] }, query: {} }), /Only a canvas can be drawn on/);
});
