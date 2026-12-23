// WP-W6 (documentation/specs/phase-4-whiteboard-technical.md §5 rows 15 to 17, AD-22): the user's board templates over
// the real routes. The token, ids that try to leave the folder, links in the way, what is kept of a fragment (no
// media, no board name), the caps, and nothing written outside `<root>/.chamber/board-templates`.

import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { BoardTemplatesResponse, BoardTemplateView } from '../../../src/shared/api.ts';
import { BOARD_FRAGMENT_SCHEMA, parseFragment } from '../../../src/shared/board/parse.ts';
import { BOARD_TEMPLATE_BYTES_MAX, BOARD_TEMPLATES_MAX } from '../../../src/shared/limits.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerBoardTemplatesRoutes } from '../../../src/service/routes/board-templates.ts';
import { BOARD_TEMPLATE_SCHEMA, TEMPLATE_EMPTY_MESSAGE, TEMPLATE_GONE_MESSAGE, TEMPLATE_TOO_BIG_MESSAGE, TEMPLATES_FOLDER_MESSAGE, TEMPLATES_FULL_MESSAGE } from '../../../src/service/whiteboard/templates.ts';
import { createUploadStore } from '../../../src/service/uploads.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { linkTo, useTmpRoot } from '../../helpers/tmp-root.ts';

const TOKEN = 'board-templates-token-0123456789abcdef';
const ID = 'bt_AAAAAAAAAAAAAAAA';

const fragment = (items: unknown[], more: Record<string, unknown> = {}): string => JSON.stringify({ schema: BOARD_FRAGMENT_SCHEMA, items, topics: [], assets: [], source: null, ...more });
const SECTION = { id: 's', type: 'section', x: 0, y: 0, w: 600, h: 400, title: 'Plan' };
const STICKY = { id: 'n', type: 'sticky', x: 20, y: 80, w: 200, h: 200, in: 's', text: 'First' };

const rig = async (t: TestContext, linked = false) => {
  const tmp = await useTmpRoot(t, 'dc-templates-');
  const uploads = createUploadStore();
  const ctx = createFakeContext({ root: linked ? await linkTo(t, tmp.root) : tmp.root, overrides: { uploads } });
  t.after(() => ctx.dispose());
  const router = createRouter({ token: TOKEN, log: { info: () => undefined, warn: () => undefined, error: () => undefined } });
  registerBoardTemplatesRoutes(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = async (method: string, url: string, body?: unknown, token: string | null = TOKEN) => {
    const answer = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: { ...(token === null ? {} : { authorization: `Bearer ${token}` }), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: answer.status, json: (await answer.json()) as Record<string, unknown> };
  };
  const upload = (text: string): string => {
    const uploadId = uploads.create(text.length);
    for (let n = 0, at = 0; at < text.length; n += 1, at += 30_000) uploads.put(uploadId, n, text.slice(at, at + 30_000));
    return uploadId;
  };
  const save = async (title: string, text: string) => call('POST', '/board-templates', { title, uploadId: upload(text) });
  return { root: tmp.root, folder: path.join(tmp.root, '.chamber', 'board-templates'), call, upload, save };
};

test('save, list, read one and delete; the file holds the template and nothing is left after the delete', async (t) => {
  const r = await rig(t);
  assert.deepEqual((await r.call('GET', '/board-templates')).json, { templates: [] });
  const saved = await r.save('  My\n plan \u202e', fragment([SECTION, STICKY]));
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  const view = saved.json as BoardTemplateView;
  assert.equal(view.title, 'My plan');
  assert.equal(view.items, 2);
  assert.match(view.id, /^bt_[A-Za-z0-9_-]{16}$/);
  assert.deepEqual(await readdir(r.folder), [`${view.id}.json`]);
  assert.deepEqual((await r.call('GET', '/board-templates')).json, { templates: [view] });
  const one = (await r.call('GET', `/board-templates?id=${view.id}`)).json as BoardTemplatesResponse;
  assert.deepEqual(one.templates, [view]);
  const read = parseFragment(one.fragment ?? '');
  assert.ok(read.ok);
  assert.deepEqual(read.fragment.items, [SECTION, STICKY]);
  assert.equal((await r.call('DELETE', `/board-templates/${view.id}`)).status, 200);
  assert.deepEqual(await readdir(r.folder), []);
  const again = await r.call('DELETE', `/board-templates/${view.id}`);
  assert.equal(again.status, 404);
  assert.equal(again.json.message, TEMPLATE_GONE_MESSAGE);
  assert.equal((await r.call('GET', `/board-templates?id=${view.id}`)).status, 404);
});

test('no media is kept: pictures, videos and embeds become boxes with their alt text, and the board is not named', async (t) => {
  const r = await rig(t);
  const saved = await r.save(
    'Media',
    fragment(
      [
        SECTION,
        { id: 'p', type: 'image', x: 1, y: 2, w: 30, h: 40, in: 's', src: 'assets/secret-name.png', alt: 'Our\nlogo' },
        { id: 'v', type: 'video', x: 1, y: 2, w: 30, h: 40, src: 'assets/clip.mp4' },
        { id: 'e', type: 'embed', x: 1, y: 2, w: 30, h: 40, src: 'embeds/calc/index.html', snapshot: 'assets/calc.png' },
      ],
      { assets: [{ rel: 'assets/secret-name.png', sha: 'a'.repeat(64) }], source: 'private-board' },
    ),
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  const text = await readFile(path.join(r.folder, `${(saved.json as BoardTemplateView).id}.json`), 'utf8');
  assert.doesNotMatch(text, /assets\/|embeds\/|private-board|secret-name/);
  const items = (JSON.parse(text) as { fragment: { items: Record<string, unknown>[] } }).fragment.items;
  assert.deepEqual(items[1], { id: 'p', type: 'shape', shape: 'rect', color: 'gray', text: 'Our logo', x: 1, y: 2, w: 30, h: 40, in: 's' });
  assert.equal(items[2]?.text, 'Video');
  assert.equal(items[3]?.text, 'Embed');
});

test('a missing or wrong token is 401 on all three routes', async (t) => {
  const r = await rig(t);
  for (const token of [null, 'wrong-token-0123456789abcdef0123456789']) {
    assert.equal((await r.call('GET', '/board-templates', undefined, token)).status, 401);
    assert.equal((await r.call('POST', '/board-templates', { title: 'x', uploadId: 'y' }, token)).status, 401);
    assert.equal((await r.call('DELETE', `/board-templates/${ID}`, undefined, token)).status, 401);
  }
});

test('an id that is not one of ours never reaches the disk', async (t) => {
  const r = await rig(t);
  await writeFile(path.join(r.root, 'victim.json'), '{}');
  await mkdir(r.folder, { recursive: true });
  for (const id of ['..%2F..%2Fvictim', '..%5C..%5Cvictim', 'a%00b', '..', 'victim', 'bt_short', 'bt_AAAAAAAAAAAAAAA.', `${ID}.json`, `${ID}%20`]) {
    const answer = await r.call('DELETE', `/board-templates/${id}`);
    assert.ok(answer.status === 400 || answer.status === 404, `${id}: ${answer.status}`);
    assert.equal((await r.call('GET', `/board-templates?id=${id}`)).status, 400, id);
  }
  assert.equal((await r.call('GET', `/board-templates?id=${encodeURIComponent('../../victim')}`)).status, 400);
  assert.equal(await readFile(path.join(r.root, 'victim.json'), 'utf8'), '{}');
});

test('a link in the way is refused: the shelf, .chamber, or one template file', async (t) => {
  const stored = JSON.stringify({ schema: BOARD_TEMPLATE_SCHEMA, title: 'Outside', created: '2026-12-01T10:00:00.000Z', fragment: JSON.parse(fragment([STICKY])) as unknown });
  for (const where of ['.chamber', '.chamber/board-templates'] as const) {
    const r = await rig(t);
    const outside = await useTmpRoot(t, 'dc-templates-out-');
    const shelf = where === '.chamber' ? path.join(outside.root, 'board-templates') : outside.root;
    await mkdir(shelf, { recursive: true });
    await writeFile(path.join(shelf, `${ID}.json`), stored);
    if (where !== '.chamber') await mkdir(path.join(r.root, '.chamber'));
    await symlink(outside.root, path.join(r.root, ...where.split('/')), 'junction');
    for (const answer of [await r.call('GET', '/board-templates'), await r.call('GET', `/board-templates?id=${ID}`), await r.save('x', fragment([STICKY])), await r.call('DELETE', `/board-templates/${ID}`)]) {
      assert.equal(answer.status, 422, where);
      assert.equal(answer.json.message, TEMPLATES_FOLDER_MESSAGE);
    }
    assert.deepEqual(await readdir(shelf), [`${ID}.json`]);
  }
  const r = await rig(t);
  const outside = await useTmpRoot(t, 'dc-templates-out-');
  const target = path.join(outside.root, 'theirs.json');
  await writeFile(target, stored);
  await mkdir(r.folder, { recursive: true });
  await symlink(target, path.join(r.folder, `${ID}.json`));
  assert.deepEqual((await r.call('GET', '/board-templates')).json, { templates: [] });
  assert.equal((await r.call('GET', `/board-templates?id=${ID}`)).status, 404);
  assert.notEqual((await r.call('DELETE', `/board-templates/${ID}`)).status, 200);
  assert.equal(await readFile(target, 'utf8'), stored);
});

test('the caps and the refusals: 50 templates (two saves at once too), 512 KB, an empty or broken fragment, bad bodies', async (t) => {
  const r = await rig(t);
  assert.equal((await r.save('Empty', fragment([]))).json.message, TEMPLATE_EMPTY_MESSAGE);
  assert.equal((await r.save('Broken', '{"schema":"other"}')).status, 422);
  assert.equal((await r.save('Broken', 'not json')).status, 422);
  const big = Array.from({ length: 80 }, (_, n) => ({ ...STICKY, id: `n${n}`, text: 'x'.repeat(9_000) }));
  const refused = await r.save('Big', fragment(big));
  assert.ok(JSON.stringify(big).length > BOARD_TEMPLATE_BYTES_MAX);
  assert.equal(refused.status, 413);
  assert.equal(refused.json.message, TEMPLATE_TOO_BIG_MESSAGE);
  for (const body of [null, [], { title: 'x' }, { title: '', uploadId: r.upload(fragment([STICKY])) }, { title: 'x'.repeat(201), uploadId: r.upload(fragment([STICKY])) }, { title: 'x', uploadId: '../x' }, { title: 'x', uploadId: r.upload(fragment([STICKY])), path: '/etc' }]) {
    assert.equal((await r.call('POST', '/board-templates', body)).status, 400, JSON.stringify(body));
  }
  assert.deepEqual((await r.call('GET', '/board-templates')).json, { templates: [] });
  for (let n = 0; n < BOARD_TEMPLATES_MAX - 1; n += 1) assert.equal((await r.save(`T ${n}`, fragment([STICKY]))).status, 200);
  const both = await Promise.all([r.save('Last', fragment([STICKY])), r.save('One too many', fragment([STICKY]))]);
  assert.deepEqual(both.map((answer) => answer.status).sort(), [200, 409]);
  assert.equal(both.find((answer) => answer.status === 409)?.json.message, TEMPLATES_FULL_MESSAGE);
  assert.equal((await readdir(r.folder)).length, BOARD_TEMPLATES_MAX);
});

test('a file in the folder that is not a template is left out, and stays', async (t) => {
  const r = await rig(t);
  await mkdir(r.folder, { recursive: true });
  await writeFile(path.join(r.folder, `${ID}.json`), '{"schema":"x"}');
  await writeFile(path.join(r.folder, 'notes.txt'), 'mine');
  assert.deepEqual((await r.call('GET', '/board-templates')).json, { templates: [] });
  assert.deepEqual((await readdir(r.folder)).sort(), [`${ID}.json`, 'notes.txt'].sort());
});

test('QA: delete takes only a template id, so another file in the folder is never removed', async (t) => {
  const r = await rig(t);
  await mkdir(r.folder, { recursive: true });
  await writeFile(path.join(r.folder, 'notes.json'), '{}');
  assert.equal((await r.call('DELETE', '/board-templates/notes')).status, 400);
  assert.deepEqual(await readdir(r.folder), ['notes.json']);
});

test('a designs folder reached through a link saves, reads and deletes templates; a link inside it is still refused', async (t) => {
  const r = await rig(t, true);
  const saved = await r.save('Plan', fragment([STICKY]));
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  const { id } = saved.json as BoardTemplateView;
  assert.deepEqual((await r.call('GET', '/board-templates')).json, { templates: [saved.json] });
  assert.equal((await r.call('GET', `/board-templates?id=${id}`)).status, 200);
  assert.equal((await r.call('DELETE', `/board-templates/${id}`)).status, 200);
  assert.deepEqual(await readdir(r.folder), []);
  const outside = path.join(r.root, 'mine');
  await mkdir(outside);
  await rm(r.folder, { recursive: true });
  await symlink(outside, r.folder, 'junction');
  assert.equal((await r.save('Plan', fragment([STICKY]))).status, 422);
  assert.deepEqual(await readdir(outside), []);
});
