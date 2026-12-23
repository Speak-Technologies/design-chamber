// A canvas's drawings as an open board (src/guest/drawings/source.ts), over the guest's fake service: the whiteboard's
// save loop, merge, drafts and undo, reached through the drawings routes and told apart from a whiteboard's.
// Mutations that must turn it red: listen for board.json; share the whiteboard's draft key; drop
// `refuses`; make the wall's page an undo step; let the fake save a sticky.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { drawingsSource, ensureWallPage, openDrawingsDoc, readDrawingsVersion } from '../../../src/guest/drawings/source.ts';
import { createFakeService } from '../../../src/guest/fake-services.ts';
import { createServiceClient, type ServiceClient } from '../../../src/guest/service-client.ts';
import type { BoardDoc, BoardDocOptions, DocChanges } from '../../../src/guest/whiteboard/doc.ts';
import { applyOps } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { BoardFile, BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { DRAWING_TYPE_MESSAGE, drawingsForWall, emptyDrawings } from '../../../src/shared/drawings.ts';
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
    const doc = openDrawingsDoc(client, slug, () => viewWalls ?? design.design.walls ?? [], {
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
  /** A wall leaves the canvas: the service knows at once, the view when `viewWalls` says so. */
  let viewWalls: { id: string; name: string }[] | null = null;
  const file = (): BoardFile => {
    const parsed = parseBoard(design.files['drawings.json'] ?? '');
    assert.ok(parsed.ok);
    return parsed.board;
  };
  /** design.json is written: the event the view and the doc both get. */
  const agentDesign = async (): Promise<void> => {
    for (const listener of [...listeners]) listener({ reset: false, events: [{ seq: 1, slug, kind: 'files', files: ['design.json'] } as never] });
    await settle();
  };
  return { agentDesign, service, slug, design, client, clock, draft, paths, deliver, open, save, file, holdOn: (test: ((path: string) => boolean) | null) => (hold = test), viewSees: (walls: { id: string; name: string }[] | null) => (viewWalls = walls) };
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
  assert.deepEqual(doc.apply([sticky], 'Sticky'), { ok: false, message: "That kind of item can't be drawn on a canvas." });
  assert.deepEqual(ensureWallPage(doc, { id: 'gone', name: 'Gone' }), { ok: false, message: 'That wall is not on this canvas any more.' });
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

test('the drawings of an old version are read beside the open ones, null when it had none, a sentence when they can’t be read', async () => {
  const rig = await rigOf();
  const then = agentFile(itemOf('d_old', 'text', { text: 'Then' }));
  rig.service.drawings.atVersion(rig.slug, 'v1', then);
  rig.service.drawings.atVersion(rig.slug, 'v2', null);
  rig.service.drawings.atVersion(rig.slug, 'v3', '{ "schema": ');
  const board = await readDrawingsVersion(rig.client, rig.slug, 'v1');
  assert.deepEqual(board?.pages.flatMap((page) => page.items.map((item) => item.id)), JSON.parse(then).pages.flatMap((page: { items: { id: string }[] }) => page.items.map((item) => item.id)));
  assert.equal(await readDrawingsVersion(rig.client, rig.slug, 'v2'), null);
  await assert.rejects(readDrawingsVersion(rig.client, rig.slug, 'v3'), /so it shows without them/);
});

test('a page design is refused by the fake as by the service', async () => {
  const rig = await rigOf();
  const entry = [...rig.service.designs.entries()].find(([, one]) => one.design.kind === 'page');
  assert.ok(entry !== undefined);
  await assert.rejects(rig.client.call('GET /designs/:slug/drawings', { params: { slug: entry[0] }, query: {} }), /Only a canvas can be drawn on/);
});

// ---- a change the canvas no longer takes never holds up the rest (QA, tests G and H) ----

const MAIN = { id: 'main', name: 'Main' };
const FLOWS = { id: 'flows', name: 'Flows' };
/** What the user was warned of; "your unsaved changes are back" is no warning. */
const leftOut = (doc: BoardDoc): string[] => doc.state().notices.flatMap((notice) => (notice.kind === 'info' && notice.tone === 'warning' ? [notice.text] : []));
const parsedOrEmpty = (now: string | undefined): BoardFile => {
  const parsed = parseBoard(now ?? '');
  return parsed.ok ? parsed.board : emptyDrawings();
};
const LEFT_OUT = 'One of your changes no longer fits the drawings after they changed, so it was left out: That wall is not on this canvas any more.';
const itemOf = (id: string, type: string, extra: Record<string, unknown> = {}) => ({ id, type, x: 0, y: 0, w: 100, h: 100, text: 'x', ...extra }) as never;
const agentFile = (...items: never[]): string => serializeBoard({ ...emptyDrawings(), pages: [{ id: 'main', title: 'Main', items }] });

test('a wall removed before its first drawing was saved: that drawing goes with one notice, and what is drawn on main is saved', async () => {
  const rig = await rigOf();
  const doc = await rig.open('w_view00000a');
  did(ensureWallPage(doc, FLOWS));
  did(doc.apply([text('f_1', 'On flows', 'flows')], 'Text'));
  did(doc.apply([{ op: 'set', id: 'f_1', props: { x: 50 } }], 'Move'));
  did(doc.apply([text('m_0', 'Before')], 'Text'));
  rig.design.design.walls = [MAIN];
  await rig.save(doc);
  did(doc.apply([text('m_1', 'After')], 'Text'));
  await rig.save(doc);
  assert.deepEqual(doc.state().save, { kind: 'saved' });
  assert.deepEqual(wordsOf(rig.file()), ['Before', 'After']);
  assert.equal(drawingsForWall(rig.file(), 'flows'), null);
  assert.deepEqual(doc.state().board, rig.file(), 'the view shows what was saved');
  assert.deepEqual(leftOut(doc), [LEFT_OUT]);
  assert.deepEqual([...rig.draft.values.keys()], []);
  // The two drawings on main can be undone, the one that is gone is not a step any more.
  assert.equal(doc.undo(), true);
  assert.equal(doc.undo(), true);
  assert.equal(doc.state().canUndo, false);
  assert.deepEqual(leftOut(doc), [LEFT_OUT]);
});

test('the same through a draft: a reload does not bring the jam back', async () => {
  const rig = await rigOf();
  rig.holdOn((path) => path.endsWith('/patch'));
  const doc = await rig.open('w_view00000a');
  did(ensureWallPage(doc, FLOWS));
  did(doc.apply([text('f_1', 'On flows', 'flows')], 'Text'));
  did(doc.apply([text('m_1', 'On main')], 'Text'));
  await rig.clock.advance(5_000);
  doc.dispose();
  await settle();
  rig.design.design.walls = [MAIN];
  rig.holdOn(null);
  const again = await rig.open('w_view00000b');
  await rig.save(again);
  assert.deepEqual(again.state().save, { kind: 'saved' });
  assert.deepEqual(wordsOf(rig.file()), ['On main']);
  assert.equal(drawingsForWall(rig.file(), 'flows'), null);
  assert.deepEqual(again.state().board, rig.file());
  assert.deepEqual(leftOut(again), [LEFT_OUT]);
  assert.deepEqual([...rig.draft.values.keys()], []);
});

test('and through a merge: the agent writes the file after the wall went', async () => {
  const rig = await rigOf();
  const doc = await rig.open('w_view00000a');
  did(ensureWallPage(doc, FLOWS));
  did(doc.apply([text('f_1', 'On flows', 'flows'), text('m_1', 'Mine')], 'Text'));
  did(doc.apply([{ op: 'set', id: 'f_1', props: { x: 50 } }], 'Move'));
  did(doc.apply([text('m_2', 'Mine too')], 'Text'));
  rig.design.design.walls = [MAIN];
  // The first save is held back: until the service has refused one, the merge leaves the queue whole.
  rig.holdOn((path) => path.endsWith('/patch'));
  rig.service.drawings.agentWrite(rig.slug, agentFile(itemOf('a_1', 'text', { text: 'The agent’s' })));
  await rig.deliver();
  assert.deepEqual(wordsOf(doc.state().board, 'flows'), ['On flows']);
  assert.deepEqual(leftOut(doc), []);
  // Refused now, and the save after it is held: what is left is only what the canvas still takes.
  rig.holdOn((path) => path.endsWith('/patch') && leftOut(doc).length > 0);
  await rig.clock.advance(3_000);
  assert.deepEqual(leftOut(doc), [LEFT_OUT]);
  assert.deepEqual(wordsOf(doc.state().board).sort(), ['Mine too', 'The agent’s'], 'one change goes whole or not at all');
  assert.equal(doc.state().pending, 1, 'the move of the drawing that went is gone with it');
  rig.holdOn(null);
  await rig.save(doc);
  assert.deepEqual(doc.state().save, { kind: 'saved' });
  assert.deepEqual(wordsOf(rig.file()).sort(), ['Mine too', 'The agent’s']);
  assert.deepEqual(leftOut(doc), [LEFT_OUT]);
});

for (const through of ['merge', 'draft'] as const) {
  test(`design.json half written, so the view sees only main: the drawing on flows waits, through a ${through}`, async () => {
    const rig = await rigOf();
    rig.holdOn((path) => path.endsWith('/patch'));
    let doc = await rig.open('w_view00000a');
    did(ensureWallPage(doc, FLOWS));
    did(doc.apply([text('f_1', 'On flows', 'flows')], 'Text'));
    if (through === 'draft') {
      await rig.clock.advance(1_000);
      doc.dispose();
      await settle();
    }
    rig.service.drawings.designHalfWritten(rig.slug, true);
    rig.viewSees([MAIN]);
    rig.holdOn(null);
    if (through === 'draft') doc = await rig.open('w_view00000b');
    else rig.service.drawings.agentWrite(rig.slug, agentFile(itemOf('a_1', 'text', { text: 'The agent’s' })));
    await rig.deliver();
    await rig.clock.advance(5_000);
    assert.deepEqual(wordsOf(doc.state().board, 'flows'), ['On flows'], through);
    assert.deepEqual(leftOut(doc), [], through);
    assert.notDeepEqual(doc.state().save, { kind: 'saved' }, through);
    assert.equal(drawingsForWall(parsedOrEmpty(rig.design.files['drawings.json']), 'flows'), null, 'the service would not take it yet');

    rig.service.drawings.designHalfWritten(rig.slug, false);
    rig.viewSees(null);
    await rig.save(doc);
    assert.deepEqual(doc.state().save, { kind: 'saved' }, through);
    assert.deepEqual(wordsOf(rig.file(), 'flows'), ['On flows'], through);
    assert.deepEqual(wordsOf(rig.file()), through === 'merge' ? ['The agent’s'] : []);
    assert.deepEqual(leftOut(doc), [], through);
  });
}

test('a save refused for another reason takes nothing the view is wrong about', async () => {
  const rig = await rigOf();
  rig.design.files['drawings.json'] = agentFile(itemOf('ag', 'sticky'));
  const doc = await rig.open('w_view00000a');
  did(doc.apply([{ op: 'remove', id: 'ag' }], 'Delete'));
  await rig.save(doc);
  rig.service.drawings.forgetHeld();
  assert.equal(doc.undo(), true);
  did(ensureWallPage(doc, FLOWS));
  did(doc.apply([text('f_1', 'On flows', 'flows')], 'Text'));
  // The service refuses the sticky; the view happens to miss a wall that is there.
  rig.viewSees([MAIN]);
  await rig.save(doc);
  assert.deepEqual(doc.state().save, { kind: 'saved' });
  assert.deepEqual(wordsOf(rig.file(), 'flows'), ['On flows']);
  assert.equal(leftOut(doc).length, 1);
  assert.match(leftOut(doc)[0] ?? '', /^One of your changes .* can't be drawn on a canvas\.$/);
});

test('one change that puts a sticky back and draws on a wall that went: the wall is why it goes', async () => {
  const rig = await rigOf();
  rig.design.files['drawings.json'] = agentFile(itemOf('ag', 'sticky'));
  const doc = await rig.open('w_view00000a');
  did(doc.apply([{ op: 'remove', id: 'ag' }], 'Delete'));
  await rig.save(doc);
  did(doc.apply([{ op: 'add', page: 'main', item: itemOf('ag', 'sticky') }, { op: 'page-add', page: { id: 'flows', title: 'Flows', parent: null }, index: 1 }], 'Put back'));
  did(doc.apply([text('m_1', 'On main')], 'Text'));
  rig.design.design.walls = [MAIN];
  await rig.save(doc);
  assert.deepEqual(doc.state().save, { kind: 'saved' });
  assert.deepEqual(wordsOf(rig.file()), ['On main']);
  assert.deepEqual(leftOut(doc), [LEFT_OUT]);
});

test('a view that still shows the removed wall says the save failed, and saves once it knows better', async () => {
  for (const wake of ['event', 'drawing'] as const) {
    const rig = await rigOf();
    const doc = await rig.open('w_view00000a');
    rig.viewSees([MAIN, FLOWS]);
    did(ensureWallPage(doc, FLOWS));
    did(doc.apply([text('f_1', 'On flows', 'flows')], 'Text'));
    did(doc.apply([text('m_1', 'On main')], 'Text'));
    rig.design.design.walls = [MAIN];
    await rig.clock.advance(5_000);
    assert.equal(doc.state().save.kind, 'failed', wake);
    assert.equal(doc.state().pending, 3, 'nothing is thrown away on a guess');
    if (wake === 'event') {
      await rig.agentDesign();
      rig.viewSees(null);
      await rig.clock.advance(2_000);
    } else {
      rig.viewSees(null);
      did(doc.apply([text('m_2', 'Later')], 'Text'));
      await rig.save(doc);
    }
    assert.deepEqual(doc.state().save, { kind: 'saved' }, wake);
    assert.deepEqual(wordsOf(rig.file()), wake === 'event' ? ['On main'] : ['On main', 'Later']);
    assert.deepEqual(leftOut(doc), [LEFT_OUT]);
  }
});

test('undoing the delete of the agent’s sticky puts it back, saved or not, and the drawing before it stays', async () => {
  for (const saveBetween of [false, true]) {
    const rig = await rigOf();
    rig.design.files['drawings.json'] = agentFile(itemOf('ag', 'sticky'), itemOf('far', 'text', { x: 150_000 }));
    const doc = await rig.open('w_view00000a');
    const ids = (board: BoardFile | null): string[] => (board === null ? [] : (drawingsForWall(board, 'main')?.items ?? []).map((item) => item.id).sort());
    did(doc.apply([text('mine', 'Mine')], 'Text'));
    did(doc.apply([{ op: 'set', id: 'far', props: { x: 10 } }], 'Move'));
    did(doc.apply([{ op: 'remove', id: 'ag' }], 'Delete'));
    if (saveBetween) await rig.save(doc);
    assert.deepEqual(ids(doc.state().board), ['far', 'mine']);
    assert.equal(doc.undo(), true);
    assert.deepEqual(ids(doc.state().board), ['ag', 'far', 'mine']);
    assert.equal(doc.undo(), true);
    await rig.save(doc);
    assert.deepEqual(doc.state().save, { kind: 'saved' });
    assert.deepEqual(ids(rig.file()), ['ag', 'far', 'mine']);
    assert.equal(drawingsForWall(rig.file(), 'main')?.items.find((item) => item.id === 'far')?.x, 150_000);
    assert.deepEqual(leftOut(doc), []);
    // Still no way to a new one, nor to another far place.
    assert.equal(doc.apply([{ op: 'add', page: 'main', item: itemOf('new', 'sticky') }], 'Sticky').ok, false);
    assert.equal(doc.apply([{ op: 'set', id: 'far', props: { x: 150_001 } }], 'Move').ok, false);
    assert.equal(doc.apply([{ op: 'set', id: 'mine', props: { x: 150_000 } }], 'Move').ok, false);
  }
});

test('a sticky put back and not saved yet stays when the agent writes meanwhile', async () => {
  const rig = await rigOf();
  rig.design.files['drawings.json'] = agentFile(itemOf('ag', 'sticky'));
  const doc = await rig.open('w_view00000a');
  did(doc.apply([{ op: 'remove', id: 'ag' }], 'Delete'));
  await rig.save(doc);
  assert.equal(doc.undo(), true);
  rig.service.drawings.agentWrite(rig.slug, agentFile(itemOf('a_1', 'text')));
  await rig.save(doc);
  assert.deepEqual(rig.file().pages[0]?.items.map((item) => item.id).sort(), ['a_1', 'ag']);
  assert.deepEqual(leftOut(doc), []);
});

test('a step that can’t be undone or redone stops there and says so; the next one down waits for its own press', async () => {
  for (const which of ['undo', 'redo'] as const) {
    const rig = await rigOf();
    const doc = await rig.open('w_view00000a');
    did(ensureWallPage(doc, FLOWS));
    const onMain = (): void => did(doc.apply([text('m_1', 'On main')], 'Text'));
    if (which === 'undo') onMain();
    did(doc.apply([text('f_1', 'On flows', 'flows')], 'Text'));
    if (which === 'redo') onMain();
    await rig.save(doc);
    if (which === 'undo') did(doc.apply([{ op: 'remove', id: 'f_1' }], 'Delete'));
    else assert.ok(doc.undo() && doc.undo());
    await rig.save(doc);
    // The wall goes, and the agent takes its empty page out of the file.
    rig.design.design.walls = [MAIN];
    rig.service.drawings.agentWrite(rig.slug, serializeBoard({ ...rig.file(), pages: rig.file().pages.filter((page) => page.id !== 'flows') }));
    await rig.deliver();
    const before = wordsOf(doc.state().board);
    assert.equal(doc[which](), false);
    assert.deepEqual(wordsOf(doc.state().board), before, 'the other step is not run instead');
    assert.deepEqual(leftOut(doc), [`That step can't be ${which === 'undo' ? 'undone' : 'redone'}: That wall is not on this canvas any more.`]);
    assert.equal(doc[which](), true, 'its own press');
    assert.deepEqual(wordsOf(doc.state().board), which === 'undo' ? [] : ['On main']);
  }
});

test('a change the service refuses for its kind, which no view here would make, is left out too', async () => {
  const rig = await rigOf();
  rig.design.files['drawings.json'] = agentFile(itemOf('ag', 'sticky'));
  const doc = await rig.open('w_view00000a');
  did(doc.apply([{ op: 'remove', id: 'ag' }], 'Delete'));
  await rig.save(doc);
  // The service was started again since: it never saw the sticky.
  rig.service.drawings.forgetHeld();
  assert.equal(doc.undo(), true);
  did(doc.apply([text('m_1', 'On main')], 'Text'));
  await rig.save(doc);
  assert.deepEqual(doc.state().save, { kind: 'saved' });
  assert.deepEqual(wordsOf(rig.file()), ['On main']);
  assert.deepEqual(leftOut(doc), ["One of your changes no longer fits the drawings after they changed, so it was left out: That kind of item can't be drawn on a canvas."]);
});
