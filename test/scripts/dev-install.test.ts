// The pure parts of scripts/dev-install.mjs, on throwaway git repos. No network, no push, no build.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { GUEST_ACTIONS_MAX, GUEST_BLOCKS_MAX, GUEST_COMMANDS_MAX } from '@openchamber/sdk';
import { PACKAGE_VERSION_PATTERN } from '@openchamber/sdk/schemas';

import { INCLUDE } from '../../scripts/install-tree.mjs';
import {
  buildNotes,
  checkTree,
  conflictMessage,
  DevInstallError,
  devVersion,
  git,
  homeFolderLeaks,
  installLink,
  MANIFEST_LIMITS,
  manifestCounts,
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
  git(repo, ['config', 'core.autocrlf', 'false']); // a Windows runner would write CRLF into the files below
  commitFile(repo, 'a.txt', 'one\n', 'first');
  return repo;
};

test('parseArgs reads the source, repeated merges and the flags', () => {
  assert.deepEqual(parseArgs(['--source', 'origin/feat/x']), { source: 'origin/feat/x', merges: [], push: true, note: '', branch: 'dev-install', label: 'dev', headline: '' });
  assert.deepEqual(parseArgs(['--source=a', '--merge', 'b', '--merge=c', '--no-push', '--note', 'CI green']), {
    source: 'a',
    merges: ['b', 'c'],
    push: false,
    note: 'CI green',
    branch: 'dev-install',
    label: 'dev',
    headline: '',
  });
});

test('parseArgs refuses a missing source, a missing value and an unknown option, with the usage line', () => {
  assert.throws(() => parseArgs([]), (error: unknown) => error instanceof DevInstallError && /--source is required/.test(error.message) && /Usage: node scripts\/dev-install\.mjs/.test(error.message));
  assert.throws(() => parseArgs(['--source']), /--source needs a value/);
  assert.throws(() => parseArgs(['--source', 'a', '--merge', '--no-push']), /--merge needs a value/);
  assert.throws(() => parseArgs(['--source', 'a', '--force']), /Unknown option --force/);
  // --ci is gone: every build now runs a fresh npm ci in its temp worktree.
  assert.throws(() => parseArgs(['--source', 'a', '--ci']), /Unknown option --ci/);
});

test('--branch takes only dev- branches, --label only a version word, and probes get their own version', () => {
  const probe = parseArgs(['--source', 'a', '--branch', 'dev-probe-a', '--label', 'probe.a', '--headline', 'Probe A: look here']);
  assert.deepEqual([probe.branch, probe.label, probe.headline], ['dev-probe-a', 'probe.a', 'Probe A: look here']);
  for (const bad of ['master', 'release', 'main', 'dev-', 'dev-a b', 'feat/dev-x', '../dev-x']) {
    assert.throws(() => parseArgs(['--source', 'a', '--branch', bad]), /--branch must start with "dev-"/, bad);
  }
  assert.throws(() => parseArgs(['--source', 'a', '--label', 'a b']), /--label must be/);
  assert.equal(devVersion('0.10.1', 1, 'probe.a'), '0.11.0-probe.a.1');
  assert.equal(devVersion('0.10.1', 1, 'probe.b'), '0.11.0-probe.b.1');
  assert.match(devVersion('0.10.1', 1, 'probe.a'), PACKAGE_VERSION_PATTERN);
  assert.ok(buildNotes({ number: 1, version: 'v', source: 's', sourceSha: 'x', merged: [], builtAt: 't', nodeVersion: 'n', note: '', log: '', headline: 'Probe A: look here' }).startsWith('Probe A: look here\n'));
});

test('devVersion is the next minor of master plus -dev.N, and drops an old suffix', () => {
  assert.equal(devVersion('0.10.1', 1), '0.11.0-dev.1');
  assert.equal(devVersion('0.10.0', 12), '0.11.0-dev.12');
  assert.equal(devVersion('1.9.4-dev.2', 5), '1.10.0-dev.5');
  assert.throws(() => devVersion('latest', 1), DevInstallError);
  assert.throws(() => devVersion('0.10.1', 0), DevInstallError);
});

test('a dev version is accepted by the SDK, sorts above the installed release and below the next one', () => {
  assert.match(devVersion('0.10.1', 3), PACKAGE_VERSION_PATTERN);
  // The comparison OpenChamber's update check makes (guests/updates.js compareSemver): core first, then a prerelease sorts below its release.
  const core = (version: string): number[] => version.split('-')[0]?.split('.').map(Number) ?? [];
  const above = (a: string, b: string): boolean => {
    const [x, y] = [core(a), core(b)];
    for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return (x[i] ?? 0) > (y[i] ?? 0);
    return !a.includes('-') && b.includes('-');
  };
  assert.ok(above(devVersion('0.10.1', 1), '0.10.1'), 'the installed 0.10.1 sees a dev build as newer');
  assert.ok(above('0.11.0', devVersion('0.10.1', 9)), 'the 0.11.0 release sorts above every dev build of it');
  assert.ok(!above(devVersion('0.10.1', 1), '0.11.0'));
});

test('the install link is the openchamber:// install URL with the branch encoded', () => {
  assert.equal(installLink(), 'openchamber://extensions/install?url=https%3A%2F%2Fgithub.com%2FSpeak-Technologies%2Fdesign-chamber%23dev-install');
});

test('the manifest limits equal the SDK\'s, and a list over its limit is refused with a plain reason', () => {
  assert.deepEqual(MANIFEST_LIMITS, { commands: GUEST_COMMANDS_MAX, blocks: GUEST_BLOCKS_MAX, actions: GUEST_ACTIONS_MAX });
  const list = (count: number): object[] => Array.from({ length: count }, () => ({}));
  const ok = manifestCounts({ openchamber: { contributes: { commands: list(5), blocks: list(3), actions: list(2) } } });
  assert.deepEqual(ok, { counts: { commands: 5, blocks: 3, actions: 2 }, problems: [] });
  assert.deepEqual(manifestCounts({}).counts, { commands: 0, blocks: 0, actions: 0 });
  const over = manifestCounts({ openchamber: { contributes: { commands: list(9), blocks: list(5), actions: list(8) } } });
  assert.equal(over.problems.length, 2);
  assert.match(over.problems.join(';'), /9 commands but OpenChamber accepts at most 8/);
  assert.match(over.problems.join(';'), /5 blocks but OpenChamber accepts at most 4/);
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
  assert.equal(readFileSync(path.join(repo, 'b.txt'), 'utf8').replace(/\r\n/g, '\n'), 'b\n');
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
  assert.equal(readFileSync(path.join(repo, 'a.txt'), 'utf8').replace(/\r\n/g, '\n'), 'from main\n');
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

test('homeFolderLeaks matches a Windows or macOS home folder in native, other-slash and encoded forms', () => {
  const tree = tmp();
  const file = path.join(tree, 'bundle.js');
  for (const [home, text] of [
    ['C:\\Users\\Alex', '// C:/Users/alex/code/app.js'],
    ['C:\\Users\\Alex', '"C:\\\\Users\\\\alex\\\\code/app.js"'],
    ['C:\\Users\\Alex', 'C%3A%2FUsers%2FAlex%2Fcode%2Fapp.js'],
    ['/Users/Alex', '// /users/alex/code/app.js'],
    ['/home/Alex', 'x %2Fhome%2Falex%2Fcode%2Fapp.js y'],
  ] as const) {
    writeFileSync(file, text);
    assert.deepEqual(homeFolderLeaks(tree, home), ['bundle.js'], `${home}: ${text}`);
  }
  writeFileSync(file, '// node_modules/foo/index.js');
  assert.deepEqual(homeFolderLeaks(tree, 'C:\\Users\\Alex'), []);
});

test('checkTree refuses a tree that contains this machine\'s home folder, in plain or encoded form', () => {
  const tree = tmp();
  for (const item of INCLUDE) {
    if (item === 'dist') continue;
    writeFileSync(path.join(tree, item), '');
  }
  for (const file of REQUIRED_FILES) {
    mkdirSync(path.join(tree, path.dirname(file)), { recursive: true });
    writeFileSync(path.join(tree, file), '');
  }
  writeFileSync(path.join(tree, NOTES_FILE), '');
  assert.deepEqual(checkTree(tree), []);
  const bundle = path.join(tree, 'dist', 'panel', 'main.js');
  writeFileSync(bundle, `// ${homedir()}/code/app.js\n`);
  assert.deepEqual(checkTree(tree), ["dist/panel/main.js contains the builder's home folder, which must not be published"]);
  writeFileSync(bundle, `x ${encodeURIComponent(homedir())} y\n`);
  assert.deepEqual(checkTree(tree), ["dist/panel/main.js contains the builder's home folder, which must not be published"]);
  writeFileSync(bundle, '');
  assert.deepEqual(checkTree(tree), []);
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
