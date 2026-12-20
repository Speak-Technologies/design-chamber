// An item this build can't open is never changed (documentation/specs/phase-4-library-and-canvas-technical.md §A.4
// Unknown type, A.5, A.10). Against the real service process on a scratch root: every mutation route under
// /designs/:slug, sent a body it accepts, answers 409 with the item's sentence for a later type, an unreadable
// artifact.json and a design.json naming another kind, and the folders stay byte-identical (the watcher's
// reconcile included). The reads answer 409 too, the list shows the cards, and "Reveal in folder" still works.

import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, realpath, rm, symlink, writeFile, mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { ROUTE_KEYS, splitRouteKey, type ArtifactSummary, type DesignListResponse, type RouteKey } from '../../../src/shared/api.ts';
import { CONFLICT_ITEM_MESSAGE, NEWER_TYPE_MESSAGE, UNREADABLE_ITEM_MESSAGE } from '../../../src/service/artifacts/registry.ts';
import { ARTIFACT_JSON_MAX_BYTES } from '../../../src/shared/limits.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerExportRoutes } from '../../../src/service/routes/export.ts';
import { createDesignStore } from '../../../src/service/store.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useServiceProcess } from '../../helpers/service-process.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

/** Every file and folder under `dir` with its bytes, sorted. */
const snapshot = async (dir: string, prefix = ''): Promise<string[]> => {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) out.push(`${rel}/`, ...(await snapshot(path.join(dir, entry.name), rel)));
    else out.push(`${rel} ${(await readFile(path.join(dir, entry.name))).toString('base64')}`);
  }
  return out.sort();
};

const TOKEN = 'unknown-type-token-0123456789';

const ITEMS: readonly { slug: string; files: Record<string, string>; message: string }[] = [
  { slug: 'later-map', files: { 'artifact.json': '{"schema":"design-chamber/artifact@1","type":"mindmap","title":"Later map"}', 'map.json': '{"nodes":[]}' }, message: NEWER_TYPE_MESSAGE },
  { slug: 'torn-file', files: { 'artifact.json': '{"type": "whiteboard", "title": ', 'board.json': '{}' }, message: UNREADABLE_ITEM_MESSAGE },
  { slug: 'odd-kind', files: { 'design.json': '{"version":1,"kind":"whiteboard","title":"Odd kind"}\n', 'index.html': '<!doctype html><title>x</title>' }, message: CONFLICT_ITEM_MESSAGE },
];

/** A body each route accepts, so it gets past its own input checks to the item itself. */
const BODIES: Partial<Record<RouteKey, unknown>> = {
  'PATCH /designs/:slug': { title: 'Renamed' },
  'POST /designs/:slug/comments': { screen: null, viewport: 'laptop', anchor: { selector: 'body', text: '', html: '<body>', rect: { x: 0, y: 0, w: 10, h: 10 }, point: { x: 0.5, y: 0.5 } }, body: 'Hello' },
  'PATCH /designs/:slug/comments/:id': { body: 'Changed' },
  'POST /designs/:slug/comments/mark-sent': { ids: ['c_abcd1234'], version: null },
  'POST /designs/:slug/thumbnail/refresh': {},
  'POST /designs/:slug/versions': { reason: 'manual' },
  'POST /designs/:slug/versions/:vid/restore': {},
  'POST /designs/:slug/export': { format: 'zip' },
  'POST /designs/:slug/checks/run': {},
  'POST /designs/:slug/prompt': { purpose: 'continue' },
  'POST /designs/:slug/edits': { op: 'text', target: { selector: 'h1' }, text: 'x' },
  'POST /designs/:slug/edits/:id/undo': {},
  'POST /designs/:slug/hand-edits/clear': {},
  'PATCH /designs/:slug/page-state': {},
  'POST /designs/:slug/system': { action: 'set', to: 'none', stamp: `${'a'.repeat(64)}:${'b'.repeat(64)}` },
  'POST /designs/:slug/references/remove': { name: 'a.png' },
  'PATCH /designs/:slug/references': { name: 'a.png', note: 'hi' },
};

/** Routes whose own input checks need a live upload, job or undo id: their 400 comes before any read of the item. */
const REFUSED_BEFORE_ANY_READ: ReadonlySet<RouteKey> = new Set<RouteKey>([
  'POST /designs/:slug/export-plan',
  'POST /designs/:slug/handoff/started',
  'POST /designs/:slug/references',
  'POST /designs/:slug/references/undo',
  'POST /designs/:slug/references/told',
]);

const startWithItems = async (t: TestContext) => {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'dc-unknown-type-')));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const root = path.join(dir, 'designs');
  for (const item of ITEMS) {
    await mkdir(path.join(root, item.slug), { recursive: true });
    for (const [rel, text] of Object.entries(item.files)) await writeFile(path.join(root, item.slug, rel), text);
  }
  const settings = path.join(dir, 'settings.json');
  await writeFile(settings, JSON.stringify({ version: 1, root, downloadsDir: path.join(dir, 'downloads') }));
  const service = await useServiceProcess(t, { DC_SETTINGS_PATH: settings });
  return { root, service };
};

test('every mutation route answers 409 for an item this build cannot open, and the folder is not touched', async (t) => {
  const { root, service } = await startWithItems(t);
  const before = new Map<string, string[]>();
  for (const item of ITEMS) before.set(item.slug, await snapshot(path.join(root, item.slug)));

  const mutations = ROUTE_KEYS.filter((key) => key.includes(':slug') && !key.startsWith('GET '));
  assert.ok(mutations.length >= 20);
  for (const item of ITEMS) {
    for (const key of mutations) {
      const { method, pattern } = splitRouteKey(key);
      // Data ids (DATA §4) are pattern-checked before the guard, so they get well-formed ones.
      const url = pattern.replace(':slug', item.slug).replace(':vid', 'v1').replace(':id', 'c_abcd1234').replace(':dataset', 'orders').replace(':part', 'revenue').replace(':runId', 'r_abcdefghijklmnop');
      const body = BODIES[key];
      const answer = await service.request(url, { method, ...(method === 'DELETE' ? {} : { body: body ?? {} }) });
      const json = (await answer.json()) as { error?: string; message?: string };
      if (REFUSED_BEFORE_ANY_READ.has(key)) {
        assert.ok(answer.status === 400 || answer.status === 409, `${key} ${item.slug}: ${answer.status} ${JSON.stringify(json)}`);
        continue;
      }
      assert.equal(answer.status, 409, `${key} ${item.slug}: ${JSON.stringify(json)}`);
      assert.equal(json.error, 'conflict', key);
      assert.equal(json.message, item.message, key);
    }
  }
  // The reads answer the same, and nothing is drawn or listed as a design.
  for (const item of ITEMS) {
    for (const url of [`/designs/${item.slug}`, `/designs/${item.slug}/versions`, `/designs/${item.slug}/checks`, `/designs/${item.slug}/thumbnail`]) {
      const answer = await service.request(url);
      assert.equal(answer.status, 409, url);
    }
  }
  const list = (await (await service.request('/designs')).json()) as DesignListResponse & { artifacts?: ArtifactSummary[] };
  assert.deepEqual(list.designs.map((design) => design.slug), []);
  assert.deepEqual(
    (list.artifacts ?? []).map((card) => [card.slug, card.type === 'unknown' ? card.reason : card.type]).sort(),
    [['later-map', 'newer'], ['odd-kind', 'conflict'], ['torn-file', 'unreadable']],
  );
  // A version for the chat's turn takes nothing from them either.
  const turn = await service.request('/versions/turn', { method: 'POST', body: { sessionId: 'ses_unknown' } });
  assert.equal(turn.status, 200);

  for (const item of ITEMS) assert.deepEqual(await snapshot(path.join(root, item.slug)), before.get(item.slug), item.slug);
});

test('"Reveal in folder" still opens an item this build cannot open', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-unknown-reveal-');
  for (const item of ITEMS) await tmp.writeDesign(item.slug, item.files);
  const fake = createFakeContext({ root: tmp.root });
  t.after(() => fake.dispose());
  // The real page and canvas store (classify first); the reveal service reads it on first use.
  Object.assign(fake, { store: createDesignStore({ settings: fake.settings, log: fake.log }) });
  const router = createRouter({ token: TOKEN, log: fake.log });
  registerExportRoutes(router, fake);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const reveal = (target: string) =>
    fetch(`http://127.0.0.1:${port}/reveal`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ path: target }) });

  const before = await snapshot(tmp.root);
  for (const item of ITEMS) {
    const answer = await reveal(tmp.at(item.slug));
    assert.equal(answer.status, 200, `${item.slug}: ${await answer.text()}`);
  }
  // Each reveal opened the file manager once (on Linux it opens the folder that holds the item).
  assert.equal(fake.reveals.length, ITEMS.length, JSON.stringify(fake.reveals));
  // A folder that is no item, and one outside the root, are still refused.
  await mkdir(tmp.at('plain-folder'));
  assert.equal((await reveal(tmp.at('plain-folder'))).status, 400);
  assert.equal((await reveal(path.dirname(tmp.root))).status, 400);
  await rm(tmp.at('plain-folder'), { recursive: true });
  assert.deepEqual(await snapshot(tmp.root), before);
});

test('a linked, folder-shaped or oversized artifact.json shows the unreadable card, and is never followed', async (t) => {
  const { root, service } = await startWithItems(t);
  const good = JSON.stringify({ schema: 'design-chamber/artifact@1', type: 'mindmap', title: 'Followed' });
  const expected = ['shaped-as-folder', 'too-big'];
  await mkdir(path.join(root, 'shaped-as-folder', 'artifact.json'), { recursive: true });
  await mkdir(path.join(root, 'too-big'));
  // Valid JSON, padded past the cap: only the size makes it unreadable.
  await writeFile(path.join(root, 'too-big', 'artifact.json'), `${good}${' '.repeat(ARTIFACT_JSON_MAX_BYTES)}`);
  const outside = path.join(path.dirname(root), 'outside-artifact.json');
  await writeFile(outside, good);
  await mkdir(path.join(root, 'linked'));
  try {
    await symlink(outside, path.join(root, 'linked', 'artifact.json'), 'file');
    expected.push('linked');
  } catch (error) {
    t.diagnostic(`file symlinks are not available here (${(error as NodeJS.ErrnoException).code ?? 'unknown'}); the linked case is skipped`);
  }
  const answer = await service.request('/designs');
  assert.equal(answer.status, 200);
  const list = (await answer.json()) as DesignListResponse;
  const cards = new Map((list.artifacts ?? []).map((card: ArtifactSummary) => [card.slug, card]));
  for (const slug of expected) {
    const card = cards.get(slug);
    assert.ok(card !== undefined, `${slug} is listed: ${JSON.stringify([...cards.keys()])}`);
    assert.equal(card.type, 'unknown');
    if (card.type !== 'unknown') continue;
    assert.equal(card.reason, 'unreadable', slug);
    assert.equal(card.title, null, `${slug}: the file is never read for its title`);
  }
  assert.ok(!list.designs.some((design) => expected.includes(design.slug)));
  // Never followed: the file outside the root is untouched.
  assert.equal(await readFile(outside, 'utf8'), good);
});
