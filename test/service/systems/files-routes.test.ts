// Phase 4 S2, the Files view of a design system over HTTP, against a real system store in a temp designs root:
// `GET /systems/:id/files` (names, sizes, kinds, uses and the designs that carry each file; never content, never a
// link, bounded at 10,000 files) and the `files-trash` system edit (stamp checked, a used file asks first, the file's
// own system.json entries go with it, a version first, one ledger line, Undo brings everything back), plus the
// hostile set: tokens, traversal ids and paths, links, hard links, case, device names, trailing dots, a repo home.

import assert from 'node:assert/strict';
import { link, mkdir, readdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { CreateSystemResponse, SystemEditResponse, SystemFileRow, SystemFilesView } from '../../../src/shared/api.ts';
import { SYSTEM_FILES_MAX } from '../../../src/shared/limits.ts';
import { SYSTEM_FILES_BAD_SENTENCE, SYSTEM_FILES_STALE_SENTENCE, SYSTEM_FILES_TOO_MANY_SENTENCE, SYSTEM_FILE_NOT_MOVABLE_SENTENCE } from '../../../src/shared/system-files.ts';
import type { SystemState } from '../../../src/shared/types.ts';
import type { ServiceContext } from '../../../src/service/context.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerSystemEditRoutes } from '../../../src/service/routes/system-edits.ts';
import { registerSystemsRoutes } from '../../../src/service/routes/systems.ts';
import { createDesignStore } from '../../../src/service/store.ts';
import { parseSystemEditsFile } from '../../../src/service/systems/edits-file.ts';
import { createUploadStore } from '../../../src/service/uploads.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const TOKEN = 'files-routes-token-0123456789abcdef';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>';
const SHA = 'a'.repeat(64);

type Answer = { status: number; json: unknown };
const messageOf = (answer: Answer): string => (answer.json as { message: string }).message;

const serve = async (t: TestContext) => {
  const tmp = await useTmpRoot(t);
  const fake = createFakeContext({
    root: tmp.root,
    overrides: { uploads: createUploadStore(), designIndex: { all: () => [], get: () => null, bySession: () => [], ready: async () => true, dispose: async () => undefined } },
  });
  // The real design store: the Files view reads which designs carry a system from their copy records.
  const ctx: ServiceContext = Object.assign(fake, { store: createDesignStore({ settings: fake.settings, log: fake.log, hub: fake.hub }) });
  t.after(() => fake.dispose());
  const router = createRouter({ token: TOKEN, log: ctx.log });
  registerSystemsRoutes(router, ctx);
  registerSystemEditRoutes(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = async (method: string, url: string, body?: unknown, token: string | null = TOKEN): Promise<Answer> => {
    const answer = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: { ...(token === null ? {} : { authorization: `Bearer ${token}` }), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: answer.status, json: (await answer.json()) as unknown };
  };
  const made = await call('POST', '/systems', { name: 'Acme', brand: true });
  assert.equal((made.json as CreateSystemResponse).id, 'acme', JSON.stringify(made.json));
  const at = (rel: string): string => tmp.at(`_systems/acme/${rel}`);
  const put = async (rel: string, text: string | Buffer = 'x'): Promise<void> => {
    await mkdir(path.dirname(at(rel)), { recursive: true });
    await writeFile(at(rel), text);
  };
  const systemJson = async (): Promise<Record<string, unknown>> => JSON.parse(await readFile(at('system.json'), 'utf8')) as Record<string, unknown>;
  const setJson = async (more: Record<string, unknown>): Promise<void> => {
    await writeFile(at('system.json'), `${JSON.stringify({ ...(await systemJson()), ...more }, null, 2)}\n`);
  };
  const files = async (): Promise<SystemFilesView> => {
    const answer = await call('GET', '/systems/acme/files');
    assert.equal(answer.status, 200, JSON.stringify(answer.json));
    return answer.json as SystemFilesView;
  };
  const row = async (rel: string): Promise<SystemFileRow> => {
    const found = (await files()).files.find((one) => one.path === rel);
    assert.ok(found !== undefined, `${rel} is listed`);
    return found;
  };
  const trash = async (rows: { path: string; stamp: SystemFileRow['stamp'] }[], confirmUsed = false): Promise<Answer> =>
    call('POST', '/systems/acme/edits', { op: 'files-trash', files: rows.map((one) => ({ path: one.path, stamp: one.stamp })), confirmUsed });
  const ledger = async () => parseSystemEditsFile(JSON.parse(await readFile(at('.chamber/edits.json'), 'utf8')) as unknown).file.ledger;
  const trashNames = async (): Promise<string[]> => (await readdir(tmp.at('.trash')).catch(() => [] as string[])).filter((name) => name.startsWith('system.acme.'));
  return { tmp, ctx, call, at, put, systemJson, setJson, files, row, trash, ledger, trashNames };
};

test('the Files view and files-trash refuse a missing or wrong token with 401, and nothing moves', async (t) => {
  const { call, put, at } = await serve(t);
  await put('assets/media/hero.png');
  for (const token of [null, 'wrong-token']) {
    assert.equal((await call('GET', '/systems/acme/files', undefined, token)).status, 401);
    const moved = await call('POST', '/systems/acme/edits', { op: 'files-trash', files: [{ path: 'assets/media/hero.png', stamp: { size: 1, mtime: '2026-01-01T00:00:00.000Z' } }], confirmUsed: true }, token);
    assert.equal(moved.status, 401);
  }
  assert.equal(await readFile(at('assets/media/hero.png'), 'utf8'), 'x');
});

test('a traversal id is refused with 400 bad-path, and an unknown system is 404', async (t) => {
  const { call } = await serve(t);
  for (const hostile of ['..%2F..%2Fetc', '..%5C..%5Cwindows', 'a%00b']) {
    const answer = await call('GET', `/systems/${hostile}/files`);
    assert.equal(answer.status, 400, hostile);
    assert.equal((answer.json as { error: string }).error, 'bad-path', hostile);
  }
  assert.equal((await call('GET', '/systems/nope/files')).status, 404);
});

test('the listing: assets and sources only, path order, kinds, sizes and stamps; dot, temp and deep names left out; no content', async (t) => {
  const { files, put } = await serve(t);
  await put('assets/fonts/inter.woff2', 'wOF2font');
  await put('assets/logos/mark.svg', SVG);
  await put('assets/icons/arrow.svg', SVG);
  await put('assets/media/hero.png', 'png');
  await put('assets/media/clip.mp4', 'mp4');
  await put('sources/brand-book.pdf', 'pdf');
  await put('sources/references/competitor.png', 'png');
  await put('sources/notes.txt', 'notes');
  await put('assets/media/.hidden.png', 'no');
  await put('assets/media/.~hero.png.123.tmp', 'no');
  await put('assets/.secret/key.png', 'no');
  await put('components/button.html', '<button>x</button>');
  await put('assets/a/b/c/d/e/f/too-deep.png', 'no');
  await put('assets/a/b/c/d/e/deep-enough.png', 'ok');
  const view = await files();
  assert.deepEqual(
    view.files.map((one) => [one.path, one.kind, one.bytes]),
    [
      ['assets/a/b/c/d/e/deep-enough.png', 'picture', 2],
      ['assets/fonts/inter.woff2', 'font', 8],
      ['assets/icons/arrow.svg', 'icon', SVG.length],
      ['assets/logos/mark.svg', 'logo', SVG.length],
      ['assets/media/clip.mp4', 'video', 3],
      ['assets/media/hero.png', 'picture', 3],
      ['sources/brand-book.pdf', 'source', 3],
      ['sources/notes.txt', 'source', 5],
      ['sources/references/competitor.png', 'reference', 3],
    ],
  );
  assert.equal(view.cut, false);
  assert.equal(view.readOnly, false);
  assert.equal(view.totals.files, 9);
  assert.equal(view.totals.maxFiles, SYSTEM_FILES_MAX);
  const first = view.files[0];
  assert.ok(first !== undefined);
  assert.deepEqual(Object.keys(first).sort(), ['bytes', 'kind', 'movable', 'path', 'stamp', 'usedBy', 'usedByCount', 'uses']);
  assert.equal(first.stamp.size, 2);
  assert.match(first.stamp.mtime ?? '', /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(!JSON.stringify(view).includes('<svg'), 'no file content in the answer');
});

test('links and junctions are never listed or followed, and assets as a link is not walked', async (t) => {
  const { tmp, files, put, at } = await serve(t);
  await put('assets/media/real.png');
  await mkdir(tmp.at('outside/inner'), { recursive: true });
  await writeFile(tmp.at('outside/secret.png'), 'secret');
  await writeFile(tmp.at('outside/inner/deep.png'), 'secret');
  try {
    await symlink(tmp.at('outside/secret.png'), at('assets/media/leaf.png'));
    await symlink(tmp.at('outside/inner'), at('assets/media/folder'), 'junction');
    await symlink(tmp.at('outside'), at('sources'), 'junction');
  } catch {
    t.skip('this machine cannot make links');
    return;
  }
  assert.deepEqual((await files()).files.map((one) => one.path), ['assets/media/real.png']);
});

test('odd names list as they are: NFC and NFD, bidi controls, spaces and unicode', async (t) => {
  const { files, put } = await serve(t);
  const names = ['Café.png', 'Cafe\u0301 two.png', 'logo\u202Egnp.svg', '日本.png', 'a b.png'];
  for (const name of names) await put(`assets/media/${name}`);
  const listed = (await files()).files.map((one) => one.path);
  for (const name of names) assert.ok(listed.includes(`assets/media/${name}`), name);
});

test('10,000 files: the listing stops at the cap with cut, quickly', async (t) => {
  const { files, at } = await serve(t);
  await mkdir(at('assets/media'), { recursive: true });
  for (let start = 0; start < 10_000; start += 500) {
    await Promise.all(Array.from({ length: 500 }, (_, index) => writeFile(at(`assets/media/f${String(start + index).padStart(5, '0')}.png`), '')));
  }
  const began = Date.now();
  const view = await files();
  assert.equal(view.files.length, SYSTEM_FILES_MAX);
  assert.equal(view.cut, true);
  assert.equal(view.files[0]?.path, 'assets/media/f00000.png');
  assert.ok(Date.now() - began < 10_000, `took ${Date.now() - began} ms`);
});

test('uses: font, logo and icon entries, the virtual Logos group, a token and a live example; designs that carry a file', async (t) => {
  const { tmp, put, setJson, row } = await serve(t);
  await put('assets/fonts/inter.woff2', 'wOF2font');
  await put('assets/logos/mark.svg', SVG);
  await put('assets/icons/arrow.svg', SVG);
  await put('assets/media/hero.png', 'png');
  await put('assets/media/bg.png', 'png');
  await put('assets/media/lonely.png', 'png');
  await put('components/card.html', '<div style="background:url(../assets/media/hero.png)">Card</div>');
  await setJson({
    fonts: [{ file: 'assets/fonts/inter.woff2', family: 'Inter', weight: 400, style: 'normal' }],
    logos: [{ file: 'assets/logos/mark.svg', variant: 'mark', note: '' }],
    icons: [{ file: 'assets/icons/arrow.svg', name: 'arrow', note: '' }],
    components: [{ id: 'card', name: 'Card', purpose: 'A card.', example: 'components/card.html' }],
  });
  await writeFile(path.join(tmp.at('_systems/acme'), 'tokens.css'), ':root {\n  --hero-bg: url("assets/media/bg.png");\n}\n');
  // Two designs carry mark.svg in their copy of the system.
  for (const [slug, title] of [['zeta', 'Zeta'], ['alpha', 'Alpha']] as const) {
    await mkdir(tmp.at(`${slug}/system`), { recursive: true });
    await writeFile(tmp.at(`${slug}/design.json`), JSON.stringify({ version: 1, kind: 'page', title }));
    await writeFile(tmp.at(`${slug}/index.html`), '<h1>x</h1>');
    const copy = { v: 1, id: 'acme', name: 'Acme', revision: 1, treeHash: SHA, at: '2026-12-01T10:00:00.000Z', by: 'creation', before: null, files: { 'assets/logos/mark.svg': SHA } };
    await writeFile(tmp.at(`${slug}/system/COPY.json`), JSON.stringify(copy));
  }
  assert.deepEqual((await row('assets/fonts/inter.woff2')).uses, [{ kind: 'font', family: 'Inter' }]);
  const mark = await row('assets/logos/mark.svg');
  assert.deepEqual(mark.uses, [
    { kind: 'group', group: 'logos', name: 'Logos', position: 0 },
    { kind: 'logo', variant: 'mark' },
  ]);
  assert.deepEqual(mark.usedBy, [
    { slug: 'alpha', title: 'Alpha' },
    { slug: 'zeta', title: 'Zeta' },
  ]);
  assert.equal(mark.usedByCount, 2);
  assert.deepEqual((await row('assets/icons/arrow.svg')).uses, [{ kind: 'icon', name: 'arrow' }]);
  assert.deepEqual((await row('assets/media/hero.png')).uses, [{ kind: 'example', entry: 'component', id: 'card', name: 'Card' }]);
  assert.deepEqual((await row('assets/media/bg.png')).uses, [{ kind: 'token', name: '--hero-bg' }]);
  assert.deepEqual((await row('assets/media/lonely.png')).uses, []);
});

test('files-trash: an unused file goes to the trash with a version and one ledger line', async (t) => {
  const { at, put, row, trash, ledger, trashNames, systemJson } = await serve(t);
  await put('assets/media/old-hero.png', 'old');
  const before = JSON.stringify(await systemJson());
  const shown = await row('assets/media/old-hero.png');
  const answer = await trash([shown]);
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  const edit = answer.json as SystemEditResponse;
  assert.equal(edit.edit.undoable, true);
  assert.equal(edit.edit.label, 'Moved old-hero.png to the trash');
  assert.ok(edit.version !== null, 'a version before the move');
  await assert.rejects(stat(at('assets/media/old-hero.png')), { code: 'ENOENT' });
  const [place] = await trashNames();
  assert.match(place ?? '', /^system\.acme\.assets\.media\.old-hero-\d{14}\.png$/);
  assert.equal(JSON.stringify(await systemJson()), before, 'an unused file leaves system.json as it was');
  assert.deepEqual((await ledger()).map((entry) => entry.kind), ['system-file-trash']);
});

test('files-trash then Undo: the file returns under its own name with the same bytes', async (t) => {
  const { at, call, put, row, trash, trashNames } = await serve(t);
  await put('assets/media/old-hero.png', 'old');
  const edit = (await trash([await row('assets/media/old-hero.png')])).json as SystemEditResponse;
  const undone = await call('POST', `/systems/acme/edits/${edit.edit.id}/undo`, {});
  assert.equal(undone.status, 200, JSON.stringify(undone.json));
  assert.equal(await readFile(at('assets/media/old-hero.png'), 'utf8'), 'old');
  assert.deepEqual(await trashNames(), []);
});

test('a used file asks first (409 with the sentence), then moves with its own system.json entries; unknown keys stay; Undo restores both', async (t) => {
  const { at, call, put, row, trash, setJson, systemJson } = await serve(t);
  await put('assets/logos/mark.svg', SVG);
  await put('assets/logos/word.svg', SVG);
  await setJson({
    logos: [
      { file: 'assets/logos/mark.svg', variant: 'mark', note: '', agentNote: 'kept' },
      { file: 'assets/logos/word.svg', variant: 'word', note: '' },
    ],
    futureKey: { anything: [1, 2, 3] },
  });
  const jsonBefore = await readFile(at('system.json'), 'utf8');
  const shown = await row('assets/logos/mark.svg');
  const asked = await trash([shown]);
  assert.deepEqual([asked.status, messageOf(asked)], [409, "mark.svg is the Logos group's first item. It's used in 1 more place. Remove it anyway?"]);
  assert.equal(await readFile(at('assets/logos/mark.svg'), 'utf8'), SVG, 'nothing moved before the user said so');
  const moved = await trash([shown], true);
  assert.equal(moved.status, 200, JSON.stringify(moved.json));
  const after = await systemJson();
  assert.deepEqual(after.logos, [{ file: 'assets/logos/word.svg', variant: 'word', note: '' }]);
  assert.deepEqual(after.futureKey, { anything: [1, 2, 3] });
  await assert.rejects(stat(at('assets/logos/mark.svg')), { code: 'ENOENT' });
  const edit = moved.json as SystemEditResponse;
  const undone = await call('POST', `/systems/acme/edits/${edit.edit.id}/undo`, {});
  assert.equal(undone.status, 200, JSON.stringify(undone.json));
  assert.equal(await readFile(at('system.json'), 'utf8'), jsonBefore);
  assert.equal(await readFile(at('assets/logos/mark.svg'), 'utf8'), SVG);
});

test('several files at once, one of them used: the question counts them', async (t) => {
  const { put, files, trash, setJson } = await serve(t);
  await put('assets/fonts/inter.woff2', 'wOF2font');
  await put('assets/media/a.png');
  await setJson({ fonts: [{ file: 'assets/fonts/inter.woff2', family: 'Inter', weight: 400, style: 'normal' }] });
  await put('assets/icons/x.svg', SVG);
  await setJson({ icons: [{ file: 'assets/icons/x.svg', name: 'x', note: '' }] });
  const rows = (await files()).files;
  const asked = await trash(rows);
  assert.deepEqual([asked.status, messageOf(asked)], [409, '2 of these files are still used in this design system. Remove them anyway?']);
});

test('a stale stamp, a gone file and a wrong letter case are refused with 409, and nothing moves', async (t) => {
  const { at, put, row, trash, trashNames } = await serve(t);
  await put('assets/media/hero.png', 'one');
  const shown = await row('assets/media/hero.png');
  // Changed since the view: same size, another time.
  await utimes(at('assets/media/hero.png'), new Date('2025-01-01T00:00:00Z'), new Date('2025-01-01T00:00:00Z'));
  const stale = await trash([shown]);
  assert.deepEqual([stale.status, messageOf(stale)], [409, SYSTEM_FILES_STALE_SENTENCE]);
  const fresh = await row('assets/media/hero.png');
  const wrongCase = await trash([{ path: 'assets/media/HERO.png', stamp: fresh.stamp }]);
  assert.deepEqual([wrongCase.status, messageOf(wrongCase)], [409, SYSTEM_FILES_STALE_SENTENCE]);
  await rm(at('assets/media/hero.png'));
  const gone = await trash([fresh]);
  assert.deepEqual([gone.status, messageOf(gone)], [409, SYSTEM_FILES_STALE_SENTENCE]);
  assert.deepEqual(await trashNames(), []);
});

test('hostile paths never reach a file: traversal, absolute, other folders, streams, devices, trailing dot or space, NUL, too long', async (t) => {
  const { at, put, trash, call, systemJson } = await serve(t);
  await put('assets/media/hero.png');
  const before = JSON.stringify(await systemJson());
  const stamp = { size: 1, mtime: '2026-01-01T00:00:00.000Z' };
  const refused = [
    'assets/../system.json',
    'assets/media/../../system.json',
    '../outside.png',
    '/etc/passwd',
    'C:/Windows/win.ini',
    'system.json',
    'components/button.html',
    '.chamber/edits.json',
    'assets/media/hero.png:stream',
    'assets/media/CON.png',
    'assets/media/com1',
    'assets/media/lpt\u00b9.txt',
    'assets/media/hero.png.',
    'assets/media/hero.png ',
    'assets/media/he\u0000ro.png',
    'assets\\media\\hero.png',
    'assets/media/.hidden.png',
    'assets//hero.png',
    `assets/${'a'.repeat(300)}.png`,
  ];
  for (const rel of refused) {
    const answer = await trash([{ path: rel, stamp }], true);
    assert.equal(answer.status, 422, `${JSON.stringify(rel)}: ${JSON.stringify(answer.json)}`);
    assert.equal(messageOf(answer), SYSTEM_FILE_NOT_MOVABLE_SENTENCE, rel);
  }
  const shapes: unknown[] = [
    { op: 'files-trash', files: [], confirmUsed: false },
    { op: 'files-trash', files: [{ path: 'assets/media/hero.png', stamp }], confirmUsed: 'yes' },
    { op: 'files-trash', files: [{ path: 'assets/media/hero.png', stamp, extra: 1 }], confirmUsed: false },
    { op: 'files-trash', files: [{ path: 'assets/media/hero.png', stamp: { size: -1, mtime: stamp.mtime } }], confirmUsed: false },
    { op: 'files-trash', files: [{ path: 'assets/media/hero.png', stamp: { size: 1, mtime: 'yesterday' } }], confirmUsed: false },
    { op: 'files-trash', files: [{ path: 'assets/media/hero.png', stamp }, { path: 'assets/media/HERO.png', stamp }], confirmUsed: false },
    { op: 'files-trash', files: [{ path: 'assets/media/hero.png', stamp }], confirmUsed: false, extra: true },
  ];
  for (const body of shapes) {
    const answer = await call('POST', '/systems/acme/edits', body);
    assert.deepEqual([answer.status, messageOf(answer)], [400, SYSTEM_FILES_BAD_SENTENCE], JSON.stringify(body));
  }
  const many = Array.from({ length: 101 }, (_, index) => ({ path: `assets/media/f${index}.png`, stamp }));
  const tooMany = await call('POST', '/systems/acme/edits', { op: 'files-trash', files: many, confirmUsed: true });
  assert.deepEqual([tooMany.status, messageOf(tooMany)], [400, SYSTEM_FILES_TOO_MANY_SENTENCE]);
  assert.equal(await readFile(at('assets/media/hero.png'), 'utf8'), 'x');
  assert.equal(JSON.stringify(await systemJson()), before);
});

test('a link in assets is refused, and a hard link moves only its own name (the outside file stays)', async (t) => {
  const { tmp, at, put, trash, call } = await serve(t);
  await put('assets/media/real.png');
  await writeFile(tmp.at('outside.png'), 'outside');
  let linked = true;
  try {
    await symlink(tmp.at('outside.png'), at('assets/media/leaf.png'));
  } catch {
    linked = false;
  }
  if (linked) {
    const info = await stat(at('assets/media/leaf.png'));
    const answer = await trash([{ path: 'assets/media/leaf.png', stamp: { size: info.size, mtime: info.mtime.toISOString() } }], true);
    assert.ok(answer.status === 422 || answer.status === 400, JSON.stringify(answer.json));
    assert.equal(await readFile(tmp.at('outside.png'), 'utf8'), 'outside');
  }
  await link(tmp.at('outside.png'), at('assets/media/hard.png'));
  const info = await stat(at('assets/media/hard.png'));
  const moved = await trash([{ path: 'assets/media/hard.png', stamp: { size: info.size, mtime: info.mtime.toISOString() } }], true);
  assert.equal(moved.status, 200, JSON.stringify(moved.json));
  assert.equal(await readFile(tmp.at('outside.png'), 'utf8'), 'outside');
  const undone = await call('POST', `/systems/acme/edits/${(moved.json as SystemEditResponse).edit.id}/undo`, {});
  assert.equal(undone.status, 200, JSON.stringify(undone.json));
  assert.equal(await readFile(at('assets/media/hard.png'), 'utf8'), 'outside');
});

test('a name with bidi controls and unicode goes to a safe trash name and comes back as it was', async (t) => {
  const { at, put, row, trash, call, trashNames } = await serve(t);
  const name = 'logo\u202Egnp.é 日本.svg';
  await put(`assets/media/${name}`, SVG);
  const moved = await trash([await row(`assets/media/${name}`)]);
  assert.equal(moved.status, 200, JSON.stringify(moved.json));
  const [place] = await trashNames();
  assert.match(place ?? '', /^system\.acme\.[A-Za-z0-9._ -]+-\d{14}\.svg$/);
  const undone = await call('POST', `/systems/acme/edits/${(moved.json as SystemEditResponse).edit.id}/undo`, {});
  assert.equal(undone.status, 200, JSON.stringify(undone.json));
  assert.equal(await readFile(at(`assets/media/${name}`), 'utf8'), SVG);
});

test('Undo is refused (409) when a new file took the old name, and nothing is replaced', async (t) => {
  const { at, put, row, trash, call } = await serve(t);
  await put('assets/media/hero.png', 'old');
  const moved = (await trash([await row('assets/media/hero.png')])).json as SystemEditResponse;
  await put('assets/media/hero.png', 'new');
  const undone = await call('POST', `/systems/acme/edits/${moved.edit.id}/undo`, {});
  assert.equal(undone.status, 409, JSON.stringify(undone.json));
  assert.equal(await readFile(at('assets/media/hero.png'), 'utf8'), 'new');
});

test('a repo-backed system lists read only and refuses files-trash with 422 read-only', async (t) => {
  const { tmp, at, put, call, files } = await serve(t);
  await put('assets/media/hero.png');
  const state = JSON.parse(await readFile(at('.chamber/state.json'), 'utf8')) as SystemState;
  const home = { kind: 'repo', directory: path.join(tmp.root, 'shop'), folder: 'design-system', livingPage: 'design-system/index.html', adoptedAt: '2026-11-20T10:00:00.000Z' };
  await writeFile(at('.chamber/state.json'), `${JSON.stringify({ ...state, home }, null, 2)}\n`);
  assert.equal((await files()).readOnly, true);
  const info = await stat(at('assets/media/hero.png'));
  const answer = await call('POST', '/systems/acme/edits', { op: 'files-trash', files: [{ path: 'assets/media/hero.png', stamp: { size: info.size, mtime: info.mtime.toISOString() } }], confirmUsed: true });
  assert.deepEqual([answer.status, messageOf(answer)], [422, 'Acme lives in shop. Change the values there, or ask the agent here.']);
  assert.equal(await readFile(at('assets/media/hero.png'), 'utf8'), 'x');
});
