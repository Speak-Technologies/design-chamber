// `dc check` and `dc read` on an item that is not a page or canvas (documentation/specs/phase-4-library-and-canvas-technical.md
// §A.8): a type this build doesn't know exits 2 with its sentence, an unreadable artifact.json says so, `dc read`
// answers the type instead of "not a design", and nothing is written. Runs the CLI source on a scratch root.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { CONFLICT_ITEM_MESSAGE } from '../../src/service/artifacts/registry.ts';
import { useTmpRoot, type TmpRoot } from '../helpers/tmp-root.ts';

const CLI = path.resolve(import.meta.dirname, '..', '..', 'src', 'cli', 'dc.ts');

const dc = (tmp: TmpRoot, args: string[]): { code: number | null; out: string; err: string } => {
  const result = spawnSync(process.execPath, [CLI, '--root', tmp.root, ...args], { encoding: 'utf8', timeout: 60_000, cwd: tmp.root, env: { ...process.env, DC_SETTINGS_PATH: tmp.at('.no-settings.json') } });
  return { code: result.status, out: result.stdout, err: result.stderr };
};

const filesOf = async (dir: string): Promise<string[]> => (await readdir(dir, { recursive: true })).map(String).sort();

test('dc check on a later type exits 2 with its sentence and writes nothing', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-cli-items-');
  await tmp.writeDesign('later-map', { 'artifact.json': { schema: 'design-chamber/artifact@1', type: 'mindmap', title: 'Later map' } });
  await tmp.writeDesign('torn', { 'artifact.json': '{"type": ' });
  await tmp.writeDesign('odd-kind', { 'design.json': { version: 1, kind: 'whiteboard', title: 'Odd' }, 'index.html': '<!doctype html><title>x</title>' });
  const before = await filesOf(tmp.root);

  const later = dc(tmp, ['check', 'later-map']);
  assert.equal(later.code, 2);
  assert.equal(later.err.trim(), 'This Design Chamber doesn\'t know the type "mindmap". Use canvas or page.');
  const torn = dc(tmp, ['check', 'torn']);
  assert.equal(torn.code, 2);
  assert.match(torn.err, /can't read this item's artifact\.json/);
  const odd = dc(tmp, ['check', 'odd-kind']);
  assert.equal(odd.code, 2);
  assert.equal(odd.err.trim(), 'This Design Chamber doesn\'t know the type "whiteboard". Use canvas or page.');
  // A folder that is no item keeps today's refusal.
  await tmp.writeDesign('plain-folder', { 'notes.txt': 'hi' });
  assert.match(dc(tmp, ['check', 'plain-folder']).err, /^That is not a design in /);

  assert.deepEqual((await filesOf(tmp.root)).filter((rel) => !rel.startsWith('plain-folder')), before);
});

test('dc read on a later type answers its type, as text and as JSON', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-cli-items-');
  await tmp.writeDesign('later-map', { 'artifact.json': { schema: 'design-chamber/artifact@1', type: 'mindmap', title: 'Later map' } });
  const text = dc(tmp, ['read', 'later-map']);
  assert.equal(text.code, 0, text.err);
  assert.match(text.out, /^Later map \(later-map\)\n/);
  assert.match(text.out, /doesn't know the type "mindmap"/);
  const json = dc(tmp, ['read', '--json', 'later-map']);
  assert.equal(json.code, 0, json.err);
  const answer = JSON.parse(json.out) as { slug: string; type: string; known: boolean; reason: string };
  assert.deepEqual([answer.slug, answer.type, answer.known, answer.reason], ['later-map', 'mindmap', false, 'newer']);
  assert.equal(dc(tmp, ['read', 'nothing-here']).code, 2);
});

test('dc read on a design.json naming another kind says to fix the kind', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-cli-items-');
  await tmp.writeDesign('odd-kind', { 'design.json': { version: 1, kind: 'whiteboard', title: 'Odd' }, 'index.html': '<!doctype html><title>x</title>' });
  await tmp.writeDesign('odd-word', { 'design.json': { version: 1, kind: 'Not A Type', title: 'Odder' } });
  for (const slug of ['odd-kind', 'odd-word']) {
    const text = dc(tmp, ['read', slug]);
    assert.equal(text.code, 0, text.err);
    assert.ok(text.out.includes(CONFLICT_ITEM_MESSAGE), text.out);
    assert.doesNotMatch(text.out, /newer Design Chamber|artifact\.json/);
  }
});
