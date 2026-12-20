// Reading a design's layout.json on the service side (documentation/specs/phase-4-library-and-
// canvas-technical.md AD-C1, D.2): for the detail answer, the `layout` op, its undo, an old version,
// the check and the agent's read. One reader, so every caller agrees on what "unreadable" means.
//
// The file is reached through `resolvePlainTarget` only (containment, and a link anywhere on the way
// is never followed). A file over `LAYOUT_JSON_MAX_BYTES` is hashed by streaming, never loaded whole,
// so its hash can still guard "Start a new arrangement" (the compare-and-swap that replaces it).

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';

import type { LayoutView } from '../shared/api.ts';
import { LAYOUT_FILE, LAYOUT_UNREADABLE_MESSAGE, parseLayoutText, type ParsedLayout } from '../shared/layout-json.ts';
import { LAYOUT_JSON_MAX_BYTES } from '../shared/limits.ts';
import type { JsonObject } from '../shared/types.ts';
import type { Logger } from './context.ts';
import { ApiError } from './http.ts';
import { resolvePlainTarget } from './paths.ts';

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;

/** layout.json as one request read it. `sha` is over the bytes on disk (what a compare-and-swap checks). */
export type LayoutFileRead =
  | { kind: 'absent' }
  | { kind: 'link' }
  | { kind: 'read'; sha: string; parsed: ParsedLayout };

const UNREADABLE: ParsedLayout = { state: 'unreadable', reason: 'too-large', warnings: [{ code: 'layout-unreadable', message: LAYOUT_UNREADABLE_MESSAGE }] };

/** Bytes that are not UTF-8 are as unreadable as bytes that are not JSON. */
export const parseLayoutBytes = (bytes: Uint8Array): ParsedLayout => {
  if (bytes.length > LAYOUT_JSON_MAX_BYTES) return UNREADABLE;
  const text = Buffer.from(bytes).toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(Buffer.from(bytes))) return { state: 'unreadable', reason: 'not-json', warnings: UNREADABLE.warnings };
  return parseLayoutText(text);
};

const streamSha = (file: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });

/** The design's layout.json now. A link is never read; a file too large is only hashed. */
export const readLayoutFile = async (dir: string): Promise<LayoutFileRead> => {
  let file: string;
  try {
    file = await resolvePlainTarget(dir, [LAYOUT_FILE], { allowAbsent: true });
  } catch (error) {
    if (error instanceof ApiError) return { kind: 'link' };
    throw error;
  }
  try {
    if ((await stat(file)).size > LAYOUT_JSON_MAX_BYTES) return { kind: 'read', sha: await streamSha(file), parsed: UNREADABLE };
    const bytes = await readFile(file);
    if (bytes.length > LAYOUT_JSON_MAX_BYTES) return { kind: 'read', sha: sha256(bytes), parsed: UNREADABLE };
    return { kind: 'read', sha: sha256(bytes), parsed: parseLayoutBytes(bytes) };
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return { kind: 'absent' };
    throw error;
  }
};

const UNREADABLE_VIEW: LayoutView = { sha: null, state: 'unreadable', layout: null, warnings: [{ code: 'layout-unreadable', message: LAYOUT_UNREADABLE_MESSAGE }] };

/** What a surface is sent: the parsed layout (plain JSON) and the hash it sends back as `base`; null for no file. */
export const layoutViewOf = (read: LayoutFileRead): LayoutView | null => {
  switch (read.kind) {
    case 'absent':
      return null;
    case 'link':
      return UNREADABLE_VIEW;
    case 'read':
      return read.parsed.state === 'ok'
        ? // Safe: LayoutJson is plain JSON by construction (every field is a checked string, number, boolean, list or record).
          { sha: read.sha, state: 'ok', layout: read.parsed.layout as unknown as JsonObject, warnings: read.parsed.warnings }
        : { sha: read.sha, state: 'unreadable', layout: null, warnings: read.parsed.warnings };
  }
};

/** An old version's layout.json bytes (or none) as a surface reads it. */
export const layoutViewOfBytes = (bytes: Uint8Array | null): LayoutView => {
  if (bytes === null) return { sha: null, state: 'ok', layout: null, warnings: [] };
  return layoutViewOf({ kind: 'read', sha: sha256(bytes), parsed: parseLayoutBytes(bytes) }) ?? { sha: null, state: 'ok', layout: null, warnings: [] };
};

/**
 * The view a read-only caller shows (the detail answer, the check, the agent's read): a file the
 * service cannot open (permissions, a disk error) is unreadable, never a failed request.
 */
export const readLayoutView = async (dir: string, log: Logger): Promise<LayoutView | null> => {
  try {
    return layoutViewOf(await readLayoutFile(dir));
  } catch (error) {
    log.warn('layout.read-failed', { code: codeOf(error) ?? 'error' });
    return UNREADABLE_VIEW;
  }
};
