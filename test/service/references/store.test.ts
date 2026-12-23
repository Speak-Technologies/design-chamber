// A design's references on disk (documentation/specs/phase-3-technical.md AD-15, §10, §14, §17):
// add, refuse, never replace, never follow a link, note, preview, remove to the trash with Undo, the
// told clear and the ledger the next message carries. On a scratch root, never the real one.

import assert from 'node:assert/strict';
import { lstat, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test, type TestContext } from 'node:test';

import { REFERENCE_UNDO_MS, REFERENCES_BYTES_MAX, REFERENCES_FILES_MAX } from '../../../src/shared/limits.ts';
import { unavailable, type UploadStore } from '../../../src/service/context.ts';
import { ApiError } from '../../../src/service/http.ts';
import { createReferences, LINKED_FOLDER_MESSAGE, UNDO_GONE_MESSAGE, type ReferencesService } from '../../../src/service/references/store.ts';
import { DECK_SENTENCE } from '../../../src/service/references/types.ts';
import { createDesignStore } from '../../../src/service/store.ts';
import { createFakeContext, type FakeContext } from '../../helpers/fake-context.ts';
import { linkTo, useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { GIF, PDF, PNG } from './fixtures.ts';

type Rig = { tmp: TmpRoot; ctx: FakeContext; refs: ReferencesService; upload(bytes: Uint8Array): string; clock: { at: number } };

const rig = async (t: TestContext): Promise<Rig> => {
  const tmp = await useTmpRoot(t, 'dc-references-');
  await tmp.writeDesign('d', { 'design.json': { version: 1, kind: 'canvas', title: 'D', screens: [] } });
  const bytesById = new Map<string, Uint8Array>();
  let next = 0;
  const uploads: UploadStore = {
    ...unavailable<UploadStore>('uploads'),
    takeBytes(id) {
      const bytes = bytesById.get(id);
      if (bytes === undefined) throw new ApiError('not-found', 'That upload is gone.');
      bytesById.delete(id);
      return Buffer.from(bytes);
    },
  };
  const ctx = createFakeContext({ root: tmp.root, overrides: { uploads } });
  t.after(() => ctx.dispose());
  const clock = { at: Date.parse('2026-12-01T10:00:00.000Z') };
  let ids = 0;
  const refs = createReferences(ctx, { now: () => new Date(clock.at), randomId: () => `ru_test${String((ids += 1)).padStart(8, '0')}` });
  return {
    tmp,
    ctx,
    refs,
    clock,
    upload(bytes) {
      next += 1;
      const id = `up_${String(next).padStart(12, '0')}`;
      bytesById.set(id, bytes);
      return id;
    },
  };
};

const add = (r: Rig, name: string, bytes: Uint8Array, note = '') => r.refs.add('d', { uploadId: r.upload(bytes), name, note });
const names = async (r: Rig): Promise<string[]> => (await readdir(r.tmp.at('d/references'))).sort();
const ledger = async (r: Rig): Promise<string[]> => (await r.refs.pending('d')).map((entry) => `${entry.change}:${entry.name}:${entry.note}`);

describe('adding a reference', () => {
  test('lands under a clean name with its note, tells the hub, and is listed', async (t) => {
    const r = await rig(t);
    const answer = await add(r, 'Brand Logo.PNG', PNG, 'use the mark only');
    assert.equal(answer.refused, null);
    assert.equal(answer.reference?.name, 'Brand Logo.png');
    assert.equal(answer.reference?.path, 'references/Brand Logo.png');
    assert.equal(answer.reference?.note, 'use the mark only');
    assert.deepEqual(await names(r), ['Brand Logo.png']);
    assert.deepEqual(new Uint8Array(await readFile(r.tmp.at('d/references/Brand Logo.png'))), PNG);
    assert.ok(r.ctx.events.some((event) => event.slug === 'd' && event.kind === 'references'));
    const list = await r.refs.list('d');
    assert.deepEqual(list.references.map((one) => one.name), ['Brand Logo.png']);
    assert.equal(list.totalBytes, PNG.length);
    assert.equal(list.folder, r.tmp.at('d/references'));
    assert.deepEqual(await ledger(r), ['added:Brand Logo.png:use the mark only']);
  });

  test('a name already there takes -2 and the first file is untouched (never replaced)', async (t) => {
    const r = await rig(t);
    await add(r, 'logo.png', PNG);
    const second = await add(r, 'LOGO.png', PNG);
    assert.equal(second.reference?.name, 'LOGO-2.png');
    await r.tmp.write('d/references/a.gif', 'not mine');
    const third = await add(r, 'a.gif', GIF);
    assert.equal(third.reference?.name, 'a-2.gif');
    assert.equal(await r.tmp.read('d/references/a.gif'), 'not mine', 'a file the agent wrote is never overwritten');
  });

  test('refusals are answered in the body and write nothing', async (t) => {
    const r = await rig(t);
    assert.deepEqual(await add(r, 'deck.pptx', PNG), { reference: null, refused: { name: 'deck.pptx', reason: DECK_SENTENCE } });
    assert.deepEqual((await add(r, 'fake.png', GIF)).refused?.reason, "fake.png isn't a real PNG file, so it wasn't added.");
    assert.deepEqual((await add(r, 'a.zip', PNG)).refused?.reason, "a.zip isn't a picture, PDF or text file, so it wasn't added.");
    await assert.rejects(lstat(r.tmp.at('d/references')), { code: 'ENOENT' }, 'nothing was made for a refusal');
  });

  test('count and total size caps count every file in the folder', async (t) => {
    const r = await rig(t);
    for (let i = 0; i < REFERENCES_FILES_MAX; i += 1) await r.tmp.write(`d/references/f${i}.txt`, 'x');
    assert.equal((await add(r, 'one-more.png', PNG)).refused?.reason, `This design already has ${REFERENCES_FILES_MAX} references. Remove one to add another.`);

    const big = await rig(t);
    await big.tmp.write('d/references/huge.txt', Buffer.alloc(REFERENCES_BYTES_MAX - PNG.length + 1, 0x61));
    assert.equal((await add(big, 'logo.png', PNG)).refused?.reason, "logo.png would take this design's references over 100 MB.");
    await big.tmp.write('d/references/huge.txt', Buffer.alloc(REFERENCES_BYTES_MAX - PNG.length, 0x61));
    assert.equal((await add(big, 'logo.png', PNG)).refused, null, 'exactly at the cap is fine');
  });

  test('references/ that is a link is never written through', async (t) => {
    const r = await rig(t);
    const outside = r.tmp.at('outside');
    await mkdir(outside);
    await symlink(outside, r.tmp.at('d/references'), 'dir');
    assert.equal((await add(r, 'logo.png', PNG)).refused?.reason, LINKED_FOLDER_MESSAGE);
    assert.deepEqual(await readdir(outside), []);
    assert.deepEqual((await r.refs.list('d')).references, []);
  });

  test('a link inside references/ is not listed, not previewed, not removed', async (t) => {
    const r = await rig(t);
    await r.tmp.write('secret.txt', 'outside the design');
    await mkdir(r.tmp.at('d/references'));
    await symlink(r.tmp.at('secret.txt'), r.tmp.at('d/references/leak.txt'));
    assert.deepEqual((await r.refs.list('d')).references, []);
    await assert.rejects(r.refs.preview('d', 'leak.txt'));
    await assert.rejects(r.refs.remove('d', 'leak.txt'));
    assert.equal(await r.tmp.read('secret.txt'), 'outside the design');
  });

  test('a gone design is a 404 before the upload is taken', async (t) => {
    const r = await rig(t);
    const id = r.upload(PNG);
    await assert.rejects(r.refs.add('nope', { uploadId: id, name: 'a.png', note: '' }), (error: unknown) => error instanceof ApiError && error.code === 'not-found');
    assert.equal((await r.refs.add('d', { uploadId: id, name: 'a.png', note: '' })).reference?.name, 'a.png', 'the upload is still there');
  });
});

describe('notes and previews', () => {
  test('a note is saved and told; a picture previews as a data URL; a PDF counts pages', async (t) => {
    const r = await rig(t);
    await add(r, 'logo.png', PNG);
    await add(r, 'brief.pdf', PDF);
    await r.refs.told('d', 99);
    const list = await r.refs.setNote('d', 'logo.png', 'the teal one');
    assert.equal(list.references.find((one) => one.name === 'logo.png')?.note, 'the teal one');
    assert.deepEqual(await ledger(r), ['note:logo.png:the teal one']);
    assert.deepEqual(await r.refs.preview('d', 'logo.png'), { dataUrl: `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`, pages: null });
    assert.deepEqual(await r.refs.preview('d', 'brief.pdf'), { dataUrl: null, pages: 2 });
    await assert.rejects(r.refs.setNote('d', 'gone.png', 'x'), (error: unknown) => error instanceof ApiError && error.code === 'not-found');
  });

  test('a renamed file does not preview as a picture', async (t) => {
    const r = await rig(t);
    await r.tmp.write('d/references/fake.png', 'plain text');
    assert.deepEqual(await r.refs.preview('d', 'fake.png'), { dataUrl: null, pages: null });
  });
});

describe('remove and undo', () => {
  test('remove moves the file into <root>/.trash; undo puts it back with its note', async (t) => {
    const r = await rig(t);
    await add(r, 'logo.png', PNG, 'keep');
    await r.refs.told('d', 99);
    const { undoId } = await r.refs.remove('d', 'logo.png');
    assert.deepEqual(await names(r), []);
    const trash = await readdir(r.tmp.at('.trash'));
    assert.equal(trash.length, 1);
    assert.match(trash[0] ?? '', /^d-references-\d{14}$/);
    assert.deepEqual(await readdir(r.tmp.at(`.trash/${trash[0] ?? ''}`)), ['logo.png']);
    assert.deepEqual(await ledger(r), ['removed:logo.png:']);

    const back = await r.refs.undo('d', undoId);
    assert.deepEqual(back.references.map((one) => [one.name, one.note]), [['logo.png', 'keep']]);
    assert.deepEqual(await ledger(r), [], 'the removal was never told: nothing to tell');
    assert.deepEqual(await readdir(r.tmp.at('.trash')), [], 'the trash folder is gone');
    await assert.rejects(r.refs.undo('d', undoId), { message: UNDO_GONE_MESSAGE }, 'once only');
  });

  test('undo works when the designs folder is reached through a link', async (t) => {
    const r = await rig(t);
    // The real store: it answers the design's folder with every link resolved.
    Object.assign(r.ctx, { store: createDesignStore({ settings: r.ctx.settings, log: r.ctx.log }) });
    await r.ctx.settings.update({ root: await linkTo(t, r.tmp.root) });
    await add(r, 'logo.png', PNG);
    const { undoId } = await r.refs.remove('d', 'logo.png');
    assert.deepEqual(await names(r), []);
    await r.refs.undo('d', undoId);
    assert.deepEqual(await names(r), ['logo.png']);
  });

  test('an untold add then remove then undo is an add again', async (t) => {
    const r = await rig(t);
    await add(r, 'logo.png', PNG, 'n');
    const { undoId } = await r.refs.remove('d', 'logo.png');
    assert.deepEqual(await ledger(r), []);
    await r.refs.undo('d', undoId);
    assert.deepEqual(await ledger(r), ['added:logo.png:n']);
  });

  test('undo after its time is refused; a name taken meanwhile comes back as -2', async (t) => {
    const r = await rig(t);
    await add(r, 'a.png', PNG);
    const late = await r.refs.remove('d', 'a.png');
    r.clock.at += REFERENCE_UNDO_MS + 1;
    await assert.rejects(r.refs.undo('d', late.undoId), { message: UNDO_GONE_MESSAGE });

    await add(r, 'b.png', PNG);
    const { undoId } = await r.refs.remove('d', 'b.png');
    await r.tmp.write('d/references/b.png', 'new one');
    const back = await r.refs.undo('d', undoId);
    assert.deepEqual(back.references.map((one) => one.name).sort(), ['b-2.png', 'b.png']);
    assert.equal(await r.tmp.read('d/references/b.png'), 'new one');
  });
});

describe('the ledger the next message carries', () => {
  test('files the agent added or removed are found; told clears up to upTo, twice is fine', async (t) => {
    const r = await rig(t);
    await add(r, 'logo.png', PNG);
    await r.tmp.write('d/references/agent-notes.md', '# from the agent');
    const entries = await r.refs.pending('d');
    assert.deepEqual(entries.map((entry) => `${entry.change}:${entry.name}`), ['added:logo.png', 'added:agent-notes.md']);
    const upTo = entries[0]?.seq ?? 0;
    await r.refs.told('d', upTo);
    await r.refs.told('d', upTo);
    assert.deepEqual(await ledger(r), ['added:agent-notes.md:']);
  });

  test('an unreadable record reads as empty and is logged, the files still listed', async (t) => {
    const r = await rig(t);
    await r.tmp.write('d/references/a.png', Buffer.from(PNG));
    await r.tmp.write('d/.chamber/references.json', '{ broken');
    assert.deepEqual((await r.refs.list('d')).references.map((one) => one.name), ['a.png']);
    assert.deepEqual(await ledger(r), ['added:a.png:']);
    assert.ok(r.ctx.logs.some((line) => line.event === 'references.record-unreadable'));
    const record = JSON.parse(await r.tmp.read('d/.chamber/references.json')) as { schema: string };
    assert.equal(record.schema, 'design-chamber/references@1', 'rewritten atomically as a record');
  });

  test('nothing is ever written outside the design folder but the trash', async (t) => {
    const r = await rig(t);
    await add(r, 'a.png', PNG);
    await r.refs.remove('d', 'a.png');
    const top = (await readdir(r.tmp.root)).sort();
    assert.deepEqual(top, ['.trash', 'd']);
    assert.deepEqual((await readdir(r.tmp.at('d'))).sort(), ['.chamber', 'design.json', 'references']);
    assert.ok((await readdir(path.join(r.tmp.root, 'd', '.chamber'))).every((name) => !name.includes('.tmp')));
    await writeFile(r.tmp.at('d/references/.x'), 'dot files are not references');
    assert.deepEqual((await r.refs.list('d')).references, []);
  });
});
