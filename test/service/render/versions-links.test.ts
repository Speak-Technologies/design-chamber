// Versions never go through a link the agent planted: a `.versions` link that stays inside the design (to its own
// assets, say) is refused like one that leaves it, and a linked `.chamber` is never read for the restore's
// "is there a state.json" question (another design's state.json must not decide how design.json is restored).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test, type TestContext } from 'node:test';

import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { ApiError } from '../../../src/service/http.ts';
import { createDesignStore } from '../../../src/service/store.ts';
import { createVersionsService, ensureArtifactVersions, trackedHashOf, type VersionsService } from '../../../src/service/versions.ts';
import { ARTIFACT, BOARD_TEXT, setupBoard } from '../whiteboard/board-fixtures.ts';
import { canvasDesign, pageDesign } from './harness.ts';

const POSIX_ONLY = process.platform === 'win32' ? { skip: 'symlinks need privileges on Windows' } : {};

const snapshot = async (dir: string): Promise<Record<string, string>> => {
  const out: Record<string, string> = {};
  const walk = async (rel: string): Promise<void> => {
    for (const entry of await readdir(path.join(dir, rel), { withFileTypes: true })) {
      const name = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        out[`${name}/`] = '';
        await walk(name);
      } else out[name] = readFileSync(path.join(dir, name)).toString('base64');
    }
  };
  await walk('');
  return out;
};

describe('versions and planted links', POSIX_ONLY, () => {
  for (const [kind, files] of [['page', pageDesign], ['canvas', canvasDesign]] as const) {
    test(`${kind}: a .versions link to a folder inside the design is refused and the folder is left as it was`, async (t) => {
      const tmp = await useTmpRoot(t);
      const ctx = createFakeContext({ root: tmp.root });
      t.after(() => ctx.dispose());
      const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 60_000 });
      const dir = await tmp.writeDesign('art', files({ 'assets/index.json': '{"agent": true}\n' }));
      await symlink(path.join(dir, 'assets'), path.join(dir, '.versions'), 'dir');
      const before = await snapshot(path.join(dir, 'assets'));

      await assert.rejects(versions.create('art', 'manual'), (error: unknown) => error instanceof ApiError && error.code === 'bad-path');
      await assert.rejects(versions.list('art'), (error: unknown) => error instanceof ApiError && error.code === 'bad-path');
      assert.deepEqual(await snapshot(path.join(dir, 'assets')), before, 'no index or object written into the design itself');
    });
  }

  test('a .chamber linked to another design is not read as this design having a state.json on restore', async (t) => {
    const tmp = await useTmpRoot(t);
    const ctx = createFakeContext({ root: tmp.root });
    t.after(() => ctx.dispose());
    // The real store, so the live state is what the service itself reads for this design.
    const store = createDesignStore({ settings: ctx.settings, log: ctx.log });
    const versions = createVersionsService({ store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 60_000 });

    // Another design with its own state.json.
    const victim = await tmp.writeDesign('victim', pageDesign());
    await mkdir(path.join(victim, '.chamber'));
    const victimState = { version: 1, kind: 'page', created: '2026-10-26T10:00:00.000Z', brief: 'theirs', sessionId: 'ses_victim', projectDirectory: null, preset: null, entry: 'index.html', comments: [] };
    await writeFile(path.join(victim, '.chamber', 'state.json'), `${JSON.stringify(victimState, null, 2)}\n`);

    // An agent-made page (no state.json) with a version, then a linked .chamber and a later edit.
    const dir = await tmp.writeDesign('art', pageDesign());
    const storedDesignJson = await readFile(path.join(dir, 'design.json'), 'utf8');
    const v1 = await versions.create('art', 'manual');
    assert.ok(v1);
    await symlink(path.join(victim, '.chamber'), path.join(dir, '.chamber'), 'dir');
    await writeFile(path.join(dir, 'design.json'), storedDesignJson.replace('Test artifact', 'Renamed by the agent'));
    const before = await snapshot(victim);

    await versions.restore('art', v1.id);
    // No state.json of its own: design.json comes back exactly as stored, with nothing merged from the other design.
    assert.equal(await readFile(path.join(dir, 'design.json'), 'utf8'), storedDesignJson);
    assert.deepEqual(await snapshot(victim), before, 'the other design is byte for byte as it was');
  });
});

// ---- links below .versions: objects, a bucket, index.json ----

const VERSIONS_SENTENCE = "This folder's .versions is not a normal folder, so Design Chamber can't keep versions there. Ask the agent to remove it.";
const refused = (error: unknown): boolean => error instanceof ApiError && error.code === 'bad-path' && error.message === VERSIONS_SENTENCE;

type Kind = 'page' | 'canvas' | 'whiteboard';
type Rig = {
  versions: VersionsService;
  /** The item under test and another item, each with one version taken and a later edit. */
  dir: string;
  victim: string;
  /** The file each one edits, and its first bytes (what a restore of v1 brings back). */
  file: string;
  first: string;
  outside: string;
  edit: (dir: string, text: string) => Promise<void>;
};

const rig = async (t: TestContext, kind: Kind): Promise<Rig> => {
  let versions: VersionsService;
  let root: string;
  let outside: string;
  let file: string;
  if (kind === 'whiteboard') {
    const board = await setupBoard(t);
    versions = ensureArtifactVersions(board.ctx);
    root = board.tmp.root;
    await board.tmp.writeDesign('victim', { 'artifact.json': ARTIFACT, 'board.json': BOARD_TEXT });
    outside = path.join(path.dirname(root), `${path.basename(root)}-outside`);
    await mkdir(outside, { recursive: true });
    t.after(() => rm(outside, { recursive: true, force: true }));
    file = 'board.json';
  } else {
    const tmp = await useTmpRoot(t);
    root = tmp.at('designs');
    await mkdir(root);
    const ctx = createFakeContext({ root });
    t.after(() => ctx.dispose());
    versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 60_000 });
    for (const slug of ['ideas', 'victim']) await tmp.writeDesign(`designs/${slug}`, kind === 'page' ? pageDesign() : canvasDesign());
    outside = tmp.at('outside');
    await mkdir(outside);
    file = kind === 'page' ? 'index.html' : 'screens/home.html';
  }
  const dir = path.join(root, 'ideas');
  const victim = path.join(root, 'victim');
  const first = await readFile(path.join(dir, file), 'utf8');
  const edit = (at: string, text: string): Promise<void> => writeFile(path.join(at, file), kind === 'whiteboard' ? first.replace('"Pricing"', JSON.stringify(text)) : `<p>${text}</p>`);
  assert.ok(await versions.create('ideas', 'manual'));
  assert.ok(await versions.create('victim', 'manual'));
  await edit(victim, 'victim later');
  return { versions, dir, victim, file, first, outside, edit };
};

const relink = async (at: string, to: string): Promise<void> => {
  await rm(at, { recursive: true, force: true });
  await symlink(to, at, 'dir');
};

describe('links below .versions', POSIX_ONLY, () => {
  for (const kind of ['page', 'canvas', 'whiteboard'] as const) {
    test(`${kind}: objects linked outside the root is refused; an object already there is neither written nor removed`, async (t) => {
      const r = await rig(t, kind);
      const stray = 'ab'.padEnd(64, '0');
      await mkdir(path.join(r.outside, 'ab'), { recursive: true });
      await writeFile(path.join(r.outside, 'ab', stray), 'theirs');
      await relink(path.join(r.dir, '.versions', 'objects'), r.outside);
      const before = await snapshot(r.outside);
      await r.edit(r.dir, 'ours later');
      await assert.rejects(r.versions.create('ideas', 'manual'), refused);
      assert.deepEqual(await snapshot(r.outside), before);
    });

    test(`${kind}: objects linked to another item's objects is refused, and that item's version still restores`, async (t) => {
      const r = await rig(t, kind);
      await relink(path.join(r.dir, '.versions', 'objects'), path.join(r.victim, '.versions', 'objects'));
      const before = await snapshot(path.join(r.victim, '.versions'));
      await r.edit(r.dir, 'ours later');
      await assert.rejects(r.versions.create('ideas', 'manual'), refused);
      const list = await r.versions.list('ideas').catch((error: unknown) => error);
      assert.ok(!(list instanceof Error) || refused(list), 'a list answers the history or the sentence, never a 500');
      assert.deepEqual(await snapshot(path.join(r.victim, '.versions')), before, "the other item's versions are byte for byte as they were");
      const [v1] = (await r.versions.list('victim')).versions.filter((entry) => entry.n === 1);
      assert.ok(v1);
      await r.versions.restore('victim', v1.id);
      assert.equal(await readFile(path.join(r.victim, r.file), 'utf8'), r.first);
    });

    test(`${kind}: objects linked to the item's own assets is refused and the folder left as it was`, async (t) => {
      const r = await rig(t, kind);
      await mkdir(path.join(r.dir, 'assets', 'ab'), { recursive: true });
      await writeFile(path.join(r.dir, 'assets', 'ab', 'ab'.padEnd(64, '1')), 'agent file');
      const before = await snapshot(path.join(r.dir, 'assets'));
      await relink(path.join(r.dir, '.versions', 'objects'), path.join(r.dir, 'assets'));
      await r.edit(r.dir, 'ours later');
      await assert.rejects(r.versions.create('ideas', 'manual'), refused);
      assert.deepEqual(await snapshot(path.join(r.dir, 'assets')), before);
    });

    test(`${kind}: a linked bucket is never written into, read from or emptied`, async (t) => {
      const r = await rig(t, kind);
      // The bucket the next snapshot writes to, linked outside the root.
      await r.edit(r.dir, 'ours later');
      const hash = trackedHashOf(r.file, await readFile(path.join(r.dir, r.file)));
      const bucket = path.join(r.dir, '.versions', 'objects', hash.slice(0, 2));
      await rm(bucket, { recursive: true, force: true });
      await mkdir(path.join(r.outside, 'bucket'), { recursive: true });
      await writeFile(path.join(r.outside, 'bucket', hash.slice(0, 2).padEnd(64, 'f')), 'theirs');
      await symlink(path.join(r.outside, 'bucket'), bucket, 'dir');
      const before = await snapshot(r.outside);
      await assert.rejects(r.versions.create('ideas', 'manual'), refused);
      assert.deepEqual(await snapshot(r.outside), before);
      // A stored object read through a linked bucket: the restore refuses instead of reading it.
      const v1 = (await r.versions.list('ideas')).versions[0];
      assert.ok(v1);
      const firstHash = trackedHashOf(r.file, Buffer.from(r.first));
      const firstBucket = path.join(r.dir, '.versions', 'objects', firstHash.slice(0, 2));
      if (firstHash.slice(0, 2) !== hash.slice(0, 2)) {
        await rm(firstBucket, { recursive: true, force: true });
        await mkdir(path.join(r.outside, 'first'), { recursive: true });
        await writeFile(path.join(r.outside, 'first', firstHash), 'not the stored file');
        await symlink(path.join(r.outside, 'first'), firstBucket, 'dir');
      }
      await assert.rejects(r.versions.restore('ideas', v1.id), refused);
      assert.notEqual(await readFile(path.join(r.dir, r.file), 'utf8'), 'not the stored file');
    });

    for (const level of ['objects', 'a bucket'] as const) {
      test(`${kind}: a restore that takes no restore point never reads a stored file through linked ${level}`, async (t) => {
        const r = await rig(t, kind);
        // A second version of the current files: restoring v1 now needs no restore point, so nothing but the
        // restore's own read stands between the link and the stored file.
        await r.edit(r.dir, 'ours later');
        assert.ok(await r.versions.create('ideas', 'manual'));
        const later = await readFile(path.join(r.dir, r.file), 'utf8');
        const objects = path.join(r.dir, '.versions', 'objects');
        const moved = path.join(r.outside, 'store');
        await cp(objects, moved, { recursive: true });
        if (level === 'objects') await relink(objects, moved);
        else for (const name of await readdir(objects)) await relink(path.join(objects, name), path.join(moved, name));
        const before = await snapshot(moved);
        const [v1] = (await r.versions.list('ideas')).versions;
        assert.ok(v1);
        await assert.rejects(r.versions.restore('ideas', v1.id), refused);
        assert.equal(await readFile(path.join(r.dir, r.file), 'utf8'), later, 'no file comes back through the link');
        assert.deepEqual(await snapshot(moved), before);
      });
    }

    test(`${kind}: index.json linked to another item's is never read or replaced`, async (t) => {
      const r = await rig(t, kind);
      const index = path.join(r.dir, '.versions', 'index.json');
      await rm(index);
      await symlink(path.join(r.victim, '.versions', 'index.json'), index, 'file');
      const before = await snapshot(path.join(r.victim, '.versions'));
      await assert.rejects(r.versions.list('ideas'), refused);
      await r.edit(r.dir, 'ours later');
      await assert.rejects(r.versions.create('ideas', 'manual'), refused);
      assert.deepEqual(await snapshot(path.join(r.victim, '.versions')), before);
    });

    test(`${kind}: a stored file that is a link is never read on restore or saved over`, async (t) => {
      const r = await rig(t, kind);
      const hash = trackedHashOf(r.file, Buffer.from(r.first));
      const object = path.join(r.dir, '.versions', 'objects', hash.slice(0, 2), hash);
      await rm(object);
      await writeFile(path.join(r.outside, 'their.txt'), 'not the stored file');
      await symlink(path.join(r.outside, 'their.txt'), object, 'file');
      await r.edit(r.dir, 'ours later');
      const listed = (await r.versions.list('ideas')).versions;
      const [v1] = listed;
      assert.ok(v1);
      await assert.rejects(r.versions.restore('ideas', v1.id), refused);
      assert.notEqual(await readFile(path.join(r.dir, r.file), 'utf8'), 'not the stored file');
      assert.equal((await r.versions.list('ideas')).versions.length, listed.length, 'refused before a restore point is taken');
      // A save that needs that stored file again refuses rather than replace the link.
      await writeFile(path.join(r.dir, r.file), r.first);
      await assert.rejects(r.versions.create('ideas', 'manual'), refused);
      assert.equal(await readFile(path.join(r.outside, 'their.txt'), 'utf8'), 'not the stored file');
    });

    test(`${kind}: the clean-up after a save never empties a linked bucket it did not write to`, async (t) => {
      const r = await rig(t, kind);
      await r.edit(r.dir, 'ours later');
      const used = new Set([trackedHashOf(r.file, await readFile(path.join(r.dir, r.file))).slice(0, 2)]);
      for (const name of await readdir(path.join(r.dir, '.versions', 'objects'))) used.add(name);
      const free = [...Array(256).keys()].map((n) => n.toString(16).padStart(2, '0')).find((name) => !used.has(name)) ?? '';
      await mkdir(path.join(r.outside, 'bucket'), { recursive: true });
      await writeFile(path.join(r.outside, 'bucket', free.padEnd(64, 'e')), 'theirs');
      await symlink(path.join(r.outside, 'bucket'), path.join(r.dir, '.versions', 'objects', free), 'dir');
      const before = await snapshot(r.outside);
      assert.ok(await r.versions.create('ideas', 'manual'), 'the save itself goes ahead');
      assert.deepEqual(await snapshot(r.outside), before, 'nothing in the linked bucket is deleted');
    });

    test(`${kind}: a history rebuilt from the stored files never counts a linked bucket's files`, async (t) => {
      const r = await rig(t, kind);
      await rm(path.join(r.dir, '.versions'), { recursive: true });
      await mkdir(path.join(r.dir, '.versions', 'objects'), { recursive: true });
      await mkdir(path.join(r.outside, 'bucket'), { recursive: true });
      await writeFile(path.join(r.outside, 'bucket', 'cd'.padEnd(64, 'e')), 'theirs');
      await symlink(path.join(r.outside, 'bucket'), path.join(r.dir, '.versions', 'objects', 'cd'), 'dir');
      const list = await r.versions.list('ideas');
      assert.equal(list.history, undefined, 'no stored file of this design is there, so this is a new history, not a reset');
    });
  }

  test('a .versions link that loops answers the sentence, not a 500', async (t) => {
    const tmp = await useTmpRoot(t);
    const ctx = createFakeContext({ root: tmp.root });
    t.after(() => ctx.dispose());
    const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 60_000 });
    const dir = await tmp.writeDesign('art', pageDesign());
    await symlink(path.join(dir, '.versions'), path.join(dir, '.versions'), 'dir');
    await assert.rejects(versions.list('art'), refused);
    await assert.rejects(versions.create('art', 'manual'), refused);
  });
});
