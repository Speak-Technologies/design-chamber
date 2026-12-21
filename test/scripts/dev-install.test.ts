// The pure parts of scripts/dev-install.mjs, on throwaway git repos. No network, no push, no build.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { INCLUDE } from '../../scripts/install-tree.mjs';
import {
  buildNotes,
  checkTree,
  conflictMessage,
  DevInstallError,
  devVersion,
  git,
  mergeRefs,
  NOTES_FILE,
  nextBuildNumber,
  parseArgs,
  REQUIRED_FILES,
} from '../../scripts/dev-install.mjs';

// `git merge` and `git commit` need an identity; set one for the child processes of this file only.
process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = 'Test';
process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = 'test@example.invalid';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const scratch: string[] = [];
const tmp = (): string => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'dc-devinstall-test-')));
  scratch.push(dir);
  return dir;
};
after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

const commitFile = (repo: string, file: string, content: string, message: string): string => {
  writeFileSync(path.join(repo, file), content);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', message]);
  return git(repo, ['rev-parse', 'HEAD']).stdout;
};

const newRepo = (): string => {
  const repo = tmp();
  git(repo, ['init', '-q', '-b', 'main']);
  commitFile(repo, 'a.txt', 'one\n', 'first');
  return repo;
};

test('parseArgs reads the source, repeated merges and the flags', () => {
  assert.deepEqual(parseArgs(['--source', 'origin/feat/x']), { source: 'origin/feat/x', merges: [], push: true, ci: false, note: '' });
  assert.deepEqual(parseArgs(['--source=a', '--merge', 'b', '--merge=c', '--no-push', '--ci', '--note', 'CI green']), {
    source: 'a',
    merges: ['b', 'c'],
    push: false,
    ci: true,
    note: 'CI green',
  });
});

test('parseArgs refuses a missing source, a missing value and an unknown option, with the usage line', () => {
  assert.throws(() => parseArgs([]), (error: unknown) => error instanceof DevInstallError && /--source is required/.test(error.message) && /Usage: node scripts\/dev-install\.mjs/.test(error.message));
  assert.throws(() => parseArgs(['--source']), /--source needs a value/);
  assert.throws(() => parseArgs(['--source', 'a', '--merge', '--no-push']), /--merge needs a value/);
  assert.throws(() => parseArgs(['--source', 'a', '--force']), /Unknown option --force/);
});

test('devVersion is the base version plus -dev.N, and drops an old suffix', () => {
  assert.equal(devVersion('0.10.0', 1), '0.10.0-dev.1');
  assert.equal(devVersion('0.10.1', 12), '0.10.1-dev.12');
  assert.equal(devVersion('0.11.0-dev.4', 5), '0.11.0-dev.5');
  assert.throws(() => devVersion('latest', 1), DevInstallError);
  assert.throws(() => devVersion('0.10.0', 0), DevInstallError);
});

test('a dev version is valid semver that sorts below its release and above the dev build before it', () => {
  // The same pattern OpenChamber's update check uses (guests/updates.js): prerelease allowed.
  const semver = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
  assert.match(devVersion('0.10.0', 3), semver);
  const identifiers = (version: string): number => Number(/-dev\.(\d+)$/.exec(version)?.[1]);
  assert.ok(identifiers(devVersion('0.10.0', 10)) > identifiers(devVersion('0.10.0', 9)), 'numeric prerelease identifiers compare as numbers');
});

test('the install tree list is one list: release.yml copies it, pack.mjs and dev-install.mjs import it', () => {
  const release = readFileSync(path.join(repoRoot, '.github', 'workflows', 'release.yml'), 'utf8');
  assert.deepEqual(/for item in ([^;]+);/.exec(release)?.[1]?.trim().split(/\s+/), [...INCLUDE]);
  for (const script of ['pack.mjs', 'dev-install.mjs']) {
    const text = readFileSync(path.join(repoRoot, 'scripts', script), 'utf8');
    assert.match(text, /import \{ INCLUDE \} from '\.\/install-tree\.mjs';/, `${script} imports the list`);
    assert.doesNotMatch(text, /const INCLUDE\b/, `${script} keeps no list of its own`);
  }
});

test('nextBuildNumber is 1 without the branch and the commit count plus one with it', () => {
  const repo = newRepo();
  assert.equal(nextBuildNumber(repo), 1);
  const ref = 'refs/remotes/origin/dev-install';
  git(repo, ['update-ref', ref, 'HEAD']);
  assert.equal(nextBuildNumber(repo), 2);
  commitFile(repo, 'a.txt', 'two\n', 'second');
  commitFile(repo, 'a.txt', 'three\n', 'third');
  git(repo, ['update-ref', ref, 'HEAD']);
  assert.equal(nextBuildNumber(repo), 4);
  assert.equal(nextBuildNumber(repo, 'refs/remotes/origin/nope'), 1);
});

test('mergeRefs merges clean refs and reports their commits', () => {
  const repo = newRepo();
  git(repo, ['checkout', '-q', '-b', 'extra']);
  const extra = commitFile(repo, 'b.txt', 'b\n', 'extra');
  git(repo, ['checkout', '-q', 'main']);
  const merged = mergeRefs(repo, ['extra']);
  assert.deepEqual(merged, [{ ref: 'extra', sha: extra }]);
  assert.equal(readFileSync(path.join(repo, 'b.txt'), 'utf8'), 'b\n');
});

test('mergeRefs stops on a conflict with a plain message naming the ref and the file, and leaves the checkout clean', () => {
  const repo = newRepo();
  git(repo, ['checkout', '-q', '-b', 'fix']);
  commitFile(repo, 'a.txt', 'from the fix\n', 'fix');
  git(repo, ['checkout', '-q', 'main']);
  commitFile(repo, 'a.txt', 'from main\n', 'main change');
  assert.throws(
    () => mergeRefs(repo, ['fix']),
    (error: unknown) => {
      assert.ok(error instanceof DevInstallError);
      assert.match(error.message, /Could not merge fix/);
      assert.match(error.message, /a\.txt/);
      assert.match(error.message, /Nothing was built or published/);
      return true;
    },
  );
  assert.equal(git(repo, ['status', '--porcelain']).stdout, '', 'the merge was aborted');
  assert.equal(readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'from main\n');
});

test('mergeRefs answers a ref that does not exist with a plain message', () => {
  const repo = newRepo();
  assert.throws(() => mergeRefs(repo, ['origin/not-there']), /does not exist here/);
});

test('checkTree accepts exactly the install list plus DEV-BUILD.md with the bundles, and names what is wrong', () => {
  const tree = tmp();
  for (const item of INCLUDE) {
    if (item === 'dist') continue;
    writeFileSync(path.join(tree, item), '');
  }
  for (const file of REQUIRED_FILES) {
    mkdirSync(path.join(tree, path.dirname(file)), { recursive: true });
    writeFileSync(path.join(tree, file), '');
  }
  assert.match(checkTree(tree).join(';'), /should hold \[.*DEV-BUILD\.md/, 'the notes file is missing');
  writeFileSync(path.join(tree, NOTES_FILE), '');
  assert.deepEqual(checkTree(tree), []);
  writeFileSync(path.join(tree, 'extra.txt'), '');
  assert.match(checkTree(tree).join(';'), /extra\.txt/);
  rmSync(path.join(tree, 'extra.txt'));
  rmSync(path.join(tree, 'dist', 'cli'), { recursive: true });
  assert.deepEqual(checkTree(tree), ['dist/cli/dc.mjs is missing']);
});

test('DEV-BUILD.md and the conflict message are plain words: the refs, the shas, the CI note, no em dash', () => {
  const notes = buildNotes({
    number: 2,
    version: '0.10.0-dev.2',
    source: 'origin/feat/p4-4-data',
    sourceSha: 'abc123',
    merged: [{ ref: 'origin/fix/x', sha: 'def456' }],
    builtAt: '2026-12-21T10:00:00.000Z',
    nodeVersion: 'v22.20.0',
    note: 'CI still running',
    log: 'abc123 a commit',
  });
  for (const part of ['Dev build 2', '0.10.0-dev.2', 'origin/feat/p4-4-data at abc123', 'origin/fix/x at def456', 'v22.20.0', 'CI still running', 'abc123 a commit', '#release', 'testing only']) {
    assert.ok(notes.includes(part), `DEV-BUILD.md has "${part}"`);
  }
  assert.match(buildNotes({ number: 1, version: 'v', source: 's', sourceSha: 'x', merged: [], builtAt: 't', nodeVersion: 'n', note: '', log: '' }), /Merged on top: nothing/);
  assert.doesNotMatch(notes + conflictMessage('r', ['f']), /—/);
});
