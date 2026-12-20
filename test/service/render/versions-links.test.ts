// Versions never go through a link the agent planted: a `.versions` link that stays inside the design (to its own
// assets, say) is refused like one that leaves it, and a linked `.chamber` is never read for the restore's
// "is there a state.json" question (another design's state.json must not decide how design.json is restored).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';

import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { ApiError } from '../../../src/service/http.ts';
import { createDesignStore } from '../../../src/service/store.ts';
import { createVersionsService } from '../../../src/service/versions.ts';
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
