// Restore safety (review 2026-10-27, C1 + C2): a restore either completes from a version that
// stays intact, or refuses before writing anything when no restore point can be stored.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import { describe, test, type TestContext } from 'node:test';

import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { ApiError } from '../../../src/service/http.ts';
import { createVersionsService } from '../../../src/service/versions.ts';
import { SNAPSHOT_FILES_MAX, VERSIONS_KEEP } from '../../../src/shared/limits.ts';
import { pageDesign } from './harness.ts';

describe('version restore safety', () => {
  test('C1 — restoring the oldest version when the history is full restores it completely', async (t) => {
    const tmp = await useTmpRoot(t);
    const ctx = createFakeContext({ root: tmp.root });
    t.after(() => ctx.dispose());
    const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 60_000 });

    await tmp.writeDesign('art', pageDesign({ 'index.html': '<p>oldest-unique</p>' }));
    const oldest = await versions.create('art', 'manual');
    assert.ok(oldest);
    for (let n = 2; n <= VERSIONS_KEEP; n += 1) {
      await tmp.write('art/index.html', `<p>edit ${n}</p>`);
      assert.ok(await versions.create('art', 'manual'));
    }
    // Dirty design: the restore takes a restore point first, which must not prune the target.
    await tmp.write('art/index.html', '<p>unsaved work</p>');

    const result = await versions.restore('art', oldest.id);
    assert.equal(await readFile(tmp.at('art/index.html'), 'utf8'), '<p>oldest-unique</p>');
    assert.ok(result.restorePoint, 'the unsaved work is kept as a restore point');
    const listed = await versions.list('art');
    assert.ok(listed.versions.length <= VERSIONS_KEEP);
    assert.equal(listed.dirty, false);
    // The restore point holds the unsaved work and can be restored back.
    await versions.restore('art', result.restorePoint.id);
    assert.equal(await readFile(tmp.at('art/index.html'), 'utf8'), '<p>unsaved work</p>');
  });

  test('C2 — a design too large for a restore point refuses the restore and changes nothing', async (t) => {
    const tmp = await useTmpRoot(t);
    const ctx = createFakeContext({ root: tmp.root });
    t.after(() => ctx.dispose());
    const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 60_000 });

    await tmp.writeDesign('art', pageDesign());
    const v1 = await versions.create('art', 'manual');
    assert.ok(v1);
    // The agent later edits the page and adds more assets than a snapshot may hold.
    await tmp.write('art/index.html', '<p>newer page</p>');
    for (let n = 0; n <= SNAPSHOT_FILES_MAX; n += 1) await tmp.write(`art/assets/a${n}.txt`, `asset ${n}`);

    await assert.rejects(versions.restore('art', v1.id), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.code, 'invalid');
      assert.match(error.message, /too large to keep a restore point/);
      return true;
    });
    assert.equal(await readFile(tmp.at('art/assets/a0.txt'), 'utf8'), 'asset 0');
    assert.equal(await readFile(tmp.at(`art/assets/a${SNAPSHOT_FILES_MAX}.txt`), 'utf8'), `asset ${SNAPSHOT_FILES_MAX}`);
    assert.equal(await readFile(tmp.at('art/index.html'), 'utf8'), '<p>newer page</p>');
    assert.equal((await versions.list('art')).versions.length, 1);
  });

  const comment = (id: string, body: string): object => ({
    id,
    screen: null,
    viewport: 'laptop',
    anchor: { selector: 'h1', text: 'hello', html: '<h1>', rect: { x: 0, y: 0, w: 10, h: 10 }, point: { x: 0.5, y: 0.5 } },
    body,
    status: 'open',
    created: '2026-10-26T12:00:00.000Z',
    sentAt: null,
    sentVersion: null,
  });
  const designWith = (comments: object[]): object => ({
    version: 1,
    kind: 'page',
    title: 'Test artifact',
    created: '2026-10-26T10:00:00.000Z',
    updated: '2026-10-26T10:00:00.000Z',
    comments,
  });

  test('★ restore keeps the live comments even when state.json is missing', async (t) => {
    const tmp = await useTmpRoot(t);
    const ctx = createFakeContext({ root: tmp.root });
    t.after(() => ctx.dispose());
    const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 60_000 });

    await tmp.writeDesign('art', pageDesign({ 'design.json': designWith([comment('c_aaaa', 'first pin'), comment('c_bbbb', 'second pin')]) }));
    await rm(tmp.at('art/.chamber/state.json'), { force: true });
    const v1 = await versions.create('art', 'manual');
    assert.ok(v1);
    await tmp.write('art/index.html', '<p>agent rewrote it</p>');
    assert.ok(await versions.create('art', 'manual'));

    await versions.restore('art', v1.id);
    const onDisk = JSON.parse(await readFile(tmp.at('art/design.json'), 'utf8')) as { comments?: { id: string }[] };
    assert.deepEqual(onDisk.comments?.map((c) => c.id), ['c_aaaa', 'c_bbbb'], 'design.json still carries both comments');
    const record = await ctx.store.get('art');
    assert.deepEqual(record.state.comments.map((c) => c.id), ['c_aaaa', 'c_bbbb'], 'and so does the store');
    assert.ok((await readFile(tmp.at('art/index.html'), 'utf8')).includes('hello'), 'the files were restored');
  });

  test('a version whose design.json does not parse refuses to restore over live comments, before writing anything', async (t) => {
    const tmp = await useTmpRoot(t);
    const ctx = createFakeContext({ root: tmp.root });
    t.after(() => ctx.dispose());
    const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 60_000 });

    await tmp.writeDesign('art', pageDesign({ 'design.json': '{"version": 1, "title": "half written' }));
    const v1 = await versions.create('art', 'manual');
    assert.ok(v1);
    await tmp.write('art/design.json', designWith([comment('c_aaaa', 'live pin')]));
    await tmp.write('art/index.html', '<p>newer page</p>');
    const designBefore = await readFile(tmp.at('art/design.json'), 'utf8');

    await assert.rejects(versions.restore('art', v1.id), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.code, 'invalid');
      assert.match(error.message, /would lose your comments\. Nothing was changed\./);
      return true;
    });
    assert.equal(await readFile(tmp.at('art/design.json'), 'utf8'), designBefore);
    assert.equal(await readFile(tmp.at('art/index.html'), 'utf8'), '<p>newer page</p>');
    assert.equal((await versions.list('art')).versions.length, 1, 'no restore point was made');
  });

  test('a version whose design.json does not parse still restores when state.json holds the comments', async (t) => {
    const tmp = await useTmpRoot(t);
    const ctx = createFakeContext({ root: tmp.root });
    t.after(() => ctx.dispose());
    const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 60_000 });

    await tmp.writeDesign('art', pageDesign({ 'design.json': 'not json yet' }));
    const v1 = await versions.create('art', 'manual');
    assert.ok(v1);
    await tmp.write('art/design.json', designWith([comment('c_aaaa', 'live pin')]));
    await ctx.store.get('art'); // reads only; state.json is written below, as the store would have
    const state = { version: 1, kind: 'page', created: '2026-10-26T10:00:00.000Z', brief: '', sessionId: null, projectDirectory: null, preset: null, entry: 'index.html', comments: [comment('c_aaaa', 'live pin')] };
    await tmp.write('art/.chamber/state.json', state);
    await tmp.write('art/index.html', '<p>newer page</p>');

    await versions.restore('art', v1.id);
    assert.equal(await readFile(tmp.at('art/design.json'), 'utf8'), 'not json yet', 'written as stored');
    const kept = JSON.parse(await readFile(tmp.at('art/.chamber/state.json'), 'utf8')) as { comments: { id: string }[] };
    assert.deepEqual(kept.comments.map((c) => c.id), ['c_aaaa'], 'state.json still has the comment');
  });

  test('before names the state the restore replaced: the restore point when dirty, the newest version when clean', async (t) => {
    const tmp = await useTmpRoot(t);
    const ctx = createFakeContext({ root: tmp.root });
    t.after(() => ctx.dispose());
    const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 60_000 });

    await tmp.writeDesign('art', pageDesign({ 'index.html': '<p>one</p>' }));
    const v1 = await versions.create('art', 'manual');
    assert.ok(v1);
    await tmp.write('art/index.html', '<p>two</p>');
    const v2 = await versions.create('art', 'manual');
    assert.ok(v2);

    // Clean: the files match v2, so no restore point is made and v2 is what comes back with Undo.
    const clean = await versions.restore('art', v1.id);
    assert.equal(clean.restorePoint, null);
    assert.equal(clean.before.id, v2.id);
    assert.equal(clean.before.treeHash, v2.treeHash);

    // Dirty: the unsaved work is kept as a restore point, and that is `before`.
    await tmp.write('art/index.html', '<p>unsaved</p>');
    const dirty = await versions.restore('art', v2.id);
    assert.ok(dirty.restorePoint);
    assert.equal(dirty.before.id, dirty.restorePoint.id);
    assert.equal(dirty.before.reason, 'restore-point');

    // Undo: restoring `before` brings the unsaved work back.
    await versions.restore('art', dirty.before.id);
    assert.equal(await readFile(tmp.at('art/index.html'), 'utf8'), '<p>unsaved</p>');
  });
});

describe('restore and the Phase 3 file classes (AD-8)', () => {
  const setup = async (t: TestContext): Promise<{ tmp: TmpRoot; versions: ReturnType<typeof createVersionsService> }> => {
    const tmp = await useTmpRoot(t);
    const ctx = createFakeContext({ root: tmp.root });
    t.after(() => ctx.dispose());
    const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 60_000 });
    return { tmp, versions };
  };

  test('a restore never deletes or rewrites references/ or handoff/, whatever changed there since', async (t) => {
    const { tmp, versions } = await setup(t);
    await tmp.writeDesign('art', pageDesign({ 'index.html': '<p>one</p>', 'references/brief.png': 'brief v1', 'handoff/HANDOFF.md': 'handoff v1' }));
    const v1 = await versions.create('art', 'manual');
    assert.ok(v1);

    await tmp.write('art/index.html', '<p>two</p>');
    await tmp.write('art/references/brief.png', 'brief v2');
    await tmp.write('art/references/added-later.png', 'new');
    await tmp.write('art/handoff/HANDOFF.md', 'handoff v2');
    await tmp.write('art/handoff/screens/home-laptop.png', 'png');

    await versions.restore('art', v1.id);
    assert.equal(await readFile(tmp.at('art/index.html'), 'utf8'), '<p>one</p>', 'the design itself is restored');
    assert.equal(await readFile(tmp.at('art/references/brief.png'), 'utf8'), 'brief v2');
    assert.equal(await readFile(tmp.at('art/references/added-later.png'), 'utf8'), 'new');
    assert.equal(await readFile(tmp.at('art/handoff/HANDOFF.md'), 'utf8'), 'handoff v2');
    assert.equal(await readFile(tmp.at('art/handoff/screens/home-laptop.png'), 'utf8'), 'png');
  });

  test('a version saved before Phase 3 that lists references/ and handoff/ files still reads as whole, and restoring it writes neither', async (t) => {
    const { tmp, versions } = await setup(t);
    await tmp.writeDesign('art', pageDesign({ 'index.html': '<p>one</p>' }));
    const v1 = await versions.create('art', 'manual');
    assert.ok(v1);
    // Hand-make the old shape: the entry also names a reference (object stored) and a handoff file
    // (object gone). Neither may be written back, and the missing object must not block the restore.
    const stored = Buffer.from('old reference bytes');
    const refHash = createHash('sha256').update(stored).digest('hex');
    await tmp.write(`art/.versions/objects/${refHash.slice(0, 2)}/${refHash}`, stored);
    const indexPath = tmp.at('art/.versions/index.json');
    const index = JSON.parse(await readFile(indexPath, 'utf8')) as { versions: { files: Record<string, string> }[] };
    const entry = index.versions[0];
    assert.ok(entry);
    entry.files['references/old.png'] = refHash;
    entry.files['handoff/HANDOFF.md'] = 'f'.repeat(64);
    await writeFile(indexPath, JSON.stringify(index), 'utf8');

    const listed = await versions.list('art');
    assert.equal(listed.versions.length, 1, 'the old entry is not dropped as damaged');
    await tmp.write('art/index.html', '<p>two</p>');

    await versions.restore('art', v1.id);
    assert.equal(await readFile(tmp.at('art/index.html'), 'utf8'), '<p>one</p>');
    assert.equal(await stat(tmp.at('art/references/old.png')).catch(() => null), null, 'references/ was not written');
    assert.equal(await stat(tmp.at('art/handoff')).catch(() => null), null, 'handoff/ was not written');
  });
});
