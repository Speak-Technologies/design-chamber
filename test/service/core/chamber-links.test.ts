// A page's or canvas's `.chamber` that the agent replaced with a link (to a folder outside the designs root, or to
// another design's `.chamber`) is never read or written through: the design reads as having no state.json, every
// route that writes its state answers a plain sentence and leaves the link's target byte for byte as it was, and
// a normal design (with or without `.chamber`) is unchanged.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cp, lstat, mkdir, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test, type TestContext } from 'node:test';

import type { CommentResponse, CreateDesignResponse, DesignDetailResponse } from '../../../src/shared/api.ts';
import { readChamberText } from '../../../src/service/paths.ts';
import { PAGE_STATE_LINK_SENTENCE } from '../../../src/service/page-state.ts';
import { isImportedFolder } from '../../../src/service/watch.ts';
import { useServedCore, type ServedCore } from './harness.ts';

const POSIX_ONLY = process.platform === 'win32' ? { skip: 'symlinks need privileges on Windows' } : {};
const REFUSED = "This design's .chamber is not a normal folder, so Design Chamber can't save its changes. Ask the agent to remove it.";
const anchor = { selector: 'main > h1', text: 'Ship faster', html: '<h1 class="hero">', rect: { x: 120, y: 340, w: 600, h: 64 }, point: { x: 0.12, y: 0.5 } };

const mkdirp = async (...parts: string[]): Promise<string> => {
  const dir = path.join(...parts);
  await mkdir(dir, { recursive: true });
  return dir;
};

const json = async <T>(response: Response): Promise<T> => (await response.json()) as T;

/** Every file under a folder with its bytes: what a refused write must leave exactly as it was. */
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

const comment = (core: ServedCore, slug: string, body = 'Fix this heading'): Promise<Response> =>
  core.request(`/designs/${slug}/comments`, { method: 'POST', body: { screen: null, viewport: 'laptop', anchor, body } });

type Rig = { core: ServedCore; victim: CreateDesignResponse; outside: string; linked: (kind: 'page' | 'canvas', to: 'outside' | 'design') => Promise<CreateDesignResponse> };

/** A victim design with a comment in its state.json, a folder outside the root holding a copy, and a way to make a linked design. */
const rig = async (t: TestContext): Promise<Rig> => {
  const core = await useServedCore(t);
  const victim = await json<CreateDesignResponse>(await core.request('/designs', { method: 'POST', body: { kind: 'canvas', title: 'Victim' } }));
  assert.equal((await comment(core, victim.slug, 'The victim comment')).status, 200);
  const outside = core.tmp.at('outside-chamber');
  await cp(path.join(victim.path, '.chamber'), outside, { recursive: true });
  return {
    core,
    victim,
    outside,
    linked: async (kind, to) => {
      const made = await json<CreateDesignResponse>(await core.request('/designs', { method: 'POST', body: { kind, title: `Linked ${kind} ${to}` } }));
      await rm(path.join(made.path, '.chamber'), { recursive: true });
      await symlink(to === 'outside' ? outside : path.join(victim.path, '.chamber'), path.join(made.path, '.chamber'), 'dir');
      return made;
    },
  };
};

describe('a linked .chamber on a page or canvas', POSIX_ONLY, () => {
  for (const kind of ['page', 'canvas'] as const) {
    for (const to of ['outside', 'design'] as const) {
      test(`${kind}, linked to ${to === 'outside' ? 'a folder outside the root' : 'another design'}: nothing read or written through it`, async (t) => {
        const { core, victim, outside, linked } = await rig(t);
        const made = await linked(kind, to);
        const before = { victim: await snapshot(victim.path), outside: await snapshot(outside) };

        // Read: the other state.json (its comment, its kind) is never taken for this design's.
        const detail = await json<DesignDetailResponse>(await core.request(`/designs/${made.slug}`));
        assert.equal(detail.design.comments.length, 0, 'no comment read through the link');
        assert.equal(detail.design.kind, kind);
        assert.equal(detail.design.title, `Linked ${kind} ${to}`);

        // Writes: a comment, a rename, a link to a chat and the watcher's merge.
        const posted = await comment(core, made.slug);
        assert.equal(posted.status, 422);
        assert.deepEqual(await posted.json(), { error: 'invalid', message: REFUSED });
        const renamed = await core.request(`/designs/${made.slug}`, { method: 'PATCH', body: { title: 'New name' } });
        assert.equal(renamed.status, 422);
        assert.equal((await json<{ message: string }>(renamed)).message, REFUSED);
        const chat = await core.request(`/designs/${made.slug}`, { method: 'PATCH', body: { sessionId: 'ses_linked' } });
        assert.equal(chat.status, 422);
        await core.store.reconcile(made.slug);
        await assert.rejects(core.store.updateSystemState(made.slug, (state) => ({ ...state, systemChoiceProblem: { value: 'x', reason: 'unknown' } })), { message: REFUSED });

        assert.deepEqual(await snapshot(victim.path), before.victim, 'the other design is byte for byte as it was');
        assert.deepEqual(await snapshot(outside), before.outside, 'the folder outside the root is byte for byte as it was');
        assert.ok((await lstat(path.join(made.path, '.chamber'))).isSymbolicLink(), 'the link itself is left in place');
      });
    }
  }

  test('a state.json that is a link inside a real .chamber is neither read nor replaced', async (t) => {
    const { core, victim, outside } = await rig(t);
    const made = await json<CreateDesignResponse>(await core.request('/designs', { method: 'POST', body: { kind: 'page', title: 'Leaf link' } }));
    const stateFile = path.join(made.path, '.chamber', 'state.json');
    await rm(stateFile);
    await symlink(path.join(victim.path, '.chamber', 'state.json'), stateFile, 'file');
    const before = { victim: await snapshot(victim.path), outside: await snapshot(outside) };
    const detail = await json<DesignDetailResponse>(await core.request(`/designs/${made.slug}`));
    assert.equal(detail.design.comments.length, 0);
    assert.equal(detail.design.kind, 'page');
    assert.equal((await comment(core, made.slug)).status, 422);
    assert.ok((await lstat(stateFile)).isSymbolicLink(), 'the link is not replaced by a file');
    assert.deepEqual(await snapshot(victim.path), before.victim);
  });
});

describe('the watcher and a linked .chamber', POSIX_ONLY, () => {
  test("another design's state.json read through a link never makes this folder an import", async (t) => {
    const core = await useServedCore(t);
    const imported = { version: 1, kind: 'page', importedFrom: { path: 'site/index.html', sha256: 'a'.repeat(64), at: '2026-11-01T10:00:00.000Z' } };
    const victim = core.tmp.at('designs/victim');
    await writeFile(path.join(await mkdirp(victim, '.chamber'), 'state.json'), JSON.stringify(imported));
    assert.equal(await isImportedFolder(victim), true, 'the victim itself is an import');
    const linked = core.tmp.at('designs/linked');
    await mkdirp(linked);
    await symlink(path.join(victim, '.chamber'), path.join(linked, '.chamber'), 'dir');
    assert.equal(await isImportedFolder(linked), false);
  });
});

describe('a .chamber that is not a folder, and normal designs', () => {
  test('a .chamber file is refused with the sentence and left as it is', async (t) => {
    const core = await useServedCore(t);
    const made = await json<CreateDesignResponse>(await core.request('/designs', { method: 'POST', body: { kind: 'canvas', title: 'Chamber file' } }));
    await rm(path.join(made.path, '.chamber'), { recursive: true });
    await writeFile(path.join(made.path, '.chamber'), 'agent text\n');
    const posted = await comment(core, made.slug);
    assert.equal(posted.status, 422);
    assert.equal((await json<{ message: string }>(posted)).message, REFUSED);
    assert.equal(readFileSync(path.join(made.path, '.chamber'), 'utf8'), 'agent text\n');
  });

  test('a design without .chamber gets one on its first comment; a normal design keeps working', async (t) => {
    const core = await useServedCore(t);
    const made = await json<CreateDesignResponse>(await core.request('/designs', { method: 'POST', body: { kind: 'page', title: 'Plain' } }));
    assert.equal((await comment(core, made.slug, 'one')).status, 200);
    await rm(path.join(made.path, '.chamber'), { recursive: true });
    const posted = await comment(core, made.slug, 'two');
    assert.equal(posted.status, 200);
    const { comment: second } = await json<CommentResponse>(posted);
    assert.equal(second.body, 'two');
    assert.ok((await lstat(path.join(made.path, '.chamber'))).isDirectory());
    const state = JSON.parse(readFileSync(path.join(made.path, '.chamber', 'state.json'), 'utf8')) as { comments: { body: string }[] };
    assert.deepEqual(state.comments.map((entry) => entry.body), ['one', 'two'], 'the comments from the design.json mirror are adopted, then the new one added');
    const detail = await json<DesignDetailResponse>(await core.request(`/designs/${made.slug}`));
    assert.equal(detail.design.comments.length, 2);
  });
});

describe('links that loop or dangle, and readChamberText', POSIX_ONLY, () => {
  test('a state.json link that loops answers the sentence for a comment, a rename and a chat link, never a 500', async (t) => {
    const core = await useServedCore(t);
    const made = await json<CreateDesignResponse>(await core.request('/designs', { method: 'POST', body: { kind: 'page', title: 'Looping state' } }));
    const stateFile = path.join(made.path, '.chamber', 'state.json');
    await rm(stateFile);
    await symlink(stateFile, stateFile, 'file');
    for (const response of [
      await comment(core, made.slug),
      await core.request(`/designs/${made.slug}`, { method: 'PATCH', body: { title: 'New name' } }),
      await core.request(`/designs/${made.slug}`, { method: 'PATCH', body: { sessionId: 'ses_loop' } }),
    ]) {
      assert.equal(response.status, 422);
      assert.equal((await json<{ message: string }>(response)).message, REFUSED);
    }
  });

  test('clearing saved page data through a .chamber that loops answers the plain sentence, without a path', async (t) => {
    const core = await useServedCore(t);
    const made = await json<CreateDesignResponse>(await core.request('/designs', { method: 'POST', body: { kind: 'page', title: 'Looping chamber' } }));
    await rm(path.join(made.path, '.chamber'), { recursive: true });
    await symlink(path.join(made.path, '.chamber'), path.join(made.path, '.chamber'), 'dir');
    const cleared = await core.request(`/designs/${made.slug}/page-state`, { method: 'DELETE' });
    assert.equal(cleared.status, 422);
    const { message } = await json<{ message: string }>(cleared);
    assert.equal(message, PAGE_STATE_LINK_SENTENCE);
  });

  test('readChamberText reads one name in .chamber and nothing else', async (t) => {
    const core = await useServedCore(t);
    const dir = await mkdirp(core.tmp.at('designs/plain'), '.chamber');
    await writeFile(path.join(dir, 'state.json'), '{}');
    await writeFile(core.tmp.at('designs/plain/secret.txt'), 'secret');
    await mkdirp(dir, 'sub');
    await writeFile(path.join(dir, 'sub', 'x.json'), 'nested');
    const design = core.tmp.at('designs/plain');
    assert.equal(await readChamberText(design, 'state.json'), '{}');
    for (const name of ['../secret.txt', 'sub/x.json', 'sub\\x.json', '..', '.', '']) assert.equal(await readChamberText(design, name), null, name);
    assert.equal(await readChamberText(design, 'state.json', 1), null, 'over the cap');
  });
});
