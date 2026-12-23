// An item of a new type under a build that does not ship it (documentation/specs/phase-4-library-and-canvas-technical.md
// A.1, A.10): a folder shaped like a whiteboard (artifact.json, board.json, assets/) is no design for the page and
// canvas store, which skips it in its list and writes nothing on a reconcile; the artifact store shows it as the
// unknown card and writes nothing either. A design.json naming a kind that is not a design (and no state) is the
// corruption pin: listed as unknown, never normalised. Both are byte-compared before and after.

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { createArtifactStore } from '../../../src/service/artifacts/store.ts';
import { ApiError } from '../../../src/service/http.ts';
import { isDesignFolder } from '../../../src/service/root.ts';
import { createDesignStore } from '../../../src/service/store.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { beforeBoardRegistry, beforeBoardTypes } from './fake-types.ts';

/** Every file and folder under `dir` with its bytes (folders as `/`), sorted: a byte-for-byte picture. */
const snapshot = async (dir: string, prefix = ''): Promise<string[]> => {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) out.push(`${rel}/`, ...(await snapshot(path.join(dir, entry.name), rel)));
    else out.push(`${rel} ${(await readFile(path.join(dir, entry.name))).toString('base64')}`);
  }
  return out.sort();
};

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const rig = async (t: TestContext): Promise<{ tmp: TmpRoot; designs: ReturnType<typeof createDesignStore>; items: ReturnType<typeof createArtifactStore> }> => {
  const tmp = await useTmpRoot(t, 'dc-old-build-');
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  // The registry of a build from before the whiteboard's release: Data and Whiteboard are not shipped.
  const designs = createDesignStore({ settings: ctx.settings, log: ctx.log, types: beforeBoardTypes() });
  const items = createArtifactStore({ settings: ctx.settings, log: ctx.log, registry: beforeBoardRegistry() });
  t.after(() => items.dispose());
  return { tmp, designs, items };
};

test('a whiteboard-shaped folder is no design: the list skips it and a reconcile writes nothing', async (t) => {
  const { tmp, designs, items } = await rig(t);
  await tmp.writeDesign('team-board', {
    'artifact.json': { schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Team board', 'x-later': { keep: 1 } },
    'board.json': { version: 1, items: [{ id: 'n1', kind: 'note', text: 'Hello' }] },
    'assets/pic.png': PNG,
  });
  // A page beside it, so the list has something to show.
  await tmp.writeDesign('pricing', { 'design.json': { version: 1, kind: 'page', title: 'Pricing' }, 'index.html': '<!doctype html><title>Pricing</title>' });
  const before = await snapshot(tmp.at('team-board'));

  assert.equal(await isDesignFolder(tmp.at('team-board')), false);
  const listed = await designs.list();
  assert.deepEqual(listed.map((design) => design.slug), ['pricing']);
  await designs.reconcile('team-board');
  await assert.rejects(designs.get('team-board'), (error: unknown) => error instanceof ApiError && error.code === 'conflict');

  // The artifact store of a build without whiteboards: the unknown card, and nothing written.
  await items.reconcile('team-board');
  const cards = await items.list();
  assert.deepEqual(cards.map((card) => [card.slug, card.type, card.type === 'unknown' ? card.reason : null]), [['team-board', 'unknown', 'newer']]);
  const card = cards[0];
  assert.ok(card !== undefined && card.type === 'unknown');
  assert.equal(card.declared, 'whiteboard');
  assert.equal(card.title, 'Team board');

  assert.deepEqual(await snapshot(tmp.at('team-board')), before);
});

test('corruption pin: a design.json naming another kind, with no state, is the unknown card and is never normalised', async (t) => {
  const { tmp, designs, items } = await rig(t);
  const designJson = '{\n  "version": 1,\n  "kind": "whiteboard",\n  "title": "Board in disguise",\n  "screens": "not a list"\n}\n';
  await tmp.writeDesign('disguised', { 'design.json': designJson, 'board.json': '{"items":[]}' });
  const before = await snapshot(tmp.at('disguised'));

  assert.deepEqual((await designs.list()).map((design) => design.slug), []);
  await designs.reconcile('disguised');
  await assert.rejects(designs.get('disguised'), (error: unknown) => error instanceof ApiError && error.code === 'conflict');
  await items.reconcile('disguised');
  const cards = await items.list();
  assert.equal(cards.length, 1);
  const card = cards[0];
  assert.ok(card !== undefined && card.type === 'unknown');
  assert.equal(card.reason, 'conflict');
  assert.equal(card.declared, 'whiteboard');

  assert.deepEqual(await snapshot(tmp.at('disguised')), before);
  assert.equal(await tmp.read('disguised/design.json'), designJson);
});
