// A whiteboard's `.chamber/artifact-state.json` is never read or written through a `.chamber` the agent replaced with a
// link (to another item's `.chamber`, or to a folder outside the designs root): the write is refused with a sentence and
// the link's target is left byte for byte as it was; the read is "no state".

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, readdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';

import { readArtifactState, writeArtifactState } from '../../../src/service/artifacts/store.ts';
import type { ArtifactState } from '../../../src/shared/artifact-types.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const POSIX_ONLY = process.platform === 'win32' ? { skip: 'symlinks need privileges on Windows' } : {};
const STATE: ArtifactState = { version: 1, type: 'whiteboard', created: '2026-12-01T10:00:00.000Z', brief: '', sessionId: null, projectDirectory: null, comments: [] };

const snapshot = async (dir: string): Promise<Record<string, string>> => {
  const out: Record<string, string> = {};
  for (const entry of await readdir(dir, { withFileTypes: true })) out[entry.name] = entry.isDirectory() ? '/' : readFileSync(path.join(dir, entry.name)).toString('base64');
  return out;
};

describe("a whiteboard's state and a linked .chamber", POSIX_ONLY, () => {
  for (const to of ['another item', 'outside the root'] as const) {
    test(`link to ${to}: the write is refused, the target unchanged, the read empty`, async (t) => {
      const tmp = await useTmpRoot(t);
      const board = await tmp.writeDesign('designs/board', { 'artifact.json': '{}\n' });
      const victim = to === 'another item' ? path.join(await tmp.writeDesign('designs/other', { 'artifact.json': '{}\n' }), '.chamber') : tmp.at('outside/.chamber');
      await mkdir(victim, { recursive: true });
      await writeFile(path.join(victim, 'artifact-state.json'), `${JSON.stringify({ ...STATE, brief: 'theirs' })}\n`);
      await symlink(victim, path.join(board, '.chamber'), 'dir');
      const before = await snapshot(victim);
      await assert.rejects(writeArtifactState(board, STATE), { code: 'invalid' });
      assert.equal(await readArtifactState(board), null);
      assert.deepEqual(await snapshot(victim), before);
    });
  }
});
