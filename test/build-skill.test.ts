// Build step (10b) (documentation/specs/phase-2-5-technical.md §8.8 rev 3, §19, T15): the builder
// skill written into a temp dist/, the interview parsed for the blocks bundle, and every build
// refusal (a missing or broken SYSTEM-QUESTIONS.md, an over-cap skill, a skill named like a
// command). One test runs the real build and asserts both shipped skills and the blocks define.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import { promisify } from 'node:util';

import { ARTIFACT_TYPES } from '../src/shared/artifact-types.ts';
import { parseSystemQuestions } from '../src/shared/agent/system-questions.ts';
import { SYSTEM_REFERENCE_DOCS, SYSTEM_REFERENCE_FOLDER, SYSTEM_SKILL_NAME } from '../src/shared/agent/system-skill-doc.ts';
import { SYSTEM_REFERENCE_DOC_MAX, SYSTEM_REFERENCE_TOTAL_MAX, SYSTEM_SKILL_TEXT_MAX } from '../src/shared/limits.ts';
import { buildBuilderSkill, buildDesignChamberSkill } from '../scripts/build-skill.mjs';
import { BUNDLED_SKILL_TEXT_MAX, SKILL_CHOOSER_MAX, SKILL_REFERENCE_DOC_MAX, SKILL_REFERENCE_FOLDER, SKILL_REFERENCE_TOTAL_MAX, skillReferenceDocs, TYPE_DOC_HEADINGS, TYPE_DOC_NAMES } from '../src/shared/agent/skill-doc.ts';
import { typesWith } from './agent/playbook-input.ts';
import { useTmpRoot } from './helpers/tmp-root.ts';

const REPO = path.resolve(import.meta.dirname, '..');
const R1 = await readFile(path.join(REPO, 'rules', 'SYSTEM-QUESTIONS.md'), 'utf8');
const MANIFEST = { openchamber: { contributes: { commands: [{ name: 'design' }, { name: 'page' }, { name: 'design-system' }] } } };

/** A fixture package root: the manifest, and optionally a rules/SYSTEM-QUESTIONS.md. */
const fixture = async (t: TestContext, questions: string | null): Promise<string> => {
  const tmp = await useTmpRoot(t, 'dc-build-skill-');
  await tmp.write('package.json', MANIFEST);
  if (questions !== null) await tmp.write('rules/SYSTEM-QUESTIONS.md', questions);
  return tmp.root;
};

const REFERENCE_SRC = path.join(REPO, 'rules', 'system-reference');

/** A fixture package root with the real interview and reference docs; `edit` changes the docs folder first. */
const fixtureWithDocs = async (t: TestContext, edit: (folder: string) => Promise<void>): Promise<string> => {
  const packageRoot = await fixture(t, R1);
  const folder = path.join(packageRoot, 'rules', 'system-reference');
  await mkdir(folder, { recursive: true });
  for (const name of await readdir(REFERENCE_SRC)) await writeFile(path.join(folder, name), await readFile(path.join(REFERENCE_SRC, name)));
  await edit(folder);
  return packageRoot;
};

/** A temp dist with the design-chamber skill folder step (10) would have written. */
const distWith = async (t: TestContext, skillNames: readonly string[]): Promise<string> => {
  const tmp = await useTmpRoot(t, 'dc-build-dist-');
  for (const name of skillNames) await mkdir(path.join(tmp.root, 'skills', name), { recursive: true });
  return tmp.root;
};

test('the builder skill lands in dist/skills, and the returned set is the interview the block bakes', async (t) => {
  const distDir = await distWith(t, ['design-chamber']);
  const set = await buildBuilderSkill({ packageRoot: REPO, distDir });
  assert.deepEqual(set, parseSystemQuestions(R1));
  const skill = await readFile(path.join(distDir, 'skills', SYSTEM_SKILL_NAME, 'SKILL.md'), 'utf8');
  assert.ok(skill.startsWith('---\nname: design-system-builder\n'));
  assert.ok(skill.length <= SYSTEM_SKILL_TEXT_MAX, `${skill.length}`);
  assert.ok(skill.includes(R1.trim()), 'the skill inlines the same file the set was parsed from');
});

test('system-builder-depth T3: the reference docs ship beside the skill as LF text, every doc the skill names among them', async (t) => {
  const distDir = await distWith(t, ['design-chamber']);
  await buildBuilderSkill({ packageRoot: REPO, distDir });
  const shipped = path.join(distDir, 'skills', SYSTEM_SKILL_NAME, SYSTEM_REFERENCE_FOLDER);
  const names = (await readdir(shipped)).sort();
  assert.deepEqual(names, (await readdir(REFERENCE_SRC)).sort());
  for (const name of SYSTEM_REFERENCE_DOCS) assert.ok(names.includes(name), name);
  let total = 0;
  for (const name of names) {
    const text = await readFile(path.join(shipped, name), 'utf8');
    assert.equal(text, (await readFile(path.join(REFERENCE_SRC, name), 'utf8')).replace(/\r\n?/g, '\n'), name);
    assert.ok(text.length <= SYSTEM_REFERENCE_DOC_MAX, `${name} ${text.length}`);
    total += text.length;
  }
  assert.ok(total <= SYSTEM_REFERENCE_TOTAL_MAX, `${total}`);
  const skill = await readFile(path.join(distDir, 'skills', SYSTEM_SKILL_NAME, 'SKILL.md'), 'utf8');
  assert.ok(skill.includes('read its reference doc in the reference folder next to this file'));
  assert.ok(skill.length <= 22_700, `${skill.length} (soft budget 22 700)`);
});

test('system-builder-depth T3: a reference doc over its cap, a bad name, an em dash, too much in total or a missing doc fails the build with one sentence, and ships nothing', async (t) => {
  const cases: [string, (folder: string) => Promise<void>, RegExp][] = [
    ['over the doc cap', (folder) => writeFile(path.join(folder, 'motion.md'), 'a'.repeat(SYSTEM_REFERENCE_DOC_MAX + 1)), /^build: rules\/system-reference\/motion\.md is 12001 characters; the cap is 12000\.$/],
    ['at the doc cap', (folder) => writeFile(path.join(folder, 'motion.md'), 'a'.repeat(SYSTEM_REFERENCE_DOC_MAX)), /^$/],
    ['an upper-case name', (folder) => writeFile(path.join(folder, 'Extra.md'), 'x'), /^build: rules\/system-reference\/Extra\.md is not a reference doc name \(lower-case letters, digits and dashes, ending \.md\)\.$/],
    ['not markdown', (folder) => writeFile(path.join(folder, 'notes.txt'), 'x'), /^build: rules\/system-reference\/notes\.txt is not a reference doc name/],
    ['a folder', (folder) => mkdir(path.join(folder, 'more.md')), /^build: rules\/system-reference\/more\.md is not a reference doc name/],
    ['an em dash', async (folder) => writeFile(path.join(folder, 'brand.md'), `${await readFile(path.join(folder, 'brand.md'), 'utf8')}\nOne \u2014 two.\n`), /^build: rules\/system-reference\/brand\.md has an em dash; use a colon, a comma or two sentences\.$/],
    ['too much in total', async (folder) => {
      for (let n = 0; n < 8; n += 1) await writeFile(path.join(folder, `extra-${n}.md`), 'a'.repeat(SYSTEM_REFERENCE_DOC_MAX));
    }, /^build: the reference docs are \d+ characters together; the cap is 80000\.$/],
    ['a doc the skill names is missing', (folder) => rm(path.join(folder, 'patterns.md')), /^build: rules\/system-reference\/patterns\.md is missing; the skill points at it\.$/],
    ['the folder is missing', (folder) => rm(folder, { recursive: true }), /^build: rules\/system-reference\/ is missing\.$/],
  ];
  for (const [label, edit, sentence] of cases) {
    const packageRoot = await fixtureWithDocs(t, edit);
    const distDir = await distWith(t, []);
    const run = buildBuilderSkill({ packageRoot, distDir });
    if (sentence.source === '^$') {
      await run; // the boundary itself passes
      continue;
    }
    await assert.rejects(run, (error: unknown) => {
      assert.ok(error instanceof Error, label);
      assert.match(error.message, sentence, label);
      return true;
    });
    assert.deepEqual(await readdir(path.join(distDir, 'skills')).catch(() => []), [], `${label}: nothing half-built ships`);
  }
});

test('a missing rules/SYSTEM-QUESTIONS.md fails the build with its sentence', async (t) => {
  const packageRoot = await fixture(t, null);
  const distDir = await distWith(t, []);
  await assert.rejects(buildBuilderSkill({ packageRoot, distDir }), /rules\/SYSTEM-QUESTIONS\.md is missing\./);
});

test('a broken interview fails the build with the parser\'s sentence', async (t) => {
  const packageRoot = await fixture(t, R1.replace('## Round two: after you read the code', '## Round 2'));
  const distDir = await distWith(t, []);
  await assert.rejects(buildBuilderSkill({ packageRoot, distDir }), /rules\/SYSTEM-QUESTIONS\.md: the "## Round two: after you read the code" heading is missing\./);
});

test('a skill over 24 000 characters fails the build, never ships cut', async (t) => {
  // A structurally valid interview with enough options to push the skill over the cap.
  const options = Array.from({ length: 1500 }, (_, i) => `- **Option ${i}** {#opt-${i}}: A why line.`).join('\n');
  const huge = R1.replace('Pick any.\n', `Pick any.\n${options}\n`);
  const packageRoot = await fixture(t, huge);
  const distDir = await distWith(t, []);
  await assert.rejects(buildBuilderSkill({ packageRoot, distDir }), /build: the design-system-builder skill is \d+ characters; the cap is 24000\./);
});

test('the name-disjointness check goes red when a skill is named like a command', async (t) => {
  const distDir = await distWith(t, ['design-chamber', 'page']);
  await assert.rejects(buildBuilderSkill({ packageRoot: REPO, distDir }), /build: the skill page would hide the \/page command\./);
  const designSystem = await distWith(t, ['design-system']);
  await assert.rejects(buildBuilderSkill({ packageRoot: REPO, distDir: designSystem }), /build: the skill design-system would hide the \/design-system command\./);
});

test('the real build ships both skills, disjoint from the commands, and bakes the interview into the blocks bundle', async (t) => {
  // The whole build into the repo's dist/ (gitignored): step (10), (10b) and the blocks define.
  await promisify(execFile)(process.execPath, [path.join(REPO, 'scripts', 'build.mjs')], { cwd: REPO, timeout: 120_000 });
  const manifest = JSON.parse(await readFile(path.join(REPO, 'package.json'), 'utf8')) as { openchamber: { contributes: { commands: { name: string }[] } } };
  const commands = manifest.openchamber.contributes.commands.map((command) => command.name);
  for (const name of ['design-chamber', SYSTEM_SKILL_NAME]) {
    const skill = await readFile(path.join(REPO, 'dist', 'skills', name, 'SKILL.md'), 'utf8');
    assert.ok(skill.startsWith(`---\nname: ${name}\n`), name);
    assert.ok(!commands.includes(name), `the skill ${name} would hide a command`);
  }
  // Step (10d): the examples sit beside the skill, never inside its text, and the reference doc is built.
  // An example of a type this build does not ship (the whiteboard's) is checked but not copied.
  const unshipped = ARTIFACT_TYPES.filter((spec) => !spec.shipped).map((spec) => spec.id);
  const expected = (await readdir(path.join(REPO, 'rules', 'examples'))).filter((name) => !unshipped.some((id) => name.startsWith(`${id}-`))).sort();
  assert.deepEqual((await readdir(path.join(REPO, 'dist', 'skills', 'design-chamber', 'examples'))).sort(), expected);
  assert.ok((await readdir(path.join(REPO, 'dist', 'skills', 'design-chamber', SKILL_REFERENCE_FOLDER))).includes('ways-out.md'));
  const builder = await readFile(path.join(REPO, 'dist', 'skills', SYSTEM_SKILL_NAME, 'SKILL.md'), 'utf8');
  assert.ok(builder.length <= SYSTEM_SKILL_TEXT_MAX, `${builder.length}`);
  const blocks = await readFile(path.join(REPO, 'dist', 'blocks', 'main.js'), 'utf8');
  // esbuild leaves a "// <define:NAME>" comment above a replaced value; only a use left in code counts.
  assert.ok(!blocks.replace(/^\s*\/\/ <define:__DC_SYSTEM_QUESTIONS__>\s*$/gm, '').includes('__DC_SYSTEM_QUESTIONS__'), 'the define was replaced');
  // Phase 4 PR 7 (T0-7): the DataCard block is drawn by the same block frame (its manifest entry is dist/blocks/index.html),
  // and the single-file data snapshot (`data-html`) has its own browser bundle, a plain script the host serves and the
  // service inlines.
  assert.ok(blocks.includes('DataCard'), 'the blocks bundle draws the DataCard block');
  const snapshot = await readFile(path.join(REPO, 'dist', 'data-snapshot', 'snapshot.js'), 'utf8');
  assert.ok(snapshot.length > 0, 'dist/data-snapshot/snapshot.js is built');
  assert.ok(!/<\/script/i.test(snapshot), 'the snapshot bundle can sit inside a <script> element');
  t.diagnostic(`builder skill ${builder.length} characters; blocks bundle ${blocks.length} bytes`);
});

// ---- step (10): the design-chamber skill, its presets, chooser and reference docs ----

/** A type doc that holds the ten outline headings (playbook B.2). */
const typeDoc = (name: string, extra = ''): string =>
  `${TYPE_DOC_HEADINGS.map((heading, index) => (index === 0 ? `# ${name}\n\nWhat ${name} is.` : `${heading}\n\nText.`)).join('\n\n')}\n${extra}`;

const PLAIN_DOC = (name: string): string => `# ${name}\n\nText of ${name}.\n`;

const SYNTHETIC_DESIGN_RULES =
  '# Design rules\n\n## 1. Precedence\n\nOne.\n\n## 4. Design best practices\n\nBest.\n\n## 5. File & technical rules\n\nFiles. See reference/ways-out.md and `examples/`.\n\n## 7. Canvas layout\n\nLayout.\n';

const SYNTHETIC_CHOOSER = [
  '## Pick the type first',
  '',
  'Say which type and why.',
  '',
  '- Page: one page. Read reference/page.md.',
  '- Canvas: screens. Read reference/canvas.md.',
  '[whiteboard] - Whiteboard: a board. Read reference/whiteboard.md.',
  '[data] - Data page: numbers. Read reference/data.md.',
  '- Read reference/choose.md first.',
  '',
].join('\n');

/** Every file rules/ must hold for the build, small and valid; `change` replaces a file's text, or removes it with `null`. */
const syntheticRules = async (t: TestContext, change: Record<string, string | null> = {}): Promise<string> => {
  const tmp = await useTmpRoot(t, 'dc-build-dc-skill-');
  const files: Record<string, string> = {
    'DESIGN-RULES.md': SYNTHETIC_DESIGN_RULES,
    'QUESTIONS.md': '# Questions\n\nAsk once.\n[whiteboard] Ask which board.\n',
    'WAYS-OUT.md': '# Ways out\n\nExport.\n',
    'CHOOSER.md': SYNTHETIC_CHOOSER,
    'reference/choose.md': PLAIN_DOC('choose'),
    'reference/recipes-make.md': PLAIN_DOC('recipes-make'),
    'reference/recipes-app.md': PLAIN_DOC('recipes-app'),
    'reference/recipes-social.md': PLAIN_DOC('recipes-social'),
    'reference/recipes-plan.md': PLAIN_DOC('recipes-plan'),
    'reference/recipes-flows.md': PLAIN_DOC('recipes-flows'),
    'reference/motion.md': PLAIN_DOC('motion'),
    'reference/page.md': typeDoc('Page'),
    'reference/canvas.md': typeDoc('Canvas'),
    'reference/system.md': typeDoc('Design system'),
    'reference/see.md': PLAIN_DOC('see'),
    'reference/whiteboard.md': typeDoc('Whiteboard'),
    'reference/data.md': typeDoc('Data page', '[data-web] A web source.\n[data-agent] An agent source.\n'),
    'reference/data-show.md': PLAIN_DOC('data-show'),
  };
  for (const [name, text] of Object.entries(change)) {
    if (text === null) delete files[name];
    else files[name] = text;
  }
  for (const [name, text] of Object.entries(files)) await tmp.write(`rules/${name}`, text);
  for (const name of await readdir(path.join(REPO, 'rules', 'presets'))) await tmp.write(`rules/presets/${name}`, await readFile(path.join(REPO, 'rules', 'presets', name), 'utf8'));
  return tmp.root;
};

const skillFolder = (distDir: string): string => path.join(distDir, 'skills', 'design-chamber');
const referenceNames = async (distDir: string): Promise<string[]> => (await readdir(path.join(skillFolder(distDir), SKILL_REFERENCE_FOLDER))).sort();

test('the real rules build into SKILL.md within 20 000, the presets, the chooser and the reference docs of the types that ship', async (t) => {
  const distDir = await distWith(t, []);
  await buildDesignChamberSkill({ packageRoot: REPO, distDir });
  const folder = skillFolder(distDir);
  const skill = await readFile(path.join(folder, 'SKILL.md'), 'utf8');
  assert.ok(skill.startsWith('---\nname: design-chamber\n'));
  assert.ok(skill.length <= BUNDLED_SKILL_TEXT_MAX, `${skill.length}`);
  assert.ok(skill.includes('## Pick the type first'));
  assert.deepEqual(await referenceNames(distDir), skillReferenceDocs().sort());
  const questions = await readFile(path.join(folder, SKILL_REFERENCE_FOLDER, 'questions.md'), 'utf8');
  const practice = await readFile(path.join(folder, SKILL_REFERENCE_FOLDER, 'design-practice.md'), 'utf8');
  assert.ok(practice.includes('## 4. Design best practices'));
  const canvas = await readFile(path.join(folder, SKILL_REFERENCE_FOLDER, 'canvas.md'), 'utf8');
  assert.ok(canvas.startsWith('# Canvas\n') && canvas.includes('\n## 7. Canvas layout\n'), 'canvas.md has its title, then the moved section');
  const waysOut = await readFile(path.join(folder, SKILL_REFERENCE_FOLDER, 'ways-out.md'), 'utf8');
  assert.ok(waysOut.length > 0 && !waysOut.includes('\u2014'));
  // The examples ship beside the skill (build step 10d), never inside its text.
  assert.ok(!skill.includes('page-landing') && !skill.includes('canvas-flow'), 'no example is pasted into SKILL.md');
  assert.ok(!(await referenceNames(distDir)).some((name) => name.includes('landing') || name.includes('canvas-flow') || name === 'deck.md'), 'no example is copied into reference/');
  assert.deepEqual((await readdir(path.join(folder, 'presets'))).sort(), (await readdir(path.join(REPO, 'rules', 'presets'))).sort());
  t.diagnostic(`design-chamber skill ${skill.length} characters; questions ${questions.length}`);
});

describe('the build follows the shipped types (playbook B.4)', () => {
  test('nothing shipped: no whiteboard.md or data.md is copied, and neither SKILL.md nor any doc names them', async (t) => {
    const packageRoot = await syntheticRules(t);
    const distDir = await distWith(t, []);
    await buildDesignChamberSkill({ packageRoot, distDir, types: typesWith(false), dataSources: [] });
    assert.deepEqual(await referenceNames(distDir), skillReferenceDocs({ whiteboard: false, data: false, dataWeb: false, dataAgent: false }).sort());
    const skill = await readFile(path.join(skillFolder(distDir), 'SKILL.md'), 'utf8');
    assert.ok(!skill.includes('whiteboard.md') && !skill.includes('data.md') && !skill.includes('data-show.md') && !skill.includes('Whiteboard: a board') && !skill.includes('/board'));
    const questions = await readFile(path.join(skillFolder(distDir), SKILL_REFERENCE_FOLDER, 'questions.md'), 'utf8');
    assert.equal(questions, '# Questions\n\nAsk once.\n');
  });

  test('everything shipped: both docs are copied with their markers gone, and SKILL.md names them', async (t) => {
    const packageRoot = await syntheticRules(t);
    const distDir = await distWith(t, []);
    await buildDesignChamberSkill({ packageRoot, distDir, types: typesWith(true), dataSources: ['web', 'agent'] });
    const names = await referenceNames(distDir);
    assert.ok(names.includes('whiteboard.md') && names.includes('data.md') && names.includes('data-show.md'));
    const data = await readFile(path.join(skillFolder(distDir), SKILL_REFERENCE_FOLDER, 'data.md'), 'utf8');
    assert.ok(data.includes('\nA web source.\nA web source.'.slice(0, 0) + 'A web source.\nAn agent source.\n') && !data.includes('[data'));
    const skill = await readFile(path.join(skillFolder(distDir), 'SKILL.md'), 'utf8');
    assert.ok(skill.includes('Read reference/whiteboard.md.') && skill.includes('Read reference/data.md.'));
    assert.ok(!skill.includes('[whiteboard]') && !skill.includes('[data]'));
    assert.ok(await readFile(path.join(skillFolder(distDir), SKILL_REFERENCE_FOLDER, 'questions.md'), 'utf8').then((text) => text.includes('\nAsk which board.\n')));
  });

  test('data with only the web source: the agent source line is not in data.md', async (t) => {
    const packageRoot = await syntheticRules(t);
    const distDir = await distWith(t, []);
    await buildDesignChamberSkill({ packageRoot, distDir, types: typesWith(true), dataSources: ['web'] });
    const data = await readFile(path.join(skillFolder(distDir), SKILL_REFERENCE_FOLDER, 'data.md'), 'utf8');
    assert.ok(data.includes('A web source.') && !data.includes('An agent source.'));
  });

  test('a doc of a type that does not ship is not read for size, outline or markers', async (t) => {
    const packageRoot = await syntheticRules(t, { 'reference/whiteboard.md': `${'w'.repeat(SKILL_REFERENCE_DOC_MAX + 1)}\n[nonsense] x\n`, 'reference/data.md': 'no headings \u2014 at all' });
    const distDir = await distWith(t, []);
    await buildDesignChamberSkill({ packageRoot, distDir, types: typesWith(false) });
    assert.ok(!(await referenceNames(distDir)).includes('whiteboard.md'));
    // The same files in a build that ships the types are refused.
    await assert.rejects(buildDesignChamberSkill({ packageRoot, distDir: await distWith(t, []), types: typesWith(true) }), /whiteboard\.md/);
  });
});

describe('the build refuses, with one sentence and nothing written (playbook B.5)', () => {
  const rules = SYNTHETIC_DESIGN_RULES;
  const cases: Array<[string, Record<string, string | null>, RegExp]> = [
    ['an over-cap SKILL.md', { 'DESIGN-RULES.md': rules.replace('## 1. Precedence', `${'x'.repeat(BUNDLED_SKILL_TEXT_MAX)}\n\n## 1. Precedence`) }, /^build: the design-chamber skill is \d+ characters; the cap is 20000\. Move detail into a reference doc\.$/],
    ['a questions doc over its cap', { 'QUESTIONS.md': `# Q\n\n${'q'.repeat(SKILL_REFERENCE_DOC_MAX)}\n` }, /^build: the design-chamber skill's reference\/questions\.md is \d+ characters; the cap is 12000\.$/],
    ['an em dash in questions', { 'QUESTIONS.md': '# Q\n\nAsk \u2014 then wait.\n' }, /^build: the design-chamber skill's reference\/questions\.md has an em dash/],
    ['a ways-out doc over its cap', { 'WAYS-OUT.md': `# Ways out\n\n${'w'.repeat(SKILL_REFERENCE_DOC_MAX)}\n` }, /^build: the design-chamber skill's reference\/ways-out\.md is \d+ characters; the cap is 12000\.$/],
    ['an em dash in ways-out', { 'WAYS-OUT.md': '# Ways out\n\nExport \u2014 then stop.\n' }, /^build: the design-chamber skill's reference\/ways-out\.md has an em dash/],
    ['a missing section 4 heading', { 'DESIGN-RULES.md': rules.replace('## 4. Design best practices', '## 4. Best practices') }, /^build: rules\/DESIGN-RULES\.md has no "## 4\. Design best practices" heading/],
    ['a missing section 7 heading', { 'DESIGN-RULES.md': rules.replace('## 7. Canvas layout', '## 7. Canvas') }, /^build: rules\/DESIGN-RULES\.md has no "## 7\. Canvas layout" heading/],
    ['an over-cap recipes-make.md', { 'reference/recipes-make.md': `# R\n\n${'r'.repeat(SKILL_REFERENCE_DOC_MAX)}\n` }, /^build: the design-chamber skill's reference\/recipes-make\.md is \d+ characters; the cap is 12000\.$/],
    ['an em dash in a type doc', { 'reference/page.md': typeDoc('Page', 'One \u2014 two.\n') }, /^build: the design-chamber skill's reference\/page\.md has an em dash/],
    ['a type doc without its Common mistakes heading', { 'reference/page.md': typeDoc('Page').replace('## Common mistakes', '## Mistakes') }, /^build: the design-chamber skill's reference\/page\.md needs the heading "## Common mistakes" after "## Worked example"\.$/],
    ['a type doc without a title', { 'reference/system.md': typeDoc('System').replace('# System', 'System') }, /^build: the design-chamber skill's reference\/system\.md needs the heading "# <Type name>"\.$/],
    ['an unknown marker in the chooser', { 'CHOOSER.md': `${SYNTHETIC_CHOOSER}[motion] Motion: a video.\n` }, /^build: rules\/CHOOSER\.md line 10: "\[motion\]" is not a marker Design Chamber knows\. Use \[whiteboard\], \[data\], \[!whiteboard\], \[!data\], \[data-web\] or \[data-agent\] at the start of a line\.$/],
    ['an unknown marker in a reference doc', { 'reference/see.md': '# see\n\n[whiteboad] typo\n' }, /^build: rules\/reference\/see\.md line 3: "\[whiteboad\]" is not a marker/],
    ['a marker with no form ([!data-web])', { 'reference/choose.md': '# choose\n\n[!data-web] x\n' }, /^build: rules\/reference\/choose\.md line 3: "\[!data-web\]" is not a marker/],
    ['a chooser over its cap', { 'CHOOSER.md': `${SYNTHETIC_CHOOSER}${'c'.repeat(SKILL_CHOOSER_MAX)}\n` }, /^build: rules\/CHOOSER\.md is \d+ characters once filtered; the cap is 1750\.$/],
    ['a chooser without its heading', { 'CHOOSER.md': SYNTHETIC_CHOOSER.replace('## Pick the type first', '## Pick') }, /^build: rules\/CHOOSER\.md must start with the heading "## Pick the type first"\.$/],
    ['a missing chooser', { 'CHOOSER.md': null }, /^build: rules\/CHOOSER\.md is missing\.$/],
    ['a missing reference doc', { 'reference/see.md': null }, /^build: rules\/reference\/see\.md is missing; the skill points at it\.$/],
    ['a reference doc name off the pattern', { 'reference/Extra.md': 'x' }, /^build: rules\/reference\/Extra\.md is not a reference doc name \(lower-case letters, digits and dashes, ending \.md\)\.$/],
    ['a doc that names a doc that does not exist', { 'reference/choose.md': '# choose\n\nRead reference/video.md.\n' }, /^build: the design-chamber skill's reference\/choose\.md names reference\/video\.md, which was not built\.$/],
    ['a chooser that names a doc of a type that does not ship', { 'CHOOSER.md': `${SYNTHETIC_CHOOSER}- Video. Read reference/video.md.\n` }, /^build: the design-chamber skill's SKILL\.md names reference\/video\.md, which was not built\.$/],
    [
      'the reference docs together over 130 000',
      Object.fromEntries([
        ...['choose', 'recipes-make', 'recipes-app', 'recipes-social', 'recipes-plan', 'recipes-flows', 'motion', 'see'].map((name) => [`reference/${name}.md`, `# ${name}\n\n${'a'.repeat(SKILL_REFERENCE_DOC_MAX - 100)}\n`]),
        ...['page', 'canvas', 'system', 'whiteboard', 'data'].map((name) => [`reference/${name}.md`, typeDoc(name, `${'a'.repeat(10_500)}\n`)]),
      ]),
      /^build: the design-chamber skill's reference docs are \d+ characters together; the cap is 130000\.$/,
    ],
  ];

  for (const [label, change, sentence] of cases) {
    test(label, async (t) => {
      assert.equal(SKILL_REFERENCE_TOTAL_MAX, 130_000);
      const packageRoot = await syntheticRules(t, change);
      const distDir = await distWith(t, []);
      // Everything shipped is the largest build, so a size or total cap that bites bites here.
      await assert.rejects(buildDesignChamberSkill({ packageRoot, distDir, types: typesWith(true), dataSources: ['web', 'agent'] }), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, sentence);
        assert.ok(!error.message.includes('\n'), 'one sentence, one line');
        return true;
      });
      await assert.rejects(readdir(skillFolder(distDir)), 'nothing written');
    });
  }

  test('the same synthetic rules build when nothing is wrong (so each refusal above is its own cause)', async (t) => {
    const packageRoot = await syntheticRules(t);
    const distDir = await distWith(t, []);
    await buildDesignChamberSkill({ packageRoot, distDir, types: typesWith(true), dataSources: ['web', 'agent'] });
    assert.ok((await referenceNames(distDir)).length >= 12);
    assert.deepEqual(TYPE_DOC_NAMES.filter((name) => !skillReferenceDocs({ whiteboard: true, data: true, dataWeb: true, dataAgent: true }).includes(name)), []);
  });
});
