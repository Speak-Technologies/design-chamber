// The install tree OpenChamber loads (docs/SPEC.md §12, spec §U1.2). `openchamber-guest-check`
// (npm run guest-check) verifies the manifest, the pages and the service entry, but it does not
// look at `skills` or `opencodePlugin`, so this file does. Runs after the build in `npm run check`.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { INCLUDE } from '../scripts/install-tree.mjs';
import { BOARD_FACES } from '../src/shared/board/fonts/faces.ts';
import {
  familyHasWeight,
  FONT_SHELF,
  FONT_SHELF_LICENCE,
  FONT_SHELF_MAX_BYTES,
  fontShelfFiles,
  fontShelfGuide,
  readWoff2Header,
} from '../src/shared/agent/font-shelf.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const at = (relative: string): string => path.join(root, ...relative.split('/'));
const read = (relative: string): string => {
  assert.ok(existsSync(at(relative)), `${relative} is missing. Run \`npm run build\` first.`);
  return readFileSync(at(relative), 'utf8');
};

/** The plugin is loaded with a bare import() where nothing is installed, so it may import nothing. */
const IMPORT_PATTERN = /^\s*import[\s{*]|\bimport\s*\(|\brequire\s*\(/m;

test('the import check catches a static import, a dynamic import and a require', () => {
  assert.match("import fs from 'node:fs';\nexport default {};", IMPORT_PATTERN);
  assert.match("import{a}from'x';", IMPORT_PATTERN);
  assert.match("const m = await import('node:fs');", IMPORT_PATTERN);
  assert.match("const m = require('node:fs');", IMPORT_PATTERN);
  assert.doesNotMatch('var index_default = { id: "design-chamber" };\nexport { index_default as default };', IMPORT_PATTERN);
});

test('dist/plugin is an OpenCode plugin folder that imports nothing', () => {
  const code = read('dist/plugin/index.js');
  assert.doesNotMatch(code, IMPORT_PATTERN, 'dist/plugin/index.js imports something; it must import nothing');
  assert.match(code, /export\s*\{[^}]*\bdefault\b/, 'dist/plugin/index.js must default-export the plugin');
  const pkg: unknown = JSON.parse(read('dist/plugin/package.json'));
  assert.ok(typeof pkg === 'object' && pkg !== null);
  const { name, version, type, exports } = pkg as Record<string, unknown>;
  assert.equal(name, 'design-chamber-tools');
  const manifest = JSON.parse(read('package.json')) as { version: string };
  assert.equal(version, manifest.version);
  assert.equal(type, 'module');
  assert.deepEqual(exports, { '.': './index.js' });
});

test('dist/skills/design-chamber/SKILL.md has the frontmatter and the rules, and ships the presets and reference docs', () => {
  const skill = read('dist/skills/design-chamber/SKILL.md');
  assert.match(skill, /^---\r?\nname: design-chamber\r?\ndescription: .+\r?\n---\r?\n/, 'SKILL.md needs name and description frontmatter');
  // DESIGN-RULES.md ships in three places: SKILL.md carries every section but §4 and §7 word for word (a pointer takes
  // each one's place), reference/design-practice.md is §4 and reference/canvas.md has §7 after its title and intro; QUESTIONS.md is reference/questions.md.
  const rules = read('rules/DESIGN-RULES.md').replace(/\r\n?/g, '\n');
  const sections = rules.split(/\n(?=## )/).map((section) => section.trim());
  const section = (heading: string): string => sections.find((one) => one.startsWith(heading)) ?? '';
  const practice = section('## 4. Design best practices');
  const layout = section('## 7. Canvas layout');
  assert.ok(practice && layout, 'rules/DESIGN-RULES.md has §4 and §7');
  const moved = [practice, layout];
  const inline = sections.filter((one) => !moved.includes(one) && one.startsWith('## '));
  assert.ok(inline.length >= 4, 'sections 1, 2, 3, 5 and 6 stay in SKILL.md');
  for (const one of inline) assert.ok(skill.includes(one), `SKILL.md carries "${one.split('\n')[0]}" word for word`);
  assert.ok(skill.includes(rules.slice(0, rules.indexOf('\n## ')).trim()), 'SKILL.md carries the title and intro of DESIGN-RULES.md');
  for (const one of moved) assert.ok(!skill.includes(one.split('\n').slice(2).join('\n').trim()), `SKILL.md does not carry "${one.split('\n')[0]}" itself`);
  assert.ok(skill.includes('## 4. Design best practices\n\nIn reference/design-practice.md next to this file'), 'a pointer to design-practice.md stands where §4 was');
  assert.ok(skill.includes('## 7. Canvas layout\n\nIn reference/canvas.md next to this file, under "7. Canvas layout"'), 'a pointer to canvas.md stands where §7 was');
  assert.ok(read('dist/skills/design-chamber/reference/design-practice.md').includes(practice), 'reference/design-practice.md is §4');
  const canvasDoc = read('dist/skills/design-chamber/reference/canvas.md');
  assert.ok(canvasDoc.startsWith('# Canvas\n') && canvasDoc.includes(layout), 'reference/canvas.md has its title, then §7');
  assert.equal(read('dist/skills/design-chamber/reference/questions.md'), read('rules/QUESTIONS.md').replace(/\r\n?/g, '\n'));
  assert.ok(skill.length <= 19_000, `SKILL.md is ${skill.length} characters`);
  assert.doesNotMatch(skill, /\/home\/|\/Users\/|[A-Za-z]:\\Users\\/, 'the skill is static and ships to everyone: no absolute path');
  for (const preset of ['editorial', 'minimal-saas', 'nocturne']) {
    assert.ok(existsSync(at(`dist/skills/design-chamber/presets/${preset}.md`)), `presets/${preset}.md is missing`);
  }
});

test('the status and block frames load scripts and styles that were built', () => {
  for (const frame of ['status', 'blocks']) {
    const html = read(`dist/${frame}/index.html`);
    const sources = [...html.matchAll(/<(?:script|link)[^>]*\s(?:src|href)=["']([^"']+)["']/g)].flatMap(([, source]) => (source ? [source] : []));
    assert.ok(sources.some((source) => source === 'main.js'), `dist/${frame}/index.html must load main.js`);
    for (const source of sources) {
      assert.ok(existsSync(at(`dist/${frame}/${source}`)), `dist/${frame}/index.html loads ${source}, which was not built`);
    }
  }
});

test('dist/panel/fonts holds the 16 board faces and the 4 OFL licences, and the panel CSS carries every face as a data: URL', () => {
  const files = readdirSync(at('dist/panel/fonts'), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(at('dist/panel/fonts'), path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .sort();
  const faces = files.filter((file) => file.endsWith('.woff2'));
  const licences = files.filter((file) => file.endsWith('/OFL.txt'));
  assert.equal(faces.length, 16, faces.join(', '));
  assert.equal(licences.length, 4, licences.join(', '));
  assert.deepEqual(files, [...faces, ...licences].sort(), 'nothing but faces and licences');
  assert.deepEqual(faces, BOARD_FACES.map((face) => face.file).sort(), 'the faces are the ones faces.ts names');
  // Each family's licence sits beside its fonts.
  assert.deepEqual(licences, [...new Set(faces.map((face) => face.split('/')[0]))].map((family) => `${family}/OFL.txt`).sort());
  for (const face of faces) assert.equal(readFileSync(at(`dist/panel/fonts/${face}`)).subarray(0, 4).toString('latin1'), 'wOF2', face);
  // OpenChamber serves no font file out of a package, and its relay (the phone) refuses a frame whose CSS names a
  // file it cannot fetch. So the panel CSS carries each face itself, as a data: URL of the very bytes copied here
  // (for the service and the CLI), and names no font by path (test/host-files.test.ts checks every frame).
  const css = read('dist/panel/styles.css');
  assert.deepEqual([...css.matchAll(/url\(["']?fonts\//g)], [], 'no font is named by path');
  const carried = [...css.matchAll(/url\("data:font\/woff2;base64,([A-Za-z0-9+/=]+)"\)/g)].map(([, bytes]) => bytes ?? '').sort();
  assert.deepEqual(carried, faces.map((face) => readFileSync(at(`dist/panel/fonts/${face}`)).toString('base64')).sort());
});

test('dist/skills/design-chamber/fonts ships the eight design font families, licences and guide beside the skill', () => {
  const base = 'dist/skills/design-chamber/fonts';
  assert.equal(read(`${base}/README.md`), fontShelfGuide());
  const files = readdirSync(at(base), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(at(base), path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .sort();
  const expected = [...FONT_SHELF.flatMap((family) => [...fontShelfFiles(family), FONT_SHELF_LICENCE].map((name) => `${family.folder}/${name}`)), 'README.md'].sort();
  assert.deepEqual(files, expected, 'only the shelf files and README.md');
  let total = 0;
  for (const family of FONT_SHELF) {
    for (const subset of ['latin', 'latin-ext'] as const) {
      assert.ok(familyHasWeight(family, subset, 400), `${family.id} regular ${subset}`);
      assert.ok(familyHasWeight(family, subset, 700), `${family.id} bold ${subset}`);
    }
    for (const face of family.faces) {
      const bytes = readFileSync(at(`${base}/${family.folder}/${face.file}`));
      assert.notEqual(readWoff2Header(bytes), null, `${family.id}/${face.file} is a valid WOFF2`);
      total += bytes.length;
    }
    const licence = read(`${base}/${family.folder}/${FONT_SHELF_LICENCE}`);
    assert.match(licence, /SIL OPEN FONT LICENSE Version 1\.1/, `${family.id} ships its OFL`);
    total += Buffer.byteLength(licence, 'utf8');
  }
  assert.ok(total <= FONT_SHELF_MAX_BYTES, `the shipped shelf is ${total} bytes; the limit is ${FONT_SHELF_MAX_BYTES}`);
});

test('data pages ship with their guide and example, and the guide teaches the live sources with their markers taken out', () => {
  const guide = read('dist/skills/design-chamber/reference/data.md');
  // The rules file marks the live-source lines; this build ships both kinds, so each stays and only its marker goes.
  const marked = read('rules/reference/data.md').split('\n').filter((line) => /^\[data-(web|agent)\]/.test(line));
  assert.ok(marked.length > 0, 'the rules file still marks its live-source lines');
  assert.doesNotMatch(guide, /\[data/);
  for (const line of marked) assert.ok(guide.includes(line.replace(/^\[data-(web|agent)\] ?/, '')), line);
  for (const file of ['artifact.json', 'data.json', 'sources/orders.csv']) assert.ok(existsSync(at(`dist/skills/design-chamber/examples/data-kpi/${file}`)), file);
  assert.match(read('dist/skills/design-chamber/SKILL.md'), /\/data starts a data page\./);
});

// ---- release workflow (read, not run: the first real run is the owner's tag) ----

const releaseYml = (): string => read('.github/workflows/release.yml');

test('release.yml runs only for v* tags, never for a branch', () => {
  const text = releaseYml();
  const on = text.slice(text.indexOf('\non:'), text.indexOf('\npermissions:'));
  assert.match(on, /push:\s*\n\s*tags: \['v\*'\]/);
  assert.doesNotMatch(on, /branches:|pull_request|workflow_dispatch|schedule/, 'release.yml may only start from a tag push');
});

test('release.yml refuses a tag that does not match package.json, before it builds anything', () => {
  const text = releaseYml();
  const tagCheck = text.indexOf('"$TAG" != "v$version"');
  assert.ok(tagCheck > 0, 'the tag check is missing');
  assert.ok(text.indexOf('exit 1', tagCheck) > tagCheck, 'the tag check must exit 1');
  assert.ok(tagCheck < text.indexOf('npm ci'), 'the tag check must run before npm ci');
  // A tag name is typed by a person: it may reach a shell only through an env variable.
  const lines = text.split('\n').filter((line) => /\$\{\{\s*github\.ref_name\s*\}\}/.test(line));
  assert.ok(lines.length > 0);
  for (const line of lines) assert.match(line.trim(), /^(?:TAG:|name:)/, `ref_name outside an env value: ${line.trim()}`);
});

test('release.yml installs the same files scripts/pack.mjs zips, and pack.mjs reads the list from install-tree.mjs', () => {
  const copied = /for item in ([^;]+);/.exec(releaseYml())?.[1]?.trim().split(/\s+/);
  assert.deepEqual(copied, [...INCLUDE]);
  assert.match(read('scripts/pack.mjs'), /import \{ INCLUDE \} from '\.\/install-tree\.mjs';/);
  assert.doesNotMatch(read('scripts/pack.mjs'), /const INCLUDE\b/, 'pack.mjs must not keep a list of its own');
});

test('the install tree carries THIRD-PARTY.md, so the font and emoji licence notices ship with the files they cover', () => {
  assert.ok(INCLUDE.includes('THIRD-PARTY.md'), 'scripts/install-tree.mjs INCLUDE lacks THIRD-PARTY.md');
  const copied = /for item in ([^;]+);/.exec(releaseYml())?.[1]?.trim().split(/\s+/) ?? [];
  assert.ok(copied.includes('THIRD-PARTY.md'), 'release.yml install tree lacks THIRD-PARTY.md');
  const notice = read('THIRD-PARTY.md');
  assert.match(notice, /## Whiteboard fonts/);
  assert.match(notice, /## Design fonts/);
  assert.match(notice, /## Emoji picker data/);
});

test('release.yml publishes the release branch and a release-v tag, and never pushes master', () => {
  const text = releaseYml();
  assert.match(text, /refs\/heads\/release"/);
  assert.match(text, /refs\/tags\/release-v\$VERSION/);
  assert.doesNotMatch(text, /--force|push[^\n]*master/);
});
