// Publish a DEV BUILD of Design Chamber to the `dev-install` branch, for the owner to install in
// OpenChamber and test before anything merges. Documentation: documentation/features/dev-builds.md.
//
//   node scripts/dev-install.mjs --source <git ref> [--merge <ref>]... [--no-push] [--note <text>]
//
// OpenChamber never builds an extension: it loads committed files, so people install from a git
// branch that holds the install tree (the same files as the `release` branch, see
// scripts/install-tree.mjs and .github/workflows/release.yml). This does the same for `dev-install`:
//   1. fetches origin and makes a clean, detached temp worktree of --source (never your working tree),
//      then merges each --merge ref into it;
//   2. installs node_modules fresh with `npm ci` and builds there (`npm run build`), so no bundle
//      comment carries the folder of the checkout this script runs from;
//   3. assembles the install tree, sets its version to <next minor of master's version>-dev.<N> (the
//      source branch is never touched), counts the commands, blocks and actions against the host's
//      limits and adds DEV-BUILD.md;
//   4. refuses the tree when it contains this machine's home folder or fails the SDK's package
//      checker;
//   5. adds ONE new commit on top of origin/dev-install and pushes it WITHOUT force (the branch has a
//      ruleset that refuses force pushes and deletes; this script never tries to get around it);
//   6. clones the branch fresh and checks it again; removes every temp worktree it made.
// --no-push stops after the commit and keeps that one worktree, printing its path.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { INCLUDE } from './install-tree.mjs';

export const BRANCH = 'dev-install';
export const REPO_URL = 'https://github.com/Speak-Technologies/design-chamber';
/** A branch a build may go to: dev-install, or a probe such as dev-probe-a. Never master, release or anything else. */
export const BRANCH_NAME = /^dev-[A-Za-z0-9._-]+$/;
/** The word between the version and the build number: `dev` gives 0.11.0-dev.3, `probe.a` gives 0.11.0-probe.a.1. */
export const LABEL = /^[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*$/;
export const NOTES_FILE = 'DEV-BUILD.md';
/** The bundles a working install tree must hold (the panel, the service OpenChamber runs, the `dc` command). */
export const REQUIRED_FILES = ['dist/panel/index.html', 'dist/panel/main.js', 'dist/service/main.js', 'dist/cli/dc.mjs'];

const OS_CRUFT = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** A problem with a plain sentence for the person running the script. No stack trace is shown for it. */
export class DevInstallError extends Error {}

export const USAGE = 'node scripts/dev-install.mjs --source <git ref> [--merge <ref>]... [--no-push] [--note <text>] [--branch dev-<name>] [--label <text>] [--headline <text>]';

export const parseArgs = (argv) => {
  const options = { source: '', merges: [], push: true, note: '', branch: BRANCH, label: 'dev', headline: '' };
  const takeValue = (flag, inline, index) => {
    if (inline !== undefined) return [inline, index];
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) throw new DevInstallError(`${flag} needs a value.\nUsage: ${USAGE}`);
    return [value, index + 1];
  };
  for (let index = 0; index < argv.length; index += 1) {
    const [flag, ...rest] = (argv[index] ?? '').split('=');
    const inline = rest.length > 0 ? rest.join('=') : undefined;
    if (flag === '--source') [options.source, index] = takeValue(flag, inline, index);
    else if (flag === '--merge') {
      let value;
      [value, index] = takeValue(flag, inline, index);
      options.merges.push(value);
    } else if (flag === '--note') [options.note, index] = takeValue(flag, inline, index);
    else if (flag === '--branch') [options.branch, index] = takeValue(flag, inline, index);
    else if (flag === '--label') [options.label, index] = takeValue(flag, inline, index);
    else if (flag === '--headline') [options.headline, index] = takeValue(flag, inline, index);
    else if (flag === '--no-push') options.push = false;
    else throw new DevInstallError(`Unknown option ${argv[index]}.\nUsage: ${USAGE}`);
  }
  if (!options.source) throw new DevInstallError(`--source is required: the branch or commit the dev build is made from.\nUsage: ${USAGE}`);
  if (!BRANCH_NAME.test(options.branch)) {
    throw new DevInstallError(`--branch must start with "dev-" and use only letters, digits, dots, dashes and underscores (got "${options.branch}"). Only dev-install and branches like dev-probe-a are used for builds; master and release are never touched.`);
  }
  if (!LABEL.test(options.label)) throw new DevInstallError(`--label must be letters, digits and dashes, in dot-separated parts (like "probe.a"), not "${options.label}".`);
  return options;
};

/**
 * The version of a dev build: the NEXT MINOR of master's version, then `-dev.<N>`.
 * Master at `0.10.1` and build 3 give `0.11.0-dev.3`. A semver prerelease sorts below its own release, so a
 * `0.10.1-dev.N` would sort below the installed 0.10.1 and the app would never offer it as an update; the next
 * minor sorts above 0.10.1 and below the final 0.11.0. An old suffix on the base is dropped first.
 */
export const devVersion = (masterVersion, number, label = 'dev') => {
  const parts = /^(\d+)\.(\d+)\.\d+/.exec(masterVersion);
  if (!parts) throw new DevInstallError(`package.json version "${masterVersion}" is not a version like 1.2.3, so a dev version cannot be made from it.`);
  if (!Number.isInteger(number) || number < 1) throw new DevInstallError(`The build number must be 1 or more, not ${number}.`);
  return `${parts[1]}.${Number(parts[2]) + 1}.0-${label}.${number}`;
};

/** The link the chat draws as an install button; the desktop app asks before it fetches anything. */
export const installLink = (repoUrl = REPO_URL, branch = BRANCH) => `openchamber://extensions/install?url=${encodeURIComponent(`${repoUrl}#${branch}`)}`;

/** The most the host accepts of each list in the manifest (the SDK's GUEST_COMMANDS_MAX, GUEST_BLOCKS_MAX, GUEST_ACTIONS_MAX; a test keeps them equal). */
export const MANIFEST_LIMITS = { commands: 8, blocks: 4, actions: 8 };

/** How many commands, blocks and actions a manifest declares, and a plain sentence for each list over its limit. */
export const manifestCounts = (manifest) => {
  const contributes = manifest?.openchamber?.contributes ?? {};
  const counts = {};
  const problems = [];
  for (const [key, max] of Object.entries(MANIFEST_LIMITS)) {
    const count = Array.isArray(contributes[key]) ? contributes[key].length : 0;
    counts[key] = count;
    if (count > max) problems.push(`the manifest declares ${count} ${key} but OpenChamber accepts at most ${max}, so it would refuse to install it`);
  }
  return { counts, problems };
};

export const conflictMessage = (ref, files) =>
  `Could not merge ${ref}: ${files.length > 0 ? `these files conflict: ${files.join(', ')}.` : 'git could not combine it with the source.'} ` +
  'Nothing was built or published, and the temporary worktree is removed. ' +
  `Merge it by hand into a branch, then run this script with that branch as --source.`;

/** Run git; `fail: false` returns the result instead of throwing. */
export const git = (cwd, args, { fail = true } = {}) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  const out = { ok: result.status === 0, stdout: (result.stdout ?? '').trim(), stderr: (result.stderr ?? '').trim() };
  if (!out.ok && fail) throw new DevInstallError(`git ${args.join(' ')} failed: ${out.stderr || out.stdout || result.error?.message || 'no message'}`);
  return out;
};

/** Where temporary worktrees and trees go: the agent scratch folder when it exists, else the OS one. */
export const tmpBase = () => (existsSync('/tmp/opencode') ? '/tmp/opencode' : tmpdir());

/** The number of the next dev build: the commits already on `remoteRef` plus one (1 when the branch does not exist yet). */
export const nextBuildNumber = (repo, remoteRef = `refs/remotes/origin/${BRANCH}`) => {
  if (!git(repo, ['rev-parse', '--verify', '--quiet', `${remoteRef}^{commit}`], { fail: false }).ok) return 1;
  return Number(git(repo, ['rev-list', '--count', remoteRef]).stdout) + 1;
};

/** Merge each ref into the worktree's checkout. A conflict aborts that merge and throws with the files named. */
export const mergeRefs = (worktree, refs) => {
  const merged = [];
  for (const ref of refs) {
    const sha = git(worktree, ['rev-parse', '--verify', `${ref}^{commit}`], { fail: false });
    if (!sha.ok) throw new DevInstallError(`The ref ${ref} to merge does not exist here. Fetch it first, or use the origin/<branch> name.`);
    const result = git(worktree, ['merge', '--no-edit', ref], { fail: false });
    if (!result.ok) {
      const files = git(worktree, ['diff', '--name-only', '--diff-filter=U'], { fail: false }).stdout.split('\n').filter(Boolean);
      git(worktree, ['merge', '--abort'], { fail: false });
      throw new DevInstallError(files.length > 0 ? conflictMessage(ref, files) : `${conflictMessage(ref, [])} Git said: ${result.stderr || result.stdout}`);
    }
    merged.push({ ref, sha: sha.stdout });
  }
  return merged;
};

/** Every spelling of a home folder a file could carry: native, either slash style and URL-encoded, lower case. */
const homeForms = (home) => {
  const trimmed = home.replace(/[\\/]+$/, '');
  if (trimmed.length < 2) return [];
  const slashed = trimmed.replaceAll('\\', '/');
  return [...new Set([trimmed, slashed, trimmed.replaceAll('/', '\\'), JSON.stringify(trimmed).slice(1, -1), encodeURIComponent(slashed), encodeURIComponent(trimmed)])]
    .map((form) => form.toLowerCase());
};

/** Every file under `dir` whose bytes contain this machine's home folder (or an encoded form), as `/`-separated paths. */
export const homeFolderLeaks = (dir, home = homedir()) => {
  const forms = homeForms(home);
  if (forms.length === 0) return [];
  const leaks = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const text = readFileSync(full).toString('utf8').toLowerCase();
        if (forms.some((form) => text.includes(form))) leaks.push(path.relative(dir, full).split(path.sep).join('/'));
      }
    }
  };
  walk(dir);
  return leaks.sort();
};

/** What is wrong with an install tree folder (empty list = fine): exactly the list plus DEV-BUILD.md, the bundles, and no home folder. */
export const checkTree = (dir, home = homedir()) => {
  const problems = [];
  const names = readdirSync(dir).filter((name) => name !== '.git').sort();
  const wanted = [...INCLUDE, NOTES_FILE].sort();
  if (names.join('\n') !== wanted.join('\n')) problems.push(`the folder holds [${names.join(', ')}] but should hold [${wanted.join(', ')}]`);
  for (const file of REQUIRED_FILES) if (!existsSync(path.join(dir, ...file.split('/')))) problems.push(`${file} is missing`);
  for (const file of homeFolderLeaks(dir, home)) problems.push(`${file} contains the builder's home folder, which must not be published`);
  return problems;
};

export const buildNotes = ({ number, version, source, sourceSha, merged, builtAt, nodeVersion, note, log, headline = '' }) =>
  [
    ...(headline ? [headline, ''] : []),
    `# Dev build ${number} (version ${version})`,
    '',
    'This is a test build of Design Chamber, made from branches that are not merged yet. It is for testing only and is not a release.',
    '',
    `- Source: ${source} at ${sourceSha}`,
    `- Merged on top: ${merged.length > 0 ? merged.map((one) => `${one.ref} at ${one.sha}`).join(', ') : 'nothing'}`,
    `- Built: ${builtAt}`,
    `- Node: ${nodeVersion}`,
    `- CI when it was built: ${note || 'not recorded'}`,
    '',
    '## Go back to the release',
    '',
    `In OpenChamber, Settings, Extensions: remove Design Chamber, then Add from Git with ${REPO_URL}#release.`,
    'The release is a lower version number than this build (a dev build counts as the next release), so going back is a fresh install of #release, not an Update.',
    '',
    '## What is in this build',
    '',
    'The newest 30 commits (`git log --oneline -30`):',
    '',
    '```',
    log,
    '```',
    '',
  ].join('\n');

// ---- the run ----

const worktrees = []; // { dir, branch? } made by this run
const tempDirs = []; // plain temp folders made by this run
let keep = new Set(); // worktree dirs to leave in place (--no-push)

const makeTmp = (prefix) => {
  const base = tmpBase();
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(path.join(base, prefix));
  tempDirs.push(dir);
  return dir;
};

const addWorktree = (args, dir, branch) => {
  git(root, ['worktree', 'add', ...args]);
  worktrees.push({ dir, branch });
};

const cleanup = () => {
  for (const { dir, branch } of worktrees.splice(0)) {
    if (keep.has(dir)) continue;
    git(root, ['worktree', 'remove', '--force', dir], { fail: false });
    rmSync(dir, { recursive: true, force: true });
    if (branch) git(root, ['branch', '-D', branch], { fail: false });
  }
  git(root, ['worktree', 'prune'], { fail: false });
  for (const dir of tempDirs.splice(0)) if (!keep.has(dir)) rmSync(dir, { recursive: true, force: true });
};

const npm = (cwd, args) => {
  const result = spawnSync('npm', args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) throw new DevInstallError(`npm ${args.join(' ')} failed (exit ${result.status ?? 'none'}). Nothing was published.`);
};

const runChecker = (folder) => {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'guest-check.mjs'), folder], { stdio: 'inherit' });
  if (result.status !== 0) throw new DevInstallError("The SDK's package checker failed on the install tree (its output is above). Nothing was published.");
};

const copyTree = (from, to) => {
  for (const item of INCLUDE) {
    const source = path.join(from, item);
    if (!existsSync(source)) throw new DevInstallError(`${item} is missing after the build, so there is nothing to install. Nothing was published.`);
    cpSync(source, path.join(to, item), { recursive: true, filter: (file) => !OS_CRUFT.has(path.basename(file)) });
  }
};

const writeJsonVersion = (file, version) => {
  if (!existsSync(file)) return;
  const data = JSON.parse(readFileSync(file, 'utf8'));
  data.version = version;
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
};

export const main = async (argv) => {
  const options = parseArgs(argv);
  const say = (line) => console.log(line);

  say('Fetching origin...');
  git(root, ['fetch', '--no-tags', 'origin']);
  const sourceSha = git(root, ['rev-parse', '--verify', `${options.source}^{commit}`], { fail: false });
  if (!sourceSha.ok) throw new DevInstallError(`The source ${options.source} does not exist here. Use a branch name or an origin/<branch> name.`);
  const remoteExists = git(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${options.branch}^{commit}`], { fail: false }).ok;
  const number = nextBuildNumber(root, `refs/remotes/origin/${options.branch}`);

  // 1. A clean temp worktree of the source, with the extra refs merged in.
  const buildDir = path.join(makeTmp('dc-dev-src-'), 'src');
  addWorktree(['--detach', buildDir, sourceSha.stdout], buildDir);
  const merged = mergeRefs(buildDir, options.merges);
  const baseSha = git(buildDir, ['rev-parse', 'HEAD']).stdout;
  say(`Source ${options.source} at ${sourceSha.stdout.slice(0, 10)}${merged.length > 0 ? `, plus ${merged.map((one) => one.ref).join(', ')}` : ''}.`);

  // Always a fresh npm ci: a linked node_modules from this checkout puts this machine's home folder into bundle comments.
  say('Installing node_modules with npm ci...');
  npm(buildDir, ['ci']);

  // 2. Build.
  say('Building...');
  npm(buildDir, ['run', 'build']);

  // 3. The install tree.
  const tree = makeTmp('dc-dev-tree-');
  copyTree(buildDir, tree);
  const manifestFile = path.join(tree, 'package.json');
  const masterVersion = JSON.parse(git(root, ['show', 'origin/master:package.json']).stdout).version;
  const version = devVersion(String(masterVersion), number, options.label);
  writeJsonVersion(manifestFile, version);
  writeJsonVersion(path.join(tree, 'dist', 'plugin', 'package.json'), version); // test/package-tree.test.ts keeps the two equal
  writeFileSync(
    path.join(tree, NOTES_FILE),
    buildNotes({
      number,
      version,
      source: options.source,
      sourceSha: baseSha === sourceSha.stdout ? baseSha : `${sourceSha.stdout} (${baseSha} after the merges)`,
      merged: merged.map((one) => ({ ref: one.ref, sha: one.sha })),
      builtAt: new Date().toISOString(),
      nodeVersion: process.version,
      note: options.note,
      headline: options.headline,
      log: git(buildDir, ['log', '--oneline', '-30']).stdout,
    }),
  );

  // 4. Check the tree. Refuse to publish when it is wrong.
  const problems = checkTree(tree);
  const { counts, problems: limitProblems } = manifestCounts(JSON.parse(readFileSync(manifestFile, 'utf8')));
  say(`Manifest: ${counts.commands} commands (max ${MANIFEST_LIMITS.commands}), ${counts.blocks} blocks (max ${MANIFEST_LIMITS.blocks}), ${counts.actions} actions (max ${MANIFEST_LIMITS.actions}).`);
  problems.push(...limitProblems);
  if (problems.length > 0) throw new DevInstallError(`The install tree is wrong: ${problems.join('; ')}. Nothing was published.`);
  say(`Checking the install tree (version ${version}) with the SDK's package checker...`);
  runChecker(tree);

  // 5. One new commit on top of origin/<branch> (dev-install unless --branch says another dev- branch).
  const short = sourceSha.stdout.slice(0, 8);
  const message = `Dev build ${number}: ${options.source}@${short}`;
  const publishDir = path.join(makeTmp('dc-dev-pub-'), 'pub');
  const localBranch = `${options.branch}-build-${number}`;
  if (remoteExists) {
    addWorktree(['-b', localBranch, publishDir, `origin/${options.branch}`], publishDir, localBranch);
  } else {
    // First build: the branch starts with no history, like the first release.
    addWorktree(['--detach', publishDir, sourceSha.stdout], publishDir);
    git(publishDir, ['checkout', '--orphan', localBranch]);
    worktrees[worktrees.length - 1].branch = localBranch;
  }
  git(publishDir, ['rm', '-rf', '--quiet', '--ignore-unmatch', '.']);
  cpSync(tree, publishDir, { recursive: true });
  git(publishDir, ['add', '-A', '-f']);
  git(publishDir, ['commit', '-q', '-m', message]);
  const pushedSha = git(publishDir, ['rev-parse', 'HEAD']).stdout;
  say(`Committed: ${message} (${pushedSha.slice(0, 10)})`);

  if (!options.push) {
    keep = new Set([publishDir, path.dirname(publishDir)]);
    say(`--no-push: not pushed. The commit is on local branch ${localBranch} in the worktree ${publishDir}`);
    say(`To publish it later: git -C ${publishDir} push origin HEAD:refs/heads/${options.branch}   (never with --force)`);
    return;
  }

  // Never forced: the branch has a ruleset that refuses force pushes and deletes.
  const pushed = git(publishDir, ['push', 'origin', `HEAD:refs/heads/${options.branch}`], { fail: false });
  if (!pushed.ok) {
    throw new DevInstallError(
      `GitHub refused the push to ${options.branch}. This script only adds commits and never forces, deletes or works around a rule. ` +
        `If someone else pushed a build in between, run it again. Git said: ${pushed.stderr || pushed.stdout}`,
    );
  }
  say(`Pushed ${options.branch} (${pushedSha.slice(0, 10)}).`);

  // 6. Verify from a fresh clone, the way OpenChamber will get it.
  const cloneDir = path.join(makeTmp('dc-dev-clone-'), 'clone');
  const url = git(root, ['remote', 'get-url', 'origin']).stdout;
  say('Verifying with a fresh clone...');
  git(root, ['clone', '--quiet', '--branch', options.branch, '--depth', '1', url, cloneDir]);
  const cloneSha = git(cloneDir, ['rev-parse', 'HEAD']).stdout;
  const cloneProblems = checkTree(cloneDir);
  const cloneVersion = JSON.parse(readFileSync(path.join(cloneDir, 'package.json'), 'utf8')).version;
  if (cloneSha !== pushedSha) cloneProblems.push(`the clone is at ${cloneSha.slice(0, 10)} but ${pushedSha.slice(0, 10)} was pushed (someone pushed after you; check the branch)`);
  if (cloneVersion !== version) cloneProblems.push(`the clone says version ${cloneVersion}, not ${version}`);
  if (cloneProblems.length > 0) throw new DevInstallError(`The pushed branch is wrong: ${cloneProblems.join('; ')}.`);
  say(`Clone at ${cloneSha.slice(0, 10)}: ${readdirSync(cloneDir).filter((name) => name !== '.git').sort().join(', ')}; ${REQUIRED_FILES.join(', ')} present; version ${cloneVersion}.`);
  runChecker(cloneDir);
  say(`Verified: dev build ${number}, version ${version}.`);

  say('');
  say('To install it in OpenChamber, click or paste this link (the desktop app asks before it fetches anything):');
  say(`  ${installLink(REPO_URL, options.branch)}`);
  say(`Or: Settings, Extensions, Add from Git, then paste ${REPO_URL}#${options.branch}`);
  say(`If Design Chamber is already installed, remove it first or choose replace. Version ${version} sorts above the current release, so the Update button on a ${options.branch} install offers each newer dev build.`);
  say(`To go back to the release, install ${REPO_URL}#release the same way.`);
};

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const stop = () => {
    cleanup();
    process.exit(130);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof DevInstallError ? `dev-install: ${error.message}` : `dev-install: unexpected error: ${error instanceof Error ? error.stack : String(error)}`);
    process.exitCode = 1;
  } finally {
    cleanup();
  }
}
