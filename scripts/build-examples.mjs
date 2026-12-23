// Build step (10d) (documentation/specs/phase-3-technical.md AD-18): the example designs that ship beside
// the design-chamber skill, for agents only. Kept apart from build.mjs so a test can run it into a temp
// dist/ with fixture examples, as build-skill.mjs is.
//
// Each folder in rules/examples/ is one complete design (design.json, index.html or screens/*.html,
// tokens.css, README.md, SVG in assets/). It is copied to dist/skills/design-chamber/examples/<name>/
// only after every check passes: a plain folder name, text files of the known kinds only (no binary, no
// link, no hidden file), no remote URL in markup or styles, at most EXAMPLE_BYTES_MAX in all, and a
// design.json that parses with no warning and names files that exist. A malformed example fails the
// build with one sentence. No rules/examples/ folder yet is fine: nothing is copied.
//
// A folder with artifact.json instead of design.json is an example of a newer type (whiteboard-mindmap, data-kpi). It
// is checked like the rest (a board.json must parse with no problem; a data.json with no warning, and every file a
// dataset reads must be in the folder), but copied only when its type ships, so an agent is never pointed at an
// example of a type the user cannot open. A .csv file is allowed in a data example and nowhere else.

import { copyFile, lstat, mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { ARTIFACT_TYPES, parseArtifactJson } from '../src/shared/artifact-types.ts';
import { parseBoard } from '../src/shared/board/parse.ts';
import { parseDataJson } from '../src/shared/data/data-json.ts';
import { parseDesignJsonText } from '../src/shared/design-json.ts';
import { EXAMPLE_BYTES_MAX } from '../src/shared/limits.ts';

const EXAMPLE_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;
const TEXT_EXTENSIONS = new Set(['.json', '.html', '.htm', '.css', '.md', '.svg', '.txt']);
/** Only a data example holds these (its files in `sources/`). */
const DATA_ONLY_EXTENSIONS = new Set(['.csv']);
const MARKUP_EXTENSIONS = new Set(['.html', '.htm', '.css', '.svg']);
/** A remote reference in markup or styles: an attribute, `url()` or `@import` pointing at http(s) or a protocol-relative address. */
const REMOTE_PATTERNS = [
  /\b(?:src|href|srcset|action|poster|data|formaction)\s*=\s*["']?\s*(?:https?:)?\/\//i,
  /\burl\(\s*["']?\s*(?:https?:)?\/\//i,
  /@import\s+(?:url\()?\s*["']?\s*(?:https?:)?\/\//i,
];

export class ExampleError extends Error {}

const fail = (sentence) => {
  throw new ExampleError(`build: ${sentence}`);
};

/** Every file of one example, relative with `/`, after the name, kind and link checks. */
const listFiles = async (folder, name, rel = '') => {
  const files = [];
  for (const entry of await readdir(path.join(folder, rel), { withFileTypes: true })) {
    const childRel = rel === '' ? entry.name : `${rel}/${entry.name}`;
    const where = `rules/examples/${name}/${childRel}`;
    if (!FILE_NAME.test(entry.name)) fail(`${where} has a name an example file can't have (letters, digits, dot, dash and underscore only, no hidden files).`);
    const info = await lstat(path.join(folder, childRel));
    if (info.isSymbolicLink()) fail(`${where} is a link; an example holds plain files only.`);
    if (info.isDirectory()) files.push(...(await listFiles(folder, name, childRel)));
    else if (info.isFile()) {
      const extension = path.extname(entry.name).toLowerCase();
      if (!TEXT_EXTENSIONS.has(extension) && !DATA_ONLY_EXTENSIONS.has(extension)) fail(`${where} isn't one of the text files an example may hold (.json, .html, .css, .md, .svg, .txt).`);
      files.push({ rel: childRel, bytes: info.size });
    } else fail(`${where} isn't a plain file.`);
  }
  return files;
};

const decoder = new TextDecoder('utf-8', { fatal: true });

/** What an example of a type that lives in artifact.json must hold: that type's own file, read the way the service reads it. */
const TYPE_EXAMPLE_FILES = { whiteboard: 'board.json', data: 'data.json' };

/** The whiteboard's board.json: it parses, with no problem. */
const checkBoardFile = (text, where) => {
  const board = parseBoard(text);
  if (!board.ok) fail(`${where} doesn't parse: ${board.fatal.message}`);
  const [problem] = board.problems;
  if (problem !== undefined) fail(`${where} has a problem: ${problem.message}`);
};

/**
 * A data page's data.json: it parses with no warning, every file a dataset reads is in the example, and nothing
 * holds a folder the service writes (`incoming/`, `.chamber/`: the agent's drop box and the service's state).
 */
const checkDataFile = (text, where, texts, files, name) => {
  const parsed = parseDataJson(text);
  if (parsed.definition === null) fail(`${where} doesn't parse: ${parsed.warnings[0]?.message ?? 'it is not a data page.'}`);
  const [warning] = parsed.warnings;
  if (warning !== undefined) fail(`${where} has a problem: ${warning.message}`);
  for (const dataset of parsed.definition.datasets) {
    const { source } = dataset;
    if (source.kind === 'file' && !texts.has(source.path)) fail(`${where} reads ${source.path} for the dataset "${dataset.id}", which isn't in the example.`);
  }
  if (files.some((file) => file.rel.split('/')[0] === 'incoming')) fail(`rules/examples/${name} holds an incoming/ folder; the agent's rows are never part of an example.`);
};

/** The artifact.json part of `checkExample`: answers the type id. */
const checkTypeExample = (texts, files, name) => {
  const parsed = parseArtifactJson(texts.get('artifact.json'), name);
  if (!parsed.ok) fail(`rules/examples/${name}/artifact.json isn't a usable artifact file.`);
  const [warning] = parsed.warnings;
  if (warning !== undefined) fail(`rules/examples/${name}/artifact.json has a problem: ${warning.message}`);
  const type = parsed.contract.type;
  const file = Object.hasOwn(TYPE_EXAMPLE_FILES, type) ? TYPE_EXAMPLE_FILES[type] : undefined;
  if (file === undefined) fail(`rules/examples/${name}/artifact.json names the type "${type}", which has no example support yet.`);
  const text = texts.get(file);
  if (text === undefined) fail(`rules/examples/${name} has no ${file}.`);
  const where = `rules/examples/${name}/${file}`;
  if (type === 'data') checkDataFile(text, where, texts, files, name);
  else checkBoardFile(text, where);
  return type;
};

/** A .csv is a data example's file only: anywhere else it is not one of the text files an example may hold. */
const refuseDataOnlyFiles = (files, type, name) => {
  if (type === 'data') return;
  const stray = files.find((file) => DATA_ONLY_EXTENSIONS.has(path.extname(file.rel).toLowerCase()));
  if (stray !== undefined) fail(`rules/examples/${name}/${stray.rel} isn't one of the text files an example may hold (.json, .html, .css, .md, .svg, .txt; .csv only in a data example).`);
};

/** Check one example folder; answers its files and the type it belongs to (null for a page or canvas). Throws ExampleError with one sentence. */
const checkExample = async (folder, name) => {
  const files = await listFiles(folder, name);
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  if (total > EXAMPLE_BYTES_MAX) fail(`rules/examples/${name} is ${Math.ceil(total / 1024)} KB; an example may be at most ${EXAMPLE_BYTES_MAX / 1024} KB.`);
  const texts = new Map();
  for (const file of files) {
    const where = `rules/examples/${name}/${file.rel}`;
    let text;
    try {
      text = decoder.decode(await readFile(path.join(folder, file.rel)));
    } catch {
      fail(`${where} isn't UTF-8 text.`);
    }
    if (text.includes('\0')) fail(`${where} isn't text: it holds a NUL character.`);
    if (MARKUP_EXTENSIONS.has(path.extname(file.rel).toLowerCase()) && REMOTE_PATTERNS.some((pattern) => pattern.test(text))) {
      fail(`${where} loads something from the internet; an example must work offline.`);
    }
    texts.set(file.rel, text);
  }
  if (texts.has('artifact.json') && !texts.has('design.json')) {
    const type = checkTypeExample(texts, files, name);
    refuseDataOnlyFiles(files, type, name);
    return { files, type };
  }
  refuseDataOnlyFiles(files, null, name);
  const designText = texts.get('design.json');
  if (designText === undefined) fail(`rules/examples/${name} has no design.json.`);
  const parsed = parseDesignJsonText(designText, { fallbackTitle: name, fallbackTime: '2026-01-01T00:00:00.000Z' });
  if (parsed.raw === null) fail(`rules/examples/${name}/design.json isn't valid JSON.`);
  const [warning] = parsed.warnings;
  if (warning !== undefined) fail(`rules/examples/${name}/design.json has a problem: ${warning.message}`);
  const { design } = parsed;
  const needed = design.kind === 'page' ? ['index.html'] : design.screens.map((screen) => screen.file);
  if (needed.length === 0) fail(`rules/examples/${name}/design.json lists no screens.`);
  for (const rel of needed) {
    if (!texts.has(rel)) fail(`rules/examples/${name}/design.json names ${rel}, which isn't in the example.`);
  }
  return { files, type: null };
};

/**
 * Copy every example in `<packageRoot>/rules/examples/` to `<distDir>/skills/design-chamber/examples/`.
 * An example of a type this build does not ship (`types` is the registry, this build's by default) is checked
 * but not copied. Answers the example names copied (empty when there is no examples folder yet).
 */
export const buildExamples = async ({ packageRoot, distDir, types = ARTIFACT_TYPES }) => {
  const source = path.join(packageRoot, 'rules', 'examples');
  let entries;
  try {
    entries = await readdir(source, { withFileTypes: true });
  } catch (error) {
    if (error && error.code === 'ENOENT') return [];
    throw error;
  }
  const examples = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) fail(`rules/examples/${entry.name} isn't a folder; rules/examples/ holds one folder per example.`);
    if (!EXAMPLE_NAME.test(entry.name)) fail(`rules/examples/${entry.name} has a name an example can't have (lower-case letters, digits and dashes).`);
    examples.push({ name: entry.name, folder: path.join(source, entry.name) });
  }
  // Every example is checked before anything is copied, so a bad one never ships half a set.
  const checked = [];
  for (const example of examples.sort((a, b) => a.name.localeCompare(b.name))) checked.push({ ...example, ...(await checkExample(example.folder, example.name)) });
  const shipsType = (type) => type === null || types.some((spec) => spec.id === type && spec.shipped);
  const target = path.join(distDir, 'skills', 'design-chamber', 'examples');
  const copied = checked.filter((example) => shipsType(example.type));
  for (const example of copied) {
    for (const file of example.files) {
      const to = path.join(target, example.name, ...file.rel.split('/'));
      await mkdir(path.dirname(to), { recursive: true });
      await copyFile(path.join(example.folder, ...file.rel.split('/')), to);
    }
  }
  return copied.map((example) => example.name);
};
