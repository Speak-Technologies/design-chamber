// The approval counter (documentation/specs/phase-5-data-plan.md §5.2): `data-approvals.json` beside the data key, one
// number per page folder name. Every change to what live.json grants raises the page's number here BEFORE live.json is
// written with the same one, so an older, correctly signed live.json put back holds a lower number and its approvals don't count
// (`readLive`). `updateLive` in live.ts is the only writer.
//
// Losing a number is always safe, never quiet approval: a page with none asks again, and the next number starts from the
// clock, above every number handed out before. A damaged file reads as no numbers and the next raise starts it again; a
// link or a folder reads as none too, and is never written over. Nothing here is logged.

import { constants, open, rm } from 'node:fs/promises';
import path from 'node:path';

import { DATA_APPROVAL_COUNTER_BYTES_MAX } from '../../shared/limits.ts';
import { realUserFolder, replaceFileIfHashUnchanged } from '../paths.ts';
import { readPlainBytes } from './files.ts';
import { DATA_KEY_MODE } from './key.ts';

export const DATA_APPROVALS_FILE = 'data-approvals.json';

export const approvalCounterPath = (keyFile: string): string => path.join(path.dirname(keyFile), DATA_APPROVALS_FILE);

/** The counter can't be written; the caller says it in its own sentence. */
export class ApprovalCounterError extends Error {}

/** Every page's number. A malformed entry is dropped alone; a file that isn't ours at all holds none. */
const parsePages = (text: string): Map<string, number> => {
  const pages = new Map<string, number>();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return pages;
  }
  const entries = typeof raw === 'object' && raw !== null && 'pages' in raw ? raw.pages : null;
  if (typeof entries !== 'object' || entries === null || Array.isArray(entries)) return pages;
  for (const [slug, seq] of Object.entries(entries)) if (typeof seq === 'number' && Number.isSafeInteger(seq) && seq >= 0) pages.set(slug, seq);
  return pages;
};

/** `sha` null: no file yet. Throws when the disk refuses the read right now. */
const readPages = async (file: string): Promise<{ kind: 'ok' | 'not-ours' | 'too-large'; pages: Map<string, number>; sha: string | null }> => {
  const read = await readPlainBytes(await realUserFolder(path.dirname(file)), [path.basename(file)], DATA_APPROVAL_COUNTER_BYTES_MAX);
  if (read.kind === 'ok') return { kind: 'ok', pages: parsePages(read.bytes.toString('utf8')), sha: read.sha };
  if (read.kind === 'missing') return { kind: 'ok', pages: new Map(), sha: null };
  if (read.kind === 'unreadable') throw new ApprovalCounterError("its approvals file couldn't be read");
  return { kind: read.kind === 'link' ? 'not-ours' : 'too-large', pages: new Map(), sha: null };
};

/** The page's number, or null when there is none: its approvals then don't count. */
export const readApprovalCounter = async (file: string, slug: string): Promise<number | null> => (await readPages(file)).pages.get(slug) ?? null;

/** The file's text within its cap: the lowest numbers, the pages longest unused, go first (they ask again). */
const pagesText = (pages: ReadonlyMap<string, number>, keep: string): string => {
  const text = (entries: readonly (readonly [string, number])[]): string => `${JSON.stringify({ version: 1, pages: Object.fromEntries(entries) })}\n`;
  const all = [...pages].sort((a, b) => b[1] - a[1]);
  let out = text(all);
  while (Buffer.byteLength(out) > DATA_APPROVAL_COUNTER_BYTES_MAX && all.length > 1) {
    const cut = all.splice(Math.floor(all.length * 0.9));
    const own = cut.find(([slug]) => slug === keep);
    if (own !== undefined) all.push(own);
    out = text(all);
  }
  return out;
};

/** Raises run one after another here; another process is met by the compare in `replaceFileIfHashUnchanged`. */
let last: Promise<unknown> = Promise.resolve();

const raise = async (file: string, slug: string, above: number, now: number, seen: number | null): Promise<number> => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { kind, pages, sha } = await readPages(file);
    if (kind === 'not-ours') throw new ApprovalCounterError("its approvals file isn't one Design Chamber made");
    if (kind === 'too-large') {
      // Damaged, and it already reads as no numbers: every page asks again either way.
      await rm(file, { force: true });
      continue;
    }
    if ((pages.get(slug) ?? null) !== seen) throw new ApprovalCounterError('another window changed this page just now, so try again');
    const seq = Math.max(pages.get(slug) ?? 0, above, Math.floor(now)) + 1;
    pages.set(slug, seq);
    if ((await replaceFileIfHashUnchanged(file, sha, Buffer.from(pagesText(pages, slug)))) !== 'replaced') continue;
    // On disk before live.json is written, and readable by the user only.
    const handle = await open(file, constants.O_RDWR | (constants.O_NOFOLLOW ?? 0));
    try {
      await handle.chmod(DATA_KEY_MODE);
      await handle.sync();
    } finally {
      await handle.close();
    }
    return seq;
  }
  throw new ApprovalCounterError('its approvals file is in use');
};

/**
 * Gives the page a number higher than its own, than `above` and than any handed out before the file was lost. Refused
 * when the page's number is no longer `seen`, the one the caller read before live.json: it would sign what another
 * service has taken back since.
 */
export const raiseApprovalCounter = (file: string, slug: string, above: number, now: number, seen: number | null): Promise<number> => {
  const run = last.then(() => raise(file, slug, above, now, seen));
  last = run.catch(() => undefined);
  return run;
};
