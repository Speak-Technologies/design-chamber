// "Certified in <project>" (documentation/specs/phase-4-data-technical.md AD-D21, phase-5-data-plan.md T19): a query
// that matches, exactly, one the page's project keeps in `.design-chamber/certified-queries/*.json`.
//
// A label and nothing else. The agent can write to that folder and chooses the page's project, so nothing here may ever
// count as an approval: what comes out is only used to fill `certifiedIn`. The folder is only read, at most
// `DATA_CERTIFIED_FILES_MAX` files of `DATA_CERTIFIED_FILE_BYTES_MAX`, never through a link. Anything wrong with it
// means no label and no message.

import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';

import { canonicalSource } from '../../shared/data/approval.ts';
import { parseDataJson } from '../../shared/data/data-json.ts';
import { DATA_JSON_SCHEMA } from '../../shared/data/types.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import { DATA_CERTIFIED_FILE_BYTES_MAX, DATA_CERTIFIED_FILES_MAX, DATA_LABEL_MAX } from '../../shared/limits.ts';
import { validateScanFolder } from '../systems/scan-folder.ts';
import { readPlainBytes } from './files.ts';

export const CERTIFIED_SEGMENTS: readonly string[] = Object.freeze(['.design-chamber', 'certified-queries']);
export const CERTIFIED_SCHEMA = 'design-chamber/certified-query@1';

/** The project's name and the hashes of the queries it certifies, as `canonicalSource` writes them. */
export type Certified = { project: string; hashes: ReadonlySet<string> };

const isRec = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** One file's hash, or null. Its query is judged by the same rules as a source in data.json. */
const hashOf = (text: string): string | null => {
  let raw: unknown;
  try {
    raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return null;
  }
  if (!isRec(raw) || raw.schema !== CERTIFIED_SCHEMA) return null;
  const { tool, language, query, params } = raw;
  const source = { kind: 'agent', tool, language, query, ...(params === undefined ? {} : { params }) };
  const parsed = parseDataJson(JSON.stringify({ schema: DATA_JSON_SCHEMA, datasets: [{ id: 'certified', title: 'Certified', columns: [], source }], parts: [] }));
  const read = parsed.definition?.datasets[0]?.source;
  return read?.kind === 'agent' ? canonicalSource(read).hash : null;
};

/** What the project certifies, or null when there is nothing to read. */
export const readCertified = async (projectDirectory: string | null, designsRoot: string): Promise<Certified | null> => {
  // A share is never reached just because a page named it.
  if (projectDirectory === null || /^[\\/]{2}/.test(projectDirectory)) return null;
  try {
    const project = await validateScanFolder(projectDirectory, designsRoot);
    let folder = project;
    for (const name of CERTIFIED_SEGMENTS) {
      folder = path.join(folder, name);
      // `lstat`: a link to a folder is not a folder.
      if (!(await lstat(folder)).isDirectory()) return null;
    }
    const names = (await readdir(folder, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.json'))
      .map((entry) => entry.name)
      .sort()
      .slice(0, DATA_CERTIFIED_FILES_MAX);
    const hashes = new Set<string>();
    for (const name of names) {
      const read = await readPlainBytes(project, [...CERTIFIED_SEGMENTS, name], DATA_CERTIFIED_FILE_BYTES_MAX);
      const hash = read.kind === 'ok' ? hashOf(read.bytes.toString('utf8')) : null;
      if (hash !== null) hashes.add(hash);
    }
    const name = stripDisplayControls(path.basename(project)).slice(0, DATA_LABEL_MAX);
    return hashes.size === 0 || name === '' ? null : { project: name, hashes };
  } catch {
    return null;
  }
};
